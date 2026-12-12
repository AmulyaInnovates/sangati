// Time, deepened: a planned week with the travel between things, recurring blocks
// that are actually written to the calendar, meeting prep that pulls the last
// thread with the person, what got done against what was planned, the weekly
// review, and protecting a block by moving what clashes.
//
// Everything is written to the local calendar in this store. A remote calendar is
// only touched when one is configured, and the result says which happened.

import { all, get, newId, run } from '../../shared/db.mjs';
import { ToolError } from '../../shared/registry.mjs';
import { addDays, daysBetween, nowIso, ymd } from '../../shared/time.mjs';
import * as store from './store.mjs';
import * as people from '../people/store.mjs';

export const SOURCE = {
  blocks: 'sangati.time.store: tim_blocks + tim_events (SQLite)',
  plan: 'sangati.time.store: tim_events + tim_tasks (SQLite)',
  review: 'sangati.time.store: tim_tasks + tim_events (SQLite)',
  prep: 'sangati.people.store: ppl_threads + ppl_promises + ppl_memory, and tim_events',
};

const DAY_NAMES = ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'];

export function weekStart(forDate = null) {
  const d = forDate ? new Date(`${forDate}T00:00:00Z`) : new Date();
  const offset = (d.getUTCDay() + 6) % 7;
  return ymd(addDays(-offset, d));
}

export function eventsBetween(from, to) {
  return all('SELECT * FROM tim_events WHERE substr(start_at,1,10) >= ? AND substr(start_at,1,10) <= ? ORDER BY start_at ASC', from, to);
}

const minutesOf = (iso) => {
  const s = String(iso);
  return Number(s.slice(11, 13)) * 60 + Number(s.slice(14, 16));
};
const clock = (mins) => `${String(Math.floor(mins / 60)).padStart(2, '0')}:${String(mins % 60).padStart(2, '0')}`;

// ---- the week, planned --------------------------------------------------
//
// A day's events in order, with the gap between each pair and the travel the
// owner says a hop takes. The travel is an assumption and is labelled as one: a
// calendar knows the two places, not the road between them.
export function planWeek({ from = null, travelMinutes = 20, workStart = '10:00', workEnd = '20:00' } = {}) {
  const start = from || weekStart();
  const end = ymd(addDays(6, new Date(`${start}T00:00:00Z`)));
  const events = eventsBetween(start, end);
  const tasks = all('SELECT * FROM tim_tasks WHERE (planned_on >= ? AND planned_on <= ?) OR (due_on >= ? AND due_on <= ?) ORDER BY priority DESC, due_on ASC', start, end, start, end);
  const days = [];
  for (let i = 0; i < 7; i += 1) {
    const day = ymd(addDays(i, new Date(`${start}T00:00:00Z`)));
    const dayEvents = events.filter((e) => String(e.start_at).slice(0, 10) === day)
      .map((e) => ({ id: e.id, summary: e.summary, start: String(e.start_at).slice(11, 16), end: String(e.end_at).slice(11, 16), location: e.location, minutes: minutesOf(e.end_at) - minutesOf(e.start_at) }));
    const hops = [];
    for (let k = 1; k < dayEvents.length; k += 1) {
      const a = dayEvents[k - 1];
      const b = dayEvents[k];
      const gap = minutesOf(`${day}T${b.start}`) - minutesOf(`${day}T${a.end}`);
      const differentPlace = Boolean(a.location && b.location && a.location !== b.location);
      hops.push({
        from: a.summary, to: b.summary, gap_minutes: gap,
        needs_travel: differentPlace,
        travel_minutes: differentPlace ? travelMinutes : 0,
        fits: differentPlace ? gap >= travelMinutes : gap >= 0,
      });
    }
    const booked = dayEvents.reduce((t, e) => t + e.minutes, 0);
    const travel = hops.reduce((t, h) => t + h.travel_minutes, 0);
    const workMinutes = minutesOf(`${day}T${workEnd}`) - minutesOf(`${day}T${workStart}`);
    days.push({
      day,
      events: dayEvents,
      tasks: tasks.filter((t) => (t.planned_on === day) || (!t.planned_on && t.due_on === day)).map((t) => ({ id: t.id, title: t.title, done: Boolean(t.done_at) })),
      hops,
      booked_minutes: booked,
      travel_minutes: travel,
      free_minutes: Math.max(0, workMinutes - booked - travel),
      tight: hops.some((h) => !h.fits),
    });
  }
  return {
    week_start: start,
    week_end: end,
    travel_assumption: `Travel between two different places is counted as ${travelMinutes} minute(s). That is an assumption, not a route: this build does not know the road.`,
    days,
    totals: {
      events: events.length,
      booked_minutes: days.reduce((t, d) => t + d.booked_minutes, 0),
      travel_minutes: days.reduce((t, d) => t + d.travel_minutes, 0),
      free_minutes: days.reduce((t, d) => t + d.free_minutes, 0),
      tight_days: days.filter((d) => d.tight).map((d) => d.day),
    },
  };
}

// ---- recurring blocks ---------------------------------------------------

