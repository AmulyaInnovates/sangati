// The people in the owner's life, in our own store: contacts, the dates that
// matter, the threads where the last word is someone else's, promises made, and
// the messages drafted to them.

import { readFileSync } from 'node:fs';
import { all, get, newId, run } from '../../shared/db.mjs';
import { daysBetween, nowIso, ymd } from '../../shared/time.mjs';
import { findColumn, parseCsv } from '../../shared/csv.mjs';

export const SOURCE = {
  contacts: 'sangati.people.store: ppl_people + ppl_dates (SQLite, the owner\'s own contact list)',
  threads: 'sangati.people.store: ppl_threads (SQLite, a thread log the owner imported)',
  promises: 'sangati.people.store: ppl_promises (SQLite)',
  drafts: 'sangati.people.store: ppl_drafts (SQLite)',
};

export function people({ query = null, limit = 50 } = {}) {
  const rows = all('SELECT * FROM ppl_people ORDER BY important DESC, name ASC');
  const q = query ? String(query).toLowerCase() : null;
  const filtered = q
    ? rows.filter((p) => [p.name, p.phone, p.email, p.relation, p.notes].filter(Boolean).join(' ').toLowerCase().includes(q))
    : rows;
  return filtered.slice(0, limit);
}

export function personById(idOrName) {
  const key = String(idOrName || '');
  return get('SELECT * FROM ppl_people WHERE id = ? OR phone = ? OR lower(name) = lower(?)', key, key, key) || null;
}

export function datesFor(personId) {
  return all('SELECT * FROM ppl_dates WHERE person_id = ? ORDER BY on_date', personId);
}

// Birthdays and anniversaries recur, so the day and month matter, not the year.
export function datesAhead({ days = 30 } = {}) {
  const today = new Date();
  const out = [];
  for (const d of all('SELECT * FROM ppl_dates')) {
    const person = get('SELECT * FROM ppl_people WHERE id = ?', d.person_id);
    if (!person) continue;
    const [, mm, dd] = d.on_date.split('-');
    for (const year of [today.getFullYear(), today.getFullYear() + 1]) {
      const when = `${year}-${mm}-${dd}`;
      const diff = daysBetween(ymd(), when);
      if (diff >= 0 && diff <= days) {
        out.push({ person: person.name, person_id: person.id, kind: d.kind, on: when, in_days: diff, label: d.label, phone: person.phone, language: person.language });
        break;
      }
    }
  }
  return out.sort((a, b) => a.in_days - b.in_days);
}

export function threadsAwaitingReply({ olderThanDays = 3 } = {}) {
  return all('SELECT * FROM ppl_threads WHERE awaiting_reply = 1 ORDER BY last_at ASC')
    .map((t) => {
      const person = t.person_id ? get('SELECT * FROM ppl_people WHERE id = ?', t.person_id) : null;
      return {
        thread_id: t.id, person: person ? person.name : '(not in contacts)', person_id: t.person_id,
        channel: t.channel, last_from: t.last_from, last_at: t.last_at,
        waiting_days: daysBetween(String(t.last_at).slice(0, 10)),
        last_text: t.last_text,
      };
    })
    .filter((t) => t.waiting_days >= olderThanDays)
    .sort((a, b) => b.waiting_days - a.waiting_days);
}

export function drift({ days = 180 } = {}) {
  const important = all('SELECT * FROM ppl_people WHERE important = 1');
  return important.map((p) => {
    const last = get('SELECT * FROM ppl_threads WHERE person_id = ? ORDER BY last_at DESC LIMIT 1', p.id);
    const lastAt = last ? String(last.last_at).slice(0, 10) : null;
    return {
      person: p.name, person_id: p.id, relation: p.relation, phone: p.phone,
      last_contact: lastAt, days_since: lastAt ? daysBetween(lastAt) : null,
      drifted: lastAt ? daysBetween(lastAt) > days : true,
      note: lastAt ? null : 'No thread on record, so the silence is unmeasured rather than long.',
    };
  }).sort((a, b) => (b.days_since ?? 99999) - (a.days_since ?? 99999));
}

export function promises({ status = 'open' } = {}) {
  const rows = status === 'all'
    ? all('SELECT * FROM ppl_promises ORDER BY made_on DESC')
    : all('SELECT * FROM ppl_promises WHERE status = ? ORDER BY made_on DESC', status);
  return rows.map((p) => ({ ...p, days_since_made: daysBetween(p.made_on), overdue: p.due_on ? daysBetween(p.due_on) > 0 : false }));
}

// Promises whose day has passed and that are still open, oldest first. A promise
// with no day on it is not late: it is just open, and read_promises already shows it.
export function overduePromises({ asOf = null } = {}) {
  const day = asOf || new Date().toISOString().slice(0, 10);
  return all("SELECT * FROM ppl_promises WHERE status = 'open' AND due_on IS NOT NULL AND due_on < ? ORDER BY due_on ASC", day)
    .map((r) => ({ ...r, days_late: daysBetween(r.due_on) }));
}

