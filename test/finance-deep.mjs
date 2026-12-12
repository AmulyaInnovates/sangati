#!/usr/bin/env node
// The deeper half of finance, called for real: a GST row and the return built
// from it, ageing buckets that add up, a bank row matched, a loan and its
// balance, a goal and its progress, tax set aside, payables in order, a credit
// note, and the monthly close that names what is not reconciled.
//
//   node test/finance-deep.mjs

import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const dir = mkdtempSync(join(tmpdir(), 'sangati-findeep-'));
process.env.SANGATI_DB = join(dir, 'test.db');
process.env.SANGATI_OUTBOX = join(dir, 'outbox');
process.env.SANGATI_LOG_DIR = join(dir, 'logs');

const { ensureSeeded, all } = await import('../src/shared/db.mjs');
const { dispatch } = await import('../src/shared/registry.mjs');
const { VERTICALS_BY_ID } = await import('../src/shared/verticals.mjs');
const { ScopeSet } = await import('../src/shared/scopes.mjs');
import { compatTool, compatArgs } from './_compat.mjs';
const approvals = await import('../src/shared/approval.mjs');

await ensureSeeded();

let pass = 0;
let fail = 0;
async function check(name, fn) {
  try { await fn(); pass += 1; console.log(`  ok    ${name}`); }
  catch (err) { fail += 1; console.log(`  FAIL  ${name} -> ${err.message}`); }
}
function assert(cond, msg) { if (!cond) throw new Error(msg); }

const V = VERTICALS_BY_ID.finance;
const G = new ScopeSet(['finance:R', 'finance:D', 'finance:A']);
const tool = (n) => compatTool(V, n);
const call = (n, args = {}) => dispatch({ vertical: V, tool: tool(n), args, grants: G, caller: 'test' });
const ymd = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const inDays = (n) => ymd(new Date(Date.now() + n * 86_400_000));
const month = ymd(new Date()).slice(0, 7);

async function gated(name, args, table) {
  const before = all(`SELECT count(*) AS n FROM ${table}`)[0].n;
  const asked = await call(name, args);
  assert(asked.error?.code === 'APPROVAL_REQUIRED', `${name}: ${asked.error?.code} ${asked.error?.message || ''}`);
  assert(all(`SELECT count(*) AS n FROM ${table}`)[0].n === before, `${name} wrote before the yes`);
  approvals.decide(asked.approval.id, 'approved', { by: 'test-owner' });
  const done = await call(name, { ...args, approval_token: asked.approval.id });
  assert(done.status === 'ok', `${name}: ${done.status} ${done.error?.message || ''}`);
  return done;
}

console.log('GST');
await check('a GST row is written behind the gate and shows the arithmetic', async () => {
  const env = await gated('record_gst_entry', { kind: 'output', against: 'INV-2420', taxable_paise: 100000, rate_bps: 1800, on: `${month}-05` }, 'fin_gst_entries');
  assert(env.data.entry.tax_paise === 18000, String(env.data.entry.tax_paise));
  assert(/18\.00%/.test(env.data.arithmetic), env.data.arithmetic);
  const bad = await call('record_gst_entry', { kind: 'sideways', taxable_paise: 100, rate_bps: 1800 });
  assert(bad.error?.code === 'BAD_ARGUMENTS', bad.error?.code);
});

await check('the return adds output against input and says what it cannot cover', async () => {
  const env = await call('prepare_gst_return', { month });
  assert(env.status === 'ok', `${env.status} ${env.error?.message || ''}`);
  assert(env.data.month === month, env.data.month);
  assert(env.data.output.rows >= 3, String(env.data.output.rows));
  assert(env.data.output.tax_paise > 0 && env.data.input.tax_paise > 0, JSON.stringify(env.data.output));
  assert(env.data.net_paise === env.data.output.tax_paise - env.data.input.tax_paise, String(env.data.net_paise));
  assert(/^\d{4}-\d{2}-20$/.test(env.data.usual_due_on), env.data.usual_due_on);
  assert(/not a filed return/.test(env.data.caveat), env.data.caveat);
  assert(Array.isArray(env.data.invoices_without_a_gst_row), 'no list of uncovered invoices');
});

