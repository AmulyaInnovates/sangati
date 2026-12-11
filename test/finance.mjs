#!/usr/bin/env node
// Checks for the finance vertical: the statement import and its categories, the
// subscriptions it finds, the bills, the payment link, the gate on asking for
// money, the cash-flow view and its forecast, the provider comparison that only
// knows what was typed in, the leaves that refuse without a key, and the finance
// rules firing on the runner.
//
//   node test/finance.mjs

import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

const dir = mkdtempSync(join(tmpdir(), 'sangati-fin-'));
process.env.SANGATI_DB = join(dir, 'test.db');
process.env.SANGATI_OUTBOX = join(dir, 'outbox');
process.env.SANGATI_LOG_DIR = join(dir, 'logs');

const { ensureSeeded, all, get } = await import('../src/shared/db.mjs');
const { dispatch } = await import('../src/shared/registry.mjs');
const { VERTICALS_BY_ID } = await import('../src/shared/verticals.mjs');
const { ScopeSet } = await import('../src/shared/scopes.mjs');
const approvals = await import('../src/shared/approval.mjs');
const { createRunner } = await import('../src/runner.mjs');
import { compatTool, compatArgs } from './_compat.mjs';
const store = await import('../src/verticals/finance/store.mjs');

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
const txnCount = () => all('SELECT count(*) AS n FROM fin_transactions')[0].n;

console.log('the statement');
await check('a bank statement CSV imports into our own store', async () => {
  const before = txnCount();
  const env = await call('track_expenses_and_subscriptions', { op: 'import', statement_path: resolve('demo/data/statement-sample.csv'), account_label: 'test account' });
  assert(env.status === 'ok', `${env.status} ${env.error?.message || ''}`);
  assert(env.data.imported > 0, 'nothing imported');
  assert(txnCount() === before + env.data.imported, 'the count does not match what it said');
});

await check('a second import of the same file adds nothing', async () => {
  const before = txnCount();
  const env = await call('track_expenses_and_subscriptions', { op: 'import', statement_path: resolve('demo/data/statement-sample.csv') });
  assert(txnCount() === before, `${txnCount() - before} rows were duplicated`);
  assert(env.data.skipped > 0, 'it claims every row was new');
});

await check('a line nobody has a rule for stays Uncategorised rather than guessed', async () => {
  const rows = all('SELECT category, category_source FROM fin_transactions');
  assert(rows.length > 0, 'no transactions');
  assert(rows.every((r) => r.category === null || r.category_source === 'rule'), 'a category appeared from nowhere');
  assert(rows.some((r) => r.category === null), 'every line got a category, which is not how a rule set behaves');
});

await check('subscriptions are found from repeats across months', async () => {
  const env = await call('track_expenses_and_subscriptions', { op: 'subscriptions' });
  const subs = env.data.subscriptions;
  assert(subs.length > 0, 'no subscriptions found');
  assert(subs.some((s) => /netflix/i.test(s.counterparty)), `netflix not among: ${subs.map((s) => s.counterparty).join(', ')}`);
  assert(subs.every((s) => s.months.length >= 2), 'a subscription with one month behind it');
  assert(subs.every((s) => s.last_paid_on), 'a subscription with no date on it');
});

await check('a counterparty seen once is not called a subscription', async () => {
  const once = get("SELECT counterparty FROM fin_transactions GROUP BY lower(counterparty) HAVING count(*) = 1 LIMIT 1");
  if (!once) return;
  const env = await call('track_expenses_and_subscriptions', { op: 'subscriptions' });
  assert(!env.data.subscriptions.some((s) => s.counterparty === once.counterparty), `${once.counterparty} was called a subscription`);
});

console.log('\nthe bills');
let bill = null;
await check('a bill is recorded and shows how long is left', async () => {
  const due = new Date(Date.now() + 2 * 86_400_000).toISOString().slice(0, 10);
  // A bill changes what the owner owes, so it stops for a yes like every other
  // write to the book: ask, approve as the owner, then run it.
  const args = { op: 'add', vendor: 'BSES Electricity', description: 'November bill', amount_paise: 187000, due_on: due };
  const asked = await call('manage_bills_and_payments', args);
  assert(asked.error?.code === 'APPROVAL_REQUIRED', `${asked.status} ${asked.error?.code || ''}`);
  approvals.decide(asked.approval.id, 'approved', { by: 'test-owner' });
  const added = await call('manage_bills_and_payments', { ...args, approval_token: asked.approval.id });
  assert(added.status === 'ok', `${added.status} ${added.error?.message || ''}`);
  bill = store.billById(added.data.bill.id);
  assert(bill && bill.due_on === due, JSON.stringify(bill));
  const list = await call('manage_bills_and_payments', { op: 'list', status: 'due' });
  const row = list.data.items.find((b) => b.id === bill.id);
  assert(row, 'the bill is not on the list');
  assert(row.days_to_due <= 3 && row.days_to_due >= 0, `days_to_due ${row.days_to_due}`);
});

