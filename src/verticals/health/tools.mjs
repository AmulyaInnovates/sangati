// Health and wellbeing: 11 tools, all on the owner's own record store.
//
// The rule from the plan still holds: nothing here touches a hospital system, and
// nothing leaves this machine. What changed is that the store now exists, so the
// tools can be real. Two of them are honest about their limits and say so in the
// result: booking is a record of a call the owner made, not a call this software
// makes, and the visit summary is written from stored notes only.

import { z } from 'zod';
import { findTool } from '../../shared/search.mjs';
import { mergedTools } from '../../shared/merge.mjs';
import { leavesFor } from '../../shared/leaves.mjs';
import { ToolError } from '../../shared/registry.mjs';
import { nothingYet } from '../../shared/nothing-yet.mjs';
import * as store from './store.mjs';
import * as extra from './extras.mjs';
import { healthExtraTools } from './tools-extra.mjs';
import { documentToolsFor } from '../../documents/area-tools.mjs';
import { inr } from '../../shared/format.mjs';
import { daysBetween, ymd } from '../../shared/time.mjs';
import { encryptionState } from '../../shared/sealed.mjs';
import * as timeStore from '../time/store.mjs';
import { rulesTool } from '../../shared/rules-tool.mjs';

const CLINIC_SOURCE = 'the owner\'s own record of the clinic and the call';

