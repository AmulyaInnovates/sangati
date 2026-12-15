// The education area's tools.
//
// One tool per noun, an op on it: syllabus (add, read), papers (add, list, match),
// exams (add, add_work, read). Every write is A and stops for one yes; every read
// is R and writes nothing.
//
// What this build does not do, said plainly in each description: it does not write
// a question, invent a paper, or mark an essay. The agent connected to it does that
// with the syllabus and papers handed to it from here, and the question paper or the
// checked essay comes back through the everyday area's document maker, which sets it
// and files it.

import { z } from 'zod';
import { findTool } from '../../shared/search.mjs';
import { ToolError } from '../../shared/registry.mjs';
import { mergedTools } from '../../shared/merge.mjs';
import { daysBetween, ymd, isRealDate } from '../../shared/time.mjs';
import * as study from './store.mjs';
import { educationChart } from './chart.mjs';
import { markingCheck } from './marking-check.mjs';
import { workedSolution } from './solution.mjs';
import { educationReportTools, educationSheetTools } from './reports.mjs';
import * as everyday from '../everyday/store.mjs';
import { canKeepDocuments } from '../../shared/doc-dir.mjs';
import { nothingYet } from '../../shared/nothing-yet.mjs';
import { rulesTool } from '../../shared/rules-tool.mjs';

// A file can be named by a path on this machine or by the id the upload endpoint
// handed back; refPath settles which before anything is read.
const openRef = async (ref, ctx, what) => (await import('../../shared/file-ref.mjs')).refPath(ref, { account: ctx && ctx.account, what });

const textFrom = ({ text, path, what }) => {
  if (String(text || '').trim()) return { body: String(text), sourcePath: null };
  if (path) {
    try {
      const body = everyday.readDocumentText(path);
      if (!String(body || '').trim()) throw new ToolError('NOTHING_READ', `The file at ${path} was read and had no words in it. Nothing was stored.`);
      return { body, sourcePath: path };
    } catch (err) {
      if (err instanceof ToolError) throw err;
      throw new ToolError('NOT_READ', `${err.message} Nothing was stored.`);
    }
  }
  throw new ToolError('NO_WORDS', `A ${what} needs its words, either as text or as the path to the file it is in. Nothing was stored.`);
};

