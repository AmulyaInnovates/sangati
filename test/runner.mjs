#!/usr/bin/env node
// Checks for the automation runner. The point of these checks is that a rule
// fires with nobody calling it, that a dry run writes nothing, and that the
// owner's switch wins over the clock.
//
//   node test/runner.mjs

import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const dir = mkdtempSync(join(tmpdir(), 'sangati-runner-'));
process.env.SANGATI_DB = join(dir, 'test.db');
process.env.SANGATI_OUTBOX = join(dir, 'outbox');
process.env.SANGATI_LOG_DIR = join(dir, 'logs');

const { ensureSeeded, all, get } = await import('../src/shared/db.mjs');
const { createRunner, runnerLogTail } = await import('../src/runner.mjs');
const { setRuleEnabled, isRuleEnabled, recentRuns } = await import('../src/shared/rules.mjs');

await ensureSeeded();

let pass = 0;
let fail = 0;
async function check(name, fn) {
  try {
    await fn();
    pass += 1;
    console.log(`  ok    ${name}`);
  } catch (err) {
    fail += 1;
    console.log(`  FAIL  ${name} -> ${err.message}`);
  }
}
function assert(cond, msg) { if (!cond) throw new Error(msg); }
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const at = (iso) => () => new Date(iso);
const drafts = () => all('SELECT * FROM biz_drafts').length;
const runsFor = (id) => all('SELECT * FROM rule_runs WHERE rule_id = ? ORDER BY id DESC', id);

console.log('a rule fires on the clock, not on a call');
const before = drafts();

await check('at 08:00 the runner sees the dues rule is due and records a dry run', async () => {
  const runner = createRunner({ now: at('2026-12-11T08:00:00+05:30'), dryRun: true, log: () => {} });
  const out = await runner.tick();
  const dues = out.find((r) => r.rule_id === 'biz-dues-15d');
  assert(dues, `the dues rule was not seen as due: ${JSON.stringify(out)}`);
  assert(dues.outcome === 'dry_run', `outcome ${dues.outcome}`);
});

await check('a dry run wrote nothing to the shop\'s book', async () => {
  assert(drafts() === before, `${drafts() - before} draft(s) appeared during a dry run`);
});

await check('but it did leave a rule_runs row and a runner log line', async () => {
  const rows = runsFor('biz-dues-15d');
  assert(rows[0]?.outcome === 'dry_run', JSON.stringify(rows[0]));
  const log = runnerLogTail(20);
  assert(log.some((l) => l.kind === 'dry_run' && l.line.includes('biz-dues-15d')), 'no dry-run line in the runner log');
});

await check('at 08:01 the rule that ran at 08:00 is inside its window, so it does not run again', async () => {
  const rowsBefore = runsFor('biz-dues-15d').length;
  const runner = createRunner({ now: at('2026-12-11T08:01:00+05:30'), dryRun: true, log: () => {} });
  const out = await runner.tick();
  assert(!out.some((r) => r.rule_id === 'biz-dues-15d'), `the dues rule ran again at 08:01: ${JSON.stringify(out)}`);
  assert(runsFor('biz-dues-15d').length === rowsBefore, 'a second dues row was written at 08:01');
});

await check('a rule that names its own 15-minute gap fires again on the quarter hour, not before', async () => {
  let clock = new Date('2026-12-11T09:00:00+05:30');
  const runner = createRunner({ now: () => clock, dryRun: true, log: () => {} });
  const first = await runner.tick();
  const ran = (out, id) => out.some((r) => r.rule_id === id && r.outcome !== 'skipped');
  assert(ran(first, 'time-leave-by'), `time-leave-by was not run at 09:00: ${JSON.stringify(first)}`);
  clock = new Date('2026-12-11T09:05:00+05:30');
  const five = await runner.tick();
  assert(!ran(five, 'time-leave-by'), 'it ran again after five minutes');
  clock = new Date('2026-12-11T09:16:00+05:30');
  const sixteen = await runner.tick();
  assert(ran(sixteen, 'time-leave-by'), `it did not run after sixteen minutes: ${JSON.stringify(sixteen)}`);
});

