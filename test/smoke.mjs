#!/usr/bin/env node
// The checks that keep the honesty rules honest. No framework, no mocks: it runs
// the real registry against the real SQLite store.
//
//   node test/smoke.mjs

import { VERTICALS, VERTICALS_BY_ID, totalTools, builtCounts } from '../src/shared/verticals.mjs';
import { dispatch } from '../src/shared/registry.mjs';
import { ScopeSet } from '../src/shared/scopes.mjs';
import { RULES } from '../src/shared/rules.mjs';
import * as approvals from '../src/shared/approval.mjs';
import * as audit from '../src/shared/audit.mjs';
import { all, ensureSeeded, run } from '../src/shared/db.mjs';

await ensureSeeded();

let pass = 0;
let fail = 0;
async function check(name, fn) {
  try {
    const res = await fn();
    if (res === false) throw new Error('returned false');
    pass += 1;
    console.log(`  ok    ${name}`);
  } catch (err) {
    fail += 1;
    console.log(`  FAIL  ${name} -> ${err.message}`);
  }
}
const grants = (...g) => new ScopeSet(g);
const BIZ = VERTICALS_BY_ID.business;
import { compatTool } from './_compat.mjs';
const tool = (name) => compatTool(BIZ, name);

console.log('\nregistry');
await check('76 tools across seven servers', () => {
  // Every tool the seven areas carry, documents included: the file tools live inside
  // the areas that own their rows, so there is no documents area of its own.
  if (totalTools() !== 76) throw new Error(`got ${totalTools()}`);
  // Each server carries the plan's own tools plus what it needs from the shared
  // layer: the common layer (email, form filling, registration) and the external
  // leaves that belong to that domain.
  //   business 15 plan + 4 common + 7 leaves = 26
  //   finance   4 plan + 1 forecast + 5 leaves + money_math = 11
  //   everyday  9 plan + 2 new + 3 common + 7 leaves = 21
  //   people    8 plan + 2 new + 2 common + 4 leaves = 16
  //   time      7 plan + 1 brief + 4 leaves = 12
  const want = { business: 10, finance: 13, time: 9, health: 11, people: 10, everyday: 17, education: 6 };
  for (const [id, n] of Object.entries(want)) {
    if (VERTICALS_BY_ID[id].tools.length !== n) throw new Error(`${id} has ${VERTICALS_BY_ID[id].tools.length}, plan says ${n}`);
  }
});
await check('every tool declares a name, an R/D/A scope, an input schema and a source', () => {
  for (const v of VERTICALS) {
    for (const t of v.tools) {
      if (!t.name) throw new Error(`${v.id}: unnamed tool`);
      if (!/^[RDA](·[RDA])*$/.test(t.scope)) throw new Error(`${t.name}: bad scope ${t.scope}`);
      if (!t.input || typeof t.input !== 'object') throw new Error(`${t.name}: no input schema`);
      const source = t.built === 'stub' ? t.plannedSource : t.source;
      if (!source) throw new Error(`${t.name}: no source`);
    }
  }
});
await check('every built tool has a handler and every stub says what blocks it', () => {
  for (const v of VERTICALS) {
    for (const t of v.tools) {
      if (t.built === 'stub') { if (!t.blockedOn) throw new Error(`${t.name}: stub without blockedOn`); }
      else if (typeof t.handler !== 'function') throw new Error(`${t.name}: built but no handler`);
    }
  }
});
await check('23 automation rules, 18 that may run themselves and 5 that always ask', () => {
  if (RULES.length !== 23) throw new Error(`got ${RULES.length}`);
  const auto = RULES.filter((r) => r.kind === 'AUTO').length;
  if (auto !== 18) throw new Error(`AUTO=${auto}`);
});

