#!/usr/bin/env node
// The deeper half of time, called for real: a week planned with the travel
// between two places, a recurring block written to the calendar, a block
// protected by moving what clashes, meeting prep for a person with a thread, and
// the week read back against what was planned.
//
//   node test/time-deep.mjs

import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const dir = mkdtempSync(join(tmpdir(), 'sangati-timedeep-'));
process.env.SANGATI_DB = join(dir, 'test.db');
process.env.SANGATI_OUTBOX = join(dir, 'outbox');
process.env.SANGATI_LOG_DIR = join(dir, 'logs');

const { ensureSeeded, all } = await import('../src/shared/db.mjs');
const { dispatch } = await import('../src/shared/registry.mjs');
const { VERTICALS_BY_ID } = await import('../src/shared/verticals.mjs');
const { ScopeSet } = await import('../src/shared/scopes.mjs');
import { compatTool, compatArgs } from './_compat.mjs';
const approvals = await import('../src/shared/approval.mjs');
const store = await import('../src/verticals/time/store.mjs');
const extra = await import('../src/verticals/time/extras.mjs');

await ensureSeeded();

let pass = 0;
let fail = 0;
async function check(name, fn) {
  try { await fn(); pass += 1; console.log(`  ok    ${name}`); }
  catch (err) { fail += 1; console.log(`  FAIL  ${name} -> ${err.message}`); }
}
function assert(cond, msg) { if (!cond) throw new Error(msg); }

const V = VERTICALS_BY_ID.time;
const G = new ScopeSet(['time:R', 'time:D', 'time:A']);
const tool = (n) => compatTool(V, n);
const call = (n, args = {}) => dispatch({ vertical: V, tool: tool(n), args, grants: G, caller: 'test' });
const ymd = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const week = extra.weekStart();
const dayAt = (offset) => ymd(new Date(Date.parse(`${week}T00:00:00Z`) + offset * 86_400_000));

async function gated(name, args) {
  const before = all('SELECT count(*) AS n FROM tim_events')[0].n;
  const asked = await call(name, args);
  assert(asked.error?.code === 'APPROVAL_REQUIRED', `${name}: ${asked.error?.code} ${asked.error?.message || ''}`);
  assert(all('SELECT count(*) AS n FROM tim_events')[0].n === before, `${name} wrote before the yes`);
  approvals.decide(asked.approval.id, 'approved', { by: 'test-owner' });
  const done = await call(name, { ...args, approval_token: asked.approval.id });
  assert(done.status === 'ok', `${name}: ${done.status} ${done.error?.message || ''}`);
  return done;
}

console.log('the week');
await check('the week is laid out day by day, and a hop between two places is counted as travel', async () => {
  const monday = dayAt(0);
  store.addEvent({ summary: 'Supplier meeting', startAt: `${monday}T11:00:00+05:30`, endAt: `${monday}T12:00:00+05:30`, location: 'Sector 15 market' });
  store.addEvent({ summary: 'Bank work', startAt: `${monday}T12:10:00+05:30`, endAt: `${monday}T12:40:00+05:30`, location: 'Sector 16 bank' });
  const env = await call('plan_week', { from: week, travel_minutes: 20 });
  assert(env.status === 'ok', `${env.status} ${env.error?.message || ''}`);
  assert(env.data.days.length === 7, `${env.data.days.length} day(s)`);
  const mon = env.data.days[0];
  assert(mon.day === monday, `${mon.day} vs ${monday}`);
  const hop = mon.hops.find((h) => h.from === 'Supplier meeting' && h.to === 'Bank work');
  assert(hop, JSON.stringify(mon.hops));
  assert(hop.gap_minutes === 10 && hop.needs_travel === true && hop.fits === false, JSON.stringify(hop));
  assert(mon.tight === true, 'a day with a 10 minute gap for a 20 minute hop is not tight');
  assert(/assumption, not a route/.test(env.data.travel_assumption), env.data.travel_assumption);
});

await check('a day with nothing on it reads as free, and the reading says that may mean nothing was recorded', async () => {
  const env = await call('plan_week', { from: week });
  const empty = env.data.days.find((d) => d.events.length === 0);
  assert(empty && empty.free_minutes > 0, JSON.stringify(empty));
  assert(/may mean nothing was recorded/.test(env.data.reading), env.data.reading);
});

