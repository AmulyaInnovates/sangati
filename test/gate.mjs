#!/usr/bin/env node
// The gate, tested from the two sides it has.
//
// An agent holds a licence key and nothing else. Over MCP it can raise an
// approval and it can call gate_decide, so the question this file answers is the
// one that matters: what can that agent approve by itself?
//
//   tier 1  a write into the owner's own book     yes, from the chat
//   tier 2  anything that leaves the account,     no: the owner's own tap on the
//           reaches a person, or moves money      signed-in page, and nowhere else
//
// The attack it reproduces: raise a send or a payment, call gate_decide over MCP
// with the key the agent already holds, then re-call the tool with the token. The
// decision must be refused, the approval must still be waiting, and the tool must
// still refuse to run. Then the same approval is decided the way a person does
// it, on the page, and it goes through.
//
//   node test/gate.mjs

import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const dir = mkdtempSync(join(tmpdir(), 'sangati-gate-'));
process.env.SANGATI_DB = join(dir, 'test.db');
process.env.SANGATI_OUTBOX = join(dir, 'outbox');
process.env.SANGATI_LOG_DIR = join(dir, 'logs');
process.env.SANGATI_ROOT = dir;

const { ensureSeeded, all } = await import('../src/shared/db.mjs');
const { dispatch, registerGateTools } = await import('../src/shared/registry.mjs');
const { VERTICALS_BY_ID } = await import('../src/shared/verticals.mjs');
const { ScopeSet } = await import('../src/shared/scopes.mjs');
const approvals = await import('../src/shared/approval.mjs');

await ensureSeeded();

let pass = 0;
let fail = 0;
async function check(name, fn) {
  try { await fn(); pass += 1; console.log(`  ok    ${name}`); }
  catch (err) { fail += 1; console.log(`  FAIL  ${name} -> ${err.message}`); }
}
function assert(cond, msg) { if (!cond) throw new Error(msg || 'assertion failed'); }

// A stand-in for the MCP server: it keeps the handlers so a test can call them
// the way a host would, with the same grants the hosted surface hands out.
function gateHandlers(verticalId, scopes) {
  const handlers = {};
  const server = { registerTool: (name, def, fn) => { handlers[name] = { def, fn }; } };
  registerGateTools({ server, vertical: VERTICALS_BY_ID[verticalId], grants: new ScopeSet(scopes), caller: 'test' });
  return handlers;
}

// What the hosted MCP surface grants: the area's scopes, gate:read and gate:chat.
// gate:owner is never in a connection's hands.
const mcpScopes = (area) => [`${area}:R`, `${area}:D`, `${area}:A`, 'gate:read', 'gate:chat'];

const decideOverMcp = async (handlers, approvalId, said = 'yes, go ahead') => {
  const out = await handlers.gate_decide.fn({ approval_id: approvalId, decision: 'approved', said, claimed_by: 'the user in this chat' });
  const text = out.content[0].text;
  return JSON.parse(text);
};

const tool = (verticalId, name) => VERTICALS_BY_ID[verticalId].tools.find((t) => t.name === name);

// ---- tier 1: a write into the owner's own book, decided in the chat ---------

const educationGate = gateHandlers('education', mcpScopes('education'));

await check('tier 1: a syllabus is kept with no question at all, and it lands', async () => {
  // Inside the owner's own book nothing is asked. What makes that safe is the made
  // row and the undo, so the test holds both: it ran, it wrote, and it left a row
  // naming what it made.
  const vertical = VERTICALS_BY_ID.education;
  const args = { op: 'add', subject: 'Physics', text: 'Units and measurements. Motion in a straight line.' };
  const ran = await dispatch({ vertical, tool: tool('education', 'syllabus'), args, grants: new ScopeSet(mcpScopes('education')), caller: 'test' });
  assert(ran.status === 'ok', `expected it to run, got ${ran.status} ${ran.error && ran.error.code}`);
  assert(JSON.stringify(ran.data).includes('Units'), 'the syllabus body did not land');
  assert(ran.made && ran.made.id, 'an act that asked nothing must leave a made row');
  assert(/undo/.test(ran.made.undo_with || ''), `the made row does not say how to undo it: ${ran.made.undo_with}`);
});

