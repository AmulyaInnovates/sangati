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

const JWKS_URL = process.env.CLERK_JWKS_URL
  || 'https://amusing-wasp-2948.clerk.accounts.dev/.well-known/jwks.json';
const ISSUER = process.env.CLERK_ISSUER
  || 'https://amusing-wasp-2948.clerk.accounts.dev';

let cache = { at: 0, keys: [] };

async function jwks(force) {
  if (!force && cache.keys.length && Date.now() - cache.at < 3_600_000) return cache.keys;
  const res = await fetch(JWKS_URL, { headers: { accept: 'application/json' } });
  if (!res.ok) throw new Error(`jwks ${res.status}`);
  const body = await res.json();
  cache = { at: Date.now(), keys: Array.isArray(body.keys) ? body.keys : [] };
  return cache.keys;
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

  let keys = [];
  try {
    keys = await jwks(false);
  } catch {
    try { keys = await jwks(true); } catch { return { ok: false, reason: 'clerk keys unavailable' }; }
  }
  let jwk = keys.find((k) => k.kid === header.kid);
  if (!jwk) {
    try { jwk = (await jwks(true)).find((k) => k.kid === header.kid); } catch { jwk = null; }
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
  if (iss !== ISSUER.replace(/\/$/, '')) return { ok: false, reason: 'wrong issuer' };
  const exp = Number(claims.exp);
  if (!Number.isFinite(exp) || exp * 1000 <= now) return { ok: false, reason: 'the session expired' };
  if (claims.nbf && Number(claims.nbf) * 1000 > now + 60_000) return { ok: false, reason: 'the session is not valid yet' };
  if (!claims.sub) return { ok: false, reason: 'the session names no user' };

  return { ok: true, reason: null, sub: String(claims.sub), claims };
}
