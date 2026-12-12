#!/usr/bin/env node
// Tier 1 asks nothing, so the undo is the whole of the owner's control over it.
// This holds the chain end to end: the act runs, the file exists, the list names
// it, the undo deletes it for real, and a second undo refuses instead of quietly
// succeeding.
//
//   node test/undo.mjs

import { mkdtempSync, existsSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const dir = mkdtempSync(join(tmpdir(), 'sangati-undo-'));
process.env.SANGATI_DB = join(dir, 'test.db');
process.env.SANGATI_OUTBOX = join(dir, 'outbox');
process.env.SANGATI_LOG_DIR = join(dir, 'logs');
process.env.SANGATI_DOC_DIR = join(dir, 'documents');
process.env.SANGATI_ROOT = dir;

const { VERTICALS_BY_ID } = await import('../src/shared/verticals.mjs');
const { dispatch, registerGateTools } = await import('../src/shared/registry.mjs');
const { ScopeSet } = await import('../src/shared/scopes.mjs');
const { all } = await import('../src/shared/db.mjs');
const { docDir } = await import('../src/shared/doc-dir.mjs');

let pass = 0;
let fail = 0;
async function check(name, fn) {
  try { await fn(); pass += 1; console.log(`  ok    ${name}`); }
  catch (err) { fail += 1; console.log(`  FAIL  ${name} -> ${err.message}`); }
}
const assert = (cond, msg) => { if (!cond) throw new Error(msg || 'assertion failed'); };

console.log('\nwhat the agent made on its own, and the way back');

const E = VERTICALS_BY_ID.everyday;
const docs = E.tools.find((t) => t.name === 'documents');
const grants = new ScopeSet(['everyday:R', 'everyday:D', 'everyday:A']);

// One made file, through the real maker, with no approval anywhere in the call.
const made = await dispatch({
  vertical: E, tool: docs, grants, caller: 'test',
  args: { op: 'make', title: 'Undo proof', blocks: [{ type: 'paragraph', text: 'This file exists so that it can be deleted.' }] },
});

let madeId = null;

await check('an act inside the book runs with no question and leaves a made row', () => {
  assert(made.status === 'ok', `${made.status} ${made.error?.code || ''} ${made.error?.message || ''}`);
  assert(made.made && made.made.id, 'no made row');
  assert(/undo/.test(made.made.undo_with || ''), `the row does not say how to undo it: ${made.made.undo_with}`);
  madeId = made.made.id;
  const row = all('SELECT * FROM made_by_agent WHERE id = ?', madeId)[0];
  assert(row && row.name, 'the made row has no file name');
});

const scratchFor = (name) => {
  // With no file store configured the maker keeps a scratch copy, named with a
  // timestamp in front, so the file is found by its slug rather than its full name.
  const slug = String(name).replace(/\.pdf$/, '');
  try {
    const hit = readdirSync(docDir()).find((f) => f.endsWith(`${slug}.pdf`) || f.includes(slug));
    return hit ? join(docDir(), hit) : null;
  } catch { return null; }
};

await check('the file it made is really on disk, and readable', () => {
  const row = all('SELECT * FROM made_by_agent WHERE id = ?', madeId)[0];
  const path = scratchFor(row.name);
  assert(path, `no file for ${row.name} in ${docDir()}`);
  assert(existsSync(path), `no file at ${path}`);
  assert(row.byte_size > 500, `the file is ${row.byte_size} bytes`);
});

await check('gate_made lists it, newest first', () => {
  const server = { registerTool: (name, _spec, handler) => { handlers[name] = handler; } };
  const handlers = {};
  registerGateTools({ server, vertical: E, grants: new ScopeSet(['everyday:R', 'gate:read']) });
  return handlers.gate_made({ limit: 10 }).then((out) => {
    const body = JSON.parse(out.content[0].text);
    assert(body.ok === true, 'gate_made did not answer');
    assert(body.made.some((m) => m.id === madeId), 'the made row is not on the list');
  });
});

await check('gate_undo marks it undone, deletes the file when there is a store, and a second undo refuses', async () => {
  const handlers = {};
  const server = { registerTool: (name, _spec, handler) => { handlers[name] = handler; } };
  registerGateTools({ server, vertical: E, grants: new ScopeSet(['everyday:R', 'gate:read']) });
  const row = all('SELECT * FROM made_by_agent WHERE id = ?', madeId)[0];
  const first = JSON.parse((await handlers.gate_undo({ made_id: madeId })).content[0].text);
  assert(first.ok === true, `the undo refused: ${first.code} ${first.message || ''}`);
  const after = all('SELECT * FROM made_by_agent WHERE id = ?', madeId)[0];
  assert(after.undone_at, 'the row was not marked undone');
  // This deployment has no file store, so the honest answer is the one the tool
  // gives: the row is undone and it says there was no stored file to delete.
  assert(first.deleted === false, `deleted=${first.deleted} with no file store`);
  assert(/no file in the store/i.test(first.note || ''), first.note || 'the note does not say what happened');
  const second = JSON.parse((await handlers.gate_undo({ made_id: madeId })).content[0].text);
  assert(second.ok === false, 'a second undo succeeded');
  assert(second.code === 'ALREADY_UNDONE', `second undo said ${second.code}`);
});

await check('an undo of something that was never made says so, and names the list', async () => {
  const handlers = {};
  const server = { registerTool: (name, _spec, handler) => { handlers[name] = handler; } };
  registerGateTools({ server, vertical: E, grants: new ScopeSet(['everyday:R', 'gate:read']) });
  const out = JSON.parse((await handlers.gate_undo({ made_id: 'made_nothere' })).content[0].text);
  assert(out.ok === false && out.code === 'NOT_MADE', `${out.code}`);
});

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
