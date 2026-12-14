#!/usr/bin/env node
// One search across the whole book.
//
// Holds the tool to the two things that make it safe rather than clever: it reads
// only the areas the key holds, and it returns rows it actually found, each with
// the tool and action that opens it, or says nothing was found and names the areas
// it looked in. It never writes.
//
//   node test/find.mjs

import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const dir = mkdtempSync(join(tmpdir(), 'sangati-find-'));
process.env.SANGATI_DB = join(dir, 'test.db');
process.env.SANGATI_OUTBOX = join(dir, 'outbox');
process.env.SANGATI_LOG_DIR = join(dir, 'logs');
process.env.SANGATI_ROOT = dir;

const { ensureSeeded, all } = await import('../src/shared/db.mjs');
const { dispatch } = await import('../src/shared/registry.mjs');
const { VERTICALS, VERTICALS_BY_ID } = await import('../src/shared/verticals.mjs');
const { ScopeSet } = await import('../src/shared/scopes.mjs');

await ensureSeeded();

let pass = 0;
let fail = 0;
async function check(name, fn) {
  try { await fn(); pass += 1; console.log(`  ok    ${name}`); }
  catch (err) { fail += 1; console.log(`  FAIL  ${name} -> ${err.message}`); }
}
function assert(cond, msg) { if (!cond) throw new Error(msg); }

const ALL = new ScopeSet(VERTICALS.flatMap((v) => [`${v.id}:R`, `${v.id}:D`, `${v.id}:A`]));
const findIn = (area, grants = ALL) => {
  const V = VERTICALS_BY_ID[area];
  return dispatch({ vertical: V, tool: V.tools.find((t) => t.name === 'find'), args: { op: 'search', ...{} }, grants, caller: 'test' });
};
const search = (area, args, grants = ALL) => {
  const V = VERTICALS_BY_ID[area];
  return dispatch({ vertical: V, tool: V.tools.find((t) => t.name === 'find'), args: { op: 'search', ...args }, grants, caller: 'test' });
};

console.log('one search across the book');

await check('every area carries the search, and it only reads', () => {
  for (const v of VERTICALS) {
    const t = v.tools.find((x) => x.name === 'find');
    assert(t, `${v.id} has no find tool`);
    assert(t.scope === 'R', `${v.id}/find is ${t.scope}, not R`);
    assert(t.built === 'real', `${v.id}/find is not built`);
  }
});

await check('a customer found from another area names the area and the action that opens it', async () => {
  const env = await search('time', { query: 'Ramesh Yadav' });
  assert(env.status === 'ok', `${env.status} ${env.error?.message || ''}`);
  const hit = env.data.hits.find((h) => h.what === 'a customer');
  assert(hit, `no customer hit: ${JSON.stringify(env.data.hits.slice(0, 3))}`);
  assert(hit.area === 'business', `hit came from ${hit.area}`);
  assert(hit.open_with.tool === 'customers' && hit.open_with.op === 'history', JSON.stringify(hit.open_with));
  const row = all('SELECT id FROM biz_customers WHERE id = ?', hit.id);
  assert(row.length === 1, 'the hit names a row that is not there');
});

await check('the same search reaches more than one area at once', async () => {
  const env = await search('business', { query: 'electricity' });
  assert(env.status === 'ok', `${env.status} ${env.error?.message || ''}`);
  const areas = new Set(env.data.hits.map((h) => h.area));
  assert(areas.size >= 1, 'nothing found');
  assert(env.data.areas_searched.length === 7, `searched ${env.data.areas_searched.join(',')}`);
});

