// The registry is the only place a tool is declared, and the only place a call
// is dispatched. Everything the six honesty rules ask for happens here once, so
// no individual tool can forget it:
//
//   rule 01  every result carries source + timestamp  -> envelope()
//   rule 02  every tool says R, D or A before the call -> description + annotations
//   rule 03  an act needs one bound, expiring approval -> approval gate
//   rule 05  every run is logged, every tool has a switch -> audit + switches
//
// A tool is a plain object:
//   { name, title, scope, status, built, description, source, input, handler }
//   status: 'usable' | 'close' | 'ours'  (straight from the plan's ● ◐ ○)
//   built:  'real' | 'partial' | 'stub'

import { z } from 'zod';
import { ToolError } from './tool-error.mjs';
import { A, D, R, requiredGrants, SCOPE_LABEL } from './scopes.mjs';
import * as audit from './audit.mjs';
import * as approvals from './approval.mjs';
import { recordMade, listMade, undoMade } from './made.mjs';
import { approvalRequired, denied, failure, ok, STATUS, stub } from './envelope.mjs';
import { nowIso } from './time.mjs';
import { get } from './db.mjs';
import { inr } from './format.mjs';
import { dbLabel, tx } from './db.mjs';
import { syncNote } from '../connectors/importer.mjs';
import { fireTriggered } from './rules.mjs';
import { badArguments } from './arg-error.mjs';
import * as licence from './licence.mjs';
import { PUBLIC_PREVIEW_ACCOUNT, isPreviewSend, previewCanRun, previewEffect, previewBlocksConnector, PREVIEW_ONLY, SHARED_DEMO_FROZEN, FROZEN } from './public-preview.mjs';

export { ToolError } from './tool-error.mjs';

