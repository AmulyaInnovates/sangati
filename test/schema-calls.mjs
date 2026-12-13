#!/usr/bin/env node
// A schema a caller can follow without guessing.
//
// The published schema is the contract: a host reads it and sends a call built
// from it. If the schema is loose, the caller sends strings where the handler
// wants objects and gets "expected object, received string at questions[0]" — the
// schema's fault, not theirs.
//
// So this builds a minimal valid call for every action from the published schema
// alone (types, items, required, enums, minimums) and holds the handler to it: the
// call must pass validation. What it does next is its own business — NO_SUBJECT,
// NOTHING_TO_MAKE and a yes are all fine — but BAD_ARGUMENTS on a call built from
// the schema is the failure this file exists for.
//
//   node test/schema-calls.mjs

import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const dir = mkdtempSync(join(tmpdir(), 'sangati-schema-'));
process.env.SANGATI_DB = join(dir, 'test.db');
process.env.SANGATI_OUTBOX = join(dir, 'outbox');
process.env.SANGATI_LOG_DIR = join(dir, 'logs');
process.env.SANGATI_ROOT = dir;
process.env.SANGATI_DOC_DIR = join(dir, 'documents');

const { ensureSeeded } = await import('../src/shared/db.mjs');
const { dispatch, inputJsonSchema } = await import('../src/shared/registry.mjs');
const { VERTICALS } = await import('../src/shared/verticals.mjs');
const { ScopeSet } = await import('../src/shared/scopes.mjs');

await ensureSeeded();

let pass = 0;
let fail = 0;
function check(name, fn) {
  try { fn(); pass += 1; console.log(`  ok    ${name}`); }
  catch (err) { fail += 1; console.log(`  FAIL  ${name} -> ${err.message}`); }
}
function assert(cond, msg) { if (!cond) throw new Error(msg || 'assertion failed'); }

// One value for one JSON Schema node, using only what the schema says.
function valueFor(node, depth = 0) {
  if (!node || typeof node !== 'object') return 'x';
  if (Array.isArray(node.enum) && node.enum.length) return node.enum[0];
  const type = Array.isArray(node.type) ? node.type[0] : node.type;
  if (type === 'string') {
    if (node.format === 'date' || /YYYY-MM-DD/.test(String(node.description || ''))) return '2026-12-20';
    if (node.pattern === '^\\d{2}$') return '06';
    if (node.format === 'email') return 'someone@example.com';
    if (node.format === 'uri' || node.format === 'url') return 'https://example.com/';
    // A schema that sets a minimum length is part of the contract too: a call
    // built from it has to be long enough to pass, or the walk tests nothing.
    const min = Number(node.minLength || 1);
    return 'x'.repeat(Math.max(1, Math.min(min, 40)));
  }
  if (type === 'integer' || type === 'number') return Math.max(node.minimum ?? 1, 1);
  if (type === 'boolean') return true;
  if (type === 'array') {
    if (depth > 3) return [];
    const item = node.items ? valueFor(node.items, depth + 1) : 'x';
    return [item];
  }
  if (type === 'object') {
    if (depth > 3) return {};
    const out = {};
    for (const key of node.required || []) out[key] = valueFor((node.properties || {})[key], depth + 1);
    return out;
  }
  return 'x';
}

// The call a caller would build from the published schema for one action.
function callFromSchema(schema, op) {
  const required = (schema['x-required-per-op'] && schema['x-required-per-op'][op]) || schema.required || [];
  const args = {};
  if ((schema.properties || {}).op) args.op = op;
  // An action that needs one of two ids says so; a client reading the schema
  // fills the first of the group, which is a call that runs.
  for (const group of ((schema['x-one-of-per-op'] || {})[op] || [])) {
    const field = group.find((f) => (schema.properties || {})[f]);
    if (field) args[field] = valueFor((schema.properties || {})[field]);
  }
  for (const field of required) {
    if (field === 'sub_op') {
      const sub = subOpFor(schema, op);
      if (sub) args.sub_op = sub;
      continue;
    }
    const node = (schema.properties || {})[field];
    if (node) args[field] = valueFor(node);
  }
  return args;
}

// The schema names the sub-ops each action takes ("google_write: gmail_send, ...").
function subOpFor(schema, op) {
  const node = (schema.properties || {}).sub_op;
  const text = String(node && node.description || '');
  const mine = new RegExp(`${op}: ([a-z0-9_, ]+)`, 'i').exec(text);
  if (mine) return mine[1].split(',')[0].trim();
  const any = /one of: ([a-z0-9_, ]+)/i.exec(text);
  return any ? any[1].split(',')[0].trim() : null;
}

