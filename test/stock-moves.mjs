#!/usr/bin/env node
// What is on the shelf, and why.
//
// A stock number with no history is a number nobody can explain a week later. A
// delivery adds; a count corrects and says why; setting a quantity outright still
// leaves a move behind, so no write escapes the record.
//
//   node test/stock-moves.mjs

import strict from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const dir = mkdtempSync(join(tmpdir(), 'sangati-stock-'));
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
const tool = vertical.tools.find((t) => t.name === 'stock');
const grants = new ScopeSet(['business:R', 'business:D', 'business:A', 'gate:read', 'gate:owner']);
const call = (args) => dispatch({ vertical, tool, args, grants, caller: 'test' });

// Every one of these acts, so each call stops for a yes first.
async function act(args) {
  const asked = await call(args);
  if (asked.status !== 'approval_required') return asked;
  decide(asked.approval.id, 'approved');
  return call({ ...args, approval_token: asked.approval.id });
}

console.log('\nthe shelf and its history');

await check('a delivery adds to the shelf and keeps who it came from', async () => {
  const sup = store.addSupplier({ name: 'Gupta Traders' });
  store.addStockLine({ sku: 'MOVES-ATTA-1', name: 'Atta 10kg', unit: 'bag', qty: 4, reorderPoint: 2 });
  const env = await act({ op: 'receive', sku: 'MOVES-ATTA-1', qty: 6, supplier: 'Gupta Traders', reference: 'CH-118', reason: 'the Tuesday order' });
  strict.equal(env.status, 'ok', JSON.stringify(env).slice(0, 300));
  strict.equal(env.data.was, 4);
  strict.equal(env.data.added, 6);
  strict.equal(env.data.qty_on_hand, 10);
  strict.equal(env.data.supplier, 'Gupta Traders');
  const moves = store.stockMoves({ sku: 'MOVES-ATTA-1' });
  strict.equal(moves.length, 1);
  strict.equal(moves[0].kind, 'receive');
  strict.equal(moves[0].reference, 'CH-118');
  strict.equal(moves[0].supplier_id, sup.id);
  strict.equal(moves[0].reason, 'the Tuesday order');
});

await check('a supplier the book does not have keeps their name on the move, and the reply says so', async () => {
  store.addStockLine({ sku: 'MOVES-OIL-1', name: 'Mustard oil', unit: 'tin', qty: 0, reorderPoint: 1 });
  const env = await act({ op: 'receive', sku: 'MOVES-OIL-1', qty: 3, supplier: 'Nobody On The Book', reference: 'CH-9' });
  strict.equal(env.status, 'ok', JSON.stringify(env).slice(0, 300));
  strict.equal(env.data.supplier, 'Nobody On The Book');
  strict.equal(env.data.supplier_on_the_book, false);
  strict.match(env.data.reading, /not on the supplier list/);
  const move = store.stockMoves({ sku: 'MOVES-OIL-1' })[0];
  strict.equal(move.supplier_name, 'Nobody On The Book');
  strict.equal(move.supplier_id, null);
});

await check('a count corrects the shelf by the difference, and the reason is kept', async () => {
  const env = await act({ op: 'adjust', sku: 'MOVES-ATTA-1', counted_qty: 7, reason: 'three bags split in the rain' });
  strict.equal(env.status, 'ok', JSON.stringify(env).slice(0, 300));
  strict.equal(env.data.was, 10);
  strict.equal(env.data.now, 7);
  strict.equal(env.data.change, -3);
  const moves = store.stockMoves({ sku: 'MOVES-ATTA-1' });
  strict.equal(moves[0].kind, 'adjust');
  strict.equal(moves[0].qty_after, 7);
  strict.match(moves[0].reason, /split in the rain/);
});

await check('an adjustment can be given as how far off the shelf is', async () => {
  const env = await act({ op: 'adjust', sku: 'MOVES-ATTA-1', delta: 2, reason: 'two bags found in the back' });
  strict.equal(env.status, 'ok', JSON.stringify(env).slice(0, 300));
  strict.equal(env.data.now, 9);
});

await check('setting a quantity outright still leaves a move behind', async () => {
  const before = store.stockMoves({ sku: 'MOVES-ATTA-1' }).length;
  const env = await act({ op: 'set_qty', sku: 'MOVES-ATTA-1', qty: 20 });
  strict.equal(env.status, 'ok', JSON.stringify(env).slice(0, 300));
  strict.equal(store.stockMoves({ sku: 'MOVES-ATTA-1' }).length, before + 1);
  strict.equal(store.stockMoves({ sku: 'MOVES-ATTA-1' })[0].kind, 'set');
});

console.log('\nwhat it refuses');

await check('an adjustment with no reason is refused, and the refusal names the field', async () => {
  const env = await call({ op: 'adjust', sku: 'MOVES-ATTA-1', counted_qty: 5 });
  strict.equal(env.error?.code, 'BAD_ARGUMENTS', JSON.stringify(env).slice(0, 200));
  strict.match(env.error.message, /reason/);
});

await check('a count and a difference at once are refused, because they can disagree', async () => {
  const env = await call({ op: 'adjust', sku: 'MOVES-ATTA-1', counted_qty: 5, delta: -1, reason: 'x' });
  strict.equal(env.error?.code, 'BAD_ADJUSTMENT', JSON.stringify(env).slice(0, 200));
});

await check('a count below zero is refused, and the shelf is not touched', async () => {
  const before = store.stockRows().find((r) => r.sku === 'MOVES-ATTA-1').qty;
  const env = await call({ op: 'adjust', sku: 'MOVES-ATTA-1', delta: -999, reason: 'x' });
  strict.equal(env.error?.code, 'BAD_ADJUSTMENT', JSON.stringify(env).slice(0, 200));
  strict.equal(store.stockRows().find((r) => r.sku === 'MOVES-ATTA-1').qty, before);
});

await check('a SKU the book does not have is named, for both ops', async () => {
  for (const args of [{ op: 'receive', sku: 'NOPE-1', qty: 2 }, { op: 'adjust', sku: 'NOPE-1', delta: 1, reason: 'x' }]) {
    const env = await call(args);
    strict.equal(env.error?.code, 'STOCK_NOT_FOUND', JSON.stringify(env).slice(0, 200));
  }
});

await check('a delivery of nothing is refused, and the refusal names the field', async () => {
  const env = await call({ op: 'receive', sku: 'MOVES-ATTA-1', qty: 0 });
  strict.equal(env.error?.code, 'BAD_ARGUMENTS', JSON.stringify(env).slice(0, 200));
  strict.match(env.error.message, /qty/);
});

console.log(`\n${pass} passed, ${fail} failed`);
if (fail) process.exit(1);
