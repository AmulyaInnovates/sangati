// Time and productivity: 7 tools.
//
// Five of them wrap Google's own remote MCP servers rather than rebuilding
// Calendar and Tasks. The proxy is written against the documented upstream tool
// names (list_events, create_event, update_event, list_tasks, create_task) but
// has not been run against a live token in this build, because that needs the
// owner's own Google OAuth. Two tools are ours to build and say so.

import { z } from 'zod';
import { ToolError } from '../../shared/registry.mjs';
import { callUpstream, upstreamStatus } from '../../shared/upstream.mjs';
import { ymd, nowIso } from '../../shared/time.mjs';

const CAL_SOURCE = 'Google Calendar MCP server (https://calendarmcp.googleapis.com/mcp/v1)';
const TASK_SOURCE = 'Google Tasks MCP server (https://tasksmcp.googleapis.com/mcp/v1)';

function hhmmToMin(s) {
  const [h, m] = String(s).split(':').map(Number);
  return h * 60 + (m || 0);
}
function minToHhmm(min) {
  const h = Math.floor(min / 60);
  const m = min % 60;
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
}

// The upstream answer is read defensively: we know the tool names from the docs,
// we do not have a live token here, so anything that is not a list is reported
// as-is rather than guessed at.
function eventsFrom(upstream) {
  const d = upstream.data;
  if (Array.isArray(d)) return d;
  for (const key of ['events', 'items', 'results']) if (Array.isArray(d?.[key])) return d[key];
  return null;
}

