// What an account has paid for, read on every request.
//
// The licence rows in the account's own book are the record: one row per area,
// with a status and a renewal date. Nothing is cached and nothing is baked into a
// token, so an upgrade shows up on the next call and a lapsed area stops working
// on the next call, without anyone reconnecting a client.
import { all } from './db.mjs';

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

// Why an account with no areas has none, so the refusal can say it rather than
// looking like a broken connection.
export function entitlementSummary(account) {
  const areas = entitledAreas(account);
  return {
    account: String(account || ''),
    areas,
    note: areas.length
      ? `${areas.length} area(s) on this account: ${areas.join(', ')}.`
      : 'This account has no area in force, so it has no tools. Buy or renew an area on the account page and the same connection picks it up on the next call.',
  };
}
