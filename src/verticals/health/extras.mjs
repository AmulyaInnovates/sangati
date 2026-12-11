// Health, deepened: whose record it is, what was felt, what was taken, what was
// given as a vaccine, and what an insurer owes. Same store, same rules as the
// rest of this vertical: only what someone wrote down, nothing guessed at, and
// nothing here is medical advice.

import { all, get, newId, run } from '../../shared/db.mjs';
import { addDays, daysBetween, nowIso, ymd } from '../../shared/time.mjs';
import { timesFor } from '../../shared/rules.mjs';
import * as store from './store.mjs';

export const SOURCE = {
  members: 'sangati.health.store: hlt_members (SQLite)',
  symptoms: 'sangati.health.store: hlt_symptoms (SQLite)',
  doses: 'sangati.health.store: hlt_doses (SQLite)',
  vaccines: 'sangati.health.store: hlt_vaccines (SQLite)',
  claims: 'sangati.health.store: hlt_claims (SQLite)',
};

// ---- whose record is it ---------------------------------------------------
//
// One store, several people. A row with no member_id belongs to the owner; a row
// with one belongs to that member and is never mixed into the owner's answer.

export function members() {
  return all('SELECT * FROM hlt_members ORDER BY name');
}

export function memberById(id) {
  return id ? get('SELECT * FROM hlt_members WHERE id = ?', id) : null;
}

// A name, an id, or the words for the owner. Null means the owner.
export function memberByRef(ref) {
  if (!ref) return null;
  const s = String(ref).trim().toLowerCase();
  if (['self', 'me', 'owner', 'myself', 'mine'].includes(s)) return null;
  const rows = members();
  return rows.find((m) => m.id.toLowerCase() === s)
    || rows.find((m) => m.name.toLowerCase() === s)
    || rows.find((m) => m.name.toLowerCase().includes(s))
    || null;
}

export function addMember({ name, relation = null, dob = null, bloodGroup = null, notes = null }) {
  if (!String(name || '').trim()) throw new Error('A family member needs a name.');
  const id = newId('mem');
  run('INSERT INTO hlt_members (id, name, relation, dob, blood_group, notes, created_at) VALUES (?,?,?,?,?,?,?)',
    id, name, relation, dob, bloodGroup, notes, nowIso());
  return get('SELECT * FROM hlt_members WHERE id = ?', id);
}

export function memberCounts() {
  return members().map((m) => ({
    ...m,
    records: Number(get('SELECT count(*) AS n FROM hlt_records WHERE member_id = ?', m.id)?.n || 0),
    symptoms: Number(get('SELECT count(*) AS n FROM hlt_symptoms WHERE member_id = ?', m.id)?.n || 0),
    vaccines: Number(get('SELECT count(*) AS n FROM hlt_vaccines WHERE member_id = ?', m.id)?.n || 0),
    claims: Number(get('SELECT count(*) AS n FROM hlt_claims WHERE member_id = ?', m.id)?.n || 0),
    medicines: Number(get('SELECT count(*) AS n FROM hlt_medicines WHERE member_id = ?', m.id)?.n || 0),
  }));
}

// owner rows have member_id NULL; a named member's rows carry the id.
function keep(rows, { memberId = null, scoped = false } = {}) {
  if (!scoped) return rows;
  return rows.filter((r) => (r.member_id || null) === (memberId || null));
}

// ---- what was felt -------------------------------------------------------

export function addSymptom({ memberId = null, memberName = null, symptom, severity = null, startedOn = null, atTime = null, notes = null }) {
  if (!String(symptom || '').trim()) throw new Error('A symptom needs a name.');
  if (severity !== null && severity !== undefined && (severity < 1 || severity > 10)) throw new Error('Severity is 1 to 10.');
  const id = newId('sym');
  run('INSERT INTO hlt_symptoms (id, member_id, member_name, symptom, severity, started_on, ended_on, at_time, notes, logged_at) VALUES (?,?,?,?,?,?,?,?,?,?)',
    id, memberId, memberName, symptom, severity ?? null, startedOn || ymd(), null, atTime || null, notes || null, nowIso());
  return get('SELECT * FROM hlt_symptoms WHERE id = ?', id);
}

