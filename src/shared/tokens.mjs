// Tokens for clients that reach the tree over HTTP.
//
// A token is a real credential: it is generated here, shown to the person who
// asked for it once, and stored only as a SHA-256 hash with the scope set it
// carries and an expiry. Resolving a token is the only way an HTTP request gets
// a grant list, so a client that was never issued a token cannot reach a tool.
//
// gate:owner is never issuable. The owner approves through the gate itself (the
// CLI or the billing tool), so an agent's token can never approve its own ask.

import { createHash, randomBytes } from 'node:crypto';
import { all, get, newId, run } from './db.mjs';
import { nowIso, plusMinutes } from './time.mjs';
import { VERTICALS } from './verticals.mjs';

export const DEFAULT_TTL_DAYS = 30;

// Everything a token may ever carry. gate:owner is deliberately absent.
export function issuableScopes() {
  const out = [];
  for (const v of VERTICALS) for (const s of ['R', 'D', 'A']) out.push(`${v.id}:${s}`);
  out.push('gate:read');
  return out;
}

export function parseScopeList(raw) {
  if (Array.isArray(raw)) return raw.map((s) => String(s).trim()).filter(Boolean);
  return String(raw || '').split(/[,\s]+/).map((s) => s.trim()).filter(Boolean);
}

// Returns { scopes, rejected } so a caller can say exactly what it refused.
export function validateScopes(raw) {
  const allowed = new Set(issuableScopes());
  const scopes = [];
  const rejected = [];
  for (const s of parseScopeList(raw)) {
    if (allowed.has(s)) { if (!scopes.includes(s)) scopes.push(s); } else rejected.push(s);
  }
  return { scopes, rejected };
}

export function hashToken(raw) {
  return createHash('sha256').update(String(raw)).digest('hex');
}

export function createToken({ userId, label, scopes, ttlDays = DEFAULT_TTL_DAYS }) {
  const { scopes: clean, rejected } = validateScopes(scopes);
  if (rejected.length) {
    return { ok: false, code: 'SCOPE_NOT_ISSUABLE', message: `These scopes cannot be put on a token: ${rejected.join(', ')}. Issuable: ${issuableScopes().join(', ')}.` };
  }
  if (!clean.length) return { ok: false, code: 'NO_SCOPES', message: 'A token needs at least one scope. Nothing was issued.' };
  if (!userId) return { ok: false, code: 'NO_USER', message: 'A token belongs to a person. No owner user exists yet.' };

  const raw = `sg_${randomBytes(24).toString('base64url')}`;
  const id = newId('tok');
  const now = new Date();
  const expiresAt = ttlDays ? nowIso(plusMinutes(ttlDays * 24 * 60, now)) : null;
  run('INSERT INTO api_tokens (id, user_id, label, token_hash, scopes, created_at, expires_at, last_used_at, revoked_at) VALUES (?,?,?,?,?,?,?,NULL,NULL)',
    id, userId, String(label || 'unnamed client'), hashToken(raw), JSON.stringify(clean), nowIso(now), expiresAt);
  return { ok: true, id, token: raw, label: label || 'unnamed client', scopes: clean, created_at: nowIso(now), expires_at: expiresAt };
}

// The one lookup an HTTP request does. Returns null for anything not live.
export function resolveToken(raw) {
  if (!raw) return null;
  const row = get('SELECT * FROM api_tokens WHERE token_hash = ?', hashToken(raw));
  if (!row) return null;
  if (row.revoked_at) return { ok: false, code: 'TOKEN_REVOKED', message: `This token was revoked at ${row.revoked_at}. Nothing ran.` };
  if (row.expires_at && Date.parse(row.expires_at) <= Date.now()) {
    return { ok: false, code: 'TOKEN_EXPIRED', message: `This token expired at ${row.expires_at}. Nothing ran.` };
  }
  run('UPDATE api_tokens SET last_used_at = ? WHERE id = ?', nowIso(), row.id);
  let scopes = [];
  try { scopes = JSON.parse(row.scopes); } catch { scopes = []; }
  return { ok: true, id: row.id, user_id: row.user_id, label: row.label, scopes, expires_at: row.expires_at };
}

export function listTokens() {
  return all('SELECT id, label, scopes, created_at, expires_at, last_used_at, revoked_at FROM api_tokens ORDER BY created_at DESC')
    .map((r) => ({ ...r, scopes: JSON.parse(r.scopes || '[]') }));
}

export function revokeToken(id) {
  const row = get('SELECT * FROM api_tokens WHERE id = ?', id);
  if (!row) return { ok: false, code: 'NOT_FOUND', message: `No token ${id}.` };
  if (row.revoked_at) return { ok: true, id, revoked_at: row.revoked_at, already: true };
  run('UPDATE api_tokens SET revoked_at = ? WHERE id = ?', nowIso(), id);
  return { ok: true, id, revoked_at: get('SELECT revoked_at FROM api_tokens WHERE id = ?', id).revoked_at };
}
