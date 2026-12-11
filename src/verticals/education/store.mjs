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
import { addDays, daysBetween, nowIso, ymd } from '../../shared/time.mjs';
import * as timeStore from '../time/store.mjs';

export const SOURCE = {
  syllabus: 'sangati.education.store: edu_syllabus (SQLite, the syllabus as it was stored)',
  papers: 'sangati.education.store: edu_papers (SQLite, the papers on file)',
  exams: 'sangati.education.store: edu_exams + edu_exam_work (SQLite), with the exam in tim_events and its work in tim_tasks',
};

function listOf(topics) {
  if (Array.isArray(topics)) return topics.map((t) => String(t).trim()).filter(Boolean);
  if (typeof topics === 'string' && topics.trim()) return topics.split(',').map((t) => t.trim()).filter(Boolean);
  return [];
}

function subjectOf(subject) {
  const s = String(subject || '').trim();
  if (!s) throw new Error('This needs a subject: the subject the syllabus or the paper belongs to.');
  return s;
}

// ---- the syllabus ---------------------------------------------------------

export function addSyllabus({ subject, className = null, title = null, body, sourcePath = null, topics = null }) {
  const subj = subjectOf(subject);
  const text = String(body || '').trim();
  if (!text) throw new Error('A syllabus needs its words: the units and topics as they were given. Nothing was stored.');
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
  if (!name) throw new Error('A paper needs a title, so it can be found again. Nothing was stored.');
  const text = body ? String(body) : null;
  if (!text && !sourcePath) throw new Error('A paper needs its words, or the path to the file it is in. Nothing was stored.');
  const id = newId('ppr');
  run('INSERT INTO edu_papers (id, subject, class_name, year, exam_on, title, source_path, body, topics, added_on, created_at) VALUES (?,?,?,?,?,?,?,?,?,?,?)',
    id, subj, className || null, year ?? null, examOn || null, name, sourcePath || null, text,
    listOf(topics).join(', '), ymd(), nowIso());
  return get('SELECT * FROM edu_papers WHERE id = ?', id);
}

export function papersOnFile({ subject = null, className = null, year = null } = {}) {
  let rows = all('SELECT id, subject, class_name, year, exam_on, title, topics, length(COALESCE(body, \'\')) AS chars, added_on FROM edu_papers ORDER BY COALESCE(exam_on, added_on) DESC');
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
  if (!q) throw new Error('Matching needs a topic to look for.');
  const needle = q.toLowerCase();
  const rows = all('SELECT * FROM edu_papers ORDER BY COALESCE(exam_on, added_on) DESC')
    .filter((r) => !subject || String(r.subject).toLowerCase() === String(subject).trim().toLowerCase());
  const found = [];
  for (const r of rows) {
    const hay = [r.title, r.topics, r.body].filter(Boolean).join(' \n ');
    const lower = hay.toLowerCase();
    const hits = lower.split(needle).length - 1;
    if (!hits) continue;
    const at = lower.indexOf(needle);
    const start = Math.max(0, at - 70);
    const excerpt = hay.slice(start, Math.min(hay.length, at + needle.length + 90)).replace(/\s+/g, ' ').trim();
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
  if (!exam) throw new Error(`No exam ${examId}. Nothing was written.`);
  const title = String(what || '').trim();
  if (!title) throw new Error('The work needs a name: what has to be done before the exam. Nothing was written.');
  if (dueOn && String(dueOn) > String(exam.on_date)) {
    throw new Error(`That work is due ${dueOn}, which is after the exam on ${exam.on_date}. Work before an exam has to be due before it. Nothing was written.`);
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
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) throw new Error('An exam needs its date as YYYY-MM-DD. Nothing was written.');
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
