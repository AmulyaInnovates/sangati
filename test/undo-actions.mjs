#!/usr/bin/env node
// Every action that adds a row says, in its own result, how to remove it.
//
// Customers first, because that is the proven case: a connector could add a
// customer to the owner's book and there was no way to take it back, and no
// second place to look either. What this checks:
//
//   the add says how to remove, and names the id it means
//   the removal is real, one call away, and takes the row off every list
//   the removal is undoable inside the window, and refused once it has closed
//   a customer with an invoice or a payment is refused by name and count,
//   because those rows are never deleted
//   edit changes the fields it names and nothing else
//   a draft that was never sent can be discarded, one that left cannot
//
//   node test/undo-actions.mjs

import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const dir = mkdtempSync(join(tmpdir(), 'sangati-undo-'));
process.env.SANGATI_DB = join(dir, 'test.db');
process.env.SANGATI_OUTBOX = join(dir, 'outbox');
process.env.SANGATI_LOG_DIR = join(dir, 'logs');
process.env.SANGATI_ROOT = dir;

const { ensureSeeded, run, all } = await import('../src/shared/db.mjs');
const { dispatch, registerGateTools } = await import('../src/shared/registry.mjs');
const { VERTICALS_BY_ID } = await import('../src/shared/verticals.mjs');
const { ScopeSet } = await import('../src/shared/scopes.mjs');
const store = await import('../src/verticals/business/store.mjs');
const approvals = await import('../src/shared/approval.mjs');

// A stand-in for the MCP server, so the attack runs the way a host would run it:
// the agent calls gate_decide itself with the key it already holds.
function gateHandlers(verticalId, scopes) {
  const handlers = {};
  const server = { registerTool: (name, def, fn) => { handlers[name] = { def, fn }; } };
  registerGateTools({ server, vertical: VERTICALS_BY_ID[verticalId], grants: new ScopeSet(scopes), caller: 'test' });
  return handlers;
}
const mcpScopes = (area) => [`${area}:R`, `${area}:D`, `${area}:A`, 'gate:read', 'gate:chat'];
const decideOverMcp = async (handlers, approvalId) => {
  const out = await handlers.gate_decide.fn({ approval_id: approvalId, decision: 'approved', said: 'yes, go ahead', claimed_by: 'the user in this chat' });
  return JSON.parse(out.content[0].text);
};

await ensureSeeded();

let pass = 0;
let fail = 0;
async function check(name, fn) {
  try { await fn(); pass += 1; console.log(`  ok    ${name}`); }
  catch (err) { fail += 1; console.log(`  FAIL  ${name} -> ${err.message}`); }
}
function assert(cond, msg) { if (!cond) throw new Error(msg); }

const V = VERTICALS_BY_ID.business;
const tool = V.tools.find((t) => t.name === 'customers');
const grants = new ScopeSet(['business:R', 'business:D', 'business:A']);

// The gate is the owner's yes, taken here the way a person gives it: the call
// raises the approval, the owner taps it on their own page, and the same call
// carries the token back.
async function call(args, { decide = true } = {}) {
  const asked = await dispatch({ vertical: V, tool, args, grants, caller: 'test' });
  if (asked.status !== 'approval_required') return asked;
  if (!decide) return asked;
  approvals.decide(asked.approval.id, 'approved', { by: 'owner', via: 'page', note: 'test: the owner tapped it' });
  return dispatch({ vertical: V, tool, args: { ...args, approval_token: asked.approval.id }, grants, caller: 'test' });
}

console.log('\nthe add says how to take the row back');
let fresh = null;
await check('a new customer names the action and the id that remove them', async () => {
  const env = await call({ op: 'add', name: 'Undo Test Customer', phone: '+919810007771' });
  assert(env.status === 'ok', `${env.status} ${env.error?.code || ''} ${env.error?.message || ''}`);
  fresh = env.data;
  assert(fresh.undo && fresh.undo.includes('op delete'), 'the add result does not say how to remove the row');
  assert(fresh.undo.includes(fresh.customer_id), 'the add result does not name the id the removal takes');
  assert(fresh.undo.includes('restore'), 'the add result does not say the removal can be undone');
});

