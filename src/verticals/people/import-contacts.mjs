// Bringing a contact list in, from a CSV or a vCard file.
//
// The store has had a CSV importer since the first build and no tool ever reached
// it: a buyer with four hundred contacts in a spreadsheet could not get them into
// the book. This is that door, and it takes the two shapes people actually have:
// a spreadsheet exported as CSV, and the .vcf a phone exports.
//
// Two things it will not do. It will not import a contact it cannot reach (no
// phone and no email), and it will not quietly merge over one already on the list:
// a row that matches by phone, then email, then name is reported as a duplicate
// with the row it matched, and left alone. Everything it could not read is named
// with its line and the reason, so a list is never silently shorter than the file.

import { readFileSync } from 'node:fs';
import { z } from 'zod';
import { ToolError } from '../../shared/registry.mjs';
import { all } from '../../shared/db.mjs';
import { parseCsv, findColumn, parseDate } from '../../shared/csv.mjs';
import { refPath } from '../../shared/file-ref.mjs';
import * as store from './store.mjs';

const CSV_ALIASES = {
  name: ['name', 'full name', 'display name', 'fn', 'contact'],
  phone: ['phone', 'mobile', 'tel', 'telephone', 'phone number', 'mobile number'],
  email: ['email', 'e-mail', 'mail', 'email address'],
  relation: ['relation', 'relationship', 'how known', 'group', 'category', 'label'],
  notes: ['notes', 'note', 'remark', 'remarks'],
  birthday: ['birthday', 'dob', 'date of birth', 'bday'],
  org: ['org', 'organisation', 'organization', 'company', 'title', 'job title'],
};

const digits = (value) => String(value ?? '').replace(/\D/g, '');

// A phone is compared on its last ten digits, so +91 90000 00011 and 9000000011
// are the same person and two different country codes are not.
const phoneKey = (value) => {
  const d = digits(value);
  return d.length >= 10 ? d.slice(-10) : d || null;
};

const clean = (value) => String(value ?? '').trim();

function vcardEntries(text) {
  const entries = [];
  const cards = text.split(/BEGIN:VCARD/i).slice(1);
  for (const card of cards) {
    const body = card.split(/END:VCARD/i)[0];
    // A folded line continues on the next line with a space or a tab.
    const unfolded = body.replace(/\r\n/g, '\n').replace(/\n[ \t]/g, '');
    const props = new Map();
    for (const line of unfolded.split('\n')) {
      const at = line.indexOf(':');
      if (at === -1) continue;
      const left = line.slice(0, at);
      const value = line.slice(at + 1).trim();
      const name = left.split(';')[0].trim().toUpperCase();
      if (!props.has(name)) props.set(name, []);
      props.get(name).push(value.replace(/\\,/g, ',').replace(/\\;/g, ';').replace(/\\n/gi, ' '));
    }
    const fn = props.get('FN')?.[0] || null;
    const n = props.get('N')?.[0] || null;
    // N is family;given;middle;prefix;suffix, so the given name comes second.
    const fromN = n ? [n.split(';')[1], n.split(';')[0]].filter(Boolean).join(' ') : null;
    entries.push({
      name: clean(fn || fromN),
      phone: clean(props.get('TEL')?.[0] || ''),
      email: clean(props.get('EMAIL')?.[0] || ''),
      relation: clean(props.get('TITLE')?.[0] || props.get('ORG')?.[0] || ''),
      notes: clean(props.get('NOTE')?.[0] || ''),
      birthday: clean(props.get('BDAY')?.[0] || ''),
    });
  }
  return entries;
}

