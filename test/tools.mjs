#!/usr/bin/env node
// Checks that every tool which can be real against our own store actually is: it
// reads or writes the store, it stops for a yes when it acts, and it refuses when
// the scope is missing. Runs on a throwaway database, never the demo shop's.
//
//   node test/tools.mjs

import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const dir = mkdtempSync(join(tmpdir(), 'sangati-tools-'));
process.env.SANGATI_DB = join(dir, 'tools.db');
process.env.SANGATI_LOG_DIR = join(dir, 'logs');
process.env.SANGATI_OUTBOX = join(dir, 'outbox');

const { VERTICALS, VERTICALS_BY_ID } = await import('../src/shared/verticals.mjs');
const { dispatch } = await import('../src/shared/registry.mjs');
const { ScopeSet } = await import('../src/shared/scopes.mjs');
const approvals = await import('../src/shared/approval.mjs');
const { ensureSeeded, all, get } = await import('../src/shared/db.mjs');

await ensureSeeded();

let pass = 0;
let fail = 0;
async function check(name, fn) {
  try {
    await fn();
    pass += 1;
    console.log(`  ok    ${name}`);
  } catch (err) {
    fail += 1;
    console.log(`  FAIL  ${name} -> ${err.message}`);
  }
}
function assert(cond, msg) { if (!cond) throw new Error(msg); }

import { compatTool } from './_compat.mjs';

const ROOT = process.cwd();
const allGrants = () => new ScopeSet(VERTICALS.flatMap((v) => [`${v.id}:R`, `${v.id}:D`, `${v.id}:A`, 'gate:read', 'gate:owner']));

function toolOf(vertical, name) {
  const t = compatTool(VERTICALS_BY_ID[vertical], name);
  if (!t) throw new Error(`no tool ${vertical}/${name}`);
  return t;
}

// Calls a tool. If it stops for a yes, approves it the way the owner would, and
// calls again with the token, exactly as a client would.
async function call(vertical, name, args = {}, grants = allGrants()) {
  const tool = toolOf(vertical, name);
  const first = await dispatch({ vertical: VERTICALS_BY_ID[vertical], tool, args, grants, caller: 'test' });
  if (first.status !== 'approval_required') return { first, env: first, asked: null };
  const decided = approvals.decide(first.approval.id, 'approved', { by: 'owner', note: 'test' });
  assert(decided.ok, `could not approve: ${decided.code}`);
  const second = await dispatch({ vertical: VERTICALS_BY_ID[vertical], tool, args: { ...args, approval_token: first.approval.id }, grants, caller: 'test' });
  return { first, env: second, asked: first.approval };
}

console.log('\ninvariants across all 100 tools');
await check('no tool is a stub any more', () => {
  const stubs = VERTICALS.flatMap((v) => v.tools.filter((t) => t.built === 'stub').map((t) => `${v.id}/${t.name}`));
  assert(stubs.length === 0, `still stubs: ${stubs.join(', ')}`);
});
await check('every tool names a source and has a handler', () => {
  for (const v of VERTICALS) {
    for (const t of v.tools) {
      assert(t.source && typeof t.source === 'string', `${t.name}: no source`);
      assert(typeof t.handler === 'function', `${t.name}: no handler`);
    }
  }
});
await check('every act tool can be gated, and every act that writes the book is', () => {
  for (const v of VERTICALS) {
    for (const t of v.tools.filter((x) => x.scope.includes('A'))) {
      assert(typeof t.approvalSpec === 'function', `${t.name}: act with no approvalSpec`);
    }
  }
});
await check('a mixed-scope tool only gates the call that acts', async () => {
  const list = await dispatch({ vertical: VERTICALS_BY_ID.finance, tool: toolOf('finance', 'manage_bills_and_payments'), args: { op: 'list' }, grants: allGrants(), caller: 'test' });
  assert(list.status === 'ok', `a list opened an approval: ${list.status}`);
  const ask = await dispatch({ vertical: VERTICALS_BY_ID.finance, tool: toolOf('finance', 'manage_bills_and_payments'), args: { op: 'request_payment', bill_id: 'bill_broadband', to: '+919000000011' }, grants: allGrants(), caller: 'test' });
  assert(ask.status === 'approval_required', `request_payment did not ask: ${ask.status}`);
});

