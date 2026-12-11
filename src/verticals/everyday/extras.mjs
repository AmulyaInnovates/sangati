// Everyday, deepened: the household's dates and money. Renewals and warranties,
// subscriptions, notices from school and the society, parcels on their way, the
// list that comes round again, and the vendor who said he is coming on Tuesday.
// All of it the owner's own rows, and every write stops for one yes.

import { all, get, newId, run } from '../../shared/db.mjs';
import { addDays, daysBetween, nowIso, ymd } from '../../shared/time.mjs';
import * as store from './store.mjs';

export const SOURCE = {
  renewals: 'sangati.everyday.store: evd_renewals (SQLite)',
  subscriptions: 'sangati.everyday.store: evd_subscriptions (SQLite)',
  notices: 'sangati.everyday.store: evd_notices (SQLite)',
  deliveries: 'sangati.everyday.store: evd_deliveries (SQLite)',
  list: 'sangati.everyday.store: evd_list (SQLite)',
  visits: 'sangati.everyday.store: evd_visits + evd_requests (SQLite)',
};

// ---- renewals, warranties, AMCs -----------------------------------------

export function addRenewal({ what, kind = 'renewal', withParty = null, reference = null, dueOn, remindDays = 30, amountPaise = null, notes = null }) {
  if (!String(what || '').trim()) throw new Error('A renewal needs to say what it is for.');
  if (!dueOn) throw new Error('A renewal needs the date it is due. Without one it cannot be read against a calendar.');
  const id = newId('ren');
  run('INSERT INTO evd_renewals (id, what, kind, with_party, reference, due_on, remind_days, amount_paise, notes, created_at) VALUES (?,?,?,?,?,?,?,?,?,?)',
    id, what, kind, withParty, reference, dueOn, remindDays, amountPaise, notes, nowIso());
  return get('SELECT * FROM evd_renewals WHERE id = ?', id);
}

export function renewals({ days = 60 } = {}) {
  return all('SELECT * FROM evd_renewals ORDER BY due_on ASC')
    .map((r) => {
      const daysLeft = -daysBetween(String(r.due_on).slice(0, 10));
      return {
        ...r,
        days_left: daysLeft,
        overdue: daysLeft < 0,
        inside_reminder: daysLeft <= Number(r.remind_days || 30),
        warranty: String(r.kind || '') === 'warranty',
      };
    })
    .filter((r) => r.days_left <= days)
    .sort((a, b) => a.days_left - b.days_left);
}

// ---- subscriptions ------------------------------------------------------

const CYCLES = ['monthly', 'quarterly', 'yearly'];

export function addSubscription({ service, amountPaise, cycle = 'monthly', nextOn = null, cardNote = null, notes = null }) {
  if (!String(service || '').trim()) throw new Error('A subscription needs the service it is for.');
  if (!Number.isFinite(Number(amountPaise)) || Number(amountPaise) < 0) throw new Error('A subscription needs what it costs, in paise.');
  if (!CYCLES.includes(cycle)) throw new Error(`A cycle is one of ${CYCLES.join(', ')}, not "${cycle}".`);
  const id = newId('sub');
  run('INSERT INTO evd_subscriptions (id, service, amount_paise, cycle, next_on, card_note, notes, status, created_at) VALUES (?,?,?,?,?,?,?,?,?)',
    id, service, Number(amountPaise), cycle, nextOn, cardNote, notes, 'active', nowIso());
  return get('SELECT * FROM evd_subscriptions WHERE id = ?', id);
}

// What it costs a month, so a yearly and a monthly charge can be added up
// without pretending they are the same number.
export function subscriptions({ status = 'active' } = {}) {
  const rows = status === 'all' ? all('SELECT * FROM evd_subscriptions ORDER BY amount_paise DESC') : all('SELECT * FROM evd_subscriptions WHERE status = ? ORDER BY amount_paise DESC', status);
  const withMonthly = rows.map((s) => {
    // The year is the real number: what the plan costs over twelve months, with
    // the monthly figure derived from it so a yearly plan is not read as monthly.
    const yearly = s.cycle === 'yearly' ? s.amount_paise
      : s.cycle === 'quarterly' ? s.amount_paise * 4
        : s.amount_paise * 12;
    return {
      ...s,
      monthly_paise: Math.round(yearly / 12),
      yearly_paise: yearly,
      days_to_next_charge: s.next_on ? -daysBetween(String(s.next_on).slice(0, 10)) : null,
    };
  });
  return {
    rows: withMonthly,
    monthly_total_paise: withMonthly.reduce((t, s) => t + s.monthly_paise, 0),
    yearly_total_paise: withMonthly.reduce((t, s) => t + s.yearly_paise, 0),
    next_charge: withMonthly.filter((s) => s.days_to_next_charge !== null).sort((a, b) => a.days_to_next_charge - b.days_to_next_charge)[0] || null,
  };
}