// ---- tier 2: a message to a person, refused over MCP -----------------------

const financeGate = gateHandlers('finance', mcpScopes('finance'));

function aBill() {
  const id = 'bill_gate_test';
  all('DELETE FROM fin_bills WHERE id = ?', id);
  all(`INSERT INTO fin_bills (id, vendor, description, amount_paise, issued_on, due_on, status, source, recorded_at)
       VALUES (?, 'Gate Vendor', 'Gate test bill', 125000, '2026-12-01', '2026-12-20', 'due', 'typed', '2026-12-01T00:00:00Z')`, id);
  return id;
}

await check('sending a WhatsApp message cannot be approved over MCP', async () => {
  const vertical = VERTICALS_BY_ID.finance;
  const billId = aBill();
  const args = { op: 'request_payment', bill_id: billId, to: '+919560661100' };
  const asked = await dispatch({ vertical, tool: tool('finance', 'bills'), args, grants: new ScopeSet(mcpScopes('finance')), caller: 'test' });
  assert(asked.status === 'approval_required', `expected a yes, got ${asked.status} ${asked.error && asked.error.code}`);
  assert(asked.approval.decidable_in_chat === false, 'a send must say it needs the page');
  assert(asked.approval.decide_where === 'page', asked.approval.decide_where);

  const decided = await decideOverMcp(financeGate, asked.approval.id);
  assert(decided.ok !== true, 'the chat approved a send: that is the hole');
  assert(decided.error && decided.error.code === 'PAGE_REQUIRED', `expected PAGE_REQUIRED, got ${JSON.stringify(decided.error)}`);
  assert(String(decided.error.message).includes(asked.approval.id), 'the refusal must name the approval id');
  assert(/\/account/.test(String(decided.error.message)), 'the refusal must say where the owner taps');

  const stillWaiting = approvals.getApproval(asked.approval.id);
  assert(stillWaiting.status === 'pending', `the approval is ${stillWaiting.status}, it should still be waiting`);

  const ran = await dispatch({ vertical, tool: tool('finance', 'bills'), args: { ...args, approval_token: asked.approval.id }, grants: new ScopeSet(mcpScopes('finance')), caller: 'test' });
  assert(ran.status !== 'ok', 'the send ran on an approval the chat refused');
  assert(ran.error && /APPROVAL|NOT_APPROVED|PENDING/.test(String(ran.error.code)), `unexpected code ${ran.error && ran.error.code}`);
});

await check('sending an email cannot be approved over MCP', async () => {
  const vertical = VERTICALS_BY_ID.business;
  const grants = new ScopeSet(mcpScopes('business'));
  const drafted = await dispatch({ vertical, tool: tool('business', 'messages'), args: { op: 'draft_email', to: 'buyer@example.com', purpose: 'followup' }, grants, caller: 'test' });
  assert(drafted.status === 'ok', `could not draft: ${drafted.status} ${drafted.error && drafted.error.code}`);
  const asked = await dispatch({ vertical, tool: tool('business', 'messages'), args: { op: 'send_email', draft_id: drafted.data.draft_id }, grants, caller: 'test' });
  assert(asked.status === 'approval_required', `expected a yes, got ${asked.status} ${asked.error && asked.error.code}`);
  assert(asked.approval.decidable_in_chat === false, 'a send must say it needs the page');

  const gate = gateHandlers('business', mcpScopes('business'));
  const decided = await decideOverMcp(gate, asked.approval.id);
  assert(decided.ok !== true && decided.error.code === 'PAGE_REQUIRED', `expected PAGE_REQUIRED, got ${JSON.stringify(decided).slice(0, 160)}`);
});

