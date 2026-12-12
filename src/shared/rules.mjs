// The automation lane: 23 rules, exactly as the plan lists them.
//
// AUTO rules may run on a schedule or a trigger. ASK rules never run themselves:
// they exist to name the thing that always stops for a yes.
//
// Every run is written to rule_runs and to the audit log, and every rule can be
// switched off in one command (rule 05).

import { all, get, run } from './db.mjs';
import { resolveOld } from './merge.mjs';
import { VERTICALS_BY_ID } from './verticals.mjs';
import * as audit from './audit.mjs';
import { nowIso, ymd } from './time.mjs';

// Reads the times a medicine is written with. The words a person writes ("morning",
// "after dinner") are mapped to an hour and the mapping is named in the rule's own
// detail, so nothing is quietly invented. A time written as 09:00 or 21:30 is used
// as written. A weekly medicine gets no daily reminder, and the rule says why.
const TIME_WORDS = [
  [/before breakfast/i, '08:00'],
  [/after breakfast/i, '09:00'],
  [/before lunch/i, '12:30'],
  [/after lunch/i, '14:00'],
  [/before dinner/i, '19:30'],
  [/after dinner/i, '21:00'],
  [/morning/i, '09:00'],
  [/afternoon/i, '14:00'],
  [/evening/i, '19:00'],
  [/bedtime|at night/i, '21:00'],
];
const WEEKLY = /\b(sunday|monday|tuesday|wednesday|thursday|friday|saturday|weekly|once a week|every week)\b/i;

export function timesFor(medicine) {
  const timing = String(medicine.timing || '').trim();
  const written = timing.match(/\b(?:[01]?\d|2[0-3]):[0-5]\d\b/g);
  if (written) {
    const times = [...new Set(written.map((t) => (t.length === 4 ? `0${t}` : t)))].sort();
    return { times, how: `the times written on it` };
  }
  if (!timing) return { times: [], why: 'no time is written on it, so nothing was assumed' };
  if (WEEKLY.test(timing)) {
    return { times: [], why: `it is a weekly medicine ("${timing}") and this build sets daily reminders only` };
  }
  const found = [];
  for (const [re, at] of TIME_WORDS) if (re.test(timing)) found.push(at);
  const times = [...new Set(found)].sort();
  if (!times.length) return { times: [], why: `no time could be read from "${timing}", so nothing was assumed` };
  return { times, how: `"${timing}" read as ${times.join(', ')}` };
}