// A CSV or a vCard, read into the same rows. Anything that cannot be a contact
// is kept in `unreadable` with the line it came from and the reason, never dropped
// without a word.
export function parseContacts(text) {
  const body = String(text ?? '');
  if (!body.trim()) throw new ToolError('NOTHING_TO_IMPORT', 'There is nothing in that file. Nothing was read and nothing was imported.');
  const isVcard = /BEGIN:VCARD/i.test(body);
  if (isVcard) {
    const rows = vcardEntries(body);
    if (!rows.length) throw new ToolError('NOT_A_CONTACT_FILE', 'That file says it is a vCard and carries no card in it. Nothing was imported.');
    return { format: 'vcard', rows, unreadable: [] };
  }
  const table = parseCsv(body);
  if (table.length < 2) throw new ToolError('NOT_A_CONTACT_FILE', 'That file has a header and no rows under it. Nothing was imported.');
  const header = table[0];
  const col = (key) => findColumn(header, CSV_ALIASES[key]);
  const iName = col('name');
  if (iName === -1) throw new ToolError('NOT_A_CONTACT_FILE', `That file has no name column. It has: ${header.map((h) => clean(h)).filter(Boolean).join(', ')}. Nothing was imported.`);
  const iPhone = col('phone');
  const iEmail = col('email');
  const iRelation = col('relation');
  const iNotes = col('notes');
  const iBirthday = col('birthday');
  const iOrg = col('org');
  const rows = [];
  const unreadable = [];
  table.slice(1).forEach((row, index) => {
    const line = index + 2;
    if (!row.some((cell) => clean(cell))) return; // a blank line is not an error
    const birthday = iBirthday !== -1 ? parseDate(row[iBirthday]) : null;
    rows.push({
      line,
      name: clean(row[iName]),
      phone: iPhone !== -1 ? clean(row[iPhone]) : '',
      email: iEmail !== -1 ? clean(row[iEmail]) : '',
      relation: iRelation !== -1 ? clean(row[iRelation]) : (iOrg !== -1 ? clean(row[iOrg]) : ''),
      notes: iNotes !== -1 ? clean(row[iNotes]) : '',
      birthday: birthday || null,
    });
  });
  return { format: 'csv', rows, unreadable };
}

// What would happen, before anything happens.
export function planImport(rows) {
  const existing = all('SELECT id, name, phone, email FROM ppl_people');
  const byPhone = new Map();
  const byEmail = new Map();
  const byName = new Map();
  for (const person of existing) {
    const p = phoneKey(person.phone);
    if (p) byPhone.set(p, person);
    if (person.email) byEmail.set(String(person.email).toLowerCase(), person);
    if (person.name) byName.set(String(person.name).toLowerCase(), person);
  }
  const toAdd = [];
  const duplicates = [];
  const unusable = [];
  const seenPhone = new Set();
  const seenEmail = new Set();
  const seenName = new Set();
  for (const row of rows) {
    if (!row.name) { unusable.push({ line: row.line ?? null, why: 'no name', raw: row }); continue; }
    if (!row.phone && !row.email) { unusable.push({ line: row.line ?? null, why: 'no phone or email, so there is no way to reach them', raw: row }); continue; }
    const p = phoneKey(row.phone);
    const e = row.email ? row.email.toLowerCase() : null;
    const n = row.name.toLowerCase();
    const hit = (p && (byPhone.get(p) || seenPhone.has(p) ? byPhone.get(p) || { name: row.name } : null))
      || (e && (byEmail.get(e) || (seenEmail.has(e) ? { name: row.name } : null)))
      || byName.get(n)
      || (seenName.has(n) ? { name: row.name } : null);
    if (hit) {
      duplicates.push({
        name: row.name,
        matched: hit.name || row.name,
        on: p && (byPhone.get(p) || seenPhone.has(p)) ? 'phone' : e && (byEmail.get(e) || seenEmail.has(e)) ? 'email' : 'name',
      });
      continue;
    }
    if (p) seenPhone.add(p);
    if (e) seenEmail.add(e);
    seenName.add(n);
    toAdd.push(row);
  }
  return { to_add: toAdd, duplicates, unusable };
}

export function runImport(toAdd) {
  const added = [];
  for (const row of toAdd) {
    const person = store.addContact({
      name: row.name,
      phone: row.phone || null,
      email: row.email || null,
      relation: row.relation || null,
      notes: row.notes || null,
      birthday: row.birthday || null,
    });
    added.push({ id: person.id, name: person.name });
  }
  return added;
}

