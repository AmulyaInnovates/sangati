// The six work-case stories. Each one drives a real vertical server over stdio and
// builds its scenes from the envelopes that came back: every number a video shows is
// read out of a tool result in this file. The only hand-written parts are the plain
// words around those numbers.
//
//   node demo/video/make.mjs business
//
// Scene kinds: title, step, yes, close. `big` is the line the video is about, `sub`
// is the sentence under it, `foot` names the call that produced it.

import { resolve } from 'node:path';
import { ROOT, freshBook, seedBook, Session } from './lib.mjs';

const fixture = (name) => resolve(ROOT, 'demo/video/fixtures', name);

function rupees(paise) {
  const n = Number(paise || 0) / 100;
  const [whole, frac] = n.toFixed(2).split('.');
  const grouped = whole.replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  return `₹${grouped}.${frac}`;
}

const first = (arr) => (arr && arr.length ? arr[0] : null);

// Presentation only: the tools hand back ISO dates and month keys, and a caption
// reads better as "25 December". The value is the tool's, not ours.
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July',
  'August', 'September', 'October', 'November', 'December'];
function day(iso) {
  const [y, m, d] = String(iso).slice(0, 10).split('-');
  return `${Number(d)} ${MONTHS[Number(m) - 1]}${y && y !== String(new Date().getFullYear()) ? ` ${y}` : ''}`;
}
function month(key) {
  const [y, m] = String(key).split('-');
  return `${MONTHS[Number(m) - 1]} ${y}`;
}

// ---- business: a credit sale becomes an invoice after one yes --------------
async function business() {
  const book = freshBook('business');
  await seedBook(book);
  const s = await new Session('business', book).start();
  const scenes = [{
    kind: 'title',
    big: 'A sale on credit, and the invoice that follows.',
    sub: 'Business · Sharma General Store, Faridabad',
  }];

  const lines = [{ description: 'Cement bags', qty: 2, unit_price_paise: 38000 }];
  const draft = await s.call('invoices', { op: 'draft', customer_id: 'Vikram Singh', lines });
  scenes.push({
    kind: 'step',
    label: 'The sale',
    big: `${lines[0].qty} cement bags at ${rupees(lines[0].unit_price_paise)}`,
    sub: `${draft.data.total_display} on credit to ${draft.data.customer}. Drafted, not yet in the books.`,
    foot: 'invoices · op draft · the shop\'s own store',
  });

  const ask = await s.call('invoices', { op: 'create', draft_id: draft.data.draft_id });
  scenes.push({
    kind: 'step',
    label: 'It stops and asks',
    big: `"${ask.approval.words}"`,
    sub: `One yes, bound to those exact words. It expires at ${String(ask.approval.expires_at).slice(11, 16)}: ten minutes after it was asked.`,
    foot: 'invoices · op create · APPROVAL_REQUIRED',
  });

  // The yes, where it actually happens: the approval card on the account page. The
  // agent cannot give it, and a terminal cannot give it either, because this puts
  // an invoice in the books. The page's route calls the same decide() this does.
  await s.approveOnPage(ask.approval.id, 'yes, put it in the books');
  scenes.push({
    kind: 'yes',
    label: 'Your page',
    big: 'Yes.',
    sub: `The card on his account page: those words, that customer, ${String(ask.approval.binding).slice(0, 8)}… to bind them. One tap, spent once.`,
    foot: 'sangati.alpha-forge.dev/account · APPROVED',
  });

  const inv = await s.call('invoices', { op: 'create', draft_id: draft.data.draft_id, approval_token: ask.approval.id });
  scenes.push({
    kind: 'step',
    label: 'In the books',
    big: `${inv.data.invoice_number} · ${inv.data.total_display}`,
    sub: `Due ${day(inv.data.due_on)}. The same tables his billing pages read.`,
    foot: 'invoices · op create · status ok',
  });

  const dues = await s.call('invoices', { op: 'unpaid' });
  scenes.push({
    kind: 'step',
    label: 'Now on the dues list',
    big: `${dues.data.count} invoices · ${dues.data.total_due_display}`,
    sub: 'Read back from the same book, with the days past due on each one.',
    foot: 'invoices · op unpaid',
  });

  // And the other half of the rule: the reminder to the customer is a send, so it
  // stops again, and this time the token alone cannot carry it.
  const reminder = await s.call('invoices', { op: 'remind', invoice_id: inv.data.invoice_number });
  let blocked = '';
  try {
    const again = await s.call('messages', { op: 'send_whatsapp', draft_id: reminder.data.draft_id, approval_token: ask.approval.id });
    blocked = `refused (${again.error ? again.error.code : again.status})`;
  } catch (err) {
    blocked = String(err.message);
  }
  console.log(`business close: ${blocked}`);
  scenes.push({
    kind: 'close',
    big: 'One yes. The invoice is in his own book.',
    sub: `The reminder is drafted, not sent: ${blocked || 'it waits for its own yes'}. A send is another yes, and only the page can give it.`,
  });

  await s.close();
  return { domain: 'business', name: 'A credit sale becomes an invoice', scenes };
}

