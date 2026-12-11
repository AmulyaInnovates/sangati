#!/usr/bin/env node
// The deeper half of health, called for real: a family member added and kept
// apart, a symptom logged and read back as a pattern, a dose logged and counted
// against the schedule, one analyte followed across every report, a vaccine due,
// a claim logged and moved on, and the visit brief that pulls it together.
//
//   node test/health-deep.mjs

import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const dir = mkdtempSync(join(tmpdir(), 'sangati-hltdeep-'));
process.env.SANGATI_DB = join(dir, 'test.db');
process.env.SANGATI_OUTBOX = join(dir, 'outbox');
process.env.SANGATI_LOG_DIR = join(dir, 'logs');
process.env.SANGATI_HEALTH_DIR = join(dir, 'health');

const { ensureSeeded, all, get } = await import('../src/shared/db.mjs');
const { dispatch } = await import('../src/shared/registry.mjs');
const { VERTICALS_BY_ID } = await import('../src/shared/verticals.mjs');
const { ScopeSet } = await import('../src/shared/scopes.mjs');
import { compatTool, compatArgs } from './_compat.mjs';
const approvals = await import('../src/shared/approval.mjs');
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

// An A tool: it must stop, write nothing, then write once with the yes.
async function gated(name, args) {
  const before = JSON.stringify({ s: all('SELECT count(*) AS n FROM hlt_symptoms'), d: all('SELECT count(*) AS n FROM hlt_doses'), v: all('SELECT count(*) AS n FROM hlt_vaccines'), c: all('SELECT count(*) AS n FROM hlt_claims'), m: all('SELECT count(*) AS n FROM hlt_members') });
  const asked = await call(name, args);
  assert(asked.error?.code === 'APPROVAL_REQUIRED', `${name}: ${asked.error?.code} ${asked.error?.message || ''}`);
  const mid = JSON.stringify({ s: all('SELECT count(*) AS n FROM hlt_symptoms'), d: all('SELECT count(*) AS n FROM hlt_doses'), v: all('SELECT count(*) AS n FROM hlt_vaccines'), c: all('SELECT count(*) AS n FROM hlt_claims'), m: all('SELECT count(*) AS n FROM hlt_members') });
  assert(mid === before, `${name} wrote something before the yes`);
  approvals.decide(asked.approval.id, 'approved', { by: 'test-owner' });
  const done = await call(name, { ...args, approval_token: asked.approval.id });
  assert(done.status === 'ok', `${name}: ${done.status} ${done.error?.message || ''}`);
  return done;
}

console.log('the family');
await check('a family member is added behind the gate, and their rows stay theirs', async () => {
  const env = await gated('add_family_member', { name: 'Meera', relation: 'wife', dob: '1999-04-02', blood_group: 'A+' });
  assert(env.data.member.name === 'Meera', env.data.member.name);
  const list = await call('read_family_members', {});
  assert(list.status === 'ok', list.status);
  const names = list.data.members.map((m) => m.name);
  assert(names.includes('Meera') && names.includes('Aarav'), names.join(','));
  const aarav = list.data.members.find((m) => m.name === 'Aarav');
  assert(aarav.symptoms === 2, `Aarav has ${aarav.symptoms} symptom(s)`);
  assert(aarav.vaccines === 2, `Aarav has ${aarav.vaccines} vaccine(s)`);
  const owner = list.data.owner;
  assert(owner.symptoms === 3, `the owner has ${owner.symptoms} symptom(s)`);
});

await check('a person asked for and not on file is an error, not the owner\'s records', async () => {
  const env = await call('read_symptom_pattern', { member: 'Nobody' });
  assert(env.error?.code === 'MEMBER_NOT_FOUND', env.error?.code);
});

console.log('\nwhat was felt');
await check('a symptom is logged for one person behind the gate', async () => {
  const env = await gated('log_symptom', { symptom: 'chest tightness', severity: 8, member: 'Meera', notes: 'After climbing the stairs.' });
  assert(env.data.symptom.member_id === 'mem_meera' || /^mem_/.test(env.data.symptom.member_id), String(env.data.symptom.member_id));
  assert(env.data.symptom.severity === 8, String(env.data.symptom.severity));
});

