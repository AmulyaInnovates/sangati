// A credential the owner can make, use and call back from the dashboard.
//
// It is not a licence key and it cannot become one. A licence key is a signed
// token that names the areas a person bought; minting one needs the issuer key,
// which lives outside every deployment. This is the other thing: a random
// string, stored only as a hash in the account's own book, which authenticates
// that account and carries whatever areas its rows already say it has.
//
// So it can never widen what an account may do. If the rows say business, the
// credential says business, and when a row lapses the credential lapses with it
// on the next call. What it can do is be revoked the moment it leaks, which is
// the thing a signed licence key cannot do on its own.
//
// Tokens are shown once, at issue, and never stored or logged in the clear.

import { createHash, randomBytes } from 'node:crypto';
import { all, get, run, withAccount, DEMO_ACCOUNT } from './db.mjs';
import { withBook } from './book-store.mjs';
import { nowIso } from './time.mjs';

export const CREDENTIAL_PREFIX = 'sang_cred_';

const CREATE = `CREATE TABLE IF NOT EXISTS api_credential (
  id text primary key,
  account text,
  hash text not null,
  label text,
  prefix text,
  created_at text not null,
  revoked_at text,
  last_used_at text
)`;

const hashOf = (token) => createHash('sha256').update(String(token)).digest('base64url');

// Issue one. Returns the token once; only its hash is written down.
export function issueCredential({ account, label = null, now = null }) {
  const who = String(account || '').trim();
  if (!who) throw new Error('A credential has to name the account it belongs to.');
  const token = CREDENTIAL_PREFIX + randomBytes(24).toString('base64url');
  const id = 'cred_' + randomBytes(6).toString('hex');
  const at = now || nowIso();
  run(CREATE);
  // The first characters are kept so the dashboard can show a key it can no
  // longer print: eight characters of a 192-bit random token identify the row to
  // a person without making it guessable. The rest is never stored.
  // Only the eight random characters after the fixed prefix are kept: the fixed
  // part is the same for every key, and the rest of the token is never stored.
  const prefix = token.slice(CREDENTIAL_PREFIX.length, CREDENTIAL_PREFIX.length + 8);
  try { run('ALTER TABLE api_credential ADD COLUMN prefix text'); } catch { /* already there */ }
  run('INSERT INTO api_credential (id, account, hash, label, prefix, created_at, revoked_at, last_used_at) VALUES (?, ?, ?, ?, ?, ?, NULL, NULL)',
    id, who, hashOf(token), label, prefix, at);
  return { id, token, prefix, account: who, label, created_at: at };
}

// Where the row lives: the account's own book for the owner's list, and the
// deployment's own book as the registry, because a credential is presented
// before anyone knows whose book it belongs to.
function rowFor(token) {
  const hash = hashOf(token);
  const look = () => get('SELECT id, account, label, created_at, revoked_at FROM api_credential WHERE hash = ?', hash);
  let row = null;
  try { row = look(); } catch { row = null; }
  if (row) return row;
  try { return withAccount(DEMO_ACCOUNT, look) || null; } catch { return null; }
}

// Check one. The areas come from that account's licence rows, read in that
// account's own book, never from the credential itself: it cannot carry more
// than the account already has, and it lapses when the rows do.
export function verifyCredential(token, { now = null } = {}) {
  const raw = String(token || '').trim();
  if (!raw.startsWith(CREDENTIAL_PREFIX)) return { ok: false, reason: 'not an API credential' };
  const row = rowFor(raw);
  if (!row) return { ok: false, reason: 'no such credential' };
  if (row.revoked_at) return { ok: false, reason: `the credential was revoked at ${row.revoked_at}`, revoked: true };
  let rows = [];
  try {
    rows = withAccount(row.account, () => all("SELECT area, status FROM licence_rows WHERE account = ? AND status = 'active'", row.account));
  } catch { rows = []; }
  const areas = [...new Set(rows.map((r) => r.area))];
  if (!areas.length) return { ok: false, reason: 'this account has no area in force' };
  const stamp = () => run('UPDATE api_credential SET last_used_at = ? WHERE id = ?', now || nowIso(), row.id);
  try { withAccount(row.account, stamp); } catch { /* a read that cannot stamp itself still answers */ }
  return { ok: true, account: row.account, areas, id: row.id, label: row.label, created_at: row.created_at };
}

// Issue one for an account, and put the same row in the registry so the gate can
// find it before it knows the account. The token is returned once, to the caller
// that made it, and is never written down or logged.
export async function issueCredentialFor({ account, label = null, now = null }) {
  const made = await withBook(() => issueCredential({ account, label, now }), { account });
  await withBook(() => {
    run(CREATE);
    try { run('ALTER TABLE api_credential ADD COLUMN prefix text'); } catch { /* already there */ }
    run('INSERT OR REPLACE INTO api_credential (id, account, hash, label, prefix, created_at, revoked_at, last_used_at) VALUES (?, ?, ?, ?, ?, ?, NULL, NULL)',
      made.id, made.account, hashOf(made.token), label, made.prefix, made.created_at);
  }, {});
  return made;
}

// Revoke one, in the account's book and in the registry, so the very next call
// with that credential is refused.
export async function revokeCredentialEverywhere({ id, account = null, now = null }) {
  const out = await withBook(() => revokeCredential({ id, account, now }), { account });
  await withBook(() => {
    try { run('UPDATE api_credential SET revoked_at = ? WHERE id = ?', out.revoked_at || nowIso(), id); } catch { /* no registry yet */ }
  }, {});
  return out;
}

export function revokeCredential({ id, account = null, now = null }) {
  const key = String(id || '').trim();
  if (!key) throw new Error('A revocation has to name the credential it ends.');
  let row = null;
  try { row = get('SELECT id, account FROM api_credential WHERE id = ?', key); } catch { row = null; }
  if (!row) return { ok: false, reason: 'no such credential in this book' };
  if (account && row.account !== account) return { ok: false, reason: 'that credential belongs to another account' };
  const at = now || nowIso();
  run('UPDATE api_credential SET revoked_at = ? WHERE id = ?', at, key);
  return { ok: true, id: key, revoked_at: at };
}

export function listCredentials({ account = null } = {}) {
  try {
    const rows = account
      ? all('SELECT id, account, label, prefix, created_at, revoked_at, last_used_at FROM api_credential WHERE account = ? ORDER BY created_at DESC', account)
      : all('SELECT id, account, label, prefix, created_at, revoked_at, last_used_at FROM api_credential ORDER BY created_at DESC');
    return rows;
  } catch {
    return [];
  }
}