export const RULES = [
  // ---- business ----------------------------------------------------------
  {
    id: 'biz-dues-15d', vertical: 'business', kind: 'AUTO', title: 'Dues older than 15 days become one draft reminder per customer',
    schedule: '0 8 * * *', schedule_text: 'Daily 8am',
    tool: 'draft_followup_message', ask_note: 'Nothing sends without a tap.',
    run: async () => {
      const store = await import('../verticals/business/store.mjs');
      const { duesDigestBody } = await import('../verticals/business/messages.mjs');
      const { shop } = await import('../verticals/business/seed.mjs');
      const rows = store.unpaidInvoices({ minDaysOverdue: 15 });
      const byCustomer = new Map();
      for (const r of rows) {
        if (!byCustomer.has(r.customer_id)) byCustomer.set(r.customer_id, []);
        byCustomer.get(r.customer_id).push(r);
      }
      // One reminder per customer, however many mornings this rule runs. A reminder
      // already waiting is left alone when the words are the same; when the amounts
      // have moved, the old one is marked superseded so exactly one is waiting.
      const waiting = new Map(store.pendingDrafts(200).filter((d) => d.kind === 'dues_reminder').map((d) => [d.customer_id, d]));
      const queued = [];
      const already = [];
      const replaced = [];
      const reminded = [];
      for (const [customerId, invoices] of byCustomer) {
        const first = invoices[0];
        const total = invoices.reduce((s, i) => s + i.amount_due_paise, 0);
        const body = duesDigestBody({
          customerName: first.customer_name, shopName: shop().name,
          invoices, totalPaise: total, language: first.language,
        });
        const sent = get("SELECT * FROM biz_drafts WHERE kind = 'dues_reminder' AND status = 'sent' AND customer_id = ? AND created_at >= ? ORDER BY created_at DESC LIMIT 1",
          customerId, new Date(Date.now() - 3 * 86_400_000).toISOString());
        if (sent) { reminded.push(`${first.customer_name} on ${String(sent.created_at).slice(0, 10)}`); continue; }
        const earlier = waiting.get(customerId);
        if (earlier && earlier.body === body) { already.push(first.customer_name); continue; }
        if (earlier) {
          store.markDraftSent(earlier.id, 'superseded');
          replaced.push(first.customer_name);
        }
        const draft = store.saveDraft({
          kind: 'dues_reminder', customerId, channel: 'whatsapp', to: first.phone,
          language: first.language, body, createdBy: 'rule:biz-dues-15d',
        });
        queued.push({ draft_id: draft.id, to: draft.to_handle, to_name: first.customer_name, invoices: invoices.length, total_due_paise: total });
      }
      const detail = [
        `${queued.length} reminder draft(s) queued, 0 sent`,
        already.length ? `${already.length} already waiting for a yes (${already.join(', ')})` : '',
        replaced.length ? `replaced the earlier reminder for ${replaced.join(', ')}: the amounts had moved` : '',
        reminded.length ? `already reminded in the last 3 days, so nothing new: ${reminded.join(', ')}` : '',
      ].filter(Boolean).join('; ');
      return {
        outcome: queued.length ? 'drafted' : 'nothing_to_do',
        detail,
        data: { queued, already_waiting: already, replaced, recently_reminded: reminded },
      };
    },
  },
  {
    id: 'biz-new-enquiry', vertical: 'business', kind: 'AUTO', title: 'A new enquiry is logged, a reply drafted, the owner told',
    schedule: null, schedule_text: 'On a new enquiry', firesOn: { vertical: 'business', tool: 'log_new_enquiry' },
    tool: 'log_new_enquiry', ask_note: 'Logging the enquiry is an act, so it stops for one yes.',
    run: async ({ data = {} } = {}) => {
      const enquiryId = data.enquiry_id;
      if (!enquiryId) return { outcome: 'needs_input', detail: 'This rule runs on a logged enquiry, and no enquiry id came with the event. Nothing was drafted.' };
      const store = await import('../verticals/business/store.mjs');
      const row = get('SELECT * FROM biz_enquiries WHERE id = ?', enquiryId);
      if (!row) return { outcome: 'nothing_to_do', detail: `No enquiry ${enquiryId} in the book.` };
      const already = get("SELECT id FROM biz_drafts WHERE kind = 'enquiry_reply' AND payload_json LIKE ?", `%${enquiryId}%`);
      if (already) return { outcome: 'nothing_to_do', detail: `Enquiry ${enquiryId} already has reply draft ${already.id}.` };
      const draft = store.saveDraft({
        kind: 'enquiry_reply', customerId: row.customer_id, channel: 'whatsapp', to: null,
        language: 'hi', body: row.reply_draft, createdBy: 'rule', payload: { enquiry_id: row.id },
      });
      return {
        outcome: 'drafted',
        detail: `enquiry ${row.id} from ${row.customer_name}: reply draft ${draft.id} is in the messages page, waiting for the owner's yes before anything is sent`,
        data: { enquiry_id: row.id, draft_id: draft.id },
      };
    },
  },
  {
    id: 'biz-stock-reorder', vertical: 'business', kind: 'AUTO', title: 'Stock below the reorder point becomes a drafted purchase order',
    schedule: '0 9 * * 1', schedule_text: 'Monday 9am',
    tool: 'draft_purchase_order', ask_note: 'A draft only. Nothing is sent to a supplier.',
    run: async () => {
      const store = await import('../verticals/business/store.mjs');
      const { purchaseOrderBody } = await import('../verticals/business/messages.mjs');
      const { shop } = await import('../verticals/business/seed.mjs');
      const rows = store.stockRows({ belowReorderOnly: true });
      if (!rows.length) return { outcome: 'nothing_to_do', detail: 'No line below its reorder point.' };
      const bySupplier = new Map();
      for (const r of rows) {
        const key = r.supplier || 'unassigned';
        if (!bySupplier.has(key)) bySupplier.set(key, []);
        bySupplier.get(key).push({ ...r, qty: Math.max(1, Math.ceil((r.reorder_point - r.qty_on_hand) + r.reorder_point * 0.5)) });
      }
      const orders = [...bySupplier.entries()].map(([supplier, lines], i) => {
        const poNumber = `PO-${nowIso().slice(0, 10).replace(/-/g, '')}-${i + 1}`;
        return { supplier, po_number: poNumber, body: purchaseOrderBody({ shopName: shop().name, supplierName: supplier, lines, poNumber }) };
      });
      const body = orders.map((o) => o.body).join('\n\n---\n\n');
      const sameWaiting = store.pendingDrafts(200).find((d) => d.kind === 'purchase_order' && d.body === body);
      if (sameWaiting) {
        return { outcome: 'nothing_to_do', detail: `The same purchase order draft is already waiting for a yes (${sameWaiting.id}), so no second copy was written.`, data: { draft_id: sameWaiting.id } };
      }
      const draft = store.saveDraft({ kind: 'purchase_order', channel: 'supplier', body, createdBy: 'rule:biz-stock-reorder' });
      return { outcome: 'drafted', detail: `${orders.length} purchase order draft(s) for ${rows.length} short line(s)`, data: { draft_id: draft.id, orders: orders.map((o) => ({ supplier: o.supplier, po_number: o.po_number })) } };
    },
  },
  {
    id: 'biz-broadcast', vertical: 'business', kind: 'ASK', title: 'Any broadcast waits for the owner to read the list and the words',
    schedule: null, schedule_text: 'Before any broadcast',
    tool: 'draft_broadcast', ask_note: 'The owner reads the list and the words before a single message goes out.',
  },

  // ---- finance -----------------------------------------------------------
  {
    id: 'fin-statement', vertical: 'finance', kind: 'AUTO',
    title: 'What the statements say: spending by category, subscriptions, price rises',
    schedule: '0 9 1 * *', schedule_text: 'Monthly', tool: 'track_expenses_and_subscriptions',
    run: async () => {
      const store = await import('../verticals/finance/store.mjs');
      const subs = store.subscriptions();
      const rises = subs.filter((x) => x.price_rise);
      const cats = store.spendByCategory({ months: 1 });
      const top = cats.slice(0, 3).map((c) => `${c.category} ${(c.total_paise / 100).toFixed(0)}`);
      if (!cats.length && !subs.length) return { outcome: 'nothing_to_do', detail: 'No statement has been imported yet, so there is nothing to summarise.' };
      return {
        outcome: 'summarised',
        detail: `${subs.length} subscription(s), ${rises.length} price rise(s); top this month: ${top.join(', ') || 'nothing yet'}`,
        data: { subscriptions: subs.length, price_rises: rises.map((r) => ({ counterparty: r.counterparty, rise_paise: r.price_rise_paise })), top_categories: top },
      };
    },
  },
  {
    id: 'fin-bill-due-3d', vertical: 'finance', kind: 'AUTO',
    title: 'A bill due within 3 days, with the amount and the day',
    schedule: '0 9 * * *', schedule_text: 'Daily 9am', tool: 'manage_bills_and_payments',
    run: async () => {
      const store = await import('../verticals/finance/store.mjs');
      const soon = store.bills({ status: 'due' }).filter((b) => b.days_to_due <= 3);
      if (!soon.length) return { outcome: 'nothing_to_do', detail: 'No bill is due in the next 3 days.' };
      const line = (b) => (b.days_to_due < 0
        ? `${b.vendor} ${(b.amount_paise / 100).toFixed(0)} was due ${b.due_on} (${Math.abs(b.days_to_due)} day(s) late)`
        : `${b.vendor} ${(b.amount_paise / 100).toFixed(0)} due ${b.due_on} (${b.days_to_due} day(s))`);
      return {
        outcome: 'noticed',
        detail: soon.map(line).join('; '),
        data: { bills: soon.map((b) => ({ id: b.id, vendor: b.vendor, amount_paise: b.amount_paise, due_on: b.due_on, days_to_due: b.days_to_due })) },
      };
    },
  },
  {
    id: 'fin-renewal-7d', vertical: 'finance', kind: 'AUTO',
    title: 'A subscription that renews within 7 days: keep or cancel',
    schedule: '0 9 * * *', schedule_text: 'Daily 9am', tool: 'manage_bills_and_payments',
    run: async () => {
      const store = await import('../verticals/finance/store.mjs');
      const soon = [];
      for (const s of store.subscriptions()) {
        const last = Date.parse(s.last_paid_on);
        if (!Number.isFinite(last)) continue;
        const next = new Date(last);
        next.setMonth(next.getMonth() + 1);
        const days = Math.round((next.getTime() - Date.now()) / 86_400_000);
        if (days >= 0 && days <= 7) soon.push({ counterparty: s.counterparty, next_on: ymd(next), days, amount_paise: s.amount_paise });
      }
      if (!soon.length) return { outcome: 'nothing_to_do', detail: 'No subscription renews in the next 7 days.' };
      return {
        outcome: 'noticed',
        detail: soon.map((s) => `${s.counterparty} renews ${s.next_on} (${s.days} day(s)) at ${(s.amount_paise / 100).toFixed(0)}`).join('; '),
        data: { renewals: soon },
      };
    },
  },
  { id: 'fin-payments', vertical: 'finance', kind: 'ASK', title: 'Payments are never automatic', schedule: null, schedule_text: 'Payments', tool: 'manage_bills_and_payments', ask_note: 'The tool produces a link. A person pays.' },

  // ---- time --------------------------------------------------------------
  {
    id: 'time-7am-brief', vertical: 'time', kind: 'AUTO',
    title: "Today's calendar, what is late and what is due, in one short brief",
    schedule: '0 7 * * *', schedule_text: 'Daily 7am', tool: 'build_daily_brief',
    run: async () => {
      const { dailyBrief } = await import('../verticals/time/tools.mjs');
      const page = await dailyBrief({});
      const late = page.tasks_overdue.length;
      const events = page.calendar.length;
      const due = page.tasks_due_today.length;
      if (!events && !late && !due && !page.money_due.invoices && !page.money_due.bills) {
        return { outcome: 'nothing_to_do', detail: 'Nothing on the calendar today, no task due, no money due.' };
      }
      return {
        outcome: 'summarised',
        detail: `${events} event(s) today; ${due} task(s) due; ${late} late${late ? ` (${page.tasks_overdue.map((t) => t.title).slice(0, 3).join(', ')})` : ''}; ${page.money_due.invoices} invoice(s) unpaid, ${page.money_due.bills} bill(s) due; ${page.waiting_on_a_reply.length} reply owed`,
        data: page,
      };
    },
  },
  {
    id: 'time-leave-by', vertical: 'time', kind: 'AUTO',
    title: 'Leave-by time for a meeting that names a place',
    schedule: '* * * * *', schedule_text: 'Every 15 minutes', minGapMinutes: 15, tool: 'read_calendar',
    run: async ({ now: at = null } = {}) => {
      const store = await import('../verticals/time/store.mjs');
      // The buffer is a stated assumption, not a measured travel time: nothing in
      // this build knows the roads. The rule says so in its own detail.
      const bufferMinutes = 30;
      // Two hours ahead can cross midnight, so the rows are read from the clock
      // rather than from "today": a 00:10 meeting seen at 23:40 is still a
      // meeting to leave for, and reading only today's rows lost it.
      const now = at ? Date.parse(at) : Date.now();
      const fromDay = ymd(new Date(now));
      const toDay = ymd(new Date(now + 120 * 60_000));
      const spanDays = Math.round((Date.parse(`${toDay}T00:00:00Z`) - Date.parse(`${fromDay}T00:00:00Z`)) / 86_400_000) + 1;
      const window = store.events({ from: fromDay, days: spanDays }).filter((e) => e.location);
      const soon = window
        .map((e) => ({ ...e, minutes_away: Math.round((Date.parse(e.start_at) - now) / 60_000) }))
        .filter((e) => e.minutes_away > 0 && e.minutes_away <= 120);
      if (!soon.length) return { outcome: 'nothing_to_do', detail: 'No meeting with a place on it in the next two hours.' };
      return {
        outcome: 'noticed',
        detail: soon.map((e) => `${e.summary} at ${e.location}: leave in ${Math.max(0, e.minutes_away - bufferMinutes)} min (${bufferMinutes} min of travel assumed, not measured)`).join('; '),
        data: { events: soon.map((e) => ({ id: e.id, summary: e.summary, location: e.location, start: e.start_at, leave_in_minutes: Math.max(0, e.minutes_away - bufferMinutes) })) },
        caveat: 'Travel time is a fixed assumption, not a measured route. This build has no maps source.',
      };
    },
  },
  {
    id: 'time-task-no-block', vertical: 'time', kind: 'AUTO',
    title: 'A task due today with no block gets a proposed slot',
    schedule: '0 8 * * *', schedule_text: 'Daily 8am', tool: 'find_free_slots',
    run: async () => {
      const store = await import('../verticals/time/store.mjs');
      const today = ymd();
      const due = store.tasks().filter((t) => t.due_on && t.due_on <= today);
      if (!due.length) return { outcome: 'nothing_to_do', detail: 'No task is due today.' };
      const slots = store.freeSlots({ durationMinutes: 45 });
      if (!slots.free_slots.length) return { outcome: 'nothing_to_do', detail: `${due.length} task(s) due today, but no 45 minute slot is free in the working day.` };
      return {
        outcome: 'noticed',
        detail: due.map((t) => `${t.title} (due ${t.due_on}) has no block; first free slot ${slots.free_slots[0].from}-${slots.free_slots[0].to}`).join('; '),
        data: { tasks: due.map((t) => ({ id: t.id, title: t.title, due_on: t.due_on })), proposed_slot: slots.free_slots[0] },
        next: 'Nothing was booked. plan_focus_block writes the block, and it stops for one yes.',
      };
    },
  },
  { id: 'time-move-someone-else', vertical: 'time', kind: 'ASK', title: 'Moving someone else\'s meeting needs a yes, every time', schedule: null, schedule_text: 'Moving a meeting', tool: 'create_or_move_event', ask_note: 'Needs a yes every time, no standing rule allowed.' },

  // ---- health ------------------------------------------------------------
  {
    id: 'health-medicine-times', vertical: 'health', kind: 'AUTO',
    title: 'A reminder at each medicine time, and nothing else',
    schedule: '0 8 * * *', schedule_text: 'Daily 8am', tool: 'set_medicine_reminders',
    run: async () => {
      const store = await import('../verticals/health/store.mjs');
      const meds = store.medicines({ activeOnly: true });
      if (!meds.length) return { outcome: 'nothing_to_do', detail: 'No medicine is active, so there is no reminder to set.' };
      const made = [];
      const skipped = [];
      for (const m of meds) {
        const existing = store.schedules().find((s) => s.medicine_id === m.id && s.status !== 'done');
        if (existing) { made.push(`${m.name}: reminders already set for ${existing.times_csv}`); continue; }
        const read = timesFor(m);
        if (!read.times.length) { skipped.push(`${m.name}: ${read.why}`); continue; }
        const [schedule] = store.buildSchedule({ medicineId: m.id, times: read.times, days: 30 });
        store.setReminders({ scheduleId: schedule.id });
        made.push(`${m.name} ${m.dose || ''}: ${read.times.join(', ')} (${read.how}) for ${schedule.days} day(s)`);
      }
      const detail = [made.join('; '), skipped.length ? `no reminder set for ${skipped.join('; ')}` : ''].filter(Boolean).join('. ');
      return {
        outcome: made.length ? 'reminded' : 'nothing_to_do',
        detail: detail || 'Nothing needed a reminder.',
        data: {
          medicines: meds.map((m) => ({ id: m.id, name: m.name, dose: m.dose, timing: m.timing })),
          skipped,
        },
        next: 'Reminders are the only thing here that runs by itself. Booking, sharing a record or sending anything still waits for a yes.',
      };
    },
  },
  {
    id: 'health-lab-report', vertical: 'health', kind: 'AUTO', title: 'A lab report lands: the numbers read, anything out of range flagged',
    schedule: null, schedule_text: 'When a report is filed', firesOn: { vertical: 'health', tool: 'file_new_report' },
    tool: 'file_new_report',
    run: async ({ data = {} } = {}) => {
      const store = await import('../verticals/health/store.mjs');
      const reports = store.reportsNewestFirst({ limit: 5 });
      const newest = data.record_id ? reports.find((r) => r.id === data.record_id) || store.recordById(data.record_id) : reports[0];
      if (!newest) return { outcome: 'nothing_to_do', detail: 'No lab report is on file, so there is nothing to read.' };
      const read = store.labValues({ recordId: newest.id });
      const flagged = read.values.filter((v) => v.out_of_range);
      if (!read.values.length) {
        return {
          outcome: 'nothing_to_do',
          detail: `The newest report "${newest.title}" has no values this can read, so nothing was flagged. ${read.unread.length} line(s) could not be read and are listed in the tool's result.`,
          data: { record_id: newest.id, unread: read.unread },
        };
      }
      const compared = reports.length > 1 ? store.compareLabValues({ olderId: reports[1].id, newerId: newest.id }) : null;
      return {
        outcome: flagged.length ? 'flagged' : 'read',
        detail: flagged.length
          ? `${newest.title}: ${flagged.map((v) => `${v.name} ${v.value}${v.unit ? ` ${v.unit}` : ''} (range ${v.low}-${v.high})`).join('; ')}`
          : `${newest.title}: ${read.values.length} value(s), all inside the ranges written on the report.`,
        data: {
          record_id: newest.id, title: newest.title, taken_on: newest.taken_on,
          values: read.values, flagged: flagged.map((v) => v.name),
          changes: compared ? compared.changes : null,
        },
        caveat: 'Read from what is stored on the report, and not medical advice. The doctor sees the whole picture.',
      };
    },
  },
  {
    id: 'health-followup-7d', vertical: 'health', kind: 'AUTO',
    title: 'Follow-up due in 7 days: ask whether to book it',
    schedule: '0 9 * * *', schedule_text: 'Daily 9am', tool: 'read_next_followup',
    run: async () => {
      const store = await import('../verticals/health/store.mjs');
      const next = store.nextFollowup();
      if (!next) return { outcome: 'nothing_to_do', detail: 'No follow-up is open.' };
      const days = store.followupDaysAway(next);
      if (days > 7) return { outcome: 'nothing_to_do', detail: `The next follow-up is ${days} day(s) away, further than a week.` };
      return {
        outcome: 'noticed',
        detail: `Follow-up with ${next.doctor || 'the doctor'} on ${next.due_on} (${days} day(s)${days < 0 ? ', already past' : ''}): ${next.reason || 'no reason recorded'}`,
        data: { followup: next, days_away: days },
        next: 'Nothing was booked. Booking an appointment stops for one yes.',
      };
    },
  },
  { id: 'health-records', vertical: 'health', kind: 'ASK', title: 'No record shared and no appointment booked without a yes', schedule: null, schedule_text: 'Records and bookings', tool: 'book_appointment', ask_note: 'No record shared, no appointment booked, without a yes.' },

  // ---- people ------------------------------------------------------------
  {
    id: 'people-replies-3d', vertical: 'people', kind: 'AUTO',
    title: 'Replies owed more than 3 days, one line each',
    schedule: '0 8 * * *', schedule_text: 'Daily 8am', tool: 'read_who_you_owe_a_reply',
    run: async () => {
      const store = await import('../verticals/people/store.mjs');
      const owed = store.threadsAwaitingReply({ olderThanDays: 3 });
      if (!owed.length) return { outcome: 'nothing_to_do', detail: 'Nobody has been waiting more than three days for a reply on a thread on file.' };
      return {
        outcome: 'noticed',
        detail: owed.map((t) => `${t.person} on ${t.channel}: ${t.waiting_days} day(s), last "${String(t.last_text || '').slice(0, 50)}"`).join('; '),
        data: { threads: owed.map((t) => ({ thread_id: t.thread_id, person: t.person, channel: t.channel, waiting_days: t.waiting_days })) },
      };
    },
  },
  {
    id: 'people-birthday-3d', vertical: 'people', kind: 'AUTO',
    title: 'A birthday in 3 days gets a drafted message, never a sent one',
    schedule: '0 8 * * *', schedule_text: 'Daily 8am', tool: 'draft_birthday_message',
    run: async () => {
      const store = await import('../verticals/people/store.mjs');
      const { birthdayMessage } = await import('../verticals/people/messages.mjs');
      const soon = store.datesAhead({ days: 3 }).filter((d) => d.kind === 'birthday');
      if (!soon.length) return { outcome: 'nothing_to_do', detail: 'No birthday in the next three days.' };
      const drafted = [];
      for (const d of soon) {
        const person = store.personById(d.person_id);
        if (!person || !person.phone) { drafted.push(`${d.person || 'someone'}: no phone on file, so nothing was drafted`); continue; }
        const existing = store.drafts({ limit: 50 }).find((x) => x.person_id === person.id && x.kind === 'birthday' && ymd(new Date(x.created_at)) === ymd());
        if (existing) { drafted.push(`${person.name}: already drafted today`); continue; }
        const body = birthdayMessage({ name: person.name.split(' ')[0], language: person.language || 'en', relation: person.relation, shopName: 'the shop' });
        store.saveDraft({ personId: person.id, personName: person.name, kind: 'birthday', channel: 'whatsapp', to: person.phone, language: person.language || 'en', body, createdBy: 'rule' });
        drafted.push(`${person.name} (${d.in_days} day(s)): draft ready`);
      }
      return {
        outcome: 'drafted',
        detail: drafted.join('; '),
        data: { birthdays: soon.map((d) => ({ person: d.person, in_days: d.in_days, on: d.on })) },
        next: 'Nothing was sent. send_message sends one draft and stops for one yes.',
      };
    },
  },
  {
    id: 'people-60d-silence', vertical: 'people', kind: 'AUTO',
    title: '60 days of silence for someone who matters: one nudge, then it stops',
    schedule: '0 9 * * 1', schedule_text: 'Mondays 9am', tool: 'read_relationship_drift',
    run: async () => {
      const store = await import('../verticals/people/store.mjs');
      const all = store.drift({ days: 60 });
      const drifted = all.filter((p) => p.drifted && p.days_since !== null);
      const unmeasured = all.filter((p) => p.days_since === null);
      if (!drifted.length) {
        return {
          outcome: 'nothing_to_do',
          detail: unmeasured.length
            ? `Nobody who matters has been silent for 60 days on a thread on file. ${unmeasured.length} have no thread at all, so their silence is unmeasured, not long.`
            : 'Everyone who matters has been in touch in the last 60 days.',
        };
      }
      return {
        outcome: 'noticed',
        detail: drifted.map((p) => `${p.person} (${p.relation || 'contact'}): ${p.days_since} day(s) since ${p.last_contact}`).join('; '),
        data: { people: drifted.map((p) => ({ person: p.person, days_since: p.days_since, last_contact: p.last_contact })) },
        next: 'One nudge, and nothing is sent: a message to someone is always a person\'s yes.',
      };
    },
  },
  { id: 'people-sending', vertical: 'people', kind: 'ASK', title: 'Sending is always a yes unless a standing rule names that person and that occasion', schedule: null, schedule_text: 'Sending', tool: 'send_message', ask_note: 'Always a yes, unless a standing rule names that person and that occasion.' },

  // ---- everyday ----------------------------------------------------------
  {
    id: 'everyday-expiry-30d', vertical: 'everyday', kind: 'AUTO',
    title: 'Expiry in 30 days: a heads-up naming the document and the day',
    schedule: '0 9 * * *', schedule_text: 'Daily 9am', tool: 'read_what_expires_next',
    run: async () => {
      const store = await import('../verticals/everyday/store.mjs');
      const soon = store.expiringSoon({ days: 30 });
      if (!soon.length) return { outcome: 'nothing_to_do', detail: 'Nothing on file expires in the next 30 days.' };
      return {
        outcome: 'noticed',
        detail: soon.map((d) => `${d.title} expires ${d.expires_on} (${d.days_away} day(s))`).join('; '),
        data: { documents: soon.map((d) => ({ id: d.id, title: d.title, kind: d.kind, expires_on: d.expires_on, days_away: d.days_away })) },
      };
    },
  },
  {
    id: 'everyday-missing-bills', vertical: 'everyday', kind: 'AUTO',
    title: 'Bills expected but never received',
    schedule: '0 9 1 * *', schedule_text: 'Monthly, on the 1st', tool: 'read_bill',
    run: async () => {
      const { all } = await import('../shared/db.mjs');
      // A vendor that billed in each of the last two months and has no bill this
      // month is the "expected but never arrived" case. Nothing is predicted from
      // a single past bill.
      const rows = all('SELECT vendor, substr(due_on,1,7) AS month, count(*) AS n FROM fin_bills GROUP BY vendor, month');
      const now = new Date();
      const month = (back) => {
        const d = new Date(now.getFullYear(), now.getMonth() - back, 1);
        return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
      };
      const [thisMonth, last, before] = [month(0), month(1), month(2)];
      const billed = (vendor, m) => rows.some((r) => r.vendor === vendor && r.month === m);
      const vendors = [...new Set(rows.map((r) => r.vendor))];
      const missing = vendors.filter((v) => billed(v, last) && billed(v, before) && !billed(v, thisMonth));
      if (!vendors.length) return { outcome: 'nothing_to_do', detail: 'No bill has ever been recorded, so there is no pattern to miss one from.' };
      if (!missing.length) return { outcome: 'nothing_to_do', detail: `Every vendor that bills monthly has a bill for ${thisMonth}.` };
      return {
        outcome: 'noticed',
        detail: missing.map((v) => `${v} billed in ${before} and ${last} but nothing for ${thisMonth}`).join('; '),
        data: { month: thisMonth, missing },
      };
    },
  },
  {
    id: 'everyday-vendor-silent', vertical: 'everyday', kind: 'AUTO',
    title: 'Vendor silent for 2 days after a request: it is worth a follow-up',
    schedule: '0 9 * * *', schedule_text: 'Daily 9am', tool: 'draft_request_with_photos',
    run: async () => {
      const store = await import('../verticals/everyday/store.mjs');
      const silent = store.silentRequests({ days: 2 });
      if (!silent.length) return { outcome: 'nothing_to_do', detail: 'Every request that went out has an answer or is younger than two days.' };
      return {
        outcome: 'noticed',
        detail: silent.map((r) => `${r.vendor_name}: "${String(r.problem).slice(0, 60)}" sent ${String(r.created_at).slice(0, 10)}, ${r.days_waiting} day(s) with no visit booked`).join('; '),
        data: { requests: silent.map((r) => ({ id: r.id, vendor_name: r.vendor_name, problem: r.problem, sent_on: String(r.created_at).slice(0, 10), days_waiting: r.days_waiting })) },
        next: 'Drafting the follow-up is a person\'s call; nothing was sent.',
      };
    },
  },
];

