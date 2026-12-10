#!/usr/bin/env node
// Checks for the billing tool. It runs the real HTTP server against a throwaway
// SQLite file, so a test run never touches the demo shop's book.
//
//   node test/web.mjs

import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const dir = mkdtempSync(join(tmpdir(), 'sangati-web-'));
process.env.SANGATI_DB = join(dir, 'test.db');
process.env.SANGATI_WEB_PASSWORD = 'test-password';
process.env.SANGATI_LOG_DIR = join(dir, 'logs');

const { startWeb } = await import('../src/web/server.mjs');
const { all, get: getRow } = await import('../src/shared/db.mjs');

const quiet = { log: () => {} };
const { server, url } = await startWeb({ port: 0, ...quiet });
const port = server.address().port;
const base = `http://127.0.0.1:${port}`;

let pass = 0;
let fail = 0;
async function check(name, fn) {
  try {
    await fn();
    pass += 1;
    console.log(`  ok    ${name}`);
  } catch (err) {
    fail += 1;
    console.log(`  FAIL  ${name} -> ${err.message}`);
  }
}
function assert(cond, msg) { if (!cond) throw new Error(msg); }

let cookie = '';
async function get(path) {
  const res = await fetch(base + path, { redirect: 'manual', headers: cookie ? { cookie } : {} });
  return { status: res.status, headers: res.headers, body: await res.text() };
}
async function post(path, fields, { withCookie = true } = {}) {
  const res = await fetch(base + path, {
    method: 'POST', redirect: 'manual',
    headers: { 'content-type': 'application/x-www-form-urlencoded', ...(withCookie && cookie ? { cookie } : {}) },
    body: new URLSearchParams(fields).toString(),
  });
  return { status: res.status, headers: res.headers, body: await res.text() };
}
function setCookieFrom(res) {
  const raw = res.headers.get('set-cookie');
  assert(raw, 'no set-cookie header');
  return raw.split(';')[0];
}
function csrfFrom(html) {
  const m = /name="_csrf" value="([a-f0-9]+)"/.exec(html);
  assert(m, 'no csrf token in the page');
  return m[1];
}

console.log('\nbilling tool: login');
await check('the dashboard is closed without a session', async () => {
  const r = await get('/dashboard');
  assert(r.status === 303 && r.headers.get('location') === '/login', `got ${r.status}`);
});
await check('a wrong password is refused', async () => {
  const r = await post('/login', { username: 'rajesh', password: 'nope' }, { withCookie: false });
  assert(r.status === 401, `got ${r.status}`);
});
await check('the right password opens a session', async () => {
  const r = await post('/login', { username: 'rajesh', password: 'test-password' }, { withCookie: false });
  assert(r.status === 303, `got ${r.status}`);
  cookie = setCookieFrom(r);
  assert(cookie.startsWith('sangati_sid='), cookie);
});
await check('a signed sign-in link also opens a session', async () => {
  const auth = await import('../src/web/auth.mjs');
  const r = await get(`/login/link?token=${auth.loginToken()}`);
  assert(r.status === 303 && r.headers.get('location') === '/dashboard', `got ${r.status}`);
});
await check('a forged sign-in link is refused', async () => {
  const r = await get('/login/link?token=abc.def');
  assert(r.status === 403, `got ${r.status}`);
});

console.log('\nbilling tool: the book');
const dash = await get('/dashboard');
await check('the dashboard shows the seeded dues', async () => {
  assert(dash.status === 200, `got ${dash.status}`);
  assert(dash.body.includes('Outstanding'), 'no outstanding card');
  assert(/₹36,850/.test(dash.body), 'expected the seeded outstanding total on the page');
  assert(dash.body.includes('INV-2411'), 'no overdue invoice on the dashboard');
});

const invPage = await get('/invoices/new');
let csrf = csrfFrom(invPage.body);
const customer = all('SELECT * FROM biz_customers ORDER BY id LIMIT 1')[0];

const created = await post('/invoices', {
  _csrf: csrf, customer_id: customer.id, due_days: '10', note: 'Bulk order 121',
  description_1: 'Rice 5kg', qty_1: '3', price_1: '420',
  description_2: 'Sugar 1kg', qty_2: '10', price_2: '52',
});
await check('an invoice created on the page is written to the store', async () => {
  assert(created.status === 303, `got ${created.status}`);
  const loc = created.headers.get('location');
  assert(/^\/invoices\/INV-\d+/.test(loc), loc);
  const number = loc.split('?')[0].split('/').pop();
  const row = getRow('SELECT * FROM biz_invoices WHERE number = ?', number);
  assert(row, 'no invoice row');
  assert(row.amount_paise === 3 * 42000 + 10 * 5200, `amount ${row.amount_paise}`);
  const lines = all('SELECT * FROM biz_invoice_lines WHERE invoice_id = ?', row.id);
  assert(lines.length === 2, `${lines.length} lines`);
});