export function addBlock({ summary, days: blockDays, startTime, endTime, weeks = 8, kind = 'focus', location = null, notes = null }) {
  const wanted = (blockDays || []).map((d) => String(d).toLowerCase().slice(0, 3));
  const bad = wanted.filter((d) => !DAY_NAMES.includes(d));
  if (bad.length) throw new ToolError('BAD_DAY', `A day is one of ${DAY_NAMES.join(', ')}, not "${bad[0]}". Nothing was written.`);
  if (!wanted.length) throw new ToolError('BAD_DAY', 'A recurring block needs at least one day of the week. Nothing was written.');
  if (minutesOf(`2000-01-01T${endTime}`) <= minutesOf(`2000-01-01T${startTime}`)) throw new ToolError('BAD_TIME', 'A block has to end after it starts. Nothing was written.');
  const id = newId('blk');
  run('INSERT INTO tim_blocks (id, summary, kind, days_csv, start_time, end_time, weeks, location, notes, created_at) VALUES (?,?,?,?,?,?,?,?,?,?)',
    id, summary, kind, wanted.join(','), startTime, endTime, weeks, location, notes, nowIso());
  return get('SELECT * FROM tim_blocks WHERE id = ?', id);
}

// Writes one calendar event per matching day for the next N weeks, and reports
// exactly which dates it wrote.
export function materialiseBlock({ blockId, from = null }) {
  const b = get('SELECT * FROM tim_blocks WHERE id = ?', blockId);
  if (!b) throw new ToolError('NO_BLOCK', `No block ${blockId}. Nothing was written.`);
  const days = String(b.days_csv).split(',');
  const start = from || weekStart();
  const written = [];
  for (let w = 0; w < Number(b.weeks); w += 1) {
    for (let i = 0; i < 7; i += 1) {
      const day = ymd(addDays(w * 7 + i, new Date(`${start}T00:00:00Z`)));
      const dow = DAY_NAMES[(new Date(`${day}T00:00:00Z`).getUTCDay() + 6) % 7];
      if (!days.includes(dow)) continue;
      const exists = get('SELECT * FROM tim_events WHERE summary = ? AND substr(start_at,1,10) = ? AND substr(start_at,12,5) = ?', b.summary, day, b.start_time);
      if (exists) continue;
      written.push(store.addEvent({
        summary: b.summary, startAt: `${day}T${b.start_time}:00+05:30`, endAt: `${day}T${b.end_time}:00+05:30`,
        location: b.location, notes: b.notes, source: 'block',
      }));
    }
  }
  return { block: b, written: written.length, events: written.map((e) => ({ id: e.id, summary: e.summary, start_at: e.start_at })) };
}

export function blocks() {
  return all('SELECT * FROM tim_blocks ORDER BY created_at DESC').map((b) => {
    const written = all('SELECT count(*) AS n FROM tim_events WHERE source = ? AND summary = ?', 'block', b.summary)[0].n;
    return { ...b, events_written: Number(written) };
  });
}

// ---- protecting a block -------------------------------------------------
//
// What clashes is moved to the same clock time on the next day that is free of
// the block, one day at a time, up to two weeks. Anything that cannot be moved
// is left where it is and named, rather than silently dropped.
export function clashesFor({ day, startTime, endTime }) {
  const events = all('SELECT * FROM tim_events WHERE substr(start_at,1,10) = ? ORDER BY start_at', day);
  const s = minutesOf(`2000-01-01T${startTime}`);
  const e = minutesOf(`2000-01-01T${endTime}`);
  return events.filter((ev) => {
    const a = minutesOf(ev.start_at);
    const b = minutesOf(ev.end_at);
    return a < e && b > s;
  });
}

export function protectBlock({ day, startTime, endTime, summary = 'Protected block', location = null, maxDaysAhead = 14 }) {
  const clashes = clashesFor({ day, startTime, endTime });
  const moved = [];
  const stuck = [];
  for (const ev of clashes) {
    let placed = null;
    for (let i = 1; i <= maxDaysAhead; i += 1) {
      const nextDay = ymd(addDays(i, new Date(`${day}T00:00:00Z`)));
      const sameTimeClash = all('SELECT * FROM tim_events WHERE substr(start_at,1,10) = ? AND substr(start_at,12,5) = ?', nextDay, String(ev.start_at).slice(11, 16));
      const blockClash = clashesFor({ day: nextDay, startTime, endTime });
      if (!sameTimeClash.length && !blockClash.length) { placed = nextDay; break; }
    }
    if (!placed) { stuck.push({ id: ev.id, summary: ev.summary, start_at: ev.start_at, why: `nothing free within ${maxDaysAhead} days` }); continue; }
    const newStart = `${placed}T${String(ev.start_at).slice(11, 19)}+05:30`;
    const newEnd = `${placed}T${String(ev.end_at).slice(11, 19)}+05:30`;
    store.moveEvent({ id: ev.id, startAt: newStart, endAt: newEnd });
    moved.push({ id: ev.id, summary: ev.summary, from: ev.start_at, to: newStart });
  }
  const block = store.addEvent({
    summary, startAt: `${day}T${startTime}:00+05:30`, endAt: `${day}T${endTime}:00+05:30`,
    location, notes: 'Protected block.', source: 'block',
  });
  return { block, moved, stuck };
}

