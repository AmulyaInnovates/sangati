#!/usr/bin/env node
// A shaped walk of the live site: every op in every area, called the way a buyer
// would call it, with real ids read out of that buyer's own book.
//
// A schema-built call proves the gate and nothing else. This one carries real
// arguments, so a handler that cannot cope with real data shows up here.
//
//   node scripts/live-walk.mjs --base https://sangati.alpha-forge.dev [--areas finance,business]

import { readFileSync } from 'node:fs';

const arg = (name, fallback = null) => {
  const i = process.argv.indexOf(`--${name}`);
  return i > -1 && process.argv[i + 1] && !process.argv[i + 1].startsWith('--') ? process.argv[i + 1] : fallback;
};
const BASE = (arg('base') || 'https://sangati.alpha-forge.dev').replace(/\/$/, '');
const AREAS = (arg('areas') || 'business,finance,time,health,people,everyday,education').split(',');
const SPACING_MS = Number(arg('spacing', '700'));
// --sub-only walks just the tools that carry their own actions, which is the
// check a strict client cares about and is quick enough to run on its own.
const SUB_ONLY = process.argv.includes('--sub-only');
const wait = (ms = SPACING_MS) => new Promise((r) => setTimeout(r, ms));

const keys = JSON.parse(readFileSync(new URL('../public/demo-keys.json', import.meta.url), 'utf8')).keys;
const keyFor = (area) => keys[Object.keys(keys).find((k) => k.split('+').includes(area))];
if (!keyFor('business')) { console.error('no demo keys in public/demo-keys.json'); process.exit(2); }