// A sentence a person can read, with no machine path in it. An ENOENT that names
// /var/task tells a buyer nothing and tells an attacker where the code lives.
export function cleanMessage(message) {
  return String(message || '')
    .replace(/\/(?:var|home|Users|private|opt|srv|tmp)\/[^\s'"]*/g, 'the machine\'s own files')
    .replace(/[A-Za-z]:\\[^\s'"]*/g, 'the machine\'s own files')
    .replace(/\s+/g, ' ')
    .trim();
}

// What an A tool does about asking, in one sentence, because it is not the same
// for both halves of A: a tool that sends, spends or reaches another service
// stops for one yes; a tool that writes inside the owner's own book runs, and is
// listed and undoable instead. The per-tool descriptions used to claim a yes for
// both, which was false for every file made and every row written.
const ASK_TRUTH = ' It asks for one yes when it leaves your account; a write that stays inside your own book is made without asking, is listed, and can be undone.';

export function describeForClient(tool) {
  const label = tool.scope.split(/[·+]/).map((s) => `${s} ${SCOPE_LABEL[s]}`).join(' + ');
  const built = tool.built === 'stub' ? ' NOT BUILT YET: this call returns a stub result, not data.' : '';
  const description = tool.scope.includes(A) ? askedTruth(tool.description) : tool.description;
  return `[${label}] ${description}${built}`;
}

// The old phrasing, rewritten in place so a sentence that said "it stops for one
// yes because it writes a commitment" reads correctly instead of contradicting
// the next sentence. Every variant collapses to one true clause.
function askedTruth(text) {
  const out = String(text || '')
    .replace(/\bIt stops for one yes because\b/g, 'It writes inside your own book, which is not the same as sending, because')
    .replace(/\bIt stops for one yes before it writes\./g, 'It writes inside your own book.')
    .replace(/\bIt stops for one yes bound to/g, 'It stops for one yes bound to')
    .replace(/\b(stops|stop) for one yes\b/g, 'asks for one yes when it leaves your account')
    .replace(/\b(and )?stops for one yes\b/g, 'asks for one yes when it leaves your account');
  return out + ASK_TRUTH;
}

const isAsyncHandler = (tool) => Boolean(tool.handler && tool.handler.constructor && tool.handler.constructor.name === 'AsyncFunction');

function runHandler(tool, args, ctx) {
  if (isAsyncHandler(tool)) return tool.handler(args, ctx);
  return tx(() => tool.handler(args, ctx));
}

function annotationsFor(tool) {
  const reads = tool.scope === R;
  return {
    title: tool.title,
    readOnlyHint: reads,
    destructiveHint: tool.scope.includes(A),
    idempotentHint: reads,
    openWorldHint: tool.built !== 'stub' && tool.scope.includes(A),
  };
}

function summarise(tool, args, env) {
  try {
    if (tool.summary) return tool.summary(args, env);
    if (env.data && typeof env.data === 'object') {
      if (Array.isArray(env.data.items)) return `${env.data.items.length} row(s)`;
      if (env.data.invoice_number) return `invoice ${env.data.invoice_number}`;
    }
    return null;
  } catch { return null; }
}

export function registerVerticalTools({ server, vertical, grants, caller = 'mcp-client', log = () => {}, account = 'demo' }) {
  for (const tool of vertical.tools) {
    const isAct = String(tool.scope).includes(A);
    // A merged tool carries a Zod object; the older ones carry a plain shape.
    // Either way the SDK is handed fields, never the schema object itself.
    const shape = !tool.input ? {} : (typeof tool.input.parse === 'function' ? (tool.input.shape || {}) : tool.input);
    const inputSchema = {
      ...shape,
      ...(isAct ? {
        approval_token: z.string().optional().describe('Token from a previous APPROVAL_REQUIRED result, after the owner said yes. Omit it the first time: a tool that leaves the account stops and asks, one that writes inside your own book runs and can be undone.'),
      } : {}),
    };

    server.registerTool(tool.name, {
      title: tool.title,
      description: describeForClient(tool),
      inputSchema,
      annotations: annotationsFor(tool),
    }, async (args = {}) => {
      const env = await dispatch({ vertical, tool, args, grants, caller, log, account });
      return { content: [{ type: 'text', text: JSON.stringify(env, null, 2) }], isError: env.status === STATUS.ERROR };
    });
  }
}

// Direct callers (tests, rules, the CLI) get the same defaults and checks an MCP
// client gets, because the same zod schema is applied here.
function parseArgs(tool, args) {
  if (!tool.input) return args;
  // A merged tool brings a schema that already knows every action's fields; a
  // plain tool brings an object of field schemas that is turned into one here.
  if (typeof tool.input.parse === 'function') return tool.input.parse(args);
  if (!Object.keys(tool.input).length) return args;
  if (!tool.schema) tool.schema = z.object(tool.input);
  return tool.schema.parse(args);
}

// The read on this tool that hands out the ids its other actions take. Used by a
// not-found refusal so the caller knows where a real id comes from.
// Which read to send a caller to when an id is missing. The read that needs the
// id must not be offered as the way to find it: business customers (op history)
// used to answer "get the id from customers (op history)", which sends a model
// round the same loop twice and then it gives up. So the op that just failed is
// dropped, and a read that needs an id of its own is dropped with it.
function readHintFor(vertical, tool, action = null) {
  const reads = ((tool.read_ops && tool.read_ops.length)
    ? tool.read_ops
    : (Array.isArray(tool.ops) ? tool.ops.filter((op) => /^(read|list|find|search|show)_/.test(op)) : []))
    .filter((op) => op !== action);
  const needsAnId = (op) => /_(id|ref)$/.test(op) || /^(read|list|find|show)_(a_|an_)?(single|one)_/.test(op);
  const free = reads.filter((op) => !needsAnId(op));
  const usable = free.length ? free : reads;
  if (!usable.length) return null;
  const list = usable.map((op) => `${vertical.id} ${tool.name} (op ${op})`).join(' or ');
  return `A real id comes from a read that lists them: ${list}. That read is where the ids on file are listed.`;
}

// Which book a call ran in, in words a person and a model can both read. The
// account id is the server's own truth; the email is whatever the signed-in
// browser told us when it loaded the account page, stored in that book. A person
// spent an hour tonight talking to one account while looking at another, and the
// output said nothing about it.
export function describeBook(account) {
  const who = account ? String(account) : null;
  if (!who) return null;
  let email = null;
  try { email = get('SELECT value FROM settings WHERE key = ?', 'owner_email')?.value || null; } catch { email = null; }
  const label = email || who;
  return {
    account: who,
    email,
    says: `This call ran in the book of ${label}. If the account you are signed in to on the dashboard is not ${label}, you are talking to a different book.`,
  };
}

export async function dispatch({ vertical, tool, args = {}, grants, caller = 'mcp-client', log = () => {}, account = 'demo' }) {
  const ts = nowIso();
  // One tool can carry several actions with different scopes: reading the
  // invoices is R, creating one is A. The scope that is checked, recorded and
  // reported is the scope of the action this call asked for, never the union.
  const callScope = typeof tool.scopeFor === 'function' ? tool.scopeFor(args) : tool.scope;
  // Which book this call runs in, in the result itself. A person could not tell
  // tonight whether their connector was talking to the account on their screen or
  // to another one, and the answer has to be in the output, not inferred.
  const book = describeBook(account);
  const base = { tool: tool.name, vertical: vertical.id, scope: callScope, source: tool.source, timestamp: ts, book };
  const record = (extra) => audit.record({ vertical: vertical.id, tool: tool.name, scope: callScope, caller, ts, source: tool.source, ...extra });

  // Switch (rule 05): the owner can turn any tool off. Off means off.
  if (!audit.isEnabled(vertical.id, tool.name)) {
    record({ decision: audit.DECISION.SWITCHED_OFF, code: 'TOOL_DISABLED', summary: 'tool switched off by the owner' });
    return denied({ ...base, code: 'TOOL_DISABLED', message: `The owner switched ${tool.name} off. Nothing ran.` });
  }

  // Scope (rule 02): the connection must carry every scope the tool declares.
  const needed = requiredGrants(vertical.id, callScope);
  const missing = needed.filter((n) => !grants.has(n));
  if (missing.length) {
    record({ decision: audit.DECISION.DENIED, code: 'SCOPE_DENIED', summary: `missing ${missing.join(', ')}` });
    return denied({
      ...base,
      code: 'SCOPE_DENIED',
      message: `${tool.name} needs ${needed.join(', ')}. This connection holds ${grants.list().join(', ') || 'nothing'}.`,
      extra: { missing_scopes: missing, granted_scopes: grants.list() },
    });
  }

  // Licence: an area that was not bought does not run, whatever the scopes say.
  // A book with no licence rows at all is the demo and runs open; see licence.mjs.
  if (licence.AREAS.includes(vertical.id)) {
    const lic = licence.checkFor(vertical.id);
    if (lic.enforced && !lic.ok) {
      record({ decision: audit.DECISION.DENIED, code: 'LICENCE_REQUIRED', summary: lic.message });
      return denied({
        ...base,
        code: 'LICENCE_REQUIRED',
        message: lic.message,
        extra: { licence_status: lic.row ? lic.row.status : 'none', area: vertical.id },
      });
    }
  }

  // Stubs stop here, honestly, before any approval theatre.
  if (tool.built === 'stub') {
    record({ decision: audit.DECISION.STUB, code: 'NOT_IMPLEMENTED', summary: tool.blockedOn || 'not built' });
    return stub({
      ...base,
      message: tool.description,
      blockedOn: tool.blockedOn,
      plannedSource: tool.plannedSource,
      extra: { built: 'stub', plan_status: tool.status, what_it_would_do: tool.wouldDo },
    });
  }

  const ctx = { vertical: vertical.id, caller, grants, now: ts, approval: null, account };
  const rawArgs = { ...args };
  delete rawArgs.approval_token;
  let cleanArgs = rawArgs;
  try {
    cleanArgs = parseArgs(tool, rawArgs);
    // A merged tool publishes what each action needs. A call that leaves one of
    // those out is refused here, naming the field, instead of reaching a handler
    // that would look up "undefined" and report a row that is not there.
    const action = cleanArgs && (cleanArgs.__op || cleanArgs.op);
    const needs = (tool.op_requires && action && tool.op_requires[action]) || [];
    // sub_op is not a field of the action's own body: the tool that carries
    // actions decides what a missing one means, and says so itself.
    // A group of ids where one will do: the call needs at least one of them, and
    // the refusal names the group, never a single field it might have wanted.
    const groups = (tool.one_of_per_op && action && tool.one_of_per_op[action]) || [];
    const emptyGroups = groups.filter((group) => !group.some((f) => cleanArgs && cleanArgs[f] !== undefined && cleanArgs[f] !== null && String(cleanArgs[f]).trim() !== ''));
    if (emptyGroups.length) {
      const sentence = `${tool.name} (op ${action}) needs ${emptyGroups.map((g) => g.join(' or ')).join(', and ')}. Nothing ran.`;
      record({ decision: audit.DECISION.ERROR, code: 'BAD_ARGUMENTS', summary: sentence.slice(0, 200) });
      return failure({ ...base, code: 'BAD_ARGUMENTS', message: sentence, hint: readHintFor(vertical, tool, action) });
    }
    const missing = needs.filter((f) => f !== 'sub_op' && (cleanArgs[f] === undefined || cleanArgs[f] === null || cleanArgs[f] === ''));
    if (missing.length) {
      const sentence = `${tool.name} (op ${action}) needs ${missing.join(', ')}. Nothing ran.`;
      record({ decision: audit.DECISION.ERROR, code: 'BAD_ARGUMENTS', summary: sentence.slice(0, 200) });
      return failure({ ...base, code: 'BAD_ARGUMENTS', message: sentence, hint: readHintFor(vertical, tool, action) });
    }
  } catch (err) {
    // One sentence naming the field and the type, then the machine detail.
    const shaped = badArguments(err, {
      tool: tool.name,
      // When the op itself was wrong, the useful list is the actions the tool
      // takes. When a field of a chosen action was wrong, it is that action's
      // fields, so the caller can see what else it may pass.
      fields: (() => {
        const paths = (Array.isArray(err && err.issues) ? err.issues : []).map((i) => (i.path && i.path[0]) || '');
        const merged = Array.isArray(tool.ops) && tool.ops.length;
        if (merged) return paths.includes('op') ? tool.ops : Object.keys(tool.input || {}).filter((k) => k !== 'op');
        return tool.input && typeof tool.input.parse !== 'function' ? Object.keys(tool.input) : [];
      })(),
    });
    record({ decision: audit.DECISION.ERROR, code: 'BAD_ARGUMENTS', summary: shaped.message.slice(0, 200) });
    return failure({ ...base, code: 'BAD_ARGUMENTS', message: shaped.message, extra: shaped.extra });
  }

  const publicPreview = account === PUBLIC_PREVIEW_ACCOUNT;
  const refusePreview = (effect = null) => {
    const message = effect
      ? `The shared preview only makes changes inside its own book, and this action ${effect}. Nothing ran.`
      : PREVIEW_ONLY.message;
    record({ decision: audit.DECISION.DENIED, code: PREVIEW_ONLY.error, summary: message });
    return denied({ ...base, code: PREVIEW_ONLY.error, message });
  };
  if (publicPreview && previewBlocksConnector(tool.name, cleanArgs.__op || cleanArgs.op)) return refusePreview();
  // The freeze: on the shared demo book, a write of any kind refuses, because the
  // book every visitor reads is not a place anything new may land. Reads are
  // untouched. It comes off when a preview key has a book of its own.
  // A draft is checked here; an act is checked after its effect, so that an
  // action which leaves the book is still refused for that reason first.
  const frozen = () => {
    record({ decision: audit.DECISION.DENIED, code: FROZEN.error, summary: FROZEN.message });
    return denied({ ...base, code: FROZEN.error, message: FROZEN.message });
  };
  if (publicPreview && SHARED_DEMO_FROZEN && !/[A]/.test(String(callScope)) && /D/.test(String(callScope))) return frozen();

  // The approval gate (rules 03 and 04). A tool that carries A in its scope can
  // still have read and draft operations; requiresApproval(args) says whether this
  // particular call changes anything, and only a call that does stops for a yes.
  let approvalRow = null;
  const gatesThisCall = String(callScope).includes(A)
    && (typeof tool.requiresApproval === 'function' ? tool.requiresApproval(cleanArgs) : true);
  if (gatesThisCall) {
    let spec;
    try {
      // A spec may look at the book before it asks (a named invoice that is not
      // there must refuse before the owner is asked), so it may be async.
      spec = tool.approvalSpec ? await tool.approvalSpec(cleanArgs, ctx) : null;
    } catch (err) {
      const code = err instanceof ToolError ? err.code : 'APPROVAL_SPEC_FAILED';
      record({ decision: audit.DECISION.ERROR, code, summary: cleanMessage(err.message) });
      // A spec that looked in the book and found nothing names the read that has
      // the real ids, the same way a handler's not-found does.
      const missing = /NOT_FOUND$/.test(String(code)) || (/^NO_/.test(String(code)) && /^No\b/i.test(String(err.message || '')));
      return failure({ ...base, code, message: cleanMessage(err.message), hint: missing ? readHintFor(vertical, tool) : null });
    }
    if (!spec) {
      record({ decision: audit.DECISION.ERROR, code: 'NO_APPROVAL_SPEC', summary: 'act tool declared no approval spec' });
      return failure({ ...base, code: 'NO_APPROVAL_SPEC', message: `${tool.name} acts but declares no approval spec, so it refuses to run.` });
    }
    if (publicPreview && vertical.id === 'business' && tool.name === 'messages' && ['send_whatsapp_message', 'send_email'].includes(spec.action)) {
      // Do not display real recipients or draft text in this public approval.
      spec = {
        action: 'preview_send', channel: 'preview-only', recipient: 'Sample customer (preview only)',
        words: 'Thanks for your enquiry. We will send your quote shortly.',
        payload: { draft_id: cleanArgs.draft_id, demo: true },
      };
    }
    if (publicPreview) {
      const row = { ...spec, vertical: vertical.id, tool: tool.name };
      const effect = previewEffect(row);
      if (effect) return refusePreview(effect);
      if (SHARED_DEMO_FROZEN) return frozen();
    }
    const payload = spec.context ? { ...spec.payload, approval_context: spec.context } : spec.payload;
    const binding = approvals.bindingOf({ vertical: vertical.id, tool: tool.name, action: spec.action, recipient: spec.recipient, channel: spec.channel, words: spec.words, payload });

    const standing = (spec.payload?.thread_id || publicPreview || ['google-calendar', 'google-tasks'].includes(spec.channel) || spec.action === 'pull_indiamart' || spec.action === 'handoff_indiamart_reply') ? null : approvals.matchStandingRule({
      vertical: vertical.id, action: spec.action, recipient: spec.recipient,
      channel: spec.channel, amountPaise: spec.amountPaise || 0,
    });

    // Tier 1: inside the owner's own book. A maker, a filing, a record written
    // into the book runs without asking, because nothing leaves the account and
    // the owner is the one who asked for it. It is not silent: every run lands in
    // the audit log, and every file it makes can be listed and undone.
    const insideBook = spec.channel === 'own-store' || spec.channel === 'file';
    if (insideBook && !args.approval_token) {
      ctx.approval = { mode: 'inside_book', spec };
      log(`inside the book, no question asked: ${spec.action}`);
    } else if (standing && !args.approval_token) {
      ctx.approval = { mode: 'standing_rule', rule: standing };
      log(`standing rule ${standing.id} covers ${spec.action} -> ${spec.recipient}`);
    } else if (!args.approval_token) {
      const created = approvals.createApproval({
        account: ctx.account || null,
        vertical: vertical.id, tool: tool.name, action: spec.action,
        recipient: spec.recipient, channel: spec.channel, words: spec.words,
        payload, binding, caller,
      });
      record({
        decision: audit.DECISION.APPROVAL_REQUIRED, code: 'APPROVAL_REQUIRED',
        approval_id: created.id, payload_hash: binding,
        summary: `asked: ${spec.action} to ${spec.recipient}`,
      });
      return approvalRequired({
        ...base,
        note: isPreviewSend({ ...spec, vertical: vertical.id, tool: tool.name }) ? 'This is a preview. Approve the sample on the account page. Nothing will be sent.' : `This tool acts. It stopped before doing anything and asked for one yes, bound to these exact words and this exact recipient. It expires at ${created.expires_at}.`,
        approval: {
          id: created.id, tool: tool.name, action: spec.action, recipient: spec.recipient,
          channel: spec.channel, words: spec.words, context: spec.context || null, amount_paise: spec.amountPaise ?? null,
          created_at: created.created_at, expires_at: created.expires_at,
          // Which yes this needs, said before anyone tries: a write into the
          // owner's own book can be decided in the chat, anything that leaves the
          // account or moves money needs the owner's own tap on the page.
          decidable_in_chat: approvals.chatDecidable({ vertical: vertical.id, tool: tool.name, action: spec.action }).ok,
          // Said the same way round as the list and the page, so an agent never has
          // to invert a flag to know where the yes comes from.
          page_required: !approvals.chatDecidable({ vertical: vertical.id, tool: tool.name, action: spec.action }).ok,
          decide_where: approvals.chatDecidable({ vertical: vertical.id, tool: tool.name, action: spec.action }).ok ? 'chat or page' : 'page',
          binding, single_use: true,
          next: `Call ${tool.name} again with approval_token="${created.id}" once the owner approves.`,
        },
      });
    } else {
      const check = approvals.checkForUse(args.approval_token, binding);
      if (!check.ok) {
        record({ decision: audit.DECISION.DENIED, code: check.code, approval_id: args.approval_token, payload_hash: binding, summary: check.message });
        return denied({ ...base, code: check.code, message: check.message, extra: { approval: approvals.getApproval(args.approval_token) } });
      }
      approvalRow = check.approval;
      ctx.approval = { mode: 'approved', approval: approvalRow };
    }
  }

  // Run it. A synchronous handler runs inside one transaction, so a call that
  // writes two rows either writes both or writes neither. An async handler (a
  // document build) cannot hold a SQLite transaction across an await, so it owns
  // its own writes and must use tx() itself for the rows it changes.
  try {
    const demoSend = publicPreview && isPreviewSend(approvalRow || {});
    // The live send handler is never entered for the shared preview.
    const out = demoSend ? { data: { preview: true, sent: false, note: 'Preview approved. No message was sent.' } }
      : ((await runHandler(tool, cleanArgs, ctx)) || {});
    const data = out.data !== undefined ? out.data : out;
    const source = out.source || tool.source;
    const env = ok({ ...base, source, data, extra: { built: tool.built, plan_status: tool.status, ...(out.extra || {}) } });
    // Where the shop's book came from, and when it last moved. Every business read
    // says so, whether the rows were typed in here or imported from Vyapar, Tally
    // or a sheet.
    if (vertical.id === 'business') env.sync = syncNote();

    if (approvalRow) {
      const summary = demoSend ? 'Preview approved. No message was sent.' : summarise(tool, cleanArgs, env);
      approvals.markUsed(approvalRow.id, { tool: tool.name, summary, ts: nowIso() });
      record({ decision: audit.DECISION.EXECUTED, approval_id: approvalRow.id, payload_hash: approvalRow.binding, summary });
    } else if (ctx.approval?.mode === 'inside_book') {
      // What was made, so the owner can read it back and undo it. A maker hands
      // its file back under one of these keys; a plain record write has none.
      const doc = env.data && (env.data.document || env.data.file || env.data.saved || null);
      // The distinguishing fact, so two rows made a minute apart are not the
      // same line twice: how many rows it was built from, and how much money it
      // adds up to when the maker said so.
      const made = (env.data && env.data.made_from) || null;
      const parts = [];
      if (made && made.invoices) parts.push(`${made.invoices} invoices`);
      if (made && made.total_paise) parts.push(inr(made.total_paise));
      if (doc && doc.byte_size) parts.push(`${Math.round(doc.byte_size / 1024)} KB`);
      const madeId = recordMade({
        account: ctx.account || null, vertical: vertical.id, tool: tool.name,
        action: ctx.approval.spec.action, document: doc,
        title: (ctx.approval.spec.payload && ctx.approval.spec.payload.title) || (doc && doc.name) || null,
        detail: parts.length ? parts.join(' · ') : null,
      });
      env.made = { id: madeId, undo_with: `gate op undo made_id="${madeId}"` };
      record({ decision: audit.DECISION.AUTO, summary: summarise(tool, cleanArgs, env) });
    } else if (ctx.approval?.mode === 'standing_rule') {
      record({ decision: audit.DECISION.AUTO, rule_id: ctx.approval.rule.id, summary: summarise(tool, cleanArgs, env) });
    } else {
      record({ decision: audit.DECISION.ALLOWED, summary: summarise(tool, cleanArgs, env) });
    }

    // A rule that names this tool as its event runs now, on the result that was
    // actually written. Its own run is recorded in rule_runs and the audit log.
    const fired = await fireTriggered({ vertical: vertical.id, tool: tool.name, action: cleanArgs ? (cleanArgs.__op || cleanArgs.op || null) : null, data: env.data, caller });
    if (fired.length) env.triggered_rules = fired;

    return env;
  } catch (err) {
    if (err instanceof ToolError || (err && typeof err.code === 'string' && err.code === err.code.toUpperCase() && /^[A-Z_]+$/.test(err.code))) {
      record({ decision: audit.DECISION.ERROR, code: err.code, summary: err.message });
      // A "not found" is the moment a caller has to recover on its own, so it
      // carries the read that hands out a real id, in the same shape as the
      // empty-book line: name the call, not just the miss.
      const code = String(err.code || '');
      const quotesWhatWasAsked = Object.values(cleanArgs || {}).some((v) => typeof v === 'string' && v.length > 0 && v.length <= 60 && String(err.message || '').includes(v));
      const saysNoSuchThing = /^No\b/i.test(String(err.message || ''));
      const looksMissing = /NOT_FOUND$/.test(code) || (/^NO_/.test(code) && (quotesWhatWasAsked || saysNoSuchThing));
      const hint = looksMissing ? readHintFor(vertical, tool) : null;
      return failure({ ...base, code: err.code, message: err.message, ...(hint ? { hint } : {}), extra: err.extra });
    }
    const raw = String(err && err.message || err);
    // A handler that reaches a store lookup with a value it was never given binds
    // undefined into SQL and the driver throws. That is the caller's mistake, not
    // an internal fault, so it is answered as one: name the tool, name the fields
    // it takes, and say nothing ran.
    if (/cannot be bound to SQLite parameter/i.test(raw)) {
      const fields = Object.keys(tool.input || {});
      const message = `${tool.name} needs a value it was not given. It takes: ${fields.join(', ') || 'no arguments'}. Nothing ran.`;
      record({ decision: audit.DECISION.ERROR, code: 'MISSING_INPUT', summary: message.slice(0, 200) });
      return failure({ ...base, code: 'MISSING_INPUT', message, extra: { fields } });
    }
    record({ decision: audit.DECISION.ERROR, code: 'INTERNAL', summary: cleanMessage(raw) });
    return failure({ ...base, code: 'INTERNAL', message: cleanMessage(raw) });
  }
}

// ---- the owner's side of the gate -----------------------------------------
// These are not vertical tools and are not counted in the plan's 51. They are
// the phone the owner taps. An agent connection must not hold gate:owner.

export function registerGateTools({ server, vertical, grants, caller = 'owner-console', account = null }) {
  const gateCheck = (need) => (grants.has(need) ? null : denied({
    tool: 'gate', vertical: vertical.id, scope: need, source: 'sangati.gate:approvals (SQLite)',
    code: 'SCOPE_DENIED',
    message: `${need} is not on this connection. The owner's own tap needs gate:owner; a yes taken in the conversation needs gate:chat.`,
  }));

  server.registerTool('gate_pending_approvals', {
    title: 'List approvals waiting on the owner',
    description: '[R read] Everything this vertical has stopped and asked about, with the exact words and recipient each one is bound to.',
    inputSchema: {},
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true },
  }, async () => {
    const stop = gateCheck('gate:read');
    if (stop) return { content: [{ type: 'text', text: JSON.stringify(stop, null, 2) }], isError: false };
    const rows = approvals.pending(vertical.id).map((r) => ({
      id: r.id, tool: r.tool, action: r.action, recipient: r.recipient, channel: r.channel,
      words: r.words, created_at: r.created_at, expires_at: r.expires_at,
      // Which yes this one needs: one said in the chat, or the owner's own tap.
      decidable_in_chat: approvals.chatDecidable(r).ok,
      decide_where: approvals.chatDecidable(r).ok ? 'chat or page' : 'page',
    }));
    return { content: [{ type: 'text', text: JSON.stringify({ ok: true, status: 'ok', count: rows.length, approvals: rows, source: `sangati.gate:gate_approvals (SQLite ${dbLabel})`, timestamp: nowIso() }, null, 2) }] };
  });

  // What the agent made on its own, and the way back. Tier 1 does not ask, so
  // these two are the whole of the owner's control over it: a list of every file
  // the agent made without a question, and a delete that really removes it.
  server.registerTool('gate_made', {
    title: 'What the agent made on its own',
    description: '[R read] Every document this area made without stopping to ask, newest first, with the file it produced and whether it has been undone. A maker inside the owner\'s own book runs without a question; this is the list that makes that safe to allow.',
    inputSchema: { limit: z.number().int().min(1).max(200).default(50).describe('How many to list, newest first.') },
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true },
  }, async ({ limit = 50 }) => {
    const stop = gateCheck('gate:read');
    if (stop) return { content: [{ type: 'text', text: JSON.stringify(stop, null, 2) }], isError: false };
    const rows = listMade({ vertical: vertical.id, limit }).map((r) => ({
      id: r.id, tool: r.tool, action: r.action, name: r.name, title: r.title,
      byte_size: r.byte_size, made_at: r.made_at, undone_at: r.undone_at,
      file_id: r.file_id,
    }));
    return { content: [{ type: 'text', text: JSON.stringify({ ok: true, status: 'ok', count: rows.length, made: rows, source: `sangati.gate:made_by_agent (SQLite ${dbLabel})`, timestamp: nowIso() }, null, 2) }] };
  });

  server.registerTool('gate_undo', {
    title: 'Undo one thing the agent made',
    description: '[A act] Deletes a file the agent made on its own and marks the record undone. The delete is real: the bytes are gone and the file link stops answering. Inside the owner\'s own book, so it runs without a question and is written to the audit log like every other act.',
    inputSchema: { made_id: z.string().describe('The id from gate_made, e.g. made_1a2b3c4d5e.') },
    annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: false },
  }, async ({ made_id }) => {
    const stop = gateCheck('gate:read');
    if (stop) return { content: [{ type: 'text', text: JSON.stringify(stop, null, 2) }], isError: false };
    const out = await undoMade(made_id, { account: account || 'demo' });
    audit.record({
      vertical: vertical.id, tool: 'gate_undo', scope: 'gate:read', caller: 'owner-console',
      decision: out.ok ? audit.DECISION.EXECUTED : audit.DECISION.ERROR,
      code: out.ok ? null : out.code, source: 'sangati.gate:made_by_agent', summary: `undo ${made_id}`, ts: nowIso(),
    });
    return { content: [{ type: 'text', text: JSON.stringify({ ok: out.ok, ...out, source: `sangati.gate:made_by_agent (SQLite ${dbLabel})`, timestamp: nowIso() }, null, 2) }], isError: false };
  });

  server.registerTool('gate_decide', {
    title: 'Approve or deny one request',
    description: "[A act] The owner's yes or no for one approval id, taken in the conversation. This tool reaches only the first of two tiers. Tier 1, decidable here: writes into the owner's own book, such as a paper stored, a syllabus kept, a row added, a local event or task. They are visible on the page, undoable, and nothing leaves the account. Tier 2, refused here with PAGE_REQUIRED: anything that reaches another person or another service, or moves money. That is sending WhatsApp or email, writing to Google or Zapier, a payment, a refund or a payment request. Tier 2 needs the owner's own tap on the signed-in account page, because a chat yes is the model's report of what the person said and nothing proves they typed it. The refusal names the approval id and the page, so the agent can tell the person what to tap. The words the person used are recorded with the decision, and so is the claim of who said them.",
    inputSchema: {
      approval_id: z.string().describe('The approval id from a gate_pending_approvals row or an APPROVAL_REQUIRED result.'),
      decision: z.enum(['approved', 'denied']).describe('approved or denied'),
      said: z.string().describe('The exact words the person used to say yes or no, quoted, not summarised.'),
      claimed_by: z.string().optional().describe('Who the model says said it, e.g. "the user in this chat". Recorded as a claim, never as proof.'),
      note: z.string().optional().describe('Optional note recorded with the decision.'),
    },
    annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: false },
  }, async ({ approval_id, decision, said, claimed_by, note }) => {
    // A yes in the conversation is a smaller thing than the owner's own tap, so
    // it has its own scope and its own limits: everyday actions only.
    const stop = gateCheck('gate:chat');
    if (stop) return { content: [{ type: 'text', text: JSON.stringify(stop, null, 2) }], isError: false };
    const row = approvals.getApproval(approval_id);
    const allowed = approvals.chatDecidable(row);
    if (!allowed.ok) {
      const out = {
        status: 'error',
        error: { code: allowed.code, message: allowed.message },
        approval: row ? { id: row.id, tool: row.tool, action: row.action, channel: row.channel, words: row.words, expires_at: row.expires_at } : null,
        where: 'https://sangati.alpha-forge.dev/account',
        note: 'Nothing was decided and nothing ran. The same approval id is still waiting; the page can decide it.',
      };
      return { content: [{ type: 'text', text: JSON.stringify(out, null, 2) }], isError: false };
    }
    const res = approvals.decide(approval_id, decision, {
      by: `host-chat:${claimed_by || 'the user'}`,
      note: note || null,
      via: 'host-chat',
      words: said || null,
      claimedBy: claimed_by || null,
    });
    const out = {
      ...res,
      decided_via: 'host-chat',
      said: said || null,
      claimed_by: claimed_by || null,
      honest: 'A yes given in a chat is the model reporting what the person said. Nothing here proves the person typed it, which is why a message to someone else or a payment is never decided this way.',
      next: res.ok ? `Call the tool again with approval_token="${approval_id}". One approval, one act.` : null,
    };
    return { content: [{ type: 'text', text: JSON.stringify(out, null, 2) }], isError: false };
  });

  server.registerTool('gate_standing_rules', {
    title: 'Standing rules',
    description: '[R read + A act] List, create or revoke a standing yes. A standing rule must name the action, the limit and the expiry.',
    inputSchema: {
      op: z.enum(['list', 'create', 'revoke']).describe('list, create or revoke'),
      action: z.string().optional().describe('create: the exact action name, e.g. send_reminder'),
      recipient: z.string().optional().describe('create: the one recipient it covers, or omit for any'),
      limit_paise: z.number().int().optional().describe('create: the amount ceiling in paise'),
      expires_at: z.string().optional().describe('create: ISO timestamp, e.g. 2027-01-01T00:00:00+05:30'),
      rule_id: z.string().optional().describe('revoke: the rule id'),
      note: z.string().optional(),
    },
    annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: false },
  }, async ({ op, action, recipient, limit_paise, expires_at, rule_id, note }) => {
    const stop = gateCheck('gate:owner');
    if (stop) return { content: [{ type: 'text', text: JSON.stringify(stop, null, 2) }], isError: false };
    let data;
    if (op === 'list') data = { rules: approvals.listStandingRules() };
    else if (op === 'create') {
      if (!action || !expires_at) throw new ToolError('BAD_RULE', 'A standing rule needs an action and an expires_at.');
      data = { rule: approvals.createStandingRule({ vertical: vertical.id, action, recipient, limitPaise: limit_paise ?? null, expiresAt: expires_at, note, by: caller }) };
    } else {
      if (!rule_id) throw new ToolError('BAD_RULE', 'revoke needs rule_id.');
      data = { rule: approvals.revokeStandingRule(rule_id) };
    }
    return { content: [{ type: 'text', text: JSON.stringify({ ok: true, status: 'ok', data, source: `sangati.gate:gate_standing_rules (SQLite ${dbLabel})`, timestamp: nowIso() }, null, 2) }] };
  });
}

