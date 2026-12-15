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

console.log('\nthe demo book, and the one binding');

const { keyBookAccount, signedOutBook, DEMO_BOOK_ACCOUNT } = await import('../src/shared/account-payload.mjs');
const { resolvedBook, bindBook, isBoundAccount } = await import('../src/shared/book-binding.mjs');

// A tiny stand-in for the Postgres client, enough to hold the two statements the
// binding makes: one row per subject, and a lookup by book.
function fakeBindings(initial = []) {
  const rows = new Map(initial);
  return {
    rows,
    async query(sql, params = []) {
      if (/CREATE TABLE/i.test(sql)) return { rows: [], rowCount: 0 };
      if (/INSERT INTO book_bindings/i.test(sql)) {
        if (rows.has(params[0])) return { rows: [], rowCount: 0 };
        rows.set(params[0], params[1]);
        return { rows: [], rowCount: 1 };
      }
      if (/SELECT book_account FROM book_bindings WHERE sub/i.test(sql)) {
        const book = rows.get(params[0]);
        return { rows: book ? [{ book_account: book }] : [], rowCount: book ? 1 : 0 };
      }
      if (/SELECT 1 FROM book_bindings WHERE book_account/i.test(sql)) {
        const hit = [...rows.values()].includes(params[0]);
        return { rows: hit ? [{ ok: 1 }] : [], rowCount: hit ? 1 : 0 };
      }
      if (/SELECT sub, book_account, bound_at FROM book_bindings/i.test(sql)) {
        const book = rows.get(params[0]);
        return { rows: book ? [{ sub: params[0], book_account: book, bound_at: 'now' }] : [], rowCount: book ? 1 : 0 };
      }
      throw new Error(`unexpected SQL: ${String(sql).slice(0, 70)}`);
    },
  };
}

await check('a demo key reads the demo book, never the book its payload was signed with', async () => {
  const { readFileSync } = await import('node:fs');
  const file = JSON.parse(readFileSync(new URL('../public/demo-keys.json', import.meta.url), 'utf8'));
  const key = (file.keys && file.keys.business) || null;
  if (!key) { console.log('        (no demo key to try)'); return; }
  const payload = accountPayload(key);
  const { verifyToken } = await import('../src/shared/licence-key.mjs');
  const raw = verifyToken(key).payload;
  assert(payload.demo === true, 'the published key is not marked as a demo key');
  assert(raw.account !== DEMO_BOOK_ACCOUNT,
    'the demo book was baked into the published key, so this test proves nothing');
  assert(payload.account && payload.account.id === DEMO_BOOK_ACCOUNT, 'the payload did not report the demo book');
  assert(keyBookAccount(payload) === DEMO_BOOK_ACCOUNT, `a demo key resolved to ${keyBookAccount(payload)}`);
  assert(storedAccountFor(null, payload) === DEMO_BOOK_ACCOUNT, 'a signed-out demo key read a different book');
  assert(storedAccountFor({ id: B }, payload) === B, 'a signed-in person with a demo key lost their own book');
  const r = await authorise({ headers: { authorization: `Bearer ${key}` } }, 'business');
  assert(r.ok === true, 'the published demo key stopped working');
  assert(r.account === DEMO_BOOK_ACCOUNT, `the MCP path ran the demo key in ${r.account}`);
});

await check('a licence key naming a person\'s book gets nothing', async () => {
  const naming = { demo: false, account: { id: 'preview' } };
  assert(signedOutBook(naming, { bound: false }) === 'preview', 'an unbound book was refused to its own key');
  assert(signedOutBook(naming, { bound: true }) === null, 'a key still read a book bound to a person');
  assert(signedOutBook({ demo: true, account: { id: 'preview' } }, { bound: true }) === DEMO_BOOK_ACCOUNT,
    'a demo key was stopped from reading the demo book');
  assert(signedOutBook({ account: null }) === null, 'a payload with no account produced a book');
});

await check('his subject resolves to the bound book, a second subject to its own', async () => {
  assert(resolvedBook('user_a', { book_account: 'preview' }) === 'preview', 'a bound subject did not resolve to its book');
  assert(resolvedBook('user_b', null) === 'user_b', 'an unbound subject did not resolve to its own book');
  assert(resolvedBook('', { book_account: 'preview' }) === null, 'an empty subject resolved to a book');
  const client = fakeBindings([['user_a', 'preview']]);
  assert((await isBoundAccount('preview', { client })) === true, 'the bound book was not recognised as bound');
  assert((await isBoundAccount('user_b', { client })) === false, 'an unbound book was reported as bound');
});

await check('a binding is written once and never repointed', async () => {
  const client = fakeBindings();
  const first = await bindBook({ sub: 'user_a', bookAccount: 'preview', note: 'migration' }, { client });
  assert(first.ok && first.created === true, 'the first binding was not written');
  const again = await bindBook({ sub: 'user_a', bookAccount: 'preview' }, { client });
  assert(again.ok && again.created === false, 'the second identical binding was reported as new');
  const moved = await bindBook({ sub: 'user_a', bookAccount: 'somebody-else' }, { client });
  assert(moved.ok === false && moved.book_account === 'preview', 'a binding was repointed to another book');
  assert(client.rows.get('user_a') === 'preview', 'the stored binding changed');
  const empty = await bindBook({ sub: '', bookAccount: 'preview' }, { client });
  assert(empty.ok === false, 'a binding with no subject was written');
});

await check('a licence key never looks up a binding', async () => {
  const { readFileSync } = await import('node:fs');
  for (const file of ['../src/shared/account-payload.mjs', '../api/_remote.mjs']) {
    const src = readFileSync(new URL(file, import.meta.url), 'utf8');
    assert(!/book-binding/.test(src), `${file} reaches the binding table from the key path`);
  }
});

await check('the signed-in MCP endpoint resolves the book from the session, through the binding', async () => {
  const { readFileSync } = await import('node:fs');
  const src = readFileSync(new URL('../src/servers/account-endpoint.mjs', import.meta.url), 'utf8');
  assert(/bookAccountFor\(account/.test(src), 'the account MCP endpoint does not resolve a binding');
  assert(/withBook\(async \(\) => \{[\s\S]*?\}, \{ account \}\);/.test(src), 'the account MCP endpoint does not run inside the resolved book');
});

await check('the hosted guard runs a demo key in the demo book, not the book its payload names', async () => {
  const { readFileSync } = await import('node:fs');
  const { bookAccountForKeyCheck } = await import('../src/shared/account-payload.mjs');
  const { verifyToken } = await import('../src/shared/licence-key.mjs');
  const file = JSON.parse(readFileSync(new URL('../public/demo-keys.json', import.meta.url), 'utf8'));
  const key = (file.keys && file.keys.business) || null;
  if (!key) { console.log('        (no demo key to try)'); return; }
  const check = verifyToken(key);
  assert(check.ok, 'the published demo key no longer verifies');
  assert(check.payload.account !== DEMO_BOOK_ACCOUNT, 'the demo book is baked into the key, so this proves nothing');
  assert(bookAccountForKeyCheck(check) === DEMO_BOOK_ACCOUNT, `the guard would run it in ${bookAccountForKeyCheck(check)}`);
  const src = readFileSync(new URL('../api/_remote.mjs', import.meta.url), 'utf8');
  assert(/keyBookAccount\(check\.payload\)/.test(src), 'the guard picks the book from the raw payload again');
  assert(!/check\.payload\.account\s*:\s*null/.test(src), 'the guard still falls back to the payload account');
});

console.log(`\n${pass} passed, ${fail} failed\n`);
process.exit(fail ? 1 : 0);