// ---- finance: bills due, and what is actually a subscription ---------------
async function finance() {
  const book = freshBook('finance');
  await seedBook(book);
  const s = await new Session('finance', book).start();
  const scenes = [{
    kind: 'title',
    big: 'What is due, and what quietly repeats.',
    sub: 'Finance · read from his own statements',
  }];

  const bills = await s.call('manage_bills_and_payments', { op: 'list' });
  const next = first(bills.data.items);
  scenes.push({
    kind: 'step',
    label: 'Bills due',
    big: `${bills.data.count} bills · ${rupees(bills.data.total_paise)}`,
    sub: next ? `The next one in ${next.days_to_due} days: ${next.vendor}, ${next.amount_display}.` : '',
    foot: 'manage_bills_and_payments · the bills he typed in',
  });

  const spend = await s.call('track_expenses_and_subscriptions', { op: 'summary' });
  const subs = (spend.data.spend_by_category || []).find((c) => /subscription/i.test(c.category));
  scenes.push({
    kind: 'step',
    label: 'Three months of statements',
    big: `${spend.data.subscriptions} subscriptions\n${subs ? subs.total_display : ''}`,
    sub: 'Money that leaves every month without a bill arriving for it.',
    foot: 'track_expenses_and_subscriptions · the imported statements',
  });

  const rise = first(spend.data.price_rises);
  scenes.push({
    kind: 'step',
    label: 'One of them went up',
    big: rise ? `Netflix ${rise.from} → ${rise.to}` : 'No price rise in these statements',
    sub: rise ? `On ${day(rise.on)}, found in the same statement. Nobody wrote to say so.` : '',
    foot: 'track_expenses_and_subscriptions · price rises',
  });

  const cash = await s.call('understand_cash_flow_and_budgets', { months: 3 });
  scenes.push({
    kind: 'step',
    label: `The worst month`,
    big: cash.data.worst_month.net_display,
    sub: `${month(cash.data.worst_month.month)}: money out minus money in. A floor on outgoings, not a full budget.`,
    foot: 'understand_cash_flow_and_budgets',
  });

  scenes.push({
    kind: 'close',
    big: 'Every number came from his statements.',
    sub: 'Cash never appears in a bank statement, and the tool says so instead of pretending.',
  });

  await s.close();
  return { domain: 'finance', name: 'Bills and subscriptions', scenes };
}

