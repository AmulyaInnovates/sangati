// A real first session: a fresh book, the Sangati MCP server over stdio, and a real
// MCP client (the official SDK's client, the same one Claude Desktop and Cursor
// speak to). Every call and every result below is recorded as it happens; nothing
// in session.json is written by hand.
//
//   node demo/walkthrough/session.mjs
//
// The owner's own words are the prompts. The assistant's replies are written into
// the transcript from the results that came back; there is no language model in this
// script, so the wording is ours and the facts are the server's.

import { execFileSync } from 'node:child_process';
import { mkdirSync, rmSync, writeFileSync, readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(HERE, '../..');
const BOOK = resolve(HERE, 'book.db');
const OUTBOX = resolve(HERE, 'outbox');

// ---- the fresh book ---------------------------------------------------------
for (const f of [BOOK, `${BOOK}-wal`, `${BOOK}-shm`]) rmSync(f, { force: true });
rmSync(OUTBOX, { recursive: true, force: true });
rmSync(resolve(HERE, 'health'), { recursive: true, force: true });
mkdirSync(OUTBOX, { recursive: true });
process.env.SANGATI_DB = BOOK;
process.env.SANGATI_OUTBOX = OUTBOX;
process.env.SANGATI_LOG_DIR = resolve(HERE, 'logs');
process.env.SANGATI_HEALTH_DIR = resolve(HERE, 'health');

const { ensureSeeded, run, all } = await import('../../src/shared/db.mjs');
const store = await import('../../src/verticals/business/store.mjs');
await ensureSeeded();

// A new person's book: their shop and nothing else. No customers, no stock, no
// invoices. Everything the demo seed wrote is cleared, so every number below is
// theirs, and the first customer in the book is the one they add in this session.
for (const t of ['biz_invoices', 'biz_invoice_lines', 'biz_payments', 'biz_stock', 'biz_customers', 'biz_suppliers',
  'biz_supplier_rates', 'biz_drafts', 'biz_outbox', 'biz_enquiries', 'biz_purchase_orders',
  'biz_form_fills', 'biz_registrations', 'gate_approvals', 'gate_standing_rules', 'audit_log',
  'rule_runs', 'runner_log', 'fin_transactions', 'fin_imports', 'fin_bills', 'fin_tariffs',
  'evd_documents', 'evd_index', 'evd_vendors', 'evd_requests', 'evd_visits', 'ppl_people',
  'ppl_dates', 'ppl_threads', 'ppl_promises', 'ppl_memory', 'ppl_drafts', 'tim_events', 'tim_tasks',
  'hlt_medicines', 'hlt_schedules', 'hlt_reminders', 'hlt_appointments', 'hlt_followups', 'hlt_records']) {
  run(`DELETE FROM ${t}`);
}
run("UPDATE settings SET value = 'Verma Kirana Store' WHERE key = 'shop_name'");
run("UPDATE settings SET value = 'Sunil Verma' WHERE key = 'owner_name'");

const reportPath = resolve(HERE, 'blood-report.txt');
writeFileSync(reportPath, [
  'City Diagnostics, Faridabad — report of 11 December 2026',
  'Patient: Sunil Verma, 44, male',
  '',
  'HbA1c 7.6 % (4.0-5.6)',
  'Fasting glucose 148 mg/dL (70-100)',
  'Haemoglobin 13.9 g/dL (13.0-17.0)',
  'LDL cholesterol 121 mg/dL (50-130)',
  '',
  'Comment: review in three months.',
].join('\n'));

// ---- the client -------------------------------------------------------------
const log = [];
const servers = new Map();

async function connect(vertical) {
  const transport = new StdioClientTransport({
    command: process.execPath,
    args: ['--disable-warning=ExperimentalWarning', resolve(ROOT, `src/servers/${vertical}.mjs`)],
    env: { ...process.env, SANGATI_DB: BOOK, SANGATI_OUTBOX: OUTBOX, SANGATI_CALLER: 'walkthrough-client' },
    stderr: 'pipe',
  });
  const client = new Client({ name: 'walkthrough-client', version: '1.0.0' }, { capabilities: {} });
  await client.connect(transport);
  servers.set(vertical, client);
  return client;
}

function record(step) { log.push(step); return step; }

async function call(vertical, tool, args, { note = null } = {}) {
  const client = servers.get(vertical);
  const started = Date.now();
  let result; let error = null;
  try {
    result = await client.callTool({ name: tool, arguments: args });
  } catch (err) {
    error = { message: err.message };
  }
  const text = error ? null : (result.content || []).map((c) => c.text || '').join('\n');
  let body = null;
  if (text) { try { body = JSON.parse(text); } catch { body = text; } }
  return record({ kind: 'call', vertical, tool, args, ms: Date.now() - started, error, body: body ?? (error ? { error } : null) });
}

function say(who, text) { return record({ kind: 'say', who, text }); }

// An act on the book: the server stops it, the owner says yes, then it writes.
async function gated(vertical, tool, args, why) {
  const ask = await call(vertical, tool, args);
  const approval = ask.body?.error?.details?.approval || ask.body?.approval || null;
  const id = approval?.id || ask.body?.error?.details?.approval_id || null;
  if (id) {
    say('agent', `${why} The server is holding it against exactly these words: "${approval.words}" to ${approval.recipient}. Nothing is written until you approve.`);
    approve(id);
    say('owner', 'Yes, that one.');
  }
  return call(vertical, tool, { ...args, ...(id ? { approval_token: id } : {}) });
}

function approve(approvalId) {
  execFileSync(process.execPath, ['--disable-warning=ExperimentalWarning', resolve(ROOT, 'bin/sangati.mjs'), 'approve', approvalId], {
    env: { ...process.env, SANGATI_DB: BOOK, SANGATI_OUTBOX: OUTBOX },
    stdio: 'pipe',
  });
}

// ---- the session ------------------------------------------------------------
const business = await connect('business');
const tools = (await business.listTools()).tools;
record({ kind: 'tools', vertical: 'business', count: tools.length, tools: tools.map((t) => ({ name: t.name, title: t.title, description: t.description, input: t.inputSchema })) });

say('owner', 'I just signed up. My shop is Verma Kirana Store. Who owes me money right now?');
const owed0 = await call('business', 'read_unpaid_invoices', {});
say('agent', `Nothing yet. The book has ${owed0.body.data.count} unpaid invoices, ${owed0.body.data.total_due_display} outstanding, read at ${owed0.body.timestamp}.`);

say('owner', 'Start with Ramesh Yadav. He is on +919810000011, speaks Hindi, buys rice every month and pays cash.');
const added = await gated('business', 'add_customer', {
  name: 'Ramesh Yadav', phone: '+919810000011', language: 'hi', kind: 'regular', notes: 'Buys rice every month, pays by cash.',
}, 'Adding him to your own book needs your yes.');
say('agent', `In the book: ${added.body.data.name} as ${added.body.data.customer_id}. ${added.body.data.next}`);

say('owner', 'Two five-kilo bags of rice are left on the shelf. They cost me ₹300 each, and I want to know when I am down to three.');
const stock = await gated('business', 'add_stock_line', {
  sku: 'RICE-5', name: 'Rice 5kg', unit: 'bag', qty: 2, reorder_point: 3, cost_paise: 30000,
}, 'Putting a stock line into your own book needs your yes.');
say('agent', `Stock line ${stock.body.data.sku}: ${stock.body.data.qty_on_hand} ${stock.body.data.unit} on hand, reorder at ${stock.body.data.reorder_point}, cost ${stock.body.data.cost_display}. ${stock.body.data.where}`);
const level = await call('business', 'check_stock_level', { sku: 'RICE-5' });
const line = level.body.data.items[0];
say('agent', `Read back from the stock table: ${line.qty_on_hand} on hand, ${line.below_reorder ? 'at or below' : 'above'} the reorder point of ${line.reorder_point}. ${level.body.data.reading}`);

say('owner', 'Ramesh Yadav took 2 bags of rice on credit today, ₹380 a bag. Put it in the book, due in two weeks.');
const check = await call('business', 'read_customer_history', { customer_id: 'Ramesh Yadav' });
say('agent', `Found him: ${check.body.data.customer.name}, ${check.body.data.customer.phone}, ${check.body.data.invoices.length} invoices so far. Drafting the invoice now.`);
const dueOn = new Date(Date.now() + 14 * 86_400_000).toISOString().slice(0, 10);
const created = await gated('business', 'create_invoice_in_billing', {
  customer_id: 'Ramesh Yadav',
  lines: [{ description: 'Rice 5kg', qty: 2, unit_price_paise: 38000 }],
  due_on: dueOn,
}, 'Writing the invoice needs your yes.');
say('agent', `Written: invoice ${created.body.data.invoice_number} for ${created.body.data.customer}, ${created.body.data.total_display}, due ${created.body.data.due_on}. It is in the same table the billing page reads.`);
const owed1 = await call('business', 'read_unpaid_invoices', {});
say('agent', `Now ${owed1.body.data.count} unpaid invoice, ${owed1.body.data.total_due_display} outstanding. It will show as late after ${owed1.body.data.items[0].due_on}.`);
await business.close();

// ---- the same book, a personal area ----------------------------------------
const health = await connect('health');
const htools = (await health.listTools()).tools;
record({ kind: 'tools', vertical: 'health', count: htools.length, tools: htools.map((t) => ({ name: t.name, title: t.title, description: t.description, input: t.inputSchema })) });

say('owner', 'My doctor gave me this blood report today. Can you keep it and tell me what is off?');
const fileAsk = await call('health', 'file_new_report', {
  file_path: reportPath, kind: 'lab_report', title: 'Blood report, 11 December',
  taken_on: new Date().toISOString().slice(0, 10), doctor: 'Dr Harpreet Kaur', clinic: 'City Diagnostics, Faridabad',
  notes: readFileSync(reportPath, 'utf8').split('\n').slice(3, 7).join('\n'),
});
const fileApproval = fileAsk.body?.error?.details?.approval || fileAsk.body?.approval || null;
const fileApprovalId = fileApproval?.id || fileAsk.body?.error?.details?.approval_id || null;
if (fileApprovalId) {
  say('agent', `Saving it into your own record needs a yes: "${fileApproval.words}".`);
  approve(fileApprovalId);
  say('owner', 'Go ahead.');
}
const filed = await call('health', 'file_new_report', {
  file_path: reportPath, kind: 'lab_report', title: 'Blood report, 11 December',
  taken_on: new Date().toISOString().slice(0, 10), doctor: 'Dr Harpreet Kaur', clinic: 'City Diagnostics, Faridabad',
  notes: readFileSync(reportPath, 'utf8').split('\n').slice(3, 7).join('\n'),
  ...(fileApprovalId ? { approval_token: fileApprovalId } : {}),
});
const recordId = filed.body.data.record.id;
say('agent', `Kept it: ${filed.body.data.record.title}, hash ${String(filed.body.data.record.sha256 || '').slice(0, 12)}…, ${filed.body.data.note}`);
const read = await call('health', 'compare_lab_values', { op: 'read', record_id: recordId });
const values = read.body.data.values;
say('agent', [
  `Three numbers read from the report. Out of range: ${read.body.data.flagged.join('; ')}.`,
  `In range: ${values.filter((v) => !v.out_of_range).map((v) => `${v.name} ${v.value}${v.unit ? ` ${v.unit}` : ''}`).join('; ')}.`,
  read.body.data.caveat,
].join(' '));
await health.close();

// ---- what the book holds now ------------------------------------------------
const counts = {
  invoices: all('SELECT count(*) AS n FROM biz_invoices')[0].n,
  customers: all('SELECT count(*) AS n FROM biz_customers')[0].n,
  records: all('SELECT count(*) AS n FROM hlt_records')[0].n,
  audit_rows: all('SELECT count(*) AS n FROM audit_log')[0].n,
  approvals: all('SELECT count(*) AS n FROM gate_approvals')[0].n,
};

const session = {
  generated_at: new Date().toISOString(),
  book: 'demo/walkthrough/book.db',
  client: 'walkthrough-client over the official MCP SDK, stdio transport',
  servers: { business: { tools: tools.length }, health: { tools: htools.length } },
  counts,
  log,
};
writeFileSync(resolve(HERE, 'session.json'), `${JSON.stringify(session, null, 2)}\n`);
console.log(`recorded ${log.length} steps; ${counts.invoices} invoice(s), ${counts.records} record(s), ${counts.audit_rows} audit rows, ${counts.approvals} approvals`);