await check('a request for money cannot be approved over MCP', async () => {
  const vertical = VERTICALS_BY_ID.finance;
  const grants = new ScopeSet(mcpScopes('finance'));
  const billId = aBill();
  // Asking the customer for money leaves the account, so it is the action that
  // must not be decidable in a chat. Marking a bill paid is tier 1 now and moves
  // no money at all, which is why it is no longer the example here.
  const asked = await dispatch({ vertical, tool: tool('finance', 'bills'), args: { op: 'request_payment', bill_id: billId, to: '+919000000011' }, grants, caller: 'test' });
  assert(asked.status === 'approval_required', `expected a yes, got ${asked.status} ${asked.error && asked.error.code}`);
  assert(asked.approval.decidable_in_chat === false, 'a payment must not be decidable in a chat');
  const decided = await decideOverMcp(financeGate, asked.approval.id);
  assert(decided.ok !== true && decided.error.code === 'PAGE_REQUIRED', `expected PAGE_REQUIRED, got ${JSON.stringify(decided).slice(0, 160)}`);
});

// ---- the same approvals, decided the way a person does it ------------------

await check('the page still decides a send, and then it runs', async () => {
  const vertical = VERTICALS_BY_ID.finance;
  const grants = new ScopeSet(mcpScopes('finance'));
  const billId = aBill();
  const args = { op: 'request_payment', bill_id: billId, to: '+919560661100' };
  const asked = await dispatch({ vertical, tool: tool('finance', 'bills'), args, grants, caller: 'test' });
  // This is the page's path: the owner's session is checked at the endpoint, and
  // the decision is recorded as the owner's own tap.
  const decided = approvals.decide(asked.approval.id, 'approved', { by: 'owner', via: 'page', note: 'test: the owner tapped it' });
  assert(decided.ok === true, `the page could not decide it: ${JSON.stringify(decided).slice(0, 160)}`);
  const ran = await dispatch({ vertical, tool: tool('finance', 'bills'), args: { ...args, approval_token: asked.approval.id }, grants, caller: 'test' });
  assert(ran.status === 'ok', `the send did not run after the page's yes: ${ran.status} ${ran.error && ran.error.code}`);
  assert(ran.data.transport === 'outbox', `expected the outbox in a test, got ${ran.data.transport}`);
});

// ---- the list itself -------------------------------------------------------

await check('the tier is decided by tool and action, not by the channel a row happens to carry', async () => {
  const { decideWhere } = await import('../src/shared/chat-tier.mjs');
  // The tester's trap: the same send recorded with a local-looking channel.
  for (const channel of ['whatsapp', 'shop-book', 'own-store']) {
    const row = { vertical: 'business', tool: 'messages', action: 'send_whatsapp_message', channel };
    assert(decideWhere(row).where === 'page', `a WhatsApp send recorded as ${channel} was treated as local`);
    assert(approvals.chatDecidable(row).ok === false, `a WhatsApp send recorded as ${channel} was chat-decidable`);
  }
  // And a booking that reads "own-store" with a VERIFY recipient.
  assert(decideWhere({ vertical: 'health', tool: 'appointments', action: 'book_appointment', channel: 'own-store' }).where === 'page', 'a clinic booking was treated as local');
  // Local writes still are local.
  for (const row of [
    { vertical: 'education', tool: 'syllabus', action: 'store_syllabus' },
    { vertical: 'business', tool: 'customers', action: 'add_customer' },
    { vertical: 'finance', tool: 'savings', action: 'add_savings_goal' },

    { vertical: 'everyday', tool: 'parcels', action: 'receive_parcel' },
  ]) assert(decideWhere(row).where === 'chat', `${row.tool}.${row.action} should be a chat yes`);
  // Anything nobody classified needs the page.
  assert(decideWhere({ vertical: 'x', tool: 'nothing', action: 'new' }).where === 'page', 'an unclassified action was treated as local');
});

