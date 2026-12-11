#!/usr/bin/env node
// Every op answers with a code, and never with INTERNAL.
//
// A missing import once turned a designed refusal ("no medicines on file") into
// INTERNAL with the raw JavaScript message attached, which leaks the fault and
// tells a caller nothing. This walks every tool and every op in the tree with an
// empty body and holds each answer to three rules:
//
//   - the code is not INTERNAL;
//   - an error has a code shaped like a code, and a sentence, not a stack;
//   - the number of ops walked equals the catalogue's action count, so an op
//     cannot be added without being walked.
//
//   node test/ops.mjs

import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const dir = mkdtempSync(join(tmpdir(), 'sangati-ops-'));
process.env.SANGATI_DB = join(dir, 'test.db');
process.env.SANGATI_OUTBOX = join(dir, 'outbox');
process.env.SANGATI_LOG_DIR = join(dir, 'logs');
process.env.SANGATI_ROOT = dir;

const { ensureSeeded } = await import('../src/shared/db.mjs');
const { dispatch } = await import('../src/shared/registry.mjs');
const { VERTICALS } = await import('../src/shared/verticals.mjs');
const { TOTAL_ACTIONS } = await import('../src/shared/catalogue.mjs');
const { ScopeSet } = await import('../src/shared/scopes.mjs');
const approvals = await import('../src/shared/approval.mjs');

await ensureSeeded();

let pass = 0;
let fail = 0;
function check(name, fn) {
  try { fn(); pass += 1; console.log(`  ok    ${name}`); }
  catch (err) { fail += 1; console.log(`  FAIL  ${name} -> ${err.message}`); }
}

const CODE = /^[A-Z][A-Z0-9_]*$/;
const walked = [];
const problems = [];

for (const vertical of VERTICALS) {
  const grants = new ScopeSet([`${vertical.id}:R`, `${vertical.id}:D`, `${vertical.id}:A`]);
  for (const tool of vertical.tools) {
    for (const op of tool.ops) {
      walked.push(`${vertical.id}/${tool.name}:${op}`);
      let env;
      try {
        env = await dispatch({ vertical, tool, args: { op }, grants, caller: 'test' });
      } catch (err) {
        problems.push(`${vertical.id}/${tool.name}:${op} threw ${err && err.message}`);
        continue;
      }
      const err = env && env.error;
      if (!err) continue;
      if (err.code === 'INTERNAL') problems.push(`${vertical.id}/${tool.name}:${op} answered INTERNAL: ${err.message}`);
      else if (!CODE.test(String(err.code || ''))) problems.push(`${vertical.id}/${tool.name}:${op} has no usable code: ${err.code}`);
      if (!err.message || String(err.message).length < 8) problems.push(`${vertical.id}/${tool.name}:${op} has no sentence`);
      // A caller never sees the machine's own paths: an ENOENT naming /var/task
      // tells a buyer nothing and tells an attacker where the code lives.
      if (/\/(var|home|Users|private|opt|srv)\/|[A-Za-z]:\\\\/.test(String(err.message))) {
        problems.push(`${vertical.id}/${tool.name}:${op} leaks a machine path: ${String(err.message).slice(0, 80)}`);
      }
      if (/ENOENT|EACCES|EROFS/.test(String(err.message))) {
        problems.push(`${vertical.id}/${tool.name}:${op} leaks a filesystem error: ${String(err.message).slice(0, 80)}`);
      }
      if (/is not defined|Cannot read propert|undefined is not/.test(String(err.message))) {
        problems.push(`${vertical.id}/${tool.name}:${op} leaks a JavaScript fault: ${err.message}`);
      }
    }
  }
}

console.log('every op, with an empty body');

check('every op in the tree was walked, and that is all of them', () => {
  if (walked.length !== TOTAL_ACTIONS) throw new Error(`walked ${walked.length} ops, the catalogue counts ${TOTAL_ACTIONS}`);
});

check('no op answers INTERNAL, and every refusal carries a code and a sentence', () => {
  if (problems.length) throw new Error(`${problems.length}: ${problems.slice(0, 6).join(' | ')}`);
});

// ---- a yes is never spent on a call that cannot run ------------------------
//
// An act tool that mints its approval before it looks at what it was given asks
// the owner to approve something that then refuses: the yes is gone and nothing
// was written. So for every op, a call that is missing most of what it needs is
// made twice: once as given, and once after the owner says yes to whatever it
// asked. The second call has to do the work. If it refuses, the first call asked
// for a yes it could never use.

const CANDIDATES = ['test', 'A test value', 1, 10, true, [], {}, '2026-01-01'];

function shapeOf(tool) {
  const input = tool.input;
  if (!input) return {};
  if (typeof input.parse === 'function') return input.shape || {};
  return input;
}