export const educationTools = [
  {
    name: 'store_syllabus',
    title: 'Keep the syllabus for a subject or a class',
    description: 'Stores the syllabus exactly as it was given: the subject, the class it is for, the text or the file it came from, and the topics named in it. It is kept so an agent can read it back and write a paper or a plan from it. This tool does not write anything from it. It stops for one yes because it writes a record the owner will rely on.',
    scope: 'A',
    status: 'ours',
    built: 'real',
    source: study.SOURCE.syllabus,
    input: {
      subject: z.string().describe('The subject: "Physics", "Accountancy", "Hindi".'),
      class_name: z.string().optional().describe('The class or course it is for: "Class 10", "B.Com sem 3".'),
      title: z.string().optional().describe('What to call it, when the board or school names it.'),
      text: z.string().optional().describe('The syllabus itself, as text. Give this or path.'),
      path: z.string().optional().describe('The syllabus file: a path on this machine, or a file id from POST /api/v1/files/upload. Text, CSV or PDF.'),
      topics: z.array(z.string()).optional().describe('The topics, when they are already separated out.'),
    },
    // Read what was given before asking for a yes: a syllabus with no words in it
    // must refuse here, not after the owner has approved a call that cannot run.
    approvalSpec: async (args, ctx) => {
      const filePath = args.path ? (await openRef(args.path, ctx, 'syllabus')).path : null;
      if (ctx) ctx.prechecked = textFrom({ text: args.text, path: filePath, what: 'syllabus' });
      return {
        action: 'store_syllabus',
        recipient: 'your documents',
        channel: 'own-store',
        words: `Keep the ${args.subject}${args.class_name ? ` (${args.class_name})` : ''} syllabus.`,
        payload: { subject: args.subject, class_name: args.class_name || null },
      };
    },
    handler: async (args, ctx) => {
      const filePath = args.path ? (await openRef(args.path, ctx, 'syllabus')).path : null;
      const { body, sourcePath } = (ctx && ctx.prechecked) || textFrom({ text: args.text, path: filePath, what: 'syllabus' });
      const row = study.addSyllabus({
        subject: args.subject, className: args.class_name || null, title: args.title || null,
        body, sourcePath, topics: args.topics || null,
      });
      return {
        data: {
          syllabus: row,
          chars: String(row.body).length,
          next: 'An agent can read this back with syllabus (op read) and use it to write a paper or a plan. This tool does not write one.',
        },
      };
    },
    summary: (a) => `${a.subject} syllabus kept`,
  },
  {
    name: 'read_syllabus',
    title: 'Read the syllabus back',
    description: 'The syllabus kept for a subject, with the topics named in it, or the list of every syllabus on file when no subject is given. Reads only; nothing is written.',
    scope: 'R',
    status: 'ours',
    built: 'real',
    source: study.SOURCE.syllabus,
    input: {
      subject: z.string().optional().describe('The subject to read back. Omit it to list what is on file.'),
      class_name: z.string().optional(),
      id: z.string().optional().describe('The syllabus id, when it is already known.'),
    },
    handler: ({ subject, class_name, id }) => {
      if (!subject && !id) {
        const rows = study.syllabusOnFile();
        return {
          data: {
            found: rows.length,
            on_file: rows,
            reading: rows.length
              ? 'Every syllabus kept in this area, newest first. Nothing was written.'
              : 'No syllabus is on file yet. Storing one is a separate call, and it stops for one yes.',
          },
        };
      }
      const row = study.syllabusFor({ subject: subject || null, className: class_name || null, id: id || null });
      if (!row) {
        throw new ToolError('NOT_FOUND', `No syllabus is on file for ${subject || id}. Storing one is a separate call that stops for one yes.`);
      }
      return {
        data: {
          syllabus: row,
          topics: row.topics ? String(row.topics).split(',').map((t) => t.trim()).filter(Boolean) : [],
          chars: String(row.body).length,
        },
      };
    },
    summary: (a, env) => (env?.data?.syllabus ? `${a.subject || a.id} syllabus` : `${env?.data?.found ?? 0} syllabus on file`),
  },
  {
    name: 'store_paper',
    title: 'Keep a past paper',
    description: 'Stores a paper that was already sat, with its subject, year and the topics it covered, so a later paper can be written in the same shape. The words are stored as given; this tool writes none of them. It stops for one yes.',
    scope: 'A',
    status: 'ours',
    built: 'real',
    source: study.SOURCE.papers,
    input: {
      subject: z.string(),
      class_name: z.string().optional(),
      year: z.number().int().min(1950).max(2100).optional().describe('The year the paper was set.'),
      exam_on: z.string().optional().describe('YYYY-MM-DD, when it was sat, if that is known.'),
      title: z.string().describe('What to call it: "Physics 2023 board paper".'),
      text: z.string().optional().describe('The paper itself, as text. Give this or path.'),
      path: z.string().optional().describe('The paper file: a path on this machine, or a file id from POST /api/v1/files/upload. Text, CSV or PDF.'),
      topics: z.array(z.string()).optional().describe('The topics the paper covered.'),
    },
    approvalSpec: async (args, ctx) => {
      const filePath = args.path ? (await openRef(args.path, ctx, 'paper')).path : null;
      if (ctx) ctx.prechecked = textFrom({ text: args.text, path: filePath, what: 'paper' });
      return {
        action: 'store_paper',
        recipient: 'your documents',
        channel: 'own-store',
        words: `Keep the paper "${args.title}" for ${args.subject}${args.year ? `, ${args.year}` : ''}.`,
        payload: { subject: args.subject, title: args.title, year: args.year ?? null },
      };
    },
    handler: async (args, ctx) => {
      const filePath = args.path ? (await openRef(args.path, ctx, 'paper')).path : null;
      const { body, sourcePath } = (ctx && ctx.prechecked) || textFrom({ text: args.text, path: filePath, what: 'paper' });
      const row = study.addPaper({
        subject: args.subject, className: args.class_name || null, year: args.year ?? null,
        examOn: args.exam_on || null, title: args.title, body, sourcePath, topics: args.topics || null,
      });
      return {
        data: {
          paper: row,
          chars: body ? body.length : 0,
          next: 'papers (op match) finds the ones that cover a topic. Writing a new paper is the agent\'s work, not this tool\'s.',
        },
      };
    },
    summary: (a) => `paper "${a.title}" kept`,
  },
  {
    name: 'find_papers',
    title: 'The papers on file, by subject, class, year or topic',
    description: 'One read for the papers kept here. With no topic it lists what is on file, filtered by subject, class or year. With a topic it reports how many times the topic appears in each paper and the sentence around it, so the caller can judge. It never invents a paper and never says a paper covers something it does not.',
    scope: 'R',
    status: 'ours',
    built: 'real',
    source: study.SOURCE.papers,
    input: {
      subject: z.string().optional(),
      class_name: z.string().optional(),
      year: z.number().int().optional(),
      topic: z.string().optional().describe('A topic to look for, such as "Ohm\'s law" or "trigonometry". Leave it out to list the papers instead.'),
    },
    handler: ({ subject, class_name, year, topic }) => {
      const wanted = String(topic || '').trim();
      if (wanted) {
        const rows = study.matchPapers({ topic: wanted, subject: subject || null })
          .filter((r) => !class_name || String(r.class_name || '') === String(class_name))
          .filter((r) => year === undefined || Number(r.year) === Number(year));
        return {
          data: {
            by: 'topic', topic: wanted, found: rows.length, papers: rows,
            reading: rows.length
              ? 'Counted hits inside the stored text, not a judgement of how well a paper covers the topic. Read the excerpt before relying on it.'
              : 'No stored paper mentions that topic. Nothing was made up to fill the gap.',
          },
        };
      }
      const rows = study.papersOnFile({ subject: subject || null, className: class_name || null, year: year ?? null });
      return {
        data: {
          by: 'file', found: rows.length, papers: rows,
          reading: rows.length
            ? 'The papers kept in this area. A paper that was never stored is not here, and this build does not go looking for one.'
            : 'No paper is on file for that. Storing one is a separate call that stops for one yes.',
        },
      };
    },
    summary: (a, env) => `${env?.data?.found ?? 0} paper(s)${a.topic ? ` on "${a.topic}"` : ''}`,
  },
  {
    name: 'add_exam',
    title: 'An exam date, and the work due before it',
    description: 'Writes the exam into the calendar and each piece of work due before it into the task list, so the week plan shows both like any other deadline. It refuses work dated after the exam. It stops for one yes because it writes dates someone will act on.',
    scope: 'A',
    status: 'ours',
    built: 'real',
    source: study.SOURCE.exams,
    input: {
      subject: z.string(),
      class_name: z.string().optional(),
      title: z.string().optional().describe('What to call it. Defaults to "Exam: <subject>".'),
      on: z.string().describe('YYYY-MM-DD, the day of the exam.'),
      start_time: z.string().default('09:00').describe('HH:MM the exam starts.'),
      duration_minutes: z.number().int().min(5).max(600).default(180),
      work: z.array(z.object({
        what: z.string().describe('The work: "finish chapter 4", "revise last year\'s paper".'),
        due_on: z.string().optional().describe('YYYY-MM-DD it has to be done by. Must not be after the exam.'),
      })).default([]).describe('The work due before the exam.'),
    },
    approvalSpec: (args) => {
      // The date is checked here so a wrong one refuses before the yes.
      if (!isRealDate(String(args.on || ''))) {
        throw new ToolError('BAD_DATE', `An exam needs its date as YYYY-MM-DD, not "${args.on}". Nothing was written.`);
      }
      for (const w of Array.isArray(args.work) ? args.work : []) {
        if (w && w.due_on && String(w.due_on) > String(args.on)) {
          throw new ToolError('WORK_AFTER_EXAM', `"${w.what}" is due ${w.due_on}, after the exam on ${args.on}. Nothing was written.`);
        }
      }
      return {
      action: 'add_exam',
      recipient: 'your calendar',
      channel: 'own-store',
      words: `Put the ${args.subject} exam on ${args.on} in the calendar${Array.isArray(args.work) && args.work.length ? `, with ${args.work.length} piece(s) of work before it` : ''}.`,
      payload: { subject: args.subject, on: args.on, work: Array.isArray(args.work) ? args.work.length : 0 },
      };
    },
    handler: (args) => {
      const out = study.addExam({
        subject: args.subject, className: args.class_name || null, title: args.title || null,
        onDate: args.on, startTime: args.start_time || '09:00', durationMinutes: args.duration_minutes ?? 180,
        work: args.work || [],
      });
      return {
        data: {
          exam: out.exam,
          days_left: -daysBetween(out.exam.on_date),
          calendar: { event_id: out.event.id, summary: out.event.summary, start_at: out.event.start_at, end_at: out.event.end_at },
          work: out.work,
          reading: 'The exam is in the calendar and the work is in the task list, so week (op plan) shows them without a second place to look. Nothing is reminded on its own: the reminders are the ones the owner set.',
        },
      };
    },
    summary: (a, env) => `${a.subject} exam on ${a.on}${env?.data?.work?.length ? `, ${env.data.work.length} task(s)` : ''}`,
  },
  {
    name: 'add_exam_work',
    title: 'One more thing to do before an exam',
    description: 'Adds one piece of work with its date to an exam already on file, and writes it into the task list so it shows in the week plan. It refuses a date after the exam. It stops for one yes.',
    scope: 'A',
    status: 'ours',
    built: 'real',
    source: study.SOURCE.exams,
    input: {
      exam_id: z.string().describe('The exam id from exams (op read) or from add_exam.'),
      what: z.string(),
      due_on: z.string().optional().describe('YYYY-MM-DD it has to be done by. Must not be after the exam.'),
    },
    approvalSpec: (args) => {
      const exam = study.examById(args.exam_id);
      if (!exam) throw new ToolError('NO_EXAM', `No exam ${args.exam_id}. Nothing was written.`);
      if (args.due_on && String(args.due_on) > String(exam.on_date)) {
        throw new ToolError('WORK_AFTER_EXAM', `That is due ${args.due_on}, after the exam on ${exam.on_date}. Nothing was written.`);
      }
      return {
        action: 'add_exam_work',
        recipient: 'your task list',
        channel: 'own-store',
        words: `Add "${args.what}"${args.due_on ? ` due ${args.due_on}` : ''} before that exam.`,
        payload: { exam_id: args.exam_id, what: args.what, due_on: args.due_on || null },
      };
    },
    handler: (args) => {
      const exam = study.examById(args.exam_id);
      if (!exam) throw new ToolError('NO_EXAM', `No exam ${args.exam_id}. Nothing was written.`);
      const row = study.addWork({ examId: args.exam_id, what: args.what, dueOn: args.due_on || null });
      return { data: { work: row, exam: { id: exam.id, subject: exam.subject, on_date: exam.on_date } } };
    },
    summary: (a) => `"${a.what}" added before the exam`,
  },
  {
    name: 'read_exams',
    title: 'The exams ahead and what is due before them',
    description: 'The exams coming up in the next weeks, how many days are left, and each piece of work with its date and whether the task is done. Reads only.',
    scope: 'R',
    status: 'ours',
    built: 'real',
    source: study.SOURCE.exams,
    input: {
      days_ahead: z.number().int().min(1).max(400).default(60),
    },
    handler: ({ days_ahead = 60 }) => {
      const rows = study.examsAhead({ daysAhead: days_ahead });
      return {
        data: {
          today: ymd(),
          found: rows.length,
          exams: rows,
          reading: rows.length
            ? 'From the exam dates written down in this area. The work is in the task list too, so the week plan shows it.'
            : 'No exam is written down in that window. Nothing was assumed.',
        },
      };
    },
    summary: (a, env) => `${env?.data?.found ?? 0} exam(s) ahead`,
  },
  {
    name: 'record_mark',
    title: 'Record a mark for a paper',
    description: 'One score against one paper: the subject, what it was out of, the score and the date. It refuses a score outside the total, and it stores nothing else. It stops for one yes because a mark is a record someone will look back at.',
    scope: 'A',
    status: 'ours',
    built: 'real',
    source: study.SOURCE.marks,
    input: {
      subject: z.string(),
      scored: z.number().min(0).describe('What was scored.'),
      out_of: z.number().min(1).describe('What it was out of.'),
      title: z.string().optional().describe('Which paper: "Physics 2023 board paper", "Unit test 2".'),
      paper_id: z.string().optional().describe('The stored paper it belongs to, when it is one of the papers on file.'),
      on_date: z.string().optional().describe('YYYY-MM-DD it was sat. Defaults to today.'),
    },
    approvalSpec: (args) => ({
      action: 'record_mark', recipient: 'your marks', channel: 'own-store',
      words: `Record ${args.scored} out of ${args.out_of} in ${args.subject}${args.title ? ` for ${args.title}` : ''}.`,
      payload: { subject: args.subject, scored: args.scored, out_of: args.out_of },
    }),
    handler: (args) => {
      const row = study.addMark({
        subject: args.subject, paperId: args.paper_id || null, title: args.title || null,
        scored: args.scored, outOf: args.out_of, onDate: args.on_date || null,
      });
      return { data: { mark: row, percent: Math.round((Number(row.scored) / Number(row.out_of)) * 1000) / 10 } };
    },
    summary: (a) => `${a.scored}/${a.out_of} in ${a.subject}`,
  },
  {
    name: 'read_marks_trend',
    title: 'Marks per subject, and which way they are going',
    description: 'Every mark on file, grouped by subject, with the average, the best and the worst, and the change from the first paper to the last. It says "not enough marks to say" when there is only one, rather than calling a single mark a trend.',
    scope: 'R',
    status: 'ours',
    built: 'real',
    source: study.SOURCE.marks,
    input: { subject: z.string().optional() },
    handler: ({ subject }) => {
      const rows = study.marksFor({ subject: subject || null });
      return {
        data: {
          found: rows.length,
          subjects: rows,
          reading: rows.length
            ? 'A percentage of what each paper was out of, compared paper by paper in the order they were sat. Nothing is predicted from it.'
            : 'No marks are on file. Recording one is a separate call that stops for one yes.',
        },
      };
    },
    summary: (a, env) => `${env?.data?.found ?? 0} subject(s) with marks`,
  },
  {
    name: 'plan_revision',
    title: 'Plan the revision backwards from the exam date',
    description: 'Takes the work already written down for an exam (or the topics named in the syllabus on file when no work is left) and spreads it over the days that remain before the exam, writing each piece onto its day so the week plan shows it. It plans nothing that is not on file. It stops for one yes because it writes dates.',
    scope: 'A',
    status: 'ours',
    built: 'real',
    source: study.SOURCE.exams,
    input: {
      exam_id: z.string(),
      from: z.string().optional().describe('YYYY-MM-DD to plan from. Defaults to today.'),
      skip_weekends: z.boolean().default(false),
    },
    approvalSpec: (args) => {
      if (!study.examById(args.exam_id)) throw new ToolError('NO_EXAM', `No exam ${args.exam_id}. Nothing was planned.`);
      return {
        action: 'plan_revision', recipient: 'your week', channel: 'own-store',
        words: `Plan the revision for that exam over the days that are left${args.from ? ` from ${args.from}` : ''}.`,
        payload: { exam_id: args.exam_id },
      };
    },
    handler: (args) => {
      const out = study.planBackwards({ examId: args.exam_id, from: args.from || null, skipWeekends: Boolean(args.skip_weekends) });
      return {
        data: {
          ...out,
          next: 'The plan is in the task list as planned days, so week (op plan) in the time area shows it. Nothing was added to the work itself.',
        },
      };
    },
    summary: (a, env) => `${env?.data?.plan?.length ?? 0} day(s) planned`,
  },
  {
    name: 'mark_revised',
    title: 'Mark a piece of exam work revised, or say what slipped',
    description: 'Marks one piece of work as revised (or back to not revised), and writes the note against it when there is one. The note is kept with the task, so what slipped and why is on the record rather than in a message.',
    scope: 'A',
    status: 'ours',
    built: 'real',
    source: study.SOURCE.exams,
    input: {
      work_id: z.string().describe('The work id from exams (op read) or exams (op slipped).'),
      done: z.boolean().default(true),
      note: z.string().optional().describe('What happened: "half of it", "moved to Sunday".'),
    },
    approvalSpec: (args) => {
      const row = study.workById(args.work_id);
      if (!row) throw new ToolError('NO_WORK', `No piece of work ${args.work_id}. Nothing was written.`);
      return {
        action: 'mark_revised', recipient: 'your task list', channel: 'own-store',
        words: `Mark "${row.what}" ${args.done === false ? 'not revised' : 'revised'}${args.note ? `: ${args.note}` : ''}.`,
        payload: { work_id: args.work_id, done: args.done !== false },
      };
    },
    handler: (args) => {
      const row = study.markRevised({ workId: args.work_id, done: args.done !== false, note: args.note || null });
      return { data: { work: row, done: Boolean(row.done_at), note: row.task_notes || null } };
    },
    summary: (a, env) => `${env?.data?.done ? 'revised' : 'not revised'}: ${a.work_id}`,
  },
  {
    name: 'read_what_slipped',
    title: 'What slipped',
    description: 'The work whose day has passed and whose task was never marked revised, with how many days late it is. It reads the task list, so a task marked done somewhere else is not reported as slipped.',
    scope: 'R',
    status: 'ours',
    built: 'real',
    source: study.SOURCE.exams,
    input: {
      exam_id: z.string().optional(),
      today: z.string().optional().describe('YYYY-MM-DD to measure against. Defaults to today.'),
    },
    handler: ({ exam_id, today }) => {
      const rows = study.slippedWork({ examId: exam_id || null, today: today || null });
      return {
        data: {
          found: rows.length,
          slipped: rows,
          reading: rows.length
            ? 'Work with a date that has passed and no revision marked. Marking it revised, or moving its day, is a separate call.'
            : 'Nothing has slipped: every piece of work with a date has either been marked revised or is not due yet.',
        },
      };
    },
    summary: (a, env) => `${env?.data?.found ?? 0} slipped`,
  },
  {
    name: 'revision_sheet_for_document_maker',
    title: 'Hand the exam to the document maker as a revision sheet',
    description: 'Builds the exact payload the everyday area\'s document maker takes — title, subtitle, blocks — from this exam\'s own rows: what is still to do, what slipped, what is done, the syllabus topics and the marks with their trend. It writes no file itself: pass the payload to the everyday area\'s documents (op make) and a real PDF comes back. Reads only.',
    scope: 'R',
    status: 'ours',
    built: 'real',
    source: study.SOURCE.exams,
    input: { exam_id: z.string() },
    handler: ({ exam_id }) => {
      const payload = study.revisionSheet({ examId: exam_id });
      return {
        data: {
          document: payload,
          next: 'Give this object to the everyday area\'s documents (op make): title, subtitle, meta, blocks and footer_note. That call stops for one yes, sets the PDF and files it.',
        },
      };
    },
    summary: (a) => `revision sheet payload for ${a.exam_id}`,
  },
];


