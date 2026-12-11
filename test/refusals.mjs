#!/usr/bin/env node
// A refusal that teaches the caller an op which is not published is worse than a
// bare code: it sends the caller to a door that is not there. This walks every
// string in the tree for "<tool> (op <name>)" and holds it to the catalogue.
//
//   node test/refusals.mjs

import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';

const { VERTICALS_BY_ID } = await import('../src/shared/verticals.mjs');

let pass = 0;
let fail = 0;
async function check(name, fn) {
  try { await fn(); pass += 1; console.log(`  ok    ${name}`); }
  catch (err) { fail += 1; console.log(`  FAIL  ${name} -> ${err.message}`); }
}
function assert(cond, msg) { if (!cond) throw new Error(msg); }

const ROOT = new URL('..', import.meta.url).pathname;
function walk(dir, out = []) {
  for (const entry of readdirSync(dir)) {
    const p = join(dir, entry);
    if (statSync(p).isDirectory()) walk(p, out);
    else if (p.endsWith('.mjs')) out.push(p);
  }
  return out;
}
const files = [...walk(join(ROOT, 'src', 'verticals')), ...walk(join(ROOT, 'src', 'shared'))];

const opsByArea = new Map();
for (const [id, v] of Object.entries(VERTICALS_BY_ID)) {
  const tools = new Map();
  for (const t of v.tools) tools.set(t.name, new Set(t.ops.map((o) => (typeof o === 'string' ? o : o.name))));
  opsByArea.set(id, tools);
}
const allOps = new Set();
for (const tools of opsByArea.values()) for (const ops of tools.values()) for (const o of ops) allOps.add(o);

const refusals = [];
for (const file of files) {
  const text = readFileSync(file, 'utf8');
  const area = (relative(join(ROOT, 'src', 'verticals'), file).split('/')[0] || '').replace(/\.mjs$/, '');
  const inArea = opsByArea.get(area) || null;
  const literals = text.match(/'(?:[^'\\]|\\.)*'|"(?:[^"\\]|\\.)*"|`(?:[^`\\]|\\.)*`/g) || [];
  for (const lit of literals) {
    for (const m of lit.matchAll(/([a-z][a-z_]*)?\s*\(op ([a-z][a-z_]*)\)/g)) {
      refusals.push({ file: relative(ROOT, file), tool: m[1] || null, op: m[2], literal: lit.slice(0, 140) });
    }
  }
}

await check('every "(tool (op name))" in the tree names an op that is published', async () => {
  const bad = [];
  for (const r of refusals) {
    const tools = r.file.includes('/verticals/') ? opsByArea.get(r.file.split('/')[1]) || null : null;
    if (r.tool && tools && tools.has(r.tool)) {
      if (!tools.get(r.tool).has(r.op)) bad.push(`${r.file}: ${r.tool} has no op ${r.op} (${r.literal})`);
      continue;
    }
    if (r.tool && !allOps.has(r.op)) bad.push(`${r.file}: no tool anywhere has op ${r.op} (${r.literal})`);
    if (!r.tool && !allOps.has(r.op)) bad.push(`${r.file}: no tool anywhere has op ${r.op} (${r.literal})`);
  }
  assert(bad.length === 0, bad.join(' | '));
});

await check('the medicines refusal now names an op that exists', async () => {
  const text = readFileSync(join(ROOT, 'src', 'verticals', 'health', 'store.mjs'), 'utf8');
  const line = text.split('\n').find((l) => /Add the medicine first with medicines \(op add\)/.test(l));
  assert(line, 'the medicines refusal no longer points at medicines (op add)');
  assert(opsByArea.get('health').get('medicines').has('add'), 'medicines has no add op to point at');
});

console.log(`\n${pass} passed, ${fail} failed  (${refusals.length} refusals read)\n`);
process.exit(fail ? 1 : 0);