await check('every action that can raise an approval is on one list or the other', async () => {
  // A new action must be placed by hand, not inherited: the default is the page,
  // and this walk fails until someone says which it is.
  const { isListed } = await import('../src/shared/chat-tier.mjs');
  const CANDIDATES = ['test', 'A test value', 1, 10, true, [], {}, '2026-01-01'];
  const SKIP = /^(to|phone|email|address|channel|from)$/i;
  const shapeOf = (t) => (!t.input ? {} : (typeof t.input.parse === 'function' ? (t.input.shape || {}) : t.input));
  const valueFor = (f) => { for (const c of CANDIDATES) { try { if (f.safeParse(c).success) return c; } catch { /* next */ } } return null; };
  const seen = new Map();
  let tier1 = 0;
  for (const vertical of Object.values(VERTICALS_BY_ID)) {
    const grants = new ScopeSet([`${vertical.id}:R`, `${vertical.id}:D`, `${vertical.id}:A`]);
    for (const t of vertical.tools) {
      for (const op of t.ops) {
        const args = { op };
        for (const [k, f] of Object.entries(shapeOf(t))) {
          if (k === 'op' || SKIP.test(k) || !f || typeof f.safeParse !== 'function') continue;
          const v = valueFor(f);
          if (v !== null) args[k] = v;
        }
        let env;
        try { env = await dispatch({ vertical, tool: t, args, grants, caller: 'test' }); } catch { continue; }
        if (env && env.status === 'ok' && env.made && env.made.id) tier1 += 1;
        if (!env || !env.error || env.error.code !== 'APPROVAL_REQUIRED') continue;
        seen.set(`${vertical.id}/${t.name}:${env.approval.action}`, { vertical: vertical.id, tool: t.name, action: env.approval.action });
        approvals.decide(env.approval.id, 'approved', { by: 'owner', via: 'page' });
        try { await dispatch({ vertical, tool: t, args: { ...args, approval_token: env.approval.id }, grants, caller: 'test' }); } catch { /* the walk only needs the raise */ }
      }
    }
  }
  const unlisted = [...seen.values()].filter((r) => !isListed(r)).map((r) => `${r.vertical}/${r.tool}:${r.action}`);
  assert(unlisted.length === 0, `these can raise an approval and are on neither list: ${unlisted.join(', ')}`);
  // Two tiers are reachable from a schema-built call: the ones that ask, and the
  // ones inside the book that now run and leave a made row. Together they have to
  // cover the tree, or the walk is not walking it.
  assert(seen.size + tier1 >= 30, `only ${seen.size} approvals and ${tier1} inside-the-book acts were reached`);
});