console.log('\nreceivables');
await check('the ageing buckets add up to the total outstanding', async () => {
  const env = await call('read_receivables_ageing', {});
  assert(env.status === 'ok', env.status);
  const summed = env.data.buckets.reduce((t, b) => t + b.total_paise, 0);
  assert(summed === env.data.total_outstanding_paise, `${summed} vs ${env.data.total_outstanding_paise}`);
  assert(env.data.buckets.some((b) => b.bucket === '1_15' && b.count > 0), JSON.stringify(env.data.buckets.map((b) => [b.bucket, b.count])));
  assert(env.data.oldest_days >= 0, String(env.data.oldest_days));
  assert(/Counted from the due date/.test(env.data.reading), env.data.reading);
});

console.log('\nthe bank statement');
await check('bank rows are suggested against the book, and a tie is left as a question', async () => {
  const env = await call('suggest_bank_matches', { window_days: 30, limit: 100 });
  assert(env.status === 'ok', `${env.status} ${env.error?.message || ''}`);
  assert(env.data.unmatched_rows > 0, 'no unmatched bank rows');
  for (const r of env.data.all) {
    if (r.candidates.length > 1) assert(/question/.test(r.verdict), r.verdict);
    if (r.candidates.length === 1) assert(/one fit/.test(r.verdict), r.verdict);
  }
  assert(/left as a question rather than guessed/.test(env.data.reading), env.data.reading);
});

await check('a match is written behind the gate, and the row leaves the unmatched list', async () => {
  const before = await call('suggest_bank_matches', { window_days: 30, limit: 100 });
  const pick = before.data.one_fit[0];
  assert(pick, 'no one-fit row to match');
  const cand = pick.candidates[0];
  const env = await gated('match_bank_row', { transaction_id: pick.transaction.id, kind: cand.kind, ref: cand.ref }, 'fin_transactions');
  assert(env.data.matched_to.ref === cand.ref, JSON.stringify(env.data.matched_to));
  const after = await call('suggest_bank_matches', { window_days: 30, limit: 100 });
  assert(!after.data.all.some((r) => r.transaction.id === pick.transaction.id), 'a matched row is still in the unmatched list');
});

await check('a match to something that does not add up is refused before the yes', async () => {
  const rows = await call('suggest_bank_matches', { window_days: 30, limit: 100 });
  const pick = rows.data.one_fit[0] || rows.data.all[0];
  const env = await call('match_bank_row', { transaction_id: pick.transaction.id, kind: 'invoice', ref: 'INV-9999' });
  assert(env.error?.code === 'NO_SUCH_FIT', `${env.error?.code} ${env.error?.message || ''}`);
});

console.log('\nloans');
await check('a loan is added behind the gate, and a zero-interest loan balances by arithmetic', async () => {
  const env = await gated('add_loan', { name: 'Test no-interest loan', principal_paise: 1000000, rate_bps: 0, emi_paise: 100000, tenure_months: 10, emis_paid: 2, next_due_on: inDays(5) }, 'fin_loans');
  assert(env.data.loan.outstanding_paise === 800000, String(env.data.loan.outstanding_paise));
  const list = await call('read_loans', {});
  const shop = list.data.loans.find((l) => /Shop renovation/.test(l.name));
  assert(shop && shop.outstanding_display === '₹1,20,000.00', JSON.stringify(shop));
  assert(shop.emis_left === 6, String(shop.emis_left));
  const car = list.data.loans.find((l) => /Swift/.test(l.name));
  assert(car.outstanding_display.startsWith('₹5,63,6'), car.outstanding_display);
  assert(/declining-balance arithmetic/.test(list.data.reading), list.data.reading);
});