const number = getRow('SELECT number FROM biz_invoices ORDER BY rowid DESC LIMIT 1').number;
const detail = await get(`/invoices/${number}`);
await check('the invoice page shows the lines and the amount due', async () => {
  assert(detail.status === 200, `got ${detail.status}`);
  assert(detail.body.includes('Rice 5kg'), 'no line item');
  assert(detail.body.includes('1,780.00'), 'total missing');
});
csrf = csrfFrom(detail.body);
const paid = await post(`/invoices/${number}/payments`, { _csrf: csrf, amount: '1780.00', mode: 'upi', paid_on: '2026-12-11' });
await check('a payment recorded on the page settles the invoice', async () => {
  assert(paid.status === 303, `got ${paid.status}`);
  const row = getRow('SELECT * FROM biz_invoices WHERE number = ?', number);
  assert(row.paid_paise === 178000 && row.status === 'paid', `${row.paid_paise} ${row.status}`);
  const payments = all('SELECT * FROM biz_payments WHERE invoice_id = ?', row.id);
  assert(payments.length === 1 && payments[0].mode === 'upi', 'payment row missing');
});
await check('overpaying is refused and the invoice is untouched', async () => {
  const row = getRow('SELECT * FROM biz_invoices WHERE number = ?', number);
  const r = await post(`/invoices/${number}/payments`, { _csrf: csrf, amount: '10.00', mode: 'cash' });
  assert(r.status === 303, `got ${r.status}`);
  assert(String(r.headers.get('location')).includes('err='), 'no error flash');
  const after = getRow('SELECT * FROM biz_invoices WHERE number = ?', number);
  assert(after.paid_paise === row.paid_paise, 'a refused payment changed the row');
});

const stockPage = await get('/stock');
await check('a stock count can be corrected from the page', async () => {
  const r = await post('/stock/RICE-5/qty', { _csrf: csrfFrom(stockPage.body), qty: '11' });
  assert(r.status === 303, `got ${r.status}`);
  const row = getRow('SELECT qty FROM biz_stock WHERE sku = ?', 'RICE-5');
  assert(row.qty === 11, `qty ${row.qty}`);
});
await check('a form without the csrf token is refused', async () => {
  const r = await post('/stock/RICE-5/qty', { qty: '99' });
  assert(r.status === 403, `got ${r.status}`);
  const row = getRow('SELECT qty FROM biz_stock WHERE sku = ?', 'RICE-5');
  assert(row.qty === 11, 'the refused form still changed the row');
});
await check('suppliers and rates are on the page and can be added', async () => {
  const page = await get('/suppliers');
  assert(page.body.includes('Gupta Wholesale'), 'no seeded supplier');
  const r = await post('/suppliers/rates', { _csrf: csrfFrom(page.body), supplier_id: 's2', sku: 'TEA-250', rate: '139.50', quoted_on: '2026-12-11' });
  assert(r.status === 303, `got ${r.status}`);
  const rate = getRow('SELECT * FROM biz_supplier_rates WHERE supplier_id = ? AND sku = ?', 's2', 'TEA-250');
  assert(rate && rate.rate_paise === 13950, 'rate not saved');
});

await check('a draft is sent from the messages page, through the same gate an agent meets', async () => {
  const { saveDraft } = await import('../src/verticals/business/store.mjs');
  const d = saveDraft({ kind: 'dues_reminder', customerId: 'c1', channel: 'whatsapp', to: '+919000000011', body: 'Namaste, Rs 4,850 is due on INV-2411.', createdBy: 'test' });
  const page = await get('/messages');
  assert(page.body.includes('Drafted, waiting for a yes'), 'no drafts section');
  assert(page.body.includes(d.id), 'the draft is not on the page');
  const r = await post('/messages/send', { _csrf: csrfFrom(page.body), draft_id: d.id });
  assert(r.status === 303, `got ${r.status}`);
  const ob = getRow('SELECT * FROM biz_outbox WHERE draft_id = ?', d.id);
  assert(ob, 'nothing reached the outbox');
  assert(ob.transport === 'outbox', `transport ${ob.transport}`);
  assert(getRow('SELECT status FROM biz_drafts WHERE id = ?', d.id).status === 'sent', 'the draft is not marked sent');
  const appr = getRow("SELECT * FROM gate_approvals WHERE tool = 'send_whatsapp_message' ORDER BY created_at DESC LIMIT 1");
  assert(appr, 'the gate recorded nothing');
  assert(appr.status !== 'pending', `the approval is still ${appr.status}`);
});

await check('the automation page shows the rules, their switches and the runner log', async () => {
  const { createRunner } = await import('../src/runner.mjs');
  const runner = createRunner({ now: () => new Date('2026-12-11T08:00:00+05:30'), dryRun: true, log: () => {} });
  await runner.tick();
  const page = await get('/automation');
  assert(page.status === 200, `got ${page.status}`);
  assert(page.body.includes('Automation lane'), 'no automation page');
  assert(page.body.includes('biz-dues-15d'), 'the dues rule is not listed');
  assert(page.body.includes('dry_run'), 'the runner log is not on the page');
});

await check('the switch on that page turns a rule off for real', async () => {
  const page = await get('/automation');
  const r = await post('/automation/toggle', { _csrf: csrfFrom(page.body), rule_id: 'biz-dues-15d', enabled: '0' });
  assert(r.status === 303, `got ${r.status}`);
  const { isRuleEnabled } = await import('../src/shared/rules.mjs');
  assert(isRuleEnabled('biz-dues-15d') === false, 'the switch did not take');
});

