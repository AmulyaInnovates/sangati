#!/usr/bin/env node
// The deployed filesystem is not the one the suite runs on.
//
// A Vercel function runs from a read-only root. Writing next to the code throws
// ENOENT, and the first version of the document builders did exactly that: green
// locally, dead in production, and the owner's yes was spent before the failure.
//
// So this file points the scratch directory at a path that cannot be written, the
// way a deployed function's own directory cannot be, and holds every document
// builder to two promises:
//
//   - it refuses cleanly, with a code, before the yes, and the approval stays
//     pending rather than being consumed;
//   - nothing it answers contains a machine path (/var, /home, /Users, /tmp).
//
//   node test/doc-sink.mjs

import { mkdtempSync, writeFileSync, readFileSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const dir = mkdtempSync(join(tmpdir(), 'sangati-sink-'));
process.env.SANGATI_DB = join(dir, 'test.db');
process.env.SANGATI_OUTBOX = join(dir, 'outbox');
process.env.SANGATI_LOG_DIR = join(dir, 'logs');
process.env.SANGATI_ROOT = dir;
// A file where a directory has to be: every mkdir under it fails at once with
// ENOTDIR, which is the same class of failure as a read-only root and does not
// depend on the machine. (Pointing this at /proc hangs on some kernels, so it is
// not used.)
const blocked = join(dir, 'not-a-directory');
writeFileSync(blocked, 'this is a file, not a directory');
process.env.SANGATI_DOC_DIR = join(blocked, 'documents');

const { ensureSeeded } = await import('../src/shared/db.mjs');
const { dispatch } = await import('../src/shared/registry.mjs');
const { VERTICALS_BY_ID } = await import('../src/shared/verticals.mjs');
const { ScopeSet } = await import('../src/shared/scopes.mjs');
const approvals = await import('../src/shared/approval.mjs');

await ensureSeeded();

let pass = 0;
let fail = 0;
function check(name, fn) {
  try { fn(); pass += 1; console.log(`  ok    ${name}`); }
  catch (err) { fail += 1; console.log(`  FAIL  ${name} -> ${err.message}`); }
}
function assert(cond, msg) { if (!cond) throw new Error(msg || 'assertion failed'); }

const MACHINE_PATH = /\/(var|home|Users|private|opt|srv|tmp)\/|\/proc\//;
const asText = (env) => JSON.stringify(env || {});

// Every document builder in the tree, with arguments that would otherwise work.
const CALLS = [
  ['education', 'papers', { op: 'make', subject: 'Physics' }],
  ['education', 'papers', { op: 'key', paper_id: 'pap_1' }],
  ['education', 'syllabus', { op: 'revise', subject: 'Physics', exam_on: '2027-01-10' }],
  ['education', 'exams', { op: 'marksheet', subject: 'Physics' }],
  ['everyday', 'forms', { op: 'fill', form_title: 'Bank form', fields: ['Full name', 'Phone'] }],
  ['everyday', 'letters', { op: 'merge', template: 'Dear {name}', audience: 'all' }],
  ['everyday', 'documents', { op: 'make', title: 'A note', blocks: [{ type: 'paragraph', text: 'Something to set.' }] }],
  ['business', 'documents', { op: 'statement' }],
];

const refused = [];
const leaked = [];
const spent = [];

for (const [area, toolName, args] of CALLS) {
  const vertical = VERTICALS_BY_ID[area];
  const tool = vertical.tools.find((t) => t.name === toolName);
  const grants = new ScopeSet([`${area}:R`, `${area}:D`, `${area}:A`]);
  let env;
  try {
    env = await dispatch({ vertical, tool, args, grants, caller: 'test' });
  } catch (err) {
    refused.push(`${area}/${toolName}:${args.op} threw ${err && err.message}`);
    continue;
  }
  const label = `${area}/${toolName}:${args.op}`;
  if (MACHINE_PATH.test(asText(env))) leaked.push(`${label}: ${asText(env).slice(0, 160)}`);

  if (env.status === 'approval_required') {
    // A yes was asked for where no document can be made: the approval is spent on
    // nothing, which is the bug this file exists for.
    approvals.decide(env.approval.id, 'approved', { by: 'owner', via: 'page' });
    const after = await dispatch({ vertical, tool, args: { ...args, approval_token: env.approval.id }, grants, caller: 'test' });
    if (MACHINE_PATH.test(asText(after))) leaked.push(`${label} after the yes: ${asText(after).slice(0, 160)}`);
    if (after.status === 'ok') continue; // it made the file some other way: fine
    spent.push(`${label} asked for a yes, then refused with ${after.error && after.error.code}: ${String(after.error && after.error.message).slice(0, 100)}`);
    continue;
  }

  // Not an approval: it must be a clean refusal with a code, not an ENOENT.
  if (!env.error) continue;
  if (env.error.code === 'INTERNAL') refused.push(`${label} answered INTERNAL: ${String(env.error.message).slice(0, 100)}`);
  if (/ENOENT|EACCES|EPERM|EROFS/.test(String(env.error.message))) {
    refused.push(`${label} leaked a filesystem error: ${String(env.error.message).slice(0, 100)}`);
  }
}

console.log('\nwith the scratch directory unwritable, like a deployed function\'s root');

check('no document builder spends a yes on a build that cannot happen', () => {
  if (spent.length) throw new Error(`${spent.length}: ${spent.slice(0, 4).join(' | ')}`);
});

check('no document builder answers with a filesystem error or INTERNAL', () => {
  if (refused.length) throw new Error(`${refused.length}: ${refused.slice(0, 4).join(' | ')}`);
});

check('no answer carries a machine path', () => {
  if (leaked.length) throw new Error(`${leaked.length}: ${leaked.slice(0, 4).join(' | ')}`);
});

// And with a writable scratch directory the same calls do work, so the refusal
// above is about the sink and not about the arguments.
process.env.SANGATI_DOC_DIR = join(dir, 'documents');
const okCalls = CALLS.filter(([area, toolName]) => area === 'everyday' && toolName === 'documents');
const made = [];
for (const [area, toolName, args] of okCalls) {
  const vertical = VERTICALS_BY_ID[area];
  const tool = vertical.tools.find((t) => t.name === toolName);
  const grants = new ScopeSet([`${area}:R`, `${area}:D`, `${area}:A`]);
  let env = await dispatch({ vertical, tool, args, grants, caller: 'test' });
  if (env.status === 'approval_required') {
    approvals.decide(env.approval.id, 'approved', { by: 'owner', via: 'page' });
    env = await dispatch({ vertical, tool, args: { ...args, approval_token: env.approval.id }, grants, caller: 'test' });
  }
  made.push({ label: `${area}/${toolName}:${args.op}`, env });
}

check('with somewhere to write, the general maker still makes a real PDF', () => {
  for (const { label, env } of made) {
    assert(env.status === 'ok', `${label}: ${env.error && env.error.code} ${env.error && env.error.message}`);
    const size = env.data && env.data.document && env.data.document.byte_size;
    assert(size > 1000, `${label}: the file is ${size} bytes`);
    assert(!MACHINE_PATH.test(JSON.stringify(env)), `${label} still carries a machine path`);
  }
});

console.log(`\n${pass} passed, ${fail} failed\n`);
process.exit(fail ? 1 : 0);
