#!/usr/bin/env node
// The two files a parent asks for by name: how the term is going, and a plan for
// the days before an exam. Each one has to be a file that opens, and every figure
// in it has to be a mark that was recorded. A subject with one mark must come back
// with no trend, and the plan must use the topics the syllabus names.
//
//   node test/education-reports.mjs

import { mkdtempSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const dir = mkdtempSync(join(tmpdir(), 'sangati-edu-reports-'));
process.env.SANGATI_DB = join(dir, 'test.db');
process.env.SANGATI_OUTBOX = join(dir, 'outbox');
process.env.SANGATI_LOG_DIR = join(dir, 'logs');
process.env.SANGATI_DOC_DIR = join(dir, 'documents');
process.env.SANGATI_ROOT = dir;

const { ensureSeeded } = await import('../src/shared/db.mjs');
const { dispatch } = await import('../src/shared/registry.mjs');
const { VERTICALS_BY_ID } = await import('../src/shared/verticals.mjs');
const { ScopeSet } = await import('../src/shared/scopes.mjs');
const approvals = await import('../src/shared/approval.mjs');
const { docDir } = await import('../src/shared/doc-dir.mjs');
const { ymd, addDays } = await import('../src/shared/time.mjs');

await ensureSeeded();

let pass = 0;
let fail = 0;
async function check(name, fn) {
  try { await fn(); pass += 1; console.log(`  ok    ${name}`); }
  catch (err) { fail += 1; console.log(`  FAIL  ${name} -> ${err.message}`); }
}
const assert = (cond, msg) => { if (!cond) throw new Error(msg || 'assertion failed'); };

const V = VERTICALS_BY_ID.education;
const G = new ScopeSet(['education:R', 'education:D', 'education:A']);
const tool = (n) => V.tools.find((t) => t.name === n);
const call = (n, args = {}) => dispatch({ vertical: V, tool: tool(n), args, grants: G, caller: 'test' });
const reports = (op, args = {}) => call('reports', { op, ...args });

// A write stops for one yes, the way the rest of the suite does it.
async function write(name, args) {
  let env = await call(name, args);
  if (env.error?.code === 'APPROVAL_REQUIRED') {
    approvals.decide(env.approval.id, 'approved', { by: 'test-owner' });
    env = await call(name, { ...args, approval_token: env.approval.id });
  }
  return env;
}
async function writeReport(op, args) {
  let env = await reports(op, args);
  if (env.error?.code === 'APPROVAL_REQUIRED') {
    approvals.decide(env.approval.id, 'approved', { by: 'test-owner' });
    env = await reports(op, { ...args, approval_token: env.approval.id });
  }
  return env;
}

const textOf = (env) => execFileSync('pdftotext', [join(docDir(), env.data.filed.file), '-'], { encoding: 'utf8' });

console.log('\nthe two education reports');

// Marks on file: Physics has three (a direction), Chemistry has one (no direction).
for (const [subject, scored, outOf, title, when] of [
  ['Physics', 60, 100, 'Unit test 1', ymd(addDays(-40))],
  ['Physics', 70, 100, 'Unit test 2', ymd(addDays(-20))],
  ['Physics', 80, 100, 'Unit test 3', ymd(addDays(-5))],
  ['Chemistry', 45, 50, 'Unit test 1', ymd(addDays(-5))],
]) {
  const env = await write('papers', { op: 'mark', subject, scored, out_of: outOf, title, on_date: when });
  assert(env.status === 'ok', `recording ${subject} ${scored}: ${env.error?.code || ''} ${env.error?.message || ''}`);
}

await check('the progress report is a file, and every figure in it is a mark that was recorded', async () => {
  const env = await writeReport('progress', {});
  assert(env.status === 'ok', `${env.status} ${env.error?.code || ''} ${env.error?.message || ''}`);
  assert(env.data.subjects === 2, `${env.data.subjects} subject(s)`);
  assert(env.data.marks === 4, `${env.data.marks} mark(s)`);
  const text = textOf(env);
  assert(/Physics/.test(text), 'Physics is missing from the report');
  assert(/70%/.test(text), 'the Physics average of 70% is missing');
  assert(/80% \/ 60%/.test(text), 'the best and worst Physics marks are missing');
  assert(/Chemistry/.test(text), 'Chemistry is missing from the report');
  assert(/90%/.test(text), 'the Chemistry average of 90% is missing');
});

await check('a subject with one mark is shown with no direction, and the report says why', async () => {
  const env = await writeReport('progress', { subject: 'Chemistry' });
  assert(env.status === 'ok', `${env.status} ${env.error?.code || ''} ${env.error?.message || ''}`);
  const text = textOf(env);
  assert(/one mark, no direction yet/.test(text), 'the single-mark subject was given a direction');
  assert(/one mark is not a direction/.test(text), 'the report does not say why there is no trend');
});

await check('a subject with no marks refuses and makes nothing', async () => {
  const env = await reports('progress', { subject: 'Hindi' });
  assert(env.error?.code === 'NO_MARKS', `${env.status} ${env.error?.code || ''}`);
  assert(!env.data, 'a report came back for a subject with no marks');
});

const exam = await write('exams', { op: 'add', subject: 'Physics', on: ymd(addDays(10)), title: 'Physics half-yearly' });
const syllabus = await write('syllabus', {
  op: 'add', subject: 'Physics', class_name: 'Class 10', title: 'Physics syllabus',
  text: 'Unit 1 Kinematics. Unit 2 Laws of Motion. Unit 3 Work Energy Power. Unit 4 Thermodynamics.',
  topics: ['Kinematics', 'Laws of Motion', 'Work Energy Power', 'Thermodynamics'],
});
assert(exam.status === 'ok' && syllabus.status === 'ok', `fixtures: ${exam.error?.code || ''} ${syllabus.error?.code || ''}`);

await check('the revision plan puts the syllabus topics on the days left, as a file that opens', async () => {
  const examId = exam.data.exam?.id || exam.data.id;
  const env = await writeReport('plan_file', { exam_id: examId });
  assert(env.status === 'ok', `${env.status} ${env.error?.code || ''} ${env.error?.message || ''}`);
  assert(env.data.topics === 4, `${env.data.topics} topic(s)`);
  assert(env.data.days === 4, `${env.data.days} day(s) carry a topic`);
  assert(/10 day\(s\) left/.test(textOf(env)), 'the plan does not say how many days are left');
  const text = textOf(env);
  for (const t of ['Kinematics', 'Laws of Motion', 'Work Energy Power', 'Thermodynamics']) {
    assert(text.includes(t), `${t} is missing from the plan`);
  }
  assert(/Physics half-yearly|Revision plan/.test(text), 'the plan does not name what it is for');
  // The last topic has to land near the exam, not all four on the first four days.
  const last = textOf(env).match(/(\d{4}-\d{2}-\d{2})\s+Thermodynamics/);
  assert(last, 'the last topic is not on a dated day of its own');
  assert(last[1] === ymd(addDays(9)), `the last topic is on ${last[1]}, not the day before the exam`);
});

await check('a plan for an exam that is not on file refuses and makes nothing', async () => {
  const env = await reports('plan_file', { exam_id: 'exam-nope' });
  assert(env.error?.code === 'NO_EXAM', `${env.status} ${env.error?.code || ''}`);
  assert(!env.data, 'a plan came back for an exam that is not on file');
});

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