// ---- notices ------------------------------------------------------------

export function fileNotice({ source, title, body = null, receivedOn = null, actionBy = null, action = null }) {
  if (!String(title || '').trim()) throw new Error('A notice needs a title.');
  const id = newId('ntc');
  run('INSERT INTO evd_notices (id, source, title, body, received_on, action_by, action, status, created_at) VALUES (?,?,?,?,?,?,?,?,?)',
    id, source, title, body, receivedOn || ymd(), actionBy, action, 'open', nowIso());
  return get('SELECT * FROM evd_notices WHERE id = ?', id);
}

export function notices({ days = 30, includeDone = false } = {}) {
  const rows = all('SELECT * FROM evd_notices ORDER BY COALESCE(action_by, received_on) ASC')
    .filter((n) => includeDone || n.status === 'open')
    .map((n) => ({
      ...n,
      days_to_act: n.action_by ? -daysBetween(String(n.action_by).slice(0, 10)) : null,
      overdue: n.action_by ? daysBetween(String(n.action_by).slice(0, 10)) > 0 : false,
    }));
  return rows.filter((n) => (n.action_by ? n.days_to_act <= days : true));
}

// ---- parcels ------------------------------------------------------------

export function addDelivery({ item, vendor = null, trackingNo = null, carrier = null, orderedOn = null, expectedOn = null, returnBy = null, notes = null }) {
  if (!String(item || '').trim()) throw new Error('A parcel needs to say what it is.');
  const id = newId('dlv');
  run('INSERT INTO evd_deliveries (id, item, vendor, tracking_no, carrier, ordered_on, expected_on, return_by, status, notes, created_at) VALUES (?,?,?,?,?,?,?,?,?,?,?)',
    id, item, vendor, trackingNo, carrier, orderedOn || ymd(), expectedOn, returnBy, 'in_transit', notes, nowIso());
  return get('SELECT * FROM evd_deliveries WHERE id = ?', id);
}

export function deliveries({ status = 'in_transit' } = {}) {
  const rows = status === 'all' ? all('SELECT * FROM evd_deliveries ORDER BY COALESCE(expected_on, ordered_on) ASC') : all('SELECT * FROM evd_deliveries WHERE status = ? ORDER BY COALESCE(expected_on, ordered_on) ASC', status);
  return rows.map((d) => ({
    ...d,
    days_to_expected: d.expected_on ? -daysBetween(String(d.expected_on).slice(0, 10)) : null,
    late: d.expected_on ? daysBetween(String(d.expected_on).slice(0, 10)) > 0 : false,
    return_days_left: d.return_by ? -daysBetween(String(d.return_by).slice(0, 10)) : null,
    return_closing: d.return_by ? -daysBetween(String(d.return_by).slice(0, 10)) <= 3 : false,
  }));
}

// ---- the list that comes round ------------------------------------------

const CADENCE_DAYS = { weekly: 7, fortnightly: 15, monthly: 30 };

export function addListItem({ item, qty = null, cadence = 'once', nextOn = null, notes = null }) {
  if (!String(item || '').trim()) throw new Error('A list item needs a name.');
  if (!['once', ...Object.keys(CADENCE_DAYS)].includes(cadence)) throw new Error(`A cadence is once, ${Object.keys(CADENCE_DAYS).join(', ')}.`);
  const id = newId('lst');
  run('INSERT INTO evd_list (id, item, qty, cadence, next_on, last_bought_on, status, notes, created_at) VALUES (?,?,?,?,?,?,?,?,?)',
    id, item, qty, cadence, nextOn || ymd(), null, 'open', notes, nowIso());
  return get('SELECT * FROM evd_list WHERE id = ?', id);
}

export function listItems({ includeBought = false } = {}) {
  const rows = all('SELECT * FROM evd_list ORDER BY COALESCE(next_on, created_at) ASC')
    .filter((r) => includeBought || r.status === 'open');
  return rows.map((r) => ({
    ...r,
    due_now: r.next_on ? daysBetween(String(r.next_on).slice(0, 10)) >= 0 : true,
    days_until_next: r.next_on ? -daysBetween(String(r.next_on).slice(0, 10)) : null,
    repeats: r.cadence !== 'once',
  }));
}