await check('the pattern counts the repeats, and the owner\'s symptoms do not leak into a member\'s', async () => {
  const owner = await call('read_symptom_pattern', { days: 90 });
  assert(owner.status === 'ok', owner.status);
  const headache = owner.data.patterns.find((p) => /headache/.test(p.symptom));
  assert(headache && headache.times === 3, JSON.stringify(headache));
  assert(headache.severity_highest === 6, String(headache.severity_highest));
  assert(headache.recurring === true, 'three headaches over a month were not called recurring');
  assert(!owner.data.patterns.some((p) => /fever/.test(p.symptom)), 'a child\'s fever showed up in the owner\'s pattern');
  const aarav = await call('read_symptom_pattern', { member: 'Aarav', days: 90 });
  const fever = aarav.data.patterns.find((p) => /fever/.test(p.symptom));
  assert(fever && fever.times === 2, JSON.stringify(fever));
  assert(/not a diagnosis/.test(aarav.data.caveat), aarav.data.caveat);
});

console.log('\nwhat was taken');
await check('a dose is logged behind the gate, and only for a medicine on the list', async () => {
  await gated('log_medicine_dose', { medicine: 'Metformin', status: 'taken', at_time: '09:00' });
  const env = await call('log_medicine_dose', { medicine: 'Unobtainium', status: 'taken' });
  assert(env.error?.code === 'MEDICINE_NOT_FOUND', env.error?.code);
});

await check('adherence counts expected doses against what was logged, and names the gap', async () => {
  const env = await call('read_adherence', { days: 30 });
  assert(env.status === 'ok', env.status);
  const met = env.data.medicines.find((m) => /Metformin/.test(m.medicine));
  assert(met, JSON.stringify(env.data.medicines.map((m) => m.medicine)));
  assert(met.times_a_day.length === 2, JSON.stringify(met.times_a_day));
  assert(met.expected_doses > 0, 'no doses were expected from the timing');
  assert(met.taken >= 14, `${met.taken} taken`);
  assert(met.skipped === 1, `${met.skipped} skipped`);
  assert(met.missed >= 1, 'the unlogged day was not counted as missed');
  assert(met.adherence_percent !== null && met.adherence_percent < 100, String(met.adherence_percent));
  assert(met.days_with_nothing_logged.length > 0, 'no quiet day was named');
  const weekly = env.data.medicines.find((m) => /Vitamin D/.test(m.medicine));
  assert(weekly && weekly.expected_doses === 0 && /weekly/.test(weekly.expectation_gap || ''), JSON.stringify(weekly));
});

console.log('\nthe numbers over time');
await check('one analyte is followed across every report, oldest to newest', async () => {
  // Two reports with HbA1c, so the trend has more than one point.
  store.fileRecord({ kind: 'lab_report', title: 'Sugar report, June', takenOn: ymd(new Date(Date.now() - 180 * 86_400_000)), notes: 'HbA1c 8.1 % (4.0-5.6)' });
  store.fileRecord({ kind: 'lab_report', title: 'Sugar report, November', takenOn: ymd(new Date(Date.now() - 30 * 86_400_000)), notes: 'HbA1c 7.4 % (4.0-5.6)' });
  const env = await call('read_lab_trend', { name: 'HbA1c' });
  assert(env.status === 'ok', `${env.status} ${env.error?.message || ''}`);
  // The demo book now carries its own HbA1c reports, so the trend has at least
  // these two points and is still oldest first, with the change measured from the
  // first point on file.
  assert(env.data.points >= 2, `${env.data.points} point(s)`);
  assert(env.data.series[0].on < env.data.series[1].on, 'the series is not oldest first');
  assert(typeof env.data.change_since_first === 'number', String(env.data.change_since_first));
  assert(env.data.latest.value === 7.4, String(env.data.latest.value));
  assert(env.data.out_of_range_now === true, 'the latest value is outside its range and was not flagged');
  assert(/not a diagnosis|not medical advice/.test(env.data.reading), env.data.reading);
});

await check('a name that is not on any report lists the names that are, and invents nothing', async () => {
  const env = await call('read_lab_trend', { name: 'Ferritin' });
  assert(env.error?.code === 'NO_SUCH_VALUE', env.error?.code);
  assert(/HbA1c/.test(env.error.message), env.error.message);
});

