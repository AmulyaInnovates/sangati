// Checking a Clerk session token, server side, with nothing secret in it.
//
// A Clerk session token is an RS256 JWT signed with the instance's private key.
// The matching public keys are published at the instance's JWKS endpoint, so a
// server can check the signature without holding the secret key at all. That is
// what happens here: no secret key is stored in this deployment, and nothing in
// this file can mint a session.
//
// What this proves: the token was signed by this Clerk instance, has not
// expired, was issued by that instance, and names a subject. What it does not
// do: look the user up in Clerk's backend API. Nothing on this site needs that,
// so no secret key is kept around to be leaked.

import { createPublicKey, createVerify } from 'node:crypto';

// The production instance is the one the site signs people in with now. The
// development instance is still accepted for a session that was issued before the
// switch, so nobody who was already signed in is thrown out by it. Both are public
// keys only; neither entry can mint a session.
const PROD_ISSUER = process.env.CLERK_ISSUER || 'https://clerk.alpha-forge.dev';
const PROD_JWKS = process.env.CLERK_JWKS_URL || `${PROD_ISSUER}/.well-known/jwks.json`;
const DEV_ISSUER = process.env.CLERK_DEV_ISSUER || 'https://amusing-wasp-2948.clerk.accounts.dev';
const DEV_JWKS = process.env.CLERK_DEV_JWKS_URL || `${DEV_ISSUER}/.well-known/jwks.json`;

const SOURCES = [
  { issuer: PROD_ISSUER.replace(/\/$/, ''), jwksUrl: PROD_JWKS },
  { issuer: DEV_ISSUER.replace(/\/$/, ''), jwksUrl: DEV_JWKS },
];

const cache = new Map();

async function jwks(source, force) {
  const hit = cache.get(source.jwksUrl);
  if (!force && hit && hit.keys.length && Date.now() - hit.at < 3_600_000) return hit.keys;
  const res = await fetch(source.jwksUrl, { headers: { accept: 'application/json' } });
  if (!res.ok) throw new Error(`jwks ${res.status}`);
  const body = await res.json();
  const keys = Array.isArray(body.keys) ? body.keys : [];
  cache.set(source.jwksUrl, { at: Date.now(), keys });
  return keys;
}

const readPart = (s) => JSON.parse(Buffer.from(s, 'base64url').toString('utf8'));

export async function verifySession(token, { now = Date.now() } = {}) {
  const parts = String(token || '').trim().split('.');
  if (parts.length !== 3) return { ok: false, reason: 'not a session token' };
  let header;
  let claims;
  try {
    header = readPart(parts[0]);
    claims = readPart(parts[1]);
  } catch {
    return { ok: false, reason: 'unreadable session token' };
  }
  if (header.alg !== 'RS256') return { ok: false, reason: 'unexpected signing algorithm' };

  // The key is looked for in each instance in turn; the one that signs it names
  // which instance issued the session, and the issuer is checked against that one.
  let jwk = null;
  let from = null;
  for (const source of SOURCES) {
    let keys = [];
    try { keys = await jwks(source, false); } catch { try { keys = await jwks(source, true); } catch { keys = []; } }
    let found = keys.find((k) => k.kid === header.kid);
    if (!found) {
      try { found = (await jwks(source, true)).find((k) => k.kid === header.kid); } catch { found = null; }
    }
    if (found) { jwk = found; from = source; break; }
  }
  if (!jwk) return { ok: false, reason: 'no matching clerk key' };

  let good = false;
  try {
    const pub = createPublicKey({ key: jwk, format: 'jwk' });
    good = createVerify('RSA-SHA256')
      .update(`${parts[0]}.${parts[1]}`)
      .verify(pub, Buffer.from(parts[2], 'base64url'));
  } catch {
    good = false;
  }
  if (!good) return { ok: false, reason: 'the session token does not verify' };

  const iss = String(claims.iss || '').replace(/\/$/, '');
  if (iss !== from.issuer) return { ok: false, reason: 'wrong issuer' };
  const exp = Number(claims.exp);
  if (!Number.isFinite(exp) || exp * 1000 <= now) return { ok: false, reason: 'the session expired' };
  if (claims.nbf && Number(claims.nbf) * 1000 > now + 60_000) return { ok: false, reason: 'the session is not valid yet' };
  if (!claims.sub) return { ok: false, reason: 'the session names no user' };

  return { ok: true, reason: null, sub: String(claims.sub), claims };
}
