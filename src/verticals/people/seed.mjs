// The owner's people, fictional. Dates are placed relative to today so a
// birthday is always coming up and one thread is always overdue a reply.

import { run, get } from '../../shared/db.mjs';
import { addDays, nowIso, ymd } from '../../shared/time.mjs';

export function seedPeople() {
  if (get('SELECT id FROM ppl_people LIMIT 1')) return { skipped: true };

  const people = [
    ['p_meena', 'Meena Sharma', '+919000000031', null, 'hi', 1, 'wife', 'Runs the shop accounts with him.'],
    ['p_rajesh_m', 'Mahesh Sharma', '+919000000032', null, 'hi', 1, 'father', 'Lives in Ballabgarh. Calls every Sunday.'],
    ['p_anita', 'Anita Gupta', '+919000000033', 'anita.gupta@example.com', 'en', 1, 'old friend', 'College friend, now in Pune.'],
    ['p_sunil', 'Sunil Verma', '+919000000034', null, 'hi', 1, 'supplier contact', 'Gupta Wholesale, takes the orders.'],
    ['p_rekha', 'Rekha Devi', '+919000000035', null, 'hi', 0, 'neighbour', 'Lives opposite the shop.'],
    ['p_imran', 'Imran Khan', '+919000000015', null, 'hi', 0, 'customer', 'Tea stall nearby, also a friend.'],
    ['p_vikram', 'Vikram Singh', '+919000000013', null, 'en', 0, 'customer', 'Contractor, buys in bulk.'],
    ['p_dr_kaur', 'Dr Harpreet Kaur', '+919000000036', 'dr.kaur@example.com', 'en', 0, 'doctor', 'Physician at Sector 16 clinic.'],
  ];
  for (const [id, name, phone, email, language, important, relation, notes] of people) {
    run('INSERT INTO ppl_people (id, name, phone, email, language, important, relation, notes, created_at) VALUES (?,?,?,?,?,?,?,?,?)',
      id, name, phone, email, language, important, relation, notes, nowIso());
  }

  const thisYear = new Date().getFullYear();
  const soon = (offset) => {
    const d = new Date(Date.now() + offset * 86_400_000);
    return `${thisYear}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  };
  const dates = [
    ['p_meena', 'anniversary', soon(6), 'Wedding anniversary'],
    ['p_mahesh', 'birthday', soon(12), 'Birthday'],
    ['p_anita', 'birthday', soon(21), 'Birthday'],
    ['p_rekha', 'birthday', soon(48), 'Birthday'],
  ];
  for (const [personId, kind, on, label] of dates) {
    run('INSERT INTO ppl_dates (id, person_id, kind, on_date, label) VALUES (?,?,?,?,?)',
      `dt_${personId}_${kind}`, personId, kind, on, label);
  }

  const threads = [
    ['p_anita', 'whatsapp', 'them', ymd(addDays(-9)), 'Are you coming to Pune in January? We have a spare room.', 1],
    ['p_sunil', 'whatsapp', 'them', ymd(addDays(-4)), 'Rice ka rate 380 se 395 ho gaya hai is hafte.', 1],
    ['p_rajesh_m', 'whatsapp', 'me', ymd(addDays(-2)), 'Papa, Sunday ko aa raha hoon.', 0],
    ['p_imran', 'whatsapp', 'them', ymd(addDays(-1)), 'Bhai, kal doodh aur chai patti bhej dena.', 1],
    ['p_dr_kaur', 'whatsapp', 'me', ymd(addDays(-30)), 'Report bhej diya hai, dhanyavaad.', 0],
  ];
  for (const [personId, channel, lastFrom, lastAt, lastText, awaiting] of threads) {
    run('INSERT INTO ppl_threads (id, person_id, channel, last_from, last_at, last_text, awaiting_reply, thread_ref) VALUES (?,?,?,?,?,?,?,?)',
      `th_${personId}`, personId, channel, lastFrom, lastAt, lastText, awaiting, null);
  }

  const promises = [
    ['p_anita', 'Anita Gupta', 'Send the Pune trip dates', ymd(addDays(-5)), ymd(addDays(2)), 'open'],
    ['p_sunil', 'Sunil Verma', 'Confirm Tuesday rice delivery', ymd(addDays(-2)), ymd(addDays(-1)), 'open'],
    ['p_meena', 'Meena Sharma', 'Get the LED bulb order fixed', ymd(addDays(-12)), null, 'done'],
  ];
  for (const [personId, personName, promise, madeOn, dueOn, status] of promises) {
    run('INSERT INTO ppl_promises (id, person_id, person_name, promise, made_on, due_on, status, note) VALUES (?,?,?,?,?,?,?,?)',
      `pr_${personId}_${madeOn}`, personId, personName, promise, madeOn, dueOn, status, null);
  }

  // What is remembered about a few people, which is the only ground the intro
  // suggestion has: two memories that use the same words.
  const memories = [
    ['p_anita', 'Anita Gupta', 'Wants to print the Alpha Forge posters in Pune, looking for a printer who can do short runs.', 'work'],
    ['p_vikram', 'Vikram Singh', 'Looking for a printer for visiting cards and bill books for the contracting work.', 'work'],
    ['p_rajesh_m', 'Mahesh Sharma', 'Keeps asking whether the shop has a CA for the accounts and the GST filing.', 'work'],
    ['p_sunil', 'Sunil Verma', 'Wants a CA for his own accounts, the wholesale turnover has grown past what his cousin can handle.', 'work'],
  ];
  for (const [personId, personName, about, kind] of memories) {
    run('INSERT INTO ppl_memory (id, person_id, person_name, about, kind, noted_on, source) VALUES (?,?,?,?,?,?,?)',
      `mem_${personId}`, personId, personName, about, kind, ymd(addDays(-20)), 'owner');
  }

  run('INSERT INTO ppl_groups (id, name, kind, notes, created_at) VALUES (?,?,?,?,?)',
    'grp_market', 'Sector 15 market', 'market', 'The shopkeepers in the same lane.', nowIso());
  for (const personId of ['p_rekha', 'p_imran', 'p_sunil']) {
    const person = get('SELECT * FROM ppl_people WHERE id = ?', personId);
    run('INSERT OR IGNORE INTO ppl_group_members (group_id, person_id, person_name, added_on) VALUES (?,?,?,?)',
      'grp_market', personId, person.name, ymd(addDays(-90)));
  }

  return {
    people: people.length, dates: dates.length, threads: threads.length, promises: promises.length,
    memories: memories.length, groups: 1,
  };
}
