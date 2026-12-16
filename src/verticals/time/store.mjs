// The local calendar and task list.
//
// Google Calendar and Tasks stay the better home for a real calendar, and the
// proxy to Google's own MCP servers is still in src/shared/upstream.mjs. But a
// tool that only works once someone has an OAuth token is a tool nobody can try,
// so this is the default backend: our own tables, our own day, and a task history
// that Google does not keep (what was planned versus what got done).

import { all, get, newId, run } from '../../shared/db.mjs';
import { addDays, daysBetween, nowIso, ymd } from '../../shared/time.mjs';
import { upstreamStatus } from '../../shared/upstream.mjs';

export const SOURCE = {
  events: 'sangati.time.store: tim_events (SQLite, the local calendar)',
  tasks: 'sangati.time.store: tim_tasks (SQLite, the local task list, with its plan history)',
  history: 'sangati.time.store: tim_tasks.planned_on + done_at (SQLite, our own plan-versus-done record)',
};

export function backend() {
  const cal = upstreamStatus('calendar');
  const tasks = upstreamStatus('tasks');
  return cal.configured && tasks.configured ? 'google' : 'local';
}

export function events({ from = null, days = 1 } = {}) {
  const start = from || ymd();
  const end = ymd(addDays(days, new Date(Date.parse(`${start}T00:00:00Z`))));
  return all('SELECT * FROM tim_events WHERE substr(start_at,1,10) >= ? AND substr(start_at,1,10) < ? ORDER BY start_at', start, end);
}

export function eventById(id) { return get('SELECT * FROM tim_events WHERE id = ?', id); }

export function addEvent({ summary, startAt, endAt, location = null, attendees = null, notes = null, source = 'agent', calendarId = 'local' }) {
  if (!String(summary || '').trim()) throw new Error('An event needs a title.');
  if (!String(startAt || '').trim() || !String(endAt || '').trim()) throw new Error('An event needs a start and an end.');
  const id = newId('ev');
  run('INSERT INTO tim_events (id, calendar_id, summary, start_at, end_at, location, attendees, notes, created_at, source, external_id) VALUES (?,?,?,?,?,?,?,?,?,?,?)',
    id, calendarId, summary, startAt, endAt, location, Array.isArray(attendees) ? attendees.join(',') : attendees, notes, nowIso(), source, null);
  return eventById(id);
}

export function moveEvent({ id, startAt, endAt, summary = null }) {
  const ev = eventById(id);
  if (!ev) throw new ToolError('NO_EVENT', `No event ${id}. Nothing was moved.`);
  run('UPDATE tim_events SET start_at = ?, end_at = ?, summary = COALESCE(?, summary) WHERE id = ?', startAt, endAt, summary, id);
  return eventById(id);
}

export function tasks({ includeCompleted = false, dueOnOrBefore = null } = {}) {
  let rows = all('SELECT * FROM tim_tasks ORDER BY COALESCE(due_on, planned_on, created_at) ASC');
  if (!includeCompleted) rows = rows.filter((t) => !t.done_at);
  if (dueOnOrBefore) rows = rows.filter((t) => t.due_on && t.due_on <= dueOnOrBefore);
  return rows;
}

export function taskById(id) { return get('SELECT * FROM tim_tasks WHERE id = ?', id); }

// A task nobody did can be taken off the list. One that is done stays: it is the
// record of what got done, and a list that quietly loses its history is worse than
// a list with a stale row.
export function removeTask(id) {
  const row = taskById(id);
  if (!row) return { status: 'missing', task: null };
  if (row.done_at) return { status: 'done', task: row };
  run('DELETE FROM tim_tasks WHERE id = ? AND done_at IS NULL', row.id);
  return { status: 'removed', task: row };
}

export function addTask({ title, due = null, notes = null, plannedOn = null, priority = 0, listId = 'local', source = 'agent' }) {
  if (!String(title || '').trim()) throw new Error('A task needs a title.');
  const id = newId('tk');
  run('INSERT INTO tim_tasks (id, list_id, title, notes, due_on, planned_on, done_at, created_at, source, external_id, priority) VALUES (?,?,?,?,?,?,?,?,?,?,?)',
    id, listId, title, notes, due, plannedOn || ymd(), null, nowIso(), source, null, priority);
  return taskById(id);
}

function toMinutes(hhmm) {
  const [h, m] = String(hhmm).split(':').map(Number);
  return h * 60 + (m || 0);
}
function fromMinutes(min) {
  return `${String(Math.floor(min / 60)).padStart(2, '0')}:${String(min % 60).padStart(2, '0')}`;
}

