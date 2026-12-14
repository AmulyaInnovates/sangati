// The owner's key controls, driven locally with a synthetic session.
//
// What is being checked: a credential made on the dashboard opens the areas the
// account already has and nothing more, it can be called back and is refused on
// the very next call, and the rotate action revokes the old key before it hands
// out a replacement. No Clerk call, no production book, no real account.
//
//   node test/api-credentials.mjs
import { createServer } from 'node:http';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const dir = mkdtempSync(join(tmpdir(), 'sangati-keys-'));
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
const { keyIdOf } = await import('../src/shared/revocations.mjs');
const { issueCredentialFor, verifyCredential, revokeCredentialEverywhere, listCredentials } = await import('../src/shared/api-credentials.mjs');
const { makeKeysHandler } = await import('../api/keys.mjs');

let pass = 0, fail = 0;
const ok = (name, cond, detail = '') => {
  if (cond) { pass += 1; console.log(`  ok    ${name}`); }
  else { fail += 1; console.log(`  FAIL  ${name}${detail ? ` — ${detail}` : ''}`); }
};

const A = 'qa-owner', B = 'qa-other';
const aKey = await withBook(() => issue({ account: A, area: 'business', days: 30 }), { account: A });
await withBook(() => issue({ account: B, area: 'finance', days: 30 }), { account: B });
const kidA = keyIdOf(aKey.token.split('.')[1]);
const aKey2 = await withBook(() => issue({ account: A, area: 'business', days: 30 }), { account: A });
const kidA2 = keyIdOf(aKey2.token.split('.')[1]);

// ---- the credential itself ------------------------------------------------
const made = await issueCredentialFor({ account: A, label: 'laptop' });
ok('a credential is issued once and looks like one', /^sang_cred_/.test(made.token), made.token.slice(0, 12));

const check = verifyCredential(made.token);
ok('it verifies for the account that made it', check.ok === true && check.account === A, JSON.stringify(check));
ok('and carries exactly the areas that account has', JSON.stringify(check.areas) === JSON.stringify(['business']), JSON.stringify(check.areas));

const rowsBefore = await withBook(() => db.all('SELECT area, status, renews_at FROM licence_rows ORDER BY area'), { account: A });
const again = verifyCredential(made.token);
const rowsAfter = await withBook(() => db.all('SELECT area, status, renews_at FROM licence_rows ORDER BY area'), { account: A });
ok('using it changes no entitlement row', JSON.stringify(rowsBefore) === JSON.stringify(rowsAfter) && again.ok === true);
ok('a credential cannot widen the account: there is no mint or grant in the module',
  !('issue' in (await import('../src/shared/api-credentials.mjs'))) && again.areas.length === 1, JSON.stringify(again.areas));

const wrong = verifyCredential('sang_cred_notarealtoken');
ok('a made-up credential is refused', wrong.ok === false, JSON.stringify(wrong.reason));
ok('and a licence key is not mistaken for a credential', verifyCredential(aKey.token).ok === false);

// ---- revoking one ---------------------------------------------------------
const listed = await withBook(() => listCredentials({ account: A }), { account: A });
ok('the owner can list their credentials without seeing the secret', listed.length === 1 && !('token' in listed[0]) && !('hash' in listed[0]), JSON.stringify(listed));

const gone = await revokeCredentialEverywhere({ id: made.id, account: A });
ok('revoking it is recorded', gone.ok === true && Boolean(gone.revoked_at), JSON.stringify(gone));
const afterRevoke = verifyCredential(made.token);
ok('and the very next call is refused', afterRevoke.ok === false && afterRevoke.revoked === true, JSON.stringify(afterRevoke.reason));
ok('another account cannot revoke it by id', (await revokeCredentialEverywhere({ id: made.id, account: B })).ok === false);

// ---- the endpoint the dashboard calls ------------------------------------
const handler = makeKeysHandler({ verify: async (t) => (t === 'session-a' ? { ok: true, sub: A } : t === 'session-b' ? { ok: true, sub: B } : { ok: false }) });
const call = async (session, body) => {
  const app = createServer(async (req, res) => {
    res.status = (c) => { res.statusCode = c; return res; };
    res.json = (b) => { res.setHeader('content-type', 'application/json'); res.end(JSON.stringify(b)); return res; };
    req.body = body;
    await handler(req, res);
  });
  await new Promise((r) => app.listen(0, '127.0.0.1', r));
  const res = await fetch(`http://127.0.0.1:${app.address().port}/api/keys`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', authorization: 'Bearer ' + session },
    body: JSON.stringify(body),
  });
  const out = await res.json();
  app.close();
  return { status: res.status, body: out };
};

ok('no session is refused, and nothing changes', (await call('nope', { action: 'revoke', key: aKey.token })).status === 401);
ok('a session with no key is refused by name', (await call('session-a', { action: 'revoke' })).status === 400);
ok('a key that does not verify is refused', (await call('session-a', { action: 'revoke', key: 'sgl1.not-a-key.sig' })).status === 403);

const status = await call('session-a', { action: 'status' });
ok('the owner sees their own keys and credentials', status.status === 200 && status.body.keys.some((k) => k.kid === kidA2) && Array.isArray(status.body.credentials), JSON.stringify(status.body).slice(0, 200));
ok('the status answer never contains a secret', !/sang_cred_/.test(JSON.stringify(status.body)));

const rotatedOnce = await call('session-a', { action: 'rotate', key: aKey.token });
ok('the signed-in person can rotate the key on their own page', rotatedOnce.status === 200 && rotatedOnce.body.revoked === kidA, JSON.stringify(rotatedOnce.body).slice(0, 160));
const stolen = await call('session-b', { action: 'revoke', key: aKey2.token });
ok('a different signed-in person is refused on a key already bound to someone else', stolen.status === 403 && stolen.body.error === 'OWNER_MISMATCH', JSON.stringify(stolen.body));
ok('and that key still verifies afterwards', verifyToken(aKey2.token).ok === true);

const rotated = await call('session-a', { action: 'rotate', key: aKey2.token });
ok('rotate calls the old key back', rotated.status === 200 && rotated.body.revoked === kidA2, JSON.stringify(rotated.body).slice(0, 160));
ok('the old key is refused on the next call', verifyToken(aKey2.token).ok === false && verifyToken(aKey2.token).revoked === true);
ok('and a replacement is handed back exactly once', /^sang_cred_/.test(rotated.body.credential.token || ''), JSON.stringify(rotated.body.credential).slice(0, 80));

const replacement = verifyCredential(rotated.body.credential.token);
ok('the replacement opens the same areas the old key did', replacement.ok === true && JSON.stringify(replacement.areas) === JSON.stringify(['business']), JSON.stringify(replacement));

const rev2 = await call('session-a', { action: 'revoke-credential', id: rotated.body.credential.id });
ok('the owner can revoke a credential too', rev2.status === 200 && verifyCredential(rotated.body.credential.token).ok === false, JSON.stringify(rev2.body));

const other = await call('session-b', { action: 'revoke-credential', id: rotated.body.credential.id });
ok('another account cannot revoke it', other.status === 403, JSON.stringify(other.body));

console.log(`  ${pass} passed, ${fail} failed`);
if (fail) process.exit(1);
