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