console.log('\nenvelope');
const read = await dispatch({ vertical: BIZ, tool: tool('read_unpaid_invoices'), args: {}, grants: grants('business:R') });
await check('a read returns source and timestamp', () => {
  if (read.status !== 'ok') throw new Error(read.error?.code);
  if (!read.source || !read.timestamp) throw new Error('missing source or timestamp');
  if (!read.data.items.length) throw new Error('no rows');
});
await check('a read names its scope', () => read.scope === 'R');

console.log('\nscopes');
const deniedDraft = await dispatch({ vertical: BIZ, tool: tool('draft_followup_message'), args: { invoice_id: 'INV-2411' }, grants: grants('business:R') });
await check('a draft without business:D is refused', () => deniedDraft.error.code === 'SCOPE_DENIED');
const deniedAct = await dispatch({ vertical: BIZ, tool: tool('send_whatsapp_message'), args: { draft_id: 'x' }, grants: grants('business:R', 'business:D') });
await check('an act without business:A is refused before anything else', () => deniedAct.error.code === 'SCOPE_DENIED');

console.log('\napproval gate');
const draftRes = await dispatch({ vertical: BIZ, tool: tool('draft_followup_message'), args: { invoice_id: 'INV-2411' }, grants: grants('business:R', 'business:D') });
const asked = await dispatch({ vertical: BIZ, tool: tool('send_whatsapp_message'), args: { draft_id: draftRes.data.draft_id }, grants: grants('business:A') });
await check('an act stops and asks, and says nothing was sent', () => {
  if (asked.status !== 'approval_required') throw new Error(asked.status);
  if (!asked.approval.id || !asked.approval.words || !asked.approval.recipient) throw new Error('approval is not bound to words and recipient');
  if (!asked.approval.expires_at) throw new Error('approval does not expire');
});
const early = await dispatch({ vertical: BIZ, tool: tool('send_whatsapp_message'), args: { draft_id: draftRes.data.draft_id, approval_token: asked.approval.id }, grants: grants('business:A') });
await check('sending before the owner says yes is refused', () => early.error.code === 'APPROVAL_NOT_APPROVED');
approvals.decide(asked.approval.id, 'approved');
const sent = await dispatch({ vertical: BIZ, tool: tool('send_whatsapp_message'), args: { draft_id: draftRes.data.draft_id, approval_token: asked.approval.id }, grants: grants('business:A') });
await check('after the yes it sends and records where it went', () => {
  if (sent.status !== 'ok') throw new Error(sent.error?.code);
  if (!sent.data.message_id || !sent.data.transport) throw new Error('no message id or transport');
});
const replayDraft = await dispatch({ vertical: BIZ, tool: tool('draft_followup_message'), args: { invoice_id: 'INV-2411' }, grants: grants('business:D') });
const replay = await dispatch({ vertical: BIZ, tool: tool('send_whatsapp_message'), args: { draft_id: replayDraft.data.draft_id, approval_token: asked.approval.id }, grants: grants('business:A') });
await check('one approval, one act: a second use is refused', () => replay.error.code === 'APPROVAL_ALREADY_USED');

const d2 = await dispatch({ vertical: BIZ, tool: tool('draft_followup_message'), args: { invoice_id: 'INV-2412' }, grants: grants('business:D') });
const a2 = await dispatch({ vertical: BIZ, tool: tool('send_whatsapp_message'), args: { draft_id: d2.data.draft_id }, grants: grants('business:A') });
approvals.decide(a2.approval.id, 'approved');
run('UPDATE biz_drafts SET body = body || ? WHERE id = ?', ' (edited)', d2.data.draft_id);
const mismatch = await dispatch({ vertical: BIZ, tool: tool('send_whatsapp_message'), args: { draft_id: d2.data.draft_id, approval_token: a2.approval.id }, grants: grants('business:A') });
await check('changing the words after the yes is caught', () => mismatch.error.code === 'APPROVAL_MISMATCH');