// A rule with firesOn runs when that tool finishes, not on the clock. The tool is
// the event: filing a report, logging an enquiry. The registry fires these after a
// successful call, so a rule can never run on a call that failed or was refused.
export function triggeredRules(vertical, tool, action = null) {
  return RULES.filter((r) => {
    if (r.kind !== 'AUTO' || !r.firesOn || r.firesOn.vertical !== vertical) return false;
    if (r.firesOn.tool === tool) return true;
    // A rule names the action it fires on, and one tool now carries several
    // actions, so the name a rule was written with is matched through the merge
    // index: "when a report is filed" still fires on records + op file.
    if (!action) return false;
    const hit = resolveOld({ id: vertical, tools: VERTICALS_BY_ID[vertical] ? VERTICALS_BY_ID[vertical].tools : [] }, r.firesOn.tool);
    return Boolean(hit && hit.tool.name === tool && hit.op === action);
  });
}

let firingDepth = 0;

export async function fireTriggered({ vertical, tool, action = null, data = {}, caller = 'tool-event' }) {
  const rules = triggeredRules(vertical, tool, action);
  if (!rules.length) return [];
  // A rule that calls a tool must not start another rule from inside itself.
  if (firingDepth > 0) return [];
  firingDepth += 1;
  const out = [];
  try {
    for (const rule of rules) {
      if (!isRuleEnabled(rule.id)) { out.push({ rule_id: rule.id, outcome: 'switched_off', detail: 'The owner switched this rule off.' }); continue; }
      const res = await runRule(rule.id, { args: { data, caller } });
      out.push({ rule_id: rule.id, outcome: res.outcome, detail: res.detail || null });
    }
  } finally {
    firingDepth -= 1;
  }
  return out;
}