export function markBought({ itemRef, on = null }) {
  const rows = all('SELECT * FROM evd_list');
  const s = String(itemRef).toLowerCase();
  const row = rows.find((r) => r.id === itemRef)
    || rows.find((r) => String(r.item).toLowerCase() === s)
    || rows.find((r) => String(r.item).toLowerCase().includes(s));
  if (!row) throw new Error(`No list item matching "${itemRef}".`);
  const day = on || ymd();
  const step = CADENCE_DAYS[row.cadence];
  const next = step ? ymd(addDays(step, new Date(`${day}T00:00:00Z`))) : null;
  run('UPDATE evd_list SET last_bought_on = ?, next_on = ?, status = ? WHERE id = ?',
    day, next, step ? 'open' : 'bought', row.id);
  return { item: get('SELECT * FROM evd_list WHERE id = ?', row.id), rolled_to: next, cadence: row.cadence };
}

// ---- who is coming, and who has gone silent -----------------------------

export function visitsUpcoming({ days = 30 } = {}) {
  const rows = store.visits({ limit: 100 })
    .map((v) => ({ ...v, days_away: -daysBetween(String(v.when_at).slice(0, 10)) }))
    .filter((v) => v.days_away >= -1 && v.days_away <= days)
    .sort((a, b) => a.days_away - b.days_away);
  const silent = store.silentRequests({ days: 2 });
  return { visits: rows, silent_requests: silent };
}

// ---- stopping, closing and receiving -------------------------------------
//
// The other half of a record: a subscription that was cancelled, a notice that was
// dealt with, a parcel that arrived. Each one keeps what was there and says when
// and why, rather than deleting the row.

export function stopSubscription({ ref, on = null, reason = null }) {
  const row = get('SELECT * FROM evd_subscriptions WHERE id = ? OR lower(service) = lower(?)', String(ref), String(ref)) || null;
  if (!row) throw new Error(`No subscription "${ref}". Nothing was changed.`);
  const note = [`Stopped ${on || ymd()}${reason ? `: ${reason}` : ''}`, row.notes].filter(Boolean).join(' · ');
  run('UPDATE evd_subscriptions SET status = ?, notes = ? WHERE id = ?', 'canceled', note, row.id);
  return get('SELECT * FROM evd_subscriptions WHERE id = ?', row.id);
}

export function noticeByRef(ref) {
  return get('SELECT * FROM evd_notices WHERE id = ? OR lower(title) = lower(?)', String(ref), String(ref)) || null;
}

export function parcelByRef(ref) {
  return get('SELECT * FROM evd_deliveries WHERE id = ? OR lower(item) = lower(?)', String(ref), String(ref)) || null;
}

export function renewalByRef(ref) {
  return get('SELECT * FROM evd_renewals WHERE id = ? OR lower(what) = lower(?)', String(ref), String(ref)) || null;
}

export function closeNotice({ ref, action = null, on = null }) {
  const row = noticeByRef(ref);
  if (!row) throw new Error(`No notice "${ref}". Nothing was changed.`);
  run('UPDATE evd_notices SET status = ?, action = ?, action_by = ? WHERE id = ?',
    'done', action || row.action, row.action_by || on || ymd(), row.id);
  return get('SELECT * FROM evd_notices WHERE id = ?', row.id);
}

export function receiveParcel({ ref, on = null }) {
  const row = parcelByRef(ref);
  if (!row) throw new Error(`No parcel "${ref}". Nothing was changed.`);
  run('UPDATE evd_deliveries SET status = ?, notes = ? WHERE id = ?',
    'delivered', [row.notes, `Received ${on || ymd()}`].filter(Boolean).join(' · '), row.id);
  return get('SELECT * FROM evd_deliveries WHERE id = ?', row.id);
}

export function editRenewal({ ref, dueOn = null, amountPaise = null, notes = null }) {
  const row = renewalByRef(ref);
  if (!row) throw new Error(`No renewal "${ref}". Nothing was changed.`);
  if (dueOn && !/^\d{4}-\d{2}-\d{2}$/.test(dueOn)) throw new Error('A new date has to be YYYY-MM-DD. Nothing was changed.');
  run('UPDATE evd_renewals SET due_on = ?, amount_paise = ?, notes = ? WHERE id = ?',
    dueOn || row.due_on, amountPaise === null ? row.amount_paise : Number(amountPaise), notes === null ? row.notes : notes, row.id);
  return get('SELECT * FROM evd_renewals WHERE id = ?', row.id);
}
