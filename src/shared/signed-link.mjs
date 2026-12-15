// A document link a person can actually tap.
//
// The gated link (/api/v1/files/<id>) needs the licence key, which the agent
// holds and the person in a chat does not: pasted into WhatsApp or ChatGPT it is
// a dead link. So every generated document also gets an open_link: the same file,
// with a short-lived token that names the file, the account and the minute it
// stops working, signed with a secret only this deployment holds.
//
// What the token is not: it is not a licence. It opens one file for fifteen
// minutes and nothing else, and it cannot be widened by editing it, because the
// signature covers the whole payload.

import { createHmac, timingSafeEqual } from 'node:crypto';

export const DEFAULT_TTL_SECONDS = 15 * 60;

function secret() {
  return String(process.env.SANGATI_DOWNLOAD_SECRET || '').trim();
}

// No secret means no open link. The tool then says so rather than handing back a
// URL that cannot work.
export function signedLinksAvailable() {
  return !!secret();
}

export function publicBase() {
  return String(process.env.SANGATI_PUBLIC_URL || 'https://sangati.alpha-forge.dev').trim().replace(/\/+$/, '');
}

function b64url(buf) {
  return Buffer.from(buf).toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function fromB64url(text) {
  return Buffer.from(String(text).replace(/-/g, '+').replace(/_/g, '/'), 'base64');
}

function mac(payloadB64) {
  return b64url(createHmac('sha256', secret()).update(payloadB64).digest());
}

export function signFileToken({ id, account, ttlSeconds = DEFAULT_TTL_SECONDS, now = Date.now() }) {
  if (!secret()) return null;
  const payload = b64url(JSON.stringify({ id, account, exp: Math.floor(now / 1000) + ttlSeconds }));
  return `${payload}.${mac(payload)}`;
}

// One link field, and it is the one that works. A caller that follows `link`
// must land on the file: a signed URL on the product's own host when this
// deployment can sign, and the key-gated path with a sentence saying so when it
// cannot. Two fields where one 404s is how a model ends up handing a person a
// dead link.
export function fileLink({ id, account }) {
  const signed = openLink({ id, account });
  if (signed) {
    return {
      link: signed,
      link_note: 'Follow this link as it is: it carries its own signature, needs no key, and stops working when it expires.',
    };
  }
  return {
    link: `/api/v1/files/${id}`,
    link_note: 'This deployment cannot sign links, so opening this one needs the licence key as a Bearer token.',
  };
}

export function openLink({ id, account, ttlSeconds = DEFAULT_TTL_SECONDS, now = Date.now() }) {
  const token = signFileToken({ id, account, ttlSeconds, now });
  if (!token) return null;
  return `${publicBase()}/api/v1/files/${id}?t=${token}`;
}

// Returns {ok:true, account, exp} or {ok:false, reason}. The caller decides what
// a person reads; this only says whether the token is one we made, for this file,
// and still inside its minutes.
export function verifyFileToken(token, id, now = Date.now()) {
  if (!secret()) return { ok: false, reason: 'NO_SECRET' };
  const parts = String(token || '').split('.');
  if (parts.length !== 2 || !parts[0] || !parts[1]) return { ok: false, reason: 'MALFORMED' };
  const [payloadB64, sig] = parts;
  const expected = mac(payloadB64);
  const got = Buffer.from(sig);
  const want = Buffer.from(expected);
  if (got.length !== want.length || !timingSafeEqual(got, want)) return { ok: false, reason: 'BAD_SIGNATURE' };
  let body = null;
  try { body = JSON.parse(fromB64url(payloadB64).toString('utf8')); } catch { return { ok: false, reason: 'MALFORMED' }; }
  if (!body || String(body.id) !== String(id)) return { ok: false, reason: 'WRONG_FILE' };
  if (typeof body.exp !== 'number') return { ok: false, reason: 'MALFORMED' };
  if (body.exp * 1000 <= now) return { ok: false, reason: 'EXPIRED' };
  return { ok: true, account: body.account, exp: body.exp };
}
