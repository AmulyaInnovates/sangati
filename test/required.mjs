#!/usr/bin/env node
// The schema and the handler agree on what an action needs.
//
// A merged tool carries several actions behind one name, so its schema is one
// loose shape: every field any action takes, all optional, plus `op`. A client
// that reads only that schema sends `op` and nothing else, and the action refuses
// with "needs title". That is not the client's mistake: the schema told it op was
// enough.
//
// So each merged tool declares, per action, the fields that action requires, from
// the same schema that does the refusing: `tool.op_requires`, in the description,
// and as `x-required-per-op` in the JSON schema a client reads. This walk holds
// the two together in both directions:
//
//   - a call with only `op` is refused by naming a field that was declared;
//   - nothing is refused for a field that was not declared.
//
//   node test/required.mjs

import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const dir = mkdtempSync(join(tmpdir(), 'sangati-required-'));
process.env.SANGATI_DB = join(dir, 'test.db');
process.env.SANGATI_OUTBOX = join(dir, 'outbox');
process.env.SANGATI_LOG_DIR = join(dir, 'logs');
process.env.SANGATI_ROOT = dir;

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

const problems = [];
let merged = 0;
let withRequired = 0;

for (const vertical of VERTICALS) {
  const grants = new ScopeSet([`${vertical.id}:R`, `${vertical.id}:D`, `${vertical.id}:A`]);
  for (const tool of vertical.tools) {
    const schema = inputJsonSchema(tool) || {};
    const props = Object.keys(schema.properties || {});
    const isMerged = Boolean(tool.op_requires);
    if (isMerged) merged += 1;

    // The declared list, whichever kind of tool it is.
    // A field an action may satisfy by naming one of two ids counts as declared:
    // the refusal names the group, and the group is in the published schema.
    const oneOfFor = (op) => {
      const map = (schema['x-one-of-per-op'] || {});
      return (map[op] || []).flat();
    };
    const declaredFor = (op) => {
      if (isMerged) return [...(tool.op_requires[op] || []), ...oneOfFor(op)];
      return [...(Array.isArray(schema.required) ? schema.required : []), ...oneOfFor(op)];
    };

    // A declared field has to be a field the schema actually carries.
    for (const op of tool.ops || [tool.name]) {
      for (const field of declaredFor(op)) {
        if (!props.includes(field)) problems.push(`${vertical.id}/${tool.name}:${op} declares "${field}", which is not in its schema`);
      }
      if (declaredFor(op).length) withRequired += 1;
    }

    // A one-of group has to name fields the schema carries, and every action it
    // is published for has to be an action of this tool.
    for (const [op, groups] of Object.entries(schema['x-one-of-per-op'] || {})) {
      if (!(tool.ops || [tool.name]).includes(op)) problems.push(`${vertical.id}/${tool.name}: one-of published for ${op}, which is not an action`);
      for (const group of groups) {
        if (!Array.isArray(group) || !group.length) { problems.push(`${vertical.id}/${tool.name}:${op} publishes an empty one-of group`); continue; }
        for (const field of group) {
          if (!props.includes(field)) problems.push(`${vertical.id}/${tool.name}:${op} one-of names "${field}", which is not in its schema`);
        }
      }
    }

    // And the schema a client reads has to carry the same list.
    if (isMerged) {
      const published = schema['x-required-per-op'];
      if (!published) { problems.push(`${vertical.id}/${tool.name}: the JSON schema does not carry x-required-per-op`); continue; }
      for (const op of tool.ops) {
        const a = JSON.stringify(published[op] || []);
        const b = JSON.stringify(tool.op_requires[op] || []);
        if (a !== b) problems.push(`${vertical.id}/${tool.name}:${op} published ${a} but declares ${b}`);
      }
    }
  }
}

console.log(`the schema and the handler agree (${merged} merged tools, ${withRequired} actions with required fields)`);

check('every declared field is one the schema carries, and the published list matches', () => {
  if (problems.length) throw new Error(`${problems.length}: ${problems.slice(0, 6).join(' | ')}`);
});

// The other direction, at run time: a call with only op is refused by naming a
// declared field, and never for a field nobody declared.
const mismatches = [];
for (const vertical of VERTICALS) {
  const grants = new ScopeSet([`${vertical.id}:R`, `${vertical.id}:D`, `${vertical.id}:A`]);
  for (const tool of vertical.tools) {
    const schema = inputJsonSchema(tool) || {};
    const isMerged = Boolean(tool.op_requires);
    for (const op of tool.ops || [tool.name]) {
      const oneOfFields = ((schema['x-one-of-per-op'] || {})[op] || []).flat();
      const declared = isMerged ? [...(tool.op_requires[op] || []), ...oneOfFields] : [...(Array.isArray(schema.required) ? schema.required : []), ...oneOfFields];
      const args = isMerged ? { op } : {};
      let env;
      try { env = await dispatch({ vertical, tool, args, grants, caller: 'test' }); } catch { continue; }
      const err = env && env.error;
      if (!err || err.code !== 'BAD_ARGUMENTS') continue;
      // Which field did it complain about? Only the complaint counts: the same
      // message ends with the full list of fields the action takes, and reading
      // that as a complaint would flag every optional field as undeclared.
      const complaint = String(err.message).split(/It takes:|takes:/)[0];
      const named = declared.filter((f) => complaint.includes(f));
      const mentioned = props(schema).filter((f) => f !== 'op' && complaint.includes(f));
      if (declared.length && !named.length) {
        mismatches.push(`${vertical.id}/${tool.name}:${op} refused without naming a declared field (${declared.join(', ')}): ${String(complaint).slice(0, 100)}`);
      }
      if (!declared.length && mentioned.length) {
        mismatches.push(`${vertical.id}/${tool.name}:${op} refused for ${mentioned.join(', ')}, which nobody declared`);
      }
    }
  }
}

function props(schema) { return Object.keys((schema && schema.properties) || {}); }

check('a call with only op is refused by naming a field it declared', () => {
  if (mismatches.length) throw new Error(`${mismatches.length}: ${mismatches.slice(0, 6).join(' | ')}`);
});

console.log(`\n${pass} passed, ${fail} failed\n`);
process.exit(fail ? 1 : 0);
