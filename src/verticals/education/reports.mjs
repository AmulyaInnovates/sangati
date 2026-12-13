// Two files a parent or a tutor asks for by name: how the term is going, and a
// plan for the days before an exam.
//
// Both are built only from rows already on file. The report says what it cannot
// say (a subject with one mark has no trend), and the plan uses the topics the
// syllabus names, spread over the days left, rather than inventing what to study.

import { z } from 'zod';
import { ToolError } from '../../shared/tool-error.mjs';
import { ymd, addDays, daysBetween } from '../../shared/time.mjs';
import * as study from './store.mjs';

const wordsOf = (s) => String(s == null ? '' : s).replace(/\s+/g, ' ').trim();

export const educationReportTools = [
  {
    name: 'progress_report',
    title: 'How the term is going, as a file',
    description: 'Builds a report of the marks on file: each subject with its papers, its average, its best and worst, and which way it is going. A subject with a single mark is shown without a trend, because one mark is not a direction.',
    scope: 'A',
    status: 'ours',
    built: 'real',
    source: 'sangati.education.reports: edu_marks, edu_papers, edu_exams',
    input: {
      subject: z.string().optional().describe('Only this subject. Omit for every subject on file.'),
      title: z.string().optional().describe('What to call the report.'),
    },
    requiresApproval: () => true,
    approvalSpec: (args) => {
      const rows = study.marksFor({ subject: args.subject || null });
      if (!rows.length) throw new ToolError('NO_MARKS', 'No marks are on file, so there is nothing to report. Record a mark first; nothing was made.');
      return {
        action: 'make_progress_report', recipient: 'your documents', channel: 'file',
        words: `Make a progress report from ${rows.reduce((n, r) => n + r.papers, 0)} mark(s) across ${rows.length} subject(s).`,
        payload: { subjects: rows.length },
      };
    },
    handler: async (args, ctx) => {
      const rows = study.marksFor({ subject: args.subject || null });
      if (!rows.length) throw new ToolError('NO_MARKS', 'No marks are on file. Nothing was made.');
      const blocks = [];
      const table = rows.map((r) => [
        r.subject,
        String(r.papers),
        `${r.average}%`,
        `${r.best}% / ${r.worst}%`,
        r.papers < 2 ? 'one mark, no direction yet' : `${r.direction}${r.direction === 'up' || r.direction === 'down' ? ` ${Math.abs(r.change)} points` : ''}`,
      ]);
      blocks.push({ type: 'table', columns: [
        { header: 'Subject', width: 150 }, { header: 'Papers', width: 60 }, { header: 'Average', width: 70 },
        { header: 'Best / worst', width: 100 }, { header: 'Going', width: 140 },
      ], rows: table });
      const one = rows.filter((r) => r.papers < 2).map((r) => r.subject);
      const { makeAndFile } = await import('../../documents/make.mjs');
      const made = await makeAndFile(ctx, {
        title: args.title || 'How the term is going',
        subtitle: `${rows.length} subject(s), ${rows.reduce((n, r) => n + r.papers, 0)} mark(s) on file · ${ymd()}`,
        meta: ['Every figure here is a mark already recorded. Nothing was estimated.'],
        blocks,
        kind: 'progress_report',
        footerNote: one.length ? `No trend for ${one.join(', ')}: one mark is not a direction.` : 'Made from the marks on file by Sangati.',
      });
      return { data: { ...made, subjects: rows.length, marks: rows.reduce((n, r) => n + r.papers, 0), reading: 'Built from the marks on file only. A subject with one mark is shown without a trend.' } };
    },
    summary: (a, env) => `progress across ${env?.data?.subjects || 0} subject(s)`,
  },

  {
    name: 'revision_plan_file',
    title: 'A revision plan for the days before an exam',
    description: 'Puts the topics the syllabus names onto the days left before an exam, as a file. It does not invent what to study: if the syllabus names no topics, it says so and makes nothing.',
    scope: 'A',
    status: 'ours',
    built: 'real',
    source: 'sangati.education.reports: edu_syllabus topics and edu_exams',
    input: {
      exam_id: z.string().describe('The exam, from exams op read.'),
      days: z.number().int().min(1).max(60).optional().describe('How many days before the exam to plan over. Defaults to the days left.'),
    },
    requiresApproval: () => true,
    approvalSpec: (args) => {
      const exam = study.examById(args.exam_id);
      if (!exam) throw new ToolError('NO_EXAM', `No exam ${args.exam_id} on file. exams op read hands out the real ids. Nothing was made.`);
      const topics = study.topicsOf(study.syllabusFor({ subject: exam.subject }));
      if (!topics.length) throw new ToolError('NO_TOPICS', `The syllabus on file for ${exam.subject} names no topics, so there is nothing to spread across the days. Nothing was made.`);
      return {
        action: 'make_revision_plan', recipient: 'your documents', channel: 'file',
        words: `Make a revision plan for ${exam.subject} on ${exam.on_date} from ${topics.length} topic(s) the syllabus names.`,
        payload: { exam_id: exam.id, topics: topics.length },
      };
    },
    handler: async (args, ctx) => {
      const exam = study.examById(args.exam_id);
      if (!exam) throw new ToolError('NO_EXAM', `No exam ${args.exam_id}. Nothing was made.`);
      const topics = study.topicsOf(study.syllabusFor({ subject: exam.subject }));
      if (!topics.length) throw new ToolError('NO_TOPICS', `The syllabus for ${exam.subject} names no topics. Nothing was made.`);
      const left = Math.max(1, daysBetween(ymd(), exam.on_date));
      const span = Math.min(args.days || left, left);
      // Spread the topics across the days left, in syllabus order, so the last one
      // lands close to the exam instead of the whole plan crowding into the first
      // few days. A day with no new topic is left for revising the ones before it.
      const rows = [];
      for (let d = 0; d < span; d += 1) {
        const from = Math.floor((d * topics.length) / span);
        const to = Math.floor(((d + 1) * topics.length) / span);
        const slice = topics.slice(from, to);
        if (slice.length) rows.push([ymd(addDays(d)), slice.join('; ')]);
      }
      const { makeAndFile } = await import('../../documents/make.mjs');
      const made = await makeAndFile(ctx, {
        title: `Revision plan · ${exam.subject}`,
        subtitle: `${exam.on_date} · ${left} day(s) left · ${topics.length} topic(s) from the syllabus`,
        meta: ['The topics are the ones the syllabus on file names, in its order. Nothing was added.'],
        blocks: [
          { type: 'table', columns: [{ header: 'Day', width: 90 }, { header: 'Topics', width: 420 }], rows },
        ],
        kind: 'revision_plan',
        footerNote: 'Spread over the days left, in syllabus order; a day with no new topic is left for revising the ones before it. Made by Sangati from the syllabus on file.',
      });
      return { data: { ...made, days: rows.length, topics: topics.length, reading: `${topics.length} topic(s) over ${rows.length} day(s). The order is the syllabus order; nothing was added to it.` } };
    },
    summary: (a, env) => `${env?.data?.topics || 0} topic(s) over ${env?.data?.days || 0} day(s)`,
  },
];