// ---- the documents an exam season actually needs ---------------------------
//
// Four makers that turn what is already stored into a real file: a question
// paper from the syllabus and the papers on file, the answer key for a paper, a
// revision sheet backwards from the exam, and a marks sheet. None of them writes
// a question or an answer: the words come from the caller, the structure comes
// from the book, and what the book could not supply is listed rather than made up.

const wordsOf = (s) => String(s || '').trim();

// Nowhere to keep a made file is a refusal before the owner is asked, not an
// ENOENT after the yes.
function noSinkYet() {
  if (!canKeepDocuments()) {
    throw new ToolError('NO_FILE_STORE', 'This deployment has no file store and no writable scratch space, so a document could not be kept or handed back. Nothing was made.');
  }
}

export const educationDocumentTools = [
  {
    name: 'make_question_paper',
    title: 'Set a question paper from the syllabus and the papers on file',
    description: 'Builds a question paper as a real PDF: the topics come from the syllabus stored for the subject, the shape comes from the papers already on file for it, and the questions are the ones the caller writes. Given no questions, it sets the paper as numbered blank space under each topic, with the marks, and says plainly that the questions are still to be written. Files the paper in this area. Writes a file, so it stops for one yes.',
    scope: 'A',
    status: 'ours',
    built: 'real',
    source: study.SOURCE.papers,
    input: {
      subject: z.string().describe('The subject the paper is for.'),
      class_name: z.string().optional(),
      title: z.string().optional().describe('What to call the paper. Defaults to "<subject> question paper".'),
      duration_minutes: z.number().int().min(10).max(360).optional().describe('How long the paper is.'),
      total_marks: z.number().int().min(1).max(500).optional(),
      questions: z.array(z.object({
        topic: z.string().optional().describe('Which topic it comes from, when it maps to one.'),
        text: z.string().describe('The question itself, in the caller\'s words.'),
        marks: z.number().int().min(1).optional(),
      })).default([]).describe('The questions. Leave empty to set the structure only.'),
    },
    approvalSpec: (args) => {
      noSinkYet();
      const syllabus = study.syllabusFor({ subject: args.subject, className: args.class_name || null });
      if (!syllabus) throw new ToolError('NO_SUBJECT', `No syllabus on file for ${args.subject}. Store it first (syllabus op add): a paper is set from a syllabus, not invented. Nothing was made.`);
      const title = wordsOf(args.title) || `${args.subject} question paper`;
      return {
        action: 'make_paper', recipient: 'your documents', channel: 'own-store',
        words: `Set the ${title}${Array.isArray(args.questions) && args.questions.length ? `, ${args.questions.length} question(s) as written` : ', structure only'}.`,
        payload: { subject: args.subject, questions: Array.isArray(args.questions) ? args.questions.length : 0 },
      };
    },
    handler: async (args, ctx) => {
      const syllabus = study.syllabusFor({ subject: args.subject, className: args.class_name || null });
      if (!syllabus) throw new ToolError('NO_SUBJECT', `No syllabus on file for ${args.subject}. Nothing was made.`);
      const topics = String(syllabus.topics || '').split(',').map((t) => t.trim()).filter(Boolean);
      const papers = study.papersOnFile({ subject: args.subject, className: args.class_name || null });
      const questions = Array.isArray(args.questions) ? args.questions.filter((q) => wordsOf(q && q.text)) : [];
      const title = wordsOf(args.title) || `${args.subject} question paper`;
      const blocks = [];
      const used = new Set();
      if (questions.length) {
        blocks.push({ type: 'heading', text: 'Questions' });
        questions.forEach((q, i) => {
          const marks = q.marks ? ` [${q.marks} marks]` : '';
          blocks.push({ type: 'paragraph', text: `${i + 1}. ${wordsOf(q.text)}${marks}` });
          if (q.topic && topics.includes(q.topic)) used.add(q.topic);
        });
      } else {
        const list = topics.length ? topics : ['The syllabus on file names no topics'];
        list.forEach((topic, i) => {
          blocks.push({ type: 'heading', text: `${i + 1}. ${topic}` });
          blocks.push({ type: 'paragraph', text: 'Questions for this topic: ______________________________' });
        });
      }
      const gaps = [];
      if (!questions.length) gaps.push('the questions: this build sets the paper, it does not write them');
      if (!topics.length) gaps.push('the topic list: the syllabus on file names none');
      if (!papers.length) gaps.push('past papers: none on file for this subject, so the shape was not modelled on any');
      const { makeAndFile } = await import('../../documents/make.mjs');
      const made = await makeAndFile(ctx, {
        title,
        subtitle: [args.subject, args.class_name, args.duration_minutes ? `${args.duration_minutes} minutes` : null, args.total_marks ? `${args.total_marks} marks` : null].filter(Boolean).join(' · '),
        meta: [
          `Topics from the syllabus on file: ${topics.length}`,
          `Past papers on file for this subject: ${papers.length}`,
          questions.length ? `Questions written by the caller: ${questions.length}` : 'Questions: still to be written',
        ],
        blocks,
        kind: 'question_paper',
        footerNote: 'Set by Sangati from the syllabus and papers on file. The questions are the caller\'s.',
      });
      return {
        data: {
          ...made,
          paper: { subject: args.subject, topics_from_syllabus: topics, topics_used: [...used], papers_on_file: papers.length, questions: questions.length },
          could_not_fill: gaps,
        },
      };
    },
    summary: (a) => `question paper for ${a.subject}`,
  },
  {
    name: 'make_answer_key',
    title: 'Set the answer key for a paper already stored',
    description: 'Takes a paper already on file and sets its answer key as a real PDF: the paper\'s own text, question by question, with the answers the caller gives. Given no answers it sets the questions with space for each answer and says the answers are still to be written. Nothing is invented. Writes a file, so it stops for one yes.',
    scope: 'A',
    status: 'ours',
    built: 'real',
    source: study.SOURCE.papers,
    input: {
      paper_id: z.string().describe('The paper on file, from papers op list.'),
      answers: z.array(z.object({
        question: z.string().optional().describe('The question, when it is short enough to repeat.'),
        answer: z.string().describe('The answer, in the caller\'s words.'),
        marks: z.number().int().min(1).optional(),
      })).default([]),
    },
    approvalSpec: (args) => {
      noSinkYet();
      const paper = study.paperById(args.paper_id);
      if (!paper) throw new ToolError('NO_PAPER', `No paper ${args.paper_id} on file. Store it first (papers op add). Nothing was made.`);
      return {
        action: 'make_answer_key', recipient: 'your documents', channel: 'own-store',
        words: `Set the answer key for "${paper.title}"${Array.isArray(args.answers) && args.answers.length ? `, ${args.answers.length} answer(s)` : ', answers still to be written'}.`,
        payload: { paper_id: paper.id, answers: Array.isArray(args.answers) ? args.answers.length : 0 },
      };
    },
    handler: async (args, ctx) => {
      const paper = study.paperById(args.paper_id);
      if (!paper) throw new ToolError('NO_PAPER', `No paper ${args.paper_id} on file. Nothing was made.`);
      const answers = Array.isArray(args.answers) ? args.answers.filter((a) => wordsOf(a && a.answer)) : [];
      const blocks = [{ type: 'heading', text: 'The paper it keys' }, { type: 'paragraph', text: `${paper.title}${paper.year ? ` · ${paper.year}` : ''}` }];
      if (answers.length) {
        blocks.push({ type: 'heading', text: 'Answers' });
        answers.forEach((a, i) => {
          if (wordsOf(a.question)) blocks.push({ type: 'paragraph', text: `Q${i + 1}. ${wordsOf(a.question)}` });
          blocks.push({ type: 'paragraph', text: `A${i + 1}. ${wordsOf(a.answer)}${a.marks ? ` [${a.marks} marks]` : ''}` });
        });
      } else {
        blocks.push({ type: 'heading', text: 'Answers' });
        blocks.push({ type: 'paragraph', text: 'The answers are still to be written: this build sets the key, it does not solve the paper.' });
      }
      const { makeAndFile } = await import('../../documents/make.mjs');
      const made = await makeAndFile(ctx, {
        title: `Answer key · ${paper.title}`,
        subtitle: [paper.subject, paper.year ? String(paper.year) : null].filter(Boolean).join(' · '),
        meta: [`Answers written by the caller: ${answers.length}`],
        blocks,
        kind: 'answer_key',
        footerNote: 'Set by Sangati from the paper on file. The answers are the caller\'s.',
      });
      return { data: { ...made, key: { paper: paper.title, answers: answers.length }, could_not_fill: answers.length ? [] : ['the answers: this build sets the key, it does not solve the paper'] } };
    },
    summary: (a) => `answer key for ${a.paper_id}`,
  },
  {
    name: 'make_revision_sheet',
    title: 'Set a revision sheet backwards from the exam',
    description: 'Builds a revision sheet as a real PDF from the syllabus on file and the exam date: the days that are left, and the topics split across them in the order they are written in the syllabus. It decides no content and adds no advice. Writes a file, so it stops for one yes.',
    scope: 'A',
    status: 'ours',
    built: 'real',
    source: study.SOURCE.syllabus,
    input: {
      subject: z.string(),
      exam_on: z.string().describe('YYYY-MM-DD, the day of the exam.'),
      class_name: z.string().optional(),
      from: z.string().optional().describe('YYYY-MM-DD to revise from. Defaults to today.'),
    },
    approvalSpec: (args) => {
      noSinkYet();
      const syllabus = study.syllabusFor({ subject: args.subject, className: args.class_name || null });
      if (!syllabus) throw new ToolError('NO_SUBJECT', `No syllabus on file for ${args.subject}. Nothing was made.`);
      if (!isRealDate(String(args.exam_on || ''))) throw new ToolError('BAD_DATE', 'The exam date has to be YYYY-MM-DD. Nothing was made.');
      if (!String(syllabus.topics || '').trim()) throw new ToolError('NO_TOPICS', `The syllabus for ${args.subject} names no topics, so there is nothing to spread across the days. Nothing was made.`);
      return {
        action: 'make_revision_sheet', recipient: 'your documents', channel: 'own-store',
        words: `Set the revision sheet for ${args.subject} backwards from ${args.exam_on}.`,
        payload: { subject: args.subject, exam_on: args.exam_on },
      };
    },
    handler: async (args, ctx) => {
      const syllabus = study.syllabusFor({ subject: args.subject, className: args.class_name || null });
      if (!syllabus) throw new ToolError('NO_SUBJECT', `No syllabus on file for ${args.subject}. Nothing was made.`);
      const topics = String(syllabus.topics || '').split(',').map((t) => t.trim()).filter(Boolean);
      if (!topics.length) throw new ToolError('NO_TOPICS', `The syllabus for ${args.subject} names no topics. Nothing was made.`);
      const from = args.from || ymd();
      const days = Math.max(1, daysBetween(args.exam_on, from) + 1);
      const perDay = Math.ceil(topics.length / days);
      const rows = [];
      for (let d = 0; d < days; d += 1) {
        const dayTopics = topics.slice(d * perDay, (d + 1) * perDay);
        rows.push([String(d + 1), dayTopics.length ? dayTopics.join(', ') : '—']);
      }
      const { makeAndFile } = await import('../../documents/make.mjs');
      const made = await makeAndFile(ctx, {
        title: `Revision sheet · ${args.subject}`,
        subtitle: `${from} to ${args.exam_on} · ${days} day(s) · ${topics.length} topic(s)`,
        meta: [`From the syllabus on file for ${args.subject}`],
        blocks: [
          { type: 'paragraph', text: 'The topics below are the ones the syllabus on file names, in its order, split evenly across the days that are left. What to do on each day is the reader\'s, not this build\'s.' },
          { type: 'table', columns: [{ header: 'Day', width: 40 }, { header: 'Topics', width: 460 }], rows },
        ],
        kind: 'revision_sheet',
        footerNote: 'Set by Sangati from the syllabus on file.',
      });
      return { data: { ...made, revision: { subject: args.subject, days, topics: topics.length, exam_on: args.exam_on } } };
    },
    summary: (a) => `revision sheet for ${a.subject}`,
  },
  {
    name: 'make_marksheet',
    title: 'Set the marks sheet for a subject',
    description: 'Every mark on file for a subject as one page: each paper, what was scored, out of what, the percentage, and the average with the best and the worst. It prints only marks that were recorded; a paper nobody marked is absent, not a zero. Writes a file, so it stops for one yes.',
    scope: 'A',
    status: 'ours',
    built: 'real',
    source: study.SOURCE.marks,
    input: { subject: z.string().optional().describe('Leave it out for every subject on file.') },
    approvalSpec: (args) => {
      noSinkYet();
      const rows = study.marksFor({ subject: args.subject || null });
      if (!rows.length) throw new ToolError('NO_MARKS', `No marks on file${args.subject ? ` for ${args.subject}` : ''}, so there is no sheet to make. Record a mark first (papers op mark). Nothing was made.`);
      return {
        action: 'make_marksheet', recipient: 'your documents', channel: 'own-store',
        words: `Set the marks sheet${args.subject ? ` for ${args.subject}` : ''}, ${rows.length} mark(s) on file.`,
        payload: { subject: args.subject || null, marks: rows.length },
      };
    },
    handler: async (args, ctx) => {
      const rows = study.marksFor({ subject: args.subject || null });
      if (!rows.length) throw new ToolError('NO_MARKS', 'No marks on file. Nothing was made.');
      const table = rows.map((r) => [r.subject, r.title || '—', r.on_date || '—', String(r.scored), String(r.out_of), `${Math.round((Number(r.scored) / Number(r.out_of)) * 1000) / 10}%`]);
      const scored = rows.reduce((n, r) => n + Number(r.scored), 0);
      const outOf = rows.reduce((n, r) => n + Number(r.out_of), 0);
      const { makeAndFile } = await import('../../documents/make.mjs');
      const made = await makeAndFile(ctx, {
        title: `Marks sheet${args.subject ? ` · ${args.subject}` : ''}`,
        subtitle: `${rows.length} mark(s) on file · overall ${Math.round((scored / outOf) * 1000) / 10}%`,
        meta: ['Only marks recorded in this book. A paper nobody marked is absent, not a zero.'],
        blocks: [
          { type: 'table', columns: [{ header: 'Subject', width: 110 }, { header: 'Paper', width: 170 }, { header: 'On', width: 80 }, { header: 'Scored', width: 60, align: 'right' }, { header: 'Out of', width: 60, align: 'right' }, { header: 'Percent', width: 60, align: 'right' }], rows: table },
          { type: 'paragraph', text: `Total: ${scored} out of ${outOf}, ${Math.round((scored / outOf) * 1000) / 10}%.` },
        ],
        kind: 'marks_sheet',
        footerNote: 'Set by Sangati from the marks on file.',
      });
      return { data: { ...made, marks: { count: rows.length, scored, out_of: outOf } } };
    },
    summary: (a) => `marks sheet${a.subject ? ` for ${a.subject}` : ''}`,
  },
];


