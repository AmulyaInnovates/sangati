// The deeper half of health: the family, the symptoms, the doses, the vaccines,
// the claims and the visit brief. Every tool reads or writes the owner's own
// store, and every write stops for one yes.

import { z } from 'zod';
import { ToolError } from '../../shared/registry.mjs';
import { inr } from '../../shared/format.mjs';
import { daysBetween, isRealDate, ymd } from '../../shared/time.mjs';
import * as store from './store.mjs';
import * as extra from './extras.mjs';
import { nothingYet } from '../../shared/nothing-yet.mjs';

// A name, an id, "all", or nothing for the owner. Never a silent fallback: a
// person who was asked for and not found is an error, not the owner's records,
// and one person's rows are never mixed into another's.
function who(ref) {
  const s = String(ref || '').trim().toLowerCase();
  if (s === 'all' || s === 'everyone') return { memberId: null, memberName: null, scoped: false, label: 'everyone' };
  if (!ref || ['self', 'me', 'owner', 'myself', 'mine'].includes(s)) return { memberId: null, memberName: null, scoped: true, label: 'owner' };
  const m = extra.memberByRef(ref);
  if (!m) throw new ToolError('MEMBER_NOT_FOUND', `No family member matching "${ref}". Add them with add_family_member first; a record with nobody to hang it on would be lost.`);
  return { memberId: m.id, memberName: m.name, scoped: true, label: m.name };
}

// The medicine a dose belongs to. Resolved before the gate opens, so a dose of
// something that is not on the list is refused rather than approved and dropped.
function medicineFor(ref) {
  const meds = store.medicines({ activeOnly: false });
  const med = meds.find((m) => m.id === ref)
    || meds.find((m) => m.name.toLowerCase() === String(ref).toLowerCase())
    || meds.find((m) => m.name.toLowerCase().includes(String(ref).toLowerCase()));
  if (!med) throw new ToolError('MEDICINE_NOT_FOUND', `No medicine matching "${ref}" on the list. A dose of something that is not on the list would not count towards anything.`);
  return med;
}

const memberInput = z.string().optional().describe('Whose record: a family member\'s name or id, or "all". Leave it out for the owner\'s own.');

