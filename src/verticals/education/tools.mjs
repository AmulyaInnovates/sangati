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
import { ToolError } from '../../shared/registry.mjs';
import { mergedTools } from '../../shared/merge.mjs';
import { daysBetween, ymd } from '../../shared/time.mjs';
import * as study from './store.mjs';
import * as everyday from '../everyday/store.mjs';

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
      path: z.string().optional().describe('Path to the syllabus file on this machine: text, CSV or PDF.'),
      topics: z.array(z.string()).optional().describe('The topics, when they are already separated out.'),
    },
    approvalSpec: (args) => ({
      action: 'store_syllabus',
      recipient: 'your documents',
      channel: 'own-store',
      words: `Keep the ${args.subject}${args.class_name ? ` (${args.class_name})` : ''} syllabus.`,
      payload: { subject: args.subject, class_name: args.class_name || null },
    }),
    handler: (args) => {
      const { body, sourcePath } = textFrom({ text: args.text, path: args.path, what: 'syllabus' });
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
      path: z.string().optional().describe('Path to the paper file on this machine: text, CSV or PDF.'),
      topics: z.array(z.string()).optional().describe('The topics the paper covered.'),
    },
    approvalSpec: (args) => ({
      action: 'store_paper',
      recipient: 'your documents',
      channel: 'own-store',
      words: `Keep the paper "${args.title}" for ${args.subject}${args.year ? `, ${args.year}` : ''}.`,
      payload: { subject: args.subject, title: args.title, year: args.year ?? null },
    }),
    handler: (args) => {
      const { body, sourcePath } = textFrom({ text: args.text, path: args.path, what: 'paper' });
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
    name: 'list_papers',
    title: 'The papers on file',
    description: 'Every past paper kept, with its subject, year and topics, filtered by subject, class or year. Reads only.',
    scope: 'R',
    status: 'ours',
    built: 'real',
    source: study.SOURCE.papers,
    input: {
      subject: z.string().optional(),
      class_name: z.string().optional(),
      year: z.number().int().optional(),
    },
    handler: ({ subject, class_name, year }) => {
      const rows = study.papersOnFile({ subject: subject || null, className: class_name || null, year: year ?? null });
      return {
        data: {
          found: rows.length,
          papers: rows,
          reading: rows.length
            ? 'The papers kept in this area. A paper that was never stored is not here, and this build does not go looking for one.'
            : 'No paper is on file for that. Storing one is a separate call that stops for one yes.',
        },
      };
    },
    summary: (a, env) => `${env?.data?.found ?? 0} paper(s)`,
  },
  {
    name: 'match_papers',
    title: 'The papers that cover a topic',
    description: 'Looks for a topic inside the papers on file: the title, the topics listed for the paper, and the words in the paper itself. It reports how many times the topic appears and shows the sentence around it, so the caller can judge. It never invents a paper and never says a paper covers something it does not.',
    scope: 'R',
    status: 'ours',
    built: 'real',
    source: study.SOURCE.papers,
    input: {
      topic: z.string().describe('The topic to look for: "Ohm\'s law", "trigonometry", "balance sheet".'),
      subject: z.string().optional(),
    },
    handler: ({ topic, subject }) => {
      const rows = study.matchPapers({ topic, subject: subject || null });
      return {
        data: {
          topic,
          found: rows.length,
          papers: rows,
          reading: rows.length
            ? 'Counted hits inside the stored text, not a judgement of how well a paper covers the topic. Read the excerpt before relying on it.'
            : 'No stored paper mentions that topic. Nothing was made up to fill the gap.',
        },
      };
    },
    summary: (a, env) => `${env?.data?.found ?? 0} paper(s) on "${a.topic}"`,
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
    approvalSpec: (args) => ({
      action: 'add_exam',
      recipient: 'your calendar',
      channel: 'own-store',
      words: `Put the ${args.subject} exam on ${args.on} in the calendar${Array.isArray(args.work) && args.work.length ? `, with ${args.work.length} piece(s) of work before it` : ''}.`,
      payload: { subject: args.subject, on: args.on, work: Array.isArray(args.work) ? args.work.length : 0 },
    }),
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
    approvalSpec: (args) => ({
      action: 'add_exam_work',
      recipient: 'your task list',
      channel: 'own-store',
      words: `Add "${args.what}"${args.due_on ? ` due ${args.due_on}` : ''} before that exam.`,
      payload: { exam_id: args.exam_id, what: args.what, due_on: args.due_on || null },
    }),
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
];

export const educationVertical = {
  id: 'education',
  name: 'Education',
  mcpName: 'sangati-education',
  summary: 'The syllabus a subject is taught from, the past papers on file and the ones that match a topic, and the exam dates with the work due before them written into the week plan.',
  tools: mergedTools('education', [
    ...educationTools,
  ]),
};
