#!/usr/bin/env node
// Encryption at rest, per buyer.
//
// The point of this file: a book sealed for one account cannot be opened with
// another account's key, and a row that has not been sealed yet still reads. It
// checks the layer itself, not a round trip through Postgres.
//
//   node test/at-rest.mjs

import { gzipSync, gunzipSync } from 'node:zlib';

let pass = 0;
let fail = 0;
async function check(name, fn) {
  try { await fn(); pass += 1; console.log(`  ok    ${name}`); }
  catch (err) { fail += 1; console.log(`  FAIL  ${name} -> ${err.message}`); }
}
const assert = (cond, msg) => { if (!cond) throw new Error(msg || 'assertion failed'); };

console.log('\nthe book at rest');

// With no master key the layer is a pass-through, which is what keeps a laptop
// clone and the suite working. It is not a claim that anything is encrypted.
delete process.env.SANGATI_MASTER_KEY;
const off = await import('../src/shared/at-rest.mjs');
await check('with no master key nothing is claimed to be sealed', async () => {
  assert(off.atRestAvailable() === false, 'a master key appeared from nowhere');
  const bytes = Buffer.from('plain book');
  assert(off.sealAtRest(bytes, 'acct').equals(bytes), 'bytes changed with no key');
  assert(off.isSealedAtRest(off.sealAtRest(bytes, 'acct')) === false, 'bytes look sealed with no key');
});

// Now with one.
process.env.SANGATI_MASTER_KEY = 'a-test-master-key-that-is-not-the-deployment-one';
const at = await import('../src/shared/at-rest.mjs');

await check('a book sealed for an account comes back byte for byte', async () => {
  const book = gzipSync(Buffer.from('the book, with every area in it'));
  const sealed = at.sealAtRest(book, 'acct-a');
  assert(at.isSealedAtRest(sealed), 'the sealed value does not carry the marker');
  assert(!sealed.subarray(4).includes(Buffer.from('every area')), 'the words are visible in the sealed bytes');
  assert(at.openAtRest(sealed, 'acct-a').equals(book), 'the book did not come back as it went in');
});

await check('another account cannot open it, even with the same master key', async () => {
  const sealed = at.sealAtRest(Buffer.from('acct-a book'), 'acct-a');
  let err = null;
  try { at.openAtRest(sealed, 'acct-b'); } catch (e) { err = e; }
  assert(err, 'acct-b opened acct-a\'s book');
  assert(err.code === 'AT_REST_WRONG_KEY', `code ${err.code}`);
});

await check('a changed byte is refused rather than returned as rubbish', async () => {
  const sealed = at.sealAtRest(Buffer.from('the book'), 'acct-a');
  sealed[sealed.length - 1] ^= 0xff;
  let err = null;
  try { at.openAtRest(sealed, 'acct-a'); } catch (e) { err = e; }
  assert(err && err.code === 'AT_REST_WRONG_KEY', `code ${err && err.code}`);
});

await check('a row written before this existed still opens', async () => {
  const old = gzipSync(Buffer.from('a snapshot from before'));
  assert(at.openAtRest(old, 'acct-a').equals(old), 'an old row was not passed through');
  assert(gunzipSync(at.openAtRest(old, 'acct-a')).toString() === 'a snapshot from before', 'an old row did not gunzip');
});

await check('the same book seals differently every time', async () => {
  const a = at.sealAtRest(Buffer.from('same words'), 'acct-a');
  const b = at.sealAtRest(Buffer.from('same words'), 'acct-a');
  assert(!a.equals(b), 'two seals of the same book are identical, so the iv is reused');
});

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
