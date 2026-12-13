// A key an owner calls back stops working on the next call, with no deploy.
//
// The signed licence key carries its own proof, so it cannot be cancelled by
// deleting a row. Two lists cancel one: the file list that ships with the code,
// and the account's own book, which is what this checks. The book list is what
// makes "revoke" a button rather than a release.
//
//   node test/revocation-runtime.mjs
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const dir = mkdtempSync(join(tmpdir(), 'sangati-revoke-'));
process.env.SANGATI_DB = join(dir, 'test.db');
process.env.SANGATI_OUTBOX = join(dir, 'outbox');
process.env.SANGATI_LOG_DIR = join(dir, 'logs');
process.env.SANGATI_ROOT = dir;
delete process.env.DATABASE_URL; delete process.env.POSTGRES_URL; delete process.env.SANGATI_DB_URL;

const db = await import('../src/shared/db.mjs');
await db.ensureSeeded();
const { withBook } = await import('../src/shared/book-store.mjs');
const { issue } = await import('../src/shared/licence.mjs');
const { verifyToken } = await import('../src/shared/licence-key.mjs');
const { revokeKey, revocationsInBook, revokedInBook, refreshRevocations, revokedFromRegistry } = await import('../src/shared/revocations.mjs');

let pass = 0, fail = 0;
const ok = (name, cond, detail = '') => {
  if (cond) { pass += 1; console.log(`  ok    ${name}`); }
  else { fail += 1; console.log(`  FAIL  ${name}${detail ? ` — ${detail}` : ''}`); }
};

const A = 'qa-owner', B = 'qa-stranger';
const a = await withBook(() => issue({ account: A, area: 'business', days: 30 }), { account: A });
const a2 = await withBook(() => issue({ account: A, area: 'everyday', days: 30 }), { account: A });
const b = await withBook(() => issue({ account: B, area: 'business', days: 30 }), { account: B });

const first = verifyToken(a.token);
ok('a fresh key verifies', first.ok === true, JSON.stringify(first.reason));
ok('and carries the key id the revoke will name', /^kid_/.test(first.key_id || ''), first.key_id);

const rec = await revokeKey({ kid: first.key_id, account: A, reason: 'replaced after a leak' });
ok('the owner can record a revocation in their own book', rec.kid === first.key_id && Boolean(rec.revoked_at), JSON.stringify(rec));

const after = verifyToken(a.token);
ok('the same key is refused on the next call, with no deploy', after.ok === false && after.revoked === true, JSON.stringify(after.reason));
ok('and the refusal says why', /called back/.test(String(after.reason)) && /replaced after a leak/.test(String(after.reason)), after.reason);

const other = verifyToken(a2.token);
ok('a second key for the same account keeps working', other.ok === true, JSON.stringify(other.reason));

const stranger = verifyToken(b.token);
ok('another account\'s key is untouched by that revocation', stranger.ok === true, JSON.stringify(stranger.reason));

const inB = await withBook(() => revokedInBook(first.key_id), { account: B });
ok('and the revocation is not visible from another account\'s book', inB === null, JSON.stringify(inB));

const listed = await withBook(() => revocationsInBook(), { account: A });
ok('the dashboard can list what this account has already called back', Array.isArray(listed) && listed.length === 1 && listed[0].kid === first.key_id, JSON.stringify(listed));

ok('revoking twice is recorded once, not an error', Boolean(await revokeKey({ kid: first.key_id, account: A, reason: 'again' })) && (await withBook(() => revocationsInBook(), { account: A })).length === 1);

const empty = await withBook(() => revocationsInBook(), { account: 'qa-never-revoked' });
ok('a book that has called nothing back says so plainly', Array.isArray(empty) && empty.length === 0, JSON.stringify(empty));

// The gate cannot read the registry synchronously, so it loads it first and the
// sync check reads what was loaded. This is the path a durable deployment uses.
const C = 'qa-gate';
const c = await withBook(() => issue({ account: C, area: 'business', days: 30 }), { account: C });
const cKid = verifyToken(c.token).key_id;
await revokeKey({ kid: cKid, account: C, reason: 'gate path' });
await refreshRevocations({ maxAgeMs: 0 });
ok('after a refresh the sync check sees the revocation the gate will apply', Boolean(revokedFromRegistry(cKid)), String(cKid));
ok('and the key itself is refused through that path', verifyToken(c.token).ok === false && verifyToken(c.token).revoked === true);
await refreshRevocations({ maxAgeMs: 0 });
const spared = verifyToken((await withBook(() => issue({ account: C, area: 'everyday', days: 30 }), { account: C })).token);
ok('a key that was never revoked still verifies after the refresh', spared.ok === true, JSON.stringify(spared.reason));

console.log(`  ${pass} passed, ${fail} failed`);
if (fail) process.exit(1);