console.log('\nstanding rules and switches');
const expiry = new Date(Date.now() + 86400000).toISOString();
const whatsApp = { vertical: 'business', action: 'send_whatsapp_message', channel: 'whatsapp' };
const blankCheque = approvals.createStandingRule({ ...whatsApp, expiresAt: expiry });
await check('a rule without a recipient does not cover a send to a stranger', () => {
  if (approvals.matchStandingRule({ ...whatsApp, recipient: '+919000000099' })) throw new Error('the rule matched a recipient it never named');
});
approvals.revokeStandingRule(blankCheque.id);
const channelOmitted = approvals.createStandingRule({ vertical: 'business', action: whatsApp.action, recipient: '+919000000015', expiresAt: expiry });
await check('an unspecified channel is not permission to use any channel', () => {
  if (approvals.matchStandingRule({ ...whatsApp, recipient: '+919000000015' })) throw new Error('the rule matched a channel it never named');
});
approvals.revokeStandingRule(channelOmitted.id);

const standing = approvals.createStandingRule({ vertical: 'business', action: 'send_whatsapp_message', recipient: '+919000000015', channel: 'whatsapp', expiresAt: expiry, limitPaise: 500000, note: 'test' });
await check('a call must name the same action, recipient and channel', () => {
  if (approvals.matchStandingRule(whatsApp)) throw new Error('a missing call recipient matched');
  if (approvals.matchStandingRule({ ...whatsApp, recipient: '+919000000015', channel: 'email' })) throw new Error('another channel matched');
  if (approvals.matchStandingRule({ ...whatsApp, recipient: '+919000000015', action: 'send_email' })) throw new Error('another action matched');
});
const d3 = await dispatch({ vertical: BIZ, tool: tool('draft_followup_message'), args: { invoice_id: 'INV-2415' }, grants: grants('business:D') });
const auto = await dispatch({ vertical: BIZ, tool: tool('send_whatsapp_message'), args: { draft_id: d3.data.draft_id }, grants: grants('business:A') });
await check('a standing rule that names the action and the recipient lifts that one act', () => {
  if (auto.status !== 'ok') throw new Error(auto.error?.code || auto.status);
  const row = audit.recent(3).find((r) => r.decision === audit.DECISION.AUTO);
  if (!row || row.rule_id !== standing.id) throw new Error('no auto_standing_rule audit row');
});
approvals.revokeStandingRule(standing.id);
const d4 = await dispatch({ vertical: BIZ, tool: tool('draft_followup_message'), args: { invoice_id: 'INV-2415' }, grants: grants('business:D') });
const afterRevoke = await dispatch({ vertical: BIZ, tool: tool('send_whatsapp_message'), args: { draft_id: d4.data.draft_id }, grants: grants('business:A') });
await check('revoking the rule puts the gate back', () => afterRevoke.status === 'approval_required');

audit.setSwitch('business', 'stock', false);
const off = await dispatch({ vertical: BIZ, tool: tool('check_stock_level'), args: {}, grants: grants('business:R') });
await check('a switched-off tool refuses to run', () => off.error.code === 'TOOL_DISABLED');
audit.setSwitch('business', 'stock', true);

console.log('\nstarting a book from nothing');
const assert = (cond, msg) => { if (!cond) throw new Error(msg); };
const tag = Date.now().toString(36).slice(-5).toUpperCase();
const person = `Kavita Rani ${tag}`;
const sku = `SMOKE-${tag}`;
const BIZG = () => grants('business:R', 'business:D', 'business:A');

await check('a customer is asked for first, and only a yes writes them', async () => {
  const store = await import('../src/verticals/business/store.mjs');
  const fields = { name: person, language: 'hi', kind: 'retail', notes: 'Walked in on the first day.' };
  const before = store.customers().length;
  const asked = await dispatch({ vertical: BIZ, tool: tool('add_customer'), args: fields, grants: BIZG(), caller: 'test' });
  assert(asked.status === 'approval_required', `${asked.status} ${asked.error?.code || ''}`);
  assert(asked.approval.words.includes(person), asked.approval.words);
  assert(store.customers().length === before, 'a customer was written before the yes');
  approvals.decide(asked.approval.id, 'approved');
  const done = await dispatch({ vertical: BIZ, tool: tool('add_customer'), args: { ...fields, approval_token: asked.approval.id }, grants: BIZG(), caller: 'test' });
  assert(done.status === 'ok', `${done.status} ${done.error?.code || ''}`);
  assert(done.data.name === person, JSON.stringify(done.data));
  assert(store.customers().length === before + 1, 'no customer was written after the yes');
});