await check('a payment link is built for the exact amount and never charges', async () => {
  const env = await call('manage_bills_and_payments', { op: 'payment_link', bill_id: bill.id });
  assert(env.status === 'ok', `${env.status} ${env.error?.message || ''}`);
  const link = env.data.url || env.data.link;
  assert(String(link).startsWith('upi://pay'), String(link));
  assert(/1870\.00/.test(String(link)), `the amount is not in the link: ${link}`);
});

await check('the shared payment leaf makes a link for a bill too', async () => {
  const env = await call('payment_link', { bill_id: bill.id });
  assert(env.status === 'ok', `${env.status} ${env.error?.message || ''}`);
  assert(env.data.url.startsWith('upi://pay'), env.data.url);
  assert(/1870\.00/.test(env.data.url), env.data.url);
});

await check('asking the customer for money stops for one yes, then lands in the outbox', async () => {
  const asked = await call('manage_bills_and_payments', { op: 'request_payment', bill_id: bill.id, to: '+919000000011' });
  assert(asked.error?.code === 'APPROVAL_REQUIRED', `${asked.error?.code} ${asked.error?.message || ''}`);
  approvals.decide(asked.approval.id, 'approved', { by: 'test-owner' });
  const sent = await call('manage_bills_and_payments', { op: 'request_payment', bill_id: bill.id, to: '+919000000011', approval_token: asked.approval.id });
  assert(sent.status === 'ok', `${sent.status} ${sent.error?.message || ''}`);
  assert(all("SELECT * FROM biz_outbox WHERE channel = 'whatsapp'").length >= 1, 'nothing reached the outbox');
});

await check('a paid bill leaves the due list, and marking it paid moves no money', async () => {
  const asked = await call('manage_bills_and_payments', { op: 'mark_paid', bill_id: bill.id });
  assert(asked.error?.code === 'APPROVAL_REQUIRED', `${asked.status} ${asked.error?.code || ''}`);
  approvals.decide(asked.approval.id, 'approved', { by: 'test-owner' });
  const marked = await call('manage_bills_and_payments', { op: 'mark_paid', bill_id: bill.id, approval_token: asked.approval.id });
  assert(marked.status === 'ok', `${marked.status} ${marked.error?.message || ''}`);
  assert(/moved no money/.test(marked.data.note), marked.data.note);
  const env = await call('manage_bills_and_payments', { op: 'list', status: 'due' });
  assert(!env.data.items.some((b) => b.id === bill.id), 'the bill is still due');
});

console.log('\nthe view of the money');
await check('cash flow groups the months and names what was in and out', async () => {
  const env = await call('understand_cash_flow_and_budgets', { months: 6 });
  assert(env.status === 'ok', `${env.status} ${env.error?.message || ''}`);
  assert(env.data.months.length >= 1, 'no months');
  assert(env.data.months.every((m) => m.net_display !== undefined && m.statement_rows !== undefined), JSON.stringify(env.data.months[0]));
});

await check('the forecast projects from the months on file and says what it assumed', async () => {
  const env = await call('forecast_cash_flow', { months_back: 6, months_ahead: 3 });
  assert(env.status === 'ok', `${env.status} ${env.error?.message || ''}`);
  assert(env.data.basis.months_used.length >= 1, 'no basis months');
  assert(env.data.forecast.length === 3, `${env.data.forecast.length} months`);
  assert(env.data.forecast.every((f) => f.expected_net_display !== undefined), JSON.stringify(env.data.forecast[0]));
  assert(env.data.assumptions.length >= 2, 'no assumptions named');
  assert(/not a forecast of what will happen/.test(env.data.assumptions.join(' ')), env.data.assumptions.join(' '));
});

await check('providers are compared only from the tariffs someone typed in', async () => {
  const before = store.tariffs({ category: 'electricity' });
  if (!before.length) {
    const none = await call('compare_service_providers', { category: 'electricity' }).catch((e) => ({ error: { message: e.message } }));
    if (none.status === 'ok') assert(none.data.tariffs.length === 0, 'it invented providers');
    else assert(/No tariffs/.test(none.error.message), none.error.message);
  }
  store.addTariff({ category: 'broadband', provider: 'Jio', planName: '100 Mbps', pricePaise: 69900, unit: 'month', city: 'Faridabad', readOn: '2026-12-10' });
  const env = await call('compare_service_providers', { category: 'broadband' });
  assert(env.status === 'ok', env.error?.message || env.status);
  const onFile = store.tariffs({ category: 'broadband' });
  assert(env.data.count === onFile.length, `${env.data.count} compared, ${onFile.length} on file`);
  assert(env.data.cheapest.provider === onFile[0].provider, `${env.data.cheapest.provider} vs ${onFile[0].provider}`);
  assert(env.data.tariffs.every((p) => p.read_on), 'a price has no read date');
});

