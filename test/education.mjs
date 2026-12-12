#!/usr/bin/env node
// The education area: the syllabus kept and read back, the past papers and a topic
// matched against them, an exam written into the calendar and the work due before it
// into the task list, and the week plan picking both up.
//
// The line this file holds the build to: nothing here writes a question or marks an
// essay. Education keeps the records; the everyday area sets a document from words
// the agent wrote.
//
//   node test/education.mjs

import { mkdtempSync, writeFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const dir = mkdtempSync(join(tmpdir(), 'sangati-edu-'));
process.env.SANGATI_DB = join(dir, 'test.db');
process.env.SANGATI_OUTBOX = join(dir, 'outbox');
process.env.SANGATI_LOG_DIR = join(dir, 'logs');
process.env.SANGATI_ROOT = dir;

const { ensureSeeded, all, ROOT } = await import('../src/shared/db.mjs');
const { dispatch } = await import('../src/shared/registry.mjs');
const { VERTICALS, VERTICALS_BY_ID, totalTools } = await import('../src/shared/verticals.mjs');
const { ScopeSet } = await import('../src/shared/scopes.mjs');
const approvals = await import('../src/shared/approval.mjs');
const { ymd, addDays } = await import('../src/shared/time.mjs');

await ensureSeeded();

let pass = 0;
let fail = 0;
async function check(name, fn) {
  try { await fn(); pass += 1; console.log(`  ok    ${name}`); }
  catch (err) { fail += 1; console.log(`  FAIL  ${name} -> ${err.message}`); }
}
function assert(cond, msg) { if (!cond) throw new Error(msg); }

const V = VERTICALS_BY_ID.education;
const G = new ScopeSet(['education:R', 'education:D', 'education:A']);
const tool = (n) => V.tools.find((t) => t.name === n);
const call = (n, args = {}) => dispatch({ vertical: V, tool: tool(n), args, grants: G, caller: 'test' });

// A write stops for one yes. Approve it and run the same call again, the way the
// rest of the suite does, so the test exercises the gate rather than working around it.
async function write(name, args) {
  let env = await call(name, args);
  if (env.error?.code === 'APPROVAL_REQUIRED') {
    approvals.decide(env.approval.id, 'approved', { by: 'test-owner' });
    env = await call(name, { ...args, approval_token: env.approval.id });
  }
  return env;
}

const today = ymd();
const day = (n) => ymd(addDays(n));

console.log('the shape of the area');
await check('education is its own area, and the seven areas hold every tool', async () => {
  assert(VERTICALS.length === 7, `${VERTICALS.length} area(s)`);
  assert(totalTools() === 55, `${totalTools()} tools`);
  assert(!V.tools.some((t) => t.name === 'documents'), 'education grew a documents tool: making files is the everyday area\'s job');
  assert(VERTICALS_BY_ID.everyday.tools.find((t) => t.name === 'documents').ops.includes('make'), 'the everyday document maker went missing');
  for (const [name, ops] of [
    ['syllabus', ['add', 'read', 'revise', 'coverage', 'gaps']],
    ['papers', ['add', 'find', 'mark', 'trend', 'make', 'key']],
    ['exams', ['add', 'add_work', 'read', 'plan', 'revise', 'slipped', 'sheet', 'marksheet', 'move', 'clashes', 'countdown']],
  ]) {
    const t = tool(name);
    assert(t, `${name} is missing`);
    assert(JSON.stringify(t.ops) === JSON.stringify(ops), `${name}: ${t.ops.join(', ')}`);
  }
});

await check('a date that does not exist is refused, not just a date of the wrong shape', async () => {
  const env = await call('exams', { op: 'add', subject: 'Physics', on: '1980-02-31' });
  assert(env.error?.code === 'BAD_DATE', `${env.status} ${env.error?.code || ''} ${env.error?.message || ''}`);
  const good = await call('exams', { op: 'add', subject: 'Physics', on: '2027-02-28' });
  assert(good.status === 'approval_required', `${good.status} ${good.error?.code || ''}`);
});

await check('every education write is A and asks for a yes; every read is R', async () => {
  const writes = [['syllabus', 'add'], ['syllabus', 'revise'], ['papers', 'add'], ['papers', 'mark'], ['papers', 'make'], ['papers', 'key'], ['exams', 'add'], ['exams', 'add_work'], ['exams', 'plan'], ['exams', 'revise'], ['exams', 'marksheet']];
  const reads = [['syllabus', 'read'], ['syllabus', 'coverage'], ['exams', 'clashes'], ['papers', 'find'], ['papers', 'trend'], ['exams', 'read'], ['exams', 'slipped'], ['exams', 'sheet']];
  for (const [name, op] of writes) {
    const t = tool(name);
    assert(t.scopeFor({ op }) === 'A', `${name}/${op} is ${t.scopeFor({ op })}`);
    assert(t.requiresApproval({ op }) === true, `${name}/${op} has no yes`);
    assert(typeof t.approvalSpec === 'function', `${name}/${op} has no approvalSpec`);
  }
  for (const [name, op] of reads) {
    const t = tool(name);
    assert(t.scopeFor({ op }) === 'R', `${name}/${op} is ${t.scopeFor({ op })}`);
    assert(t.requiresApproval({ op }) === false, `${name}/${op} asks for a yes`);
  }
});

console.log('\nthe syllabus');
await check('storing a syllabus stops for one yes, and the words say which one', async () => {
  const env = await call('syllabus', { op: 'add', subject: 'Physics', class_name: 'Class 10', text: 'Unit 1: Light. Unit 2: Electricity.' });
  assert(env.error?.code === 'APPROVAL_REQUIRED', `${env.error?.code} ${env.error?.message || ''}`);
  assert(/Physics/.test(env.approval.words), env.approval.words);
  assert(all('SELECT * FROM edu_syllabus').length === 0, 'the syllabus was stored before the yes');
});

await check('an approved syllabus is stored with its topics and read back', async () => {
  const env = await write('syllabus', {
    op: 'add', subject: 'Physics', class_name: 'Class 10',
    text: 'Unit 1: Light - reflection, refraction. Unit 2: Electricity - Ohm\'s law, circuits.',
    topics: ['Light', 'Electricity'],
  });
  assert(env.status === 'ok', `${env.status} ${env.error?.message || ''}`);
  assert(env.data.syllabus.id, 'no id');
  const back = await call('syllabus', { op: 'read', subject: 'Physics' });
  assert(back.status === 'ok', `${back.status} ${back.error?.message || ''}`);
  assert(/Ohm/.test(back.data.syllabus.body), 'the words did not come back');
  assert(JSON.stringify(back.data.topics) === JSON.stringify(['Light', 'Electricity']), `topics: ${back.data.topics}`);
});

await check('a syllabus read from a file keeps the path it came from', async () => {
  const file = join(dir, 'chem.txt');
  writeFileSync(file, 'Chemistry Class 11\nUnit 1: Some basic concepts. Unit 2: Structure of atom.\n');
  const env = await write('syllabus', { op: 'add', subject: 'Chemistry Coverage', class_name: 'Class 11', path: file });
  assert(env.status === 'ok', `${env.status} ${env.error?.message || ''}`);
  assert(env.data.syllabus.source_path === file, `source: ${env.data.syllabus.source_path}`);
  assert(/Structure of atom/.test(env.data.syllabus.body), 'the file was not read');
});

await check('a syllabus with no words is refused, not stored empty', async () => {
  const env = await write('syllabus', { op: 'add', subject: 'Maths' });
  assert(env.error?.code === 'NO_WORDS', `${env.error?.code} ${env.error?.message || ''}`);
  assert(!all('SELECT * FROM edu_syllabus WHERE subject = ?', 'Maths').length, 'an empty syllabus was stored');
});

await check('reading a subject that was never stored says so', async () => {
  const env = await call('syllabus', { op: 'read', subject: 'Geography' });
  assert(env.error?.code === 'NOT_FOUND', `${env.error?.code} ${env.error?.message || ''}`);
});

console.log('\npast papers');
await check('a paper is stored and listed with its year and topics', async () => {
  const env = await write('papers', {
    op: 'add', subject: 'Physics', class_name: 'Class 10', year: 2023, title: 'Physics 2023 board paper',
    text: 'Q1. State Ohm\'s law and draw the circuit. Q2. A concave mirror forms an image. Q3. Define refractive index.',
    topics: ['Ohm\'s law', 'mirrors'],
  });
  assert(env.status === 'ok', `${env.status} ${env.error?.message || ''}`);
  const list = await call('papers', { op: 'find', subject: 'Physics' });
  assert(list.status === 'ok', `${list.status} ${list.error?.message || ''}`);
  assert(list.data.found >= 1, `found ${list.data.found}`);
  const row = list.data.papers.find((p) => p.title === 'Physics 2023 board paper');
  assert(row, 'the paper is not on the list');
  assert(row.year === 2023, `year ${row.year}`);
  assert(/Ohm/.test(row.topics), `topics ${row.topics}`);
});

await check('matching a topic returns the paper with the hits and the sentence around it', async () => {
  const env = await call('papers', { op: 'find', topic: 'Ohm\'s law' });
  assert(env.status === 'ok', `${env.status} ${env.error?.message || ''}`);
  assert(env.data.found >= 1, `found ${env.data.found}`);
  const hit = env.data.papers[0];
  assert(hit.hits >= 1, `hits ${hit.hits}`);
  assert(/ohms? law/i.test(hit.excerpt), `excerpt: ${hit.excerpt}`);
});

await check('a topic no stored paper mentions comes back empty, with nothing invented', async () => {
  const env = await call('papers', { op: 'find', topic: 'thermodynamic entropy' });
  assert(env.status === 'ok', `${env.status} ${env.error?.message || ''}`);
  assert(env.data.found === 0, `found ${env.data.found}`);
  assert(/Nothing was made up/.test(env.data.reading), env.data.reading);
});

console.log('\nthe exam, and the week plan');
await check('an exam stops for one yes and writes nothing until then', async () => {
  const env = await call('exams', { op: 'add', subject: 'Physics', class_name: 'Class 10', on: day(10), work: [{ what: 'finish chapter 4', due_on: day(7) }] });
  assert(env.error?.code === 'APPROVAL_REQUIRED', `${env.error?.code} ${env.error?.message || ''}`);
  assert(!all('SELECT * FROM edu_exams').length, 'the exam was written before the yes');
  assert(!all('SELECT * FROM tim_events WHERE source = ?', 'everyday').length, 'an event was written before the yes');
});

await check('an approved exam goes into the calendar and its work into the task list', async () => {
  const env = await write('exams', {
    op: 'add', subject: 'Physics', class_name: 'Class 10', on: day(10), start_time: '10:00', duration_minutes: 180,
    work: [{ what: 'finish chapter 4', due_on: day(7) }, { what: 'revise last year\'s paper', due_on: day(9) }],
  });
  assert(env.status === 'ok', `${env.status} ${env.error?.message || ''}`);
  assert(env.data.exam.on_date === day(10), `date ${env.data.exam.on_date}`);
  assert(env.data.days_left === 10, `days_left ${env.data.days_left}`);
  assert(env.data.calendar.event_id, 'no calendar event');
  assert(env.data.calendar.start_at.startsWith(`${day(10)}T10:00`), `start ${env.data.calendar.start_at}`);
  assert(env.data.work.length === 2, `${env.data.work.length} work row(s)`);
  const tasks = all('SELECT * FROM tim_tasks WHERE source = ?', 'everyday');
  assert(tasks.length === 2, `${tasks.length} task(s) in the task list`);
  assert(tasks.some((t) => t.due_on === day(7)), 'the work is not due on the day it was given');
  assert(tasks.some((t) => /finish chapter 4/.test(t.title)), 'the task does not name the work');
});

await check('the week plan shows the exam and the work like any other deadline', async () => {
  const T = VERTICALS_BY_ID.time;
  const weekTool = T.tools.find((t) => t.name === 'week');
  const env = await dispatch({
    vertical: T, tool: weekTool, args: { op: 'plan', from: day(4) },
    grants: new ScopeSet(['time:R', 'time:D', 'time:A']), caller: 'test',
  });
  assert(env.status === 'ok', `${env.status} ${env.error?.message || ''}`);
  const examDay = env.data.days.find((d) => d.day === day(10));
  assert(examDay, 'the exam day is not in the week plan');
  assert(examDay.events.some((e) => /Physics/.test(e.summary)), `no exam event on that day: ${JSON.stringify(examDay.events)}`);
  const workDay = env.data.days.find((d) => d.day === day(7));
  assert(workDay && workDay.tasks.some((t) => /finish chapter 4/.test(t.title)), 'the work is not on the day it is due');
});

await check('work dated after the exam is refused, not written', async () => {
  const exam = all('SELECT * FROM edu_exams')[0];
  const env = await write('exams', { op: 'add_work', exam_id: exam.id, what: 'read the whole book', due_on: day(12) });
  assert(env.error?.code || env.status === 'error' || /after the exam/.test(env.error?.message || ''), `${env.status} ${env.error?.message || ''}`);
  assert(!all('SELECT * FROM edu_exam_work WHERE what = ?', 'read the whole book').length, 'the late work was written');
});

await check('the exams ahead carry their work and whether it is done', async () => {
  const env = await call('exams', { op: 'read', days_ahead: 30 });
  assert(env.status === 'ok', `${env.status} ${env.error?.message || ''}`);
  assert(env.data.found === 1, `found ${env.data.found}`);
  const exam = env.data.exams[0];
  assert(exam.work.length === 2, `${exam.work.length} work row(s)`);
  assert(exam.work.every((w) => w.done === false), 'work reported done that nobody did');
});

console.log('\nthe revision');
await check('a plan is written backwards from the exam date, and only over work already on file', async () => {
  const exam = all("SELECT * FROM edu_exams WHERE subject = 'Physics'")[0];
  const env = await write('exams', { op: 'plan', exam_id: exam.id, from: day(4) });
  assert(env.status === 'ok', `${env.status} ${env.error?.message || ''}`);
  assert(env.data.plan.length >= 2, `${env.data.plan.length} day(s)`);
  assert(env.data.plan.every((d) => d.day < exam.on_date), 'a day on or after the exam');
  assert(/written down|syllabus/.test(env.data.planned_from), env.data.planned_from);
  const tasks = all('SELECT * FROM tim_tasks WHERE source = ? AND planned_on >= ?', 'everyday', day(4));
  assert(tasks.length >= 1, 'nothing was written into the task list');
  assert(tasks.every((t) => t.planned_on < exam.on_date), 'a task planned on or after the exam');
});

await check('a plan with no work and no syllabus is refused: this build does not invent what to revise', async () => {
  const env = await write('exams', { op: 'add', subject: 'Geography', on: day(3) });
  assert(env.status === 'ok', `${env.status} ${env.error?.message || ''}`);
  const out = await write('exams', { op: 'plan', exam_id: env.data.exam.id, from: today });
  assert(/does not invent what to revise/.test(out.error?.message || ''), `${out.status} ${out.error?.message || ''}`);
});

await check('marking work revised takes it off the slipped list, and putting it back returns it', async () => {
  const exam = all("SELECT * FROM edu_exams WHERE subject = 'Physics'")[0];
  const work = all('SELECT * FROM edu_exam_work WHERE exam_id = ?', exam.id)[0];
  const before = await call('exams', { op: 'slipped', today: day(11) });
  assert(before.data.found >= 1, 'nothing reads as slipped once the day has passed');
  assert(before.data.slipped.some((w) => w.id === work.id), 'the work with a passed date is not on the list');
  let env = await write('exams', { op: 'revise', work_id: work.id, done: true, note: 'done on the train' });
  assert(env.status === 'ok', `${env.status} ${env.error?.message || ''}`);
  assert(env.data.done === true, 'the task was not marked done');
  assert(/done on the train/.test(env.data.note || ''), `note: ${env.data.note}`);
  const after = await call('exams', { op: 'slipped', today: day(11) });
  assert(!after.data.slipped.some((w) => w.id === work.id), 'revised work is still reported as slipped');
  env = await write('exams', { op: 'revise', work_id: work.id, done: false });
  assert(env.data.done === false, 'putting it back did not clear the done mark');
});

console.log('\nmarks and the trend');
await check('a mark outside the total is refused, and nothing is stored', async () => {
  const env = await write('papers', { op: 'mark', subject: 'Physics', scored: 12, out_of: 10 });
  assert(/does not fit/.test(env.error?.message || ''), `${env.status} ${env.error?.message || ''}`);
  assert(!all('SELECT * FROM edu_marks').length, 'a bad mark was stored');
});

await check('three marks in one subject read as a trend, in the order they were sat', async () => {
  await write('papers', { op: 'mark', subject: 'Physics', title: 'Unit test 1', scored: 30, out_of: 50, on_date: day(-20) });
  await write('papers', { op: 'mark', subject: 'Physics', title: 'Unit test 2', scored: 38, out_of: 50, on_date: day(-10) });
  await write('papers', { op: 'mark', subject: 'Physics', title: 'Unit test 3', scored: 44, out_of: 50, on_date: day(-2) });
  const env = await call('papers', { op: 'trend', subject: 'Physics' });
  assert(env.status === 'ok', `${env.status} ${env.error?.message || ''}`);
  const row = env.data.subjects[0];
  assert(row.papers === 3, `${row.papers} paper(s)`);
  assert(row.marks.map((m) => m.percent).join(',') === '60,76,88', row.marks.map((m) => m.percent).join(','));
  assert(row.direction === 'up' && row.change === 28, `${row.direction} ${row.change}`);
  assert(row.average === 74.7, `average ${row.average}`);
});

await check('one mark is not a trend, and the read says so', async () => {
  await write('papers', { op: 'mark', subject: 'Chemistry Coverage', scored: 20, out_of: 25 });
  const env = await call('papers', { op: 'trend', subject: 'Chemistry Coverage' });
  const row = env.data.subjects[0];
  assert(row.direction === 'not enough marks to say', row.direction);
});

console.log('\nthe hand-off to the one document maker');
await check('the revision sheet payload is accepted by the everyday maker and comes back as a real file', async () => {
  const exam = all("SELECT * FROM edu_exams WHERE subject = 'Physics'")[0];
  const env = await call('exams', { op: 'sheet', exam_id: exam.id });
  assert(env.status === 'ok', `${env.status} ${env.error?.message || ''}`);
  const payload = env.data.document;
  assert(payload.title && payload.blocks.length, 'the payload has no title or blocks');

  const E = VERTICALS_BY_ID.everyday;
  const docs = E.tools.find((t) => t.name === 'documents');
  const EG = new ScopeSet(['everyday:R', 'everyday:D', 'everyday:A']);
  const args = { op: 'make', title: payload.title, subtitle: payload.subtitle, meta: payload.meta, blocks: payload.blocks, kind: payload.kind, footer_note: payload.footer_note };
  let made = await dispatch({ vertical: E, tool: docs, args, grants: EG, caller: 'test' });
  assert(made.error?.code === 'APPROVAL_REQUIRED', `${made.error?.code} ${made.error?.message || ''}`);
  approvals.decide(made.approval.id, 'approved', { by: 'test-owner' });
  made = await dispatch({ vertical: E, tool: docs, args: { ...args, approval_token: made.approval.id }, grants: EG, caller: 'test' });
  assert(made.status === 'ok', `${made.status} ${made.error?.message || ''}`);
  const row = all('SELECT * FROM evd_documents WHERE kind = ?', 'revision_sheet')[0];
  assert(row, 'the revision sheet was not filed');
  const { docDir } = await import('../src/shared/doc-dir.mjs');
  const text = execFileSync('pdftotext', [join(docDir(), row.file_path), '-'], { encoding: 'utf8' });
  for (const want of ['revision sheet', 'Still to do', 'Marks so far', 'average']) {
    assert(text.includes(want), `the sheet is missing "${want}"`);
  }
});

// ---- the new ops, with the data they need -------------------------------
const sylAdded = await write('syllabus', { op: 'add', subject: 'Chemistry Topics', text: 'Atoms. Bonds.', topics: ['Atoms', 'Bonds', 'Acids'] });
assert(sylAdded.status === 'ok', `syllabus add: ${sylAdded.status} ${sylAdded.error?.code || ''} ${sylAdded.error?.message || ''}`);
assert(String(sylAdded.data.syllabus.topics || '').includes('Atoms'), `stored topics: ${JSON.stringify(sylAdded.data.syllabus.topics)}`);
await write('papers', { op: 'add', subject: 'Chemistry Topics', title: 'Chemistry Topics 2024', year: 2024, text: '1. What is an atom?', topics: ['Atoms'] });

await check('the coverage read names the topics no paper mentions', async () => {
  const env = await call('syllabus', { op: 'coverage', subject: 'Chemistry Topics' });
  assert(env.status === 'ok', `${env.status} ${env.error?.code || ''} ${JSON.stringify(env.data || {}).slice(0, 200)}`);
  const atoms = env.data.topics.find((t) => String(t.topic).toLowerCase() === 'atoms');
  assert(atoms && atoms.papers >= 1 && atoms.last_year === 2024, JSON.stringify(env.data.topics));
  assert(env.data.uncovered.includes('Bonds') && env.data.uncovered.includes('Acids'), `${JSON.stringify(env.data.topics)}`);
});

await check('an exam moves with its calendar booking, and refuses a day before its work', async () => {
  const made = await write('exams', { op: 'add', subject: 'Chemistry Topics', on: day(20), work: [{ what: 'revise atoms', due_on: day(10) }] });
  assert(made.status === 'ok', `${made.status} ${made.error?.code || ''}`);
  const examId = made.data.exam.id;
  // a day before the work is due is refused before the yes
  const tooSoon = await call('exams', { op: 'move', exam_id: examId, on: day(5) });
  assert(tooSoon.error?.code === 'WORK_AFTER_EXAM', `${tooSoon.error?.code} ${tooSoon.error?.message || ''}`);
  const moved = await write('exams', { op: 'move', exam_id: examId, on: day(30) });
  assert(moved.status === 'ok', `${moved.status} ${moved.error?.code || ''}`);
  assert(moved.data.exam.on_date === day(30), moved.data.exam.on_date);
});

await check('exams too close together are named', async () => {
  await write('exams', { op: 'add', subject: 'Chemistry Topics', on: day(30) });
  const env = await call('exams', { op: 'clashes', days_ahead: 60, gap_days: 3 });
  assert(env.status === 'ok', `${env.status} ${env.error?.code || ''}`);
  assert(env.data.clashes.length >= 1, JSON.stringify(env.data));
});

console.log('\nthe countdown and the gaps');
await check('one read finds papers by file and by topic, so the caller does not pick between two', async () => {
  const byFile = await call('papers', { op: 'find', subject: 'Physics' });
  assert(byFile.status === 'ok', byFile.status);
  assert(byFile.data.by === 'file', byFile.data.by);
  assert(byFile.data.found >= 1, JSON.stringify(byFile.data.papers));
  const byTopic = await call('papers', { op: 'find', subject: 'Physics', topic: 'Ohm' });
  assert(byTopic.status === 'ok', byTopic.status);
  assert(byTopic.data.by === 'topic', byTopic.data.by);
  assert(Array.isArray(byTopic.data.papers), 'no papers list');
  if (byTopic.data.found) assert(byTopic.data.papers[0].hits >= 1, JSON.stringify(byTopic.data.papers[0]));
  const nothing = await call('papers', { op: 'find', topic: 'thermodynamic entropy' });
  assert(nothing.status === 'ok', nothing.status);
  assert(/Nothing was made up/.test(nothing.data.reading), nothing.data.reading);
});

await check('the countdown says what is left for each exam from the work on file', async () => {
  const env = await call('exams', { op: 'countdown', days_ahead: 120 });
  assert(env.status === 'ok', `${env.status} ${env.error?.message || ''}`);
  assert(env.data.count === env.data.exams.length, 'count and list disagree');
  const row = env.data.exams[0];
  assert(row && typeof row.days_left === 'number', JSON.stringify(row));
  assert(row.work_total >= row.work_done, `${row.work_total} < ${row.work_done}`);
  if (row.work_total > row.work_done) assert(row.next_work && row.next_work.what, JSON.stringify(row.next_work));
  assert(/counted from today to the exam date/.test(env.data.reading), env.data.reading);
});

await check('the topic gaps name the topics no stored paper covers, and never guess one', async () => {
  const env = await call('syllabus', { op: 'gaps', subject: 'Physics' });
  assert(env.status === 'ok', `${env.status} ${env.error?.message || ''}`);
  assert(Array.isArray(env.data.uncovered), 'no uncovered list');
  assert(env.data.topics.length >= 1, JSON.stringify(env.data.topics));
  const missing = await call('syllabus', { op: 'gaps', subject: 'Nothing Stored' });
  assert(missing.error?.code === 'NO_SUBJECT', missing.error?.code);
});

console.log(`\n${pass} passed, ${fail} failed\n`);
process.exit(fail ? 1 : 0);