// The contacts a birthday or a call needs a field for, and which field is missing.
// Nothing is guessed and nothing is looked up elsewhere.
export function contactGaps({ limit = 50 } = {}) {
  const rows = all('SELECT * FROM ppl_people ORDER BY important DESC, name ASC');
  const withBirthday = new Set(all("SELECT person_id FROM ppl_dates WHERE kind = 'birthday'").map((r) => r.person_id));
  const gaps = rows.map((c) => {
    const missing = [];
    if (!c.phone) missing.push('phone');
    if (!c.email) missing.push('email');
    if (!c.relation) missing.push('relation');
    if (!withBirthday.has(c.id)) missing.push('birthday');
    return { id: c.id, name: c.name, missing, important: !!c.important };
  }).filter((c) => c.missing.length);
  const byField = {};
  for (const c of gaps) for (const f of c.missing) byField[f] = (byField[f] || 0) + 1;
  return {
    count: gaps.length, total_contacts: rows.length,
    contacts: gaps.slice(0, Math.max(1, Number(limit) || 50)),
    missing_by_field: byField,
    reading: 'Counted from the contact list and the dates on file. A birthday that was never entered reads as missing here, not as one this tool could look up.',
  };
}

export function addPromise({ personName, personId = null, promise, dueOn = null, note = null }) {
  if (!String(personName || '').trim()) throw new Error('A promise needs someone it was made to.');
  if (!String(promise || '').trim()) throw new Error('A promise needs the thing promised.');
  const id = newId('pr');
  run('INSERT INTO ppl_promises (id, person_id, person_name, promise, made_on, due_on, status, note) VALUES (?,?,?,?,?,?,?,?)',
    id, personId, personName, promise, ymd(), dueOn, 'open', note);
  return get('SELECT * FROM ppl_promises WHERE id = ?', id);
}

export function saveDraft({ personId = null, personName = null, kind, channel = 'whatsapp', to = null, language = 'en', body, createdBy = 'agent' }) {
  const id = newId('pd');
  run('INSERT INTO ppl_drafts (id, person_id, person_name, kind, channel, to_handle, language, body, created_at, created_by, status) VALUES (?,?,?,?,?,?,?,?,?,?,?)',
    id, personId, personName, kind, channel, to, language, body, nowIso(), createdBy, 'draft');
  return get('SELECT * FROM ppl_drafts WHERE id = ?', id);
}

export function draftById(id) { return get('SELECT * FROM ppl_drafts WHERE id = ?', id); }

export function markDraftSent(id) {
  run("UPDATE ppl_drafts SET status = 'sent' WHERE id = ?", id);
  return draftById(id);
}

export function drafts({ limit = 20 } = {}) {
  return all('SELECT * FROM ppl_drafts ORDER BY created_at DESC LIMIT ?', limit);
}

// One contact, typed in or given by an agent. The same row shape importContacts
// writes, so a person added here and a person imported are the same kind of row.
export function addContact({ name, phone = null, email = null, relation = null, language = 'en', important = false, notes = null, birthday = null }) {
  const clean = String(name || '').trim();
  if (!clean) throw new Error('A contact needs a name.');
  if (!phone && !email) throw new Error('A contact needs a phone number or an email address: without one there is nothing to reach them on.');
  const id = newId('p');
  run('INSERT INTO ppl_people (id, name, phone, email, language, important, relation, notes, created_at) VALUES (?,?,?,?,?,?,?,?,?)',
    id, clean,
    phone ? String(phone).trim() : null,
    email ? String(email).trim() : null,
    String(language || 'en').slice(0, 2) || 'en',
    important ? 1 : 0,
    relation ? String(relation).trim() : null,
    notes ? String(notes).trim() : null,
    nowIso());
  if (birthday && /^\d{4}-\d{2}-\d{2}$/.test(String(birthday))) {
    run('INSERT INTO ppl_dates (id, person_id, kind, on_date, label) VALUES (?,?,?,?,?)', newId('dt'), id, 'birthday', String(birthday), 'Birthday');
  }
  return get('SELECT * FROM ppl_people WHERE id = ?', id);
}

export function contactByName(name) {
  return get('SELECT * FROM ppl_people WHERE lower(name) = lower(?)', String(name || '').trim()) || null;
}

