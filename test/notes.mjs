#!/usr/bin/env node
// Notes: one line in, kept as written, never deleted, and searchable.
//
// Holds the tool to the four promises in its own description: the words kept are
// the words given, nothing is deleted, a search that finds nothing says so, and
// nothing leaves this machine. Every write stops for one yes, as every write in
// this tree does.
//
//   node test/notes.mjs

import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const dir = mkdtempSync(join(tmpdir(), 'sangati-notes-'));
process.env.SANGATI_DB = join(dir, 'test.db');
process.env.SANGATI_OUTBOX = join(dir, 'outbox');
process.env.SANGATI_LOG_DIR = join(dir, 'logs');
process.env.SANGATI_ROOT = dir;

const { ensureSeeded, all, withAccount } = await import('../src/shared/db.mjs');
const { dispatch } = await import('../src/shared/registry.mjs');
const { VERTICALS_BY_ID } = await import('../src/shared/verticals.mjs');
const { ScopeSet } = await import('../src/shared/scopes.mjs');
const approvals = await import('../src/shared/approval.mjs');

await ensureSeeded();

let pass = 0;
let fail = 0;
async function check(name, fn) {
  try { await fn(); pass += 1; console.log(`  ok    ${name}`); }
  catch (err) { fail += 1; console.log(`  FAIL  ${name} -> ${err.message}`); }
}
function assert(cond, msg) { if (!cond) throw new Error(msg); }

const V = VERTICALS_BY_ID.everyday;
const G = new ScopeSet(['everyday:R', 'everyday:D', 'everyday:A']);
const notesTool = V.tools.find((t) => t.name === 'notes');
const call = (args) => dispatch({ vertical: V, tool: notesTool, args, grants: G, caller: 'test' });
// A write stops for one yes; approve it and run the same call again.
const write = async (args) => {
  const first = await call(args);
  if (first.error?.code !== 'APPROVAL_REQUIRED') return first;
  approvals.decide(first.approval.id, 'approved', { by: 'test-owner' });
  return call({ ...args, approval_token: first.approval.id });
};
const count = () => all('SELECT id FROM evd_notes').length;

console.log('notes');

let kept = null;
await check('a note is kept and read back with the day it was kept', async () => {
  const env = await write({ op: 'add', text: 'The landlord said the wiring is done on the 20th.', tags: ['House', ' landlord '], about: 'the flat' });
  assert(env.status === 'ok', `${env.status} ${env.error?.message || ''}`);
  kept = env.data.note;
  assert(kept.id, 'no id');
  assert(kept.text === 'The landlord said the wiring is done on the 20th.', `text changed: ${kept.text}`);
  assert(kept.created_at, 'no created_at');
  assert(env.source && env.timestamp, 'no source or timestamp on the result');
  const back = await call({ op: 'read', id: kept.id });
  assert(back.status === 'ok' && back.data.note.id === kept.id, 'the note was not read back');
  assert(back.data.note.tags.join(',') === 'house,landlord', `tags: ${back.data.note.tags}`);
});

await check('a write inside the book is made without a question, and listed so it can be undone', async () => {
  const before = count();
  const env = await call({ op: 'add', text: 'A note kept without a question, because it never leaves the book.' });
  assert(env.status === 'ok', `${env.status} ${env.error?.message || ''}`);
  assert(count() === before + 1, 'the note was not written');
  const made = all("SELECT id, tool, action FROM made_by_agent WHERE vertical = 'everyday' AND tool = 'notes' ORDER BY made_at DESC LIMIT 1");
  assert(made.length === 1, 'the write was not listed as made, so it cannot be undone');
  assert(made[0].action === 'keep_note', `made action: ${made[0].action}`);
});

await check('an empty note is refused by name and nothing is written', async () => {
  const before = count();
  const env = await write({ op: 'add', text: '   ' });
  assert(env.error?.code === 'NOTHING_TO_KEEP', `${env.error?.code || env.status}`);
  assert(count() === before, 'a row was written anyway');
});

await check('a thirteenth tag is refused by name and nothing is written', async () => {
  const before = count();
  const env = await write({ op: 'add', text: 'Too many tags.', tags: Array.from({ length: 13 }, (_, i) => `t${i}`) });
  assert(env.error?.code === 'TOO_MANY_TAGS', `${env.error?.code || env.status}`);
  assert(count() === before, 'a row was written anyway');
});

