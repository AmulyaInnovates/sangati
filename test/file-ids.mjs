#!/usr/bin/env node
// A file that is not on this machine. A buyer's agent cannot hand the hosted
// tools a path on the buyer's laptop, so it uploads the bytes and passes the id
// back. This checks the two ways a file can be named, the refusals, and that the
// tools say in their own schema that an id is allowed.
//
// The live proof of an upload end to end is a shaped call against the deployment
// (see the run that shipped it); this file holds the shape and the refusals in
// the suite, where a change that quietly drops the id support will fail.
//
//   node test/file-ids.mjs

import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const dir = mkdtempSync(join(tmpdir(), 'sangati-refs-'));
process.env.SANGATI_DB = join(dir, 'test.db');
process.env.SANGATI_OUTBOX = join(dir, 'outbox');
process.env.SANGATI_LOG_DIR = join(dir, 'logs');
process.env.SANGATI_ROOT = dir;

const { isFileId, refPath, refName } = await import('../src/shared/file-ref.mjs');
const { VERTICALS_BY_ID } = await import('../src/shared/verticals.mjs');
const { inputJsonSchema } = await import('../src/shared/registry.mjs');

let pass = 0;
let fail = 0;
async function check(name, fn) {
  try { await fn(); pass += 1; console.log(`  ok    ${name}`); }
  catch (err) { fail += 1; console.log(`  FAIL  ${name} -> ${err.message}`); }
}
const assert = (cond, msg) => { if (!cond) throw new Error(msg || 'assertion failed'); };

console.log('\nthe two ways a file is named');

await check('an id is an id, and a path is not', async () => {
  assert(isFileId('f_c6a7eccbc3'), 'a real id was not recognised');
  assert(!isFileId('/tmp/lease.pdf'), 'a path was read as an id');
  assert(!isFileId('lease.pdf'), 'a bare name was read as an id');
  assert(!isFileId(''), 'an empty string was read as an id');
});

await check('a path is handed back as given, with its name', async () => {
  const p = join(dir, 'notes.txt');
  writeFileSync(p, 'hello\n');
  const got = await refPath(p, { account: 'acct' });
  assert(got.path === p, `got ${got.path}`);
  assert(got.name === 'notes.txt', `got ${got.name}`);
  assert(got.from === 'path', got.from);
});

await check('an id with no store behind it refuses in a sentence, and names the way to fix it', async () => {
  let err = null;
  try { await refPath('f_c6a7eccbc3', { account: 'acct' }); } catch (e) { err = e; }
  assert(err, 'an unknown id resolved to a file');
  assert(err.code === 'NO_FILE', `code ${err.code}`);
  assert(/files\/upload/.test(err.message), `the refusal does not say how to put a file there: ${err.message}`);
  assert(/Nothing was made/.test(err.message), 'the refusal does not say nothing happened');
});

await check('an id without a licence behind it is refused, not looked up in some other account', async () => {
  let err = null;
  try { await refPath('f_c6a7eccbc3', { account: null }); } catch (e) { err = e; }
  assert(err, 'an id resolved with no account');
  assert(err.code === 'FILE_ID_NEEDS_KEY', `code ${err.code}`);
});

await check('no file named at all refuses, rather than reading the current directory', async () => {
  let err = null;
  try { await refPath('', { account: 'acct' }); } catch (e) { err = e; }
  assert(err && err.code === 'NO_FILE', `code ${err && err.code}`);
});

await check('a name for the owner comes back for either kind', async () => {
  const p = join(dir, 'receipt.pdf');
  writeFileSync(p, '%PDF-1.4\n');
  assert(await refName(p) === 'receipt.pdf', 'a path did not give its own name');
});

// The published schema is how an agent learns what it may send. A path field that
// does not mention the upload endpoint is a field a buyer's agent will not think
// to use, so the schema is what this checks, not the comment beside it.
const published = (tool) => {
  const schema = inputJsonSchema(tool);
  return (schema && (schema.properties || schema.input && schema.input.properties)) || {};
};
const described = (field) => /files\/upload|file id/i.test(String((field && field.description) || ''));

await check('every file job says an id is allowed, not only a path', async () => {
  const files = VERTICALS_BY_ID.everyday.tools.find((t) => t.name === 'files');
  const fields = published(files);
  const pathFields = Object.entries(fields).filter(([k]) => k === 'path' || k === 'paths');
  assert(pathFields.length >= 2, `found ${pathFields.length} path field(s)`);
  for (const [k, field] of pathFields) {
    assert(described(field), `files.${k} does not mention a file id`);
  }
});

await check('the health record and the document filer say it too', async () => {
  const health = VERTICALS_BY_ID.health.tools.find((t) => t.name === 'records');
  assert(health, 'records is missing');
  assert(described(published(health).file_path), 'records (op file) does not mention a file id');
  const docs = VERTICALS_BY_ID.everyday.tools.find((t) => t.name === 'documents');
  assert(described(published(docs).file_path), 'documents (op file) does not mention a file id');
});

// The inputs that take a file outside the file jobs: the syllabus and the past
// paper, the bank statement, the bill, and an image inside a made document. Each
// has to say in its own schema that an id is allowed, or a buyer's agent will not
// know to send one.
await check('the other file inputs say an id is allowed too', async () => {
  const eduSyllabus = VERTICALS_BY_ID.education.tools.find((t) => t.name === 'syllabus');
  const eduPapers = VERTICALS_BY_ID.education.tools.find((t) => t.name === 'papers');
  const finance = VERTICALS_BY_ID.finance.tools.find((t) => t.name === 'books');
  const bills = VERTICALS_BY_ID.everyday.tools.find((t) => t.name === 'bills');
  for (const [label, tool, field] of [
    ['education.syllabus', eduSyllabus, 'path'],
    ['education.papers', eduPapers, 'path'],
    ['finance.books', finance, 'statement_path'],
    ['everyday.bills', bills, 'path'],
  ]) {
    assert(tool, `${label} is missing`);
    const fields = published(tool);
    assert(described(fields[field]), `${label}.${field} does not mention a file id`);
  }
});

await check('a syllabus named by an id is looked up, not read as a path', async () => {
  const { dispatch } = await import('../src/shared/registry.mjs');
  const { ScopeSet } = await import('../src/shared/scopes.mjs');
  const { ensureSeeded } = await import('../src/shared/db.mjs');
  process.env.SANGATI_DB = join(dir, 'ids.db');
  await ensureSeeded();
  const V = VERTICALS_BY_ID.education;
  const tool = V.tools.find((t) => t.name === 'syllabus');
  const env = await dispatch({
    vertical: V, tool, args: { op: 'add', subject: 'Physics', path: 'f_0000000000' },
    grants: new ScopeSet(['education:R', 'education:D', 'education:A']), caller: 'test',
  });
  assert(env.error, 'a made-up file id was read as a path');
  assert(env.error.code === 'NO_FILE', `code ${env.error.code}`);
  assert(/files\/upload/.test(env.error.message), `the refusal does not name the upload route: ${env.error.message}`);
});

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
