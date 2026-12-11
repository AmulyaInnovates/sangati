// The deeper half of time: the week planned with the travel between things,
// recurring blocks written to the calendar, a block protected by moving what
// clashes, meeting prep that pulls the last thread, what got done against what
// was planned, and the weekly review.

import { z } from 'zod';
import { ToolError } from '../../shared/registry.mjs';
import { ymd } from '../../shared/time.mjs';
import * as store from './store.mjs';
import * as extra from './extras.mjs';

export const timeExtraTools = [
  {
    name: 'plan_week',
    title: 'Plan the week, with the travel between things',
    scope: 'D',
    status: 'ours',
    built: 'real',
    description: 'Lays out the coming week day by day: what is on the calendar, the gap between each pair of things, whether the gap is enough for the travel when the two places differ, the tasks planned for that day, and the hours actually free. The travel time is an assumption the caller sets, and the result says so: a calendar knows the places, not the road.',
    source: extra.SOURCE.plan,
    input: {
      from: z.string().optional().describe('YYYY-MM-DD, any day in the week. Defaults to this week.'),
      travel_minutes: z.number().int().min(0).max(180).default(20).describe('Minutes to allow between two different places.'),
      work_start: z.string().default('10:00').describe('HH:MM the day is taken to start.'),
      work_end: z.string().default('20:00').describe('HH:MM the day is taken to end.'),
    },
    handler: ({ from, travel_minutes = 20, work_start = '10:00', work_end = '20:00' }) => {
      const out = extra.planWeek({ from: from || null, travelMinutes: travel_minutes, workStart: work_start, workEnd: work_end });
      return {
        data: {
          ...out,
          hours: {
            booked: Math.round((out.totals.booked_minutes / 60) * 10) / 10,
            travel: Math.round((out.totals.travel_minutes / 60) * 10) / 10,
            free: Math.round((out.totals.free_minutes / 60) * 10) / 10,
          },
          reading: 'Built from the calendar and the task list in this store. A day with nothing on it reads as free, which may mean nothing was recorded rather than nothing to do.',
        },
      };
    },
    summary: (a, env) => `week of ${env?.data?.week_start || ''}: ${env?.data?.totals?.events ?? 0} event(s)`,
  },
  {
    name: 'add_recurring_block',
    title: 'Set a block that comes round every week',
    scope: 'A',
    status: 'ours',
    built: 'real',
    description: 'Writes a block that repeats on chosen days for a number of weeks, study, deep work or calls, and puts one calendar event on each of those days. It stops for one yes because it writes the calendar. A date that already has the same block is left alone rather than doubled.',
    source: extra.SOURCE.blocks,
    input: {
      summary: z.string().describe('What the block is for: "Deep work", "Study", "Calls".'),
      days: z.array(z.enum(['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'])).min(1),
      start_time: z.string().describe('HH:MM.'),
      end_time: z.string().describe('HH:MM.'),
      weeks: z.number().int().min(1).max(52).default(8),
      kind: z.enum(['focus', 'study', 'calls', 'personal']).default('focus'),
      location: z.string().optional(),
      notes: z.string().optional(),
    },
    approvalSpec: (args) => ({
      action: 'add_recurring_block', recipient: 'own-store', channel: 'calendar',
      words: `${args.summary}: ${args.days.join(', ')} ${args.start_time}-${args.end_time} for ${args.weeks || 8} week(s)`,
      payload: { summary: args.summary, days: args.days, start_time: args.start_time, end_time: args.end_time },
    }),
    handler: (args) => {
      const block = extra.addBlock({
        summary: args.summary, days: args.days, startTime: args.start_time, endTime: args.end_time,
        weeks: args.weeks ?? 8, kind: args.kind || 'focus', location: args.location || null, notes: args.notes || null,
      });
      const out = extra.materialiseBlock({ blockId: block.id });
      return {
        data: {
          block: out.block,
          events_written: out.written,
          dates: out.events.map((e) => String(e.start_at).slice(0, 10)),
          note: 'Written to the local calendar in this store. A remote calendar is only written when one is configured.',
        },
      };
    },
    summary: (a, env) => `${env?.data?.block?.summary || a.summary}: ${env?.data?.events_written ?? 0} event(s)`,
  },
  {
    name: 'protect_block',
    title: 'Protect a block and move what clashes',
    scope: 'A',
    status: 'ours',
    built: 'real',
    description: 'Puts one protected block on a day and moves whatever overlaps it to the same clock time on the next day that is clear, up to two weeks ahead. It stops for one yes because it moves real events, it names every event it moved and every one it could not move, and it never deletes anything.',
    source: extra.SOURCE.blocks,
    input: {
      day: z.string().describe('YYYY-MM-DD.'),
      start_time: z.string().describe('HH:MM.'),
      end_time: z.string().describe('HH:MM.'),
      summary: z.string().default('Protected block'),
      location: z.string().optional(),
    },
    approvalSpec: (args) => {
      const clashes = extra.clashesFor({ day: args.day, startTime: args.start_time, endTime: args.end_time });
      return {
        action: 'protect_block', recipient: 'own-store', channel: 'calendar',
        words: `Protect ${args.day} ${args.start_time}-${args.end_time}${clashes.length ? ` and move ${clashes.map((c) => c.summary).join(', ')}` : ', nothing clashes'}`,
        payload: { day: args.day, start_time: args.start_time, end_time: args.end_time, clashes: clashes.map((c) => c.id) },
      };
    },
    handler: (args) => {
      const out = extra.protectBlock({
        day: args.day, startTime: args.start_time, endTime: args.end_time,
        summary: args.summary || 'Protected block', location: args.location || null,
      });
      return {
        data: {
          block: { id: out.block.id, summary: out.block.summary, start_at: out.block.start_at, end_at: out.block.end_at },
          moved: out.moved,
          could_not_move: out.stuck,
          note: out.moved.length
            ? 'Every moved event was put at the same clock time on a later clear day, and nothing was deleted.'
            : 'Nothing clashed with the block, so nothing was moved.',
        },
      };
    },
    summary: (a, env) => `${env?.data?.moved?.length ?? 0} event(s) moved`,
  },
  {
    name: 'meeting_prep',
    title: 'Prepare for a meeting with one person',
    scope: 'D',
    status: 'ours',
    built: 'real',
    description: 'Pulls the last thread with that person, the promises still open to them, what is remembered about them, the meetings already on the calendar with them and today\'s meeting if there is one, and names what is missing. It reads the imported thread log and the local calendar, and it writes nothing.',
    source: extra.SOURCE.prep,
    input: {
      person: z.string().describe('Name, phone or contact id.'),
      on: z.string().optional().describe('YYYY-MM-DD. Defaults to today.'),
    },
    handler: ({ person, on }) => {
      let out;
      try {
        out = extra.meetingPrep({ person, on: on || null });
      } catch (err) {
        throw new ToolError('PERSON_NOT_FOUND', err.message);
      }
      return {
        data: {
          ...out,
          caveat: 'From the thread log that was imported and the calendar in this store. A call, a message after the last import, or a meeting nobody put on the calendar is not here.',
        },
      };
    },
    summary: (a, env) => `prep for ${env?.data?.person?.name || a.person}`,
  },
  {
    name: 'read_planned_vs_done',
    title: 'Read what got done against what was planned',
    scope: 'R',
    status: 'ours',
    built: 'real',
    description: 'For one week: the tasks planned and how many were done, the ones that were not, the work that got done without being planned, and the events in the week day by day. A week with nothing planned comes back as nothing planned rather than as a good week.',
    source: extra.SOURCE.review,
    input: { from: z.string().optional().describe('YYYY-MM-DD, any day in the week. Defaults to this week.') },
    handler: ({ from }) => {
      const out = extra.plannedVsDone({ from: from || null });
      return {
        data: {
          ...out,
          reading: 'Only tasks with a planned date, or a due date inside the week, are counted. A week with no plan has no percentage rather than a perfect one.',
        },
      };
    },
    summary: (a, env) => `${env?.data?.done ?? 0}/${env?.data?.planned ?? 0} done`,
  },
  {
    name: 'weekly_review',
    title: 'Read the week: what happened, what is coming',
    scope: 'R',
    status: 'ours',
    built: 'real',
    description: 'The week behind, the week ahead and three lines worth saying about both: what got done, what slipped, and which days next week have no room for the travel between places. Every line is counted from the calendar and the task list.',
    source: extra.SOURCE.review,
    input: { from: z.string().optional().describe('YYYY-MM-DD, any day in the week to review. Defaults to this week.') },
    handler: ({ from }) => {
      const out = extra.weeklyReview({ from: from || null });
      return {
        data: {
          ...out,
          caveat: 'Counted from the rows in this store. Work done off the calendar and off the task list does not appear, so a quiet week is not proof of a lazy one.',
        },
      };
    },
    summary: (a, env) => `${env?.data?.this_week?.done ?? 0}/${env?.data?.this_week?.planned ?? 0} this week`,
  },
  {
    name: 'read_week_load',
    title: 'How loaded each day is',
    description: 'For each of the next days: how many events, the hours already booked, the hours inside blocks someone asked to protect, and the longest stretch still free inside the working window. Counted only from what is on file, so a meeting nobody wrote down does not appear. Reads only.',
    scope: 'R',
    status: 'ours',
    built: 'real',
    source: extra.SOURCE.calendar || store.SOURCE.calendar,
    input: {
      days: z.number().int().min(1).max(30).default(7),
      work_start: z.string().optional().describe('HH:MM the working window starts. Defaults to 10:00.'),
      work_end: z.string().optional().describe('HH:MM it ends. Defaults to 20:00.'),
    },
    handler: ({ days = 7, work_start, work_end }) => {
      const out = store.weekLoad({ days, workStart: work_start || '10:00', workEnd: work_end || '20:00' });
      return {
        data: {
          ...out,
          days: out.days.map((d) => ({ ...d, busy_hours: Math.round((d.busy_minutes / 60) * 10) / 10, longest_free_hours: Math.round((d.longest_free_minutes / 60) * 10) / 10 })),
          reading: 'Busy counts every event on the day, including one outside the working window; free counts only inside that window. Travel between places is not counted unless it is written as an event.',
        },
      };
    },
    summary: (a, env) => `${env?.data?.days?.length ?? 0} day(s) read`,
  },
  {
    name: 'read_overdue_tasks',
    title: 'Tasks whose day has passed',
    description: 'Open tasks with a due date before today, oldest first, with how many days late each one is. A task with no due date is not here: it is open, not late. Reads only, and it ticks nothing off.',
    scope: 'R',
    status: 'ours',
    built: 'real',
    source: store.SOURCE.tasks,
    input: { as_of: z.string().optional().describe('YYYY-MM-DD to count from. Defaults to today.') },
    handler: ({ as_of }) => {
      const rows = store.overdueTasks({ asOf: as_of || null });
      return {
        data: {
          as_of: as_of || ymd(), count: rows.length, tasks: rows,
          reading: 'Only tasks with a due date already passed and nothing in done_at. A task ticked off in Google Tasks and not synced back will still show here until the list is read again.',
        },
      };
    },
    summary: (a, env) => `${env?.data?.count ?? 0} task(s) late`,
  },
];
