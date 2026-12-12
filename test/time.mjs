#!/usr/bin/env node
// Checks for the time vertical: the local calendar and task list, the free-slot
// finder, the focus block behind the gate, the slippage report, the daily brief,
// the leaves, and the three time rules on the runner.
//
//   node test/time.mjs

import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const dir = mkdtempSync(join(tmpdir(), 'sangati-tim-'));
process.env.SANGATI_DB = join(dir, 'test.db');
process.env.SANGATI_OUTBOX = join(dir, 'outbox');
process.env.SANGATI_LOG_DIR = join(dir, 'logs');

const { ensureSeeded, all, get } = await import('../src/shared/db.mjs');
const { dispatch } = await import('../src/shared/registry.mjs');
const { VERTICALS_BY_ID } = await import('../src/shared/verticals.mjs');
const { ScopeSet } = await import('../src/shared/scopes.mjs');
const approvals = await import('../src/shared/approval.mjs');
const { createRunner } = await import('../src/runner.mjs');
import { compatTool, compatArgs } from './_compat.mjs';
const store = await import('../src/verticals/time/store.mjs');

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

console.log('the calendar and the tasks');
await check("today's calendar comes from our own store, with no Google token", async () => {
  const env = await call('read_calendar', { days: 1 });
  assert(env.status === 'ok', `${env.status} ${env.error?.message || ''}`);
  assert(Array.isArray(env.data.events), 'no events array');
  assert(env.data.backend, 'it does not say which backend answered');
});

await check('a task is written to our own list and read back', async () => {
  const env = await call('create_task', { title: 'Send the new rate list', due: ymd(new Date(Date.now() + 86_400_000)) });
  if (env.error?.code === 'APPROVAL_REQUIRED') {
    approvals.decide(env.approval.id, 'approved', { by: 'test-owner' });
    const again = await call('create_task', { title: 'Send the new rate list', due: ymd(new Date(Date.now() + 86_400_000)), approval_token: env.approval.id });
    assert(again.status === 'ok', `${again.status} ${again.error?.message || ''}`);
  } else {
    assert(env.status === 'ok', `${env.status} ${env.error?.message || ''}`);
  }
  const list = await call('read_task_list', {});
  assert(list.data.tasks.some((t) => t.title === 'Send the new rate list'), 'the task is not on the list');
});

await check('free slots are the gaps between the events, and looking books nothing', async () => {
  const before = all('SELECT count(*) AS n FROM tim_events')[0].n;
  const env = await call('find_free_slots', { duration_minutes: 45 });
  assert(env.status === 'ok', `${env.status} ${env.error?.message || ''}`);
  assert(env.data.free_slots.every((f) => f.from && f.to), JSON.stringify(env.data.free_slots[0]));
  assert(all('SELECT count(*) AS n FROM tim_events')[0].n === before, 'finding a slot created an event');
});

await check('a focus block in the local calendar runs once and leaves a made row', async () => {
  const before = all('SELECT count(*) AS n FROM tim_events')[0].n;
  const env = await call('plan_focus_block', { minutes: 60 });
  assert(env.status === 'ok' && env.made?.id, `${env.status} ${env.error?.message || ''}`);
  assert(env.data.event?.id && env.data.task.title, 'no task or block was written');
  assert(all('SELECT count(*) AS n FROM tim_events')[0].n === before + 1, 'the block was not written once');
});

await check('a local event runs without asking, while a connected calendar or task write needs the page', async () => {
  const before = all('SELECT count(*) AS n FROM tim_events')[0].n;
  const day = ymd(new Date(Date.now() + 86_400_000));
  const fields = { summary: 'Rate list review', start: `${day}T15:00`, end: `${day}T16:00` };
  const local = await call('create_or_move_event', fields);
  assert(local.status === 'ok' && local.made?.id && local.data.backend === 'local', JSON.stringify(local));
  assert(all('SELECT count(*) AS n FROM tim_events')[0].n === before + 1, 'the local event was not written');
  process.env.SANGATI_GOOGLE_ACCESS_TOKEN = 'fixture-no-network';
  try {
    for (const [name, args] of [['create_or_move_event', fields], ['create_task', { title: 'Fixture' }]]) {
      const env = await call(name, args);
      assert(env.status === 'approval_required' && env.approval?.page_required, JSON.stringify(env));
    }
  } finally { delete process.env.SANGATI_GOOGLE_ACCESS_TOKEN; }
});

await check('what slipped is read from the plan, not from what is left', async () => {
  const env = await call('read_what_slipped', { week_offset: 1 });
  assert(env.status === 'ok', `${env.status} ${env.error?.message || ''}`);
  assert(typeof env.data.planned === 'number' && Array.isArray(env.data.not_done), JSON.stringify(env.data).slice(0, 120));
  assert(env.data.done + env.data.not_done.length === env.data.planned, 'the numbers do not add up');
});