await check('the page_required flag on the list is what the gate would decide', async () => {
  // An agent reads the list and tells the person "I can approve this here". If the
  // flag and the enforcement come from different places they disagree, and the
  // agent says something that is not true. This walks every approval any op can
  // raise and holds the two together.
  const { sentenceFor } = await import('../src/shared/approval-sentence.mjs');
  const CANDIDATES = ['test', 'A test value', 1, 10, true, [], {}, '2026-01-01'];
  const SKIP = /^(to|phone|email|address|channel|from)$/i;
  const shapeOf = (t) => (!t.input ? {} : (typeof t.input.parse === 'function' ? (t.input.shape || {}) : t.input));
  const valueFor = (f) => { for (const c of CANDIDATES) { try { if (f.safeParse(c).success) return c; } catch { /* next */ } } return null; };
  const disagree = [];
  let seen = 0;
  for (const vertical of Object.values(VERTICALS_BY_ID)) {
    const grants = new ScopeSet([`${vertical.id}:R`, `${vertical.id}:D`, `${vertical.id}:A`]);
    for (const t of vertical.tools) {
      for (const op of t.ops) {
        const args = { op };
        for (const [k, f] of Object.entries(shapeOf(t))) {
          if (k === 'op' || SKIP.test(k) || !f || typeof f.safeParse !== 'function') continue;
          const v = valueFor(f);
          if (v !== null) args[k] = v;
        }
        let env;
        try { env = await dispatch({ vertical, tool: t, args, grants, caller: 'test' }); } catch { continue; }
        if (!env || !env.error || env.error.code !== 'APPROVAL_REQUIRED') continue;
        seen += 1;
        const row = approvals.getApproval(env.approval.id);
        const flag = sentenceFor(row).page_required;
        const gate = !approvals.chatDecidable(row).ok;
        if (flag !== gate) disagree.push(`${vertical.id}/${t.name}:${op} list says page_required=${flag}, gate says ${gate ? 'page' : 'chat'}`);
        if (env.approval.decidable_in_chat === flag) disagree.push(`${vertical.id}/${t.name}:${op} decidable_in_chat=${env.approval.decidable_in_chat} but page_required=${flag}`);
        approvals.decide(env.approval.id, 'approved', { by: 'owner', via: 'page' });
        try { await dispatch({ vertical, tool: t, args: { ...args, approval_token: env.approval.id }, grants, caller: 'test' }); } catch { /* only the flag matters here */ }
      }
    }
  }
  assert(seen >= 3, `only ${seen} approvals were reached`);
  assert(disagree.length === 0, disagree.slice(0, 6).join(' | '));
});

await check('the outbound-looking actions are all on the page side', async () => {
  const { decideWhere } = await import('../src/shared/chat-tier.mjs');
  // Named with a vertical and tool that no other rule covers, so the answer comes
  // from the action alone: these must be page-required on their own name.
  const alone = (action) => decideWhere({ vertical: 'zzz', tool: 'zzz', action }).where;
  for (const action of ['send_whatsapp_message', 'send_email', 'send', 'send_payment_link', 'request_payment', 'payment_link', 'pay_emi', 'pay', 'book_appointment', 'google_write', 'zapier', 'fill_form', 'move_event', 'create_event', 'create_task']) {
    assert(alone(action) === 'page', `${action} was treated as a local write`);
  }
});

await check('a calendar move or a task add needs the page even with no Google token set', async () => {
  const { decideWhere } = await import('../src/shared/chat-tier.mjs');
  for (const row of [
    { vertical: 'time', tool: 'calendar', action: 'move_event' },
    { vertical: 'time', tool: 'calendar', action: 'create_event' },
    { vertical: 'time', tool: 'tasks', action: 'create_task' },
  ]) {
    assert(decideWhere(row).where === 'page', `${row.tool}.${row.action} was chat-approvable`);
  }
});

await check('the published test key is refused, and a live demo key is not', async () => {
  const { readFileSync } = await import('node:fs');
  const { verifyToken } = await import('../src/shared/licence-key.mjs');
  const published = JSON.parse(readFileSync('public/revoked-demo-key.json', 'utf8'));
  const check = verifyToken(published.key);
  assert(check.ok === false, 'the published revoked key still verifies');
  assert(/called back/.test(String(check.reason)), check.reason);
  assert(check.key_id === published.key_id, `${check.key_id} vs ${published.key_id}`);
  // And a key nobody revoked still works, so the check is not refusing everything.
  const live = JSON.parse(readFileSync('public/demo-keys.json', 'utf8')).keys.business;
  const liveCheck = verifyToken(live);
  assert(liveCheck.ok === true, `a live demo key was refused: ${liveCheck.reason}`);
});