await check('a search finds a word in the note and a word in the tags', async () => {
  await write({ op: 'add', text: 'The paint is Asian Paints 8-1234, one coat left.', tags: ['paint'] });
  const byText = await call({ op: 'search', query: 'asian paints' });
  assert(byText.status === 'ok', `${byText.status} ${byText.error?.message || ''}`);
  assert(byText.data.count >= 1, 'no hit for a word in the note');
  assert(/Asian Paints/.test(byText.data.hits[0].line), `line: ${byText.data.hits[0].line}`);
  const byTag = await call({ op: 'search', query: 'paint' });
  assert(byTag.data.count >= 1, 'no hit for a tag');
});

await check('a search that finds nothing says so, and offers nothing in its place', async () => {
  const env = await call({ op: 'search', query: 'zeppelin' });
  assert(env.error?.code === 'NOTHING_MATCHES', `${env.error?.code || env.status}`);
  assert(!env.data, 'something was offered anyway');
});

await check('an archived note leaves the search and comes back only when asked for', async () => {
  const keptTwo = await write({ op: 'add', text: 'The cartons can be sold at fifteen a piece.', tags: ['idea'] });
  const id = keptTwo.data.note.id;
  const archived = await write({ op: 'archive', id, reason: 'sold them' });
  assert(archived.status === 'ok', `${archived.status} ${archived.error?.message || ''}`);
  const gone = await call({ op: 'search', query: 'cartons' });
  assert(gone.error?.code === 'NOTHING_MATCHES', 'the archived note still shows in the search');
  const asked = await call({ op: 'search', query: 'cartons', include_archived: true });
  assert(asked.status === 'ok' && asked.data.count === 1, 'the archived note is not reachable');
  const again = await write({ op: 'archive', id });
  assert(again.error?.code === 'ALREADY_ARCHIVED', `${again.error?.code || again.status}`);
  assert(all('SELECT id FROM evd_notes WHERE id = ?', id).length === 1, 'the row was deleted');
});

await check('a note is changed, stamped, and a missing id is named', async () => {
  const env = await write({ op: 'update', id: kept.id, text: 'The landlord said the wiring is done on the 21st.', pinned: true });
  assert(env.status === 'ok', `${env.status} ${env.error?.message || ''}`);
  assert(env.data.note.text.includes('21st'), 'the text did not change');
  assert(env.data.note.updated_at, 'no updated_at');
  assert(env.data.note.pinned === true, 'not pinned');
  const missing = await write({ op: 'update', id: 'note_nope', text: 'x' });
  assert(missing.error?.code === 'NO_SUCH_NOTE', `${missing.error?.code || missing.status}`);
});

await check('a range is handed to the document maker as a payload, and no file is written here', async () => {
  const before = count();
  const env = await call({ op: 'sheet', tag: 'paint' });
  assert(env.status === 'ok', `${env.status} ${env.error?.message || ''}`);
  const payload = env.data.document_payload;
  assert(payload.title === 'Notes: paint', `title: ${payload.title}`);
  assert(payload.blocks.length >= 1, 'no blocks');
  assert(payload.blocks.every((b) => b.type === 'paragraph'), 'a block was invented');
  assert(count() === before, 'the sheet wrote to the book');
});

await check('two books do not see each other\'s notes', async () => {
  const a = await withAccount('fixture-a', () => write({ op: 'add', text: 'Only in book A.' }));
  assert(a.status === 'ok', `${a.status} ${a.error?.message || ''}`);
  const inB = await withAccount('fixture-b', async () => {
    const env = await dispatch({ vertical: V, tool: notesTool, args: { op: 'search', query: 'book A' }, grants: G, caller: 'test' });
    return env;
  });
  assert(inB.error?.code === 'NOTHING_MATCHES', `book B saw book A's note: ${JSON.stringify(inB.data || inB.error)}`);
});

await check('nothing here reaches the network', async () => {
  const realFetch = globalThis.fetch;
  globalThis.fetch = async () => { throw new Error('the notes tool made a network call'); };
  try {
    const keptThree = await write({ op: 'add', text: 'Offline note about the meter reading.', tags: ['meter'] });
    assert(keptThree.status === 'ok', `${keptThree.status} ${keptThree.error?.message || ''}`);
    const found = await call({ op: 'search', query: 'meter' });
    assert(found.status === 'ok' && found.data.count >= 1, 'search failed offline');
    const sheet = await call({ op: 'sheet', tag: 'meter' });
    assert(sheet.status === 'ok', 'the sheet failed offline');
    await write({ op: 'archive', id: keptThree.data.note.id });
  } finally {
    globalThis.fetch = realFetch;
  }
});

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