export function symptoms({ memberId = null, scoped = false, days = 90 } = {}) {
  return keep(all('SELECT * FROM hlt_symptoms ORDER BY started_on DESC, logged_at DESC'), { memberId, scoped })
    .filter((r) => daysBetween(String(r.started_on).slice(0, 10)) <= days)
    .map((r) => ({ ...r, days_ago: daysBetween(String(r.started_on).slice(0, 10)) }));
}

// The pattern, such as it is: how often, how bad, and whether it is getting more
// or less frequent. Counted from logged rows only, and it says so.
export function symptomPattern({ memberId = null, scoped = false, days = 90 } = {}) {
  const rows = symptoms({ memberId, scoped, days });
  const groups = new Map();
  for (const r of rows) {
    const key = `${r.member_id || 'self'}|${String(r.symptom).trim().toLowerCase()}`;
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(r);
  }
  const out = [];
  for (const list of groups.values()) {
    const sorted = [...list].sort((a, b) => (String(a.started_on) < String(b.started_on) ? -1 : 1));
    const first = String(sorted[0].started_on).slice(0, 10);
    const last = String(sorted[sorted.length - 1].started_on).slice(0, 10);
    const severities = sorted.map((r) => r.severity).filter((s) => s !== null && s !== undefined);
    const recent = sorted.filter((r) => daysBetween(String(r.started_on).slice(0, 10)) <= 30);
    const earlier = sorted.filter((r) => daysBetween(String(r.started_on).slice(0, 10)) > 30);
    out.push({
      symptom: sorted[0].symptom,
      member: sorted[0].member_name || 'owner',
      times: sorted.length,
      first_on: first,
      last_on: last,
      days_since_last: daysBetween(last),
      span_days: daysBetween(first, last),
      severity_average: severities.length ? Math.round((severities.reduce((a, b) => a + b, 0) / severities.length) * 10) / 10 : null,
      severity_highest: severities.length ? Math.max(...severities) : null,
      last_30_days: recent.length,
      before_that: earlier.length,
      recurring: sorted.length >= 3 && daysBetween(first, last) >= 14,
      notes: sorted.map((r) => r.notes).filter(Boolean).slice(0, 5),
    });
  }
  return out.sort((a, b) => b.times - a.times || a.days_since_last - b.days_since_last);
}

// ---- what was taken, and what was missed ---------------------------------

export function addDose({ memberId = null, memberName = null, medicineId = null, medicineName, forDate = null, atTime = null, status = 'taken', reason = null }) {
  if (!String(medicineName || '').trim()) throw new Error('A dose needs the medicine it was for.');
  if (!['taken', 'skipped'].includes(status)) throw new Error(`A dose is either taken or skipped, not "${status}".`);
  const id = newId('dose');
  run('INSERT INTO hlt_doses (id, member_id, medicine_id, medicine_name, for_date, at_time, status, reason, logged_at) VALUES (?,?,?,?,?,?,?,?,?)',
    id, memberId, medicineId, medicineName, forDate || ymd(), atTime || null, status, reason || null, nowIso());
  return get('SELECT * FROM hlt_doses WHERE id = ?', id);
}

export function doses({ memberId = null, scoped = false, days = 30 } = {}) {
  return keep(all('SELECT * FROM hlt_doses ORDER BY for_date DESC'), { memberId, scoped })
    .filter((r) => daysBetween(String(r.for_date).slice(0, 10)) <= days);
}

