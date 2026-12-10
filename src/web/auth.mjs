// Local login for the billing tool.
//
// One person uses this shop's book, so this is a single-user login, not an
// identity system: a username, a password stored as a scrypt hash, a session
// cookie signed with a secret kept in the store, and a short-lived signed link
// so the owner can get in on the machine without typing a password every time.
//
// Nothing here is an external identity provider, and it says so in docs/status.md.

import { createHmac, randomBytes, scryptSync, timingSafeEqual } from 'node:crypto';
import { all, get, newId, run, setting, setSetting } from '../shared/db.mjs';
import { nowIso, plusMinutes } from '../shared/time.mjs';

export const SESSION_TTL_MIN = Number(process.env.SANGATI_SESSION_TTL_MIN || 12 * 60);
export const COOKIE = 'sangati_sid';

function secret() {
  let s = setting('web_secret');
  if (!s) { s = randomBytes(32).toString('hex'); setSetting('web_secret', s); }
  return s;
}

export function hashPassword(password, salt = randomBytes(16).toString('hex')) {
  return { salt, hash: scryptSync(String(password), salt, 64).toString('hex') };
}

function same(a, b) {
  const A = Buffer.from(String(a), 'hex');
  const B = Buffer.from(String(b), 'hex');
  return A.length === B.length && timingSafeEqual(A, B);
}

// Created once. The password comes from SANGATI_WEB_PASSWORD when set; otherwise
// one is generated and returned once, so the CLI can print it and never store it.
export function ensureOwnerUser({ password = null } = {}) {
  const existing = all('SELECT * FROM auth_users ORDER BY created_at LIMIT 1');
  if (existing.length) return { created: false, username: existing[0].username };
  const owner = setting('owner_name') || 'Owner';
  const username = String(owner).toLowerCase().split(/\s+/)[0] || 'owner';
  const pw = password || process.env.SANGATI_WEB_PASSWORD || randomBytes(9).toString('base64url');
  const { salt, hash } = hashPassword(pw);
  run('INSERT INTO auth_users (id, username, password_hash, salt, display_name, created_at) VALUES (?,?,?,?,?,?)',
    newId('u'), username, hash, salt, owner, nowIso());
  return { created: true, username, password: password || process.env.SANGATI_WEB_PASSWORD ? null : pw, generated: !password && !process.env.SANGATI_WEB_PASSWORD };
}

export function verifyLogin(username, password) {
  const row = get('SELECT * FROM auth_users WHERE username = ?', String(username || '').trim().toLowerCase());
  if (!row) return null;
  const { hash } = hashPassword(password, row.salt);
  if (!same(hash, row.password_hash)) return null;
  return row;
}

function sign(id) {
  return createHmac('sha256', secret()).update(id).digest('hex').slice(0, 32);
}

export function createSession(userId) {
  const id = newId('sess');
  const csrf = randomBytes(16).toString('hex');
  const now = new Date();
  run('INSERT INTO web_sessions (id, user_id, created_at, expires_at, csrf, last_seen_at) VALUES (?,?,?,?,?,?)',
    id, userId, nowIso(now), nowIso(plusMinutes(SESSION_TTL_MIN, now)), csrf, nowIso(now));
  return { cookie: `${id}.${sign(id)}`, csrf, id };
}

export function sessionFromCookie(raw) {
  if (!raw || !raw.includes('.')) return null;
  const [id, mac] = raw.split('.');
  if (sign(id) !== mac) return null;
  const row = get('SELECT * FROM web_sessions WHERE id = ?', id);
  if (!row) return null;
  if (Date.parse(row.expires_at) <= Date.now()) return null;
  const user = get('SELECT * FROM auth_users WHERE id = ?', row.user_id);
  if (!user) return null;
  return { session: row, user };
}

export function destroySession(id) {
  run('DELETE FROM web_sessions WHERE id = ?', id);
}

// A short-lived link that logs the owner in: the local equivalent of a magic
// link, signed with the same secret, dead in 10 minutes.
export function loginToken(ttlMin = 10) {
  const expires = Date.now() + ttlMin * 60_000;
  const payload = Buffer.from(JSON.stringify({ exp: expires })).toString('base64url');
  return `${payload}.${createHmac('sha256', secret()).update(payload).digest('base64url')}`;
}

export function checkLoginToken(token) {
  if (!token || !token.includes('.')) return false;
  const [payload, mac] = token.split('.');
  const want = createHmac('sha256', secret()).update(payload).digest('base64url');
  if (mac !== want) return false;
  try {
    const { exp } = JSON.parse(Buffer.from(payload, 'base64url').toString());
    return Number(exp) > Date.now();
  } catch { return false; }
}

export function ownerUser() {
  return all('SELECT * FROM auth_users ORDER BY created_at LIMIT 1')[0] || null;
}
