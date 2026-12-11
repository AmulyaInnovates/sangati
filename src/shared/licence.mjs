// Licences.
//
// One row per account per area, exactly the fields docs/licensing.md names:
// id, account, area, status (active | past_due | canceled), price_paise,
// started_at, renews_at.
//
// Where the check runs: src/shared/registry.mjs, inside dispatch(), after the
// scope check and before the stub check. A book with no licence rows at all is
// the demo: it runs open and says so on stderr. A book that holds any licence
// row enforces them, so a buyer's install cannot run an area they did not buy.
//
// The row is the local record. When licensing gets a server, the same row is
// what the server hands back and this file is the cache; nothing else changes.

import { resolve } from 'node:path';
import { all, dbPath, get, newId, ROOT, run } from './db.mjs';
import { nowIso } from './time.mjs';

export const AREAS = ['business', 'finance', 'time', 'health', 'people', 'everyday'];

// The price ladder, one list. The page, the account summary and this file read
// the same numbers: one area ₹99, two ₹198, three ₹297, four ₹396, five ₹495,
// all six ₹499.
export const PAISE = [0, 9900, 19800, 29700, 39600, 49500, 49900];

export const STATUSES = ['active', 'past_due', 'canceled'];

export function priceFor(n) {
  const i = Math.max(0, Math.min(6, Number(n) || 0));
  return PAISE[i];
}

export function listFor(account) {
  return all('SELECT * FROM licence_rows WHERE account = ? ORDER BY started_at, area', account);
}

export function rowFor(account, area) {
  return get('SELECT * FROM licence_rows WHERE account = ? AND area = ?', account, area) || null;
}

export function byId(id) {
  return get('SELECT * FROM licence_rows WHERE id = ?', id) || null;
}

export function anyRows() {
  return (get('SELECT count(*) AS n FROM licence_rows')?.n || 0) > 0;
}

export function grant({ account, area, pricePaise = null, startedAt = null, renewsAt = null, status = 'active' }) {
  if (!AREAS.includes(area)) throw new Error(`Unknown area "${area}". Try: ${AREAS.join(', ')}.`);
  if (!STATUSES.includes(status)) throw new Error(`Unknown status "${status}". Try: ${STATUSES.join(', ')}.`);
  const existing = rowFor(account, area);
  const price = pricePaise == null ? PAISE[1] : Number(pricePaise);
  if (existing) {
    run('UPDATE licence_rows SET status = ?, price_paise = ?, renews_at = ? WHERE id = ?',
      status, price, renewsAt, existing.id);
    return { ...byId(existing.id), updated: true };
  }
  const id = newId('lic');
  run('INSERT INTO licence_rows (id, account, area, status, price_paise, started_at, renews_at) VALUES (?,?,?,?,?,?,?)',
    id, account, area, status, price, startedAt || nowIso(), renewsAt);
  return { ...byId(id), created: true };
}

export function setStatus(account, area, status) {
  if (!STATUSES.includes(status)) throw new Error(`Unknown status "${status}". Try: ${STATUSES.join(', ')}.`);
  const row = rowFor(account, area);
  if (!row) throw new Error(`${area} has no licence on this account.`);
  run('UPDATE licence_rows SET status = ? WHERE id = ?', status, row.id);
  return byId(row.id);
}

export function revoke(account, area) {
  const row = rowFor(account, area);
  if (!row) return { removed: 0 };
  run('DELETE FROM licence_rows WHERE id = ?', row.id);
  return { removed: 1 };
}

// What the account page shows above the area list.
export function summary(rows) {
  const live = rows.filter((r) => r.status !== 'canceled');
  const pastDue = rows.filter((r) => r.status === 'past_due');
  return {
    areas: live.length,
    price_paise: priceFor(live.length),
    renews_at: [...new Set(live.map((r) => r.renews_at).filter(Boolean))],
    past_due: pastDue.length,
    lapsed_areas: pastDue.map((r) => r.area),
  };
}

// The entry a buyer pastes into their MCP client. Built from this install's own
// paths, so it is the real thing on the machine that serves the page.
export function entryFor({ area, row = null }) {
  const serverPath = resolve(ROOT, 'src/servers', `${area}.mjs`);
  const env = {
    SANGATI_SCOPES: `${area}:R,${area}:D,${area}:A`,
    SANGATI_DB: dbPath,
  };
  if (row) env.SANGATI_LICENCE = row.id;
  const config = { mcpServers: { [`sangati-${area}`]: { command: 'node', args: [serverPath], env } } };
  return { area, config, text: JSON.stringify(config, null, 2) };
}

// Called from dispatch(). A book with no licence rows is the demo and runs open.
export function checkFor(area) {
  if (!anyRows()) return { enforced: false, ok: true, row: null, message: null };
  const row = get("SELECT * FROM licence_rows WHERE area = ? AND status = 'active' ORDER BY started_at LIMIT 1", area);
  if (row) return { enforced: true, ok: true, row, message: null };
  const seen = get('SELECT * FROM licence_rows WHERE area = ? ORDER BY started_at LIMIT 1', area);
  const why = seen ? (seen.status === 'past_due' ? 'past due' : 'canceled') : 'not licensed';
  return {
    enforced: true,
    ok: false,
    row: seen || null,
    message: `${area} is not licensed on this account (${why}). Buy the area, then ask again. Nothing ran.`,
  };
}