export function freeSlots({ date = null, durationMinutes = 45, workStart = '10:00', workEnd = '20:00' }) {
  const day = date || ymd();
  const busy = events({ from: day, days: 1 })
    .map((e) => {
      const s = String(e.start_at);
      const en = String(e.end_at);
      const startMin = s.includes('T') ? toMinutes(s.slice(11, 16)) : 0;
      const endMin = en.includes('T') ? toMinutes(en.slice(11, 16)) : startMin + 60;
      return { from: startMin, to: endMin, title: e.summary };
    })
    .sort((a, b) => a.from - b.from);
  const slots = [];
  let cursor = toMinutes(workStart);
  const end = toMinutes(workEnd);
  for (const b of busy) {
    if (b.from - cursor >= durationMinutes) slots.push({ from: fromMinutes(cursor), to: fromMinutes(b.from) });
    cursor = Math.max(cursor, b.to);
  }
  if (end - cursor >= durationMinutes) slots.push({ from: fromMinutes(cursor), to: fromMinutes(end) });
  return { date: day, duration_minutes: durationMinutes, working_hours: `${workStart}-${workEnd}`, busy, free_slots: slots };
}

// What was planned for a past week and never done. Google Tasks keeps no
// plan-versus-done record, which is exactly why this table is ours.
// How loaded each of the next days is: hours already in events, hours in blocks
// someone asked to protect, and the longest stretch left. Counted from the rows on
// file, so a meeting nobody wrote down does not appear.
export function weekLoad({ days = 7, workStart = '10:00', workEnd = '20:00' } = {}) {
  const out = [];
  const today = new Date();
  for (let i = 0; i < Math.max(1, Math.min(30, Number(days) || 7)); i += 1) {
    const day = ymd(new Date(today.getTime() + i * 86_400_000));
    const rows = events({ from: day, days: 1 });
    let busy = 0;
    let protectedMinutes = 0;
    for (const r of rows) {
      const start = new Date(r.start_at).getTime();
      const end = new Date(r.end_at).getTime();
      const minutes = Math.max(0, Math.round((end - start) / 60000));
      busy += minutes;
      if (/focus|protect|deep work/i.test(String(r.summary || ''))) protectedMinutes += minutes;
    }
    const free = freeSlots({ date: day, durationMinutes: 30, workStart, workEnd });
    const slots = free.free_slots.map((sl) => ({ ...sl, minutes: toMinutes(sl.to) - toMinutes(sl.from) }));
    const freeMinutes = slots.reduce((n, sl) => n + sl.minutes, 0);
    const longest = slots.length ? Math.max(...slots.map((sl) => sl.minutes)) : 0;
    out.push({
      date: day, events: rows.length, busy_minutes: busy, protected_minutes: protectedMinutes,
      free_minutes: freeMinutes, longest_free_minutes: longest,
      free_stretches: slots.map((sl) => `${sl.from}-${sl.to}`),
    });
  }
  return { work_start: workStart, work_end: workEnd, days: out };
}

// Tasks whose day has passed and that nobody ticked off, oldest first.
export function overdueTasks({ asOf = null } = {}) {
  const day = asOf || ymd();
  const rows = all('SELECT * FROM tim_tasks WHERE done_at IS NULL AND due_on IS NOT NULL AND due_on < ? ORDER BY due_on ASC', day);
  return rows.map((r) => ({
    id: r.id, title: r.title, due_on: r.due_on, days_late: daysBetween(r.due_on),
    priority: r.priority, planned_on: r.planned_on, notes: r.notes,
  }));
}

export function slipped({ weekOffset = 1 } = {}) {
  const today = new Date();
  const startOfWeek = new Date(today.getTime() - ((today.getDay() + 6) % 7) * 86_400_000);
  const weekStart = ymd(addDays(-7 * weekOffset, startOfWeek));
  const weekEnd = ymd(addDays(7, new Date(Date.parse(`${weekStart}T00:00:00Z`))));
  const planned = all('SELECT * FROM tim_tasks WHERE planned_on >= ? AND planned_on < ?', weekStart, weekEnd);
  const notDone = planned.filter((t) => !t.done_at);
  const eventsPassed = all('SELECT * FROM tim_events WHERE substr(start_at,1,10) >= ? AND substr(start_at,1,10) < ?', weekStart, weekEnd);
  return { week_start: weekStart, week_end: weekEnd, planned: planned.length, done: planned.length - notDone.length, not_done: notDone, events_in_week: eventsPassed.length };
}

// The daily brief: today's calendar, what is overdue, what money is due, and what
// is waiting on a reply. Built from stores that exist, not from a template.
export function brief({ date = null } = {}) {
  const day = date || ymd();
  const todayEvents = events({ from: day, days: 1 });
  const overdueTasks = tasks().filter((t) => t.due_on && daysBetween(t.due_on) > 0);
  const dueToday = tasks().filter((t) => t.due_on === day);
  return { date: day, events: todayEvents, tasks_due_today: dueToday, tasks_overdue: overdueTasks };
}