// How often a rule may fire at most. A 15-minute rule says 15; everything else
// takes the runner's default window.
export function minGapMs(rule) {
  return (rule && rule.minGapMinutes ? rule.minGapMinutes : 45) * 60_000;
}

export function listRules(vertical = null) {
  return vertical ? RULES.filter((r) => r.vertical === vertical) : RULES;
}

export function ruleKey(id) { return `rule/${id}`; }

export function isRuleEnabled(id) {
  const row = get('SELECT enabled FROM tool_switches WHERE tool_key = ?', ruleKey(id));
  return row ? Boolean(row.enabled) : true;
}

export function setRuleEnabled(id, enabled, note = null) {
  audit.setSwitch('rule', id, enabled, note);
  return { rule_id: id, enabled };
}

export async function runRule(id, { args = {}, dryRun = false } = {}) {
  const rule = RULES.find((r) => r.id === id);
  if (!rule) throw new Error(`No rule ${id}.`);
  if (!isRuleEnabled(id)) return { rule_id: id, outcome: 'switched_off', detail: 'The owner switched this rule off.' };
  if (rule.kind === 'ASK') {
    const out = { rule_id: id, outcome: 'ask_only', detail: rule.ask_note || 'This rule never runs itself.' };
    recordRun(out, dryRun);
    return out;
  }
  if (!rule.run) {
    const out = { rule_id: id, outcome: 'not_built', detail: rule.notBuilt || 'Not built.' };
    recordRun(out, dryRun);
    return out;
  }
  if (dryRun) return { rule_id: id, outcome: 'dry_run', detail: 'Would run; nothing was written.' };
  try {
    const res = await rule.run(args);
    recordRun({ rule_id: id, ...res }, false);
    return { rule_id: id, ...res };
  } catch (err) {
    const out = { rule_id: id, outcome: 'error', detail: err.message };
    recordRun(out, false);
    return out;
  }
}

