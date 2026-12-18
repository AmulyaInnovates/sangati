// What an account has paid for, read on every request.
//
// The licence rows in the account's own book are the record: one row per area,
// with a status and a renewal date. Nothing is cached and nothing is baked into a
// token, so an upgrade shows up on the next call and a lapsed area stops working
// on the next call, without anyone reconnecting a client.
import { all, get, run } from './db.mjs';
import { AREAS, grant, rowFor } from './licence.mjs';

export function entitledAreas(account, { today = new Date().toISOString().slice(0, 10) } = {}) {
  const who = String(account || '').trim();
  if (!who) return [];
  let rows = [];
  try {
    rows = all('SELECT area, status, renews_at FROM licence_rows WHERE account = ?', who) || [];
  } catch {
    return [];
  }
  const live = rows.filter((r) => String(r.status) === 'active' && (!r.renews_at || String(r.renews_at).slice(0, 10) >= today));
  return [...new Set(live.map((r) => String(r.area)).filter(Boolean))];
}

// Early access, before payments open.
//
// A person who signs in can do nothing at all until an area is on their account,
// and until payments open there is no way for them to put one there: the account
// page can remove an area, never add one. So the first time a signed-in account
// is seen with no areas and no decision recorded, every area is granted, free,
// with the reason on the row. It is a real grant: the gate still checks it on
// every call, the page lists it, and revoking an area still turns it off.
//
// One decision per book, recorded in settings, so a person who revokes an area
// afterwards stays revoked instead of being handed it again on the next call.
export const EARLY_ACCESS_NOTE = 'early access: all seven areas, free, granted before payments open';

export function paymentsOpen(env = process.env) {
  return String(env.SANGATI_PAYMENTS_OPEN || '').trim() === '1';
}

export function earlyAccessState() {
  const row = get("SELECT value FROM settings WHERE key = 'early_access'");
  return row ? row.value : null;
}

export function ensureEarlyAccess(account, { env = process.env } = {}) {
  const who = String(account || '').trim();
  if (!who) return { granted: 0, reason: 'no account' };
  const decided = earlyAccessState();
  if (decided) return { granted: 0, reason: 'already decided', state: decided };
  if (paymentsOpen(env)) {
    run("INSERT INTO settings (key, value) VALUES ('early_access', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value",
      'none: payments are open, so an area is bought rather than granted');
    return { granted: 0, reason: 'payments open' };
  }
  // Every area that is not already on the account is added. A row that exists is
  // left exactly as it is: this grants, it does not rewrite what an account holds.
  const added = [];
  for (const area of AREAS) {
    if (rowFor(who, area)) continue;
    grant({ account: who, area, pricePaise: 0, renewsAt: null, status: 'active', note: EARLY_ACCESS_NOTE });
    added.push(area);
  }
  run("INSERT INTO settings (key, value) VALUES ('early_access', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value",
    `granted: ${added.length} of ${AREAS.length}, price 0, no renewal`);
  return { granted: added.length, areas: added, reason: 'early access' };
}

// Why an account with no areas has none, so the refusal can say it rather than
// looking like a broken connection.
export function entitlementSummary(account) {
  const areas = entitledAreas(account);
  return {
    account: String(account || ''),
    areas,
    note: areas.length
      ? `${areas.length} area(s) on this account: ${areas.join(', ')}.`
      : 'No area is switched on for this account, so it has no tools. Areas can be switched back on when payments open.',
  };
}