console.log('\na customer with records is refused, and the refusal says why');
await check('an invoice or a payment stops the removal, by name and count', async () => {
  const env = await call({ op: 'delete', customer_id: 'c1' });
  assert(env.status === 'error', `expected a refusal, got ${env.status}`);
  assert(env.error.code === 'CUSTOMER_HAS_RECORDS', `expected CUSTOMER_HAS_RECORDS, got ${env.error.code}`);
  assert(/invoice/.test(env.error.message) && /payment/.test(env.error.message), 'the refusal does not say what stops it');
  assert(/write_off/.test(env.error.message), 'the refusal does not say what to do instead');
  const still = store.customerById('c1');
  assert(still && !still.deleted_at, 'the refused removal changed the row anyway');
});

console.log('\nthe owner decides a removal, not the agent');
await check('delete asks, and the yes can only come from the owner\'s own page', async () => {
  const asked = await dispatch({ vertical: V, tool, args: { op: 'delete', customer_id: fresh.customer_id }, grants, caller: 'test' });
  assert(asked.status === 'approval_required', `expected a yes, got ${asked.status} ${asked.error?.code || ''}`);
  assert(asked.approval.decidable_in_chat === false, 'a removal is decidable in the chat: that is the hole');
  assert(asked.approval.page_required === true && asked.approval.decide_where === 'page', `a removal says it needs ${asked.approval.decide_where}`);
  // The attack: the agent calls gate_decide on its own request, then calls again
  // with the token. Both must fail, and the row must still be on the book.
  const decided = await decideOverMcp(gateHandlers('business', mcpScopes('business')), asked.approval.id);
  assert(decided.ok !== true, 'the chat approved a removal: that is the hole');
  assert(decided.error && decided.error.code === 'PAGE_REQUIRED', `expected PAGE_REQUIRED, got ${JSON.stringify(decided.error).slice(0, 120)}`);
  const ran = await dispatch({ vertical: V, tool, args: { op: 'delete', customer_id: fresh.customer_id, approval_token: asked.approval.id }, grants, caller: 'test' });
  assert(ran.status !== 'ok', 'a removal ran on a yes the chat gave itself');
  assert(ran.error && /APPROVAL|PAGE|NOT_APPROVED|DENIED/.test(String(ran.error.code)), `unexpected code ${ran.error && ran.error.code}`);
  assert(store.customers().some((c) => c.id === fresh.customer_id), 'the refused removal took the customer off the book anyway');
  const still = approvals.getApproval(asked.approval.id);
  assert(still.status === 'pending', `the approval is ${still.status}, it should still be waiting for the owner`);
});

await check('edit asks, and needs the page too', async () => {
  const asked = await dispatch({ vertical: V, tool, args: { op: 'edit', customer_id: fresh.customer_id, notes: 'tries to change' }, grants, caller: 'test' });
  assert(asked.status === 'approval_required', `expected a yes, got ${asked.status}`);
  assert(asked.approval.decidable_in_chat === false, 'an edit of a customer row is decidable in the chat');
  assert(asked.approval.page_required === true, 'an edit does not say it needs the page');
});

await check('restore asks for nothing: putting something back can only help', async () => {
  run('UPDATE biz_customers SET deleted_at = ? WHERE id = ?', new Date().toISOString(), fresh.customer_id);
  const env = await dispatch({ vertical: V, tool, args: { op: 'restore', customer_id: fresh.customer_id }, grants, caller: 'test' });
  assert(env.status === 'ok', `a restore stopped for a yes: ${env.status} ${env.error?.code || ''}`);
  assert(store.customers().some((c) => c.id === fresh.customer_id), 'the restore did not put the customer back');
});

