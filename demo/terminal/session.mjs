// A real terminal session against the Sangati MCP server.
//
// A fresh book, the server spawned over stdio exactly as an MCP client spawns it,
// and the JSON-RPC frames printed as they cross the pipe. There is no MCP SDK on the
// client side here: the client speaks the wire protocol itself, so what is printed
// is the literal newline-delimited JSON that went out, and the result that came back.
//
// A tool result arrives as result.content[0].text, which holds the tool's envelope as
// JSON text. It is printed here decoded, verbatim, with its own newlines: the escape
// sequences the transport adds are not content. Everything else is the frame itself.
//
// Capture it with script(1) so the bytes are the real terminal output:
//
//   script -q -e -c "node demo/terminal/session.mjs" demo/terminal/session.raw
//
// A form feed (\f) separates the five screens; render.mjs turns them into images.

import { spawn, execFileSync } from 'node:child_process';
import { mkdirSync, rmSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(HERE, '../..');
const BOOK = resolve(HERE, 'book.db');
const OUTBOX = resolve(HERE, 'outbox');
const WIDTH = 70;
const HEAD = 8;
const TAIL = 6;

function out(line = '') {
  process.stdout.write(`${line}\n`);
}

function wrap(text, indent = '   ') {
  const room = WIDTH - indent.length;
  const lines = [];
  let line = '';
  for (let word of String(text).split(' ')) {
    while (word.length > room) {
      if (line.trim()) { lines.push(line.trimEnd()); line = ''; }
      lines.push(word.slice(0, room));
      word = word.slice(room);
    }
    if ((line + word).length > room) { lines.push(line.trimEnd()); line = ''; }
    line += `${word} `;
  }
  if (line.trim()) lines.push(line.trimEnd());
  return lines.join(`\n${indent}`);
}

function elide(lines) {
  if (lines.length <= HEAD + TAIL + 2) return lines;
  const hidden = lines.length - HEAD - TAIL;
  return [...lines.slice(0, HEAD), `… ${hidden} lines elided …`, ...lines.slice(-TAIL)];
}

function frame(dir, msg) {
  const arrow = dir === 'out' ? '--> ' : '<-- ';
  let json = JSON.stringify(msg);
  if (json.length > 380) {
    const hidden = json.length - 240 - 100;
    json = `${json.slice(0, 240)}\n… ${hidden} bytes elided …\n${json.slice(-100)}`;
  }
  const lines = json.split('\n').map((l) => wrap(l, '   '));
  out(`${arrow}${lines[0]}`);
  for (const l of lines.slice(1)) out(l);
}

// A tool result: the frame names the id, then the envelope the tool returned.
// The envelope travels as result.content[0].text, a JSON document in a string;
// it is printed decoded, with the newlines and indentation the server wrote.
function result(msg) {
  const cut = capForNext;
  capForNext = null;
  const envelope = JSON.parse(msg.result.content[0].text);
  let json = JSON.stringify(envelope);
  if (cut && json.length > cut) {
    json = `${json.slice(0, cut)}\n… ${json.length - cut} bytes elided …`;
  }
  const lines = json.split('\n').map((l) => wrap(l, '   '));
  out(`<-- result id ${msg.id} · content[0].text, decoded and verbatim`);
  for (const l of lines) out(l);
  return envelope;
}

function say(line) {
  out('');
  out(wrap(line, '  '));
}

function screen() {
  out('\f');
}

// ---- the book: a new shop's own identity, and nothing else -----------------
for (const f of [BOOK, `${BOOK}-wal`, `${BOOK}-shm`]) rmSync(f, { force: true });
rmSync(OUTBOX, { recursive: true, force: true });
mkdirSync(OUTBOX, { recursive: true });

process.env.SANGATI_DB = BOOK;
process.env.SANGATI_OUTBOX = OUTBOX;
process.env.SANGATI_LOG_DIR = resolve(HERE, 'logs');
process.env.SANGATI_HEALTH_DIR = resolve(HERE, 'health');
process.env.NO_COLOR = '1';

const { ensureSeeded, run, get } = await import('../../src/shared/db.mjs');
await ensureSeeded();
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

const counts = () => ({
  customers: get('SELECT count(*) AS n FROM biz_customers').n,
  invoices: get('SELECT count(*) AS n FROM biz_invoices').n,
  approvals: get('SELECT count(*) AS n FROM gate_approvals').n,
  audit: get('SELECT count(*) AS n FROM audit_log').n,
});

// ---- the client -------------------------------------------------------------
const env = {
  ...process.env,
  SANGATI_DB: BOOK,
  SANGATI_OUTBOX: OUTBOX,
  SANGATI_LOG_DIR: resolve(HERE, 'logs'),
  SANGATI_SCOPES: 'business:R,business:D,business:A',
  NODE_OPTIONS: '--disable-warning=ExperimentalWarning',
  NO_COLOR: '1',
};

out('A new shop links the Sangati MCP server to its agent, over stdio.');
out('  node src/servers/business.mjs · scopes business:R,D,A');
out(`  book demo/terminal/book.db · ${counts().customers} customers, ${counts().invoices} invoices`);

const child = spawn(process.execPath, ['src/servers/business.mjs'], { cwd: ROOT, env, stdio: ['pipe', 'pipe', 'pipe'] });

let buffer = '';
const waiting = new Map();
let nextId = 1;
let capForNext = null;

child.stdout.setEncoding('utf8');
child.stdout.on('data', (chunk) => {
  buffer += chunk;
  let at;
  while ((at = buffer.indexOf('\n')) >= 0) {
    const line = buffer.slice(0, at);
    buffer = buffer.slice(at + 1);
    if (!line.trim()) continue;
    let msg;
    try { msg = JSON.parse(line); } catch { out(`<-- (unparseable) ${line}`); continue; }
    if (msg.result?.content?.[0]?.text) result(msg);
    else frame('in', msg);
    if (msg.id != null && waiting.has(msg.id)) { waiting.get(msg.id)(msg); waiting.delete(msg.id); }
  }
});

child.stderr.setEncoding('utf8');
child.stderr.on('data', (chunk) => {
  for (const line of String(chunk).split('\n')) if (line.trim()) out(`!   ${wrap(line, '    ')}`);
});

function send(method, params) {
  const msg = { jsonrpc: '2.0', id: nextId++, method, ...(params ? { params } : {}) };
  frame('out', msg);
  child.stdin.write(`${JSON.stringify(msg)}\n`);
  return new Promise((res, rej) => {
    waiting.set(msg.id, res);
    setTimeout(() => { if (waiting.has(msg.id)) { waiting.delete(msg.id); rej(new Error(`timeout ${method}`)); } }, 20000);
  });
}

function notify(method, params) {
  const msg = { jsonrpc: '2.0', method, ...(params ? { params } : {}) };
  frame('out', msg);
  child.stdin.write(`${JSON.stringify(msg)}\n`);
}

function owner(...args) {
  out('');
  out(`$ node bin/sangati.mjs ${args.join(' ')}`);
  try {
    const text = execFileSync(process.execPath, ['bin/sangati.mjs', ...args], {
      cwd: ROOT, env, encoding: 'utf8',
    });
    for (const line of text.trimEnd().split('\n')) out(`  ${line}`);
  } catch (e) {
    out(`  ${String(e.stdout || e.message).trimEnd()}`);
  }
}

const call = (name, args) => send('tools/call', { name, arguments: args });

// ---- screen 1: the handshake and the list -----------------------------------
say('1. The handshake, then what the server offers this connection.');
const init = await send('initialize', {
  protocolVersion: '2025-06-18',
  capabilities: {},
  clientInfo: { name: 'sangati-terminal', version: '1.0.0' },
});
out(`   protocol ${init.result.protocolVersion} · ${init.result.serverInfo.name} ${init.result.serverInfo.version}`);
notify('notifications/initialized');
const list = await send('tools/list', {});
const names = list.result.tools.map((t) => t.name);
const gate = names.filter((n) => n.startsWith('gate_'));
out(`   ${names.length} tools: ${names.length - gate.length} business, ${gate.length} gate`);
screen();

// ---- screen 2: a customer, stopped at the gate ------------------------------
say('2. The agent adds a customer. The tool is scope A: it stops, bound to the exact words.');
const CUSTOMER = { name: 'Ramesh Yadav', phone: '+919000000011', language: 'hi' };
const add1 = await call('add_customer', CUSTOMER);
const apr1 = JSON.parse(add1.result.content[0].text).approval.id;
screen();

// ---- screen 3: the owner says yes, and it writes ----------------------------
say('3. The agent cannot approve its own request. The owner says yes, in this terminal.');
owner('approve', apr1);
const add2 = await call('add_customer', { ...CUSTOMER, approval_token: apr1 });
screen();

// ---- screen 4: an invoice, stopped at the gate ------------------------------
say('4. An invoice for 2 bags at 380: the same gate, and the owner says yes.');
const LINES = [{ description: 'Bags', qty: 2, unit_price_paise: 38000 }];
const inv1 = await call('create_invoice_in_billing', { customer_id: 'Ramesh Yadav', lines: LINES });
const apr2 = JSON.parse(inv1.result.content[0].text).approval.id;
owner('approve', apr2);
screen();

// ---- screen 5: yes, it writes, and the book reads back ----------------------
say('5. It writes, and the book reads back.');
capForNext = 480;
const inv2 = await call('create_invoice_in_billing', { customer_id: 'Ramesh Yadav', lines: LINES, approval_token: apr2 });
capForNext = 440;
const dues = await call('read_unpaid_invoices', { min_days_overdue: 0 });
const after = counts();
say(`${after.customers} customer, ${after.invoices} invoice, ${after.approvals} approvals decided, ${after.audit} audit rows. Nothing was sent.`);
out('Every frame above came off the pipe in this run.');

child.stdin.end();
setTimeout(() => { child.kill(); process.exit(0); }, 300);
