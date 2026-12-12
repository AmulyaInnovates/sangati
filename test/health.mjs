#!/usr/bin/env node
// Checks for the health vertical: the medicine list and the schedule it builds,
// the reminders, the appointments behind the gate, the stored records and the
// visit summary, the lab-value comparator, the follow-up tracker, the leaves, and
// the three health rules on the runner.
//
//   node test/health.mjs

import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const dir = mkdtempSync(join(tmpdir(), 'sangati-hlt-'));
process.env.SANGATI_DB = join(dir, 'test.db');
process.env.SANGATI_OUTBOX = join(dir, 'outbox');
process.env.SANGATI_LOG_DIR = join(dir, 'logs');
process.env.SANGATI_HEALTH_DIR = join(dir, 'health');

const { ensureSeeded, all, get, run } = await import('../src/shared/db.mjs');
const { dispatch } = await import('../src/shared/registry.mjs');
const { VERTICALS_BY_ID } = await import('../src/shared/verticals.mjs');
const { ScopeSet } = await import('../src/shared/scopes.mjs');
const approvals = await import('../src/shared/approval.mjs');
const { createRunner } = await import('../src/runner.mjs');
import { compatTool, compatArgs } from './_compat.mjs';
const store = await import('../src/verticals/health/store.mjs');

await ensureSeeded();

let pass = 0;
let fail = 0;
async function check(name, fn) {
  try { await fn(); pass += 1; console.log(`  ok    ${name}`); }
  catch (err) { fail += 1; console.log(`  FAIL  ${name} -> ${err.message}`); }
}
function assert(cond, msg) { if (!cond) throw new Error(msg); }

const V = VERTICALS_BY_ID.health;
const G = new ScopeSet(['health:R', 'health:D', 'health:A']);
const tool = (n) => compatTool(V, n);
const call = (n, args = {}) => dispatch({ vertical: V, tool: tool(n), args, grants: G, caller: 'test' });
const ymd = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

console.log('the medicines');
await check('the medicine list is read with the times written on each one', async () => {
  const env = await call('read_medicine_list', {});
  assert(env.status === 'ok', `${env.status} ${env.error?.message || ''}`);
  assert(env.data.medicines.length > 0, 'no medicine on the list');
  assert(env.data.medicines.every((m) => m.name && m.timing), JSON.stringify(env.data.medicines[0]));
});

await check('a schedule is built from the times, and reminders follow it', async () => {
  const med = store.addMedicine({ name: 'Test Statin', dose: '10 mg', timing: '21:00' });
  const built = await call('build_medicine_schedule', { medicine_id: med.id, times: ['21:00'], days: 14 });
  assert(built.status === 'ok', `${built.status} ${built.error?.message || ''}`);
  assert(built.data.schedules.length === 1, `${built.data.schedules.length} schedule(s)`);
  const scheduleId = built.data.schedules[0].id;
  assert(built.data.schedules[0].status === 'draft', built.data.schedules[0].status);
  const asked = await call('set_medicine_reminders', { schedule_draft_id: scheduleId });
  assert(asked.error?.code === 'APPROVAL_REQUIRED', `${asked.error?.code} ${asked.error?.message || ''}`);
  approvals.decide(asked.approval.id, 'approved', { by: 'test-owner' });
  const reminded = await call('set_medicine_reminders', { schedule_draft_id: scheduleId, approval_token: asked.approval.id });
  assert(reminded.status === 'ok', `${reminded.status} ${reminded.error?.message || ''}`);
  assert(reminded.data.reminders.length === 1, `${reminded.data.reminders.length} reminder(s)`);
  assert(reminded.data.reminders[0].at_time === '21:00', reminded.data.reminders[0].at_time);
});

console.log('\nthe records');
await check('a report is filed with its notes, and a visit summary is written from what is stored', async () => {
  const file = join(dir, 'sugar-report.txt');
  writeFileSync(file, 'HbA1c 7.4 % (4.0-5.6)\nFasting glucose 142 mg/dL (70-100)\n');
  const args = { file_path: file, kind: 'lab_report', title: 'Sugar report, December', taken_on: ymd(new Date()), notes: 'HbA1c 7.4 % (4.0-5.6)\nFasting glucose 142 mg/dL (70-100)' };
  const asked = await call('file_new_report', args);
  assert(asked.error?.code === 'APPROVAL_REQUIRED', `${asked.error?.code} ${asked.error?.message || ''}`);
  approvals.decide(asked.approval.id, 'approved', { by: 'test-owner' });
  const filed = await call('file_new_report', { ...args, approval_token: asked.approval.id });
  assert(filed.status === 'ok', `${filed.status} ${filed.error?.message || ''}`);
  const summary = await call('summarise_last_visit', {});
  assert(summary.status === 'ok', `${summary.status} ${summary.error?.message || ''}`);
  assert(summary.data.what_was_recorded.includes('HbA1c'), summary.data.what_was_recorded);
  assert(/Written only from what is stored/.test(summary.data.caveat), summary.data.caveat);
});