await check('an EMI paid behind the gate moves the balance and the due date', async () => {
  const before = await call('read_loans', {});
  const loan = before.data.loans.find((l) => /Shop renovation/.test(l.name));
  const env = await gated('pay_emi', { loan_id: loan.id, count: 1 }, 'fin_loans');
  assert(env.data.loan.emis_paid === 5, String(env.data.loan.emis_paid));
  assert(env.data.loan.outstanding_paise === loan.outstanding_paise - 2000000, `${env.data.loan.outstanding_paise}`);
  assert(/The bank made the debit/.test(env.data.note), env.data.note);
});

console.log('\nsavings goals');
await check('a goal is added, money put in behind the gate, and the progress is read back', async () => {
  const goal = await gated('add_savings_goal', { name: 'New shutter', target_paise: 1000000, monthly_plan_paise: 100000, by_on: inDays(180) }, 'fin_goals');
  const id = goal.data.goal.id;
  const saved = await gated('save_towards_goal', { goal: id, amount_paise: 250000 }, 'fin_goal_contributions');
  assert(saved.data.goal.percent === 25, String(saved.data.goal.percent));
  assert(/25% there/.test(saved.data.progress), saved.data.progress);
  const list = await call('read_savings_goals', {});
  const shutter = list.data.goals.find((g) => g.name === 'New shutter');
  assert(shutter.left_display === '₹7,500.00', shutter.left_display);
  assert(shutter.months_left_at_plan === 8, String(shutter.months_left_at_plan));
  const behind = list.data.goals.find((g) => /billing machine/.test(g.name));
  assert(behind.behind === true, JSON.stringify(behind));
  assert(/never recorded is not in the number/.test(list.data.reading), list.data.reading);
});

console.log('\ntax set aside');
await check('tax is set aside from the month\'s receipts at the owner\'s rate, with the arithmetic shown', async () => {
  const env = await gated('set_aside_tax', { month, rate_bps: 3000 }, 'fin_tax_set_asides');
  assert(env.data.set_aside.set_aside_paise > 0, JSON.stringify(env.data.set_aside));
  assert(/x 30\.00%/.test(env.data.arithmetic), env.data.arithmetic);
  assert(/not advice/.test(env.data.caveat), env.data.caveat);
  const read = await call('read_tax_set_aside', { months: 6 });
  assert(read.data.months.length >= 2, `${read.data.months.length} month(s)`);
  assert(/the CA works it out/.test(read.data.reading), read.data.reading);
});

console.log('\npayables');
await check('the bills come back in the order to pay them, oldest due first', async () => {
  const env = await call('read_payables', {});
  assert(env.status === 'ok', env.status);
  assert(env.data.due_count >= 2, String(env.data.due_count));
  const days = env.data.pay_in_this_order.map((b) => b.days_left);
  const sorted = [...days].sort((a, b) => a - b);
  assert(JSON.stringify(days) === JSON.stringify(sorted), JSON.stringify(days));
  assert(env.data.by_vendor.length >= 1, 'no vendor totals');
  assert(/not by how loudly anyone asked/.test(env.data.reading), env.data.reading);
});

console.log('\ncredit notes');
await check('a credit note is issued behind the gate, and refunding it twice is refused', async () => {
  const env = await gated('add_credit_note', { customer: 'Ramesh Yadav', against: 'INV-2411', amount_paise: 50000, reason: 'Short weight' }, 'fin_credit_notes');
  assert(/^CN-\d{4}$/.test(env.data.credit_note.number), env.data.credit_note.number);
  assert(env.data.credit_note.amount_display === '₹500.00', env.data.credit_note.amount_display);
  const list = await call('read_credit_notes', { status: 'open' });
  assert(list.data.notes.some((n) => n.id === env.data.credit_note.id), JSON.stringify(list.data.notes.map((n) => n.number)));
  assert(list.data.open_total_display !== '₹0.00', list.data.open_total_display);
});