export const healthExtraTools = [
  {
    name: 'add_family_member',
    title: 'Add a family member',
    scope: 'A',
    status: 'ours',
    built: 'real',
    description: 'Adds one person whose health records are kept in the same store, so a child\'s fever and the owner\'s sugar do not land in one pile. It stops for one yes because it writes a person.',
    source: extra.SOURCE.members,
    input: {
      name: z.string(),
      relation: z.string().optional().describe('For example "wife", "son", "mother".'),
      dob: z.string().optional().describe('YYYY-MM-DD.'),
      blood_group: z.string().optional(),
      notes: z.string().optional(),
    },
    approvalSpec: (args) => ({
      action: 'add_family_member', recipient: 'own-store', channel: 'own-store',
      words: `Add ${args.name}${args.relation ? ` (${args.relation})` : ''} to the family records`,
      payload: { name: args.name, relation: args.relation || null },
    }),
    handler: (args) => {
      const dup = extra.members().find((m) => m.name.toLowerCase() === String(args.name).toLowerCase());
      if (dup) throw new ToolError('MEMBER_EXISTS', `${dup.name} is already on the list as ${dup.id}.`);
      const row = extra.addMember({ name: args.name, relation: args.relation || null, dob: args.dob || null, bloodGroup: args.blood_group || null, notes: args.notes || null });
      return { data: { member: row, count: extra.members().length, next: 'Their records now carry their id, and a tool asked for one person returns only theirs.',
        undo: 'A family member is not deleted: their records, medicines and vaccinations carry that id, and removing the person would leave those rows pointing at nobody. Added by mistake with no records on them is the only case worth arguing about, and it still stays rather than risk the rest.' } };
    },
    summary: (a, env) => `added ${env?.data?.member?.name || a.name}`,
  },
  {
    name: 'read_family_members',
    title: 'Read the family members on file',
    scope: 'R',
    status: 'ours',
    built: 'real',
    description: 'Everyone whose records are kept here, with how many records, symptoms, vaccines and claims belong to each, and a count for the owner. Nothing is assumed about who lives with whom.',
    source: extra.SOURCE.members,
    input: {},
    handler: () => {
      const rows = extra.memberCounts();
      const owner = {
        name: 'owner',
        records: Number(store.records({ limit: 1000 }).filter((r) => !r.member_id).length),
        symptoms: Number(extra.symptoms({ memberId: null, scoped: true, days: 3650 }).length),
        medicines: Number(store.medicines({ activeOnly: false }).filter((m) => !m.member_id).length),
      };
      return {
        data: {
          count: rows.length,
          members: rows,
          owner,
          reading: 'Only people someone added here. A family member with no row keeps no records apart from anyone else\'s.',
        },
      };
    },
    summary: (a, env) => `${env?.data?.count ?? 0} family member(s)`,
  },
  {
    name: 'log_symptom',
    title: 'Log a symptom',
    scope: 'A',
    status: 'ours',
    built: 'real',
    description: 'Writes down one thing that was felt, when, how bad from 1 to 10, and for whom. It stops for one yes because it writes a health record. It does not diagnose anything.',
    source: extra.SOURCE.symptoms,
    input: {
      symptom: z.string().describe('In the owner\'s words: "afternoon headache", "knee pain", "dizziness on standing".'),
      member: memberInput,
      severity: z.number().int().min(1).max(10).optional().describe('1 is mild, 10 is the worst it has been.'),
      started_on: z.string().optional().describe('YYYY-MM-DD. Defaults to today.'),
      at_time: z.string().optional().describe('HH:MM, if the time of day matters.'),
      notes: z.string().optional(),
    },
    approvalSpec: (args) => {
      const w = who(args.member);
      return {
        action: 'log_symptom', recipient: w.label, channel: 'own-store',
        words: `${w.label}: ${args.symptom}${args.severity ? ` (${args.severity}/10)` : ''} on ${args.started_on || ymd()}`,
        payload: { member: w.label, symptom: args.symptom, severity: args.severity || null },
      };
    },
    handler: (args) => {
      const w = who(args.member);
      const row = extra.addSymptom({
        memberId: w.memberId, memberName: w.memberName, symptom: args.symptom,
        severity: args.severity ?? null, startedOn: args.started_on || null, atTime: args.at_time || null, notes: args.notes || null,
      });
      const same = extra.symptoms({ memberId: w.memberId, scoped: w.scoped, days: 90 }).filter((s) => s.symptom.toLowerCase() === String(args.symptom).toLowerCase());
      return {
        data: {
          symptom: row,
          same_symptom_in_90_days: same.length,
          reading: 'Logged as written. Nothing here says what caused it.',
          undo: 'A logged symptom stays: the pattern read counts these rows, and a log you can quietly delete is not a log. If it was logged for the wrong person or the wrong day, log the correction as its own entry so the history shows both.',
        },
      };
    },
    summary: (a, env) => `logged ${env?.data?.symptom?.symptom || a.symptom}`,
  },
  {
    name: 'read_symptom_pattern',
    title: 'Read the pattern in what was felt',
    scope: 'R',
    status: 'ours',
    built: 'real',
    description: 'Groups the logged symptoms over a window: how many times, the first and last date, the average and highest severity, how many were in the last 30 days against before that, and whether it keeps coming back. Counted from logged rows only, and it says so.',
    source: extra.SOURCE.symptoms,
    input: {
      member: memberInput,
      days: z.number().int().min(7).max(730).default(90),
    },
    handler: ({ member, days = 90 }) => {
      const w = who(member);
      const rows = extra.symptomPattern({ memberId: w.memberId, scoped: w.scoped, days });
      return {
        data: {
          who: w.label,
          days,
          count: rows.length,
          patterns: rows,
          nothing_yet: rows.length ? undefined : nothingYet('a logged symptom', 'health symptoms (op log)'),
          total_entries: extra.symptoms({ memberId: w.memberId, scoped: w.scoped, days }).length,
          reading: 'A pattern is only as good as the logging. Days nobody wrote down are missing, not clear.',
          caveat: 'This is a count of what was written down, not a diagnosis.',
        },
      };
    },
    summary: (a, env) => `${env?.data?.count ?? 0} symptom(s) grouped`,
  },
  {
    name: 'log_medicine_dose',
    title: 'Log a dose taken or skipped',
    scope: 'A',
    status: 'ours',
    built: 'real',
    description: 'Records one dose of one medicine as taken or skipped, with the date and the reason when it was skipped. It stops for one yes because it writes the adherence record that the adherence read counts.',
    source: extra.SOURCE.doses,
    input: {
      medicine: z.string().describe('The medicine name or id, as it is in the list.'),
      member: memberInput,
      status: z.enum(['taken', 'skipped']).default('taken'),
      on: z.string().optional().describe('YYYY-MM-DD. Defaults to today.'),
      at_time: z.string().optional().describe('HH:MM.'),
      reason: z.string().optional().describe('Why it was skipped, when it was.'),
    },
    approvalSpec: (args) => {
      const w = who(args.member);
      medicineFor(args.medicine);
      return {
        action: 'log_medicine_dose', recipient: w.label, channel: 'own-store',
        words: `${w.label}: ${args.medicine} ${args.status || 'taken'} on ${args.on || ymd()}${args.reason ? ` (${args.reason})` : ''}`,
        payload: { member: w.label, medicine: args.medicine, status: args.status || 'taken' },
      };
    },
    handler: (args) => {
      const w = who(args.member);
      const med = medicineFor(args.medicine);
      const row = extra.addDose({
        memberId: w.memberId, memberName: w.memberName, medicineId: med.id, medicineName: med.name,
        forDate: args.on || null, atTime: args.at_time || null, status: args.status || 'taken', reason: args.reason || null,
      });
      return { data: { dose: row, medicine_id: med.id, note: 'One row. The adherence read counts these against the schedule.',
        undo: 'A logged dose stays: the adherence read counts it, so deleting it would change a number the doctor may already have been shown. A dose logged by mistake is answered by logging the correction as its own row.' } };
    },
    summary: (a, env) => `${env?.data?.dose?.medicine_name || a.medicine} ${env?.data?.dose?.status || ''}`.trim(),
  },
  {
    name: 'read_adherence',
    title: 'Read what was taken and what was missed',
    scope: 'R',
    status: 'ours',
    built: 'real',
    description: 'Per medicine, over a window: the doses the schedule expected, how many were logged as taken or skipped, how many have no entry, the percentage, the longest gap and the recent days with nothing logged. Expected doses come from the reminder times when a schedule exists, otherwise from the timing written on the medicine, and a timing that cannot be read is named rather than guessed.',
    source: extra.SOURCE.doses,
    input: {
      member: memberInput,
      days: z.number().int().min(7).max(180).default(30),
    },
    handler: ({ member, days = 30 }) => {
      const w = who(member);
      const rows = extra.adherence({ memberId: w.memberId, scoped: w.scoped, days });
      return {
        data: {
          who: w.label,
          days,
          count: rows.length,
          nothing_yet: rows.length ? undefined : nothingYet('a medicine', 'health medicines (op add)'),
          medicines: rows,
          reading: 'Missed is expected minus taken minus skipped. A dose nobody logged counts as missed here, which is the honest reading of an empty row, not a claim that it was not taken.',
        },
      };
    },
    summary: (a, env) => `${env?.data?.count ?? 0} medicine(s) read`,
  },
  {
    name: 'read_lab_trend',
    title: 'Read one lab value across every report',
    scope: 'R',
    status: 'ours',
    built: 'real',
    description: 'One analyte (HbA1c, vitamin D, TSH) across all the reports on file, oldest to newest, with the change since the first, the highest and lowest, and whether the newest is inside the range written on its report. When the name is not found it lists the names that are on file instead of inventing one. Not medical advice.',
    source: store.SOURCE.records,
    input: {
      name: z.string().describe('The analyte as it is written on the report, or part of it: "HbA1c", "vitamin D".'),
      member: memberInput,
    },
    handler: ({ name, member }) => {
      const w = who(member);
      const out = extra.labTrend({ name, memberId: w.memberId, scoped: w.scoped });
      if (!out.points) {
        throw new ToolError('NO_SUCH_VALUE', `No value matching "${name}" is in the notes of any report on file. The names that are there: ${out.names_on_file.join(', ') || '(none readable)'}. Nothing was invented.`);
      }
      return {
        data: {
          who: w.label,
          ...out,
          reading: 'Every point is a value read from the notes stored against a report. A trend is arithmetic on those numbers, not a diagnosis.',
        },
      };
    },
    summary: (a, env) => `${a.name}: ${env?.data?.points ?? 0} point(s)`,
  },
  {
    name: 'add_vaccination',
    title: 'Record a vaccine, given or due',
    scope: 'A',
    status: 'ours',
    built: 'real',
    description: 'Writes one vaccine row: what it was, which dose, the date it was given, or the date the next one is due when it is not given yet. It stops for one yes because it writes a health record.',
    source: extra.SOURCE.vaccines,
    input: {
      vaccine: z.string(),
      member: memberInput,
      dose_no: z.number().int().min(1).max(10).optional(),
      given_on: z.string().optional().describe('YYYY-MM-DD, when it was given.'),
      due_on: z.string().optional().describe('YYYY-MM-DD, when the next one is due. Needed when it has not been given.'),
      place: z.string().optional(),
      batch: z.string().optional(),
      notes: z.string().optional(),
    },
    approvalSpec: (args) => {
      const w = who(args.member);
      return {
        action: 'add_vaccination', recipient: w.label, channel: 'own-store',
        words: `${w.label}: ${args.vaccine}${args.dose_no ? ` dose ${args.dose_no}` : ''} ${args.given_on ? `given ${args.given_on}` : `due ${args.due_on || '(no date)'}`}`,
        payload: { member: w.label, vaccine: args.vaccine, given_on: args.given_on || null, due_on: args.due_on || null },
      };
    },
    handler: (args) => {
      const w = who(args.member);
      if (!args.given_on && !args.due_on) throw new ToolError('NO_DATE', 'A vaccine row needs the date it was given, or the date it is due. Without one it would sit on the list saying nothing.');
      const row = extra.addVaccine({
        memberId: w.memberId, memberName: w.memberName, vaccine: args.vaccine, doseNo: args.dose_no ?? null,
        givenOn: args.given_on || null, dueOn: args.due_on || null, place: args.place || null, batch: args.batch || null, notes: args.notes || null,
      });
      return { data: { vaccination: row,
        undo: 'A vaccination stays: it is the record of what was given and when, and the due list is built from it. There is no delete, because a dose that can be removed silently is the one thing an immunisation history must not allow.' } };
    },
    summary: (a, env) => `${env?.data?.vaccination?.vaccine || a.vaccine} recorded`,
  },
  {
    name: 'read_vaccinations_due',
    title: 'Read what is given and what is due',
    scope: 'R',
    status: 'ours',
    built: 'real',
    description: 'The vaccines recorded here, and the ones with a due date that is close or already past, with the days left. It does not know a vaccination schedule: a dose with no due date on it is not given one.',
    source: extra.SOURCE.vaccines,
    input: {
      member: memberInput,
      days_ahead: z.number().int().min(1).max(730).default(60),
    },
    handler: ({ member, days_ahead = 60 }) => {
      const w = who(member);
      const out = extra.vaccinesDue({ days: days_ahead, memberId: w.memberId, scoped: w.scoped });
      return {
        data: {
          who: w.label,
          days_ahead,
          due: out.due,
          overdue: out.due.filter((v) => v.overdue).length,
          given: out.given,
          nothing_yet: (out.due.length + out.given.length) ? undefined : nothingYet('a vaccination', 'health vaccines (op add)'),
          reading: 'Only vaccines with a row here. This build does not carry a national immunisation schedule, so a due date it was never told is not on the list.',
        },
      };
    },
    summary: (a, env) => `${env?.data?.due?.length ?? 0} due`,
  },
  {
    name: 'log_insurance_claim',
    title: 'Log an insurance claim',
    scope: 'A',
    status: 'ours',
    built: 'real',
    description: 'Writes down a claim that was filed: the insurer, the policy, the hospital, the amount claimed, the date it went in and the reference. It stops for one yes because it writes a money record. Nothing is submitted to any insurer.',
    source: extra.SOURCE.claims,
    input: {
      insurer: z.string(),
      member: memberInput,
      claimed_paise: z.number().int().min(0).describe('The amount claimed, in paise. Rs 48,000 is 4800000.'),
      policy_no: z.string().optional(),
      hospital: z.string().optional(),
      filed_on: z.string().optional().describe('YYYY-MM-DD. Defaults to today.'),
      reference: z.string().optional().describe('The claim number the insurer gave.'),
      notes: z.string().optional(),
    },
    approvalSpec: (args) => {
      const w = who(args.member);
      return {
        action: 'log_insurance_claim', recipient: args.insurer, channel: 'own-store',
        words: `${w.label}: claim with ${args.insurer} for ${inr(args.claimed_paise)} filed ${args.filed_on || ymd()}`,
        payload: { insurer: args.insurer, claimed_paise: args.claimed_paise, member: w.label },
      };
    },
    handler: (args) => {
      const w = who(args.member);
      const row = extra.addClaim({
        memberId: w.memberId, memberName: w.memberName, insurer: args.insurer, policyNo: args.policy_no || null,
        hospital: args.hospital || null, claimedPaise: args.claimed_paise, filedOn: args.filed_on || null,
        reference: args.reference || null, notes: args.notes || null,
      });
      return {
        data: {
          claim: { ...row, claimed_display: inr(row.claimed_paise) },
          note: 'Written down here. Nothing was filed with the insurer by this tool.',
          undo: 'A claim is money and a policy reference, so there is no delete. Its progress is moved with health claims (op update) as the insurer answers, and the row keeps the history of what was claimed.',
        },
      };
    },
    summary: (a, env) => `claim with ${env?.data?.claim?.insurer || a.insurer}`,
  },
  {
    name: 'read_pending_claims',
    title: 'Read the claims still open',
    scope: 'R',
    status: 'ours',
    built: 'real',
    description: 'Every claim that is not settled or rejected, how long it has been since it was filed, what was claimed, and the total still open. Settled and rejected claims are shown when asked for.',
    source: extra.SOURCE.claims,
    input: {
      member: memberInput,
      status: z.enum(['pending', 'settled', 'rejected', 'all']).default('pending'),
    },
    handler: ({ member, status = 'pending' }) => {
      const w = who(member);
      const rows = extra.claims({ status, memberId: w.memberId, scoped: w.scoped });
      const open = rows.filter((c) => c.still_open);
      return {
        data: {
          who: w.label,
          status,
          count: rows.length,
          open_total_paise: open.reduce((s, c) => s + (c.claimed_paise || 0), 0),
          open_total_display: inr(open.reduce((s, c) => s + (c.claimed_paise || 0), 0)),
          oldest_days: open.length ? Math.max(...open.map((c) => c.days_since_filed)) : null,
          nothing_yet: rows.length ? undefined : nothingYet('an insurance claim', 'health claims (op log)'),
          claims: rows.map((c) => ({
            id: c.id, insurer: c.insurer, policy_no: c.policy_no, hospital: c.hospital,
            claimed_display: inr(c.claimed_paise), settled_display: c.settled_paise === null ? null : inr(c.settled_paise),
            filed_on: c.filed_on, days_since_filed: c.days_since_filed, status: c.status, reference: c.reference,
          })),
          reading: 'Only claims written down here. An insurer\'s own portal is the authority on where a claim has reached.',
        },
      };
    },
    summary: (a, env) => `${env?.data?.count ?? 0} claim(s)`,
  },
  {
    name: 'update_claim_status',
    title: 'Move a claim on',
    scope: 'A',
    status: 'ours',
    built: 'real',
    description: 'Records where a claim has reached: in progress, settled with the amount that was actually paid, or rejected. It stops for one yes, and a settled claim without an amount is refused rather than filled in.',
    source: extra.SOURCE.claims,
    input: {
      claim_id: z.string(),
      status: z.enum(['pending', 'in_progress', 'settled', 'rejected']),
      settled_paise: z.number().int().min(0).optional().describe('What the insurer actually paid, in paise. Required when settling.'),
      note: z.string().optional(),
    },
    approvalSpec: (args) => {
      const row = extra.claims({ status: 'all' }).find((c) => c.id === args.claim_id);
      if (!row) throw new ToolError('CLAIM_NOT_FOUND', `No claim ${args.claim_id}. Log it first.`);
      if (args.status === 'settled' && (args.settled_paise === undefined || args.settled_paise === null)) {
        throw new ToolError('NEEDS_THE_AMOUNT', 'Marking a claim settled needs the amount that was actually paid. Without it the row would read as if the whole claim was paid.');
      }
      return {
        action: 'update_claim_status', recipient: row.insurer, channel: 'own-store',
        words: `Claim ${row.insurer} ${row.reference || row.id}: ${args.status}${args.settled_paise ? ` at ${inr(args.settled_paise)}` : ''}`,
        payload: { claim_id: row.id, status: args.status, settled_paise: args.settled_paise ?? null },
      };
    },
    handler: (args) => {
      const row = extra.updateClaim({ claimId: args.claim_id, status: args.status, settledPaise: args.settled_paise ?? null, note: args.note || null });
      return {
        data: {
          claim: { ...row, claimed_display: inr(row.claimed_paise), settled_display: row.settled_paise === null ? null : inr(row.settled_paise) },
          shortfall: row.settled_paise !== null && row.settled_paise !== undefined ? inr(Math.max(0, row.claimed_paise - row.settled_paise)) : null,
        },
      };
    },
    summary: (a, env) => `${env?.data?.claim?.insurer || a.claim_id}: ${env?.data?.claim?.status || a.status}`,
  },
  {
    name: 'prepare_visit',
    title: 'Prepare for the visit',
    scope: 'D',
    status: 'ours',
    built: 'real',
    description: 'Pulls the last few months into one brief: appointments kept and coming, how often each symptom came back, medicines started and stopped, the lab values that were out of range and how they moved, adherence, follow-ups, vaccines due and claims open, plus a list of what is missing from the record. It writes nothing and gives no advice.',
    source: store.SOURCE.records,
    input: {
      member: memberInput,
      months: z.number().int().min(1).max(24).default(4),
    },
    handler: ({ member, months = 4 }) => {
      const w = who(member);
      const out = extra.prepareVisit({ months, memberId: w.memberId, scoped: w.scoped });
      return {
        data: {
          ...out,
          caveat: 'Every line is pulled from what is stored here. A visit nobody wrote down, a test done elsewhere and not filed, and a dose nobody logged are all absent rather than assumed. None of this is medical advice.',
        },
      };
    },
    summary: (a, env) => `brief for ${env?.data?.member || 'the owner'}, ${a.months || 4} months`,
  },

  {
    name: 'add_medicine',
    title: 'A medicine on the list',
    description: 'Puts one medicine on the list with its dose and when it is taken, so a dose can be logged against it and a stop can be recorded later. Nothing is scheduled and no reminder is set by this; that is the schedule and the reminders. It adds for one yes, and refuses a second entry under a name already on the list.',
    scope: 'A',
    status: 'ours',
    built: 'real',
    source: extra.SOURCE.medicines,
    input: {
      name: z.string().describe('The medicine as it is written on the strip, such as Metformin 500 mg.'),
      dose: z.string().describe('How much is taken, such as 1 tablet.'),
      timing: z.string().optional().describe('When it is taken, in words, such as after breakfast.'),
      prescriber: z.string().optional().describe('Who prescribed it.'),
      started_on: z.string().optional().describe('YYYY-MM-DD it started. Defaults to today.'),
      until_on: z.string().optional().describe('YYYY-MM-DD it is meant to stop. Leave out for one that runs on.'),
      notes: z.string().optional().describe('One line worth keeping with it.'),
    },
    approvalSpec: (a) => {
      const name = String(a.name || '').trim();
      const dose = String(a.dose || '').trim();
      if (!name || !dose) throw new ToolError('BAD_ARGUMENTS', 'A medicine needs a name and a dose. Nothing was changed.');
      const dup = store.medicines({ activeOnly: false }).find((m) => String(m.name).toLowerCase() === name.toLowerCase());
      if (dup) throw new ToolError('MEDICINE_EXISTS', `${dup.name} is already on the list as ${dup.id}. A second entry under the same name would split its doses. Nothing was changed.`);
      for (const [field, value] of [['started_on', a.started_on], ['until_on', a.until_on]]) {
        if (value && !isRealDate(value)) throw new ToolError('BAD_DATE', `${field} has to be a real day as YYYY-MM-DD. Nothing was changed.`);
      }
      const start = a.started_on || ymd();
      if (a.until_on && a.until_on < start) throw new ToolError('BAD_DATE', `It cannot stop on ${a.until_on}, before it starts on ${start}. Nothing was changed.`);
      return {
        action: 'add_medicine', recipient: 'your medicines', channel: 'own-store',
        words: `Add ${name}, ${dose}${a.timing ? `, ${a.timing}` : ''}, starting ${start}${a.until_on ? ` until ${a.until_on}` : ''}.`,
        payload: { name, dose },
      };
    },
    handler: (a) => {
      const row = store.addMedicine({
        name: String(a.name).trim(), dose: String(a.dose).trim(), timing: a.timing || null,
        prescriber: a.prescriber || null, startedOn: a.started_on || null, untilOn: a.until_on || null, notes: a.notes || null,
      });
      return { data: { medicine: row, note: 'On the list. Nothing was scheduled and no reminder was set.',
        undo: `Take it off the list with health medicines (op stop) and medicine_id ${row.id}. Nothing is deleted: the row keeps the medicine and the day it stopped, so the doses already logged still belong to something.` } };
    },
    summary: (a) => `${a.name} added`,
  },
  {
    name: 'stop_medicine',
    title: 'Stop a medicine on a day',
    description: 'Records that a medicine stops on a day, with the reason if one is given. The row stays: what was taken and when is still on file, and a stopped medicine stops appearing as running. It stops for one yes.',
    scope: 'A',
    status: 'ours',
    built: 'real',
    source: extra.SOURCE.medicines,
    input: {
      medicine: z.string().describe('The medicine, by name or id.'),
      on: z.string().optional().describe('YYYY-MM-DD it stops. Defaults to today.'),
      reason: z.string().optional().describe('Why it stopped, in one line.'),
    },
    approvalSpec: (a) => {
      const row = store.resolveMedicine(a.medicine);
      if (!row) throw new ToolError('NO_MEDICINE', `No medicine matching "${a.medicine}" on the list. Nothing was changed.`);
      if (a.on && !isRealDate(a.on)) throw new ToolError('BAD_DATE', 'A date has to be a real day as YYYY-MM-DD. Nothing was changed.');
      const day = a.on || ymd();
      if (row.until_on && String(row.until_on) <= String(day)) {
        throw new ToolError('ALREADY_STOPPED', `${row.name} already stops on ${row.until_on}. Nothing was changed.`);
      }
      return {
        action: 'stop_medicine', recipient: 'your medicines', channel: 'own-store',
        words: `Stop ${row.name} on ${day}${a.reason ? `: ${a.reason}` : ''}.`,
        payload: { medicine: row.id, on: day },
      };
    },
    handler: (a) => {
      const row = store.stopMedicine({ ref: a.medicine, on: a.on || null, reason: a.reason || null });
      return { data: { medicine: row, note: 'The record keeps the medicine and the day it stopped. Nothing was deleted.' } };
    },
    summary: (a) => `${a.medicine} stopped`,
  },
  {
    name: 'read_symptom_summary',
    title: 'Symptoms as counts over a window',
    description: 'How often each symptom was logged in the window, the average severity where one was recorded, and the last day it came back, worst first. Counts only: it reads what was logged and interprets nothing. Reads only.',
    scope: 'R',
    status: 'ours',
    built: 'real',
    source: extra.SOURCE.symptoms,
    input: {
      days: z.number().int().min(1).max(730).default(90),
      member: z.string().optional().describe('Only this family member.'),
    },
    handler: ({ days = 90, member }) => {
      const out = store.symptomSummary({ days, member: member || null });
      return {
        data: {
          ...out,
          nothing_yet: Number(out.count || 0) ? undefined : nothingYet('a logged symptom', 'health symptoms (op log)'),
          reading: 'A symptom nobody logged is absent, not zero. Severity is averaged only over the entries that recorded one.',
        },
      };
    },
    summary: (a, env) => `${env?.data?.count ?? 0} entr(y/ies) over ${a.days || 90} days`,
  },
];