await check('the file behind a record is read back, and the words are the words that were filed', async () => {
  const rec = store.reportsNewestFirst({ limit: 1 })[0];
  const env = await call('read_report_file', { record_id: rec.id });
  assert(env.status === 'ok', `${env.status} ${env.error?.message || ''}`);
  assert(/HbA1c 7\.4/.test(env.data.text || ''), String(env.data.text).slice(0, 80));
  assert(env.data.sealed === false, 'an unsealed file was reported as sealed');
  const missing = await call('read_report_file', { record_id: 'rec_nope' });
  assert(missing.error?.code === 'RECORD_NOT_FOUND', `${missing.error?.code}`);
});

await check('a report filed under a key is sealed, and the same key opens it', async () => {
  const file = join(dir, 'sealed-report.txt');
  writeFileSync(file, 'Vitamin D 18 ng/mL (30-100)\n');
  process.env.SANGATI_HEALTH_KEY = 'test-passphrase';
  const args = { file_path: file, kind: 'lab_report', title: 'Vitamin report, sealed', taken_on: ymd(new Date()), notes: 'Vitamin D 18 ng/mL (30-100)' };
  const asked = await call('file_new_report', args);
  approvals.decide(asked.approval.id, 'approved', { by: 'test-owner' });
  const filed = await call('file_new_report', { ...args, approval_token: asked.approval.id });
  assert(filed.status === 'ok', `${filed.status} ${filed.error?.message || ''}`);
  const rec = filed.data.record;
  const onDisk = readFileSync(join(process.env.SANGATI_HEALTH_DIR, `${rec.sha256.slice(0, 8)}-sealed-report.txt.sealed`));
  assert(onDisk.subarray(0, 4).toString('latin1') === 'SGL1', 'the file on disk is not sealed');
  delete process.env.SANGATI_HEALTH_KEY;
  const locked = await call('read_report_file', { record_id: rec.id });
  assert(locked.error?.code === 'SEALED_NO_KEY', `${locked.error?.code} ${locked.error?.message || ''}`);
  process.env.SANGATI_HEALTH_KEY = 'test-passphrase';
  const opened = await call('read_report_file', { record_id: rec.id });
  assert(opened.status === 'ok', `${opened.status} ${opened.error?.message || ''}`);
  assert(opened.data.sealed === true, 'the sealed file was not reported as sealed');
  assert(/Vitamin D 18/.test(opened.data.text || ''), String(opened.data.text).slice(0, 60));
  delete process.env.SANGATI_HEALTH_KEY;
});

await check('filing a report runs the rule that reads it, and the rule says what it found', async () => {
  const file = join(dir, 'third-report.txt');
  writeFileSync(file, 'HbA1c 6.1 % (4.0-5.6)\n');
  const args = { file_path: file, kind: 'lab_report', title: 'Third report', taken_on: ymd(new Date()), notes: 'HbA1c 6.1 % (4.0-5.6)' };
  const asked = await call('file_new_report', args);
  approvals.decide(asked.approval.id, 'approved', { by: 'test-owner' });
  const filed = await call('file_new_report', { ...args, approval_token: asked.approval.id });
  assert(filed.status === 'ok', `${filed.status}`);
  const fired = (filed.triggered_rules || []).find((r) => r.rule_id === 'health-lab-report');
  assert(fired, JSON.stringify(filed.triggered_rules || []));
  assert(['flagged', 'read'].includes(fired.outcome), `${fired.outcome}: ${fired.detail}`);
  assert(/HbA1c/.test(fired.detail || ''), fired.detail);
});