await check('after a restart the last real run still holds the rule back inside its own gap', async () => {
  const { runRule } = await import('../src/shared/rules.mjs');
  await runRule('time-leave-by');
  const real = () => runsFor('time-leave-by').filter((r) => r.outcome !== 'dry_run').length;
  const before = real();
  const soon = new Date(Date.now() + 5 * 60_000).toISOString();
  const runner = createRunner({ now: at(soon), dryRun: false, log: () => {} });
  const out = await runner.tick();
  assert(!out.some((r) => r.rule_id === 'time-leave-by' && r.outcome !== 'skipped'), `it ran again inside its gap: ${JSON.stringify(out)}`);
  assert(real() === before, 'a second run was written inside the gap');
});

await check('in live mode the same tick really drafts the reminders', async () => {
  const runner = createRunner({ now: at('2026-12-11T08:00:00+05:30'), dryRun: false, log: () => {} });
  const out = await runner.tick();
  const dues = out.find((r) => r.rule_id === 'biz-dues-15d');
  assert(dues, 'the rule did not run in live mode');
  assert(dues.outcome === 'drafted', `outcome ${dues.outcome}: ${dues.detail || ''}`);
  assert(drafts() > before, 'no draft was written in live mode');
});

await check('the next morning the same rule writes no second copy of a reminder already waiting', async () => {
  const { runRule } = await import('../src/shared/rules.mjs');
  const waiting = all("SELECT customer_id, body FROM biz_drafts WHERE kind = 'dues_reminder' AND status = 'draft'");
  assert(waiting.length > 0, 'no reminder draft to begin with');
  const before = drafts();
  const out = await runRule('biz-dues-15d');
  assert(out.outcome === 'nothing_to_do', `${out.outcome}: ${out.detail}`);
  assert(/already waiting for a yes/.test(out.detail), out.detail);
  assert(drafts() === before, `${drafts() - before} duplicate draft(s) written`);
  const after = all("SELECT customer_id, body FROM biz_drafts WHERE kind = 'dues_reminder' AND status = 'draft'");
  assert(after.length === waiting.length, `${after.length} waiting, was ${waiting.length}`);
});

await check('when the amounts move, the earlier reminder is replaced, never doubled', async () => {
  const { runRule } = await import('../src/shared/rules.mjs');
  const pending = () => all("SELECT * FROM biz_drafts WHERE kind = 'dues_reminder' AND status = 'draft'");
  const before = pending();
  assert(before.length > 0, 'no reminder waiting to begin with');
  const target = before[0];
  // Pay a little against one of that customer's invoices, so the words must change.
  const inv = get('SELECT * FROM biz_invoices WHERE customer_id = ? ORDER BY amount_paise DESC LIMIT 1', target.customer_id);
  const { recordPayment } = await import('../src/verticals/business/store.mjs');
  recordPayment({ invoiceId: inv.id, amountPaise: 100, mode: 'cash', paidOn: '2026-12-11' });
  const out = await runRule('biz-dues-15d');
  assert(out.outcome === 'drafted', `${out.outcome}: ${out.detail}`);
  assert(/replaced the earlier reminder/.test(out.detail), out.detail);
  const after = pending().filter((d) => d.customer_id === target.customer_id);
  assert(after.length === 1, `${after.length} reminders waiting for that customer`);
  assert(after[0].body !== target.body, 'the waiting reminder still has the old amounts');
  const superseded = get("SELECT * FROM biz_drafts WHERE id = ?", target.id);
  assert(superseded.status === 'superseded', `old draft is ${superseded.status}`);
});