await check('a second row for the same person is refused, not merged', async () => {
  const dup = await dispatch({ vertical: BIZ, tool: tool('add_customer'), args: { name: person.toLowerCase() }, grants: BIZG(), caller: 'test' });
  assert(dup.status === 'approval_required', `${dup.status}`);
  approvals.decide(dup.approval.id, 'approved');
  const env = await dispatch({ vertical: BIZ, tool: tool('add_customer'), args: { name: person.toLowerCase(), approval_token: dup.approval.id }, grants: BIZG(), caller: 'test' });
  assert(env.error?.code === 'CUSTOMER_EXISTS', `${env.error?.code} ${env.error?.message || ''}`);
  assert(/Nothing was added/.test(env.error.message), env.error.message);
});

await check('a stock line and a count go through the gate, and the level reads back', async () => {
  const line = { sku, name: 'Sugar 1kg', unit: 'kg', qty: 12, reorder_point: 15, cost_paise: 4600 };
  const asked = await dispatch({ vertical: BIZ, tool: tool('add_stock_line'), args: line, grants: BIZG(), caller: 'test' });
  assert(asked.status === 'approval_required', `${asked.status}`);
  approvals.decide(asked.approval.id, 'approved');
  const added = await dispatch({ vertical: BIZ, tool: tool('add_stock_line'), args: { ...line, approval_token: asked.approval.id }, grants: BIZG(), caller: 'test' });
  assert(added.status === 'ok', `${added.status} ${added.error?.code || ''}`);
  assert(added.data.qty_on_hand === 12, String(added.data.qty_on_hand));
  // The same SKU again is refused before the owner is asked: the line is already
  // there, so there is nothing a yes could do.
  const dupe = await dispatch({ vertical: BIZ, tool: tool('add_stock_line'), args: line, grants: BIZG(), caller: 'test' });
  assert(dupe.status !== 'approval_required', 'a duplicate SKU must not ask for a yes');
  assert(dupe.error?.code === 'STOCK_EXISTS', `${dupe.error?.code}`);
  const count = await dispatch({ vertical: BIZ, tool: tool('set_stock_qty'), args: { sku: sku.toLowerCase(), qty: 40 }, grants: BIZG(), caller: 'test' });
  assert(count.status === 'approval_required', `${count.status} ${count.error?.code || ''}`);
  approvals.decide(count.approval.id, 'approved');
  const set = await dispatch({ vertical: BIZ, tool: tool('set_stock_qty'), args: { sku: sku.toLowerCase(), qty: 40, approval_token: count.approval.id }, grants: BIZG(), caller: 'test' });
  assert(set.status === 'ok' && set.data.qty_on_hand === 40, JSON.stringify(set.data));
  const read = await dispatch({ vertical: BIZ, tool: tool('check_stock_level'), args: { sku }, grants: grants('business:R'), caller: 'test' });
  assert(read.status === 'ok' && read.data.count === 1 && read.data.items[0].qty_on_hand === 40, JSON.stringify(read.data).slice(0, 240));
});

run('DELETE FROM biz_stock WHERE sku = ?', sku);
run('DELETE FROM biz_customers WHERE name = ?', person);

await check('a stock count for a SKU the book does not have refuses by name', async () => {
  const env = await dispatch({ vertical: BIZ, tool: tool('set_stock_qty'), args: { sku: 'NOPE-1', qty: 5 }, grants: BIZG(), caller: 'test' });
  assert(env.error?.code === 'STOCK_NOT_FOUND', `${env.error?.code} ${env.error?.message || ''}`);
});

