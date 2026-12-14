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

import { all, get, run } from './db.mjs';
import { CATALOGUE } from './catalogue.mjs';
import { nowIso } from './time.mjs';

const AREA_IDS = new Set(CATALOGUE.map((a) => a.id));

export function bindKeyAreas({ sub, payload, now = null }) {
  const person = String(sub || '').trim();
  if (!person) return { ok: false, reason: 'no signed-in person', bound: [] };
  const licence = payload && payload.licence;
  if (!payload || !payload.signed_in || !licence || !licence.key) return { ok: false, reason: 'no verified key presented', bound: [] };

  const areas = (payload.areas || []).filter((a) => a && AREA_IDS.has(String(a.id)));
  if (!areas.length) return { ok: false, reason: 'the key names no area this build has', bound: [] };

  const at = now || nowIso();
  const today = String(at).slice(0, 10);
  const bound = [];
  for (const area of areas) {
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
        `key_bound:${person}`, JSON.stringify({ at, areas: bound }));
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