export const healthTools = [
  {
    name: 'read_upcoming_appointments',
    title: 'Read upcoming appointments',
    scope: 'R',
    status: 'close',
    built: 'real',
    description: 'Appointments recorded in the owner\'s own store, with how many days away each is, plus any follow-up dates. It does not read a hospital system or a calendar provider.',
    source: store.SOURCE.appointments,
    input: { days_ahead: z.number().int().min(1).max(120).default(30) },
    handler: ({ days_ahead = 30 }) => {
      const rows = store.appointments({ daysAhead: days_ahead });
      return {
        data: {
          days_ahead,
          count: rows.length,
          appointments: rows,
          followups: store.followups({ status: 'open' }),
          nothing_yet: rows.length ? undefined : nothingYet('appointments', 'health appointments (op book)'),
          reading: 'Only what someone recorded here. An appointment made by phone and never written down will not appear.',
        },
      };
    },
    summary: (a, env) => `${env?.data?.count ?? 0} appointment(s)`,
  },
  {
    name: 'draft_booking_enquiry',
    title: 'Draft a booking or reschedule enquiry',
    scope: 'D',
    status: 'ours',
    built: 'real',
    description: 'Writes the message to a clinic asking for a slot or a change, and stores it as a draft. It does not send anything.',
    source: 'sangati.health.drafts: the message text, built from the owner\'s own details',
    input: {
      doctor: z.string(),
      preferred_window: z.string().describe('For example "Saturday morning" or "any evening this week".'),
      reason: z.string().optional(),
      language: z.enum(['hi', 'en']).default('en'),
    },
    handler: ({ doctor, preferred_window, reason, language = 'en' }) => {
      const body = language === 'hi'
        ? `नमस्ते, ${doctor} जी के लिए अपॉइंटमेंट चाहिए। समय: ${preferred_window}।${reason ? ` कारण: ${reason}।` : ''}\nकृपया बता दीजिए कौन सा स्लॉट उपलब्ध है। धन्यवाद।`
        : `Hello, I would like an appointment with ${doctor}. Preferred time: ${preferred_window}.${reason ? ` Reason: ${reason}.` : ''}\nPlease let me know which slot is free. Thank you.`;
      return {
        data: { doctor, preferred_window, reason: reason || null, language, body, next: 'Nothing was sent. Take this text to the phone or a message; this tool does not contact the clinic.' },
      };
    },
    summary: (a) => `booking enquiry for ${a.doctor}`,
  },
  {
    name: 'book_appointment',
    title: 'Record a booked appointment',
    scope: 'A',
    status: 'ours',
    built: 'real',
    description: 'Records an appointment the owner has already agreed on the phone, so it is in the store and can surface later. It does not call or book with the clinic; the plan is explicit that clinics take calls, not APIs.',
    source: store.SOURCE.appointments,
    input: {
      doctor: z.string(),
      clinic: z.string().optional(),
      at_time: z.string().describe('YYYY-MM-DD HH:MM, the slot the clinic gave.'),
      reason: z.string().optional(),
      note: z.string().optional(),
    },
    approvalSpec: (args) => ({
      action: 'book_appointment', recipient: args.doctor, channel: 'own-store',
      words: `Appointment with ${args.doctor}${args.clinic ? ` at ${args.clinic}` : ''} on ${args.at_time}${args.reason ? ` for ${args.reason}` : ''}`,
      payload: { doctor: args.doctor, at_time: args.at_time, clinic: args.clinic || null },
    }),
    handler: (args) => {
      const row = store.addAppointment({
        doctor: args.doctor, clinic: args.clinic || null, atTime: args.at_time,
        reason: args.reason || null, notes: args.note || null, source: 'phone_call',
      });
      const event = timeStore.addEvent({
        summary: `Doctor: ${row.doctor}${row.clinic ? ` (${row.clinic})` : ''}`,
        startAt: `${String(row.at_time).slice(0, 10)}T${String(row.at_time).slice(11, 16) || '10:00'}:00+05:30`,
        endAt: `${String(row.at_time).slice(0, 10)}T${String(Number(String(row.at_time).slice(11, 13) || 10) + 1).padStart(2, '0')}:${String(row.at_time).slice(14, 16) || '00'}:00+05:30`,
        notes: row.reason, source: 'health',
      });
      return { data: { appointment: row, calendar_event_id: event.id, note: 'Recorded, and put on the local calendar. The clinic was not contacted by this tool.',
        undo: 'The appointment stays: it is what the visit was written up against and what the reminders read. If it is not happening, the calendar event can be moved or taken off with time calendar (op move), and the appointment row keeps the record that it was once on the books.' } };
    },
    summary: (a, env) => `appointment with ${env?.data?.appointment?.doctor || a.doctor}`,
  },
  {
    name: 'reseal_records',
    title: 'Seal the reports that were filed before the passphrase existed',
    description: 'Walks the health files in this book and seals any that are still stored as they were, then points the record at the sealed bytes. Safe to run again: a sealed file is left alone. It changes no title, no date and no hash, and it prints counts, never content.',
    scope: 'A',
    status: 'ours',
    built: 'real',
    source: 'sangati.health.store: hlt_records and the file store',
    input: {},
    requiresApproval: () => true,
    approvalSpec: () => ({
      action: 'reseal_health_files', recipient: 'own-store', channel: 'own-store',
      words: 'Seal every health file in this book that is still stored as it was.',
      payload: {},
    }),
    handler: async (args, ctx) => {
      const out = await store.resealRecords({ account: ctx && ctx.account });
      return {
        data: {
          ...out,
          reading: `${out.sealed} file(s) sealed, ${out.already_sealed} already sealed, ${out.no_stored_file} with no file in the store. Nothing was deleted and no record was changed apart from where its bytes are kept.`,
        },
      };
    },
    summary: (a, env) => `${env?.data?.sealed || 0} file(s) sealed`,
  },
  {
    name: 'read_stored_record',
    title: 'Read a stored record or lab report',
    scope: 'R',
    status: 'ours',
    built: 'real',
    description: 'Reads one record from the owner\'s own store: what it is, when it was filed, the file it came from and the hash of what was filed. It does not read ABHA or any clinic system.',
    source: store.SOURCE.records,
    input: {
      record_id: z.string().optional(),
      kind: z.enum(['lab_report', 'prescription', 'discharge', 'visit_note', 'any']).default('any'),
      member: z.string().optional().describe('Whose records: a family member\'s name or id. Leave it out for everyone.'),
    },
    handler: ({ record_id, kind = 'any', member }) => {
      const who = member ? extra.memberByRef(member) : undefined;
      if (member && !who) throw new ToolError('MEMBER_NOT_FOUND', `No family member matching "${member}".`);
      let rows = store.records({ kind, recordId: record_id || null, limit: 500 });
      if (member) rows = rows.filter((r) => (r.member_id || null) === (who ? who.id : null));
      if (record_id && !rows.length) throw new ToolError('RECORD_NOT_FOUND', `No record ${record_id}.`);
      return {
        data: {
          count: rows.length,
          records: rows,
          nothing_yet: rows.length ? undefined : nothingYet('a stored record', 'health records (op file)'),
          encryption: encryptionState(),
          reading: 'A record is the file that was filed plus its hash. If the file on disk changes, the hash stops matching.',
        },
      };
    },
    summary: (a, env) => `${env?.data?.count ?? 0} record(s)`,
  },
  {
    name: 'read_report_file',
    title: 'Read the file behind a record',
    scope: 'R',
    status: 'ours',
    built: 'real',
    description: 'Reads the words of the file filed with one record, decrypting it when SANGATI_HEALTH_KEY is set. A sealed file with no key refuses by name, and a scan or a PDF is named as not text rather than read out as rubbish.',
    source: store.SOURCE.records,
    input: {
      record_id: z.string().describe('The record id, e.g. rec_3b6a68bc.'),
      limit: z.number().int().min(1).max(20000).default(4000).describe('How many characters of the file to return.'),
    },
    handler: async ({ record_id, limit = 4000 }, ctx) => {
      let out;
      const row = store.recordById(record_id);
      const kept = row && row.file_id
        ? await (await import('../../shared/file-store.mjs')).getFile(row.file_id, ctx && ctx.account).catch(() => null)
        : null;
      try {
        out = store.recordText({ recordId: record_id, limit, bytes: kept ? kept.buffer : null });
      } catch (err) {
        throw new ToolError(err.code || 'RECORD_NOT_READABLE', err.message);
      }
      return {
        data: {
          record_id: out.record.id, title: out.record.title, kind: out.record.kind,
          filed_at: out.record.filed_at, file_path: out.record.file_path, file_id: out.record.file_id || null,
          sha256: out.record.sha256, sealed: out.sealed, bytes: out.bytes ?? null,
          text: out.text, note: out.note,
          reading: 'The words in the file that was filed. The hash on the record is what proves it is the same file.',
        },
      };
    },
    summary: (a, env) => `${env?.data?.sealed ? 'sealed' : 'plain'} file for ${a.record_id}`,
  },
  {
    name: 'summarise_last_visit',
    title: 'Summarise what the doctor said last visit',
    scope: 'D',
    status: 'ours',
    built: 'real',
    description: 'Writes up the last visit from the notes stored against it: what was recorded, what was prescribed, what to watch. If nothing is stored it says so instead of inventing a visit, and it never adds anything the notes do not say.',
    source: store.SOURCE.records,
    input: {
      doctor: z.string().optional(),
      visit_date: z.string().optional().describe('YYYY-MM-DD, to pick a specific visit.'),
    },
    handler: ({ doctor, visit_date }) => {
      const rec = store.latestVisitNotes({ doctor: doctor || null });
      if (!rec) throw new ToolError('NO_RECORD', 'There is no visit note, prescription or report in the store, so there is nothing to summarise. A summary of a visit that is not stored would be a guess.');
      if (visit_date && String(rec.taken_on || '').slice(0, 10) !== visit_date) {
        return { data: { note: `The latest stored record is from ${rec.taken_on}, not ${visit_date}.`, latest: { id: rec.id, title: rec.title, taken_on: rec.taken_on } } };
      }
      const meds = store.medicines({ activeOnly: true });
      return {
        data: {
          record_id: rec.id, title: rec.title, kind: rec.kind, taken_on: rec.taken_on,
          doctor: rec.doctor, clinic: rec.clinic,
          what_was_recorded: rec.notes || '(no notes were stored with this record)',
          prescribed_now: meds.map((m) => `${m.name} ${m.dose || ''} ${m.timing || ''}`.trim()),
          caveat: 'Written only from what is stored. Anything the doctor said that nobody wrote down is not here.',
        },
      };
    },
    summary: (a, env) => `summary of ${env?.data?.title || 'the last visit'}`,
  },
  {
    name: 'file_new_report',
    title: 'File a new report into the record',
    scope: 'A',
    status: 'ours',
    built: 'real',
    description: 'Files a lab report, prescription or discharge summary into the owner\'s store, copying the bytes in and keeping the hash. Sealed when SANGATI_HEALTH_KEY is set; unencrypted, and said so, when it is not.',
    source: store.SOURCE.records,
    input: {
      file_path: z.string().describe('The report: a path on this machine, or a file id from POST /api/v1/files/upload.'),
      kind: z.enum(['lab_report', 'prescription', 'discharge', 'visit_note']),
      title: z.string().optional(),
      taken_on: z.string().optional().describe('YYYY-MM-DD, the date on the report.'),
      doctor: z.string().optional(),
      clinic: z.string().optional(),
      notes: z.string().optional(),
      member: z.string().optional().describe('Whose report this is: a family member\'s name or id. Leave it out for the owner\'s own.'),
    },
    approvalSpec: async (args, ctx) => {
      // An uploaded report is named by its id; it comes down to a path here, so a
      // file that is not there refuses before the owner is asked.
      const { refPath } = await import('../../shared/file-ref.mjs');
      const got = await refPath(args.file_path, { account: ctx && ctx.account, what: 'report' });
      return {
        action: 'file_new_report', recipient: 'own-store', channel: 'own-store',
        words: `File ${args.kind}: ${args.title || got.name}${args.taken_on ? ` taken ${args.taken_on}` : ''}`,
        payload: { file_path: args.file_path, kind: args.kind },
      };
    },
    handler: async (args, ctx) => {
      const { refPath } = await import('../../shared/file-ref.mjs');
      const got = await refPath(args.file_path, { account: ctx && ctx.account, what: 'report' });
      const member = args.member ? extra.memberByRef(args.member) : null;
      if (args.member && !member) throw new ToolError('MEMBER_NOT_FOUND', `No family member matching "${args.member}". Add them with add_family_member first.`);
      // The bytes go into the durable file store first, sealed when a passphrase
      // is set, because the deployment's own directory cannot take a file. The row
      // keeps the store's id and the hash of what was filed.
      const { readFileSync } = await import('node:fs');
      const { putFile } = await import('../../shared/file-store.mjs');
      const { sealBytes, healthKey } = await import('../../shared/sealed.mjs');
      const plain = readFileSync(got.path);
      const kept = healthKey() ? sealBytes(plain) : plain;
      const stored = await putFile({
        account: ctx.account,
        name: `${got.name}${healthKey() ? '.sealed' : ''}`,
        mime: 'application/octet-stream',
        bytes: kept,
      }).catch((err) => {
        if (err && err.code === 'NO_FILE_STORE') return null;
        throw err;
      });
      const out = store.fileRecord({
        kind: args.kind, title: args.title || `${args.kind} ${args.taken_on || ymd()}`,
        takenOn: args.taken_on || null, fromPath: got.path, fileId: stored ? stored.id : null,
        doctor: args.doctor || null, clinic: args.clinic || null, notes: args.notes || null,
        memberId: member ? member.id : null,
      });
      return { data: { ...out, note: out.encryption.encrypted ? 'Filed and sealed.' : `Filed, but NOT encrypted: ${out.encryption.how}.`,
        undo: 'A filed report is not deleted: it is the record the visit, the numbers and the trend are read from, and a medical file that can be removed silently is worse than one that stays. A report filed by mistake is left in place and the right one filed beside it.' } };
    },
    summary: (a, env) => `filed ${env?.data?.record?.title || a.kind}`,
  },
  {
    name: 'read_medicine_list',
    title: 'Read the current medicine list',
    scope: 'R',
    status: 'ours',
    built: 'real',
    description: 'Every medicine in the owner\'s store with dose, timing, who prescribed it and whether it is still running.',
    source: store.SOURCE.medicines,
    input: { active_only: z.boolean().default(true) },
    handler: ({ active_only = true }) => {
      const rows = store.medicines({ activeOnly: active_only });
      return {
        data: {
          count: rows.length,
          nothing_yet: rows.length ? undefined : nothingYet('a medicine', 'health medicines (op add)'),
          medicines: rows.map((m) => ({
            id: m.id, name: m.name, dose: m.dose, timing: m.timing, prescriber: m.prescriber,
            started_on: m.started_on, until_on: m.until_on,
            running: !m.until_on || daysBetween(m.until_on) <= 0,
          })),
        },
      };
    },
    summary: (a, env) => `${env?.data?.count ?? 0} medicine(s)`,
  },
  {
    name: 'build_medicine_schedule',
    title: 'Build a schedule with reminders',
    scope: 'D',
    status: 'close',
    built: 'real',
    description: 'Turns the medicine list into a dated schedule with times, stored as a draft the owner can look at before any reminder exists.',
    source: store.SOURCE.schedule,
    input: {
      medicine_id: z.string().optional().describe('One medicine. Omit for every active medicine.'),
      times: z.array(z.string()).default(['09:00', '21:00']).describe('Times of day, 24 hour, e.g. ["09:00","14:00","21:00"].'),
      days: z.number().int().min(1).max(90).default(30),
      start_date: z.string().optional(),
    },
    handler: ({ medicine_id, times, days = 30, start_date }) => {
      const rows = store.buildSchedule({ medicineId: medicine_id || null, times, days, startOn: start_date || null });
      return {
        data: {
          count: rows.length,
          schedules: rows,
          next: 'Nothing is reminding anyone yet. set_medicine_reminders turns a schedule into reminders, and that stops for one yes.',
        },
      };
    },
    summary: (a, env) => `${env?.data?.count ?? 0} schedule(s) drafted`,
  },
  {
    name: 'set_medicine_reminders',
    title: 'Set or change the reminders',
    scope: 'A',
    status: 'usable',
    built: 'real',
    description: 'Creates one reminder per medicine time from a drafted schedule. Reminders are stored here and, when a calendar is configured, also written as calendar entries. It stops for one yes.',
    source: store.SOURCE.schedule,
    input: { schedule_draft_id: z.string() },
    approvalSpec: (args) => {
      const s = store.scheduleById(args.schedule_draft_id);
      if (!s) throw new ToolError('SCHEDULE_NOT_FOUND', `No schedule ${args.schedule_draft_id}. Build one first.`);
      return {
        action: 'set_medicine_reminders', recipient: 'own-store', channel: 'reminders',
        words: `${s.medicine_name}: reminders at ${String(s.times_csv).split(',').join(', ')} for ${s.days} days from ${s.start_on}`,
        payload: { schedule_id: s.id },
      };
    },
    handler: (args) => {
      const out = store.setReminders({ scheduleId: args.schedule_draft_id });
      return {
        data: {
          schedule: out.schedule,
          created: out.reminders.length,
          reminders: out.reminders,
          note: 'Stored as reminders on this machine. A phone notification needs a calendar or a notification app, which this build does not write to unless a calendar backend is configured.',
          undo: 'Set the reminders again with health medicines (op set_reminders) for the same schedule to change the times, or stop the medicine (op stop) to take it off the list. The reminder rows themselves are not deleted, so the adherence read still adds up.',
        },
      };
    },
    summary: (a, env) => `${env?.data?.created ?? 0} reminder(s)`,
  },
  {
    name: 'read_next_followup',
    title: 'Read when the next follow-up is due',
    scope: 'R',
    status: 'close',
    built: 'real',
    description: 'The next follow-up date in the owner\'s store, what it is for, and how many days away it is.',
    source: store.SOURCE.appointments,
    input: {},
    handler: () => {
      const next = store.nextFollowup();
      return {
        data: next
          ? { ...next, reading: 'Recorded follow-ups only. A doctor who said "come back in a month" and nobody wrote down leaves no trace here.' }
          : { followup: null, reading: 'No follow-up is recorded.' },
      };
    },
    summary: (a, env) => (env?.data?.due_on ? `follow-up on ${env.data.due_on}` : 'no follow-up recorded'),
  },
  {
    name: 'draft_visit_questions',
    title: 'Draft the questions for the visit',
    scope: 'D',
    status: 'ours',
    built: 'real',
    description: 'Three questions for the next visit, drawn from the last stored record, the medicines running and the follow-up reason. Each question names what it came from.',
    source: store.SOURCE.records,
    input: { visit_date: z.string().optional() },
    handler: ({ visit_date }) => {
      const rec = store.latestVisitNotes({});
      const meds = store.medicines({ activeOnly: true });
      const next = store.nextFollowup();
      const questions = [];
      if (rec) questions.push(`At the last visit (${rec.taken_on || 'date not recorded'}) the note says: "${String(rec.notes || rec.title).slice(0, 120)}". Is that still the picture?`);
      if (meds.length) questions.push(`I am on ${meds.map((m) => m.name).join(', ')}. Should any of these stop or change?`);
      if (next) questions.push(`The follow-up was set for ${next.due_on}${next.reason ? ` (${next.reason})` : ''}. Is that still the right interval?`);
      if (!questions.length) questions.push('Nothing is stored yet, so there is nothing to draw a question from. Record the last visit first.');
      return {
        data: {
          visit_date: visit_date || null,
          questions,
          drawn_from: { record_id: rec?.id || null, medicines: meds.map((m) => m.name), followup_due: next?.due_on || null },
          caveat: 'Questions come only from what is stored. Nothing here is medical advice.',
        },
      };
    },
    summary: (a, env) => `${env?.data?.questions?.length ?? 0} question(s)`,
  },
  {
    name: 'compare_lab_values',
    title: 'Compare the numbers in a lab report',
    scope: 'R',
    status: 'ours',
    built: 'real',
    description: 'Reads the values out of the notes stored against a report and compares two reports: what moved, by how much, and whether the newer number is inside the range written on the report. A line it cannot read is listed as unread, never guessed at, and nothing here is medical advice.',
    source: store.SOURCE.records,
    input: {
      op: z.enum(['read', 'compare']).default('compare'),
      record_id: z.string().optional().describe('read: which report.'),
      older_record_id: z.string().optional().describe('compare: the older report. Defaults to the second newest report on file.'),
      newer_record_id: z.string().optional().describe('compare: the newer report. Defaults to the newest report on file.'),
    },
    handler: ({ op = 'compare', record_id, older_record_id, newer_record_id }) => {
      if (op === 'read') {
        if (!record_id) throw new ToolError('NO_RECORD', 'read needs record_id: the report to read.');
        const out = store.labValues({ recordId: record_id });
        return {
          data: {
            ...out,
            flagged: out.values.filter((v) => v.out_of_range).map((v) => `${v.name} ${v.value}${v.unit ? ` ${v.unit}` : ''} (range ${v.low}-${v.high})`),
            caveat: 'Read only from the notes stored against this report. The ranges are the ones written on it. This is not medical advice.',
          },
        };
      }
      let older = older_record_id || null;
      let newer = newer_record_id || null;
      if (!older || !newer) {
        const reports = store.reportsNewestFirst({ limit: 2 });
        if (reports.length < 2) throw new ToolError('NOT_ENOUGH_REPORTS', `There ${reports.length === 1 ? 'is one report' : 'are no reports'} on file. Two are needed to compare. Nothing was invented.`);
        newer = newer || reports[0].id;
        older = older || reports[1].id;
      }
      const out = store.compareLabValues({ olderId: older, newerId: newer });
      return {
        data: {
          ...out,
          flagged_now: out.changes.filter((c) => c.out_of_range).map((c) => `${c.name} ${c.now}${c.unit ? ` ${c.unit}` : ''}`),
          caveat: 'Arithmetic on what the two reports say. A change is not a diagnosis, and this build does not give medical advice: take it to the doctor.',
        },
      };
    },
    summary: (a, env) => (a.op === 'read' ? `${env?.data?.values?.length ?? 0} value(s) read` : `${env?.data?.changes?.length ?? 0} value(s) compared`),
  },

];

export const healthVertical = {
  id: 'health',
  name: 'Health and wellbeing',
  mcpName: 'sangati-health',
  summary: 'Twenty-six tools on the owner\'s own record store: appointments, records, medicines, doses, symptoms, vaccines, claims and the visit brief. Nothing here touches a hospital system.',
  tools: mergedTools('health', [
    ...healthTools,
    ...healthExtraTools,
    ...documentToolsFor('health'),
    rulesTool('health', 'your health'),
    findTool('health'),
    ...leavesFor('health', ['zapier_action', 'fetch_page']),
  ]),
};