// A contacts CSV: name, phone, email, relation, language, important, birthday.
export function importContacts({ filePath }) {
  const rows = parseCsv(readFileSync(filePath, 'utf8'));
  if (rows.length < 2) throw new Error('That file has no rows under its header.');
  const h = rows[0];
  const iName = findColumn(h, ['name']);
  const iPhone = findColumn(h, ['phone', 'mobile']);
  const iEmail = findColumn(h, ['email']);
  const iRel = findColumn(h, ['relation', 'how known']);
  const iLang = findColumn(h, ['language']);
  const iImp = findColumn(h, ['important']);
  const iBirthday = findColumn(h, ['birthday', 'date of birth', 'dob']);
  if (iName === -1) throw new Error('The contacts file needs a name column.');
  let added = 0;
  let skipped = 0;
  for (const row of rows.slice(1)) {
    const name = String(row[iName] || '').trim();
    if (!name) { skipped += 1; continue; }
    if (get('SELECT id FROM ppl_people WHERE lower(name) = lower(?)', name)) { skipped += 1; continue; }
    const id = newId('p');
    const important = iImp !== -1 && /^(1|y|yes|true)$/i.test(String(row[iImp] || '').trim()) ? 1 : 0;
    run('INSERT INTO ppl_people (id, name, phone, email, language, important, relation, notes, created_at) VALUES (?,?,?,?,?,?,?,?,?)',
      id, name,
      iPhone !== -1 ? String(row[iPhone] || '').trim() || null : null,
      iEmail !== -1 ? String(row[iEmail] || '').trim() || null : null,
      iLang !== -1 ? String(row[iLang] || 'en').trim().slice(0, 2) || 'en' : 'en',
      important,
      iRel !== -1 ? String(row[iRel] || '').trim() || null : null, null, nowIso());
    if (iBirthday !== -1 && row[iBirthday]) {
      const m = /^(\d{1,2})[/-](\d{1,2})(?:[/-](\d{4}))?$/.exec(String(row[iBirthday]).trim());
      if (m) {
        run('INSERT INTO ppl_dates (id, person_id, kind, on_date, label) VALUES (?,?,?,?,?)',
          newId('dt'), id, 'birthday', `${m[3] || '1970'}-${m[2].padStart(2, '0')}-${m[1].padStart(2, '0')}`, 'Birthday');
      }
    }
    added += 1;
  }
  return { added, skipped, rows: rows.length - 1 };
}

// A thread log: who, channel, last_from (them or me), last_at, last_text.
export function importThreads({ filePath }) {
  const rows = parseCsv(readFileSync(filePath, 'utf8'));
  if (rows.length < 2) throw new Error('That file has no rows under its header.');
  const h = rows[0];
  const iPerson = findColumn(h, ['person', 'name', 'who']);
  const iChannel = findColumn(h, ['channel']);
  const iFrom = findColumn(h, ['last_from', 'from', 'direction']);
  const iAt = findColumn(h, ['last_at', 'when', 'date']);
  const iText = findColumn(h, ['last_text', 'text', 'message']);
  if (iPerson === -1 || iAt === -1) throw new Error('The thread log needs a person column and a date column.');
  let added = 0;
  for (const row of rows.slice(1)) {
    const name = String(row[iPerson] || '').trim();
    if (!name) continue;
    const person = personById(name);
    const from = String(iFrom !== -1 ? row[iFrom] : 'them').trim().toLowerCase();
    const lastFrom = /me|owner|self/.test(from) ? 'me' : 'them';
    run('INSERT INTO ppl_threads (id, person_id, channel, last_from, last_at, last_text, awaiting_reply, thread_ref) VALUES (?,?,?,?,?,?,?,?)',
      newId('th'), person ? person.id : null,
      iChannel !== -1 ? String(row[iChannel] || 'whatsapp').trim() : 'whatsapp',
      lastFrom, String(row[iAt]).trim(), iText !== -1 ? String(row[iText] || '') : null,
      lastFrom === 'them' ? 1 : 0, null);
    added += 1;
  }
  return { added };
}

// ---- what the owner remembers about someone -------------------------------
//
// The note is the owner's own words, kept against the person. It is never
// summarised by a model and never inferred from a thread: it is either written
// down here or it is not known.
export function rememberAbout({ personId = null, personName, about, kind = 'note', source = 'owner' }) {
  if (!String(personName || '').trim()) throw new Error('A memory needs someone it is about.');
  if (!String(about || '').trim()) throw new Error('A memory needs something remembered.');
  const id = newId('mem');
  run('INSERT INTO ppl_memory (id, person_id, person_name, about, kind, noted_on, source) VALUES (?,?,?,?,?,?,?)',
    id, personId, personName, about, kind, ymd(), source);
  return get('SELECT * FROM ppl_memory WHERE id = ?', id);
}

export function memoryFor(personId, { limit = 20 } = {}) {
  return all('SELECT * FROM ppl_memory WHERE person_id = ? ORDER BY noted_on DESC LIMIT ?', personId, limit);
}

export function allMemory({ limit = 50 } = {}) {
  return all('SELECT * FROM ppl_memory ORDER BY noted_on DESC LIMIT ?', limit);
}