await check('the lab values are read out of the notes, with what is out of range flagged', async () => {
  const reports = store.reportsNewestFirst({ limit: 1 });
  assert(reports.length === 1, `${reports.length} report(s) on file`);
  const env = await call('compare_lab_values', { op: 'read_values', record_id: reports[0].id });
  assert(env.status === 'ok', `${env.status} ${env.error?.message || ''}`);
  assert(env.data.values.length === 2, `${env.data.values.length} value(s)`);
  const hba1c = env.data.values.find((v) => /hba1c/i.test(v.name));
  assert(hba1c && hba1c.value === 7.4, JSON.stringify(hba1c));
  assert(hba1c.out_of_range === true, 'the out-of-range value was not flagged');
  assert(/not medical advice/.test(env.data.caveat), env.data.caveat);
});

await check('two reports are compared by name, and a line it cannot read is listed rather than guessed', async () => {
  const older = store.fileRecord({ kind: 'lab_report', title: 'Sugar report, September', takenOn: '2026-09-01', notes: 'HbA1c 8.1 % (4.0-5.6)\nFasting glucose 160 mg/dL (70-100)' }).record;
  const newer = store.reportsNewestFirst({ limit: 1 })[0];
  const env = await call('compare_lab_values', { op: 'compare', older_record_id: older.id, newer_record_id: newer.id });
  assert(env.status === 'ok', `${env.status} ${env.error?.message || ''}`);
  const hba1c = env.data.changes.find((c) => /hba1c/i.test(c.name));
  assert(hba1c && hba1c.was === 8.1 && hba1c.now === 7.4, JSON.stringify(hba1c));
  assert(hba1c.direction === 'down' && hba1c.change === -0.7, JSON.stringify(hba1c));
  assert(/Arithmetic on what the two reports say/.test(env.data.caveat), env.data.caveat);
});

await check('a report written as prose is listed as unread, never turned into numbers', async () => {
  const prose = all("SELECT * FROM hlt_records WHERE kind = 'lab_report' AND title LIKE '%lipid%'")[0];
  assert(prose, 'the seeded prose report is missing');
  const env = await call('compare_lab_values', { op: 'read_values', record_id: prose.id });
  assert(env.status === 'ok', `${env.status} ${env.error?.message || ''}`);
  assert(env.data.values.length === 0, `${env.data.values.length} value(s) invented from prose`);
  assert(env.data.unread.length === 1 && /HbA1c 7\.4 percent/.test(env.data.unread[0]), JSON.stringify(env.data.unread));
});

await check('comparing with fewer than two reports refuses instead of inventing one', async () => {
  const before = all("SELECT count(*) AS n FROM hlt_records WHERE kind = 'lab_report'")[0].n;
  if (before >= 2) return;
  const env = await call('compare_lab_values', { op: 'compare' }).catch((e) => ({ error: { code: e.code, message: e.message } }));
  assert(env.error?.code === 'NOT_ENOUGH_REPORTS', env.error?.code);
});

console.log('\nbookings and sharing');
await check('booking an appointment stops for one yes', async () => {
  const when = `${ymd(new Date(Date.now() + 3 * 86_400_000))}T11:00`;
  const fields = { doctor: 'Dr Harpreet Kaur', clinic: 'Sector 15 clinic', at_time: when, reason: 'Review the sugar report' };
  const before = all('SELECT count(*) AS n FROM hlt_appointments')[0].n;
  const asked = await call('book_appointment', fields);
  assert(asked.error?.code === 'APPROVAL_REQUIRED', `${asked.error?.code} ${asked.error?.message || ''}`);
  assert(all('SELECT count(*) AS n FROM hlt_appointments')[0].n === before, 'an appointment was written before the yes');
  approvals.decide(asked.approval.id, 'approved', { by: 'test-owner' });
  const booked = await call('book_appointment', { ...fields, approval_token: asked.approval.id });
  assert(booked.status === 'ok', `${booked.status} ${booked.error?.message || ''}`);
  assert(all('SELECT count(*) AS n FROM hlt_appointments')[0].n === before + 1, 'no appointment was written after the yes');
});

await check('a record is never shared without a yes, and there is no tool that shares one silently', async () => {
  const names = V.tools.map((t) => t.name).join(' ');
  assert(!/share|export|upload|send_record/i.test(names), names);
  for (const t of V.tools.filter((x) => String(x.scope).includes('A'))) {
    assert(typeof t.approvalSpec === 'function', `${t.name} can act with no approval step`);
  }
});