// ---- everyday: a warranty about to expire, found from the paper ------------
async function everyday() {
  const book = freshBook('everyday');
  await seedBook(book);
  const s = await new Session('everyday', book).start();
  const scenes = [{
    kind: 'title',
    big: 'A warranty, nine days from running out.',
    sub: 'Everyday · the papers in his drawer',
  }];

  const exp = await s.call('read_what_expires_next', { days_ahead: 30 });
  const doc = first(exp.data.items);
  scenes.push({
    kind: 'step',
    label: 'What expires next',
    big: `${doc.title} · ${doc.days_left} days`,
    sub: `Ends ${day(doc.expires_on)}. Filed with its date, so it surfaces before it lapses.`,
    foot: 'read_what_expires_next · the documents he filed',
  });

  const paper = fixture('warranty-rice-cooker.txt');
  const args = {
    file_path: paper,
    title: 'Rice cooker cash memo',
    kind: 'warranty',
    expires_on: doc.expires_on,
    tags: 'appliance, home',
    notes: 'Prestige 1.8 litre, bought 20 December 2024',
  };
  const ask = await s.call('file_document', args);
  scenes.push({
    kind: 'step',
    label: 'The paper itself',
    big: `"${ask.approval.words}"`,
    sub: 'Filing writes to his record, so it stops for one yes first.',
    foot: 'file_document · APPROVAL_REQUIRED',
  });

  const ownerLine = s.approve(ask.approval.id);
  scenes.push({
    kind: 'yes',
    label: 'Your yes',
    big: 'Yes.',
    sub: 'Said in his own terminal.',
    foot: ownerLine.replace(' at ', ' · '),
  });

  const filed = await s.call('file_document', { ...args, approval_token: ask.approval.id });
  const stored = filed.data.document;
  scenes.push({
    kind: 'step',
    label: 'Filed',
    big: `${stored.title} · ${stored.sha256.slice(0, 12)}…`,
    sub: 'The hash is kept with it: if the paper on disk changes, the hash stops matching.',
    foot: 'file_document · status ok',
  });

  await s.call('index_documents', { op: 'all' });
  const found = await s.call('index_documents', { op: 'search', query: 'warranty' });
  const hit = first(found.data.matches);
  const excerpt = String(hit ? hit.excerpt : '');
  const sentence = (excerpt.match(/warranty[^.\n]*\./i) || [])[0];
  scenes.push({
    kind: 'step',
    label: 'Found by its own words',
    big: sentence ? `"${sentence.trim()}"` : `"${excerpt.slice(0, 100).trim()}"`,
    sub: 'Searched inside the paper itself, not just its title. The memo is filed with its date.',
    foot: 'index_documents · search',
  });

  scenes.push({
    kind: 'close',
    big: 'Filed with its date and its words.',
    sub: 'Nothing was renewed and nothing was paid. The reminder before it lapses is a draft.',
  });

  await s.close();
  return { domain: 'everyday', name: 'A warranty found from the paper', scenes };
}

// ---- people: a reply still owed --------------------------------------------
async function people() {
  const book = freshBook('people');
  await seedBook(book);
  const s = await new Session('people', book).start();
  const scenes = [{
    kind: 'title',
    big: 'A reply he still owes.',
    sub: 'People · the threads on his phone',
  }];

  const owed = await s.call('read_who_you_owe_a_reply', { older_than_days: 1 });
  const oldest = first(owed.data.items);
  scenes.push({
    kind: 'step',
    label: 'Who is waiting',
    big: `${owed.data.count} people`,
    sub: `The oldest has been waiting ${oldest.waiting_days} days: ${oldest.person}.`,
    foot: 'read_who_you_owe_a_reply · the imported thread log',
  });

  scenes.push({
    kind: 'step',
    label: `What ${oldest.person.split(' ')[0]} asked`,
    big: `"${oldest.last_text}"`,
    sub: `Sent ${oldest.waiting_days} days ago, and nothing has gone back.`,
    foot: 'read_who_you_owe_a_reply · the last message in the thread',
  });

  const draft = await s.call('draft_message_to_one_person', {
    person: oldest.person, about: 'the Pune trip in January', language: 'en',
  });
  scenes.push({
    kind: 'step',
    label: 'Drafted',
    big: `"${draft.data.body.split('\n')[1] || draft.data.body.split('\n')[0]}"`,
    sub: `To ${draft.data.to_name}. A template, not his voice, and it says so.`,
    foot: 'draft_message_to_one_person · drafting sends nothing',
  });

  const ask = await s.call('send_message', { draft_id: draft.data.draft_id });
  scenes.push({
    kind: 'step',
    label: 'It stops before it sends',
    big: 'One yes, to these exact words.',
    sub: `"${String(ask.approval.words).replace(/\n/g, ' ').slice(0, 120)}…"`,
    foot: 'send_message · APPROVAL_REQUIRED',
  });

  const ownerLine = s.approve(ask.approval.id);
  scenes.push({
    kind: 'yes',
    label: 'Your yes',
    big: 'Yes.',
    sub: 'Said in his own terminal. The agent cannot approve its own request.',
    foot: ownerLine.replace(' at ', ' · '),
  });

  const sent = await s.call('send_message', { draft_id: draft.data.draft_id, approval_token: ask.approval.id });
  scenes.push({
    kind: 'step',
    label: 'It left, into the outbox',
    big: `${sent.data.message_id} · ${sent.data.transport}`,
    sub: 'The exact payload that would be posted, held because no WhatsApp account is linked.',
    foot: 'send_message · status ok',
  });

  scenes.push({
    kind: 'close',
    big: 'Drafted from what he told me about her.',
    sub: 'Nothing left his phone without his yes, and nothing was posted anywhere.',
  });

  await s.close();
  return { domain: 'people', name: 'A reply still owed', scenes };
}