await check('a key that holds only one area searches only that area', async () => {
  const financeOnly = new ScopeSet(['finance:R']);
  const env = await search('finance', { query: 'Ramesh Yadav' }, financeOnly);
  assert(env.error?.code === 'NOTHING_FOUND', `${env.error?.code || env.status}`);
  const ok = await search('finance', { query: 'Airtel' }, financeOnly);
  assert(ok.status === 'ok', `${ok.status} ${ok.error?.message || ''}`);
  assert(ok.data.areas_searched.join(',') === 'finance', `searched ${ok.data.areas_searched.join(',')}`);
  assert(ok.data.hits.every((h) => h.area === 'finance'), 'a hit came from an area the key does not hold');
});

await check('an area the key does not hold is refused by name, not searched quietly', async () => {
  const financeOnly = new ScopeSet(['finance:R']);
  const env = await search('finance', { query: 'Airtel', areas: ['finance', 'health'] }, financeOnly);
  assert(env.status === 'ok', `${env.status} ${env.error?.message || ''}`);
  assert(env.data.areas_refused.join(',') === 'health', `refused: ${env.data.areas_refused.join(',')}`);
  assert(env.data.hits.every((h) => h.area === 'finance'), 'it searched health anyway');
});

await check('a key with no readable area is refused at the door, not answered with an empty list', async () => {
  const none = new ScopeSet([]);
  const env = await search('finance', { query: 'Airtel' }, none);
  assert(env.error?.code === 'SCOPE_DENIED', `${env.error?.code || env.status}`);
  assert(/finance:R/.test(env.error.message), `message: ${env.error.message}`);
});

await check('nothing found says so, and names the areas it looked in', async () => {
  const env = await search('everyday', { query: 'zeppelin' });
  assert(env.error?.code === 'NOTHING_FOUND', `${env.error?.code || env.status}`);
  assert(/business/.test(env.error.message), `message: ${env.error.message}`);
});

await check('an empty query and seven words are both refused before any read', async () => {
  const empty = await search('everyday', { query: '   ' });
  assert(empty.error?.code === 'NOTHING_TO_SEARCH', `${empty.error?.code || empty.status}`);
  const many = await search('everyday', { query: 'a b c d e f g' });
  assert(many.error?.code === 'TOO_MANY_WORDS', `${many.error?.code || many.status}`);
});

await check('a search writes nothing at all', async () => {
  const before = ['biz_customers', 'fin_bills', 'evd_documents', 'ppl_people', 'tim_tasks']
    .map((t) => all(`SELECT count(*) c FROM ${t}`)[0].c).join(',');
  await search('everyday', { query: 'Airtel' });
  const after = ['biz_customers', 'fin_bills', 'evd_documents', 'ppl_people', 'tim_tasks']
    .map((t) => all(`SELECT count(*) c FROM ${t}`)[0].c).join(',');
  assert(before === after, `the book changed: ${before} -> ${after}`);
});

await check('a limit is respected and says when there was more', async () => {
  const env = await search('business', { query: 'a', limit: 2 });
  if (env.status !== 'ok') { assert(env.error?.code === 'NOTHING_FOUND', `unexpected ${env.error?.code}`); return; }
  assert(env.data.hits.length <= 2, `${env.data.hits.length} hits for a limit of 2`);
  if (env.data.more) assert(/more row/.test(env.data.more), `more: ${env.data.more}`);
});

await check('a note kept in the book is findable from another area', async () => {
  const everyday = VERTICALS_BY_ID.everyday;
  const notes = everyday.tools.find((t) => t.name === 'notes');
  const added = await dispatch({ vertical: everyday, tool: notes, args: { op: 'add', text: 'The plumber Ramesh fixed the tank on the roof.', tags: ['house'] }, grants: ALL, caller: 'test' });
  assert(added.status === 'ok', `${added.status} ${added.error?.message || ''}`);
  const env = await search('finance', { query: 'plumber' });
  assert(env.status === 'ok', `${env.status} ${env.error?.message || ''}`);
  const hit = env.data.hits.find((h) => h.what === 'a note');
  assert(hit, 'the note was not found from finance');
  assert(hit.open_with.tool === 'notes' && hit.open_with.op === 'search', JSON.stringify(hit.open_with));
});

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