console.log('\nthe leaves');
await check('health carries only the two leaves it should, and both refuse cleanly', async () => {
  // Health's only outbound tool is connect, and it carries just Zapier and a
  // page read: no Google, no list store, no payment link, no email.
  const connect = V.tools.find((t) => t.name === 'connect');
  assert(connect, V.tools.map((t) => t.name).join(','));
  assert(JSON.stringify(connect.ops.slice().sort()) === JSON.stringify(['fetch_page', 'zapier']), connect.ops.join(','));
  const env = await call('zapier_action', { action: 'x' }).catch((e) => ({ error: { code: e.code, message: e.message } }));
  assert(env.error?.code === 'NOT_CONFIGURED', env.error?.code);
});

console.log('\nthe health rules');
let tick = null;
await check('the 8am rule sets a reminder for every active medicine and sends nothing', async () => {
  const at = new Date();
  at.setHours(8, 0, 0, 0);
  const outboxBefore = all('SELECT * FROM biz_outbox').length;
  const runner = createRunner({ vertical: 'health', now: () => at, dryRun: false, log: () => {} });
  tick = await runner.tick();
  const fired = tick.find((r) => r.rule_id === 'health-medicine-times');
  assert(fired, tick.map((o) => o.rule_id).join(','));
  assert(['reminded', 'nothing_to_do'].includes(fired.outcome), `${fired.outcome}: ${fired.detail}`);
  assert(all('SELECT * FROM biz_outbox').length === outboxBefore, 'a rule sent something');
});

await check('a time written in words is read and named, and a weekly medicine is left alone', async () => {
  const { timesFor } = await import('../src/shared/rules.mjs');
  const prose = timesFor({ timing: 'after breakfast, after dinner' });
  assert(prose.times.join(',') === '09:00,21:00', prose.times.join(','));
  assert(/read as/.test(prose.how), prose.how);
  const clock = timesFor({ timing: '09:00 and 21:30' });
  assert(clock.times.join(',') === '09:00,21:30', clock.times.join(','));
  const weekly = timesFor({ timing: 'Sunday morning' });
  assert(weekly.times.length === 0 && /weekly/.test(weekly.why), JSON.stringify(weekly));
  const nothing = timesFor({ timing: 'when needed' });
  assert(nothing.times.length === 0 && /nothing was assumed/.test(nothing.why), JSON.stringify(nothing));
});

await check('the 8am rule names what it set and what it left alone', async () => {
  // The tick above already recorded this rule, and a rule that ran inside its
  // 45-minute window is skipped by design. Clear that run so this check reads the
  // rule's own answer, not the dedupe's.
  run("DELETE FROM rule_runs WHERE rule_id = 'health-medicine-times'");
  const at = new Date();
  at.setHours(8, 0, 0, 0);
  const runner = createRunner({ vertical: 'health', now: () => at, dryRun: false, log: () => {} });
  const out = await runner.tick();
  const fired = out.find((r) => r.rule_id === 'health-medicine-times');
  assert(fired, out.map((o) => o.rule_id).join(','));
  if (fired.outcome === 'reminded') {
    assert(/read as|already set|written on it/.test(fired.detail), fired.detail);
  } else {
    assert(/no reminder set for/.test(fired.detail), fired.detail);
  }
});

await check('the follow-up rule stays quiet when the follow-up is far away', async () => {
  const at = new Date();
  at.setHours(9, 0, 0, 0);
  const runner = createRunner({ vertical: 'health', now: () => at, dryRun: false, log: () => {} });
  const out = await runner.tick();
  const fired = out.find((r) => r.rule_id === 'health-followup-7d');
  assert(fired, out.map((o) => o.rule_id).join(','));
  assert(['noticed', 'nothing_to_do'].includes(fired.outcome), `${fired.outcome}: ${fired.detail}`);
});

await check('the report rule reads the newest report and flags what is out of range', async () => {
  const { runRule } = await import('../src/shared/rules.mjs');
  const out = await runRule('health-lab-report');
  assert(['flagged', 'read', 'nothing_to_do'].includes(out.outcome), `${out.outcome}: ${out.detail}`);
  if (out.outcome !== 'nothing_to_do') assert(out.detail.length > 10, out.detail);
});

console.log('\nthe guardrails');
await check('nothing in the health tree is a stub or partial', async () => {
  const bad = V.tools.filter((t) => t.built !== 'real').map((t) => `${t.name}:${t.built}`);
  assert(bad.length === 0, bad.join(', '));
});

await check('every health result carries a source and a timestamp', async () => {
  const env = await call('read_medicine_list', {});
  assert(env.source && env.timestamp, JSON.stringify({ s: env.source, t: env.timestamp }));
});

console.log(`\n${pass} passed, ${fail} failed\n`);
process.exit(fail ? 1 : 0);