// ---- what the book can answer about its own study data ---------------------
export const educationInsightTools = [
  {
    name: 'syllabus_coverage',
    title: 'How much of the syllabus the papers on file cover',
    description: 'Topic by topic: how many of the papers on file mention it, and the latest year one did. A topic no paper mentions is named as uncovered rather than assumed taught. Reads only, and it counts what is written down, not what was taught.',
    scope: 'R',
    status: 'ours',
    built: 'real',
    source: study.SOURCE.syllabus,
    input: {
      subject: z.string().describe('The subject whose syllabus to read.'),
      class_name: z.string().optional(),
    },
    handler: ({ subject, class_name }) => {
      const out = study.topicCoverage({ subject, className: class_name || null });
      if (!out) throw new ToolError('NO_SUBJECT', `No syllabus on file for ${subject}. Store it first (syllabus op add).`);
      const uncovered = out.topics.filter((t) => !t.papers).map((t) => t.topic);
      return {
        data: {
          ...out,
          uncovered,
          reading: uncovered.length
            ? `${uncovered.length} topic(s) have no paper on file: ${uncovered.join(', ')}. That means no stored paper mentions them, not that they were never taught.`
            : 'Every topic in the syllabus is mentioned by at least one paper on file.',
        },
      };
    },
    summary: (a, env) => `${env?.data?.topics?.filter((t) => t.papers).length ?? 0}/${env?.data?.topics?.length ?? 0} topics covered`,
  },
  {
    name: 'move_exam',
    title: 'Move an exam to another day',
    description: 'Changes an exam\'s date, and the calendar booking with it. Work dated after the new exam day is refused before anything changes, because work before an exam has to be before it. It stops for one yes.',
    scope: 'A',
    status: 'ours',
    built: 'real',
    source: study.SOURCE.exams,
    input: {
      exam_id: z.string().describe('The exam, from exams op read.'),
      on: z.string().describe('The new date, YYYY-MM-DD.'),
      start_time: z.string().optional().describe('HH:MM, if the time changes too.'),
      duration_minutes: z.number().int().min(15).max(600).optional(),
    },
    approvalSpec: (args) => {
      const exam = study.examById(args.exam_id);
      if (!exam) throw new ToolError('NO_EXAM', `No exam ${args.exam_id}. Nothing was changed.`);
      if (!isRealDate(String(args.on || ''))) throw new ToolError('BAD_DATE', 'The new date has to be a real day as YYYY-MM-DD. Nothing was changed.');
      if (String(args.on) < ymd()) throw new ToolError('DATE_IN_PAST', `The new date ${args.on} has already passed. Nothing was changed.`);
      const work = study.examById(exam.id) ? (study.examsAhead({ daysAhead: 400 }).find((e) => e.id === exam.id) || { work: [] }).work : [];
      const late = work.filter((w) => w.due_on && String(w.due_on) > String(args.on));
      if (late.length) throw new ToolError('WORK_AFTER_EXAM', `${late.length} piece(s) of work are due after ${args.on}. Move the work first. Nothing was changed.`);
      return {
        action: 'move_exam', recipient: 'your calendar', channel: 'own-store',
        words: `Move the ${exam.subject} exam from ${exam.on_date} to ${args.on}${args.start_time ? `, at ${args.start_time}` : ''}.`,
        payload: { exam_id: exam.id, from: exam.on_date, to: args.on },
      };
    },
    handler: (args) => {
      const exam = study.moveExam({ examId: args.exam_id, onDate: args.on, startTime: args.start_time || null, durationMinutes: args.duration_minutes ?? null });
      return { data: { exam, note: 'The calendar booking was moved with it. The work before it did not change.' } };
    },
    summary: (a) => `exam moved to ${a.on}`,
  },
  {
    name: 'exam_clashes',
    title: 'Exams that sit too close together',
    description: 'Exams in the window that fall on the same day, or closer together than the gap given, so a clash is visible before it is a problem. Reads only.',
    scope: 'R',
    status: 'ours',
    built: 'real',
    source: study.SOURCE.exams,
    input: {
      days_ahead: z.number().int().min(1).max(400).default(90),
      gap_days: z.number().int().min(1).max(14).default(2).describe('Two exams closer together than this many days count as a clash.'),
    },
    handler: ({ days_ahead = 90, gap_days = 2 }) => {
      const out = study.examClashes({ daysAhead: days_ahead, gapDays: gap_days });
      return {
        data: {
          ...out,
          reading: out.clashes.length
            ? 'Each pair is listed with the days between them. Nothing here decides what to do about it.'
            : `No two exams in the next ${days_ahead} days are closer than ${gap_days} day(s).`,
        },
      };
    },
    summary: (a, env) => `${env?.data?.clashes?.length ?? 0} clash(es)`,
  },  {
    name: 'read_exam_countdown',
    title: 'Each exam ahead, and what is left to do for it',
    description: 'Every exam in the window with the days left, how much of the work written down for it is done, and the next thing not done. Counted only from the work rows on file: an exam with no work planned reads as no work, not as nothing to do. Reads only.',
    scope: 'R',
    status: 'ours',
    built: 'real',
    source: study.SOURCE.exams,
    input: { days_ahead: z.number().int().min(1).max(365).default(60) },
    handler: ({ days_ahead = 60 }) => {
      const rows = study.examCountdown({ daysAhead: days_ahead });
      return {
        data: {
          days_ahead, count: rows.length, exams: rows,
          nothing_yet: rows.length ? undefined : nothingYet('an exam', 'education exams (op add)'),
          reading: 'Days left is counted from today to the exam date. Work is what was written down for that exam, and a task ticked off elsewhere shows as done only when the list was read again.',
        },
      };
    },
    summary: (a, env) => `${env?.data?.count ?? 0} exam(s) ahead`,
  },
  {
    name: 'read_topic_gaps',
    title: 'The syllabus topics no stored paper covers',
    description: 'Takes the topics named on the syllabus and reports which of them no stored paper mentions, with the best paper for the ones that are covered. It is the list to ask for next, not a claim about what the exam will ask. Reads only.',
    scope: 'R',
    status: 'ours',
    built: 'real',
    source: study.SOURCE.syllabus,
    input: {
      subject: z.string().describe('The subject whose syllabus to compare.'),
      class_name: z.string().optional(),
    },
    handler: ({ subject, class_name }) => ({ data: study.topicGaps({ subject, className: class_name || null }) }),
    summary: (a, env) => `${env?.data?.uncovered?.length ?? 0} topic(s) with no paper`,
  },

];

// The vertical, declared once the tools are: the four makers below belong to it.
export const educationVertical = {
  id: 'education',
  name: 'Education',
  mcpName: 'sangati-education',
  summary: 'The syllabus a subject is taught from, the past papers on file and the ones that match a topic, the exam dates with the work due before them written into the week plan, and the documents an exam season needs: a question paper, an answer key, a revision sheet and a marks sheet.',
  tools: mergedTools('education', [
    ...educationTools,
    ...educationDocumentTools,
    ...educationInsightTools,
    ...educationReportTools,
    ...educationSheetTools,
    workedSolution,
    markingCheck,
    educationChart,
      rulesTool('education', 'studies'),
    findTool('education'),
]),
};
