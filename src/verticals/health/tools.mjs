// Health and wellbeing: 11 tools. The strictest data rules of the six: nothing
// here leaves the owner's own store, so the store has to be ours and encrypted
// before any of it can be built. Every tool below is a stub for that reason, not
// for lack of a plan.

import { z } from 'zod';
import { stubTool } from '../../shared/stub-tool.mjs';

const STORE = 'our own encrypted record store (not built)';

export const healthTools = [
  stubTool({
    name: 'read_upcoming_appointments', title: 'Read upcoming appointments', scope: 'R', status: 'close',
    description: 'Reads appointments from calendar and email.',
    input: { days_ahead: z.number().int().min(1).max(120).default(30) },
    blockedOn: 'Reads Calendar and Gmail, so it needs both upstreams wired with the owner\'s own OAuth. Not a hospital system, and it will never see one.',
    plannedSource: 'Google Calendar and Gmail through their MCP servers',
    wouldDo: 'List what is coming up with the doctor, the clinic and the time.',
  }),
  stubTool({
    name: 'draft_booking_enquiry', title: 'Draft a booking or reschedule enquiry', scope: 'D', status: 'ours',
    description: 'Writes the message to a clinic asking for a slot or a change.',
    input: { doctor: z.string(), preferred_window: z.string(), reason: z.string().optional() },
    blockedOn: 'Needs a clinic directory and the owner\'s own words for a clinic. Neither exists yet.',
    plannedSource: 'clinic contact details the owner has used before',
    wouldDo: 'Draft a short message with the preferred window and the reason for the visit.',
  }),
  stubTool({
    name: 'book_appointment', title: 'Book the appointment', scope: 'A', status: 'ours',
    description: 'Books the appointment.',
    input: { doctor: z.string(), slot: z.string() },
    blockedOn: 'Clinics take phone calls and portals, not APIs. The honest build stops at a draft plus a call, which is what the plan says.',
    plannedSource: 'none: the booking happens on a phone call or the clinic\'s own portal',
    wouldDo: 'Draft the enquiry and hand the owner the number, rather than pretend to book.',
  }),
  stubTool({
    name: 'read_stored_record', title: 'Read a stored record or lab report', scope: 'R', status: 'ours',
    description: 'Reads one record or lab report from the owner\'s store.',
    input: { record_id: z.string().optional(), kind: z.enum(['lab_report', 'prescription', 'discharge', 'any']).default('any') },
    blockedOn: `The encrypted store does not exist yet. ABHA is gated and a clinic's register is paper.`,
    plannedSource: STORE,
    wouldDo: 'Return the record with the date it was filed and who filed it.',
  }),
  stubTool({
    name: 'summarise_last_visit', title: 'Summarise what the doctor said last visit', scope: 'D', status: 'ours',
    description: 'Writes up the last visit from the notes.',
    input: { doctor: z.string().optional(), visit_date: z.string().optional() },
    blockedOn: 'Needs the store above. A summary of a visit that is not stored is a guess.',
    plannedSource: STORE,
    wouldDo: 'One short paragraph: what was said, what was prescribed, what to watch.',
  }),
  stubTool({
    name: 'file_new_report', title: 'File a new report into the record', scope: 'A', status: 'ours',
    description: 'Files a new lab report or prescription.',
    input: { file_path: z.string(), kind: z.enum(['lab_report', 'prescription', 'discharge']), taken_on: z.string().optional() },
    blockedOn: 'The encrypted store does not exist yet, and a health record should not be written anywhere unencrypted, including a demo database.',
    plannedSource: STORE,
    wouldDo: 'Encrypt and file the report with its date, and read out the abnormal values against the last one.',
  }),
  stubTool({
    name: 'read_medicine_list', title: 'Read the current medicine list', scope: 'R', status: 'ours',
    description: 'Reads the medicines currently being taken.',
    input: {},
    blockedOn: 'Needs the store above.',
    plannedSource: STORE,
    wouldDo: 'List each medicine with dose, timing and who prescribed it.',
  }),
  stubTool({
    name: 'build_medicine_schedule', title: 'Build a schedule with reminders', scope: 'D', status: 'close',
    description: 'Turns the medicine list into a daily schedule.',
    input: { start_date: z.string().optional(), days: z.number().int().min(1).max(90).default(30) },
    blockedOn: 'Needs the medicine list above. The reminders themselves would ride on Calendar and Tasks.',
    plannedSource: 'the medicine list, then Google Calendar and Tasks',
    wouldDo: 'A schedule of times per medicine, as a draft the owner can edit before anything is set.',
  }),
  stubTool({
    name: 'set_medicine_reminders', title: 'Set or change the reminders', scope: 'A', status: 'usable',
    description: 'Creates the calendar and task reminders for the schedule.',
    input: { schedule_draft_id: z.string() },
    blockedOn: 'The plumbing exists in the time vertical, but it is only wired once the Google token is set. This tool calls it and stops for a yes.',
    plannedSource: 'Google Calendar and Tasks MCP servers',
    wouldDo: 'Create one recurring reminder per medicine time, and say exactly how many it created.',
  }),
  stubTool({
    name: 'read_next_followup', title: 'Read when the next follow-up is due', scope: 'R', status: 'close',
    description: 'Reads the next follow-up date from the records.',
    input: {},
    blockedOn: 'Needs the store above.',
    plannedSource: STORE,
    wouldDo: 'The next follow-up date and what it is for.',
  }),
  stubTool({
    name: 'draft_visit_questions', title: 'Draft the questions for the visit', scope: 'D', status: 'ours',
    description: 'Writes the questions to ask at the next visit.',
    input: { visit_date: z.string().optional() },
    blockedOn: 'Needs the store above: the questions come from what changed since last time.',
    plannedSource: STORE,
    wouldDo: 'Three questions worth asking, drawn from the last visit and the last lab report.',
  }),
];

export const healthVertical = {
  id: 'health',
  name: 'Health and wellbeing',
  mcpName: 'sangati-health',
  summary: 'Eleven tools, all waiting on our own encrypted store. Nothing here touches a hospital system.',
  tools: healthTools,
};