console.log('\nthe leaves');
await check('zapier refuses by name when no key is set, and never invents a result', async () => {
  const env = await call('zapier_action', { action: 'gmail_send_email', args: { to: 'a@b.c' } }).catch((e) => ({ error: { code: e.code, message: e.message } }));
  assert(env.error?.code === 'NOT_CONFIGURED', `${env.error?.code} ${env.error?.message || ''}`);
  assert(/ZAPIER_MCP_URL/.test(env.error.message), env.error.message);
});

await check('reading a list refuses by name when neither Notion nor Airtable is set', async () => {
  const env = await call('list_store_read', {}).catch((e) => ({ error: { code: e.code, message: e.message } }));
  assert(env.error?.code === 'NOT_CONFIGURED', `${env.error?.code} ${env.error?.message || ''}`);
  assert(/NOTION_TOKEN/.test(env.error.message), env.error.message);
});

await check('fetch_page needs no key and reads a real page', async () => {
  const env = await call('fetch_page', { url: 'https://example.com/', max_chars: 400 });
  assert(env.status === 'ok', `${env.status} ${env.error?.message || ''}`);
  assert(env.data.text.length > 0, 'nothing read');
});

console.log('\nthe finance rules');
let tick = null;
await check('all three finance rules fire on the runner at their own time', async () => {
  const due = new Date(Date.now() + 1 * 86_400_000).toISOString().slice(0, 10);
  store.addBill({ vendor: 'Jio Postpaid', amountPaise: 23900, dueOn: due });
  const at = new Date();
  at.setHours(9, 0, 0, 0);
  const runner = createRunner({ vertical: 'finance', now: () => at, dryRun: false, log: () => {} });
  tick = await runner.tick();
  const ids = tick.map((r) => r.rule_id).sort();
  assert(ids.join(',') === 'fin-bill-due-3d,fin-renewal-7d', ids.join(','));
  for (const r of tick) assert(r.outcome !== 'failed', `${r.rule_id}: ${r.detail}`);
  const first = createRunner({ vertical: 'finance', now: () => new Date(`${new Date().toISOString().slice(0, 7)}-01T09:00:00`), dryRun: false, log: () => {} });
  const monthTick = await first.tick();
  const statement = monthTick.find((r) => r.rule_id === 'fin-statement');
  assert(statement, `the monthly rule did not fire on the 1st: ${monthTick.map((o) => o.rule_id).join(',')}`);
  tick.push(statement);
});

await check('the bill-due rule notices the bill that is two days away', async () => {
  const fired = tick.find((r) => r.rule_id === 'fin-bill-due-3d');
  assert(fired.outcome === 'noticed', `${fired.outcome}: ${fired.detail || ''}`);
  assert(/Jio Postpaid/.test(fired.detail), fired.detail);
});

await check('the statement rule says what the month looks like', async () => {
  const fired = tick.find((r) => r.rule_id === 'fin-statement');
  assert(['summarised', 'nothing_to_do'].includes(fired.outcome), `${fired.outcome}: ${fired.detail}`);
  assert(fired.detail, 'the rule said nothing');
});

console.log('\nthe guardrails');
await check('no finance tool can move money, and every acting tool stops at the gate', async () => {
  const names = V.tools.map((t) => t.name).join(' ');
  assert(!/charge|pay_out|transfer|debit/i.test(names), names);
  for (const t of V.tools.filter((x) => String(x.scope).includes('A'))) {
    assert(typeof t.approvalSpec === 'function', `${t.name} can act with no approval step`);
  }
});

await check('every finance result carries a source and a timestamp', async () => {
  const env = await call('track_expenses_and_subscriptions', { op: 'summary', months: 3 });
  assert(env.source && env.timestamp, JSON.stringify({ s: env.source, t: env.timestamp }));
});

await check('nothing in the finance tree is a stub or partial', async () => {
  const bad = V.tools.filter((t) => t.built !== 'real').map((t) => `${t.name}:${t.built}`);
  assert(bad.length === 0, bad.join(', '));
});

console.log(`\n${pass} passed, ${fail} failed\n`);
process.exit(fail ? 1 : 0);