// ---- the sheets a person takes to a desk -----------------------------------
//
// Each of these is a request in one sentence that would otherwise get advice:
// "print me a checklist of the syllabus", "give me a log to fill in", "what is
// due before the exam, on paper", "show me the marks as a picture", "everything
// ahead, on the wall". Every row is already on file; nothing is invented, and a
// sheet with nothing to put on it refuses rather than coming back blank.

const tick = (done) => (done ? 'done' : 'to do');

const bar = (percent) => '='.repeat(Math.max(0, Math.min(20, Math.round(percent / 5))));

const monthDays = (month) => {
  const [y, m] = String(month).split('-').map(Number);
  const days = new Date(Date.UTC(y, m, 0)).getUTCDate();
  const out = [];
  for (let d = 1; d <= days; d += 1) out.push(`${month}-${String(d).padStart(2, '0')}`);
  return out;
};

const subjectsOnFile = () => {
  const names = new Set();
  for (const r of study.marksFor({})) names.add(r.subject);
  for (const s of study.syllabusOnFile()) if (s.subject) names.add(s.subject);
  for (const e of study.examsAhead({ daysAhead: 400 })) if (e.subject) names.add(e.subject);
  return [...names];
};

export const educationSheetTools = [
  {
    name: 'revision_checklist_file',
    title: 'The syllabus as a tick-box checklist',
    description: 'Prints the topics the syllabus names as a checklist with a box beside each one, so a revision session can be ticked off on paper. The topics are the ones on file, in their order; nothing is added.',
    scope: 'A',
    status: 'ours',
    built: 'real',
    source: 'sangati.education.reports: edu_syllabus topics',
    input: {
      subject: z.string().optional().describe('Only this subject. Omit for every syllabus on file.'),
      title: z.string().optional().describe('What to call the sheet.'),
    },
    requiresApproval: () => true,
    approvalSpec: (args) => {
      const rows = study.syllabusOnFile().filter((s) => !args.subject || String(s.subject).toLowerCase() === String(args.subject).trim().toLowerCase());
      const topics = rows.reduce((n, s) => n + study.topicsOf(s).length, 0);
      if (!topics) {
        throw new ToolError('NO_TOPICS', 'No syllabus on file names any topics, so there is nothing to tick off. Keep a syllabus first; nothing was made.');
      }
      return {
        action: 'make_revision_checklist', recipient: 'your documents', channel: 'file',
        words: `Make a tick-box checklist from ${topics} topic(s) across ${rows.length} syllabus${rows.length === 1 ? '' : 'es'}.`,
        payload: { topics },
      };
    },
    handler: async (args, ctx) => {
      const rows = study.syllabusOnFile().filter((s) => !args.subject || String(s.subject).toLowerCase() === String(args.subject).trim().toLowerCase());
      const lines = [];
      let topics = 0;
      for (const s of rows) {
        for (const t of study.topicsOf(s)) { lines.push([`[  ]  ${t}`, s.subject]); topics += 1; }
      }
      if (!topics) throw new ToolError('NO_TOPICS', 'No syllabus on file names any topics. Nothing was made.');
      const { makeAndFile } = await import('../../documents/make.mjs');
      const made = await makeAndFile(ctx, {
        title: args.title || 'Revision checklist',
        subtitle: `${topics} topic(s) from the syllabus on file · ${ymd()}`,
        meta: ['The topics are the ones the syllabus names, in its order. Nothing was added.'],
        blocks: [{
          type: 'table',
          columns: [{ header: 'Topic', width: 380 }, { header: 'Subject', width: 140 }],
          rows: lines,
        }],
        kind: 'revision_checklist',
        footerNote: 'Tick a box when the topic is revised. Made by Sangati from the syllabus on file.',
      });
      return { data: { ...made, topics, reading: `${topics} topic(s), one box each. The order is the syllabus order.` } };
    },
    summary: (a, env) => `${env?.data?.topics || 0} topic(s) on the checklist`,
  },

  {
    name: 'study_log_file',
    title: 'A study log to fill in, for a month',
    description: 'Prints a blank log for one month: a line for every day, with the subjects on file rotated down the page so each day has one to fill in. The sheet records what a person writes; nothing is claimed about study that did not happen.',
    scope: 'A',
    status: 'ours',
    built: 'real',
    source: 'sangati.education.reports: the subjects on file, and the calendar',
    input: {
      month: z.string().optional().describe('YYYY-MM. Defaults to this month.'),
      title: z.string().optional().describe('What to call the sheet.'),
    },
    requiresApproval: () => true,
    approvalSpec: (args) => {
      const month = String(args.month || ymd().slice(0, 7));
      if (!/^\d{4}-\d{2}$/.test(month)) throw new ToolError('BAD_MONTH', `A month is YYYY-MM, not "${args.month}". Nothing was made.`);
      const days = monthDays(month).length;
      const subjects = subjectsOnFile();
      return {
        action: 'make_study_log', recipient: 'your documents', channel: 'file',
        words: `Make a study log for ${month}: ${days} day(s)${subjects.length ? `, with ${subjects.length} subject(s) rotated down the page` : ', with the subject column blank'}.`,
        payload: { month, days },
      };
    },
    handler: async (args, ctx) => {
      const month = String(args.month || ymd().slice(0, 7));
      if (!/^\d{4}-\d{2}$/.test(month)) throw new ToolError('BAD_MONTH', `A month is YYYY-MM, not "${args.month}". Nothing was made.`);
      const days = monthDays(month);
      const subjects = subjectsOnFile();
      const rows = days.map((d, i) => [d, subjects.length ? subjects[i % subjects.length] : '', '', '']);
      const { makeAndFile } = await import('../../documents/make.mjs');
      const made = await makeAndFile(ctx, {
        title: args.title || `Study log · ${month}`,
        subtitle: `${days.length} day(s)${subjects.length ? ` · ${subjects.length} subject(s) on file` : ' · no subjects on file yet'}`,
        meta: ['A blank log. Nothing on it is a claim that the study happened.'],
        blocks: [{
          type: 'table',
          columns: [{ header: 'Date', width: 90 }, { header: 'Subject', width: 120 }, { header: 'Minutes', width: 70 }, { header: 'What I did', width: 240 }],
          rows,
        }],
        kind: 'study_log',
        footerNote: 'Fill in a line a day. Made by Sangati; the subjects are the ones on file.',
      });
      return { data: { ...made, days: days.length, subjects: subjects.length, reading: `${days.length} blank line(s), one a day${subjects.length ? ', with the subjects on file rotated down the page' : ''}.` } };
    },
    summary: (a, env) => `${env?.data?.days || 0} day(s) in the log`,
  },

  {
    name: 'exam_checklist_file',
    title: 'What is due before an exam, as a checklist',
    description: 'Prints the work due before one exam in date order, each with its box, its due date and whether it is already done. It uses the tasks the exam was written with; it does not invent work.',
    scope: 'A',
    status: 'ours',
    built: 'real',
    source: 'sangati.education.reports: edu_exams and edu_exam_work',
    input: {
      exam_id: z.string().describe('The exam, from exams op read.'),
      title: z.string().optional().describe('What to call the sheet.'),
    },
    requiresApproval: () => true,
    approvalSpec: (args) => {
      const exam = study.examById(args.exam_id);
      if (!exam) throw new ToolError('NO_EXAM', `No exam ${args.exam_id} on file. exams op read hands out the real ids. Nothing was made.`);
      const work = study.examsAhead({ daysAhead: 400 }).find((e) => e.id === exam.id)?.work || [];
      if (!work.length) throw new ToolError('NOTHING_TO_DO', `${exam.subject} on ${exam.on_date} has no work written against it, so there is no checklist to print. Add the work with exams op add_work. Nothing was made.`);
      return {
        action: 'make_exam_checklist', recipient: 'your documents', channel: 'file',
        words: `Make a checklist of ${work.length} item(s) due before ${exam.subject} on ${exam.on_date}.`,
        payload: { exam_id: exam.id, items: work.length },
      };
    },
    handler: async (args, ctx) => {
      const exam = study.examById(args.exam_id);
      if (!exam) throw new ToolError('NO_EXAM', `No exam ${args.exam_id}. Nothing was made.`);
      const work = study.examsAhead({ daysAhead: 400 }).find((e) => e.id === exam.id)?.work || [];
      if (!work.length) throw new ToolError('NOTHING_TO_DO', `${exam.subject} has no work written against it. Nothing was made.`);
      const rows = work.map((w) => [`[${w.done ? 'x' : ' '}]  ${w.what}`, w.due_on || '', tick(w.done)]);
      const { makeAndFile } = await import('../../documents/make.mjs');
      const made = await makeAndFile(ctx, {
        title: args.title || `Before ${exam.subject}`,
        subtitle: `${exam.subject} on ${exam.on_date}${exam.start_time ? ` at ${exam.start_time}` : ''} · ${work.length} item(s)`,
        meta: ['The items are the work already written against this exam. Nothing was added.'],
        blocks: [{
          type: 'table',
          columns: [{ header: 'Item', width: 330 }, { header: 'Due', width: 100 }, { header: 'State', width: 90 }],
          rows,
        }],
        kind: 'exam_checklist',
        footerNote: 'Tick an item when it is done. Made by Sangati from the work on file.',
      });
      const done = work.filter((w) => w.done).length;
      return { data: { ...made, items: work.length, done, reading: `${work.length} item(s), ${done} already done.` } };
    },
    summary: (a, env) => `${env?.data?.items || 0} item(s) before the exam`,
  },

  {
    name: 'marks_trend_sheet_file',
    title: 'The marks as a picture, one subject at a time',
    description: 'Prints every mark on file with the date, the score and a bar scaled to the percentage, so a slide or a rise is visible at a glance. A subject with one mark is shown as one bar and says a single mark is not a trend.',
    scope: 'A',
    status: 'ours',
    built: 'real',
    source: 'sangati.education.reports: edu_marks',
    input: {
      subject: z.string().optional().describe('Only this subject. Omit for every subject on file.'),
      title: z.string().optional().describe('What to call the sheet.'),
    },
    requiresApproval: () => true,
    approvalSpec: (args) => {
      const rows = study.marksFor({ subject: args.subject || null });
      if (!rows.length) throw new ToolError('NO_MARKS', 'No marks are on file, so there is no trend to draw. Record a mark first; nothing was made.');
      return {
        action: 'make_marks_trend', recipient: 'your documents', channel: 'file',
        words: `Draw the marks as bars: ${rows.reduce((n, r) => n + r.papers, 0)} mark(s) across ${rows.length} subject(s).`,
        payload: { subjects: rows.length },
      };
    },
    handler: async (args, ctx) => {
      const rows = study.marksFor({ subject: args.subject || null });
      if (!rows.length) throw new ToolError('NO_MARKS', 'No marks are on file. Nothing was made.');
      const lines = [];
      for (const r of rows) {
        for (const m of r.marks) {
          lines.push([r.subject, m.on_date || '', `${m.scored}/${m.out_of}`, `${m.percent}%`, bar(m.percent)]);
        }
      }
      const { makeAndFile } = await import('../../documents/make.mjs');
      const made = await makeAndFile(ctx, {
        title: args.title || 'Marks over time',
        subtitle: `${lines.length} mark(s) across ${rows.length} subject(s) · ${ymd()}`,
        meta: ['Each bar is the mark as a percentage of its total. Every figure is a mark already recorded.'],
        blocks: [{
          type: 'table',
          columns: [{ header: 'Subject', width: 120 }, { header: 'Date', width: 90 }, { header: 'Score', width: 80 }, { header: '%', width: 50 }, { header: 'Trend', width: 200 }],
          rows: lines,
        }],
        kind: 'marks_trend',
        footerNote: rows.some((r) => r.papers < 2) ? 'A subject with one mark is one bar: one mark is not a direction.' : 'Made from the marks on file by Sangati.',
      });
      return { data: { ...made, subjects: rows.length, marks: lines.length, reading: `${lines.length} bar(s). Each bar is the mark as a percentage of its total.` } };
    },
    summary: (a, env) => `${env?.data?.marks || 0} bar(s) drawn`,
  },

  {
    name: 'deadlines_sheet_file',
    title: 'Everything ahead, on one sheet',
    description: 'Prints every exam ahead and the work due before each one, in date order, with a box against each, so the whole term is on one page for the wall. Reads the calendar the exams already wrote; adds nothing.',
    scope: 'A',
    status: 'ours',
    built: 'real',
    source: 'sangati.education.reports: edu_exams and edu_exam_work',
    input: {
      days: z.number().int().min(1).max(400).optional().describe('How far ahead to look. Defaults to 120 days.'),
      title: z.string().optional().describe('What to call the sheet.'),
    },
    requiresApproval: () => true,
    approvalSpec: (args) => {
      const exams = study.examsAhead({ daysAhead: args.days || 120 });
      if (!exams.length) throw new ToolError('NOTHING_AHEAD', `No exam is on file in the next ${args.days || 120} day(s), so there is nothing to put on the sheet. Add one with exams op add. Nothing was made.`);
      const items = exams.reduce((n, e) => n + e.work.length, 0);
      return {
        action: 'make_deadlines_sheet', recipient: 'your documents', channel: 'file',
        words: `Make one sheet of ${exams.length} exam(s) ahead and ${items} item(s) of work.`,
        payload: { exams: exams.length, items },
      };
    },
    handler: async (args, ctx) => {
      const exams = study.examsAhead({ daysAhead: args.days || 120 });
      if (!exams.length) throw new ToolError('NOTHING_AHEAD', 'No exam on file ahead. Nothing was made.');
      const rows = [];
      for (const e of exams) {
        rows.push([`[  ]  ${e.subject}${e.title ? ` · ${e.title}` : ''}`, e.on_date, `${e.days_left} day(s)`]);
        for (const w of e.work) {
          rows.push([`      [${w.done ? 'x' : ' '}]  ${w.what}`, w.due_on || '', w.done ? 'done' : 'due before']);
        }
      }
      const { makeAndFile } = await import('../../documents/make.mjs');
      const made = await makeAndFile(ctx, {
        title: args.title || 'Everything ahead',
        subtitle: `${exams.length} exam(s) and ${exams.reduce((n, e) => n + e.work.length, 0)} item(s) of work · ${ymd()}`,
        meta: ['Exams and the work due before them, in date order. Nothing was added.'],
        blocks: [{
          type: 'table',
          columns: [{ header: 'What', width: 330 }, { header: 'Date', width: 100 }, { header: 'When', width: 90 }],
          rows,
        }],
        kind: 'deadlines_sheet',
        footerNote: 'Tick as each one is done. Made by Sangati from the dates on file.',
      });
      return { data: { ...made, exams: exams.length, items: rows.length - exams.length, reading: `${exams.length} exam(s) and the work due before them, in date order.` } };
    },
    summary: (a, env) => `${env?.data?.exams || 0} exam(s) on one sheet`,
  },
  {
    name: 'coverage_sheet_file',
    title: 'How much of the syllabus the papers cover, on one sheet',
    description: 'Files a printable syllabus check: how many stored papers mention each topic, the latest recorded year, and what no stored paper mentions.',
    scope: 'A',
    status: 'ours',
    built: 'real',
    source: 'sangati.education.store: edu_syllabus and edu_papers',
    input: {
      subject: z.string().describe('The subject whose syllabus to print.'),
      class_name: z.string().optional(),
    },
    requiresApproval: () => true,
    approvalSpec: (args) => {
      const out = study.topicCoverage({ subject: args.subject, className: args.class_name || null });
      if (!out) throw new ToolError('NO_SUBJECT', `No syllabus on file for ${args.subject}. Store it first (syllabus op add). Nothing was made.`);
      if (!out.topics.length) throw new ToolError('NO_TOPICS', 'This syllabus has no named topics. Add topics before making a coverage sheet.');
      const uncovered = out.topics.filter((t) => !t.papers).length;
      return {
        action: 'make_coverage_sheet', recipient: 'your documents', channel: 'file',
        words: `Make one sheet of ${out.topics.length} topic(s) for ${out.subject}, ${uncovered} of them with no paper on file.`,
        payload: { topics: out.topics.length, uncovered },
      };
    },
    handler: async (args, ctx) => {
      const out = study.topicCoverage({ subject: args.subject, className: args.class_name || null });
      if (!out) throw new ToolError('NO_SUBJECT', 'No syllabus on file. Nothing was made.');
      if (!out.topics.length) throw new ToolError('NO_TOPICS', 'This syllabus has no named topics. Add topics before making a coverage sheet.');
      const uncovered = out.topics.filter((t) => !t.papers).map((t) => t.topic);
      const rows = out.topics.map((t) => [t.papers ? 'covered' : 'no paper', t.topic, String(t.papers), t.last_year ? String(t.last_year) : '—']);
      const { makeAndFile } = await import('../../documents/make.mjs');
      const made = await makeAndFile(ctx, {
        title: `${out.subject} coverage`,
        subtitle: `${out.topics.length} topic(s) · ${out.papers_on_file} paper(s) on file · ${ymd()}`,
        meta: [uncovered.length
          ? `${uncovered.length} topic(s) with no paper on file: ${uncovered.join(', ')}`
          : 'Every topic is mentioned by at least one paper on file.'],
        blocks: [{
          type: 'table',
          columns: [{ header: 'State', width: 80 }, { header: 'Topic', width: 260 }, { header: 'Papers', width: 70, align: 'right' }, { header: 'Latest', width: 89, align: 'right' }],
          rows,
        }],
        kind: 'coverage_sheet',
        footerNote: 'Counted from the syllabus and the papers stored in this book. A topic with no paper means no stored paper mentions it, not that it was never taught. Nothing was added.',
      });
      return { data: { ...made, subject: out.subject, topics: out.topics.length, uncovered: uncovered.length } };
    },
    summary: (a, env) => `${env?.data?.uncovered ?? 0} topic(s) with no paper`,
  },
];