console.log('\nrecurring blocks');
await check('a block is written to the calendar behind the gate, once per chosen day', async () => {
  const env = await gated('add_recurring_block', { summary: 'Deep work', days: ['mon', 'wed'], start_time: '09:00', end_time: '11:00', weeks: 3, kind: 'focus' });
  assert(env.data.events_written === 6, `${env.data.events_written} event(s)`);
  assert(env.data.dates.length === 6, `${env.data.dates.length} date(s)`);
  assert(env.data.dates.every((d) => new Date(`${d}T00:00:00Z`).getUTCDay() === 1 || new Date(`${d}T00:00:00Z`).getUTCDay() === 3), env.data.dates.join(','));
  assert(/local calendar/.test(env.data.note), env.data.note);
});

await check('a block with a day that does not exist is refused', async () => {
  const env = await call('add_recurring_block', { summary: 'X', days: ['funday'], start_time: '09:00', end_time: '10:00' });
  assert(env.error?.code === 'BAD_ARGUMENTS' || /one of/.test(env.error?.message || ''), `${env.error?.code} ${env.error?.message}`);
});

console.log('\nprotecting a block');
await check('the clashing event is moved, named, and nothing is deleted', async () => {
  const monday = dayAt(0);
  const before = all('SELECT count(*) AS n FROM tim_events')[0].n;
  const env = await gated('protect_block', { day: monday, start_time: '11:30', end_time: '12:30', summary: 'Doctor call' });
  assert(env.data.moved.length >= 1, JSON.stringify(env.data.moved));
  const bank = env.data.moved.find((m) => /Bank work/.test(m.summary));
  assert(bank, JSON.stringify(env.data.moved.map((m) => m.summary)));
  assert(bank.from.slice(0, 10) === monday && bank.to.slice(0, 10) > monday, JSON.stringify(bank));
  assert(bank.to.slice(11, 16) === '12:10', bank.to);
  const after = all('SELECT count(*) AS n FROM tim_events')[0].n;
  assert(after === before + 1, `${after} vs ${before} plus the block`);
  assert(/nothing was deleted/.test(env.data.note), env.data.note);
});

await check('a block with nothing under it moves nothing and says so', async () => {
  const env = await gated('protect_block', { day: dayAt(4), start_time: '07:00', end_time: '08:00' });
  assert(env.data.moved.length === 0, JSON.stringify(env.data.moved));
  assert(/Nothing clashed/.test(env.data.note), env.data.note);
});

console.log('\nmeeting prep');
await check('the prep pulls the last thread, the open promises and what is remembered', async () => {
  const env = await call('meeting_prep', { person: 'Anita Gupta' });
  assert(env.status === 'ok', `${env.status} ${env.error?.message || ''}`);
  assert(env.data.person.name === 'Anita Gupta', env.data.person.name);
  assert(env.data.last_thread && /Pune/.test(env.data.last_thread.text), JSON.stringify(env.data.last_thread));
  assert(env.data.open_promises.length >= 1, JSON.stringify(env.data.open_promises));
  assert(env.data.remembered.length >= 1, JSON.stringify(env.data.remembered));
  assert(env.data.gaps.some((g) => /No meeting/.test(g)), JSON.stringify(env.data.gaps));
  assert(/not here/.test(env.data.caveat), env.data.caveat);
});

await check('a person who is not a contact is refused', async () => {
  const env = await call('meeting_prep', { person: 'Nobody At All' });
  assert(env.error?.code === 'PERSON_NOT_FOUND', env.error?.code);
});

console.log('\nplanned against done');
await check('the week counts what was planned, what was done and what was not', async () => {
  const task = store.addTask({ title: 'Send the GST summary to the CA', plannedOn: dayAt(1), due: dayAt(1) });
  const other = store.addTask({ title: 'Order the bulbs', plannedOn: dayAt(2), due: dayAt(2) });
  store.completeTask ? null : null;
  const done = await call('read_planned_vs_done', { from: week });
  assert(done.status === 'ok', `${done.status} ${done.error?.message || ''}`);
  assert(done.data.planned >= 2, `${done.data.planned} planned`);
  const titles = done.data.not_done.map((t) => t.title);
  assert(titles.includes('Send the GST summary to the CA'), titles.join(','));
  // Mark one done and read again.
  all('SELECT 1');
  const { run } = await import('../src/shared/db.mjs');
  run('UPDATE tim_tasks SET done_at = ? WHERE id = ?', `${dayAt(1)}T18:00:00+05:30`, task.id);
  const after = await call('read_planned_vs_done', { from: week });
  assert(after.data.done === done.data.done + 1, `${after.data.done} vs ${done.data.done}`);
  assert(after.data.percent_done !== null, 'no percentage');
  assert(other.id, 'the second task was not written');
});