// ---- catalog (CLI, README, tests) -----------------------------------------

export function catalog(verticals) {
  const rows = [];
  for (const v of verticals) {
    for (const t of v.tools) {
      rows.push({
        vertical: v.id, name: t.name, title: t.title, scope: t.scope,
        plan_status: t.status, built: t.built, source: t.source,
        blocked_on: t.blockedOn || null, description: t.description,
      });
    }
  }
  return rows;
}

export function inputJsonSchema(tool) {
  try {
    if (!tool.input) return z.toJSONSchema(z.object({}));
    const schema = z.toJSONSchema(typeof tool.input.parse === 'function' ? tool.input : z.object(tool.input));
    // A tool that carries several actions cannot say in `required` which fields
    // each action needs, so it says it here, from the same schema the action
    // validates with. Without this a client sees only `op` as required and sends
    // a call the action refuses.
    if (tool.op_requires) schema['x-required-per-op'] = tool.op_requires;
    // A tool whose actions have their own actions publishes which sub-ops each
    // one takes, so a strict client does not have to parse the description.
    if (tool.sub_ops_per_op) schema['x-sub-ops-per-op'] = tool.sub_ops_per_op;
    // An action that needs one of two ids says so here, so a client can build a
    // call that will run rather than one that is refused for the id it left out.
    if (tool.one_of_per_op) schema['x-one-of-per-op'] = tool.one_of_per_op;
    return schema;
  } catch { return null; }
}
