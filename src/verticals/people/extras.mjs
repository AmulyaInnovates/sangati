// People, deepened: what was promised and whether it was kept, what was last
// said and when, who two people could usefully meet, who is in which group, and
// the weekly read of who needs attention. All of it from the owner's own store.

import { all, get, newId, run } from '../../shared/db.mjs';
import { daysBetween, nowIso, ymd } from '../../shared/time.mjs';
import * as store from './store.mjs';

export const SOURCE = {
  promises: 'sangati.people.store: ppl_promises (SQLite)',
  threads: 'sangati.people.store: ppl_threads (SQLite)',
  groups: 'sangati.people.store: ppl_groups + ppl_group_members (SQLite)',
  intros: 'sangati.people.store: ppl_intros (SQLite)',
};

// ---- promises, kept or not ----------------------------------------------

export function promiseById(id) {
  return get('SELECT * FROM ppl_promises WHERE id = ?', id);
}

export function markKept({ promiseId, note = null, on = null }) {
  const row = promiseById(promiseId);
  if (!row) throw new Error(`No promise ${promiseId}.`);
  if (row.status === 'kept') throw new Error(`That promise was already marked kept on ${row.kept_on || 'a date nobody wrote down'}.`);
  const when = on || ymd();
  run("UPDATE ppl_promises SET status = 'kept', kept_on = ?, note = ? WHERE id = ?",
    when, note ? `${row.note ? `${row.note}\n` : ''}${note}` : row.note, promiseId);
  return promiseById(promiseId);
}

// Promises with the arithmetic done: how late, or how long is left.
export function promisesWithState({ status = 'open' } = {}) {
  return store.promises({ status }).map((p) => ({
    ...p,
    days_left: p.due_on ? -daysBetween(String(p.due_on).slice(0, 10)) : null,
    kept_on: p.kept_on || null,
    how_late: p.due_on && p.overdue ? `${daysBetween(String(p.due_on).slice(0, 10))} day(s) late` : null,
  }));
}

// ---- what was last said -------------------------------------------------
//
// From the imported thread log, which holds one row per thread with the last
// message in it. A person with no thread is reported as unmeasured, not quiet.

const OWNER_SENDERS = new Set(['owner', 'me', 'self', 'mine']);

// A person by exact id or name, then by a piece of the name. Null when nobody
// matches, so the caller can say so instead of reading an empty list as silence.
export function personFor(ref) {
  if (!ref) return null;
  const exact = store.personById(ref);
  if (exact) return exact;
  const s = String(ref).trim().toLowerCase();
  return store.people({ limit: 500 }).find((p) => p.name.toLowerCase().includes(s)) || null;
}

export function lastExchanges({ personRef = null, days = 3650, limit = 50 } = {}) {
  const one = personRef ? personFor(personRef) : null;
  const people = personRef ? (one ? [one] : []) : all('SELECT * FROM ppl_people ORDER BY name');
  const out = [];
  for (const p of people) {
    const threads = all('SELECT * FROM ppl_threads WHERE person_id = ? ORDER BY last_at DESC', p.id);
    const latest = threads[0] || null;
    if (!latest) {
      out.push({ person: p.name, person_id: p.id, measured: false, note: 'No thread on record here, so nothing is known about when you last spoke.' });
      continue;
    }
    const mine = threads.find((t) => OWNER_SENDERS.has(String(t.last_from).toLowerCase())) || null;
    const theirs = threads.find((t) => !OWNER_SENDERS.has(String(t.last_from).toLowerCase())) || null;
    const daysSince = daysBetween(String(latest.last_at).slice(0, 10));
    out.push({
      person: p.name, person_id: p.id, measured: true, relation: p.relation,
      last_message: { from: latest.last_from, on: String(latest.last_at).slice(0, 10), text: latest.last_text, days_ago: daysSince },
      last_you_said: mine ? { on: String(mine.last_at).slice(0, 10), text: mine.last_text, days_ago: daysBetween(String(mine.last_at).slice(0, 10)) } : null,
      last_they_said: theirs ? { on: String(theirs.last_at).slice(0, 10), text: theirs.last_text, days_ago: daysBetween(String(theirs.last_at).slice(0, 10)) } : null,
      days_since_anything: daysSince,
    });
  }
  return out
    .filter((r) => !r.measured || r.days_since_anything <= days)
    .sort((a, b) => (b.days_since_anything ?? 99999) - (a.days_since_anything ?? 99999))
    .slice(0, limit);
}

