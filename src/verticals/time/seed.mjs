// A local week: a few events, a task list with some of it already late, and one
// task planned last week that never got done, so "what slipped" has an answer.

import { run, get } from '../../shared/db.mjs';
import { addDays, nowIso, ymd } from '../../shared/time.mjs';

export function seedTime() {
  if (get('SELECT id FROM tim_tasks LIMIT 1')) return { skipped: true };
  const today = ymd();
  const day = (offset) => ymd(addDays(offset));

  const events = [
    ['Shop opens, stock check', `${today}T09:00:00+05:30`, `${today}T09:45:00+05:30`, 'Shop'],
    ['Gupta Wholesale delivery', `${today}T11:00:00+05:30`, `${today}T12:00:00+05:30`, 'Shop'],
    ['Call with CA about GST filing', `${today}T17:00:00+05:30`, `${today}T17:30:00+05:30`, null],
    ['Bank visit, cheque deposit', `${day(1)}T10:30:00+05:30`, `${day(1)}T11:30:00+05:30`, 'Sector 15 branch'],
    ['Meena\'s anniversary dinner', `${day(6)}T20:00:00+05:30`, `${day(6)}T22:00:00+05:30`, 'Home'],
  ];
  for (const [summary, start, end, location] of events) {
    run('INSERT INTO tim_events (id, calendar_id, summary, start_at, end_at, location, attendees, notes, created_at, source, external_id) VALUES (?,?,?,?,?,?,?,?,?,?,?)',
      `ev_${summary.slice(0, 10).replace(/\W/g, '')}_${start.slice(0, 10)}`, 'local', summary, start, end, location, null, null, nowIso(), 'seed', null);
  }

  const tasks = [
    ['Call Sunil about the rice rate', day(0), day(0), 2],
    ['Print the December dues list', day(0), day(0), 1],
    ['Fix the LED bulb order with Sharma Traders', day(-2), day(-2), 2],
    ['Send Anita the Pune dates', day(-1), day(-1), 1],
    ['Photograph the insurance policy and file it', day(-8), day(-8), 0],
    ['Sort the old bills in the almirah', day(-9), day(-9), 0],
    ['Renew the shop licence', day(4), day(0), 3],
  ];
  for (const [title, due, planned, priority] of tasks) {
    run('INSERT INTO tim_tasks (id, list_id, title, notes, due_on, planned_on, done_at, created_at, source, external_id, priority) VALUES (?,?,?,?,?,?,?,?,?,?,?)',
      `tk_${title.slice(0, 12).replace(/\W/g, '')}`, 'local', title, null, due, planned, null, nowIso(), 'seed', null, priority);
  }
  // One of last week's tasks was done, so the slip list is not the whole list.
  run('UPDATE tim_tasks SET done_at = ? WHERE title = ?', nowIso(), 'Sort the old bills in the almirah');

  return { events: events.length, tasks: tasks.length };
}