function recordRun(out, dryRun) {
  if (dryRun) return;
  const stamp = nowIso();
  const res = run('INSERT INTO rule_runs (rule_id, ran_at, outcome, detail) VALUES (?,?,?,?)', out.rule_id, stamp, out.outcome, out.detail || null);
  audit.record({
    vertical: RULES.find((r) => r.id === out.rule_id)?.vertical, tool: out.rule_id, scope: 'AUTO',
    caller: 'scheduler', decision: audit.DECISION.RULE_RUN, rule_id: out.rule_id,
    code: out.outcome === 'error' ? 'RULE_ERROR' : null,
    summary: out.detail, source: 'sangati.rules: rule_runs (SQLite)',
  });
  return Number(res.lastInsertRowid);
}

// Minimal cron matcher: five fields, "*" or a single number each.
export function matchesCron(expr, d = new Date()) {
  if (!expr) return false;
  const [mi, ho, dom, mon, dow] = expr.split(/\s+/);
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-US', {
    timeZone: process.env.SANGATI_TZ || 'Asia/Kolkata',
    minute: '2-digit', hour: '2-digit', day: '2-digit', month: '2-digit', weekday: 'short', hour12: false,
  }).formatToParts(d).map((x) => [x.type, x.value]));
  const weekdays = { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 };
  const test = (field, value) => field === '*' || Number(field) === Number(value);
  return test(mi, p.minute) && test(ho, p.hour) && test(dom, p.day) && test(mon, p.month) && test(dow, weekdays[p.weekday]);
}