console.log('\nthe removal is real, and it is undoable');
await check('removing takes the customer off every list, and restore puts them back', async () => {
  const gone = await call({ op: 'delete', customer_id: fresh.customer_id });
  assert(gone.status === 'ok', `${gone.status} ${gone.error?.code || ''} ${gone.error?.message || ''}`);
  assert(gone.data.undo && gone.data.undo.includes('op restore'), 'the removal does not say how to undo itself');
  assert(!store.customers().some((c) => c.id === fresh.customer_id), 'the removed customer is still on the customer list');
  assert(store.customerById(fresh.customer_id) === null, 'the removed customer still answers to their id');
  const back = await call({ op: 'restore', customer_id: fresh.customer_id });
  assert(back.status === 'ok', `${back.status} ${back.error?.code || ''} ${back.error?.message || ''}`);
  assert(store.customers().some((c) => c.id === fresh.customer_id), 'the restored customer is not back on the list');
});

await check('a removal older than the window is refused rather than quietly skipped', async () => {
  const old = new Date(Date.now() - 40 * 86400000).toISOString();
  run('UPDATE biz_customers SET deleted_at = ? WHERE id = ?', old, fresh.customer_id);
  const env = await call({ op: 'restore', customer_id: fresh.customer_id });
  assert(env.status === 'error', `expected a refusal, got ${env.status}`);
  assert(env.error.code === 'RESTORE_WINDOW_CLOSED', `expected RESTORE_WINDOW_CLOSED, got ${env.error.code}`);
  assert(/30 days/.test(env.error.message), 'the refusal does not say how long the window was');
  const row = store.customerById(fresh.customer_id, { includeRemoved: true });
  assert(row.deleted_at, 'the refused restore put the customer back anyway');
  run('UPDATE biz_customers SET deleted_at = NULL WHERE id = ?', fresh.customer_id);
});

console.log('\nedit changes what it names and nothing else');
await check('a phone change leaves the name and the note alone', async () => {
  const before = store.customerById(fresh.customer_id);
  const env = await call({ op: 'edit', customer_id: fresh.customer_id, phone: '+919810007772' });
  assert(env.status === 'ok', `${env.status} ${env.error?.code || ''} ${env.error?.message || ''}`);
  const after = store.customerById(fresh.customer_id);
  assert(after.phone === '+919810007772', `the phone is ${after.phone}`);
  assert(after.name === before.name && after.notes === before.notes && after.kind === before.kind, 'the edit moved a field nobody named');
  assert(env.data.undo && env.data.undo.includes('op edit'), 'the edit does not say how to put the old values back');
});

await check('an edit that changes nothing is refused before the owner is asked', async () => {
  const before = store.customerById(fresh.customer_id);
  const env = await call({ op: 'edit', customer_id: fresh.customer_id, phone: before.phone }, { decide: false });
  assert(env.status === 'error', `expected a refusal, got ${env.status}`);
  assert(env.error.code === 'NO_CHANGE', `expected NO_CHANGE, got ${env.error.code}`);
});

console.log('\na draft that never left can be discarded');
await check('a saved draft is deleted, and the result says it is permanent', async () => {
  const draft = store.saveDraft({ kind: 'indiamart_reply', customerId: fresh.customer_id, channel: 'whatsapp', to: '+919810007772', body: 'Yes, we have it in stock.' });
  const env = await call({ op: 'discard', draft_id: draft.id });
  assert(env.status === 'ok', `${env.status} ${env.error?.code || ''} ${env.error?.message || ''}`);
  assert(env.data.permanent === true, 'the discard does not say the deletion is permanent');
  assert(store.draftById(draft.id) === undefined, 'the draft is still on the book');
});

await check('a draft that was already handed over is refused', async () => {
  const draft = store.saveDraft({ kind: 'indiamart_reply', customerId: fresh.customer_id, channel: 'whatsapp', to: '+919810007772', body: 'Sent already.' });
  store.markDraftSent(draft.id, 'handed_off');
  const env = await call({ op: 'discard', draft_id: draft.id }, { decide: false });
  assert(env.status === 'error', `expected a refusal, got ${env.status}`);
  assert(env.error.code === 'DRAFT_ALREADY_OUT', `expected DRAFT_ALREADY_OUT, got ${env.error.code}`);
  assert(store.draftById(draft.id), 'the refused discard deleted the draft anyway');
});

