// Sangati's own OAuth 2.1 authorization server, in the shape PeakKit proved:
// dynamic client registration, PKCE-only authorization code, and short-lived
// tokens that the MCP endpoint resolves itself.
//
// Why it exists: the MCP endpoint used to point clients at Clerk, and Clerk
// publishes no registration endpoint, so a connector could only work if a person
// typed redirect URLs into a dashboard by hand. A client that registers itself
// needs no dashboard step, and that is the whole difference.
//
// Rules this file holds itself to, because it is auth:
//   PKCE S256 only, never plain, never absent
//   the redirect_uri must be one the client registered, matched exactly, at
//   authorize and again at token
//   a code is single use, five minutes, bound to client, redirect and challenge
//   only hashes of codes and tokens are stored; the token itself is returned once
//   refresh tokens rotate, and replaying a used one revokes its whole family
//   the consent page names the client and the person can refuse

import { createHash, randomBytes, randomUUID } from 'node:crypto';

export const CODE_TTL_MS = 5 * 60 * 1000;
export const ACCESS_TTL_MS = 30 * 24 * 3600 * 1000;
export const REFRESH_TTL_MS = 60 * 24 * 3600 * 1000;
export const MAX_CLIENTS = 500;
export const MAX_REDIRECT_URIS = 5;
export const SCOPE = 'mcp';

export const sha256 = (s) => createHash('sha256').update(String(s)).digest('hex');
export const s256 = (verifier) => createHash('sha256').update(String(verifier)).digest('base64url');
const rand = (prefix) => prefix + randomBytes(32).toString('base64url');

// A redirect URI a browser will actually come back to over TLS. localhost is
// allowed because a desktop client's callback is on the loopback address, and
// that is the only plain-http form accepted.
export function redirectAllowed(uri) {
  let u;
  try { u = new URL(String(uri)); } catch { return false; }
  if (u.protocol === 'https:') return true;
  if (u.protocol === 'http:' && (u.hostname === 'localhost' || u.hostname === '127.0.0.1' || u.hostname === '[::1]')) return true;
  return false;
}

export function validClientMetadata(body) {
  const uris = body && body.redirect_uris;
  if (!Array.isArray(uris) || !uris.length) return { ok: false, reason: 'redirect_uris must be a non-empty array' };
  if (uris.length > MAX_REDIRECT_URIS) return { ok: false, reason: `at most ${MAX_REDIRECT_URIS} redirect_uris` };
  if (!uris.every((u) => typeof u === 'string' && redirectAllowed(u))) {
    return { ok: false, reason: 'every redirect_uri must be https, or http on localhost' };
  }
  const name = String((body && body.client_name) || 'MCP client').slice(0, 120);
  return { ok: true, redirectUris: [...new Set(uris)], clientName: name };
}

export function validAuthorize(q) {
  if (q.response_type !== 'code') return { ok: false, reason: 'response_type must be code' };
  if (q.code_challenge_method !== 'S256') return { ok: false, reason: 'code_challenge_method must be S256' };
  const ch = String(q.code_challenge || '');
  // 43 characters of base64url is the shortest S256 challenge there is; anything
  // shorter is not a hash, it is someone trying to skip the check.
  if (!/^[A-Za-z0-9_-]{43,128}$/.test(ch)) return { ok: false, reason: 'code_challenge is not an S256 challenge' };
  if (!q.client_id || !q.redirect_uri) return { ok: false, reason: 'client_id and redirect_uri are required' };
  return { ok: true, challenge: ch };
}