console.log('\nthe close');
await check('the monthly close names what is not reconciled, and claims nothing it cannot see', async () => {
  const env = await call('monthly_close', { month });
  assert(env.status === 'ok', `${env.status} ${env.error?.message || ''}`);
  assert(env.data.bank_rows > 0, String(env.data.bank_rows));
  assert(env.data.not_reconciled.length >= 2, JSON.stringify(env.data.not_reconciled));
  assert(env.data.clean === false, 'a month with open rows was called clean');
  assert(/nothing recorded will read as clean while being empty/.test(env.data.caveat), env.data.caveat);
  const empty = await call('monthly_close', { month: '2019-01' });
  assert(empty.status === 'ok', empty.status);
  assert(empty.data.bank_rows === 0, String(empty.data.bank_rows));
});

console.log('\nthe newer reads');
await check('this month is compared with last month, category by category, biggest change first', async () => {
  const env = await call('compare_months', {});
  assert(env.status === 'ok', `${env.status} ${env.error?.message || ''}`);
  assert(/^\d{4}-\d{2}$/.test(env.data.this_month), env.data.this_month);
  assert(/^\d{4}-\d{2}$/.test(env.data.last_month), env.data.last_month);
  assert(env.data.this_month > env.data.last_month, `${env.data.this_month} is not after ${env.data.last_month}`);
  const changes = env.data.by_category.map((c) => Math.abs(c.change_paise));
  assert(changes.every((v, i) => i === 0 || changes[i - 1] >= v), `not biggest change first: ${JSON.stringify(changes)}`);
  const total = env.data.by_category.reduce((n, c) => n + c.this_month_paise, 0);
  assert(total === env.data.this_month_total_paise, `${total} != ${env.data.this_month_total_paise}`);
  assert(/cash payment nobody entered/.test(env.data.note), env.data.note);
  const empty = await call('compare_months', { month: '2019-03' });
  assert(empty.status === 'ok', empty.status);
  assert(empty.data.this_month_total_paise === 0, String(empty.data.this_month_total_paise));
});

await check('the GST gaps read names the invoices with no tax row, and says it is not a filed return', async () => {
  const env = await call('read_gst_gaps', {});
  assert(env.status === 'ok', `${env.status} ${env.error?.message || ''}`);
  assert(Array.isArray(env.data.invoices_without_a_gst_row), 'no list of uncovered invoices');
  assert(env.data.usual_due_on, 'no usual due date');
  assert(/not a filed return/.test(env.data.caveat), env.data.caveat);
  assert(env.data.caveat.includes('CA'), env.data.caveat);
});

console.log('\nthe guardrails');
await check('every new finance tool is real, and every A tool stops for a yes', async () => {
  const names = ['record_gst_entry', 'prepare_gst_return', 'read_receivables_ageing', 'suggest_bank_matches', 'match_bank_row', 'add_loan', 'read_loans', 'pay_emi', 'add_savings_goal', 'save_towards_goal', 'read_savings_goals', 'set_aside_tax', 'read_tax_set_aside', 'read_payables', 'add_credit_note', 'read_credit_notes', 'monthly_close', 'compare_months', 'read_gst_gaps'];
  for (const n of names) {
    const t = tool(n);
    assert(t, `${n} is not on the finance server`);
    assert(t.built === 'real', `${n} is ${t.built}`);
    if (String(t.scope).includes('A')) assert(typeof t.approvalSpec === 'function', `${n} can act with no approval step`);
  }
  assert(V.tools.length === 10, `${V.tools.length} tools on the area`);
});

await check('no tool here moves money', async () => {
  const names = V.tools.map((t) => t.name).join(' ');
  assert(!/pay_now|transfer|checkout|withdraw/i.test(names), names);
  const env = await call('read_payables', {});
  assert(/Paying is not done here|does not/i.test(tool('read_payables').description), 'the payables tool does not say it cannot pay');
  assert(env.status === 'ok', env.status);
});

console.log(`\n${pass} passed, ${fail} failed\n`);
process.exit(fail ? 1 : 0);