await check('a customer reminded in the last three days is not reminded again', async () => {
  const { runRule } = await import('../src/shared/rules.mjs');
  const draft = get("SELECT * FROM biz_drafts WHERE kind = 'dues_reminder' AND status = 'draft' LIMIT 1");
  assert(draft, 'no reminder waiting');
  const store = await import('../src/verticals/business/store.mjs');
  store.markDraftSent(draft.id, 'sent');
  const out = await runRule('biz-dues-15d');
  assert(/already reminded in the last 3 days/.test(out.detail), `${out.outcome}: ${out.detail}`);
  const again = all("SELECT id FROM biz_drafts WHERE kind = 'dues_reminder' AND status = 'draft' AND customer_id = ?", draft.customer_id);
  assert(again.length === 0, `a new reminder was drafted for a customer just reminded`);
});

await check('the drafted words name the invoice and never say "undefined"', async () => {
  const draft = get("SELECT * FROM biz_drafts WHERE created_by = 'rule:biz-dues-15d' ORDER BY created_at DESC LIMIT 1");
  assert(draft, 'the rule wrote no draft');
  assert(!/undefined|null|NaN/.test(draft.body), `the body has a hole in it: ${draft.body}`);
  assert(/INV-\d+/.test(draft.body), 'the body does not name an invoice');
});

await check('and the audit log names the scheduler as the caller', async () => {
  const row = get("SELECT * FROM audit_log WHERE rule_id = 'biz-dues-15d' ORDER BY rowid DESC LIMIT 1");
  assert(row, 'no audit row for the rule');
  assert(row.caller === 'scheduler', `caller ${row.caller}`);
});

await check('a second tick inside the window does not fire it twice', async () => {
  let clock = '2026-12-11T08:00:00+05:30';
  const runner = createRunner({ now: () => new Date(clock), dryRun: false, log: () => {} });
  await runner.tick();
  const n = drafts();
  clock = '2026-12-11T08:00:30+05:30';
  const out = await runner.tick();
  const dues = out.find((r) => r.rule_id === 'biz-dues-15d');
  assert(dues && dues.outcome === 'skipped', JSON.stringify(dues));
  assert(drafts() === n, 'it drafted a second set');
});

console.log('\nthe owner\'s switch wins over the clock');
await check('a switched-off rule is never run, even when it is due', async () => {
  setRuleEnabled('biz-dues-15d', false);
  assert(isRuleEnabled('biz-dues-15d') === false, 'the switch did not take');
  const n = drafts();
  const runner = createRunner({ now: at('2026-12-12T08:00:00+05:30'), dryRun: false, log: () => {} });
  const out = await runner.tick();
  const dues = out.find((r) => r.rule_id === 'biz-dues-15d');
  assert(dues && dues.outcome === 'switched_off', JSON.stringify(dues));
  assert(drafts() === n, 'a switched-off rule wrote a draft');
  setRuleEnabled('biz-dues-15d', true);
});

console.log('\nthe interval really runs unattended');
await check('a started runner fires the rule by itself, with no call from a test', async () => {
  const n = runsFor('biz-dues-15d').length;
  const runner = createRunner({ now: at('2026-12-13T08:00:00+05:30'), dryRun: true, tickMs: 60, log: () => {} });
  const handle = runner.start();
  await sleep(300);
  handle.stop();
  assert(runner.state.ticks >= 2, `only ${runner.state.ticks} tick(s)`);
  assert(runsFor('biz-dues-15d').length > n, 'the interval never produced a run');
});

await check('every tick and run is on the record for the automation page', async () => {
  const rows = recentRuns(10);
  assert(rows.length > 0, 'no rule_runs rows');
  // The page shows a short tail; this reads enough of the log to find the start
  // and stop lines even when several rules fired after them.
  const log = runnerLogTail(400);
  assert(log.some((l) => l.kind === 'start'), 'no start line');
  assert(log.some((l) => l.kind === 'stop'), 'no stop line');
});

console.log(`\n${pass} passed, ${fail} failed\n`);
process.exit(fail ? 1 : 0);