// What the schedule expected, against what was written down. Expected doses come
// from the reminder times when a schedule was set, otherwise from the timing
// written on the medicine. A medicine whose timing cannot be read is listed with
// no expectation rather than a guessed one.
export function adherence({ memberId = null, scoped = false, days = 30 } = {}) {
  const from = ymd(addDays(-(days - 1)));
  const today = ymd();
  const meds = keep(store.medicines({ activeOnly: false }), { memberId, scoped });
  const logged = doses({ memberId, scoped, days });
  const out = [];
  for (const m of meds) {
    const reminders = all('SELECT * FROM hlt_reminders WHERE medicine_name = ?', m.name);
    const read = reminders.length
      ? { times: [...new Set(reminders.map((r) => r.at_time))].sort(), how: 'the reminder times set for it' }
      : timesFor(m);
    const times = read.times || [];
    const start = String(m.started_on || from).slice(0, 10);
    const until = m.until_on ? String(m.until_on).slice(0, 10) : null;
    const windowStart = start > from ? start : from;
    const windowEnd = until && until < today ? until : today;
    const spanDays = Math.max(0, daysBetween(windowStart, windowEnd) + 1);
    const expected = spanDays * times.length;
    const mine = logged.filter((d) => (d.medicine_id && d.medicine_id === m.id)
      || String(d.medicine_name).toLowerCase() === String(m.name).toLowerCase());
    const taken = mine.filter((d) => d.status === 'taken');
    const skipped = mine.filter((d) => d.status === 'skipped');
    const takenDates = [...new Set(taken.map((d) => String(d.for_date).slice(0, 10)))].sort();
    let longestGap = null;
    for (let i = 1; i < takenDates.length; i += 1) {
      const gap = daysBetween(takenDates[i - 1], takenDates[i]);
      if (longestGap === null || gap > longestGap) longestGap = gap;
    }
    const quietDays = [];
    if (times.length) {
      for (let i = 0; i < Math.min(days, 14); i += 1) {
        const day = ymd(addDays(-i));
        if (day < windowStart || day > windowEnd) continue;
        if (!mine.some((d) => String(d.for_date).slice(0, 10) === day)) quietDays.push(day);
      }
    }
    out.push({
      medicine: m.name,
      member: m.member_id ? (memberById(m.member_id)?.name || m.member_id) : 'owner',
      dose: m.dose,
      timing: m.timing,
      times_a_day: times,
      expectation_from: read.how || null,
      expectation_gap: times.length ? null : (read.why || 'no time could be read from the timing, so nothing was assumed'),
      window: { from: windowStart, to: windowEnd, days: spanDays },
      expected_doses: expected,
      taken: taken.length,
      skipped: skipped.length,
      missed: Math.max(0, expected - taken.length - skipped.length),
      adherence_percent: expected ? Math.round((taken.length / expected) * 100) : null,
      longest_gap_days: longestGap,
      days_with_nothing_logged: quietDays.slice(0, 7),
      skipped_reasons: skipped.map((d) => ({ on: d.for_date, reason: d.reason })).slice(0, 5),
    });
  }
  return out;
}

// ---- one number, every report it appears in ------------------------------
//
// The comparator reads two reports. This reads the same analyte across all of
// them, which is what a trend actually is.
export function labTrend({ name, memberId = null, scoped = false, limit = 40 } = {}) {
  const reports = keep(store.reportsNewestFirst({ limit }), { memberId, scoped });
  const series = [];
  const names = new Set();
  for (const r of reports) {
    const parsed = store.labValues({ recordId: r.id });
    for (const v of parsed.values) {
      names.add(v.name);
      if (String(v.name).toLowerCase().includes(String(name).toLowerCase())) {
        series.push({
          on: String(r.taken_on || r.filed_at).slice(0, 10),
          name: v.name, value: v.value, unit: v.unit, low: v.low, high: v.high,
          out_of_range: v.out_of_range, record_id: r.id, report: r.title,
        });
      }
    }
  }
  series.sort((a, b) => (a.on < b.on ? -1 : a.on > b.on ? 1 : 0));
  const values = series.map((s) => s.value);
  const first = series[0] || null;
  const last = series[series.length - 1] || null;
  return {
    asked_for: name,
    points: series.length,
    series,
    first,
    latest: last,
    change_since_first: first && last ? Math.round((last.value - first.value) * 1000) / 1000 : null,
    highest: values.length ? Math.max(...values) : null,
    lowest: values.length ? Math.min(...values) : null,
    out_of_range_now: last ? last.out_of_range : null,
    names_on_file: [...names].sort(),
  };
}

// ---- vaccines ------------------------------------------------------------

export function addVaccine({ memberId = null, memberName = null, vaccine, doseNo = null, givenOn = null, dueOn = null, place = null, batch = null, notes = null }) {
  if (!String(vaccine || '').trim()) throw new Error('A vaccine needs a name.');
  if (!givenOn && !dueOn) throw new Error('A vaccine row needs either the date it was given or the date it is due.');
  const id = newId('vac');
  run('INSERT INTO hlt_vaccines (id, member_id, member_name, vaccine, dose_no, given_on, due_on, place, batch, notes, created_at) VALUES (?,?,?,?,?,?,?,?,?,?,?)',
    id, memberId, memberName, vaccine, doseNo ?? null, givenOn || null, dueOn || null, place || null, batch || null, notes || null, nowIso());
  return get('SELECT * FROM hlt_vaccines WHERE id = ?', id);
}