await check('every rule still names a tool that exists, so a rename cannot quietly drop a guard', async () => {
  const { CHAT_RULES, PAGE_RULES } = await import('../src/shared/chat-tier.mjs');
  const names = new Set();
  for (const [area, vertical] of Object.entries(VERTICALS_BY_ID)) {
    for (const t of vertical.tools) names.add(`${area}:${t.name}`);
  }
  const missing = [];
  for (const rule of [...CHAT_RULES, ...PAGE_RULES]) {
    const [area, toolName] = rule;
    if (toolName === '*') continue;
    if (area === '*') {
      if (![...names].some((n) => n.endsWith(`:${toolName}`))) missing.push(`*:${toolName}`);
      continue;
    }
    if (!names.has(`${area}:${toolName}`)) missing.push(`${area}:${toolName}`);
  }
  assert(missing.length === 0, `these rules name a tool that is not there: ${missing.join(', ')}`);
});


await check('no action is on both lists, so a wildcard can never swallow a page-only act', async () => {
  const { bothLists } = await import('../src/shared/chat-tier.mjs');
  const { VERTICALS_BY_ID } = await import('../src/shared/verticals.mjs');
  const both = [];
  for (const [id, v] of Object.entries(VERTICALS_BY_ID)) {
    for (const t of v.tools) {
      for (const op of t.ops) {
        const action = typeof op === 'string' ? op : op.name;
        const r = bothLists({ vertical: id, tool: t.name, action });
        if (r.chat && r.page) both.push(`${id}.${t.name}.${action} is on chat ("${r.chat[3]}") and on page ("${r.page[3]}")`);
      }
    }
  }
  assert(both.length === 0, both.join(' | '));
});

await check('a money verb is page-only even under a chat wildcard', async () => {
  const { decideWhere } = await import('../src/shared/chat-tier.mjs');
  const { VERTICALS_BY_ID } = await import('../src/shared/verticals.mjs');
  const loose = [];
  for (const [id, v] of Object.entries(VERTICALS_BY_ID)) {
    for (const t of v.tools) {
      for (const op of t.ops) {
        const action = typeof op === 'string' ? op : op.name;
        const where = decideWhere({ vertical: id, tool: t.name, action });
        if (/(^|_)(pay|payment|payment_link|transfer|refund|withdraw|checkout|upi)(_|$)/i.test(action) && where.where !== 'page') loose.push(`${id}.${t.name}.${action} -> ${where.where}`);
      }
    }
  }
  assert(loose.length === 0, loose.join(' | '));
});

await check('an approval lives ten minutes, and past that it is refused both ways', async () => {
  // The page tells a buyer an unused yes expires ten minutes after it is asked. A
  // claim like that is a safety property, so the gate is held to it here rather
  // than the copy being trusted: the default, the dated row, and both refusals.
  assert(approvals.APPROVAL_TTL_MIN === 10, `the gate's own default is ${approvals.APPROVAL_TTL_MIN} minutes, the page promises ten`);
  const row = approvals.createApproval({ vertical: 'finance', tool: 'bills', action: 'request_payment', recipient: '+919560661100', channel: 'whatsapp', words: 'Pay the December bill.', binding: 'b_ttl_test' });
  const minutes = (Date.parse(row.expires_at) - Date.parse(row.created_at)) / 60000;
  assert(Math.abs(minutes - 10) < 0.01, `an approval is dated ${minutes} minutes out`);
  all('UPDATE gate_approvals SET expires_at = ? WHERE id = ?', '2020-01-01T00:00:00+05:30', row.id);
  const decided = approvals.decide(row.id, 'approved');
  assert(decided.ok === false && decided.code === 'APPROVAL_EXPIRED', `decide said ${JSON.stringify(decided).slice(0, 140)}`);
  const used = approvals.checkForUse(row.id, 'b_ttl_test');
  assert(used.ok === false && used.code === 'APPROVAL_EXPIRED', `checkForUse said ${JSON.stringify(used).slice(0, 140)}`);
  const after = approvals.getApproval(row.id);
  assert(after.status === 'expired', `the row is ${after.status} after the refusal`);
});

console.log(`\n${pass} passed, ${fail} failed\n`);
process.exit(fail ? 1 : 0);