// ---- time: what is late, and where the free slots are ----------------------
async function time() {
  const book = freshBook('time');
  await seedBook(book);
  const s = await new Session('time', book).start();
  const scenes = [{
    kind: 'title',
    big: 'What is late, and where the day has room.',
    sub: 'Time · one calendar, one task list',
  }];

  const brief = await s.call('build_daily_brief', {});
  const late = first(brief.data.tasks_overdue);
  scenes.push({
    kind: 'step',
    label: 'Late',
    big: `${brief.data.tasks_overdue.length} tasks overdue`,
    sub: `The oldest since ${day(late.due_on)}: ${late.title}.`,
    foot: 'build_daily_brief · the task list',
  });

  const meeting = first(brief.data.calendar);
  scenes.push({
    kind: 'step',
    label: 'Today',
    big: `${brief.data.calendar.length} meetings · ${brief.data.tasks_due_today.length} tasks due`,
    sub: `First: ${meeting.summary}, ${meeting.start.slice(11, 16)}.`,
    foot: 'build_daily_brief · the calendar',
  });

  const slots = await s.call('find_free_slots', { duration_minutes: 60 });
  const gap = slots.data.free_slots[1] || slots.data.free_slots[0];
  scenes.push({
    kind: 'step',
    label: 'Room',
    big: `${gap.from}–${gap.to}`,
    sub: `${slots.data.free_slots.length} free stretches between ${slots.data.working_hours}, an hour or more each.`,
    foot: 'find_free_slots · the same calendar',
  });

  const focus = await s.call('plan_focus_block', { minutes: 60, date: brief.data.date });
  scenes.push({
    kind: 'step',
    label: 'So it plans one',
    big: `${focus.data.slot.from}–${focus.data.slot.to} for the oldest thing`,
    sub: `"${focus.data.task.title}", ${focus.data.task.overdue_days} days late. Putting it on the calendar is another yes.`,
    foot: 'plan_focus_block · it picks, it does not book',
  });

  scenes.push({
    kind: 'close',
    big: 'One read: what is late, what is today, where the gaps are.',
    sub: 'From one calendar and one task list. A meeting booked in another app is not here.',
  });

  await s.close();
  return { domain: 'time', name: 'What is late and where the room is', scenes };
}