// The store. One table set, kept in the deployment's own system book so a client
// registration is deployment-wide while a token still names one person.
export function makeStore({ all, get, run, now = () => Date.now() }) {
  const iso = (ms) => new Date(ms).toISOString();

  return {
    countClients() {
      const row = get('SELECT count(*) AS n FROM oauth_clients');
      return Number(row ? row.n : 0);
    },
    addClient({ clientId, clientName, redirectUris }) {
      run('INSERT INTO oauth_clients (client_id, client_name, redirect_uris, created_at) VALUES (?,?,?,?)',
        clientId, clientName, JSON.stringify(redirectUris), iso(now()));
    },
    findClient(clientId) {
      const row = get('SELECT client_id, client_name, redirect_uris FROM oauth_clients WHERE client_id = ?', String(clientId || ''));
      if (!row) return null;
      return { clientId: row.client_id, clientName: row.client_name, redirectUris: JSON.parse(row.redirect_uris) };
    },
    addCode({ code, clientId, userId, redirectUri, challenge }) {
      run('INSERT INTO oauth_codes (code_hash, client_id, user_id, redirect_uri, code_challenge, created_at, expires_at) VALUES (?,?,?,?,?,?,?)',
        sha256(code), clientId, userId, redirectUri, challenge, iso(now()), iso(now() + CODE_TTL_MS));
    },
    // Read a code without spending it, so a mistyped redirect or a wrong verifier
    // is refused without burning a code the person can still use.
    checkCode(code) {
      const row = get('SELECT * FROM oauth_codes WHERE code_hash = ?', sha256(code));
      if (!row) return { ok: false, reason: 'unknown code' };
      if (row.used_at) return { ok: false, reason: 'code already used' };
      if (Date.parse(row.expires_at) <= now()) return { ok: false, reason: 'code expired' };
      return { ok: true, row };
    },
    // Single use, and the spend is the write itself: it only reports true if the
    // row was still unused at the moment it was marked, so two requests racing on
    // one code cannot both come away with a token.
    spendCode(code) {
      const res = run('UPDATE oauth_codes SET used_at = ? WHERE code_hash = ? AND used_at IS NULL', iso(now()), sha256(code));
      return Number(res && res.changes || 0) === 1;
    },
    issue({ userId, clientId, family }) {
      const access = rand('sg_at_');
      const refresh = rand('sg_rt_');
      const fam = family || randomUUID();
      const at = now();
      run(`INSERT INTO oauth_tokens (token_hash, kind, family, client_id, user_id, scope, created_at, expires_at)
           VALUES (?,?,?,?,?,?,?,?)`, sha256(access), 'access', fam, clientId, userId, SCOPE, iso(at), iso(at + ACCESS_TTL_MS));
      run(`INSERT INTO oauth_tokens (token_hash, kind, family, client_id, user_id, scope, created_at, expires_at)
           VALUES (?,?,?,?,?,?,?,?)`, sha256(refresh), 'refresh', fam, clientId, userId, SCOPE, iso(at), iso(at + REFRESH_TTL_MS));
      return { access, refresh, family: fam, expiresIn: Math.floor(ACCESS_TTL_MS / 1000) };
    },
    resolveAccess(token) {
      const row = get('SELECT user_id, expires_at, revoked_at FROM oauth_tokens WHERE token_hash = ? AND kind = ?', sha256(token), 'access');
      if (!row || row.revoked_at) return null;
      if (Date.parse(row.expires_at) <= now()) return null;
      return { userId: row.user_id };
    },
    // Rotation with replay detection: the presented refresh is marked used; if it
    // was already used, every token in its family is revoked, because a refresh
    // that appears twice means someone has a copy.
    rotateRefresh(token, clientId) {
      const row = get('SELECT * FROM oauth_tokens WHERE token_hash = ? AND kind = ?', sha256(token), 'refresh');
      if (!row) return { ok: false, reason: 'unknown refresh token' };
      if (row.client_id !== clientId) return { ok: false, reason: 'refresh token belongs to another client' };
      if (row.used_at) {
        run('UPDATE oauth_tokens SET revoked_at = ? WHERE family = ? AND revoked_at IS NULL', iso(now()), row.family);
        return { ok: false, reason: 'refresh token replayed; the family is revoked' };
      }
      if (row.revoked_at) return { ok: false, reason: 'refresh token revoked' };
      if (Date.parse(row.expires_at) <= now()) return { ok: false, reason: 'refresh token expired' };
      run('UPDATE oauth_tokens SET used_at = ? WHERE token_hash = ?', iso(now()), row.token_hash);
      const issued = this.issue({ userId: row.user_id, clientId, family: row.family });
      return { ok: true, ...issued };
    },
    revokeFamily(family) {
      run('UPDATE oauth_tokens SET revoked_at = ? WHERE family = ? AND revoked_at IS NULL', iso(now()), family);
    },
  };
}