await check('the finance page shows the bills, the subscriptions and the forecast from the store', async () => {
  const page = await get('/finance');
  assert(page.status === 200, `got ${page.status}`);
  for (const heading of ['Bills due', 'Subscriptions found in the statement', 'Cash flow, and the next three months', 'Provider tariffs on file']) {
    assert(page.body.includes(heading), `no "${heading}"`);
  }
  assert(page.body.includes('projected'), 'the forecast rows are not marked as projected');
});

await check('recording a bill on that page writes it to the finance store', async () => {
  const page = await get('/finance');
  const before = getRow('SELECT count(*) AS n FROM fin_bills').n;
  const r = await post('/finance/bill', {
    _csrf: csrfFrom(page.body), vendor: 'Test Water Board', description: 'Quarter', amount: '412.50',
    due_on: new Date(Date.now() + 5 * 86400000).toISOString().slice(0, 10),
  });
  assert(r.status === 303, `got ${r.status}`);
  assert(getRow('SELECT count(*) AS n FROM fin_bills').n === before + 1, 'no bill was written');
  const row = getRow("SELECT * FROM fin_bills WHERE vendor = 'Test Water Board'");
  assert(row.amount_paise === 41250, `amount ${row.amount_paise}`);
});

await check('the everyday page shows the documents, the index, the register and the requests', async () => {
  const page = await get('/everyday');
  assert(page.status === 200, `got ${page.status}`);
  for (const heading of ['Documents on file, and when they expire', 'The words inside the files', 'The vendor register', 'Requests and what came back']) {
    assert(page.body.includes(heading), `no "${heading}"`);
  }
});

await check('adding a vendor on that page writes it to the register', async () => {
  const page = await get('/everyday');
  const before = getRow('SELECT count(*) AS n FROM evd_vendors').n;
  const r = await post('/everyday/vendor', { _csrf: csrfFrom(page.body), name: 'Page Test Plumber', trade: 'plumber', phone: '+919000000099' });
  assert(r.status === 303, `got ${r.status}`);
  assert(getRow('SELECT count(*) AS n FROM evd_vendors').n === before + 1, 'no vendor was written');
});

await check('the people page shows who is owed a reply, the dates, the promises and what is remembered', async () => {
  const page = await get('/people');
  assert(page.status === 200, `got ${page.status}`);
  for (const heading of ['Replies owed', 'Dates in the next 60 days', 'The contacts', 'Promises made', 'What is remembered about people']) {
    assert(page.body.includes(heading), `no "${heading}"`);
  }
});

await check('remembering something on that page keeps it against the person', async () => {
  const page = await get('/people');
  const before = getRow('SELECT count(*) AS n FROM ppl_memory').n;
  const r = await post('/people/remember', { _csrf: csrfFrom(page.body), person: 'Anita Gupta', about: 'Prefers a call to a message.', kind: 'preference' });
  assert(r.status === 303, `got ${r.status}`);
  assert(getRow('SELECT count(*) AS n FROM ppl_memory').n === before + 1, 'nothing was kept');
});

await check('the time page shows the day, the tasks, the free slots and what slipped', async () => {
  const page = await get('/time');
  assert(page.status === 200, `got ${page.status}`);
  for (const heading of ['calendar', 'Tasks due, and what is already late', 'Free slots today', 'What slipped last week', 'The week ahead']) {
    assert(page.body.includes(heading), `no "${heading}"`);
  }
});

await check('the dates table names the person, and a future task is not shown as negative days', async () => {
  const people = await get('/people');
  assert(people.status === 200, `people ${people.status}`);
  const datesBlock = people.body.split('Dates in the next 60 days')[1].split('The contacts')[0];
  assert(/<td[^>]*>[A-Z][a-z]+ [A-Z][a-z]+</.test(datesBlock), 'no name in the dates table');
  assert(!/undefined|null/.test(datesBlock), 'a hole in the dates table');
  const time = await get('/time');
  const tasksBlock = time.body.split('Tasks due, and what is already late')[1].split('Free slots today')[0];
  assert(!/<td class="num">-\d+<\/td>/.test(tasksBlock), 'a negative day count in the tasks table');
  assert(/<td class="num">(in \d+|today|\d+ late)<\/td>/.test(tasksBlock), 'the day count is not in words');
});

await check('adding a task on that page writes it to the local list', async () => {
  const page = await get('/time');
  const before = getRow('SELECT count(*) AS n FROM tim_tasks').n;
  const r = await post('/time/task', { _csrf: csrfFrom(page.body), title: 'Page test task', due: new Date(Date.now() + 86400000).toISOString().slice(0, 10) });
  assert(r.status === 303, `got ${r.status}`);
  assert(getRow('SELECT count(*) AS n FROM tim_tasks').n === before + 1, 'no task was written');
});

console.log(`\n${pass} passed, ${fail} failed\n`);
server.close();
process.exit(fail ? 1 : 0);