// ---- meeting prep -------------------------------------------------------

export function meetingPrep({ person, on = null }) {
  const p = people.personById(person) || people.people({ query: person, limit: 1 })[0] || null;
  if (!p) throw new ToolError('PERSON_NOT_FOUND', `No contact matching "${person}".`);
  const threads = all('SELECT * FROM ppl_threads WHERE person_id = ? ORDER BY last_at DESC', p.id);
  const last = threads[0] || null;
  const promises = all("SELECT * FROM ppl_promises WHERE person_id = ? AND status = 'open'", p.id);
  const memory = all('SELECT * FROM ppl_memory WHERE person_id = ? ORDER BY noted_on DESC LIMIT 10', p.id);
  const meetings = all("SELECT * FROM tim_events WHERE (attendees LIKE ? OR summary LIKE ?) ORDER BY start_at DESC LIMIT 5", `%${p.name}%`, `%${p.name}%`);
  const day = on || ymd();
  const dayEvents = all('SELECT * FROM tim_events WHERE substr(start_at,1,10) = ? AND (attendees LIKE ? OR summary LIKE ?)', day, `%${p.name}%`, `%${p.name}%`);
  return {
    person: { id: p.id, name: p.name, relation: p.relation, phone: p.phone, important: Boolean(p.important) },
    meeting_today: dayEvents.map((e) => ({ id: e.id, summary: e.summary, start_at: e.start_at, location: e.location })),
    last_thread: last ? { on: String(last.last_at).slice(0, 10), from: last.last_from, text: last.last_text, days_ago: daysBetween(String(last.last_at).slice(0, 10)) } : null,
    open_promises: promises.map((x) => ({ id: x.id, promise: x.promise, due_on: x.due_on, days_since_made: daysBetween(x.made_on) })),
    remembered: memory.map((m) => ({ about: m.about, kind: m.kind, noted_on: m.noted_on })),
    past_meetings: meetings.map((m) => ({ on: String(m.start_at).slice(0, 10), summary: m.summary, location: m.location })),
    gaps: [
      !last ? 'No thread on record with this person.' : null,
      !meetings.length ? 'No meeting with this person is on the calendar.' : null,
      !memory.length ? 'Nothing is remembered about this person.' : null,
    ].filter(Boolean),
  };
}

// ---- what got done against what was planned -----------------------------

export function plannedVsDone({ from = null } = {}) {
  const start = from || weekStart();
  const end = ymd(addDays(6, new Date(`${start}T00:00:00Z`)));
  const planned = all('SELECT * FROM tim_tasks WHERE planned_on >= ? AND planned_on <= ?', start, end);
  const done = planned.filter((t) => t.done_at);
  const notDone = planned.filter((t) => !t.done_at);
  const doneElsewhere = all('SELECT * FROM tim_tasks WHERE done_at IS NOT NULL AND substr(done_at,1,10) >= ? AND substr(done_at,1,10) <= ?', start, end)
    .filter((t) => !t.planned_on || t.planned_on < start || t.planned_on > end);
  const events = eventsBetween(start, end);
  return {
    week_start: start,
    week_end: end,
    planned: planned.length,
    done: done.length,
    not_done: notDone.map((t) => ({ id: t.id, title: t.title, planned_on: t.planned_on, due_on: t.due_on })),
    done_but_not_planned: doneElsewhere.map((t) => ({ id: t.id, title: t.title, done_at: t.done_at })),
    percent_done: planned.length ? Math.round((done.length / planned.length) * 100) : null,
    events_in_week: events.length,
    events_by_day: [...new Set(events.map((e) => String(e.start_at).slice(0, 10)))].map((d) => ({ day: d, count: events.filter((e) => String(e.start_at).slice(0, 10) === d).length })),
  };
}

export function weeklyReview({ from = null } = {}) {
  const done = plannedVsDone({ from });
  const nextStart = ymd(addDays(7, new Date(`${done.week_start}T00:00:00Z`)));
  const next = planWeek({ from: nextStart, travelMinutes: 20 });
  const slipped = store.slipped({ weekOffset: 1 });
  return {
    this_week: done,
    last_week_slipped: { planned: slipped.planned, done: slipped.done, not_done: slipped.not_done.map((t) => t.title) },
    next_week: {
      week_start: next.week_start,
      events: next.totals.events,
      booked_hours: Math.round((next.totals.booked_minutes / 60) * 10) / 10,
      free_hours: Math.round((next.totals.free_minutes / 60) * 10) / 10,
      tight_days: next.totals.tight_days,
    },
    what_to_say: [
      done.planned ? `${done.done} of ${done.planned} planned task(s) got done${done.not_done.length ? `, and ${done.not_done.length} did not` : ''}.` : 'Nothing was planned for this week, so there is nothing to measure it against.',
      done.done_but_not_planned.length ? `${done.done_but_not_planned.length} thing(s) got done that were never planned.` : null,
      next.totals.tight_days.length ? `${next.totals.tight_days.length} day(s) next week have no room for the travel between places.` : null,
    ].filter(Boolean),
  };
}