console.log('\nthe brief');
await check('the brief composes the day from the stores, with the first free slot', async () => {
  const env = await call('build_daily_brief', { slot_minutes: 30 });
  assert(env.status === 'ok', `${env.status} ${env.error?.message || ''}`);
  for (const k of ['date', 'calendar', 'tasks_due_today', 'tasks_overdue', 'money_due', 'waiting_on_a_reply']) {
    assert(env.data[k] !== undefined, `no ${k} in the brief`);
  }
  assert(env.data.caveat, 'the brief names no limits');
  assert(env.source && env.timestamp, 'no source or timestamp');
});

console.log('\nthe leaves');
await check('time carries the Google leaves and refuses without a token', async () => {
  for (const n of ['google_read', 'google_write', 'zapier_action', 'fetch_page']) assert(tool(n), `${n} is missing`);
  const env = await call('google_read', { op: 'calendar_list' }).catch((e) => ({ error: { code: e.code, message: e.message } }));
  assert(env.error?.code === 'NOT_CONFIGURED', env.error?.code);
  assert(/GOOGLE_ACCESS_TOKEN/.test(env.error.message), env.error.message);
});

console.log('\nthe time rules');
let eight = null;
await check('the 8am rule proposes a slot for a task due today', async () => {
  const today = ymd(new Date());
  store.addTask({ title: 'Pay the electricity bill', due: today, plannedOn: today });
  const at = new Date();
  at.setHours(8, 0, 0, 0);
  const runner = createRunner({ vertical: 'time', now: () => at, dryRun: false, log: () => {} });
  eight = await runner.tick();
  const fired = eight.find((r) => r.rule_id === 'time-task-no-block');
  assert(fired, eight.map((o) => o.rule_id).join(','));
  assert(['noticed', 'nothing_to_do'].includes(fired.outcome), `${fired.outcome}: ${fired.detail}`);
  if (fired.outcome === 'noticed') assert(/\d\d:\d\d/.test(fired.detail), fired.detail);
});

await check('the 7am rule summarises the day without writing anything', async () => {
  const events = all('SELECT count(*) AS n FROM tim_events')[0].n;
  const at = new Date();
  at.setHours(7, 0, 0, 0);
  const runner = createRunner({ vertical: 'time', now: () => at, dryRun: false, log: () => {} });
  const out = await runner.tick();
  const fired = out.find((r) => r.rule_id === 'time-7am-brief');
  assert(fired, out.map((o) => o.rule_id).join(','));
  assert(['summarised', 'nothing_to_do'].includes(fired.outcome), `${fired.outcome}: ${fired.detail}`);
  assert(all('SELECT count(*) AS n FROM tim_events')[0].n === events, 'the brief wrote to the calendar');
});

await check('the leave-by rule says its travel time is assumed, not measured', async () => {
  // The same 45-minute gap as before, against a fixed clock: a meeting seeded from
  // the wall clock landed on tomorrow's rows after 23:15 and made this test flap.
  store.addEvent({ summary: 'Supplier meeting', startAt: '2026-12-12T14:45', endAt: '2026-12-12T15:30', location: 'Sector 21 market' });
  const { runRule } = await import('../src/shared/rules.mjs');
  const out = await runRule('time-leave-by', { args: { now: '2026-12-12T14:00:00' } });
  assert(out.outcome === 'noticed', `${out.outcome}: ${out.detail}`);
  assert(/assumed, not measured/.test(out.detail || ''), out.detail);
});

// Fixed clock, fixed rows: this holds at any hour of the day, which the test above
// does not, because a meeting 45 minutes away crosses midnight on its own after 23:15.
await check('the leave-by rule still sees a meeting that starts after midnight', async () => {
  store.addEvent({ summary: 'Midnight supplier call', startAt: '2026-12-13T00:10', endAt: '2026-12-13T00:40', location: 'Sector 21 market' });
  const { runRule } = await import('../src/shared/rules.mjs');
  const out = await runRule('time-leave-by', { args: { now: '2026-12-12T23:40:00' } });
  assert(out.outcome === 'noticed', `${out.outcome}: ${out.detail}`);
  assert(/Midnight supplier call/.test(out.detail || ''), out.detail);
  assert(/assumed, not measured/.test(out.detail || ''), out.detail);
  const quiet = await runRule('time-leave-by', { args: { now: '2027-06-01T10:00:00' } });
  assert(quiet.outcome === 'nothing_to_do', `${quiet.outcome}: ${quiet.detail}`);
});

console.log('\nthe guardrails');
await check('nothing in the time tree is a stub or partial', async () => {
  const bad = V.tools.filter((t) => t.built !== 'real').map((t) => `${t.name}:${t.built}`);
  assert(bad.length === 0, bad.join(', '));
});

await check('every acting tool in time stops at the gate', async () => {
  for (const t of V.tools.filter((x) => String(x.scope).includes('A'))) {
    assert(typeof t.approvalSpec === 'function', `${t.name} can act with no approval step`);
  }
});

await check('every time result carries a source and a timestamp', async () => {
  const env = await call('read_task_list', {});
  assert(env.source && env.timestamp, JSON.stringify({ s: env.source, t: env.timestamp }));
});

console.log(`\n${pass} passed, ${fail} failed\n`);
process.exit(fail ? 1 : 0);
