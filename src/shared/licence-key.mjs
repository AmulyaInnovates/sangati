// A licence key that carries its own proof.
//
// The key is a signed token: a small JSON payload (account, area, status, the
// price paid, when it was issued, when it expires) and an Ed25519 signature over
// it. The install holds only the PUBLIC key, so it can check a key without a
// server and without a monthly bill, and it cannot mint one.
//
// The private key never enters this package. It lives in a file outside the
// published tree (SANGATI_LICENCE_KEY, default /downloads/sangati-keys/licence-private.pem)
// and only `sangati licence issue` reads it.
//
// What this closes: editing licence_rows in the buyer's own book no longer
// grants anything, because dispatch trusts only a token that verifies. What it
// does not close, said plainly: a buyer who deletes every row and presents no
// key at all gets the demo behaviour, exactly as an unconfigured clone does.
// Closing that needs the check to reach a server.

import { createPublicKey, sign as cryptoSign, verify as cryptoVerify } from 'node:crypto';
import { keyIdOf, revocationFor, revokedAnywhere, revokedFromRegistry } from './revocations.mjs';

export const PREFIX = 'sgl1';

// The matching public key. Generated once, on 11 Dec 2026; the private half is
// the file named above and is never printed or shipped.
export const PUBLIC_KEY_B64 = 'MCowBQYDK2VwAyEAijwhZvsYI2EXXcuxxuOBwYbfAvf/qcsQYX/VdP9/RpY=';

export const PUBLIC_KEY = createPublicKey({
  key: Buffer.from(PUBLIC_KEY_B64, 'base64'),
  format: 'der',
  type: 'spki',
});

export const KEY_FIELDS = ['v', 'account', 'status', 'price_paise', 'issued_at', 'exp'];

// A key names its areas one of two ways: `area` for the single-area keys the
// CLI has always issued, or `areas` for a key that covers several at once.
export function areasOf(payload) {
  if (!payload || typeof payload !== 'object') return [];
  if (Array.isArray(payload.areas) && payload.areas.length) return payload.areas.map(String);
  if (payload.area) return [String(payload.area)];
  return [];
}

const b64u = (buf) => Buffer.from(buf).toString('base64url');

export function signingInput(payloadB64u) {
  return Buffer.from(`${PREFIX}.${payloadB64u}`);
}

// Split, check the signature, then read the claims. Anything malformed is a
// refusal with a reason, never a throw.
// A key has to name the account it belongs to. A key with no account would land
// its owner's rows in a bucket shared with every other key that named none, so it
// is refused rather than given a default: the worst case is a key that does not
// work, not two strangers reading each other's book.
export function accountProblem(payload) {
  const a = payload && payload.account;
  if (typeof a !== 'string' || !a.trim()) return 'the key does not name an account';
  return null;
}

export function verifyToken(token, { now = new Date(), revoked = null } = {}) {
  const raw = String(token || '').trim();
  if (!raw) return { ok: false, reason: 'no key' };
  const parts = raw.split('.');
  if (parts.length !== 3 || parts[0] !== PREFIX) return { ok: false, reason: 'not a licence key' };
  const [, payloadB64u, sigB64u] = parts;
  let sig;
  try { sig = Buffer.from(sigB64u, 'base64url'); } catch { return { ok: false, reason: 'not a licence key' }; }
  let good = false;
  try { good = cryptoVerify(null, signingInput(payloadB64u), PUBLIC_KEY, sig); } catch { good = false; }
  if (!good) return { ok: false, reason: 'the key does not verify' };
  let payload;
  try { payload = JSON.parse(Buffer.from(payloadB64u, 'base64url').toString('utf8')); } catch { return { ok: false, reason: 'the key is unreadable' }; }
  if (!payload || typeof payload !== 'object') return { ok: false, reason: 'the key is unreadable' };
  for (const f of KEY_FIELDS) {
    if (!(f in payload)) return { ok: false, reason: `the key is missing ${f}` };
  }
  const noAccount = accountProblem(payload);
  if (noAccount) return { ok: false, reason: noAccount };
  if (!areasOf(payload).length) return { ok: false, reason: 'the key names no area' };
  const exp = Date.parse(payload.exp);
  if (!Number.isFinite(exp)) return { ok: false, reason: 'the key has no usable expiry' };
  if (exp <= now.getTime()) return { ok: false, reason: 'the key expired', payload };
  if (payload.status !== 'active') return { ok: false, reason: `the key is ${payload.status}`, payload };
  // A key that verifies is still not usable once it has been called back. The
  // list is in revocations.mjs; `revoked` lets a test put an entry in front of
  // this check without editing it.
  const kid = keyIdOf(payloadB64u);
  // Two lists, one decision: the file list that ships with the code (an
  // emergency, and it needs a deploy) and the account's own book (what an owner
  // does from the dashboard, and it lands on the next call).
  const called = revocationFor({ kid, payload, now, list: revoked || undefined }) || revokedAnywhere(kid) || revokedFromRegistry(kid);
  if (called) {
    const when = called.not_after ? ` It stopped working at ${called.not_after}.` : '';
    return {
      ok: false, payload, key_id: kid, revoked: true,
      reason: `the key was called back${called.reason ? ` (${called.reason})` : ''}.${when}`,
    };
  }
  return { ok: true, reason: null, payload, key_id: kid };
}

// Used by the issuer, which is the only caller that has the private key.
export function signPayload(payload, privateKey) {
  const payloadB64u = b64u(JSON.stringify(payload));
  const sig = cryptoSign(null, signingInput(payloadB64u), privateKey);
  return `${PREFIX}.${payloadB64u}.${b64u(sig)}`;
}
