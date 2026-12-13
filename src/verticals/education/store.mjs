// Education: the seventh area.
//
// The syllabus a subject is taught from, the papers already sat, and the exams
// ahead with the work due before them. Two lines hold this file together:
//
// 1. Nothing here writes a question or marks an essay. The agent connected to
//    Sangati reads what is on file here, writes the paper or the comments, and
//    comes back; this keeps the result. There is no generator in this file and no
//    sample question anywhere in it.
// 2. An exam is not a private list. Its date is written into the calendar and the
//    work due before it into the task list, so the week plan shows both without
//    anyone checking a second place.

import { createHash } from 'node:crypto';
import { mkdirSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { all, get, newId, run, ROOT } from '../../shared/db.mjs';
import { ToolError } from '../../shared/tool-error.mjs';
import { addDays, daysBetween, nowIso, ymd } from '../../shared/time.mjs';
import * as timeStore from '../time/store.mjs';

export const SOURCE = {
  syllabus: 'sangati.education.store: edu_syllabus (SQLite, the syllabus as it was stored)',
  papers: 'sangati.education.store: edu_papers (SQLite, the papers on file)',
  exams: 'sangati.education.store: edu_exams + edu_exam_work (SQLite), with the exam in tim_events and its work in tim_tasks',
  marks: 'sangati.education.store: edu_marks (SQLite, one row per paper sat)',
};

// The topics a syllabus row keeps: stored as one comma-joined string, read back
// here as the list the plans and reports need.
export function topicsOf(syl) {
  if (!syl || !syl.topics) return [];
  return String(syl.topics).split(',').map((t) => t.trim()).filter(Boolean);
}

function listOf(topics) {
  if (Array.isArray(topics)) return topics.map((t) => String(t).trim()).filter(Boolean);
  if (typeof topics === 'string' && topics.trim()) return topics.split(',').map((t) => t.trim()).filter(Boolean);
  return [];
}

function subjectOf(subject) {
  const s = String(subject || '').trim();
  if (!s) throw new ToolError('NO_SUBJECT', 'This needs a subject: the subject the syllabus or the paper belongs to.');
  return s;
}

// ---- the syllabus ---------------------------------------------------------

export function addSyllabus({ subject, className = null, title = null, body, sourcePath = null, topics = null }) {
  const subj = subjectOf(subject);
  const text = String(body || '').trim();
  if (!text) throw new ToolError('NO_WORDS', 'A syllabus needs its words: the units and topics as they were given. Nothing was stored.');
  const id = newId('syl');
  run('INSERT INTO edu_syllabus (id, subject, class_name, title, source_path, body, topics, added_on, created_at) VALUES (?,?,?,?,?,?,?,?,?)',
    id, subj, className || null, title || null, sourcePath || null, text, listOf(topics).join(', '), ymd(), nowIso());
  return get('SELECT * FROM edu_syllabus WHERE id = ?', id);
}

export function syllabusFor({ subject = null, className = null, id = null } = {}) {
  if (id) return get('SELECT * FROM edu_syllabus WHERE id = ?', String(id)) || null;
  if (!subject) return null;
  const rows = all('SELECT * FROM edu_syllabus WHERE lower(subject) = lower(?) ORDER BY created_at DESC', String(subject).trim());
  if (!className) return rows[0] || null;
  return rows.find((r) => r.class_name && String(r.class_name).toLowerCase() === String(className).toLowerCase())
    || rows.find((r) => !r.class_name)
    || rows[0]
    || null;
}

export function syllabusOnFile() {
  return all('SELECT id, subject, class_name, title, length(body) AS chars, topics, added_on FROM edu_syllabus ORDER BY added_on DESC, created_at DESC');
}

// ---- past papers ----------------------------------------------------------

export function addPaper({ subject, className = null, year = null, examOn = null, title, body = null, sourcePath = null, topics = null }) {
  const subj = subjectOf(subject);
  const name = String(title || '').trim();
  if (!name) throw new ToolError('NO_TITLE', 'A paper needs a title, so it can be found again. Nothing was stored.');
  const text = body ? String(body) : null;
  if (!text && !sourcePath) throw new ToolError('NO_WORDS', 'A paper needs its words, or the path to the file it is in. Nothing was stored.');
  const id = newId('ppr');
  run('INSERT INTO edu_papers (id, subject, class_name, year, exam_on, title, source_path, body, topics, added_on, created_at) VALUES (?,?,?,?,?,?,?,?,?,?,?)',
    id, subj, className || null, year ?? null, examOn || null, name, sourcePath || null, text,
    listOf(topics).join(', '), ymd(), nowIso());
  return get('SELECT * FROM edu_papers WHERE id = ?', id);
}

export function paperById(id) { return get('SELECT * FROM edu_papers WHERE id = ?', String(id)) || null; }

export function papersOnFile({ subject = null, className = null, year = null, withBody = false } = {}) {
  // `chars` keeps the words out of the list a reader sees. A caller that has to
  // match a topic against the words inside a paper asks for them with withBody.
  let rows = all(`SELECT id, subject, class_name, year, exam_on, title, topics, length(COALESCE(body, '')) AS chars, added_on${withBody ? ', body' : ''} FROM edu_papers ORDER BY COALESCE(exam_on, added_on) DESC`);
  if (subject) rows = rows.filter((r) => String(r.subject).toLowerCase() === String(subject).trim().toLowerCase());
  if (className) rows = rows.filter((r) => r.class_name && String(r.class_name).toLowerCase() === String(className).toLowerCase());
  if (year) rows = rows.filter((r) => Number(r.year) === Number(year));
  return rows;
}

// A topic is matched against the paper's title, its topics and the words inside
// it. The count of hits is reported, never a score out of ten, and a paper with no
// hit is left out rather than listed as a weak match.
export function matchPapers({ topic, subject = null } = {}) {
  const q = String(topic || '').trim();
  if (!q) throw new ToolError('NO_TOPIC', 'Matching needs a topic to look for.');
  const needle = q.toLowerCase();
  const rows = all('SELECT * FROM edu_papers ORDER BY COALESCE(exam_on, added_on) DESC')
    .filter((r) => !subject || String(r.subject).toLowerCase() === String(subject).trim().toLowerCase());
  // Apostrophes and spacing differ between a syllabus and a paper ("Ohm law" and
  // "Ohm's law"), so the comparison is made on a copy with both flattened. The hit
  // count and the excerpt come from that copy, which is why an apostrophe can go
  // missing from the sentence shown.
  const flatten = (v) => String(v || '').toLowerCase().replace(/[\u2019']/g, '').replace(/\s+/g, ' ');
  const needleFlat = flatten(q);
  const found = [];
  for (const r of rows) {
    const hay = flatten([r.title, r.topics, r.body].filter(Boolean).join(' \n '));
    const hits = hay.split(needleFlat).length - 1;
    if (!hits) continue;
    const at = hay.indexOf(needleFlat);
    const start = Math.max(0, at - 70);
    const excerpt = hay.slice(start, Math.min(hay.length, at + needleFlat.length + 90)).trim();
    found.push({
      id: r.id, subject: r.subject, class_name: r.class_name, year: r.year, exam_on: r.exam_on,
      title: r.title, topics: r.topics, hits, excerpt,
    });
  }
  return found.sort((a, b) => b.hits - a.hits);
}

// ---- the exams ahead ------------------------------------------------------

function endOf(startTime, durationMinutes) {
  const [h, m] = String(startTime || '09:00').split(':').map(Number);
  const total = Math.min(23 * 60 + 59, (h * 60) + (m || 0) + Math.max(1, durationMinutes || 180));
  return `${String(Math.floor(total / 60)).padStart(2, '0')}:${String(total % 60).padStart(2, '0')}`;
}

export function examById(id) { return get('SELECT * FROM edu_exams WHERE id = ?', String(id)) || null; }

export function addWork({ examId, what, dueOn = null }) {
  const exam = examById(examId);
  if (!exam) throw new ToolError('NO_EXAM', `No exam ${examId}. Nothing was written.`);
  const title = String(what || '').trim();
  if (!title) throw new ToolError('NO_WORK', 'The work needs a name: what has to be done before the exam. Nothing was written.');
  if (dueOn && String(dueOn) > String(exam.on_date)) {
    throw new ToolError('WORK_AFTER_EXAM', `That work is due ${dueOn}, which is after the exam on ${exam.on_date}. Work before an exam has to be due before it. Nothing was written.`);
  }
  // The task carries the exam's subject so the week plan reads as a list of work,
  // and its planned day is the day it is due: that is the day it should show.
  const task = timeStore.addTask({
    title: `${title} · ${exam.subject}`,
    due: dueOn || null,
    plannedOn: dueOn || ymd(),
    notes: `Work before the ${exam.subject} exam on ${exam.on_date}.`,
    source: 'everyday',
  });
  const id = newId('exw');
  run('INSERT INTO edu_exam_work (id, exam_id, task_id, what, due_on, created_at) VALUES (?,?,?,?,?,?)',
    id, exam.id, task.id, title, dueOn || null, nowIso());
  return get('SELECT * FROM edu_exam_work WHERE id = ?', id);
}

export function addExam({ subject, className = null, title = null, onDate, startTime = '09:00', durationMinutes = 180, work = [] }) {
  const subj = subjectOf(subject);
  const day = String(onDate || '').trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) throw new ToolError('BAD_DATE', 'An exam needs its date as YYYY-MM-DD. Nothing was written.');
  const summary = String(title || '').trim() || `Exam: ${subj}${className ? ` · ${className}` : ''}`;
  const start = `${day}T${String(startTime || '09:00')}:00+05:30`;
  const end = `${day}T${endOf(startTime, durationMinutes)}:00+05:30`;
  const event = timeStore.addEvent({
    summary, startAt: start, endAt: end,
    notes: `An exam date, kept in the everyday area.${className ? ` ${className}.` : ''}`,
    source: 'everyday',
  });
  const id = newId('exm');
  run('INSERT INTO edu_exams (id, subject, class_name, title, on_date, start_time, duration_minutes, event_id, created_at) VALUES (?,?,?,?,?,?,?,?,?)',
    id, subj, className || null, String(title || '').trim() || null, day, startTime || '09:00', durationMinutes ?? 180, event.id, nowIso());
  const written = [];
  for (const w of Array.isArray(work) ? work : []) {
    if (!w || !String(w.what || '').trim()) continue;
    written.push(addWork({ examId: id, what: w.what, dueOn: w.due_on || null }));
  }
  return { exam: examById(id), event, work: written };
}

export function examsAhead({ daysAhead = 60 } = {}) {
  const today = ymd();
  const until = ymd(addDays(daysAhead, new Date(`${today}T00:00:00Z`)));
  return all('SELECT * FROM edu_exams ORDER BY on_date ASC')
    .filter((r) => r.on_date >= today && r.on_date <= until)
    .map((r) => ({
      ...r,
      days_left: -daysBetween(r.on_date),
      work: all(`SELECT w.id, w.what, w.due_on, w.task_id, t.done_at
        FROM edu_exam_work w LEFT JOIN tim_tasks t ON t.id = w.task_id
        WHERE w.exam_id = ? ORDER BY COALESCE(w.due_on, '9999-12-31') ASC`, r.id)
        .map((w) => ({ ...w, done: Boolean(w.done_at) })),
    }));
}

// ---- marks, and the trend they make ---------------------------------------

export function addMark({ subject, paperId = null, title = null, scored, outOf, onDate = null }) {
  const subj = subjectOf(subject);
  const s1 = Number(scored);
  const o1 = Number(outOf);
  if (!Number.isFinite(s1) || !Number.isFinite(o1) || o1 <= 0) {
    throw new ToolError('BAD_MARK', 'A mark needs the score and what it was out of, both numbers, and the total has to be more than zero. Nothing was stored.');
  }
  if (s1 < 0 || s1 > o1) {
    throw new ToolError('BAD_MARK', `A score of ${s1} out of ${o1} does not fit: the score has to be between zero and the total. Nothing was stored.`);
  }
  const id = newId('mrk');
  run('INSERT INTO edu_marks (id, subject, paper_id, title, scored, out_of, on_date, created_at) VALUES (?,?,?,?,?,?,?,?)',
    id, subj, paperId || null, title || null, s1, o1, onDate || ymd(), nowIso());
  return get('SELECT * FROM edu_marks WHERE id = ?', id);
}

const pct = (m) => Math.round((Number(m.scored) / Number(m.out_of)) * 1000) / 10;

export function marksFor({ subject = null } = {}) {
  const rows = all('SELECT * FROM edu_marks ORDER BY on_date ASC, created_at ASC')
    .filter((m) => !subject || String(m.subject).toLowerCase() === String(subject).trim().toLowerCase());
  const bySubject = new Map();
  for (const m of rows) {
    if (!bySubject.has(m.subject)) bySubject.set(m.subject, []);
    bySubject.get(m.subject).push(m);
  }
  const out = [];
  for (const [subj, list] of bySubject) {
    const points = list.map((m) => ({ id: m.id, title: m.title, on_date: m.on_date, scored: m.scored, out_of: m.out_of, percent: pct(m) }));
    const first = points[0].percent;
    const last = points[points.length - 1].percent;
    const change = Math.round((last - first) * 10) / 10;
    out.push({
      subject: subj,
      papers: points.length,
      first, last, change,
      direction: points.length < 2 ? 'not enough marks to say' : (change > 0 ? 'up' : change < 0 ? 'down' : 'flat'),
      best: Math.max(...points.map((p) => p.percent)),
      worst: Math.min(...points.map((p) => p.percent)),
      average: Math.round((points.reduce((n, p) => n + p.percent, 0) / points.length) * 10) / 10,
      marks: points,
    });
  }
  return out;
}

// ---- revision: what is done, what slipped ---------------------------------

function workRow(id) {
  return get(`SELECT w.*, t.done_at, t.planned_on, t.title AS task_title, t.notes AS task_notes
    FROM edu_exam_work w LEFT JOIN tim_tasks t ON t.id = w.task_id WHERE w.id = ?`, String(id)) || null;
}

export function workById(id) { return workRow(id); }

export function markRevised({ workId, done = true, note = null }) {
  const row = workRow(workId);
  if (!row) throw new ToolError('NO_WORK', `No piece of work ${workId}. Nothing was written.`);
  if (!row.task_id) throw new ToolError('NO_WORK', 'That work has no task behind it, so there is nothing to mark. Nothing was written.');
  const at = done ? nowIso() : null;
  const notes = note ? `${row.task_notes ? `${row.task_notes} ` : ''}${done ? 'Revised' : 'Not done'}: ${String(note).trim()}` : row.task_notes;
  run('UPDATE tim_tasks SET done_at = ?, notes = ? WHERE id = ?', at, notes || null, row.task_id);
  return workRow(workId);
}

// What slipped is the work whose day has passed and whose task was never marked
// done. Nothing is inferred from silence beyond that.
export function slippedWork({ examId = null, today = null } = {}) {
  const day = today || ymd();
  return all(`SELECT w.id, w.exam_id, w.what, w.due_on, w.task_id, t.done_at, t.planned_on, e.subject, e.on_date
    FROM edu_exam_work w
    LEFT JOIN tim_tasks t ON t.id = w.task_id
    JOIN edu_exams e ON e.id = w.exam_id
    ORDER BY COALESCE(w.due_on, '9999-12-31') ASC`)
    .filter((r) => !examId || r.exam_id === examId)
    .filter((r) => !r.done_at && r.due_on && r.due_on < day)
    .map((r) => ({ ...r, days_late: -daysBetween(r.due_on, day) }));
}

export function revisedWork({ examId }) {
  return all(`SELECT w.id, w.what, w.due_on, t.done_at, t.planned_on
    FROM edu_exam_work w LEFT JOIN tim_tasks t ON t.id = w.task_id
    WHERE w.exam_id = ? ORDER BY COALESCE(w.due_on, '9999-12-31') ASC`, String(examId))
    .map((r) => ({ ...r, done: Boolean(r.done_at) }));
}

// ---- the plan, backwards from the exam ------------------------------------

// The work that is already written down, spread over the days that are left. It
// plans nothing that is not on file: no topic appears here that the owner or the
// syllabus did not put there.
export function planBackwards({ examId, from = null, skipWeekends = false }) {
  const exam = examById(examId);
  if (!exam) throw new ToolError('NO_EXAM', `No exam ${examId}. Nothing was planned.`);
  const start = from || ymd();
  const work = revisedWork({ examId }).filter((w) => !w.done);
  let items = work.map((w) => ({ work_id: w.id, what: w.what }));
  let source = 'the work written down for this exam';
  if (!items.length) {
    const syl = syllabusFor({ subject: exam.subject, className: exam.class_name });
    const topics = syl && syl.topics ? String(syl.topics).split(',').map((t) => t.trim()).filter(Boolean) : [];
    if (!topics.length) {
      throw new ToolError('NOTHING_TO_PLAN', 'There is no work left to plan for this exam, and no syllabus with topics to plan from. Nothing was written: this build does not invent what to revise.');
    }
    items = topics.map((t) => ({ work_id: null, what: `Revise ${t}` }));
    source = 'the topics named in the syllabus on file';
  }
  const days = [];
  let cursor = start;
  while (cursor < exam.on_date) {
    const dow = new Date(`${cursor}T00:00:00Z`).getUTCDay();
    if (!(skipWeekends && (dow === 0 || dow === 6))) days.push(cursor);
    cursor = ymd(addDays(1, new Date(`${cursor}T00:00:00Z`)));
  }
  if (!days.length) {
    throw new ToolError('NO_DAYS', `The exam is on ${exam.on_date} and there is no day left between ${start} and then to plan into. Nothing was written.`);
  }
  // Latest work first, so the last days hold the things due last.
  const ordered = [...items];
  const perDay = Math.ceil(ordered.length / days.length);
  const plan = [];
  let i = 0;
  for (const day of days) {
    const slice = ordered.slice(i, i + Math.max(1, perDay));
    if (!slice.length) break;
    i += slice.length;
    plan.push({ day, items: slice });
  }
  // Anything that did not fit goes on the last day before the exam, named as extra.
  const left = ordered.slice(i);
  if (left.length) plan[plan.length - 1].items.push(...left);
  const written = [];
  for (const entry of plan) {
    for (const item of entry.items) {
      if (!item.work_id) continue;
      const row = get('SELECT task_id FROM edu_exam_work WHERE id = ?', item.work_id);
      if (row && row.task_id) {
        run('UPDATE tim_tasks SET planned_on = ? WHERE id = ?', entry.day, row.task_id);
        written.push({ work_id: item.work_id, what: item.what, planned_on: entry.day, task_id: row.task_id });
      }
    }
  }
  return {
    exam: { id: exam.id, subject: exam.subject, class_name: exam.class_name, on_date: exam.on_date },
    from: start,
    days_left: -daysBetween(exam.on_date),
    planned_from: source,
    plan,
    written,
    reading: `The work that is already on file, spread over the ${days.length} day(s) left before the exam. Nothing was added: this build does not invent what to revise.`,
  };
}

// ---- the hand-off to the one document maker -------------------------------

// Education keeps the records; the everyday area sets the file. This returns the
// exact payload that maker takes, built from this exam's own rows, so a revision
// sheet comes out as a real file without a second maker in this area.
export function revisionSheet({ examId }) {
  const exam = examById(examId);
  if (!exam) throw new ToolError('NO_EXAM', `No exam ${examId}. Nothing was built.`);
  const work = revisedWork({ examId });
  const slipped = slippedWork({ examId });
  const syl = syllabusFor({ subject: exam.subject, className: exam.class_name });
  const topics = syl && syl.topics ? String(syl.topics).split(',').map((t) => t.trim()).filter(Boolean) : [];
  const trend = marksFor({ subject: exam.subject })[0] || null;
  const blocks = [];
  const left = work.filter((w) => !w.done);
  const done = work.filter((w) => w.done);
  if (left.length) {
    blocks.push({ type: 'heading', text: 'Still to do' });
    blocks.push({ type: 'list', items: left.map((w) => `${w.what}${w.due_on ? ` — by ${w.due_on}` : ''}`) });
  }
  if (slipped.length) {
    blocks.push({ type: 'heading', text: 'Slipped' });
    blocks.push({ type: 'list', items: slipped.map((w) => `${w.what} — was due ${w.due_on}, ${w.days_late} day(s) late`) });
  }
  if (done.length) {
    blocks.push({ type: 'heading', text: 'Done' });
    blocks.push({ type: 'list', items: done.map((w) => `${w.what}${w.due_on ? ` — ${w.due_on}` : ''}`) });
  }
  if (topics.length) {
    blocks.push({ type: 'heading', text: `The syllabus: ${syl.subject}${syl.class_name ? ` (${syl.class_name})` : ''}` });
    blocks.push({ type: 'list', items: topics });
  }
  if (trend) {
    blocks.push({ type: 'heading', text: 'Marks so far' });
    blocks.push({
      type: 'table',
      columns: [{ header: 'When', width: 110 }, { header: 'Paper', width: 260 }, { header: 'Score', width: 129, align: 'right' }],
      rows: trend.marks.map((m) => [m.on_date, m.title || m.subject, `${m.scored} / ${m.out_of} (${m.percent}%)`]),
    });
    blocks.push({ type: 'paragraph', text: `${trend.papers} paper(s), average ${trend.average}%, ${trend.direction === 'not enough marks to say' ? 'too few marks to say which way it is going' : `${trend.direction} by ${Math.abs(trend.change)} points from the first to the last`}.` });
  }
  if (!blocks.length) {
    throw new ToolError('NOTHING_ON_FILE', 'There is nothing on file for this exam yet: no work, no syllabus, no marks. Nothing was built.');
  }
  return {
    kind: 'revision_sheet',
    title: `${exam.subject} revision sheet`,
    subtitle: `${exam.class_name ? `${exam.class_name} · ` : ''}exam on ${exam.on_date} · ${-daysBetween(exam.on_date)} day(s) left`,
    meta: [],
    footer_note: 'Every line here comes from the exam, the work, the syllabus and the marks kept in Education. The document maker sets and files it.',
    blocks,
  };
}

// Move an exam to another day, and take its work with it. A work item dated after
// the new exam day is refused: work before an exam has to be before it.
export function moveExam({ examId, onDate, startTime = null, durationMinutes = null }) {
  const exam = examById(examId);
  if (!exam) throw new ToolError('NO_EXAM', `No exam ${examId}. Nothing was changed.`);
  const day = String(onDate || '').trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) throw new ToolError('BAD_DATE', 'An exam needs its date as YYYY-MM-DD. Nothing was changed.');
  const work = all('SELECT * FROM edu_exam_work WHERE exam_id = ?', exam.id);
  const late = work.filter((w) => w.due_on && String(w.due_on) > day);
  if (late.length) {
    throw new ToolError('WORK_AFTER_EXAM', `${late.length} piece(s) of work are due after ${day} (${late.map((w) => `${w.what} on ${w.due_on}`).join('; ')}). Move the exam to a day after its work, or move the work first. Nothing was changed.`);
  }
  const start = startTime || exam.start_time || '09:00';
  const duration = durationMinutes ?? exam.duration_minutes ?? 180;
  run('UPDATE edu_exams SET on_date = ?, start_time = ?, duration_minutes = ? WHERE id = ?', day, start, duration, exam.id);
  // The calendar event is the same booking moved, not a second one.
  if (exam.event_id) {
    try {
      timeStore.moveEvent({ id: exam.event_id, startAt: `${day}T${start}:00+05:30`, endAt: `${day}T${endOf(start, duration)}:00+05:30` });
    } catch { /* the exam row is the record; the event is a convenience */ }
  }
  return examById(exam.id);
}

// How much of the syllabus the papers on file actually cover, topic by topic.
export function topicCoverage({ subject, className = null } = {}) {
  const syllabus = syllabusFor({ subject, className });
  if (!syllabus || (className && syllabus.class_name && syllabus.class_name.toLowerCase() !== className.toLowerCase())) return null;
  const topics = String(syllabus.topics || '').split(',').map((t) => t.trim()).filter(Boolean);
  // The words inside the paper count as a mention, which needs the body: reading
  // only the topics list marked a topic uncovered while a stored paper was about
  // it, and "no paper on file" has to be true when it is said.
  const papers = papersOnFile({ subject, className: className || syllabus.class_name || null, withBody: true });
  const rows = topics.map((topic) => {
    const hits = papers.filter((p) => String(p.topics || '').toLowerCase().includes(topic.toLowerCase()) || String(p.body || '').toLowerCase().includes(topic.toLowerCase()));
    const years = hits.map((p) => p.year).filter((y) => Number.isInteger(y) && y > 0);
    return { topic, papers: hits.length, last_year: years.length ? Math.max(...years) : null };
  });
  return { subject: syllabus.subject, topics: rows, papers_on_file: papers.length };
}

// Exams that sit on the same day, or too close to each other to revise for.
// Each exam ahead with what is left to do for it: days to go, the work written
// down, how much of it is done, and the next thing not done. Counted only from the
// work rows on file, so an exam with no work planned reads as no work, not as none.
export function examCountdown({ daysAhead = 60 } = {}) {
  return examsAhead({ daysAhead }).map((e) => {
    const work = e.work || [];
    const done = work.filter((w) => w.done).length;
    const next = work.find((w) => !w.done) || null;
    return {
      exam_id: e.id, subject: e.subject, title: e.title, on_date: e.on_date, start_time: e.start_time,
      days_left: e.days_left, work_total: work.length, work_done: done, work_left: work.length - done,
      next_work: next ? { what: next.what, due_on: next.due_on, late: Boolean(next.due_on && next.due_on < ymd()) } : null,
    };
  });
}

// The topics on the syllabus that no stored paper mentions. This is the list to
// ask for next, not a claim about what the exam will ask: it only says which
// topics the papers on file do not cover.
export function topicGaps({ subject, className = null } = {}) {
  const syl = syllabusFor({ subject, className });
  if (!syl) throw new ToolError('NO_SUBJECT', `No syllabus on file for ${subject}. Store it first with syllabus (op add).`);
  const topics = syl.topics ? String(syl.topics).split(',').map((t) => t.trim()).filter(Boolean) : [];
  if (!topics.length) {
    throw new ToolError('NO_TOPICS', 'The syllabus on file names no topics, so there is nothing to compare against. Nothing was guessed.');
  }
  const rows = topics.map((topic) => {
    const hits = matchPapers({ topic, subject: syl.subject });
    const best = hits[0] || null;
    return { topic, papers: hits.length, best_paper: best ? { id: best.id, title: best.title, year: best.year, hits: best.hits } : null };
  });
  return {
    subject: syl.subject,
    topics: rows,
    uncovered: rows.filter((r) => !r.papers).map((r) => r.topic),
    covered: rows.filter((r) => r.papers).length,
    reading: 'Counted from the papers stored here. A topic with no paper is one nobody has put on file, not one the exam will not ask.',
  };
}

export function examClashes({ daysAhead = 90, gapDays = 1 } = {}) {
  const rows = examsAhead({ daysAhead });
  const exams = rows.map((r) => ({ id: r.id, subject: r.subject, on_date: r.on_date, title: r.title }))
    .sort((a, b) => String(a.on_date).localeCompare(String(b.on_date)));
  const clashes = [];
  for (let i = 0; i < exams.length; i += 1) {
    for (let j = i + 1; j < exams.length; j += 1) {
      const gap = Math.abs(daysBetween(exams[j].on_date, exams[i].on_date));
      if (gap < gapDays) clashes.push({ first: exams[i], second: exams[j], days_between: gap });
    }
  }
  return { exams: exams.length, gap_days: gapDays, clashes };
}
