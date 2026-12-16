// Keys that have been called back.
//
// A licence key carries its own proof and its own expiry, so it cannot be
// cancelled by deleting a row in the buyer's book: the token would still verify.
// This is the list that cancels one, and it is checked inside verifyToken, which
// is the one place every surface passes through: the hosted gate in front of
// /api/v1 and /api/mcp, and the offline CLI.
//
// Each entry names a key and, optionally, when it stops working:
//
//   { kid: 'kid_ab12cd34ef56gh78', not_after: '2027-01-01T00:00:00Z', reason: 'refunded' }
//
//   kid        the key's id, which is a hash of its signed payload. `sangati
//              licence id <key>` prints it, and so does every issue.
//   not_after  when the key stops working. Omit it and the key is dead now. Give
//              it and the key keeps working until then, which is how a refund at
//              the end of a paid period is written down.
//   reason     one line, shown to the caller instead of the generic refusal.
//
import { createHash } from 'node:crypto';
import { all, get, run, withAccount, DEMO_ACCOUNT } from './db.mjs';
import { withBook } from './book-store.mjs';

// The list is a source file on purpose: a revocation is a code change with a
// commit and a deploy behind it, and `git log` is the record of who called back
// which key and when. An empty list is the normal state.

export const REVOKED = [
  // The published test key: signed on 11 Dec 2026 for the account "revoked-demo",
  // then called back before it was ever published, so anyone can prove the list
  // works. The key is in public/revoked-demo-key.json with this id beside it.
  { kid: 'kid_ds7G-xmkzKb8xyaM', not_after: '2026-12-11T00:00:00Z', reason: 'published as a test of the revocation list' },
  // A one-day time key, minted on the night of 15-16 Dec 2026 to prove that the
  // day brief's weather line really fetches a forecast on a licensed book, since
  // the shared preview refuses anything that leaves the book. It was never shown
  // to anyone, and it was called back in the same run rather than left to expire:
  // a credential nobody needs should not exist.
  { kid: 'kid_q64ycG4Bzk3zO9e1', reason: 'a one-day key minted to prove one public fetch, called back in the same run' },
  // The six area keys minted on the same night to prove the public lookups the
  // shared preview refuses. Each was called back in the run that used it.
  { kid: 'kid_3B39pqsiAQDaERfO', reason: 'a one-day business key minted to prove one public lookup on a licensed book, called back in the same run' },
  { kid: 'kid_wRinysX4HiJ4dnb8', reason: 'a one-day finance key minted to prove one public lookup on a licensed book, called back in the same run' },
  { kid: 'kid_2R-WDjgVwbz-SfZR', reason: 'a one-day time key minted to prove one public lookup on a licensed book, called back in the same run' },
  { kid: 'kid_rQpwLWtAawjDSgdy', reason: 'a one-day health key minted to prove one public lookup on a licensed book, called back in the same run' },
  { kid: 'kid_CUnmUaeCxtfsYNOg', reason: 'a one-day people key minted to prove one public lookup on a licensed book, called back in the same run' },
  { kid: 'kid_UC5t21QRTd54HPpH', reason: 'a one-day everyday key minted to prove one public lookup on a licensed book, called back in the same run' },
];

// The key's id: a hash of the exact signed payload, so two keys for the same
// account are two ids, and no part of a key that can be replayed is written down.
export function keyIdOf(payloadB64u) {
  return `kid_${createHash('sha256').update(`sgl1.${payloadB64u}`).digest('base64url').slice(0, 16)}`;
}

// The entry that ends this key, or null. `not_after` is the moment it stops
// working: before it, the key still works; from it on, it does not.
export function revocationFor({ kid, payload = null, now = new Date(), list = REVOKED }) {
  if (!Array.isArray(list) || !list.length) return null;
  const at = now instanceof Date ? now.getTime() : Date.parse(now);
  for (const entry of list) {
    if (!entry || typeof entry !== 'object') continue;
    const byId = entry.kid && entry.kid === kid;
    const byAccount = !entry.kid && entry.account && payload && entry.account === payload.account;
    if (!byId && !byAccount) continue;
    const ends = entry.not_after ? Date.parse(entry.not_after) : null;
    if (ends !== null && Number.isFinite(ends) && at < ends) continue;
    return entry;
  }
  return null;
}