// ---- two people worth introducing ---------------------------------------
//
// The only basis here is what the owner wrote down about each person. A shared
// word in two memories is a reason to suggest, never a claim that they should
// meet, and a pair already recorded as introduced is not suggested again.

const STOP = new Set([
  'about', 'after', 'again', 'also', 'and', 'another', 'because', 'been', 'before', 'being', 'both', 'but', 'came',
  'can', 'could', 'does', 'doing', 'done', 'down', 'each', 'even', 'every', 'from', 'gets', 'getting', 'goes',
  'going', 'good', 'had', 'has', 'have', 'her', 'here', 'him', 'his', 'how', 'into', 'its', 'just', 'know',
  'like', 'lives', 'looks', 'made', 'make', 'many', 'more', 'most', 'much', 'need', 'needs', 'never', 'not',
  'now', 'one', 'only', 'other', 'our', 'out', 'over', 'own', 'said', 'same', 'she', 'should', 'since', 'some',
  'still', 'such', 'than', 'that', 'the', 'their', 'them', 'then', 'there', 'these', 'they', 'thing', 'things',
  'think', 'this', 'those', 'through', 'time', 'very', 'want', 'wants', 'was', 'way', 'well', 'were', 'what',
  'when', 'where', 'which', 'while', 'who', 'will', 'with', 'work', 'would', 'year', 'years', 'your', 'keeps',
  'runs', 'looking', 'starting', 'building', 'based', 'moved', 'open', 'recently', 'family', 'friend', 'person',
]);

function wordsFor(personId) {
  const rows = all('SELECT about, kind FROM ppl_memory WHERE person_id = ?', personId);
  const set = new Set();
  for (const r of rows) {
    for (const w of String(r.about || '').toLowerCase().replace(/[^a-z0-9 ]+/g, ' ').split(/\s+/)) {
      if (w.length >= 4 && !STOP.has(w)) set.add(w);
    }
  }
  return set;
}

export function suggestIntros({ limit = 5, minShared = 1 } = {}) {
  const people = all('SELECT * FROM ppl_people ORDER BY name');
  const known = new Set(all('SELECT * FROM ppl_intros').map((i) => [i.a_person_id, i.b_person_id].sort().join('|')));
  const mem = all('SELECT * FROM ppl_memory');
  const pairs = [];
  for (let i = 0; i < people.length; i += 1) {
    for (let j = i + 1; j < people.length; j += 1) {
      const a = people[i];
      const b = people[j];
      const key = [a.id, b.id].sort().join('|');
      if (known.has(key)) continue;
      // If either one's notes name the other, they already know each other.
      const aText = mem.filter((m) => m.person_id === a.id).map((m) => String(m.about).toLowerCase()).join(' ');
      const bText = mem.filter((m) => m.person_id === b.id).map((m) => String(m.about).toLowerCase()).join(' ');
      const bFirst = String(b.name).split(' ')[0].toLowerCase();
      const aFirst = String(a.name).split(' ')[0].toLowerCase();
      if (bFirst.length > 2 && aText.includes(bFirst)) continue;
      if (aFirst.length > 2 && bText.includes(aFirst)) continue;
      const wa = wordsFor(a.id);
      const wb = wordsFor(b.id);
      const shared = [...wa].filter((w) => wb.has(w));
      if (shared.length < minShared) continue;
      pairs.push({
        a: { id: a.id, name: a.name, relation: a.relation },
        b: { id: b.id, name: b.name, relation: b.relation },
        shared_words: shared.slice(0, 6),
        shared_count: shared.length,
        why: `both are on file with: ${shared.slice(0, 6).join(', ')}`,
      });
    }
  }
  return pairs.sort((x, y) => y.shared_count - x.shared_count).slice(0, limit);
}