export const timeTools = [
  {
    name: 'read_calendar',
    title: 'Read a day or a week',
    scope: 'R',
    status: 'usable',
    built: 'upstream',
    description: 'Reads events from Google Calendar through Google\'s own MCP server. Nothing is rebuilt here; the events are Google\'s.',
    source: CAL_SOURCE,
    input: {
      calendar_id: z.string().default('primary'),
      date: z.string().optional().describe('Start date YYYY-MM-DD. Defaults to today.'),
      days: z.number().int().min(1).max(31).default(1),
    },
    handler: async ({ calendar_id = 'primary', date, days = 1 }) => {
      const start = date || ymd();
      const endDate = new Date(Date.parse(`${start}T00:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10);
      const up = await callUpstream('calendar', 'list_events', {
        calendarId: calendar_id,
        timeMin: `${start}T00:00:00Z`,
        timeMax: `${endDate}T00:00:00Z`,
      });
      const events = eventsFrom(up);
      return {
        source: up.source,
        data: { calendar_id, from: start, to: endDate, events, event_count: events ? events.length : null, upstream_raw: events ? undefined : up.data },
      };
    },
    summary: (a, env) => `${env?.data?.event_count ?? '?'} event(s) from ${env?.data?.from || a.date || 'today'}`,
  },
  {
    name: 'find_free_slots',
    title: 'Find free slots for a meeting',
    scope: 'D',
    status: 'close',
    built: 'partial',
    description: 'Reads the day from Google Calendar and computes the gaps inside working hours that fit the meeting. Reading is Google\'s; choosing the slot is the judgment we add.',
    source: CAL_SOURCE,
    input: {
      duration_minutes: z.number().int().min(15).max(480).default(45),
      date: z.string().optional().describe('YYYY-MM-DD. Defaults to today.'),
      work_start: z.string().default('10:00'),
      work_end: z.string().default('20:00'),
      calendar_id: z.string().default('primary'),
    },
    handler: async ({ duration_minutes = 45, date, work_start = '10:00', work_end = '20:00', calendar_id = 'primary' }) => {
      const day = date || ymd();
      const up = await callUpstream('calendar', 'list_events', {
        calendarId: calendar_id, timeMin: `${day}T00:00:00Z`, timeMax: `${day}T23:59:59Z`,
      });
      const events = eventsFrom(up) || [];
      const busy = events
        .map((e) => {
          const s = e.start?.dateTime || e.start?.date;
          const en = e.end?.dateTime || e.end?.date;
          if (!s || !en) return null;
          const toMin = (iso) => {
            const d = new Date(iso);
            return d.getHours() * 60 + d.getMinutes();
          };
          return { from: toMin(s), to: toMin(en), title: e.summary || '(no title)' };
        })
        .filter(Boolean)
        .sort((a, b) => a.from - b.from);

      const slots = [];
      let cursor = hhmmToMin(work_start);
      const end = hhmmToMin(work_end);
      for (const b of busy) {
        if (b.from - cursor >= duration_minutes) slots.push({ from: minToHhmm(cursor), to: minToHhmm(b.from) });
        cursor = Math.max(cursor, b.to);
      }
      if (end - cursor >= duration_minutes) slots.push({ from: minToHhmm(cursor), to: minToHhmm(end) });

      return {
        source: up.source,
        data: {
          date: day, duration_minutes, working_hours: `${work_start}-${work_end}`,
          busy_blocks: busy.map((b) => `${minToHhmm(b.from)}-${minToHhmm(b.to)} ${b.title}`),
          free_slots: slots,
          caveat: 'Busy times are read from the one calendar asked for. A meeting with someone else also needs their calendar, which this tool does not read.',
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
    built: 'upstream',
    description: 'Creates an event in Google Calendar, or moves an existing one. It stops for one yes bound to this exact change: this title, this time, this calendar.',
    source: CAL_SOURCE,
    input: {
      summary: z.string().describe('Event title.'),
      start: z.string().describe('ISO start, e.g. 2026-12-12T16:00:00+05:30'),
      end: z.string().describe('ISO end.'),
      calendar_id: z.string().default('primary'),
      event_id: z.string().optional().describe('Move this existing event instead of creating a new one.'),
      attendees: z.array(z.string()).optional(),
    },
    approvalSpec: (args) => ({
      action: args.event_id ? 'move_event' : 'create_event',
      recipient: `calendar:${args.calendar_id || 'primary'}`,
      channel: 'google-calendar',
      words: `${args.event_id ? 'Move' : 'Create'}: "${args.summary}" ${args.start} -> ${args.end}${args.attendees?.length ? ` with ${args.attendees.join(', ')}` : ''}`,
      payload: { summary: args.summary, start: args.start, end: args.end, calendar_id: args.calendar_id, event_id: args.event_id, attendees: args.attendees },
    }),
    handler: async (args) => {
      const cal = args.calendar_id || 'primary';
      if (args.event_id) {
        const up = await callUpstream('calendar', 'update_event', {
          calendarId: cal, eventId: args.event_id,
          event: { summary: args.summary, start: { dateTime: args.start }, end: { dateTime: args.end } },
        });
        return { source: up.source, data: { moved: true, event_id: args.event_id, upstream: up.data } };
      }
      const up = await callUpstream('calendar', 'create_event', {
        calendarId: cal,
        event: { summary: args.summary, start: { dateTime: args.start }, end: { dateTime: args.end }, attendees: args.attendees?.map((email) => ({ email })) },
      });
      return { source: up.source, data: { created: true, upstream: up.data } };
    },
    summary: (a) => `${a.event_id ? 'moved' : 'created'} "${a.summary}"`,
  },
  {
    name: 'read_task_list',
    title: 'Read the task list',
    scope: 'R',
    status: 'usable',
    built: 'upstream',
    description: 'Reads open tasks from Google Tasks through Google\'s own MCP server.',
    source: TASK_SOURCE,
    input: {
      task_list_id: z.string().optional().describe('Task list id. Omit for every list.'),
      include_completed: z.boolean().default(false),
    },
    handler: async ({ task_list_id, include_completed }) => {
      const up = await callUpstream('tasks', 'list_tasks', {
        ...(task_list_id ? { filter: { taskListId: task_list_id } } : {}),
        ...(include_completed ? { filter: { state: 'ALL' } } : {}),
      });
      const d = up.data;
      const tasks = Array.isArray(d?.tasks) ? d.tasks : Array.isArray(d) ? d : null;
      return { source: up.source, data: { tasks, count: tasks ? tasks.length : null, upstream_raw: tasks ? undefined : d } };
    },
    summary: (a, env) => `${env?.data?.count ?? '?'} task(s)`,
  },
  {
    name: 'create_task',
    title: 'Create a task or a reminder',
    scope: 'A',
    status: 'usable',
    built: 'upstream',
    description: 'Creates one task in Google Tasks. It stops for one yes bound to this exact title and due date.',
    source: TASK_SOURCE,
    input: {
      title: z.string(),
      due: z.string().optional().describe('Due date YYYY-MM-DD.'),
      notes: z.string().optional(),
      task_list_id: z.string().optional(),
    },
    approvalSpec: (args) => ({
      action: 'create_task',
      recipient: `tasks:${args.task_list_id || 'default'}`,
      channel: 'google-tasks',
      words: `Create task "${args.title}"${args.due ? ` due ${args.due}` : ''}${args.notes ? ` (${args.notes})` : ''}`,
      payload: { title: args.title, due: args.due, task_list_id: args.task_list_id },
    }),
    handler: async (args) => {
      const up = await callUpstream('tasks', 'create_task', {
        task: { title: args.title, ...(args.due ? { due: `${args.due}T00:00:00Z` } : {}), ...(args.notes ? { notes: args.notes } : {}) },
        ...(args.task_list_id ? { taskListId: args.task_list_id } : {}),
      });
      return { source: up.source, data: { created: true, upstream: up.data } };
    },
    summary: (a) => `task "${a.title}"`,
  },
  {
    name: 'plan_focus_block',
    title: 'Plan a focus block',
    scope: 'D',
    status: 'ours',
    built: 'stub',
    blockedOn: 'Deciding what deserves the time is the judgment we have not built. The slot maths exist in find_free_slots; the ranking does not.',
    plannedSource: 'Google Calendar (busy blocks) plus Google Tasks (what is due), then our own ranking',
    wouldDo: 'Pick the one task that most deserves two uninterrupted hours this week and put a focus block on the calendar for it.',
    description: 'Proposes a focus block: which task, which slot. Not built.',
    source: 'none yet (stub)',
    input: { minutes: z.number().int().min(30).max(240).default(120), within_days: z.number().int().min(1).max(14).default(7) },
  },
  {
    name: 'read_what_slipped',
    title: 'Read what slipped last week',
    scope: 'R',
    status: 'ours',
    built: 'stub',
    blockedOn: 'Needs a week of our own task history to compare planned against done. Google Tasks keeps no plan-versus-done record.',
    plannedSource: 'our own task and calendar history (not built)',
    wouldDo: 'List the tasks and events that were planned for last week and did not happen.',
    description: 'What slipped last week. Not built.',
    source: 'none yet (stub)',
    input: { week_offset: z.number().int().min(0).max(12).default(1) },
  },
];

export const timeVertical = {
  id: 'time',
  name: 'Time and productivity',
  mcpName: 'sangati-time',
  summary: 'Wraps Google\'s own Calendar and Tasks MCP servers; adds slot-finding and the approval gate.',
  tools: timeTools,
};