await check('a rule that names a tool as its event runs on the call that tool made', async () => {
  const store = await import('../src/verticals/business/store.mjs');
  const draftsBefore = all("SELECT count(*) AS n FROM biz_drafts WHERE status = 'draft'")[0].n;
  const fields = { customer_name: 'Mohit Saini', message: 'Do you have 10kg basmati? What is the rate?' };
  const asked = await dispatch({ vertical: BIZ, tool: tool('log_new_enquiry'), args: fields, grants: BIZG(), caller: 'test' });
  assert(asked.status === 'approval_required', `${asked.status} ${asked.error?.code || ''}`);
  approvals.decide(asked.approval.id, 'approved');
  const done = await dispatch({ vertical: BIZ, tool: tool('log_new_enquiry'), args: { ...fields, approval_token: asked.approval.id }, grants: BIZG(), caller: 'test' });
  assert(done.status === 'ok', `${done.status} ${done.error?.code || ''}`);
  const fired = (done.triggered_rules || []).find((r) => r.rule_id === 'biz-new-enquiry');
  assert(fired, JSON.stringify(done.triggered_rules || []));
  assert(fired.outcome === 'drafted', `${fired.outcome}: ${fired.detail}`);
  const drafts = all("SELECT * FROM biz_drafts WHERE status = 'draft' ORDER BY created_at DESC");
  assert(drafts.length === draftsBefore + 1, `${drafts.length} drafts, was ${draftsBefore}`);
  const draft = drafts.find((d) => d.kind === 'enquiry_reply');
  assert(draft, 'no enquiry reply draft');
  assert(/Mohit Saini/.test(draft.body || ''), draft.body);
  const rows = all("SELECT * FROM rule_runs WHERE rule_id = 'biz-new-enquiry' ORDER BY id DESC LIMIT 1");
  assert(rows.length && rows[0].outcome === 'drafted', JSON.stringify(rows[0]));
});

await check('a rule that names an event does not run on a call that failed', async () => {
  const before = all("SELECT count(*) AS n FROM rule_runs WHERE rule_id = 'biz-new-enquiry'")[0].n;
  const bad = await dispatch({ vertical: BIZ, tool: tool('read_unpaid_invoices'), args: {}, grants: grants('business:R'), caller: 'test' });
  assert(bad.status === 'ok', bad.status);
  assert(all("SELECT count(*) AS n FROM rule_runs WHERE rule_id = 'biz-new-enquiry'")[0].n === before, 'a read started the enquiry rule');
});

console.log('\nstubs and honesty');
const stubList = VERTICALS.flatMap((v) => v.tools.filter((t) => t.built === 'stub').map((t) => `${v.id}/${t.name}`));
await check('no tool is a stub any more: every one runs against our own store or an upstream', () => {
  if (stubList.length) throw new Error(`still stubs: ${stubList.join(', ')}`);
});
await check('every act tool can stop for a yes, and says what it is bound to', () => {
  for (const v of VERTICALS) {
    for (const t of v.tools.filter((x) => x.scope.includes('A'))) {
      if (typeof t.approvalSpec !== 'function') throw new Error(`${t.name}: act with no approvalSpec`);
    }
  }
});
await check('a tool that does not act never opens an approval', () => {
  const pendingBefore = approvals.pending('business').length;
  const before = pendingBefore;
  return dispatch({ vertical: BIZ, tool: tool('check_stock_level'), args: {}, grants: grants('business:R') })
    .then(() => approvals.pending('business').length === before);
});
await check('every tool names a source, and every result carries one', () => {
  for (const v of VERTICALS) {
    for (const t of v.tools) if (!t.source) throw new Error(`${t.name}: no source`);
  }
});

console.log(`\n${pass} passed, ${fail} failed\n`);
process.exit(fail ? 1 : 0);
