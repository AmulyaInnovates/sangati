// Time and productivity: 7 tools.
//
// The default backend is our own calendar and task tables, so every one of these
// works on a fresh checkout with no account anywhere. When the owner's Google
// token is set (SANGATI_GOOGLE_ACCESS_TOKEN, or a local command per upstream), the
// same tools proxy Google's own Calendar and Tasks MCP servers instead. That Google
// path is written against the documented upstream tool names and has not been run
// against a live token in this build.

import { z } from 'zod';
import { findTool } from '../../shared/search.mjs';
import { mergedTools } from '../../shared/merge.mjs';
import { leavesFor } from '../../shared/leaves.mjs';
import { ToolError } from '../../shared/registry.mjs';
import { callUpstream, upstreamStatus } from '../../shared/upstream.mjs';
import { daysBetween, nowIso, ymd, isRealDate } from '../../shared/time.mjs';
import * as store from './store.mjs';
import { documentToolsFor } from '../../documents/area-tools.mjs';
import { timeExtraTools } from './tools-extra.mjs';
import { nothingYet } from '../../shared/nothing-yet.mjs';
import { rulesTool } from '../../shared/rules-tool.mjs';

const CAL_SOURCE = 'Google Calendar MCP server (https://calendarmcp.googleapis.com/mcp/v1)';
const TASK_SOURCE = 'Google Tasks MCP server (https://tasksmcp.googleapis.com/mcp/v1)';

function useGoogle() { return store.backend() === 'google'; }

function eventsFrom(upstream) {
  const d = upstream.data;
  if (Array.isArray(d)) return d;
  for (const key of ['events', 'items', 'results']) if (Array.isArray(d?.[key])) return d[key];
  return null;
}

function sourceFor(localSource) {
  return useGoogle() ? CAL_SOURCE : localSource;
}