export function addIntro({ aPersonId, aName, bPersonId, bName, reason = null, note = null }) {
  const id = newId('intro');
  run("INSERT INTO ppl_intros (id, a_person_id, a_name, b_person_id, b_name, reason, made_on, status, note) VALUES (?,?,?,?,?,?,?,?,?)",
    id, aPersonId, aName, bPersonId, bName, reason, ymd(), 'made', note);
  return get('SELECT * FROM ppl_intros WHERE id = ?', id);
}

export function intros({ limit = 20 } = {}) {
  return all('SELECT * FROM ppl_intros ORDER BY made_on DESC LIMIT ?', limit);
}

// ---- groups -------------------------------------------------------------

export function createGroup({ name, kind = null, notes = null, members = [] }) {
  if (!String(name || '').trim()) throw new Error('A group needs a name.');
  if (!members.length) throw new Error('A group needs at least one person in it. An empty group would say nothing about anyone.');
  const id = newId('grp');
  run('INSERT INTO ppl_groups (id, name, kind, notes, created_at) VALUES (?,?,?,?,?)', id, name, kind, notes, nowIso());
  for (const p of members) {
    run('INSERT OR IGNORE INTO ppl_group_members (group_id, person_id, person_name, added_on) VALUES (?,?,?,?)', id, p.id, p.name, ymd());
  }
  return groups().find((g) => g.id === id);
}

export function groups() {
  return all('SELECT * FROM ppl_groups ORDER BY name').map((g) => {
    const members = all('SELECT * FROM ppl_group_members WHERE group_id = ? ORDER BY person_name', g.id);
    return { ...g, member_count: members.length, members: members.map((m) => ({ person_id: m.person_id, name: m.person_name })) };
  });
}

// ---- the week, read -----------------------------------------------------
//
// One page: promises that are late, replies owed, dates coming up, important
// people who have gone quiet, and a couple of introductions worth making. Every
// line says where it came from, and an empty section says it is empty.

export function weeklyAttention({ days = 14 } = {}) {
  const promises = promisesWithState({ status: 'open' });
  const late = promises.filter((p) => p.overdue);
  const soon = promises.filter((p) => p.days_left !== null && p.days_left >= 0 && p.days_left <= days);
  const replies = store.threadsAwaitingReply({ olderThanDays: 3 });
  const dates = store.datesAhead({ days });
  const drifted = store.drift({ days: 90 });
  const quiet = drifted.filter((d) => d.drifted && d.last_contact);
  const unmeasured = drifted.filter((d) => !d.last_contact);
  const intros = suggestIntros({ limit: 3 });
  return {
    window_days: days,
    promises_late: late.map((p) => ({ person: p.person, promise: p.promise, due_on: p.due_on, how_late: p.how_late })),
    promises_due_soon: soon.map((p) => ({ person: p.person, promise: p.promise, due_on: p.due_on, days_left: p.days_left })),
    promises_open_total: promises.length,
    replies_owed: replies.map((r) => ({ person: r.person, waiting_days: r.waiting_days, last_text: r.last_text })),
    dates_coming: dates.map((d) => ({ person: d.person, kind: d.kind, on: d.on, in_days: d.in_days })),
    gone_quiet: quiet.map((d) => ({ person: d.person, last_contact: d.last_contact, days_since: d.days_since })),
    never_measured: unmeasured.map((d) => d.person),
    intros_worth_making: intros.map((i) => ({ a: i.a.name, b: i.b.name, why: i.why })),
  };
}
