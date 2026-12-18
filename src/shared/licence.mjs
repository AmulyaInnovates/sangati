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

import { readFileSync } from 'node:fs';
import { createPrivateKey } from 'node:crypto';
import { resolve } from 'node:path';
import { all, dbPath, get, newId, ROOT, run } from './db.mjs';
import { nowIso } from './time.mjs';
import { AsyncLocalStorage } from 'node:async_hooks';
import { areasOf, signPayload, verifyToken } from './licence-key.mjs';

// One connection, one account. When a request arrives on the account-bound
// endpoint the server has already decided which areas that account may use, from
// the account's own rows, and it runs the request inside this context. The check
// below then answers from that list instead of from a key in the request, so a
// signed-in connection needs no licence key at all and every call is still
// checked against the account's entitlements.
const entitledContext = new AsyncLocalStorage();

export function withEntitledAreas(areas, fn) {
  return entitledContext.run(new Set((areas || []).map(String)), fn);
}

export const AREAS = ['business', 'finance', 'time', 'health', 'people', 'everyday', 'education'];

// The price ladder, one list. The page, the account summary and this file read the
// same numbers, and each extra area costs less than the one before it: one area ₹99,
// two ₹189, three ₹269, four ₹349, five ₹419, six ₹489, seven ₹559. Six is exactly
// the ₹489 that was approved for launch, so no rounding moves it.
export const PAISE = [0, 9900, 18900, 26900, 34900, 41900, 48900, 55900];

export const STATUSES = ['active', 'past_due', 'canceled'];

export function priceFor(n) {
  const i = Math.max(0, Math.min(AREAS.length, Number(n) || 0));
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

export function grant({ account, area, pricePaise = null, startedAt = null, renewsAt = null, status = 'active', note = null }) {
  if (!AREAS.includes(area)) throw new Error(`Unknown area "${area}". Try: ${AREAS.join(', ')}.`);
  if (!STATUSES.includes(status)) throw new Error(`Unknown status "${status}". Try: ${STATUSES.join(', ')}.`);
  const existing = rowFor(account, area);
  const price = pricePaise == null ? PAISE[1] : Number(pricePaise);
  if (existing) {
    run('UPDATE licence_rows SET status = ?, price_paise = ?, renews_at = ?, note = COALESCE(?, note) WHERE id = ?',
      status, price, renewsAt, note, existing.id);
    return { ...byId(existing.id), updated: true };
  }
  const id = newId('lic');
  run('INSERT INTO licence_rows (id, account, area, status, price_paise, started_at, renews_at, note) VALUES (?,?,?,?,?,?,?,?)',
    id, account, area, status, price, startedAt || nowIso(), renewsAt, note);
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
  // The key is the signed token, not the row id: the row is the page's state,
  // the token is what the tool trusts.
  if (row && row.token) env.SANGATI_LICENCE = row.token;
  const config = { mcpServers: { [`sangati-${area}`]: { command: 'node', args: [serverPath], env } } };
  return { area, config, text: JSON.stringify(config, null, 2) };
}

// Where the issuer keeps the private key. Outside the repo, never in the package.
export const KEY_PATH = process.env.SANGATI_LICENCE_KEY || '/downloads/sangati-keys/licence-private.pem';

// Signs a key for one area and stores it on the row, so the page can hand it out.
export function issue({ account, area, days = 365, status = 'active', pricePaise = null, keyPath = KEY_PATH }) {
  if (!AREAS.includes(area)) throw new Error(`Unknown area "${area}". Try: ${AREAS.join(', ')}.`);
  // No account, no key. A key that named no account would put its rows in a bucket
  // shared with every other unnamed key, and a shared book is the one failure that
  // cannot be undone after the fact.
  const who = String(account == null ? '' : account).trim();
  if (!who) throw new Error('A licence key has to name the account it belongs to: pass the account id with the key. Nothing was signed, because a key with no account would share one book with every other key that named none.');
  let privateKey;
  try {
    privateKey = createPrivateKey(readFileSync(keyPath));
  } catch (err) {
    throw new Error(`No issuer key at ${keyPath}. Create one with: sangati licence keygen (${err.code || err.message}).`);
  }
  const now = new Date();
  const exp = new Date(now.getTime() + Number(days) * 86_400_000);
  const row = rowFor(account, area);
  const payload = {
    v: 1,
    account: who,
    area,
    status,
    price_paise: pricePaise == null ? (row ? row.price_paise : PAISE[1]) : Number(pricePaise),
    issued_at: now.toISOString(),
    exp: exp.toISOString(),
  };
  const token = signPayload(payload, privateKey);
  const stored = grant({ account: who, area, pricePaise: payload.price_paise, renewsAt: exp.toISOString().slice(0, 10), status });
  run('UPDATE licence_rows SET token = ? WHERE id = ?', token, stored.id);
  return { token, payload, row: byId(stored.id) };
}

// Called from dispatch(). Only a key that verifies grants an area. The row in
// the book is what the page shows; it grants nothing on its own.
//
// A book with no licence rows and no key is the demo and runs open, which is
// what an unconfigured clone should do.
export function checkFor(area) {
  const entitled = entitledContext.getStore();
  if (entitled) {
    if (entitled.has(area)) return { enforced: true, ok: true, row: null, payload: null, message: null, reason: 'account' };
    return {
      enforced: true,
      ok: false,
      row: null,
      reason: 'not on this account',
      message: `${area} is switched off on this account, so nothing ran. It can be switched back on when payments open; every other area on the account keeps working.`,
    };
  }
  const raw = String(process.env.SANGATI_LICENCE || '').trim();
  if (!raw) {
    if (!anyRows()) return { enforced: false, ok: true, row: null, message: null, reason: 'demo' };
    return {
      enforced: true,
      ok: false,
      row: null,
      reason: 'no key',
      message: `${area} needs a licence key on this connection and this one does not carry it. Nothing ran.`,
    };
  }
  const check = verifyToken(raw);
  if (!check.ok) {
    return {
      enforced: true,
      ok: false,
      row: null,
      reason: check.reason,
      message: `${area} is not covered by this key (${check.reason}). Nothing ran.`,
    };
  }
  const licensed = areasOf(check.payload);
  if (!licensed.includes(area)) {
    return {
      enforced: true,
      ok: false,
      row: null,
      reason: 'wrong area',
      message: `This licence key is for ${licensed.join(', ')}, not ${area}. Nothing ran.`,
    };
  }
  return { enforced: true, ok: true, row: null, payload: check.payload, message: null, reason: null };
}