await check('a week with nothing planned has no percentage rather than a perfect one', async () => {
  const env = await call('read_planned_vs_done', { from: '2019-01-07' });
  assert(env.data.planned === 0, String(env.data.planned));
  assert(env.data.percent_done === null, String(env.data.percent_done));
});

console.log('\nthe review');
await check('the weekly review says what happened, what slipped and what is coming', async () => {
  const env = await call('weekly_review', { from: week });
  assert(env.status === 'ok', `${env.status} ${env.error?.message || ''}`);
  assert(env.data.this_week.week_start === week, env.data.this_week.week_start);
  assert(env.data.next_week.week_start > week, env.data.next_week.week_start);
  assert(env.data.what_to_say.length >= 1, JSON.stringify(env.data.what_to_say));
  assert(env.data.what_to_say.some((l) => /planned task\(s\) got done/.test(l)), JSON.stringify(env.data.what_to_say));
  assert(/not proof of a lazy one/.test(env.data.caveat), env.data.caveat);
});

console.log('\nthe newer reads');
await check('the week load counts each day from the events and blocks on file', async () => {
  const day = ymd(new Date(Date.now() + 2 * 86_400_000));
  store.addEvent({ summary: 'VERIFY load meeting', startAt: `${day}T11:00:00`, endAt: `${day}T12:30:00` });
  store.addEvent({ summary: 'VERIFY focus block', startAt: `${day}T15:00:00`, endAt: `${day}T16:00:00` });
  const env = await call('read_week_load', { days: 7 });
  assert(env.status === 'ok', `${env.status} ${env.error?.message || ''}`);
  assert(env.data.days.length === 7, String(env.data.days.length));
  const row = env.data.days.find((d) => d.date === day);
  assert(row, `no row for ${day}`);
  assert(row.busy_minutes >= 150, `busy ${row.busy_minutes}, expected at least the 150 we just added`);
  assert(row.protected_minutes >= 60, `protected ${row.protected_minutes}`);
  assert(row.busy_hours === Math.round((row.busy_minutes / 60) * 10) / 10, String(row.busy_hours));
  assert(row.free_minutes !== null && row.free_minutes >= 0, `free minutes is ${row.free_minutes}`);
  assert(row.free_minutes <= 600, `free ${row.free_minutes} is more than the 10-hour window`);
  assert(Array.isArray(row.free_stretches), 'no free stretches listed');
  assert(/Travel between places is not counted/.test(env.data.reading), env.data.reading);
});

await check('a task whose day has passed is late, and one with no day is not', async () => {
  const late = ymd(new Date(Date.now() - 3 * 86_400_000));
  store.addTask({ title: 'VERIFY late task', due: late });
  store.addTask({ title: 'VERIFY undated task' });
  const env = await call('read_overdue_tasks', {});
  assert(env.status === 'ok', `${env.status} ${env.error?.message || ''}`);
  const row = env.data.tasks.find((x) => /VERIFY late task/.test(x.title));
  assert(row, JSON.stringify(env.data.tasks.map((x) => x.title)));
  assert(row.days_late === 3, String(row.days_late));
  assert(!env.data.tasks.some((x) => /VERIFY undated task/.test(x.title)), 'an undated task was called late');
  assert(env.data.count === env.data.tasks.length, 'the count and the list disagree');
});

console.log('\nthe guardrails');
await check('every new time tool is real, and every A tool stops for a yes', async () => {
  const names = ['plan_week', 'add_recurring_block', 'protect_block', 'meeting_prep', 'read_planned_vs_done', 'weekly_review', 'read_week_load', 'read_overdue_tasks', 'rules'];
  for (const n of names) {
    const t = tool(n);
    assert(t, `${n} is not on the time server`);
    assert(t.built === 'real', `${n} is ${t.built}`);
    if (String(t.scope).includes('A')) assert(typeof t.approvalSpec === 'function', `${n} can act with no approval step`);
  }
  assert(V.tools.length === 9, `${V.tools.length} tools on the area`);
});

console.log(`\n${pass} passed, ${fail} failed\n`);
process.exit(fail ? 1 : 0);