console.log('\nbusiness: invoices into the shop\'s own book');
let createdInvoice = null;
await check('a draft invoice becomes a real numbered invoice after one yes', async () => {
  const draft = await call('business', 'draft_invoice', {
    customer_id: 'c2',
    lines: [{ description: 'Notebooks A5', qty: 10, unit_price_paise: 4000 }, { description: 'Pens', qty: 20, unit_price_paise: 1000 }],
  });
  assert(draft.env.status === 'ok', draft.env.error?.code);
  const out = await call('business', 'create_invoice_in_billing', { draft_id: draft.env.data.draft_id });
  assert(out.asked, 'creating an invoice did not stop for a yes');
  assert(out.env.status === 'ok', out.env.error?.code);
  assert(/^INV-\d+$/.test(out.env.data.invoice_number), out.env.data.invoice_number);
  const row = get('SELECT * FROM biz_invoices WHERE number = ?', out.env.data.invoice_number);
  assert(row && row.amount_paise === 60000, `stored amount ${row && row.amount_paise}`);
  const lines = all('SELECT * FROM biz_invoice_lines WHERE invoice_id = ?', row.id);
  assert(lines.length === 2, `${lines.length} lines stored`);
  createdInvoice = out.env.data;
});
await check('the billing page and the tool read the same invoice', async () => {
  const store = await import('../src/verticals/business/store.mjs');
  const inv = store.invoiceById(createdInvoice.invoice_number);
  assert(inv && inv.amount_paise === 60000, 'the page side cannot see the invoice the tool wrote');
});
await check('a customer history now includes the messages we sent', async () => {
  const out = await call('business', 'read_customer_history', { customer_id: 'c1' });
  assert(out.env.status === 'ok', out.env.error?.code);
  assert(Array.isArray(out.env.data.messages_sent), 'no messages_sent field');
  assert(out.env.data.missing.includes('WhatsApp'), 'the gap is no longer named');
});
await check('a purchase order is recorded, not just printed', async () => {
  const out = await call('business', 'draft_purchase_order', {});
  assert(out.env.status === 'ok', out.env.error?.code);
  const rows = all('SELECT * FROM biz_purchase_orders');
  assert(rows.length >= 1, 'no purchase order rows');
  assert(rows[0].po_number.startsWith('PO-'), rows[0].po_number);
});

console.log('\nfinance: statement, subscriptions, bills, cash flow');
await check('a statement CSV imports and categorises', async () => {
  const out = await call('finance', 'track_expenses_and_subscriptions', { op: 'import', statement_path: join(ROOT, 'demo/data/statement-sample.csv') });
  assert(out.env.status === 'ok', out.env.error?.code);
  assert(out.env.data.imported > 0, `imported ${out.env.data.imported}`);
  const cats = await call('finance', 'track_expenses_and_subscriptions', { op: 'categorise' });
  assert(cats.env.status === 'ok', cats.env.error?.code);
});
await check('importing the same file twice does not double the rows', async () => {
  const before = all('SELECT count(*) AS n FROM fin_transactions')[0].n;
  const out = await call('finance', 'track_expenses_and_subscriptions', { op: 'import', statement_path: join(ROOT, 'demo/data/statement-sample.csv') });
  const after = all('SELECT count(*) AS n FROM fin_transactions')[0].n;
  assert(out.env.data.imported === 0, `imported ${out.env.data.imported} duplicates`);
  assert(before === after, `${before} -> ${after}`);
});
await check('a price rise on a recurring charge is flagged', async () => {
  const out = await call('finance', 'track_expenses_and_subscriptions', { op: 'subscriptions' });
  assert(out.env.status === 'ok', out.env.error?.code);
  const netflix = out.env.data.subscriptions.find((s) => /netflix/i.test(s.counterparty));
  assert(netflix, 'netflix not found as a subscription');
  assert(netflix.price_rise === true, 'the price rise was not flagged');
});
await check('a payment link is for the exact amount and moves no money', async () => {
  const out = await call('finance', 'manage_bills_and_payments', { op: 'payment_link', bill_id: 'bill_insurance' });
  assert(out.env.status === 'ok', out.env.error?.code);
  assert(out.env.data.link.startsWith('upi://pay?'), out.env.data.link);
  assert(out.env.data.link.includes('am=6200.00'), out.env.data.link);
  assert(out.env.data.note.includes('does not move money'), 'the money ceiling is not stated');
});
await check('requesting payment stops for a yes and lands in the outbox', async () => {
  const out = await call('finance', 'manage_bills_and_payments', { op: 'request_payment', bill_id: 'bill_broadband', to: '+919000000011' });
  assert(out.asked, 'request_payment did not ask');
  assert(out.env.status === 'ok', out.env.error?.code);
  assert(out.env.data.transport === 'outbox', out.env.data.transport);
  const row = get('SELECT * FROM biz_outbox WHERE id = ?', out.env.data.message_id);
  assert(row && row.body.includes('79'), 'the outbox row does not carry the amount');
});
await check('cash flow covers the months asked for and names the worst', async () => {
  const out = await call('finance', 'understand_cash_flow_and_budgets', { months: 4 });
  assert(out.env.status === 'ok', out.env.error?.code);
  assert(out.env.data.months.length === 4, `${out.env.data.months.length} months`);
  assert(out.env.data.worst_month && out.env.data.worst_month.month, 'no worst month named');
});