console.log('\nvaccines and claims');
await check('a vaccine due date is recorded and read back, overdue ones named', async () => {
  await gated('add_vaccination', { vaccine: 'Hepatitis B', dose_no: 2, due_on: ymd(new Date(Date.now() + 10 * 86_400_000)), member: 'Aarav' });
  const env = await call('read_vaccinations_due', { days_ahead: 60, member: 'all' });
  assert(env.status === 'ok', env.status);
  const own = await call('read_vaccinations_due', { days_ahead: 60 });
  assert(!own.data.due.some((v) => /Hepatitis/.test(v.vaccine)), 'a child\'s vaccine showed up in the owner\'s list');
  assert(own.data.due.some((v) => /Influenza/.test(v.vaccine)), 'the owner\'s own overdue vaccine is missing');
  const hep = env.data.due.find((v) => /Hepatitis/.test(v.vaccine));
  assert(hep && hep.days_left === 10, JSON.stringify(hep));
  const flu = env.data.due.find((v) => /Influenza/.test(v.vaccine));
  assert(flu && flu.overdue === true, JSON.stringify(flu));
  assert(env.data.overdue >= 1, String(env.data.overdue));
  assert(/does not carry a national immunisation schedule/.test(env.data.reading), env.data.reading);
});

await check('a claim is logged behind the gate, read as open, and settled with its amount', async () => {
  const logged = await gated('log_insurance_claim', { insurer: 'HDFC Ergo', claimed_paise: 2500000, hospital: 'Fortis', filed_on: ymd(new Date(Date.now() - 40 * 86_400_000)), reference: 'HE-9912' });
  const claimId = logged.data.claim.id;
  const open = await call('read_pending_claims', {});
  assert(open.status === 'ok', open.status);
  const mine = open.data.claims.find((c) => c.id === claimId);
  assert(mine && mine.days_since_filed === 40, JSON.stringify(mine));
  assert(/₹25,000\.00/.test(mine.claimed_display), mine.claimed_display);
  const noAmount = await call('update_claim_status', { claim_id: claimId, status: 'settled' });
  assert(noAmount.error?.code === 'APPROVAL_REQUIRED' || /needs the amount/.test(noAmount.error?.message || ''), `${noAmount.error?.code} ${noAmount.error?.message}`);
  const settled = await gated('update_claim_status', { claim_id: claimId, status: 'settled', settled_paise: 2100000, note: 'Deducted for consumables.' });
  assert(settled.data.claim.status === 'settled', settled.data.claim.status);
  assert(/₹4,000\.00/.test(settled.data.shortfall), settled.data.shortfall);
  const stillOpen = await call('read_pending_claims', {});
  assert(!stillOpen.data.claims.some((c) => c.id === claimId), 'a settled claim is still on the open list');
});

console.log('\nthe visit, prepared');
await check('the brief pulls the window together and names what is missing', async () => {
  const env = await call('prepare_visit', { months: 4 });
  assert(env.status === 'ok', `${env.status} ${env.error?.message || ''}`);
  const d = env.data;
  assert(d.window.from < d.window.to, JSON.stringify(d.window));
  assert(d.symptoms.length >= 1, 'no symptom in the brief');
  assert(d.medicines_running.length >= 2, JSON.stringify(d.medicines_running));
  assert(d.lab_reports.length >= 2, JSON.stringify(d.lab_reports));
  assert(d.out_of_range.some((v) => /HbA1c/.test(v)), JSON.stringify(d.out_of_range));
  assert(d.trends.length >= 1 && d.trends[0].points >= 2, JSON.stringify(d.trends));
  assert(d.adherence.length >= 1, JSON.stringify(d.adherence));
  assert(d.followups.length >= 1, JSON.stringify(d.followups));
  assert(d.vaccines_due.length >= 1, JSON.stringify(d.vaccines_due));
  assert(d.claims_open.length >= 1, JSON.stringify(d.claims_open));
  assert(Array.isArray(d.missing), 'no missing list');
  assert(/None of this is medical advice/.test(d.caveat), d.caveat);
});

await check('a member\'s brief carries only their rows', async () => {
  const env = await call('prepare_visit', { months: 6, member: 'Aarav' });
  assert(env.status === 'ok', env.status);
  assert(env.data.member === 'Aarav', env.data.member);
  assert(!env.data.symptoms.some((s) => /headache/.test(s.symptom)), JSON.stringify(env.data.symptoms.map((s) => s.symptom)));
  assert(env.data.symptoms.some((s) => /fever/.test(s.symptom)), 'the child\'s fever is missing from their own brief');
});