async function call(area, tool, args) {
  const res = await fetch(`${BASE}/api/v1/${area}/${tool}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', authorization: 'Bearer ' + keyFor(area) },
    body: JSON.stringify(args),
  });
  const text = await res.text();
  let body;
  try { body = JSON.parse(text); } catch { body = { raw: text.slice(0, 200) }; }
  return { http: res.status, body };
}

// Real ids, read from the book itself, per noun.
const ids = {};
async function discover(area, tool, args, pick) {
  const r = await call(area, tool, args);
  await wait();
  try { return pick(r.body && r.body.data) ?? null; } catch { return null; }
}

const first = (list) => (Array.isArray(list) && list.length ? list[0] : null);

async function discoverIds() {
  const inv = await discover('business', 'invoices', { op: 'unpaid' }, (d) => first(d.items));
  if (inv) { ids.invoice_id = inv.invoice_id; ids.customer_id = inv.customer_id; ids.customer_name = inv.customer_name; }
  const stock = await discover('business', 'stock', { op: 'check' }, (d) => first(d.items));
  if (stock) ids.sku = stock.sku;
  const bill = await discover('finance', 'bills', { op: 'payables' }, (d) => first(d.pay_in_this_order));
  if (bill) ids.bill_id = bill.id;
  const loan = await discover('finance', 'loans', { op: 'read' }, (d) => first(d.loans));
  if (loan) ids.loan_id = loan.id;
  const goal = await discover('finance', 'savings', { op: 'goals' }, (d) => first(d.goals));
  if (goal) ids.goal_id = goal.id;
  const med = await discover('health', 'medicines', { op: 'list' }, (d) => first(d.medicines));
  if (med) ids.medicine = med.name;
  const rec = await discover('health', 'records', { op: 'read' }, (d) => first(d.records));
  if (rec) ids.record_id = rec.id;
  const parcel = await discover('everyday', 'parcels', { op: 'read' }, (d) => first(d.parcels));
  if (parcel) ids.parcel_id = parcel.id;
  const contact = await discover('people', 'contacts', { op: 'read' }, (d) => first(d.contacts));
  if (contact) { ids.contact_id = contact.id; ids.contact_name = contact.name; }
  const exam = await discover('education', 'exams', { op: 'read' }, (d) => first(d.exams));
  if (exam) ids.exam_id = exam.exam_id || exam.id;
}

// Arguments for one op, from its published schema, with real ids where the field
// wants one.
function argsFor(schema, op) {
  const required = (schema['x-required-per-op'] && schema['x-required-per-op'][op]) || schema.required || [];
  const props = schema.properties || {};
  const args = {};
  if (props.op) args.op = op;
  for (const field of required) {
    if (field === 'sub_op') continue;
    const node = props[field] || {};
    const type = Array.isArray(node.type) ? node.type[0] : node.type;
    if (ids[field] !== undefined) { args[field] = ids[field]; continue; }
    if (field.endsWith('_id') && ids[field.replace(/_id$/, '') + '_id']) { args[field] = ids[field.replace(/_id$/, '') + '_id']; continue; }
    if (Array.isArray(node.enum) && node.enum.length) { args[field] = node.enum[0]; continue; }
    if (type === 'string') {
      const looksLikeDate = node.format === 'date' || /YYYY-MM-DD/i.test(String(node.description || ''))
        || /(^|_)(on|date|day|from|to|start|end|due|expires)($|_)/i.test(field);
      args[field] = looksLikeDate ? '2026-12-20' : 'x';
      continue;
    }
    if (type === 'integer' || type === 'number') { args[field] = Math.max(node.minimum ?? 1, 1); continue; }
    if (type === 'boolean') { args[field] = false; continue; }
    if (type === 'array') {
      const item = node.items || {};
      const itemType = Array.isArray(item.type) ? item.type[0] : item.type;
      const one = Array.isArray(item.enum) && item.enum.length ? item.enum[0]
        : itemType === 'object' ? {}
        : itemType === 'number' || itemType === 'integer' ? 1
        : 'mon';
      args[field] = [one];
      continue;
    }
    if (type === 'object') { args[field] = {}; continue; }
  }
  return args;
}

const DESIGNED = new Set(['ok', 'APPROVAL_REQUIRED', 'NOT_FOUND', 'NO_ROWS', 'EMPTY', 'NOTHING', 'NO_SUBJECT',
  'NO_PAPERS', 'NO_WORDS', 'NO_FILE_STORE', 'NO_UPI_ID', 'NO_SLOT', 'NO_TASKS', 'BAD_DAY', 'BAD_TIME',
  'PAGE_REQUIRED', 'NOT_BUILT', 'NO_CONTACT', 'PERSON_NOT_FOUND', 'RECORD_NOT_FOUND', 'BILL_NOT_FOUND',
  'INVOICE_NOT_FOUND', 'NO_EXAM', 'NO_GOAL', 'NO_LOAN', 'MEMBER_NOT_FOUND', 'NOTHING_TO_DO',
  // Designed refusals a placeholder argument runs into: the handler names the
  // field it needs, which is the honest answer to a call that did not carry it.
  'NO_FILE', 'NO_VENDOR', 'NO_BILL', 'NO_RECIPIENT', 'BANK_ROW_NOT_FOUND', 'NOT_CONFIGURED',
  'NO_NUMBER', 'NO_TEXT', 'NO_PHONE', 'NO_EMAIL', 'NO_AMOUNT', 'NO_DAY', 'NO_TITLE', 'NO_NAME',
  'NO_WAY_TO_REACH', 'NO_PERSON', 'DRAFT_NOT_FOUND', 'PROMISE_NOT_FOUND', 'NO_PAPER', 'NO_WORK',
  'NO_CONSENT', 'NO_DRAFT']);

const problems = [];
let walked = 0;
let ok = 0;
await discoverIds();
console.log(`walking ${AREAS.join(', ')} against ${BASE}`);
console.log(`real ids: ${Object.keys(ids).length} found\n`);

if (!SUB_ONLY) for (const area of AREAS) {
  const list = await fetch(`${BASE}/api/v1/${area}/tools`, {
    headers: { accept: 'application/json', authorization: 'Bearer ' + keyFor(area) },
  });
  const payload = await list.json().catch(() => null);
  const tools = (payload && (payload.tools || payload.actions || [])) || [];
  for (const tool of tools) {
    const schema = tool.inputSchema || tool.input || null;
    const ops = tool.ops || tool.actions || [];
    const opNames = Array.isArray(ops) ? ops.map((o) => (typeof o === 'string' ? o : o.op || o.name)).filter(Boolean) : [];
    if (!schema || !opNames.length) continue;
    for (const op of opNames) {
      const args = argsFor(schema, op);
      walked += 1;
      const r = await call(area, tool.name, args);
      await wait();
      const code = (r.body && r.body.error && r.body.error.code) || (r.body && r.body.status === 'error' ? 'ERROR' : 'ok');
      if (DESIGNED.has(code)) { ok += 1; continue; }
      problems.push(`${area}/${tool.name}:${op} -> ${code}: ${String((r.body && r.body.error && r.body.error.message) || '').slice(0, 110)}`);
    }
  }
}

// A strict client reads the schema and nothing else. For the tools that carry
// their own actions, call every sub-op the schema publishes for the action, built
// from the published fields, without touching the description.
for (const area of AREAS) {
  const list = await fetch(`${BASE}/api/v1/${area}/tools`, {
    headers: { accept: 'application/json', authorization: 'Bearer ' + keyFor(area) },
  });
  const payload = await list.json().catch(() => null);
  for (const tool of (payload && payload.tools) || []) {
    const schema = tool.input || null;
    if (!schema || !schema.properties || !schema.properties.sub_op) continue;
    const perOp = schema['x-sub-ops-per-op'] || {};
    const allowed = schema.properties.sub_op.enum || [];
    for (const [op, subs] of Object.entries(perOp)) {
      for (const sub of subs) {
        if (!allowed.includes(sub)) { problems.push(`${area}/${tool.name}:${op} -> sub_op ${sub} is not in the published enum`); continue; }
        const args = argsFor(schema, op);
        args.sub_op = sub;
        walked += 1;
        const r = await call(area, tool.name, args);
        await wait();
        const code = (r.body && r.body.error && r.body.error.code) || (r.body && r.body.status === 'error' ? 'ERROR' : 'ok');
        if (DESIGNED.has(code) || code === 'NOT_CONFIGURED') { ok += 1; continue; }
        problems.push(`${area}/${tool.name}:${op} sub_op=${sub} -> ${code}: ${String((r.body && r.body.error && r.body.error.message) || '').slice(0, 110)}`);
      }
    }
  }
}

console.log(`${walked} ops walked, ${ok} answered with a real answer or a designed refusal, ${problems.length} flagged`);
for (const p of problems) console.log('  ' + p);
process.exit(problems.length ? 1 : 0);
