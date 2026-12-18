// Turning a key a person already holds into areas on their own account.
//
// Why this exists: a licence key names the account it was issued for, and that
// name is not a Clerk user id. The MCP endpoint answers for the signed-in person,
// reading the licence rows filed under their own subject. Without this step a
// person could paste a perfectly good key, see its areas on the page, and still
// connect to a connector that offers them nothing, because the key's areas were
// filed under the key's name and never under theirs.
//
// What it does, and nothing more: when a signed-in person presents a key that
// verifies, that is active and unexpired, and that names areas this build has,
// one licence row per area is written under the person's own account. Rows are
// never overwritten, so a longer or newer row already there wins; running it
// twice writes nothing the second time. An expired or lapsed key binds nothing.

import { createHash } from 'node:crypto';
import { all, get, run } from './db.mjs';
import { CATALOGUE } from './catalogue.mjs';
import { paymentsOpen } from './entitlements.mjs';
import { nowIso } from './time.mjs';

const AREA_IDS = new Set(CATALOGUE.map((a) => a.id));

// A person can take an area off their own account. That has to survive the next
// page load, which presents the same key again, so a removal is written down and
// the binder honours it. A different key clears the record: a new purchase is a
// new decision.
export function removedAreas(sub) {
  try {
    const row = get('SELECT value FROM settings WHERE key = ?', `area_removed:${String(sub || '')}`);
    return row ? JSON.parse(row.value) : [];
  } catch (e) {
    return [];
  }
}

export function suppressArea(sub, area) {
  const person = String(sub || '').trim();
  const id = String(area || '').trim();
  if (!person || !AREA_IDS.has(id)) return { ok: false, reason: 'unknown area' };
  const list = [...new Set([...removedAreas(person), id])];
  run('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value',
    `area_removed:${person}`, JSON.stringify(list));
  return { ok: true, removed: list };
}

export function clearSuppressions(sub) {
  run('DELETE FROM settings WHERE key = ?', `area_removed:${String(sub || '')}`);
}

// The key that last bound this person, so the same key presented again on a page
// load does not undo a removal they made.
function lastKeyId(sub) {
  try {
    const row = get('SELECT value FROM settings WHERE key = ?', `key_bound:${String(sub || '')}`);
    return row ? (JSON.parse(row.value).key_id || null) : null;
  } catch (e) {
    return null;
  }
}

export function bindKeyAreas({ sub, payload, now = null, pasted = false }) {
  const person = String(sub || '').trim();
  if (!person) return { ok: false, reason: 'no signed-in person', bound: [] };
  const licence = payload && payload.licence;
  if (!payload || !payload.signed_in || !licence || !licence.key) return { ok: false, reason: 'no verified key presented', bound: [] };

  // A demo key is a key anyone can read off the site: it is served at
  // /demo-keys.json so the preview can walk a purchase. While payments are closed
  // it grants exactly what every early account is already given, so it costs
  // nothing. Once payments open it would hand seven areas for a year to anyone who
  // opens that file, so it stops granting on a person's own account. The keys still
  // work for the demo book, which is what the preview walks.
  if (payload.demo === true && paymentsOpen()) {
    return { ok: false, reason: 'the demo keys stop granting once payments are open', bound: [], alreadyHeld: 0 };
  }

  const areas = (payload.areas || []).filter((a) => a && AREA_IDS.has(String(a.id)));
  if (!areas.length) return { ok: false, reason: 'the key names no area this build has', bound: [] };

  const at = now || nowIso();
  const today = String(at).slice(0, 10);
  // A removal stands until the person pastes a key in themselves. A page load
  // presents the same key again, and that must not quietly undo their choice, so
  // the clearing happens only on an explicit paste.
  const suppressed = new Set(removedAreas(person));
  const keyId = createHash('sha256').update(String((payload.licence && payload.licence.key) || '')).digest('hex').slice(0, 16);
  if (pasted) clearSuppressions(person);
  const sameKey = !pasted;
  const bound = [];
  for (const area of areas) {
    if (sameKey && suppressed.has(area.id)) continue;
    const status = String(area.status || '').toLowerCase();
    const renews = area.renews_at ? String(area.renews_at).slice(0, 10) : null;
    // A key that is not active, or that has already lapsed, unlocks nothing on the
    // connector either. Filing a row for it would be inventing an entitlement.
    if (status && status !== 'active') continue;
    if (renews && renews < today) continue;
    const existing = get('SELECT id, status, renews_at FROM licence_rows WHERE account = ? AND area = ?', person, area.id);
    if (existing) continue;
    const id = `lic_${person.slice(-8)}_${area.id}_${Date.parse(at) || 0}`;
    try {
      run(`INSERT INTO licence_rows (id, account, area, status, price_paise, started_at, renews_at, token)
           VALUES (?,?,?,?,?,?,?,?)`,
      id, person, area.id, 'active', Number(area.price_paise || 0) || 0, at, renews, null);
      bound.push(area.id);
    } catch (e) {
      // A row that already exists under a different id is not a failure: the
      // person holds that area either way.
      if (!/UNIQUE/i.test(String(e && e.message))) throw e;
    }
  }
  if (bound.length) {
    try {
      run('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value',
        `key_bound:${person}`, JSON.stringify({ at, areas: bound, key_id: keyId }));
    } catch (e) { /* the record is a convenience, not the entitlement */ }
  }
  return { ok: true, bound, alreadyHeld: areas.length - bound.length };
}

export function boundFor(sub) {
  try {
    const row = get('SELECT value FROM settings WHERE key = ?', `key_bound:${String(sub || '')}`);
    return row ? JSON.parse(row.value) : null;
  } catch (e) {
    return null;
  }
}

// Take one area off this person's own account. Only their own row: the account is
// the verified subject, never a name from the request.
export function removeArea({ sub, area, now = null }) {
  const person = String(sub || '').trim();
  const id = String(area || '').trim();
  if (!person) return { ok: false, reason: 'no signed-in person', removed: 0 };
  if (!AREA_IDS.has(id)) return { ok: false, reason: 'this build has no such area', removed: 0 };
  const row = get('SELECT id FROM licence_rows WHERE account = ? AND area = ?', person, id);
  if (!row) return { ok: true, removed: 0, reason: 'this account does not hold that area' };
  run('DELETE FROM licence_rows WHERE account = ? AND area = ?', person, id);
  suppressArea(person, id);
  return { ok: true, removed: 1, at: now || nowIso() };
}