async function readInput({ file, text }, ctx) {
  if (clean(text)) return { text: String(text), from: 'the text given' };
  if (!clean(file)) throw new ToolError('NOTHING_TO_IMPORT', 'Give the contacts as a file (a CSV or a .vcf) or as text. Nothing was read.');
  const path = await refPath(file, { account: ctx && ctx.account, what: 'the contacts file' });
  try {
    return { text: readFileSync(path, 'utf8'), from: path };
  } catch (err) {
    throw new ToolError('FILE_NOT_READ', `The contacts file could not be read (${err.code || err.message}). Nothing was imported.`);
  }
}

const input = {
  file: z.string().optional().describe('A CSV or .vcf file: a path on this machine, or a file id from POST /api/v1/files/upload.'),
  text: z.string().optional().describe('The contacts themselves, pasted: CSV with a header row, or vCard text.'),
};

export const contactImportTools = [
  {
    name: 'preview_contact_import',
    title: 'What a contacts file would do',
    scope: 'D',
    status: 'ours',
    built: 'real',
    description: 'Reads a contacts CSV or a .vcf and says what importing it would do: how many rows it read, how many are new, which ones are already on the list and what each matched on (phone, email or name), and every row it could not use with its line and the reason. It writes nothing at all, so a list can be checked before it lands.',
    source: store.SOURCE.contacts,
    input,
    handler: async (args, ctx) => {
      const { text, from } = await readInput(args, ctx);
      const parsed = parseContacts(text);
      const plan = planImport(parsed.rows);
      return {
        data: {
          from,
          format: parsed.format,
          rows_read: parsed.rows.length,
          new: plan.to_add.length,
          duplicates: plan.duplicates,
          unusable: plan.unusable,
          nothing_written: 'This is a preview. Not one row was added to the book.',
        },
      };
    },
    summary: (a, env) => `${env?.data?.new ?? 0} new, ${env?.data?.duplicates?.length ?? 0} already on the list`,
  },
  {
    name: 'import_contacts',
    title: 'Import a contacts file',
    scope: 'A',
    status: 'ours',
    built: 'real',
    description: 'Imports a contacts CSV or a .vcf into the list: a new person for every row that is not already there, a birthday kept as a date, and nothing merged over an existing contact. A row that matches by phone, then email, then name is skipped and reported with what it matched; a row with no name, or with no phone and no email, is reported with its line and the reason. Running the same file twice adds nothing the second time. It writes inside the book, so it is listed in what the agent made and can be undone.',
    source: store.SOURCE.contacts,
    input,
    approvalSpec: (args) => ({
      action: 'import_contacts',
      recipient: 'contacts:this book',
      channel: 'own-store',
      words: `Import the contacts in ${args.file ? String(args.file) : 'the text given'}, skipping anyone already on the list`,
      payload: { file: args.file || null, has_text: Boolean(args.text) },
    }),
    handler: async (args, ctx) => {
      const { text, from } = await readInput(args, ctx);
      const parsed = parseContacts(text);
      const plan = planImport(parsed.rows);
      if (!plan.to_add.length) {
        return {
          data: {
            from,
            format: parsed.format,
            rows_read: parsed.rows.length,
            added: [],
            new: 0,
            duplicates: plan.duplicates,
            unusable: plan.unusable,
            note: 'Nothing new to add: every row is already on the list or cannot be used. The book is unchanged.',
          },
        };
      }
      const added = runImport(plan.to_add);
      return {
        data: {
          from,
          format: parsed.format,
          rows_read: parsed.rows.length,
          new: added.length,
          added,
          duplicates: plan.duplicates,
          unusable: plan.unusable,
          next: 'A duplicate is left as it was. To change one, use contacts with op add only for a person who is not on the list; nothing here merges or overwrites.',
        },
      };
    },
    summary: (a, env) => `${env?.data?.new ?? 0} contact(s) imported`,
  },
];
