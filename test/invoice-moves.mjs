#!/usr/bin/env node
// A repeat order, and money that is not coming.
//
//   - duplicating copies the lines into a new invoice and leaves the original
//     exactly as it was, because a repeat order is a second document
//   - writing off takes an invoice out of the unpaid list without calling it
//     paid, and keeps the reason and the day
//   - both refuse what they cannot do, before anyone is asked for a yes
//
//   node test/invoice-moves.mjs

import strict from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const dir = mkdtempSync(join(tmpdir(), 'sangati-invmoves-'));
process.env.SANGATI_DB = join(dir, 'test.db');
process.env.SANGATI_LOG_DIR = join(dir, 'logs');
process.env.SANGATI_OUTBOX = join(dir, 'outbox');
process.env.SANGATI_ROOT = dir;
delete process.env.VERCEL;

const { VERTICALS_BY_ID } = await import('../src/shared/verticals.mjs');
const { dispatch } = await import('../src/shared/registry.mjs');
const { ScopeSet } = await import('../src/shared/scopes.mjs');
const { decide } = await import('../src/shared/approval.mjs');
const store = await import('../src/verticals/business/store.mjs');
const { ensureSeeded } = await import('../src/shared/db.mjs');
await ensureSeeded();

let pass = 0;
let fail = 0;
async function check(name, fn) {
  try { await fn(); pass += 1; console.log(`  ok    ${name}`); }
  catch (err) { fail += 1; console.log(`  FAIL  ${name} -> ${err.message}`); }
}

const vertical = VERTICALS_BY_ID.business;
const tool = vertical.tools.find((t) => t.name === 'invoices');
const grants = new ScopeSet(['business:R', 'business:D', 'business:A', 'gate:read', 'gate:owner']);
const call = (args) => dispatch({ vertical, tool, args, grants, caller: 'test' });
async function act(args) {
  const asked = await call(args);
  if (asked.status !== 'approval_required') return asked;
  decide(asked.approval.id, 'approved');
  return call({ ...args, approval_token: asked.approval.id });
}

const customer = store.addCustomer({ name: 'Verma Stationers' });
const made = store.createInvoice({
  customerId: customer.id,
  lines: [{ description: 'Notebook', qty: 10, unit_price_paise: 4000 }, { description: 'Pen', qty: 5, unit_price_paise: 1000 }],
});

console.log('\nthe same order again');

await check('a duplicate is a new invoice with the same lines, and the original is untouched', async () => {
  const before = store.invoiceById(made.invoice.id);
  const env = await act({ op: 'duplicate', invoice_id: made.invoice.id });
  strict.equal(env.status, 'ok', JSON.stringify(env).slice(0, 300));
  strict.equal(env.data.lines, 2);
  strict.equal(env.data.total_paise, 45000);
  strict.notEqual(env.data.number, made.invoice.number);
  strict.equal(env.data.copied_from.number, made.invoice.number);
  const copyLines = store.invoiceLines(env.data.invoice.id);
  strict.equal(copyLines.length, 2);
  strict.equal(copyLines[0].description, 'Notebook');
  const after = store.invoiceById(made.invoice.id);
  strict.equal(after.amount_paise, before.amount_paise);
  strict.equal(after.status, before.status);
  strict.equal(after.paid_paise, before.paid_paise);
});

await check('a duplicate can take its own due date', async () => {
  const env = await act({ op: 'duplicate', invoice_id: made.invoice.number, due_on: '2027-01-31' });
  strict.equal(env.status, 'ok', JSON.stringify(env).slice(0, 300));
  strict.equal(env.data.due_on, '2027-01-31');
});

console.log('\nmoney that is not coming');

await check('a write-off leaves the unpaid list, keeps the reason, and is not called paid', async () => {
  const unpaidBefore = store.unpaidInvoices().filter((i) => i.customer_id === customer.id).length;
  const env = await act({ op: 'write_off', invoice_id: made.invoice.id, reason: 'the shop shut and the owner left the number' });
  strict.equal(env.status, 'ok', JSON.stringify(env).slice(0, 300));
  strict.equal(env.data.status, 'written_off');
  strict.equal(env.data.written_off_paise, 45000);
  strict.match(env.data.reading, /not paid/);
  const row = store.invoiceById(made.invoice.id);
  strict.equal(row.status, 'written_off');
  strict.equal(row.paid_paise, 0, 'a write-off must not look like a payment');
  strict.match(row.written_off_reason, /shut/);
  strict.equal(Boolean(row.written_off_on), true);
  const unpaidAfter = store.unpaidInvoices().filter((i) => i.customer_id === customer.id).length;
  strict.equal(unpaidAfter, unpaidBefore - 1);
});

await check('writing the same invoice off twice is refused, and names why', async () => {
  const env = await call({ op: 'write_off', invoice_id: made.invoice.id, reason: 'again' });
  strict.equal(env.error?.code, 'NOTHING_TO_WRITE_OFF', JSON.stringify(env).slice(0, 200));
});

await check('a paid invoice cannot be written off', async () => {
  const paid = store.createInvoice({ customerId: customer.id, lines: [{ description: 'Stapler', qty: 1, unit_price_paise: 12000 }] });
  store.recordPayment({ invoiceId: paid.invoice.id, amountPaise: 12000 });
  const env = await call({ op: 'write_off', invoice_id: paid.invoice.id, reason: 'x' });
  strict.equal(env.error?.code, 'NOTHING_TO_WRITE_OFF', JSON.stringify(env).slice(0, 200));
});

await check('a write-off with no reason is refused, and the refusal names the field', async () => {
  const open = store.createInvoice({ customerId: customer.id, lines: [{ description: 'Glue', qty: 2, unit_price_paise: 3000 }] });
  const env = await call({ op: 'write_off', invoice_id: open.invoice.id });
  strict.equal(env.error?.code, 'BAD_ARGUMENTS', JSON.stringify(env).slice(0, 200));
  strict.match(env.error.message, /reason/);
});

await check('an invoice the book does not have is named, for both ops', async () => {
  for (const args of [{ op: 'duplicate', invoice_id: 'i_nope' }, { op: 'write_off', invoice_id: 'i_nope', reason: 'x' }]) {
    const env = await call(args);
    strict.equal(env.error?.code, 'NO_INVOICE', JSON.stringify(env).slice(0, 200));
  }
});

console.log(`\n${pass} passed, ${fail} failed`);
if (fail) process.exit(1);