export function vaccines({ memberId = null, scoped = false } = {}) {
  return keep(all('SELECT * FROM hlt_vaccines ORDER BY COALESCE(given_on, due_on) DESC'), { memberId, scoped });
}

export function vaccinesDue({ days = 60, memberId = null, scoped = false } = {}) {
  const rows = vaccines({ memberId, scoped });
  const due = rows
    .filter((v) => !v.given_on && v.due_on)
    .map((v) => ({ ...v, days_left: -daysBetween(String(v.due_on).slice(0, 10)), overdue: daysBetween(String(v.due_on).slice(0, 10)) > 0 }))
    .filter((v) => v.days_left <= days);
  const given = rows.filter((v) => v.given_on)
    .map((v) => ({ ...v, given_days_ago: daysBetween(String(v.given_on).slice(0, 10)) }));
  return { due, given };
}

// ---- insurance -----------------------------------------------------------

const CLAIM_STATUS = ['pending', 'in_progress', 'settled', 'rejected'];

export function addClaim({ memberId = null, memberName = null, insurer, policyNo = null, hospital = null, claimedPaise = 0, filedOn = null, reference = null, notes = null }) {
  if (!String(insurer || '').trim()) throw new Error('A claim needs the insurer it went to.');
  if (!Number.isFinite(Number(claimedPaise)) || Number(claimedPaise) < 0) throw new Error('A claim needs the amount claimed, in paise.');
  const id = newId('clm');
  run('INSERT INTO hlt_claims (id, member_id, member_name, insurer, policy_no, hospital, claimed_paise, settled_paise, filed_on, status, reference, notes, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)',
    id, memberId, memberName, insurer, policyNo || null, hospital || null, Number(claimedPaise),
    null, filedOn || ymd(), 'pending', reference || null, notes || null, nowIso(), nowIso());
  return get('SELECT * FROM hlt_claims WHERE id = ?', id);
}

export function claims({ status = 'pending', memberId = null, scoped = false } = {}) {
  const rows = keep(all('SELECT * FROM hlt_claims ORDER BY filed_on ASC'), { memberId, scoped });
  const filtered = status === 'all' ? rows : rows.filter((c) => (status === 'pending' ? c.status !== 'settled' && c.status !== 'rejected' : c.status === status));
  return filtered.map((c) => ({
    ...c,
    days_since_filed: daysBetween(String(c.filed_on).slice(0, 10)),
    still_open: c.status !== 'settled' && c.status !== 'rejected',
  }));
}

export function updateClaim({ claimId, status, settledPaise = null, note = null }) {
  const row = get('SELECT * FROM hlt_claims WHERE id = ?', claimId);
  if (!row) throw new Error(`No claim ${claimId}.`);
  if (!CLAIM_STATUS.includes(status)) throw new Error(`A claim is one of ${CLAIM_STATUS.join(', ')}, not "${status}".`);
  if (status === 'settled' && (settledPaise === null || settledPaise === undefined)) {
    throw new Error('Marking a claim settled needs the amount that was settled, in paise. A settled claim with no amount would read as if the whole claim was paid.');
  }
  run('UPDATE hlt_claims SET status = ?, settled_paise = ?, notes = ?, updated_at = ? WHERE id = ?',
    status, settledPaise === null || settledPaise === undefined ? row.settled_paise : Number(settledPaise),
    note ? `${row.notes ? `${row.notes}\n` : ''}${note}` : row.notes, nowIso(), claimId);
  return get('SELECT * FROM hlt_claims WHERE id = ?', claimId);
}

