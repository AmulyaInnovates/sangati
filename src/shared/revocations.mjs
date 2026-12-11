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

// The list is a source file on purpose: a revocation is a code change with a
// commit and a deploy behind it, and `git log` is the record of who called back
// which key and when. An empty list is the normal state.

export const REVOKED = [
  // The published test key: signed on 11 Dec 2026 for the account "revoked-demo",
  // then called back before it was ever published, so anyone can prove the list
  // works. The key is in public/revoked-demo-key.json with this id beside it.
  { kid: 'kid_ds7G-xmkzKb8xyaM', not_after: '2026-12-11T00:00:00Z', reason: 'published as a test of the revocation list' },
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