// The task that most deserves a block and the first free slot that fits it. Used
// by the approval spec and the handler, so the words the owner approved are the
// block that gets written, and a plan that cannot be made refuses before the yes.
function planFocus({ minutes = 120, within_days = 7, date } = {}) {
  const open = store.tasks().filter((t) => !t.done_at);
  if (!open.length) throw new ToolError('NO_TASKS', 'There is no open task to plan a block for. Nothing was written.');
  const ranked = [...open].sort((a, b) => {
    const overdueA = a.due_on ? daysBetween(a.due_on) : -999;
    const overdueB = b.due_on ? daysBetween(b.due_on) : -999;
    if (overdueB !== overdueA) return overdueB - overdueA;
    if ((b.priority || 0) !== (a.priority || 0)) return (b.priority || 0) - (a.priority || 0);
    return String(a.due_on || '9999').localeCompare(String(b.due_on || '9999'));
  });
  const day = date || ymd();
  if (!isRealDate(day)) throw new ToolError('BAD_DATE', 'A date has to be a real day as YYYY-MM-DD. Nothing was written.');
  const out = store.freeSlots({ date: day, durationMinutes: minutes, workStart: '10:00', workEnd: '20:00' });
  const free = out.free_slots[0] || null;
  if (!free) throw new ToolError('NO_SLOT', `No free ${minutes} minute slot is left in working hours on ${day}. Nothing was written.`);
  // The store gives a window; the block is the window's start plus the minutes.
  const startMin = Number(String(free.from).slice(0, 2)) * 60 + Number(String(free.from).slice(3, 5));
  const endMin = startMin + Number(minutes);
  const hhmm = (m) => `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
  const slot = { start_at: `${day}T${free.from}`, end_at: `${day}T${hhmm(endMin)}`, free_from: free.from, free_to: free.to };
  return { task: ranked[0], slot, date: day, minutes, alternatives: ranked.slice(1, 4).map((t) => t.title) };
}

export const timeTools = [
  {
    name: 'read_calendar',
    title: 'Read a day or a week',
    scope: 'R',
    status: 'usable',
    built: 'real',
    description: 'Reads a day or a week from the calendar in use: our own local calendar by default, or Google Calendar through Google\'s own MCP server when the owner\'s token is set. The result says which one answered.',
    source: store.SOURCE.events,
    input: {
      calendar_id: z.string().default('primary'),
      date: z.string().optional().describe('Start date YYYY-MM-DD. Defaults to today.'),
      days: z.number().int().min(1).max(31).default(1),
    },
    handler: async ({ calendar_id = 'primary', date, days = 1 }) => {
      const start = date || ymd();
      if (useGoogle()) {
        const endDate = ymd(new Date(Date.parse(`${start}T00:00:00Z`) + days * 86_400_000));
        const up = await callUpstream('calendar', 'list_events', { calendarId: calendar_id, timeMin: `${start}T00:00:00Z`, timeMax: `${endDate}T00:00:00Z` });
        const events = eventsFrom(up);
        return { source: up.source, data: { backend: 'google', calendar_id, from: start, to: endDate, events, event_count: events ? events.length : null } };
      }
      const rows = store.events({ from: start, days });
      return {
        source: store.SOURCE.events,
        data: {
          backend: 'local', from: start, days, event_count: rows.length,
          nothing_yet: rows.length ? undefined : nothingYet('a calendar entry', 'time calendar (op move) writes one'),
          events: rows.map((e) => ({ id: e.id, summary: e.summary, start: e.start_at, end: e.end_at, location: e.location, notes: e.notes })),
          note: 'This is the local calendar. Set SANGATI_GOOGLE_ACCESS_TOKEN to read Google Calendar instead.',
        },
      };
    },
    summary: (a, env) => `${env?.data?.event_count ?? '?'} event(s) from ${env?.data?.from || a.date || 'today'}`,
  },
  {
    name: 'find_free_slots',
    title: 'Find free slots for a meeting',
    scope: 'D',
    status: 'close',
    built: 'real',
    description: 'Reads the day and computes the gaps inside working hours that fit the meeting. Reading is the calendar\'s; choosing the slot is the judgment we add.',
    source: store.SOURCE.events,
    input: {
      duration_minutes: z.number().int().min(15).max(480).default(45),
      date: z.string().optional().describe('YYYY-MM-DD. Defaults to today.'),
      work_start: z.string().default('10:00'),
      work_end: z.string().default('20:00'),
      calendar_id: z.string().default('primary'),
    },
    handler: async ({ duration_minutes = 45, date, work_start = '10:00', work_end = '20:00' }) => {
      const day = date || ymd();
      if (useGoogle()) {
        const up = await callUpstream('calendar', 'list_events', { calendarId: 'primary', timeMin: `${day}T00:00:00Z`, timeMax: `${day}T23:59:59Z` });
        const events = eventsFrom(up) || [];
        const toMin = (iso) => { const d = new Date(iso); return d.getHours() * 60 + d.getMinutes(); };
        const busy = events.map((e) => {
          const s = e.start?.dateTime || e.start?.date;
          const en = e.end?.dateTime || e.end?.date;
          return s && en ? { from: toMin(s), to: toMin(en), title: e.summary || '(no title)' } : null;
        }).filter(Boolean).sort((a, b) => a.from - b.from);
        const slots = [];
        const start = Number(work_start.split(':')[0]) * 60;
        const end = Number(work_end.split(':')[0]) * 60;
        let cursor = start;
        for (const b of busy) {
          if (b.from - cursor >= duration_minutes) slots.push({ from: `${String(Math.floor(cursor / 60)).padStart(2, '0')}:${String(cursor % 60).padStart(2, '0')}`, to: `${String(Math.floor(b.from / 60)).padStart(2, '0')}:${String(b.from % 60).padStart(2, '0')}` });
          cursor = Math.max(cursor, b.to);
        }
        if (end - cursor >= duration_minutes) slots.push({ from: `${String(Math.floor(cursor / 60)).padStart(2, '0')}:${String(cursor % 60).padStart(2, '0')}`, to: work_end });
        return { source: up.source, data: { backend: 'google', date: day, duration_minutes, free_slots: slots } };
      }
      const out = store.freeSlots({ date: day, durationMinutes: duration_minutes, workStart: work_start, workEnd: work_end });
      return {
        source: store.SOURCE.events,
        data: {
          backend: 'local', ...out,
          busy_blocks: out.busy.map((b) => ({ title: b.title })),
          caveat: 'Busy times come from one calendar. A meeting with someone else also needs their calendar, which this tool does not read.',
        },
      };
    },
    summary: (a, env) => `${env?.data?.free_slots?.length ?? 0} free slot(s)`,
  },
  {
    name: 'create_or_move_event',
    title: 'Create or move an event',
    scope: 'A',
    status: 'usable',
    built: 'real',
    description: 'Creates an event or moves an existing one, on the calendar in use. It stops for one yes bound to this exact change: this title, this time, this calendar.',
    source: store.SOURCE.events,
    input: {
      summary: z.string().describe('Event title.').optional(),
      title: z.string().optional().describe('The same thing as summary. A model that says "title" for an event means this, and being refused over the word is not a help to anyone.'),
      start: z.string().describe('ISO start, e.g. 2026-12-12T16:00:00+05:30'),
      end: z.string().describe('ISO end.'),
      calendar_id: z.string().default('primary'),
      event_id: z.string().optional().describe('Move this existing local event instead of creating a new one.'),
      attendees: z.array(z.string()).optional(),
      location: z.string().optional(),
    },
    approvalSpec: (args) => {
      const named = String(args.summary || args.title || '').trim();
      if (!named) throw new ToolError('NO_TITLE', 'An event needs its title: send summary, or title, and the same thing happens. Nothing was written.');
      args.summary = named;
      if (args.event_id && !useGoogle() && !store.eventById(args.event_id)) {
        throw new ToolError('NO_EVENT', `No event ${args.event_id} to move. Nothing was moved.`);
      }
      if (!/^\d{4}-\d{2}-\d{2}T/.test(String(args.start || '')) || !/^\d{4}-\d{2}-\d{2}T/.test(String(args.end || ''))) {
        throw new ToolError('BAD_TIME', 'A start and an end are needed, each as an ISO time like 2026-12-12T16:00:00+05:30. Nothing was written.');
      }
      return {
      action: args.event_id ? 'move_event' : 'create_event',
      recipient: `calendar:${args.calendar_id || 'primary'}`,
      channel: useGoogle() ? 'google-calendar' : 'own-store',
      words: `${args.event_id ? 'Move' : 'Create'}: "${args.summary}" ${args.start} -> ${args.end}${args.attendees?.length ? ` with ${args.attendees.join(', ')}` : ''}`,
      payload: { summary: args.summary, start: args.start, end: args.end, calendar_id: args.calendar_id, event_id: args.event_id || null },
      };
    },
    handler: async (args, ctx) => {
      const cal = args.calendar_id || 'primary';
      if (ctx.approval?.spec?.channel === 'google-calendar' || ctx.approval?.approval?.channel === 'google-calendar') {
        if (args.event_id) {
          const up = await callUpstream('calendar', 'update_event', { calendarId: cal, eventId: args.event_id, event: { summary: String(args.summary || args.title || '').trim(), start: { dateTime: args.start }, end: { dateTime: args.end } } });
          return { source: up.source, data: { backend: 'google', moved: true, event_id: args.event_id } };
        }
        const up = await callUpstream('calendar', 'create_event', {
          calendarId: cal,
          event: { summary: String(args.summary || args.title || '').trim(), start: { dateTime: args.start }, end: { dateTime: args.end }, attendees: args.attendees?.map((email) => ({ email })) },
        });
        return { source: up.source, data: { backend: 'google', created: true } };
      }
      if (args.event_id) {
        const ev = store.moveEvent({ id: args.event_id, startAt: args.start, endAt: args.end, summary: String(args.summary || args.title || '').trim() });
        return { source: store.SOURCE.events, data: { backend: 'local', moved: true, event: ev } };
      }
      const ev = store.addEvent({ summary: String(args.summary || args.title || '').trim(), startAt: args.start, endAt: args.end, location: args.location || null, attendees: args.attendees || null, source: 'agent' });
      return { source: store.SOURCE.events, data: { backend: 'local', created: true, event: ev } };
    },
    summary: (a) => `${a.event_id ? 'moved' : 'created'} "${a.summary}"`,
  },
  {
    name: 'read_task_list',
    title: 'Read the task list',
    scope: 'R',
    status: 'usable',
    built: 'real',
    description: 'Reads open tasks from the list in use: our own local list by default, or Google Tasks when the owner\'s token is set.',
    source: store.SOURCE.tasks,
    input: {
      task_list_id: z.string().optional(),
      include_completed: z.boolean().default(false),
    },
    handler: async ({ include_completed }) => {
      if (useGoogle()) {
        const up = await callUpstream('tasks', 'list_tasks', include_completed ? { filter: { state: 'ALL' } } : {});
        const d = up.data;
        const tasks = Array.isArray(d?.tasks) ? d.tasks : Array.isArray(d) ? d : null;
        return { source: up.source, data: { backend: 'google', tasks, count: tasks ? tasks.length : null } };
      }
      const rows = store.tasks({ includeCompleted: Boolean(include_completed) });
      return {
        source: store.SOURCE.tasks,
        data: {
          backend: 'local', count: rows.length,
          nothing_yet: rows.length ? undefined : nothingYet('a task', 'time tasks (op add)'),
          tasks: rows.map((t) => ({ id: t.id, title: t.title, due_on: t.due_on, planned_on: t.planned_on, done_at: t.done_at, overdue_days: t.due_on && !t.done_at ? Math.max(0, daysBetween(t.due_on)) : 0, priority: t.priority })),
          note: 'This is the local list. Set SANGATI_GOOGLE_ACCESS_TOKEN to read Google Tasks instead.',
        },
      };
    },
    summary: (a, env) => `${env?.data?.count ?? '?'} task(s)`,
  },
  {
    name: 'create_task',
    title: 'Create a task or a reminder',
    scope: 'A',
    status: 'usable',
    built: 'real',
    description: 'Creates one task. It stops for one yes bound to this exact title and due date.',
    source: store.SOURCE.tasks,
    input: {
      title: z.string(),
      due: z.string().optional().describe('Due date YYYY-MM-DD.'),
      notes: z.string().optional(),
      task_list_id: z.string().optional(),
      priority: z.number().int().min(0).max(3).default(0).describe('0 none, 1 low, 2 normal, 3 high.'),
    },
    approvalSpec: (args) => ({
      action: 'create_task',
      recipient: useGoogle() ? 'Google Tasks (default list)' : `tasks:${args.task_list_id || 'local'}`,
      channel: useGoogle() ? 'google-tasks' : 'own-store',
      words: `Create task "${args.title}"${args.due ? ` due ${args.due}` : ''}${args.notes ? ` (${args.notes})` : ''}`,
      payload: { title: args.title, due: args.due || null },
    }),
    handler: async (args, ctx) => {
      if (ctx.approval?.spec?.channel === 'google-tasks' || ctx.approval?.approval?.channel === 'google-tasks') {
        const up = await callUpstream('tasks', 'create_task', {
          task: { title: args.title, ...(args.due ? { due: `${args.due}T00:00:00Z` } : {}), ...(args.notes ? { notes: args.notes } : {}) },
        });
        return { source: up.source, data: { backend: 'google', created: true } };
      }
      const task = store.addTask({ title: args.title, due: args.due || null, notes: args.notes || null, priority: args.priority ?? 0 });
      return { source: store.SOURCE.tasks, data: { backend: 'local', created: true, task } };
    },
    summary: (a) => `task "${a.title}"`,
  },
  {
    name: 'plan_focus_block',
    title: 'Plan a focus block',
    scope: 'A',
    status: 'ours',
    built: 'real',
    description: 'Picks the task that most deserves a block (overdue first, then due soonest, then priority), finds the earliest free slot that fits it, and writes the block into this book\'s own calendar. It stops for one yes bound to the task and the time, because a block on the calendar is a claim on the owner\'s hours. This build writes the block to its own calendar, not to Google\'s: moving it there is a separate act.',
    source: store.SOURCE.tasks,
    input: {
      minutes: z.number().int().min(30).max(240).default(120),
      within_days: z.number().int().min(1).max(14).default(7),
      date: z.string().optional().describe('YYYY-MM-DD to look at. Defaults to today.'),
    },
    // The same pick and the same slot, before and after the yes, so the words the
    // owner approved are the block that gets written.
    approvalSpec: (args) => {
      const plan = planFocus(args);
      return {
        action: 'focus_block',
        recipient: `calendar:${plan.slot.start_at}`,
        channel: 'own-store',
        words: `Hold ${plan.minutes} minutes for "${plan.task.title}" on ${plan.date} from ${plan.slot.start_at} to ${plan.slot.end_at}.`,
        payload: { task_id: plan.task.id, start_at: plan.slot.start_at, end_at: plan.slot.end_at },
      };
    },
    handler: ({ minutes = 120, within_days = 7, date }, ctx) => {
      const plan = planFocus({ minutes, within_days, date });
      const ev = store.addEvent({
        summary: `Focus: ${plan.task.title}`,
        startAt: plan.slot.start_at,
        endAt: plan.slot.end_at,
        notes: 'Planned as a focus block from the task list.',
        source: 'agent',
      });
      return {
        data: {
          task: { id: plan.task.id, title: plan.task.title, due_on: plan.task.due_on, priority: plan.task.priority, overdue_days: plan.task.due_on ? Math.max(0, daysBetween(plan.task.due_on)) : 0 },
          why: 'Chosen because it is the most overdue, then the highest priority, then the soonest due. Nothing cleverer than that.',
          slot: plan.slot,
          date: plan.date,
          event: { id: ev.id, summary: ev.summary, start_at: ev.start_at, end_at: ev.end_at },
          alternatives: plan.alternatives,
          note: 'The block is in this book\'s own calendar. Nothing was written to Google\'s calendar: that is create_or_move_event, and it stops for its own yes.',
          within_days,
        },
      };
    },
    summary: (a, env) => `block for "${env?.data?.task?.title || '?'}"`,
  },
  {
    name: 'read_what_slipped',
    title: 'Read what slipped last week',
    scope: 'R',
    status: 'ours',
    built: 'real',
    description: 'The tasks that were planned for a past week and never marked done, from our own plan-versus-done record. Google Tasks keeps no such record, which is why this one is ours.',
    source: store.SOURCE.history,
    input: { week_offset: z.number().int().min(0).max(12).default(1) },
    handler: ({ week_offset = 1 }) => {
      const out = store.slipped({ weekOffset: week_offset });
      return {
        data: {
          ...out,
          nothing_yet: out.not_done.length ? undefined : nothingYet('a planned task that slipped', 'time tasks (op add)'),
          not_done: out.not_done.map((t) => ({ id: t.id, title: t.title, due_on: t.due_on, planned_on: t.planned_on })),
          reading: 'Planned means the task was on the list that week. A task nobody planned for that week is not counted as slipped.',
        },
      };
    },
    summary: (a, env) => `${env?.data?.not_done?.length ?? 0} slipped`,
  },

  {
    name: 'build_daily_brief',
    title: 'Build the day in one read',
    scope: 'R',
    status: 'ours',
    built: 'real',
    description: "One page for the day: the calendar, tasks due today, tasks already late, money due, who is waiting on a reply, and the first free slot long enough to work in. Composed from our own stores, so it needs no Google token.",
    source: store.SOURCE.tasks,
    input: {
      date: z.string().optional().describe('YYYY-MM-DD, default today.'),
      slot_minutes: z.number().int().min(15).max(240).default(45).describe('How long the free slot should be.'),
    },
    handler: async ({ date, slot_minutes = 45 }) => {
      const page = await dailyBrief({ date: date || null });
      const slots = store.freeSlots({ date: page.date, durationMinutes: slot_minutes });
      return {
        data: {
          ...page,
          nothing_yet: (page.calendar.length + page.tasks_due_today.length + page.tasks_overdue.length + page.money_due.length + page.waiting_on_a_reply.length)
            ? undefined
            : nothingYet('a day to brief', 'time calendar (op move) writes an entry and time tasks (op add) writes a task'),
          first_free_slot: slots.free_slots[0] || null,
          slot_minutes,
          caveat: 'Only what is on this calendar and this task list, and the money and threads in our own stores. Anything written on a hand or in another app is not here.',
        },
      };
    },
    summary: (a, env) => `${env?.data?.calendar?.length ?? 0} event(s), ${env?.data?.tasks_overdue?.length ?? 0} late`,
  },
];

// The daily brief, used by the 7am rule and by `sangati brief`. It reads four
// stores and composes one page; it does not write anything.
export async function dailyBrief({ date = null } = {}) {
  const base = store.brief({ date });
  const biz = await import('../business/store.mjs');
  const people = await import('../people/store.mjs');
  const finance = await import('../finance/store.mjs');
  const due = biz.unpaidInvoices({ minDaysOverdue: 0 });
  const replies = people.threadsAwaitingReply({ olderThanDays: 3 });
  const bills = finance.bills({ status: 'due' });
  return {
    date: base.date,
    calendar: base.events.map((e) => ({ summary: e.summary, start: e.start_at, end: e.end_at, location: e.location })),
    tasks_due_today: base.tasks_due_today.map((t) => t.title),
    tasks_overdue: base.tasks_overdue.map((t) => ({ title: t.title, due_on: t.due_on })),
    money_due: { invoices: due.length, invoices_total_paise: due.reduce((s, i) => s + i.amount_due_paise, 0), bills: bills.length },
    waiting_on_a_reply: replies.map((r) => ({ person: r.person, waiting_days: r.waiting_days })),
  };
}

export const timeVertical = {
  id: 'time',
  name: 'Time and productivity',
  mcpName: 'sangati-time',
  summary: "Runs on our own calendar and task list; Google's Calendar and Tasks are optional leaves when the owner's token is set.",
  tools: mergedTools('time', [
    ...timeTools,
    ...timeExtraTools,
    ...documentToolsFor('time'),
    rulesTool('time', 'your time'),
    findTool('time'),
    ...leavesFor('time', ['zapier_action', 'google_read', 'google_write', 'fetch_page', 'weather', 'place']),
  ]),
};