// A value this field will take, or null when none of the plain candidates fit.
function valueFor(field) {
  for (const c of CANDIDATES) {
    try { if (field.safeParse(c).success) return c; } catch { /* a field that cannot parse */ }
  }
  return null;
}

function thinArgs(tool, op) {
  const shape = shapeOf(tool);
  const required = Object.entries(shape).filter(([k, f]) => k !== 'op' && f && typeof f.safeParse === 'function' && f.safeParse(undefined).success === false);
  for (const [k, f] of required) {
    const v = valueFor(f);
    if (v !== null) return { op, [k]: v };
  }
  return { op };
}

const wasted = [];
let asked = 0;
let followed = 0;

for (const vertical of VERTICALS) {
  const grants = new ScopeSet([`${vertical.id}:R`, `${vertical.id}:D`, `${vertical.id}:A`]);
  for (const tool of vertical.tools) {
    for (const op of tool.ops) {
      const args = thinArgs(tool, op);
      let env;
      try { env = await dispatch({ vertical, tool, args, grants, caller: 'test' }); } catch (err) { continue; }
      if (!env || !env.error || env.error.code !== 'APPROVAL_REQUIRED') continue;
      const id = env.approval && env.approval.id;
      if (!id) { wasted.push(`${vertical.id}/${tool.name}:${op} asked with no approval id`); continue; }
      asked += 1;
      approvals.decide(id, 'approved', { by: 'owner', via: 'page' });
      let after;
      try { after = await dispatch({ vertical, tool, args: { ...args, approval_token: id }, grants, caller: 'test' }); } catch (err) {
        wasted.push(`${vertical.id}/${tool.name}:${op} threw after the yes: ${err && err.message}`);
        continue;
      }
      followed += 1;
      if (after && after.error) {
        wasted.push(`${vertical.id}/${tool.name}:${op} asked for a yes, then refused with ${after.error.code} after it: ${String(after.error.message).slice(0, 90)}`);
      }
    }
  }
}

console.log(`\na yes is only asked for a call that can run (${asked} asked, ${followed} followed through)`);

check('no op asks for a yes it cannot use', () => {
  if (wasted.length) throw new Error(`${wasted.length}: ${wasted.slice(0, 40).join(' | ')}`);
});

// ---- the same rule with the fields filled in -------------------------------
//
// An empty body never reaches the gate: the schema refuses it first. A client
// sends something, so this walk fills every field a plain value will parse into
// (leaving out anything that names a recipient, so a test never sends), asks, and
// follows the yes through. Any op that asks and then refuses is asking for a yes
// it could never use.

const SKIP_FIELDS = /^(to|phone|email|address|channel|from|text|path|body|words|note|notes|blocks|items|content|base64|photo_path|file)$/i;

function filledArgs(tool, op) {
  const shape = shapeOf(tool);
  const args = { op };
  for (const [k, f] of Object.entries(shape)) {
    if (k === 'op' || SKIP_FIELDS.test(k) || !f || typeof f.safeParse !== 'function') continue;
    const v = valueFor(f);
    if (v !== null) args[k] = v;
  }
  return args;
}

const wastedFilled = [];
let askedFilled = 0;

for (const vertical of VERTICALS) {
  const grants = new ScopeSet([`${vertical.id}:R`, `${vertical.id}:D`, `${vertical.id}:A`]);
  for (const tool of vertical.tools) {
    for (const op of tool.ops) {
      const args = filledArgs(tool, op);
      let env;
      try { env = await dispatch({ vertical, tool, args, grants, caller: 'test' }); } catch (err) { continue; }
      if (!env || !env.error || env.error.code !== 'APPROVAL_REQUIRED') continue;
      askedFilled += 1;
      const id = env.approval && env.approval.id;
      approvals.decide(id, 'approved', { by: 'owner', via: 'page' });
      let after;
      try { after = await dispatch({ vertical, tool, args: { ...args, approval_token: id }, grants, caller: 'test' }); } catch (err) {
        wastedFilled.push(`${vertical.id}/${tool.name}:${op} threw after the yes: ${err && err.message}`);
        continue;
      }
      if (after && after.error) {
        wastedFilled.push(`${vertical.id}/${tool.name}:${op} asked for a yes, then refused with ${after.error.code}: ${String(after.error.message).slice(0, 90)}`);
      }
    }
  }
}

console.log(`\nwith the fields filled in (${askedFilled} asked)`);

check('no op asks for a yes it cannot use, with its fields filled in', () => {
  if (wastedFilled.length) throw new Error(`${wastedFilled.length}: ${wastedFilled.slice(0, 8).join(' | ')}`);
});

console.log(`\n${pass} passed, ${fail} failed\n`);
process.exit(fail ? 1 : 0);