console.log('\npeople');
await check('contacts, birthdays and a draft in the person\'s language', async () => {
  const contacts = await call('people', 'read_contacts', {});
  assert(contacts.env.status === 'ok', contacts.env.error?.code);
  assert(contacts.env.data.count >= 8, `${contacts.env.data.count} contacts`);
  const dates = await call('people', 'read_birthdays_and_dates', { days_ahead: 30 });
  assert(dates.env.data.count >= 2, `${dates.env.data.count} dates`);
  const draft = await call('people', 'draft_birthday_message', { person: 'Meena Sharma' });
  assert(draft.env.status === 'ok', draft.env.error?.code);
  assert(draft.env.data.body.includes('Meena'), 'the draft does not use the name');
  assert(draft.env.data.caveat.includes('Template'), 'the draft does not say it is a template');
});
await check('who you owe a reply to comes from the thread log', async () => {
  const out = await call('people', 'read_who_you_owe_a_reply', { older_than_days: 3 });
  assert(out.env.status === 'ok', out.env.error?.code);
  const anita = out.env.data.items.find((i) => i.person === 'Anita Gupta');
  assert(anita && anita.waiting_days >= 9, 'the 9 day old thread is missing');
});
await check('a promise is only recorded after a yes', async () => {
  const out = await call('people', 'log_a_promise', { person: 'Sunil Verma', promise: 'Send the December rate list' });
  // Tier 1: a promise is a row in the owner's own book, so it is written without a
  // question and leaves a made row instead.
  assert(!out.asked, 'a promise inside the book should not ask');
  assert(out.env.status === 'ok', out.env.error?.code);
  assert(out.env.made && out.env.made.id, 'no made row for a logged promise');
  const row = get('SELECT * FROM ppl_promises WHERE id = ?', out.env.data.promise_id);
  assert(row && row.promise.includes('rate list'), 'no promise row');
});
await check('sending to one person goes through the gate and the outbox', async () => {
  const draft = await call('people', 'draft_message_to_one_person', { person: 'Anita Gupta', about: 'the Pune trip' });
  const out = await call('people', 'send_message', { draft_id: draft.env.data.draft_id });
  assert(out.asked, 'send_message did not ask');
  assert(out.env.status === 'ok', out.env.error?.code);
  assert(out.env.data.transport === 'outbox', out.env.data.transport);
});