// ---- health: a lab report compared against the last one --------------------
async function health() {
  const book = freshBook('health');
  const db = await seedBook(book);
  // The book starts with one earlier report already filed: the November paper.
  db.run('DELETE FROM hlt_records');
  const s = await new Session('health', book).start();

  const nov = {
    file_path: fixture('lab-report-nov.txt'),
    kind: 'lab_report',
    title: 'HbA1c and lipid profile, November',
    taken_on: '2026-11-17',
    doctor: 'Dr Harpreet Kaur',
    clinic: 'Sector 16 Diagnostic Centre',
    notes: 'HbA1c 7.4 % (4.0-5.6)\nFasting glucose 142 mg/dL (70-100)\nLDL cholesterol 118 mg/dL (50-130)',
  };
  const novAsk = await s.call('file_new_report', nov);
  s.approve(novAsk.approval.id);
  const novFiled = await s.call('file_new_report', { ...nov, approval_token: novAsk.approval.id });

  const scenes = [{
    kind: 'title',
    big: 'A new lab report, against the last one.',
    sub: 'Health · two papers, three weeks apart',
  }];

  const before = await s.call('compare_lab_values', { op: 'read', record_id: novFiled.data.record.id });
  const hba1cBefore = before.data.values.find((v) => /hba1c/i.test(v.name));
  scenes.push({
    kind: 'step',
    label: 'Already on file',
    big: `${hba1cBefore.name} ${hba1cBefore.value}${hba1cBefore.unit ? ` ${hba1cBefore.unit}` : ''} · ${day(before.data.record.taken_on)}`,
    sub: `The range written on that paper was ${hba1cBefore.low}-${hba1cBefore.high}, so it was already outside it.`,
    foot: 'compare_lab_values · the November report',
  });

  const dec = {
    file_path: fixture('lab-report-dec.txt'),
    kind: 'lab_report',
    title: 'HbA1c and lipid profile, December',
    taken_on: '2026-12-11',
    doctor: 'Dr Harpreet Kaur',
    clinic: 'City Diagnostics',
    notes: 'HbA1c 7.6 % (4.0-5.6)\nFasting glucose 148 mg/dL (70-100)\nLDL cholesterol 121 mg/dL (50-130)',
  };
  const ask = await s.call('file_new_report', dec);
  scenes.push({
    kind: 'step',
    label: 'A new paper arrives',
    big: `"${ask.approval.words}"`,
    sub: 'Filing it into his record is a write, so it stops for one yes.',
    foot: 'file_new_report · APPROVAL_REQUIRED',
  });

  const ownerLine = s.approve(ask.approval.id);
  scenes.push({
    kind: 'yes',
    label: 'Your yes',
    big: 'Yes.',
    sub: 'Said in his own terminal.',
    foot: ownerLine.replace(' at ', ' · '),
  });

  const filed = await s.call('file_new_report', { ...dec, approval_token: ask.approval.id });
  scenes.push({
    kind: 'step',
    label: 'Filed',
    big: `${filed.data.record.title}`,
    sub: `Hash ${filed.data.record.sha256.slice(0, 12)}… · ${filed.data.encryption.encrypted ? 'sealed with the key' : 'not encrypted: no key on this machine'}`,
    foot: 'file_new_report · status ok',
  });

  const cmp = await s.call('compare_lab_values', { op: 'compare' });
  const moved = cmp.data.changes.filter((c) => c.was !== null && c.change !== 0);
  const top = moved.find((c) => /hba1c/i.test(c.name)) || moved[0];
  scenes.push({
    kind: 'step',
    label: 'Compared, line by line',
    big: `${top.name} ${top.was} → ${top.now}`,
    sub: `${top.direction === 'up' ? 'Up' : 'Down'} ${Math.abs(top.change)}${top.unit || ''}. Range on the paper ${top.range}.`,
    foot: 'compare_lab_values · older against newer',
  });

  scenes.push({
    kind: 'close',
    big: 'Arithmetic on the two papers, not a diagnosis.',
    sub: 'The ranges are the ones the lab wrote. The tool says to take it to the doctor, and it does not guess.',
  });

  await s.close();
  return { domain: 'health', name: 'A lab report against the last one', scenes };
}

export const STORIES = { business, finance, everyday, people, time, health };