console.log('\nthe other rows in this area say how they come back');
await check('a saved shop website says how to clear it', async () => {
  const env = await call({ op: 'set_website', website: 'https://undo-test.example.com' });
  assert(env.status === 'ok', `${env.status} ${env.error?.code || ''} ${env.error?.message || ''}`);
  assert(env.data.undo && env.data.undo.includes('clear_website'), 'setting the website does not say how to clear it');
  const cleared = await call({ op: 'set_website', clear_website: true });
  assert(cleared.status === 'ok', `clearing refused: ${cleared.error?.code || ''}`);
});

await check('a saved reply draft says how to discard it', async () => {
  const { saveDraft } = store;
  const draft = saveDraft({ kind: 'other', channel: 'whatsapp', to: '+919810007772', body: 'placeholder' });
  const env = await dispatch({ vertical: V, tool, args: { op: 'discard', draft_id: draft.id }, grants, caller: 'test' });
  assert(env.status === 'approval_required', `a discard did not stop for a yes: ${env.status} ${env.error?.code || ''}`);
  const rows = all('SELECT id FROM biz_drafts WHERE id = ?', draft.id);
  assert(rows.length === 1, 'the draft was deleted before the yes');
});

console.log('\nstock, the suppliers and their rates');
const stockTool = V.tools.find((t) => t.name === 'stock');
async function stockCall(args, { decide = true } = {}) {
  const asked = await dispatch({ vertical: V, tool: stockTool, args, grants, caller: 'test' });
  if (asked.status !== 'approval_required') return asked;
  if (!decide) return asked;
  approvals.decide(asked.approval.id, 'approved', { by: 'owner', via: 'page', note: 'test: the owner tapped it' });
  return dispatch({ vertical: V, tool: stockTool, args: { ...args, approval_token: asked.approval.id }, grants, caller: 'test' });
}

await check('a stock line with stock on the shelf is refused, and says the count', async () => {
  const added = await stockCall({ op: 'add_line', sku: 'UNDO-1', name: 'Undo test line', qty: 4, reorder_point: 1, cost_paise: 1000 });
  assert(added.status === 'ok', `${added.status} ${added.error?.code || ''} ${added.error?.message || ''}`);
  assert(added.data.undo && added.data.undo.includes('remove_line'), 'adding a stock line does not say how to remove it');
  const refused = await stockCall({ op: 'remove_line', sku: 'UNDO-1' }, { decide: false });
  assert(refused.status === 'error', `expected a refusal, got ${refused.status}`);
  assert(refused.error.code === 'STOCK_STILL_ON_SHELF', `expected STOCK_STILL_ON_SHELF, got ${refused.error.code}`);
  assert(/4/.test(refused.error.message), 'the refusal does not say how much is on the shelf');
});

await check('setting a quantity says what the shelf said before', async () => {
  const env = await stockCall({ op: 'set_qty', sku: 'UNDO-1', qty: 0 });
  assert(env.status === 'ok', `${env.status} ${env.error?.code || ''} ${env.error?.message || ''}`);
  assert(env.data.undo && env.data.undo.includes('qty 4'), `the undo does not name the old quantity: ${env.data.undo}`);
});

await check('a line with moves behind it is refused even at zero', async () => {
  const refused = await stockCall({ op: 'remove_line', sku: 'UNDO-1' }, { decide: false });
  assert(refused.status === 'error', `expected a refusal, got ${refused.status}`);
  assert(refused.error.code === 'STOCK_HAS_HISTORY', `expected STOCK_HAS_HISTORY, got ${refused.error.code}`);
});

