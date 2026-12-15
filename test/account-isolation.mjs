#!/usr/bin/env node
// One account's book is not another account's book.
//
// A dashboard signed in as B, in a browser that still held A's licence key, read
// A's records and files: the stored section was scoped by the key instead of by
// the verified session. This holds that shut from both ends. The rule that picks
// the book is tested directly, and the books themselves are tested with two
// accounts holding distinct rows and distinct files.
//
//   node test/account-isolation.mjs

import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const dir = mkdtempSync(join(tmpdir(), 'sangati-isolation-'));
process.env.SANGATI_DB = join(dir, 'test.db');
process.env.SANGATI_OUTBOX = join(dir, 'outbox');
process.env.SANGATI_LOG_DIR = join(dir, 'logs');
process.env.SANGATI_DOC_DIR = join(dir, 'documents');
delete process.env.SANGATI_DB_URL;
delete process.env.DATABASE_URL;
delete process.env.POSTGRES_URL;

const { ensureSeeded, run, all } = await import('../src/shared/db.mjs');
const { withBook } = await import('../src/shared/book-store.mjs');
const { storedFor } = await import('../src/shared/stored.mjs');
const { accountPayload, storedAccountFor } = await import('../src/shared/account-payload.mjs');

await ensureSeeded();

let pass = 0;
let fail = 0;
async function check(name, fn) {
  try { await fn(); pass += 1; console.log(`  ok    ${name}`); }
  catch (err) { fail += 1; console.log(`  FAIL  ${name} -> ${err.message}`); }
}
function assert(cond, msg) { if (!cond) throw new Error(msg); }

const A = 'user-account-a';
const B = 'user-account-b';

// Two accounts, each with something only it could have.
await withBook(() => {
  run("INSERT INTO evd_renewals (id, what, due_on, amount_paise, notes, created_at) VALUES ('a-renewal', 'A only: water filter', '2027-01-09', 249900, 'A only', '2026-12-15')");
}, { account: A });
await withBook(() => {
  run("INSERT INTO evd_renewals (id, what, due_on, amount_paise, notes, created_at) VALUES ('b-renewal', 'B only: bike service', '2027-02-11', 89900, 'B only', '2026-12-15')");
}, { account: B });

console.log('which book the dashboard reads');

await check('a signed-in person reads their own book, whatever key the browser still holds', () => {
  const payload = { account: { id: A } };
  assert(storedAccountFor({ id: B }, payload) === B, 'a session did not win over the key');
  assert(storedAccountFor({ id: A }, payload) === A, 'a session was ignored for its own key');
});

await check('a visitor with no session reads the key\'s own book', () => {
  assert(storedAccountFor(null, { account: { id: A } }) === A, 'a key alone did not name its own book');
});

await check('no session and no key reads no book at all, rather than a shared default', () => {
  assert(storedAccountFor(null, { account: null }) === null, 'a missing account fell back to a book');
  assert(storedAccountFor(null, {}) === null, 'a missing payload fell back to a book');
  assert(storedAccountFor(undefined, null) === null, 'nothing at all fell back to a book');
});

console.log('\nthe books themselves');

await check('account A\'s stored rows are A\'s, and B\'s are B\'s', async () => {
  const forA = await withBook(() => storedFor(A), { account: A });
  const forB = await withBook(() => storedFor(B), { account: B });
  const names = (counts) => counts.map((c) => c.key).join(',');
  assert(!names(forA.counts).includes('nothing'), 'no counts read at all');
  assert(forA.counts.length > 0 || forA.files.length > 0, 'A read nothing');
  assert(forB.counts.length > 0 || forB.files.length > 0, 'B read nothing');
  // The counts are numbers, so the discriminating assertion is on the rows.
  const rowsA = await withBook(() => all('SELECT what FROM evd_renewals'), { account: A });
  const rowsB = await withBook(() => all('SELECT what FROM evd_renewals'), { account: B });
  const aNames = rowsA.map((r) => r.what);
  const bNames = rowsB.map((r) => r.what);
  assert(aNames.some((n) => n.includes('A only')), `A's own row is missing: ${aNames.join('|')}`);
  assert(!aNames.some((n) => n.includes('B only')), `A saw B's row: ${aNames.join('|')}`);
  assert(bNames.some((n) => n.includes('B only')), `B's own row is missing: ${bNames.join('|')}`);
  assert(!bNames.some((n) => n.includes('A only')), `B saw A's row: ${bNames.join('|')}`);
});

await check('the payload\'s stored section follows the rule, not the key', async () => {
  const payloadA = accountPayload('', { user: { id: A } });
  assert(payloadA.account === null, 'an empty key produced an account');
  const chosen = storedAccountFor({ id: B }, { account: { id: A } });
  assert(chosen === B, 'the endpoint would still have read the key\'s book');
  const stored = await withBook(() => storedFor(chosen), { account: chosen });
  const rows = await withBook(() => all('SELECT what FROM evd_renewals'), { account: chosen });
  assert(!rows.map((r) => r.what).some((n) => n.includes('A only')), 'B\'s dashboard still shows A\'s rows');
  assert(Array.isArray(stored.files), 'the stored section is not the shape the page reads');
});

console.log('\nthe MCP layer');

const { authorise } = await import('../api/_remote.mjs');

await check('a call with no key is refused, not given a book', async () => {
  const r = await authorise({ headers: {} }, 'business');
  assert(!r.account, 'a request with no key was given an account');
  assert(r.status === 401, `expected 401, got ${r.status}`);
});

await check('a blank key is refused', async () => {
  const r = await authorise({ headers: { authorization: 'Bearer ' } }, 'business');
  assert(!r.account && r.status === 401, `expected a 401, got ${JSON.stringify(r).slice(0, 120)}`);
});

await check('a made-up key is refused', async () => {
  const r = await authorise({ headers: { authorization: 'Bearer not-a-real-key' } }, 'business');
  assert(!r.account && r.status === 403, `expected a 403, got ${JSON.stringify(r).slice(0, 120)}`);
});

await check('a key cannot open an area it does not name', async () => {
  const { readFileSync } = await import('node:fs');
  const file = JSON.parse(readFileSync(new URL('../public/demo-keys.json', import.meta.url), 'utf8'));
  const key = (file.keys && file.keys.business) || null;
  if (!key) { console.log('        (no demo key to try)'); return; }
  const ok = await authorise({ headers: { authorization: `Bearer ${key}` } }, 'business');
  assert(ok.ok === true, `a valid key for business was refused: ${JSON.stringify(ok).slice(0, 160)}`);
  const wrong = await authorise({ headers: { authorization: `Bearer ${key}` } }, 'finance');
  assert(!wrong.account && wrong.status === 403, 'a business key opened finance');
  const rows = await withBook(() => all('SELECT what FROM evd_renewals'), { account: ok.account });
  assert(!rows.some((r) => String(r.what).includes('A only')) || ok.account === A, 'the authorised account read another account\'s rows');
});

await check('the MCP handler runs inside the authorised account\'s book', async () => {
  const { readFileSync } = await import('node:fs');
  const src = readFileSync(new URL('../api/_remote.mjs', import.meta.url), 'utf8');
  assert(/withBook\(\s*\(\)\s*=>\s*handler\(req, shim\),\s*\{\s*account\s*\}\s*\)/.test(src), 'the MCP handler is not wrapped in withBook with the authorised account');
});

console.log(`\n${pass} passed, ${fail} failed\n`);
process.exit(fail ? 1 : 0);