// ---- the owner's own list ---------------------------------------------------
//
// The list above is a source file, so a revocation there is a code change and a
// deploy. That is the right shape for an emergency, and the wrong shape for the
// person who just found their key pasted into a public repo. These two functions
// keep revocations in the account's own book, which is read inside the same
// verification path, so a revoke takes effect on the very next call and needs no
// deploy at all.
//
// Both run inside the book they are given: a revocation recorded for one account
// is written to that account's book and is invisible to every other account.

const CREATE = `CREATE TABLE IF NOT EXISTS key_revocation (
  kid text primary key,
  account text,
  revoked_at text not null,
  reason text
)`;

// The revocation recorded for this key id in the current book, or null. A book
// that has never had one has no table yet, which is not an error: it means
// nothing has been called back.
export function revokedInBook(kid) {
  const id = String(kid || '').trim();
  if (!id) return null;
  try {
    const row = get('SELECT kid, revoked_at, reason FROM key_revocation WHERE kid = ?', id);
    if (!row) return null;
    return { kid: row.kid, not_after: row.revoked_at, reason: row.reason || 'revoked from the dashboard' };
  } catch {
    return null;
  }
}

// Record that this key stops working now. Call it inside withBook(..., {account}).
export function revokeInBook({ kid, account = null, reason = null, now = new Date() }) {
  const id = String(kid || '').trim();
  if (!id) throw new Error('A revocation has to name the key id it ends.');
  const at = now instanceof Date ? now.toISOString() : String(now);
  run(CREATE);
  run('INSERT OR REPLACE INTO key_revocation (kid, account, revoked_at, reason) VALUES (?, ?, ?, ?)', id, account, at, reason);
  return { kid: id, account, revoked_at: at, reason };
}

// A key called back anywhere this deployment can see. Verification runs before
// anyone knows whose book a key belongs to, so it looks in the book it is in and
// then in the deployment's own registry book.
export function revokedAnywhere(kid) {
  const here = revokedInBook(kid);
  if (here) return here;
  try {
    return withAccount(DEMO_ACCOUNT, () => revokedInBook(kid));
  } catch {
    return null;
  }
}

// Every key this book has called back, newest first. The dashboard shows this so
// a person can see what they have already stopped.
export function revocationsInBook() {
  try {
    return get('SELECT 1 AS t FROM sqlite_master WHERE type = ? AND name = ?', 'table', 'key_revocation')
      ? all('SELECT kid, account, revoked_at, reason FROM key_revocation ORDER BY revoked_at DESC')
      : [];
  } catch {
    return [];
  }
}

// Call a key back. Two writes, because they answer two different questions:
// the account's own book keeps the record the owner can read back, and the
// deployment's own book holds the registry that verification consults. The
// second one is what makes the refusal land on the next call, since a key is
// verified before anyone knows whose book it belongs to.
export async function revokeKey({ kid, account = null, reason = null, now = new Date() }) {
  const id = String(kid || '').trim();
  if (!id) throw new Error('A revocation has to name the key id it ends.');
  const at = now instanceof Date ? now.toISOString() : String(now);
  const rec = { kid: id, account, revoked_at: at, reason };
  const write = () => revokeInBook({ kid: id, account, reason, now: at });
  if (account) await withBook(write, { account });
  // The registry is what verification reads, so a failure here is not silent:
  // the account's own record is already written, and the caller is told that the
  // deployment-wide record did not land.
  let registry = 'ok';
  try {
    await withBook(write, {});
  } catch (err) {
    registry = 'failed';
    process.stderr.write(`[sangati-revoke] registry write failed for ${id}: ${(err && err.message) || err}\n`);
  }
  return { ...rec, registry };
}

// ---- the registry, loaded once per request --------------------------------
//
// On a deployment with a durable book the rows live in Postgres and are only
// loaded inside withBook, which is async. Verification is sync and runs before
// anyone knows the account, so the gate refreshes this set first and the sync
// check reads it. A short max age keeps a burst of calls from re-reading it.
let registry = { at: 0, kids: new Set() };

export async function refreshRevocations({ maxAgeMs = 5000 } = {}) {
  if (maxAgeMs && Date.now() - registry.at < maxAgeMs) return registry.kids;
  try {
    const rows = await withBook(() => all('SELECT kid FROM key_revocation'), {});
    registry = { at: Date.now(), kids: new Set(rows.map((r) => r.kid)) };
  } catch {
    // Keep whatever was last read: a book that cannot be reached must not turn
    // a called-back key back on.
  }
  return registry.kids;
}

export function revokedFromRegistry(kid) {
  const id = String(kid || '').trim();
  if (!id || !registry.kids.has(id)) return null;
  return { kid: id, reason: 'revoked from the dashboard' };
}