const bad = [];
const internal = [];
let walked = 0;
let accepted = 0;

for (const vertical of VERTICALS) {
  const grants = new ScopeSet([`${vertical.id}:R`, `${vertical.id}:D`, `${vertical.id}:A`]);
  for (const tool of vertical.tools) {
    const schema = inputJsonSchema(tool);
    if (!schema) { bad.push(`${vertical.id}/${tool.name}: no published schema`); continue; }
    for (const op of tool.ops || [tool.name]) {
      const args = callFromSchema(schema, op);
      walked += 1;
      let env;
      try {
        env = await dispatch({ vertical, tool, args, grants, caller: 'test' });
      } catch (err) {
        bad.push(`${vertical.id}/${tool.name}:${op} threw on a schema-built call: ${err && err.message}`);
        continue;
      }
      const err = env && env.error;
      if (!err) { accepted += 1; continue; }
      if (err.code === 'BAD_ARGUMENTS') {
        bad.push(`${vertical.id}/${tool.name}:${op} refused a call built from its own schema: ${String(err.message).slice(0, 140)}`);
      } else if (err.code === 'INTERNAL') {
        internal.push(`${vertical.id}/${tool.name}:${op}: ${String(err.message).slice(0, 100)}`);
      } else {
        accepted += 1; // a designed refusal is the handler's answer, not the schema's
      }
    }
  }
}

console.log(`\na call built from the published schema (${walked} actions, ${accepted} accepted)`);

check('every action accepts a call built from its own published schema', () => {
  if (bad.length) throw new Error(`${bad.length}: ${bad.slice(0, 6).join(' | ')}`);
});

check('none of them answers INTERNAL', () => {
  if (internal.length) throw new Error(`${internal.length}: ${internal.slice(0, 4).join(' | ')}`);
});

check('the walk reached every action in the tree', async () => {
  const { TOTAL_ACTIONS } = await import('../src/shared/catalogue.mjs');
  if (walked !== TOTAL_ACTIONS) throw new Error(`walked ${walked}, catalogue counts ${TOTAL_ACTIONS}`);
});

// The shapes the tester named, held explicitly: an array of objects has to publish
// its item type and the fields required inside it, or a caller sends strings.
const { VERTICALS_BY_ID } = await import('../src/shared/verticals.mjs');
const shapeOf = (area, tool, field) => {
  const t = VERTICALS_BY_ID[area].tools.find((x) => x.name === tool);
  const s = inputJsonSchema(t);
  return (s.properties || {})[field];
};

console.log('\nthe shapes a caller reads');

check('papers make publishes questions as an array of objects with text required', () => {
  const q = shapeOf('education', 'papers', 'questions');
  assert(q && q.type === 'array', `questions is ${JSON.stringify(q && q.type)}`);
  assert(q.items && q.items.type === 'object', `items is ${JSON.stringify(q.items && q.items.type)}`);
  assert((q.items.required || []).includes('text'), `text is not required: ${JSON.stringify(q.items.required)}`);
  const marks = q.items.properties.marks;
  assert(marks && marks.type === 'integer', 'marks is not an integer');
});

check('papers key publishes answers as an array of objects with answer required', () => {
  const a = shapeOf('education', 'papers', 'answers');
  assert(a.items && a.items.type === 'object', `items is ${JSON.stringify(a.items && a.items.type)}`);
  assert((a.items.required || []).includes('answer'), `answer is not required: ${JSON.stringify(a.items.required)}`);
});

check('forms fill publishes fields as an array of strings', () => {
  const f = shapeOf('everyday', 'forms', 'fields');
  assert(f && f.type === 'array', `fields is ${JSON.stringify(f && f.type)}`);
  assert(f.items && f.items.type === 'string', `items is ${JSON.stringify(f.items && f.items.type)}`);
});

check('forms fill publishes answers as an object of label to value', () => {
  const a = shapeOf('everyday', 'forms', 'answers');
  assert(a && a.type === 'object', `answers is ${JSON.stringify(a && a.type)}`);
});

check('syllabus revise publishes subject and exam_on as required', () => {
  const t = VERTICALS_BY_ID.education.tools.find((x) => x.name === 'syllabus');
  const s = inputJsonSchema(t);
  const req = s['x-required-per-op'].revise || [];
  assert(req.includes('subject') && req.includes('exam_on'), `revise requires ${req.join(', ')}`);
  assert(/YYYY-MM-DD/.test(String(s.properties.exam_on.description || '')), 'exam_on does not say its format');
});

console.log(`\n${pass} passed, ${fail} failed\n`);
process.exit(fail ? 1 : 0);