export async function runDue({ now = new Date(), force = false } = {}) {
  const due = RULES.filter((r) => r.kind === 'AUTO' && r.schedule && (force || matchesCron(r.schedule, now)));
  const results = [];
  for (const rule of due) {
    const last = get("SELECT ran_at FROM rule_runs WHERE rule_id = ? AND outcome != 'dry_run' ORDER BY id DESC LIMIT 1", rule.id);
    if (last && !force && Date.now() - Date.parse(last.ran_at) < minGapMs(rule)) {
      results.push({ rule_id: rule.id, outcome: 'skipped', detail: 'already ran within the hour' });
      continue;
    }
    results.push(await runRule(rule.id));
  }
  return results;
}

// A dry run is a real event worth recording: it proves the rule was due and the
// runner saw it, and it writes nothing else. Kept apart from a real run so the
// "already ran this hour" check does not treat it as having run.
export function recordDryRun(id, detail) {
  const rule = RULES.find((r) => r.id === id);
  run('INSERT INTO rule_runs (rule_id, ran_at, outcome, detail) VALUES (?,?,?,?)',
    id, nowIso(), 'dry_run', detail || 'Would run; dry-run is on, so nothing was written.');
  audit.record({
    vertical: rule?.vertical, tool: id, scope: 'AUTO', caller: 'scheduler',
    decision: audit.DECISION.RULE_RUN, rule_id: id, code: 'DRY_RUN',
    summary: detail || 'dry run', source: 'sangati.rules: rule_runs (SQLite)',
  });
}

export function recentRuns(limit = 20) {
  return all('SELECT * FROM rule_runs ORDER BY id DESC LIMIT ?', limit);
}
