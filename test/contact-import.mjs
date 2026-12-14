#!/usr/bin/env node
// A contact list brought in from a CSV or a vCard.
//
// Holds the import to the three promises its description makes: a row that cannot
// be used is named with its line and the reason, a row already on the list is
// skipped rather than merged over, and running the same file twice adds nothing
// the second time. Plus the one the whole tree makes: it touches nothing outside
// the book, so it needs no network.
//
//   node test/contact-import.mjs

import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const dir = mkdtempSync(join(tmpdir(), 'sangati-contacts-'));
process.env.SANGATI_DB = join(dir, 'test.db');
process.env.SANGATI_OUTBOX = join(dir, 'outbox');
process.env.SANGATI_LOG_DIR = join(dir, 'logs');
process.env.SANGATI_ROOT = dir;

const { ensureSeeded, all } = await import('../src/shared/db.mjs');
const { dispatch } = await import('../src/shared/registry.mjs');
const { VERTICALS_BY_ID } = await import('../src/shared/verticals.mjs');
const { ScopeSet } = await import('../src/shared/scopes.mjs');

await ensureSeeded();

let pass = 0;
let fail = 0;
async function check(name, fn) {
  try { await fn(); pass += 1; console.log(`  ok    ${name}`); }
  catch (err) { fail += 1; console.log(`  FAIL  ${name} -> ${err.message}`); }
}
function assert(cond, msg) { if (!cond) throw new Error(msg); }

const V = VERTICALS_BY_ID.people;
const G = new ScopeSet(['people:R', 'people:D', 'people:A']);
const contacts = V.tools.find((t) => t.name === 'contacts');
const call = (args) => dispatch({ vertical: V, tool: contacts, args, grants: G, caller: 'test' });
const count = () => all('SELECT id FROM ppl_people').length;

const CSV = [
  'name,phone,email,relation,birthday,notes',
  'Anjali Traders,+91 90000 00011,anjali@example.test,client,12/03/1988,orders on Mondays',
  'Rohit Sharma,+919000000012,rohit@example.test,friend,1990-07-04,',
  ',+919000000013,nobody@example.test,client,,no name on this row',
  'Meera Iyer,,meera@example.test,cousin,,email only',
].join('\n');

console.log('contact import');

let existingPhone = null;
await check('a preview says what would happen and writes nothing', async () => {
  const before = count();
  const env = await call({ op: 'preview_import', text: CSV });
  assert(env.status === 'ok', `${env.status} ${env.error?.message || ''}`);
  assert(env.data.format === 'csv', env.data.format);
  assert(env.data.rows_read === 4, `${env.data.rows_read} rows read`);
  assert(env.data.new === 3, `${env.data.new} new`);
  assert(env.data.unusable.length === 1 && env.data.unusable[0].line === 4, JSON.stringify(env.data.unusable));
  assert(/no name/.test(env.data.unusable[0].why), env.data.unusable[0].why);
  assert(count() === before, 'the preview wrote to the book');
});

await check('the import adds the rows it can, and keeps a birthday as a date', async () => {
  const env = await call({ op: 'import', text: CSV });
  assert(env.status === 'ok', `${env.status} ${env.error?.message || ''}`);
  assert(env.data.new === 3, `${env.data.new} imported`);
  const anjali = all("SELECT * FROM ppl_people WHERE name = 'Anjali Traders'")[0];
  assert(anjali, 'Anjali was not added');
  assert(anjali.relation === 'client', `relation ${anjali.relation}`);
  assert(anjali.notes === 'orders on Mondays', `notes ${anjali.notes}`);
  existingPhone = anjali.phone;
  const dates = all("SELECT * FROM ppl_dates WHERE person_id = ? AND kind = 'birthday'", anjali.id);
  assert(dates.length === 1, 'no birthday kept');
  assert(dates[0].on_date === '1988-03-12', `birthday ${dates[0].on_date}`);
});

await check('a contact already on the list is skipped, not merged over', async () => {
  const env = await call({ op: 'import', text: 'name,phone,email\nAnjali Traders,9000000011,other@example.test' });
  assert(env.status === 'ok', `${env.status} ${env.error?.message || ''}`);
  assert(env.data.new === 0, `${env.data.new} imported`);
  assert(env.data.duplicates.length === 1, 'the duplicate was not reported');
  assert(env.data.duplicates[0].on === 'phone', `matched on ${env.data.duplicates[0].on}`);
  const anjali = all("SELECT * FROM ppl_people WHERE name = 'Anjali Traders'");
  assert(anjali.length === 1, 'a second row was made for the same person');
  assert(anjali[0].email === 'anjali@example.test', `the existing email was overwritten: ${anjali[0].email}`);
});

