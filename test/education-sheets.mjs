#!/usr/bin/env node
// The education sheets: a checklist, a blank log, what is due before an exam, the
// marks as bars, and the whole term on one page. Each one has to open, and each one
// has to carry the rows that are on file and nothing else.
//
//   node test/education-sheets.mjs

import { mkdtempSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const dir = mkdtempSync(join(tmpdir(), 'sangati-edu-sheets-'));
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
async function write(n, args) {
  let env = await call(n, args);
  if (env.error?.code === 'APPROVAL_REQUIRED') {
    approvals.decide(env.approval.id, 'approved', { by: 'test-owner' });
    env = await call(n, { ...args, approval_token: env.approval.id });
  }
  return env;
}
const reports = (op, args = {}) => write('reports', { op, ...args });
const textOf = (env) => execFileSync('pdftotext', [join(docDir(), env.data.filed.file), '-'], { encoding: 'utf8' });

console.log('\nthe education sheets');

for (const [subject, scored, outOf, title, when] of [
  ['Physics', 58, 100, 'Unit test 1', ymd(addDays(-40))],
  ['Physics', 72, 100, 'Unit test 2', ymd(addDays(-20))],
  ['Physics', 84, 100, 'Unit test 3', ymd(addDays(-5))],
  ['Chemistry', 45, 50, 'Unit test 1', ymd(addDays(-5))],
]) {
  const env = await write('papers', { op: 'mark', subject, scored, out_of: outOf, title, on_date: when });
  assert(env.status === 'ok', `recording ${subject}: ${env.error?.code || ''}`);
}

const exam = await write('exams', {
  op: 'add', subject: 'Physics', on: ymd(addDays(12)), title: 'Physics half-yearly',
  work: [{ what: 'finish chapter 4', due_on: ymd(addDays(6)) }, { what: 'last year paper', due_on: ymd(addDays(10)) }],
});
const syllabus = await write('syllabus', {
  op: 'add', subject: 'Physics', class_name: 'Class 12', text: 'Units as given.',
  topics: ['Kinematics', 'Laws of Motion', 'Thermodynamics'],
});
assert(exam.status === 'ok' && syllabus.status === 'ok', `fixtures: ${exam.error?.code || ''} ${syllabus.error?.code || ''}`);
const examId = exam.data.exam?.id || exam.data.id;

await check('the checklist is the syllabus topics with a box beside each', async () => {
  const env = await reports('checklist', {});
  assert(env.status === 'ok', `${env.status} ${env.error?.code || ''} ${env.error?.message || ''}`);
  assert(env.data.topics === 3, `${env.data.topics} topic(s)`);
  const text = textOf(env);
  for (const t of ['Kinematics', 'Laws of Motion', 'Thermodynamics']) {
    assert(new RegExp(`\\[\\s*\\]\\s*${t}`).test(text), `${t} has no box beside it`);
  }
});

await check('the study log has a blank line for every day of the month', async () => {
  const month = ymd().slice(0, 7);
  const env = await reports('study_log', { month });
  assert(env.status === 'ok', `${env.status} ${env.error?.code || ''} ${env.error?.message || ''}`);
  const days = new Date(Date.UTC(Number(month.slice(0, 4)), Number(month.slice(5, 7)), 0)).getUTCDate();
  assert(env.data.days === days, `${env.data.days} day(s), the month has ${days}`);
  const text = textOf(env);
  assert(text.includes(`${month}-01`), 'the first day is missing');
  assert(text.includes(`${month}-${String(days).padStart(2, '0')}`), 'the last day is missing');
  assert(/Physics|Chemistry/.test(text), 'no subject from the file appears in the log');
});

await check('the exam checklist carries the work on file, with its dates and state', async () => {
  const env = await reports('exam_checklist', { exam_id: examId });
  assert(env.status === 'ok', `${env.status} ${env.error?.code || ''} ${env.error?.message || ''}`);
  assert(env.data.items === 2, `${env.data.items} item(s)`);
  assert(env.data.done === 0, `${env.data.done} already marked done`);
  const text = textOf(env);
  assert(/finish chapter 4/.test(text), 'the first item is missing');
  assert(/last year paper/.test(text), 'the second item is missing');
  assert(/to do/.test(text), 'the state column says nothing');
});

await check('the marks sheet draws a bar for every mark, scaled to its percentage', async () => {
  const env = await reports('marks_trend', {});
  assert(env.status === 'ok', `${env.status} ${env.error?.code || ''} ${env.error?.message || ''}`);
  assert(env.data.marks === 4, `${env.data.marks} bar(s)`);
  const text = textOf(env);
  assert(/84%/.test(text), 'the last Physics mark is missing');
  assert(/=====/.test(text), 'no bar was drawn');
  assert(/one mark is not a direction/.test(text), 'the single-mark note is missing');
});

await check('the deadlines sheet puts the exams and their work in date order', async () => {
  const env = await reports('deadlines', {});
  assert(env.status === 'ok', `${env.status} ${env.error?.code || ''} ${env.error?.message || ''}`);
  assert(env.data.exams >= 1, `${env.data.exams} exam(s)`);
  const text = textOf(env);
  const iExam = text.indexOf('Physics half-yearly');
  const iWork = text.indexOf('finish chapter 4');
  assert(iExam >= 0 && iWork >= 0, 'the exam or its work is missing');
  assert(iExam < iWork, 'the work is printed before the exam it belongs to');
});

await check('a checklist with no topics on file refuses and makes nothing', async () => {
  const env = await reports('checklist', { subject: 'Hindi' });
  assert(env.error?.code === 'NO_TOPICS', `${env.status} ${env.error?.code || ''}`);
  assert(!env.data, 'a sheet came back with nothing to put on it');
});

await check('an exam with no work written against it refuses rather than printing an empty page', async () => {
  const bare = await write('exams', { op: 'add', subject: 'Chemistry', on: ymd(addDays(20)), title: 'Chemistry test' });
  const id = bare.data.exam?.id || bare.data.id;
  const env = await reports('exam_checklist', { exam_id: id });
  assert(env.error?.code === 'NOTHING_TO_DO', `${env.status} ${env.error?.code || ''}`);
});

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