console.log('\nthe newer reads and the stop');
await check('a symptom summary counts what was logged, worst first, and keeps a child apart', async () => {
  const env = await call('read_symptom_summary', { days: 90 });
  assert(env.status === 'ok', `${env.status} ${env.error?.message || ''}`);
  assert(env.data.count >= 2, `only ${env.data.count} entries counted`);
  const times = env.data.symptoms.map((s) => s.times);
  assert(times.every((t, i) => i === 0 || times[i - 1] >= t), `not worst first: ${JSON.stringify(times)}`);
  const fever = env.data.symptoms.find((s) => /fever/i.test(s.symptom));
  assert(fever && fever.times >= 1, JSON.stringify(env.data.symptoms));
  assert(/absent, not zero/.test(env.data.reading), env.data.reading);
  const child = await call('read_symptom_summary', { days: 90, member: 'Aarav' });
  assert(child.status === 'ok', child.status);
  assert(!child.data.symptoms.some((s) => /headache/i.test(s.symptom)), 'the owner\'s headache leaked into the child\'s summary');
});

await check('a medicine is added behind the yes, and the same name twice is refused before it', async () => {
  const env = await gated('add_medicine', { name: 'Vitamin B12 500 mcg', dose: '1 tablet', timing: 'morning', prescriber: 'Dr Harpreet Kaur', started_on: '2026-11-01' });
  const row = env.data.medicine;
  assert(row.name === 'Vitamin B12 500 mcg', row.name);
  assert(row.started_on === '2026-11-01', row.started_on);
  assert(/Nothing was scheduled/.test(env.data.note), env.data.note);
  const open = approvals.pending('health').length;
  const dup = await call('add_medicine', { name: 'vitamin b12 500 mcg', dose: '1 tablet' });
  assert(dup.error?.code === 'MEDICINE_EXISTS', dup.error?.code);
  const badDate = await call('add_medicine', { name: 'Vitamin C', dose: '1 tablet', started_on: '2026-02-30' });
  assert(badDate.error?.code === 'BAD_DATE', badDate.error?.code);
  assert(approvals.pending('health').length === open, 'an approval was minted for a call that could not run');
});

await check('a medicine is stopped behind the yes, and the record keeps what was taken', async () => {
  const before = await call('read_medicine_list', {});
  assert(before.status === 'ok', `${before.status} ${before.error?.message || ''}`);
  const env = await gated('stop_medicine', { medicine: 'Metformin', reason: 'course finished' });
  const row = env.data.medicine;
  assert(row.until_on, 'no stop date was written');
  assert(/course finished/.test(String(row.notes)), row.notes);
  const after = await call('read_medicine_list', {});
  assert(after.data.medicines.some((m) => m.id === row.id), 'the medicine was deleted instead of stopped');
  const still = after.data.medicines.find((m) => m.id === row.id);
  assert(still.until_on === row.until_on, 'the stop date is not on the medicine that stayed');
  const adherence = await call('read_adherence', { days: 30 });
  assert(adherence.status === 'ok', adherence.status);
});

await check('stopping a medicine nobody has refuses before a yes is minted', async () => {
  const open = approvals.pending('health').length;
  const env = await call('stop_medicine', { medicine: 'Unobtainium' });
  assert(env.error?.code === 'NO_MEDICINE', env.error?.code);
  assert(approvals.pending('health').length === open, 'an approval was minted for a medicine that does not exist');
});

console.log('\nthe guardrails');
await check('every new tool is real, and every A tool stops for a yes', async () => {
  const names = ['add_family_member', 'read_family_members', 'log_symptom', 'read_symptom_pattern', 'log_medicine_dose', 'read_adherence', 'read_lab_trend', 'add_vaccination', 'read_vaccinations_due', 'log_insurance_claim', 'read_pending_claims', 'update_claim_status', 'prepare_visit', 'stop_medicine', 'read_symptom_summary', 'add_medicine'];
  for (const n of names) {
    const t = tool(n);
    assert(t, `${n} is not on the health server`);
    assert(t.built === 'real', `${n} is ${t.built}`);
    if (String(t.scope).includes('A')) assert(typeof t.approvalSpec === 'function', `${n} can act with no approval step`);
  }
  assert(V.tools.length === 9, `${V.tools.length} tools on the area`);
});

await check('a family member\'s name is never a way into someone else\'s records', async () => {
  const own = await call('read_stored_record', { kind: 'lab_report' });
  const aarav = await call('read_stored_record', { kind: 'lab_report', member: 'Aarav' });
  assert(own.data.count >= 2, `${own.data.count} owner reports`);
  assert(aarav.data.count === 0, `${aarav.data.count} reports for a child who has none filed`);
});

console.log(`\n${pass} passed, ${fail} failed\n`);
process.exit(fail ? 1 : 0);