await check('running the same file twice adds nothing the second time', async () => {
  const env = await call({ op: 'import', text: CSV });
  assert(env.status === 'ok', `${env.status} ${env.error?.message || ''}`);
  assert(env.data.new === 0, `${env.data.new} imported on the second run`);
  assert(env.data.duplicates.length === 3, `${env.data.duplicates.length} duplicates`);
  assert(/Nothing new to add/.test(env.data.note), env.data.note);
});

await check('a vCard is read, folded lines and all', async () => {
  const vcf = [
    'BEGIN:VCARD', 'VERSION:3.0', 'FN:Kavya Menon', 'N:Menon;Kavya;;;',
    'TEL;TYPE=CELL:+91 90000 00021', 'EMAIL:kavya@example.test',
    'TITLE:Architect', 'NOTE:Lives in Kochi', 'BDAY:1991-09-15', 'END:VCARD',
    'BEGIN:VCARD', 'VERSION:3.0', 'N:Ghosh;Arjun;;;',
    'TEL;TYPE=HOME:+919000000022', 'NOTE:Met at the workshop, intro',
    ' duced by Meera', 'END:VCARD',
  ].join('\r\n');
  const env = await call({ op: 'import', text: vcf });
  assert(env.status === 'ok', `${env.status} ${env.error?.message || ''}`);
  assert(env.data.format === 'vcard', env.data.format);
  assert(env.data.new === 2, `${env.data.new} imported`);
  const kavya = all("SELECT * FROM ppl_people WHERE name = 'Kavya Menon'")[0];
  assert(kavya, 'Kavya was not added');
  assert(kavya.relation === 'Architect', `relation ${kavya.relation}`);
  assert(kavya.email === 'kavya@example.test', kavya.email);
  const arjun = all("SELECT * FROM ppl_people WHERE name = 'Arjun Ghosh'")[0];
  assert(arjun, `the N: property was not used for the name`);
  assert(/introduced by Meera/.test(arjun.notes), `folded line not unfolded: ${arjun.notes}`);
});

await check('a file with no name column is refused by name, with the columns it did have', async () => {
  const before = count();
  const env = await call({ op: 'import', text: 'phone,email\n9000000031,a@example.test' });
  assert(env.error?.code === 'NOT_A_CONTACT_FILE', `${env.error?.code || env.status}`);
  assert(/phone, email/.test(env.error.message), env.error.message);
  assert(count() === before, 'something was written anyway');
});

await check('an empty file and a file with no rows are both refused', async () => {
  const empty = await call({ op: 'preview_import', text: '   ' });
  assert(empty.error?.code === 'NOTHING_TO_IMPORT', `${empty.error?.code || empty.status}`);
  const header = await call({ op: 'preview_import', text: 'name,phone' });
  assert(header.error?.code === 'NOT_A_CONTACT_FILE', `${header.error?.code || header.status}`);
});

await check('a row with no way to reach the person is reported, and the rest still import', async () => {
  const env = await call({ op: 'import', text: 'name,phone,email\nSunil Rao,,,,\nNeha Rao,9000000041,,' });
  assert(env.status === 'ok', `${env.status} ${env.error?.message || ''}`);
  assert(env.data.new === 1, `${env.data.new} imported`);
  assert(env.data.unusable.length === 1, JSON.stringify(env.data.unusable));
  assert(/no phone or email/.test(env.data.unusable[0].why), env.data.unusable[0].why);
});

await check('the import is listed in what the agent made, so it can be undone', async () => {
  const made = all("SELECT id, tool FROM made_by_agent WHERE vertical = 'people' AND tool = 'contacts' ORDER BY made_at DESC LIMIT 1");
  assert(made.length === 1, 'the import was not listed as made');
});

await check('nothing here reaches the network', async () => {
  const realFetch = globalThis.fetch;
  globalThis.fetch = async () => { throw new Error('the import made a network call'); };
  try {
    const env = await call({ op: 'import', text: 'name,phone\nOffline Person,9000000051' });
    assert(env.status === 'ok', `${env.status} ${env.error?.message || ''}`);
    assert(env.data.new === 1, `${env.data.new} imported offline`);
  } finally {
    globalThis.fetch = realFetch;
  }
});

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