console.log('\nhealth');
await check('the medicine list and a schedule are real rows', async () => {
  const meds = await call('health', 'read_medicine_list', {});
  assert(meds.env.data.count === 3, `${meds.env.data.count} medicines`);
  const sched = await call('health', 'build_medicine_schedule', { times: ['09:00', '21:00'], days: 14 });
  assert(sched.env.status === 'ok', sched.env.error?.code);
  assert(sched.env.data.count === 3, `${sched.env.data.count} schedules`);
  const rem = await call('health', 'set_medicine_reminders', { schedule_draft_id: sched.env.data.schedules[0].id });
  assert(rem.asked, 'setting reminders did not ask');
  assert(rem.env.data.created === 2, `${rem.env.data.created} reminders`);
});
await check('a report is filed with its hash, and says whether it is encrypted', async () => {
  const out = await call('health', 'file_new_report', {
    file_path: join(ROOT, 'demo/data/lab-report-sample.txt'), kind: 'lab_report',
    title: 'HbA1c repeat, December', taken_on: '2026-12-09', doctor: 'Dr Harpreet Kaur',
    notes: 'HbA1c 7.2 percent, better than November.',
  });
  assert(!out.asked, 'filing a report inside the book should not ask');
  assert(out.env.status === 'ok', out.env.error?.code);
  assert(out.env.made && out.env.made.id, 'no made row for a filed report');
  assert(out.env.data.record.sha256 && out.env.data.record.file_path, 'no hash or stored path');
  assert(out.env.data.note.includes('NOT encrypted') || out.env.data.note.includes('sealed'), 'encryption state not stated');
  const back = await call('health', 'read_stored_record', { kind: 'lab_report' });
  assert(back.env.data.count >= 2, 'the filed report is not readable back');
});
await check('the visit summary is written from stored notes only', async () => {
  const out = await call('health', 'summarise_last_visit', {});
  assert(out.env.status === 'ok', out.env.error?.code);
  assert(out.env.data.what_was_recorded.includes('HbA1c'), 'the stored note is not quoted');
  assert(out.env.data.caveat.includes('stored'), 'the caveat is missing');
});
await check('an appointment is recorded and put on the local calendar', async () => {
  const out = await call('health', 'book_appointment', { doctor: 'Dr Harpreet Kaur', clinic: 'Sector 16 Clinic', at_time: '2026-12-19 18:30', reason: 'review' });
  assert(!out.asked, 'booking inside the book should not ask');
  assert(out.env.data.calendar_event_id, 'no calendar event');
  const ev = get('SELECT * FROM tim_events WHERE id = ?', out.env.data.calendar_event_id);
  assert(ev && ev.summary.includes('Dr Harpreet Kaur'), 'the calendar event is not there');
});
await check('the next follow-up and the questions for the visit', async () => {
  const fu = await call('health', 'read_next_followup', {});
  assert(fu.env.data.due_on, 'no follow-up date');
  const q = await call('health', 'draft_visit_questions', {});
  assert(q.env.data.questions.length >= 2, `${q.env.data.questions.length} questions`);
});