// ---- the visit, prepared ------------------------------------------------
//
// One page for the doctor: what has happened in the window, from the store, and
// what is missing from it. Nothing here is a diagnosis and nothing is filled in.
export function prepareVisit({ months = 4, memberId = null, scoped = false } = {}) {
  const days = months * 30;
  const since = ymd(addDays(-days));
  const who = memberId ? (memberById(memberId)?.name || memberId) : 'owner';
  const inWindow = (d) => {
    const day = String(d || '').slice(0, 10);
    return day && day >= since && day <= ymd();
  };

  const appointments = keep(store.appointments({ daysAhead: 120, includePast: true }), { memberId, scoped });
  const past = appointments.filter((a) => inWindow(a.at_time)).map((a) => ({ on: a.at_time, doctor: a.doctor, clinic: a.clinic, reason: a.reason }));
  const upcoming = appointments.filter((a) => -daysBetween(String(a.at_time).slice(0, 10)) >= 0)
    .map((a) => ({ on: a.at_time, in_days: -daysBetween(String(a.at_time).slice(0, 10)), doctor: a.doctor, reason: a.reason }));

  const pattern = symptomPattern({ memberId, scoped, days });

  const meds = keep(store.medicines({ activeOnly: false }), { memberId, scoped });
  const started = meds.filter((m) => inWindow(m.started_on)).map((m) => ({ medicine: m.name, dose: m.dose, timing: m.timing, started_on: m.started_on, prescriber: m.prescriber }));
  const stopped = meds.filter((m) => m.until_on && inWindow(m.until_on)).map((m) => ({ medicine: m.name, until_on: m.until_on, prescriber: m.prescriber }));
  const running = meds.filter((m) => !m.until_on || daysBetween(m.until_on) <= 0).map((m) => `${m.name} ${m.dose || ''} ${m.timing || ''}`.trim());

  const reports = keep(store.records({ kind: 'lab_report', limit: 50 }), { memberId, scoped }).filter((r) => inWindow(r.taken_on || r.filed_at));
  const lab = [];
  const flagged = [];
  for (const r of reports) {
    const parsed = store.labValues({ recordId: r.id });
    lab.push({ on: String(r.taken_on || r.filed_at).slice(0, 10), title: r.title, values_read: parsed.values.length, unread_lines: parsed.unread.length });
    for (const v of parsed.values) if (v.out_of_range) flagged.push(`${v.name} ${v.value}${v.unit ? ` ${v.unit}` : ''} (range ${v.low}-${v.high}) on ${String(r.taken_on || r.filed_at).slice(0, 10)}`);
  }
  const trended = [...new Set(flagged.map((f) => f.split(' ')[0]))].slice(0, 4)
    .map((n) => { const t = labTrend({ name: n, memberId, scoped }); return { name: n, points: t.points, change_since_first: t.change_since_first, latest: t.latest ? { on: t.latest.on, value: t.latest.value, unit: t.latest.unit } : null }; });

  const followups = keep(store.followups({ status: 'open' }), { memberId, scoped });
  const vaccines_ = vaccinesDue({ days: 90, memberId, scoped });
  const openClaims = claims({ status: 'pending', memberId, scoped });
  const adherenceRows = adherence({ memberId, scoped, days: 30 }).filter((a) => a.expected_doses > 0);

  const missing = [];
  if (!past.length && !upcoming.length) missing.push('No appointment is recorded in this window.');
  if (!pattern.length) missing.push('No symptom has been logged, so nothing is known about how the days felt.');
  if (!reports.length) missing.push('No lab report is filed in this window.');
  if (!adherenceRows.length) missing.push('No medicine has a schedule, so nothing is known about whether doses were taken.');

  return {
    member: who,
    window: { from: since, to: ymd(), months },
    appointments_kept: past,
    appointments_coming: upcoming,
    symptoms: pattern,
    medicines_started: started,
    medicines_stopped: stopped,
    medicines_running: running,
    lab_reports: lab,
    out_of_range: flagged,
    trends: trended,
    adherence: adherenceRows.map((a) => ({ medicine: a.medicine, taken: a.taken, expected: a.expected_doses, percent: a.adherence_percent, missed: a.missed })),
    followups: followups.map((f) => ({ due_on: f.due_on, reason: f.reason, days_away: f.days_away })),
    vaccines_due: vaccines_.due.map((v) => ({ vaccine: v.vaccine, due_on: v.due_on, days_left: v.days_left, overdue: v.overdue })),
    claims_open: openClaims.map((c) => ({ insurer: c.insurer, claimed_paise: c.claimed_paise, filed_on: c.filed_on, days_since_filed: c.days_since_filed, status: c.status })),
    missing,
  };
}