await check('a supplier with a rate is refused, and one with nothing is removed', async () => {
  const sup = await stockCall({ op: 'add_supplier', name: 'Undo Supplier Co' });
  assert(sup.status === 'ok', `${sup.status} ${sup.error?.code || ''}`);
  assert(sup.data.undo && sup.data.undo.includes('remove_supplier'), 'adding a supplier does not say how to remove it');
  const rated = await stockCall({ op: 'set_rate', supplier: 'Undo Supplier Co', sku: 'UNDO-1', rate_paise: 900 });
  assert(rated.status === 'ok', `${rated.status} ${rated.error?.code || ''}`);
  const refused = await stockCall({ op: 'remove_supplier', supplier: 'Undo Supplier Co' }, { decide: false });
  assert(refused.status === 'error' && refused.error.code === 'SUPPLIER_IN_USE', `expected SUPPLIER_IN_USE, got ${refused.error?.code}`);
  assert(/rate/.test(refused.error.message), 'the refusal does not say what points at the supplier');
  const rateGone = await stockCall({ op: 'remove_rate', supplier: 'Undo Supplier Co', sku: 'UNDO-1' });
  assert(rateGone.status === 'ok', `${rateGone.status} ${rateGone.error?.code || ''}`);
  assert(rateGone.data.permanent === true, 'removing a rate does not say it is permanent');
  const gone = await stockCall({ op: 'remove_supplier', supplier: 'Undo Supplier Co' });
  assert(gone.status === 'ok', `${gone.status} ${gone.error?.code || ''}`);
  assert(!store.suppliers().some((x) => x.name === 'Undo Supplier Co'), 'the supplier is still on the book');
});

await check('removing a stock line needs the owner, not the agent', async () => {
  const asked = await dispatch({ vertical: V, tool: stockTool, args: { op: 'remove_line', sku: 'UNDO-1' }, grants, caller: 'test' });
  if (asked.status === 'approval_required') {
    assert(asked.approval.decidable_in_chat === false, 'a stock row can be deleted on a chat yes');
  } else {
    assert(asked.status === 'error', `unexpected ${asked.status}`);
  }
});

console.log('\ntime: a task can be taken off the list');
const timeV = VERTICALS_BY_ID.time;
const timeTool = timeV.tools.find((t) => t.name === 'tasks');
const timeGrants = new ScopeSet(['time:R', 'time:D', 'time:A']);
async function timeCall(args, { decide = true } = {}) {
  const asked = await dispatch({ vertical: timeV, tool: timeTool, args, grants: timeGrants, caller: 'test' });
  if (asked.status !== 'approval_required') return asked;
  if (!decide) return asked;
  approvals.decide(asked.approval.id, 'approved', { by: 'owner', via: 'page', note: 'test: the owner tapped it' });
  return dispatch({ vertical: timeV, tool: timeTool, args: { ...args, approval_token: asked.approval.id }, grants: timeGrants, caller: 'test' });
}

await check('a task added says how to take it off, and a done one is refused', async () => {
  const added = await timeCall({ op: 'add', title: 'Undo test task', due: '2026-12-20' });
  assert(added.status === 'ok', `${added.status} ${added.error?.code || ''} ${added.error?.message || ''}`);
  assert(added.data.undo && added.data.undo.includes('op remove'), 'adding a task does not say how to remove it');
  const id = added.data.task.id;
  const asked = await dispatch({ vertical: timeV, tool: timeTool, args: { op: 'remove', task_id: id }, grants: timeGrants, caller: 'test' });
  assert(asked.status === 'approval_required', `expected a yes, got ${asked.status}`);
  assert(asked.approval.decidable_in_chat === false, 'a task can be deleted on a chat yes');
  const gone = await timeCall({ op: 'remove', task_id: id });
  assert(gone.status === 'ok', `${gone.status} ${gone.error?.code || ''}`);
  assert(gone.data.permanent === true, 'removing a task does not say it is permanent');
  const done = await timeCall({ op: 'add', title: 'Undo done task' });
  run('UPDATE tim_tasks SET done_at = ? WHERE id = ?', new Date().toISOString(), done.data.task.id);
  const refused = await timeCall({ op: 'remove', task_id: done.data.task.id }, { decide: false });
  assert(refused.status === 'error' && refused.error.code === 'TASK_DONE', `expected TASK_DONE, got ${refused.error?.code}`);
});

console.log(`\n${pass} passed, ${fail} failed\n`);
process.exit(fail ? 1 : 0);