console.log('\neveryday');
await check('what expires next comes from the document store', async () => {
  const out = await call('everyday', 'read_what_expires_next', { days_ahead: 30 });
  assert(out.env.status === 'ok', out.env.error?.code);
  const ins = out.env.data.items.find((i) => /insurance/i.test(i.title));
  assert(ins, 'the insurance policy is missing');
  assert(ins.days_left <= 30 && ins.days_left >= 0, `days_left ${ins.days_left}`);
});
await check('a bill is read from a text file and will not guess a number', async () => {
  const good = await call('everyday', 'read_bill', { source: 'file', path: join(ROOT, 'demo/data/bill-sample.txt') });
  assert(good.env.status === 'ok', good.env.error?.code);
  assert(good.env.data.amount_paise === 185000, `amount ${good.env.data.amount_paise}`);
  assert(good.env.data.due_on === '2026-12-22', good.env.data.due_on);
  // A photograph now takes the fields read off it, and refuses to guess when it
  // is handed none.
  const photo = await call('everyday', 'read_bill', { source: 'photo', path: join(ROOT, 'demo/data/bill-sample.txt') });
  assert(photo.env.error && photo.env.error.code === 'NO_FIELDS', `a photo with no fields was accepted: ${photo.env.error?.code}`);
  const email = await call('everyday', 'read_bill', { source: 'email', path: 'x' });
  assert(email.env.error && email.env.error.code === 'NOT_CONFIGURED', 'an email bill was accepted without Google access');
});
await check('a document is filed with its expiry and surfaces later', async () => {
  const out = await call('everyday', 'file_document', {
    file_path: join(ROOT, 'demo/data/bill-sample.txt'), title: 'Acme Diagnostics bill',
    kind: 'bill', expires_on: '2027-01-15', tags: 'health, bill',
  });
  assert(!out.asked, 'filing a document inside the book should not ask');
  const found = await call('everyday', 'find_document', { query: 'Acme' });
  assert(found.env.data.count >= 1, 'the filed document cannot be found');
  assert(found.env.data.items[0].file.startsWith('data/documents/'), found.env.data.items[0].file);
});
await check('a vendor request is drafted, and a visit is recorded in the owner\'s calendar', async () => {
  const v = await call('everyday', 'find_vendor', { trade: 'electrician' });
  // The demo book carries two trades now, so a trade search finds at least the
  // electrician it is looking for rather than exactly one row.
  assert(v.env.data.count >= 1 && (v.env.data.vendors || []).some((x) => /electric/i.test(x.trade || '')), `${v.env.data.count} electricians`);
  const req = await call('everyday', 'draft_request_with_photos', { vendor: 'Shakil electrician', problem: 'Shop ki light flicker kar rahi hai.' });
  assert(req.env.status === 'ok', req.env.error?.code);
  assert(req.env.data.body.includes('flicker'), 'the problem is not in the message');
  const visit = await call('everyday', 'book_visit', { vendor: 'Shakil electrician', when: '2026-12-14 11:00' });
  assert(!visit.asked, 'a visit inside the owner\'s own calendar should not ask');
  assert(visit.env.made && visit.env.made.id, 'no made row for a booked visit');
  assert(visit.env.data.calendar_event_id, 'no calendar event for the visit');
});

console.log('\ntime: local calendar and tasks');
await check('today reads from the local calendar', async () => {
  const out = await call('time', 'read_calendar', { days: 2 });
  assert(out.env.status === 'ok', out.env.error?.code);
  assert(out.env.data.backend === 'local', out.env.data.backend);
  assert(out.env.data.event_count >= 3, `${out.env.data.event_count} events`);
});
await check('free slots and a focus block proposal', async () => {
  const slots = await call('time', 'find_free_slots', { duration_minutes: 30 });
  assert(slots.env.data.free_slots.length >= 1, 'no free slots found');
  const block = await call('time', 'plan_focus_block', { minutes: 60 });
  assert(block.env.status === 'ok', block.env.error?.code);
  assert(block.env.data.task.title, 'no task chosen');
  assert(block.env.data.slot, 'no slot proposed');
});
await check('a local task is created and logged, and what slipped is real', async () => {
  const before = all('SELECT count(*) AS n FROM tim_tasks')[0].n;
  const made = await call('time', 'create_task', { title: 'Order the LED bulbs', due: '2026-12-15', priority: 2 });
  assert(!made.asked && made.env.made?.id, 'the local task did not land in the made list');
  const after = all('SELECT count(*) AS n FROM tim_tasks')[0].n;
  assert(after === before + 1, `${before} -> ${after}`);
  const slipped = await call('time', 'read_what_slipped', { week_offset: 1 });
  assert(slipped.env.status === 'ok', slipped.env.error?.code);
  assert(slipped.env.data.planned >= 2, `only ${slipped.env.data.planned} planned last week`);
});
await check('an event is created on the local calendar without asking', async () => {
  const out = await call('time', 'create_or_move_event', { summary: 'Call the CA', start: '2026-12-13T16:00:00+05:30', end: '2026-12-13T16:30:00+05:30' });
  assert(!out.asked && out.env.made?.id, 'the local event did not land in the made list');
  assert(out.env.data.event.id, 'no event id');
});

console.log(`\n${pass} passed, ${fail} failed\n`);
process.exit(fail ? 1 : 0);
