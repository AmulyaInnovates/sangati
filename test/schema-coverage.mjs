#!/usr/bin/env node
// Nothing the dispatcher can run may be invisible to the model.
//
// A tool that exists in a vertical's own list but is not mapped to an op in the
// merged schema still dispatches if something calls it by its old name, and no
// client can ever learn it is there. That is how a new action ships invisible: the
// server supports it, the model is never told. This walks the raw tool lists, not
// the schema, so the direction of the check is the opposite of schema-calls.mjs.
//
//   node test/schema-coverage.mjs

await import('../src/shared/verticals.mjs');
const { GROUPS } = await import('../src/shared/merge.mjs');
const { VERTICALS, VERTICALS_BY_ID } = await import('../src/shared/verticals.mjs');

let pass = 0;
let fail = 0;
async function check(name, fn) {
  try { await fn(); pass += 1; console.log(`  ok    ${name}`); }
  catch (err) { fail += 1; console.log(`  FAIL  ${name} -> ${err.message}`); }
}
function assert(cond, msg) { if (!cond) throw new Error(msg); }

console.log('every action the server can run is advertised');

const AREAS = ['business', 'finance', 'time', 'health', 'people', 'everyday', 'education'];

await check('every tool in every area is reachable from an advertised op', async () => {
  const unadvertised = [];
  for (const area of AREAS) {
    const mod = await import(`../src/verticals/${area}/tools.mjs`);
    const raw = new Set();
    for (const value of Object.values(mod)) {
      if (!Array.isArray(value)) continue;
      for (const tool of value) {
        if (tool && typeof tool === 'object' && typeof tool.name === 'string' && tool.scope) raw.add(tool.name);
      }
    }
    const mapped = new Set((GROUPS[area] || []).flatMap((g) => g.ops.map((o) => o[1])));
    for (const name of raw) if (!mapped.has(name)) unadvertised.push(`${area}.${name}`);
  }
  assert(unadvertised.length === 0, `the server can run these and no client can see them: ${unadvertised.join(', ')}`);
});

await check('every advertised op is on the tool a client is handed', () => {
  for (const area of AREAS) {
    const vertical = VERTICALS_BY_ID[area];
    for (const group of GROUPS[area] || []) {
      const tool = vertical.tools.find((t) => t.name === group.name);
      assert(tool, `${area}: ${group.name} is in the schema map and not on the server`);
      const ops = new Set((tool.ops || []).map((o) => (Array.isArray(o) ? o[0] : o)));
      for (const [op] of group.ops) {
        assert(ops.has(op), `${area}.${group.name}: op "${op}" is dispatched but not advertised`);
      }
    }
  }
});

await check('every area carries its own tools and no other area\'s', () => {
  for (const area of AREAS) {
    const vertical = VERTICALS_BY_ID[area];
    assert(vertical, `no vertical ${area}`);
    const others = AREAS.filter((a) => a !== area);
    for (const tool of vertical.tools) {
      for (const other of others) {
        assert(!tool.name.startsWith(`${other}_`), `${area} carries ${tool.name}, which belongs to ${other}`);
      }
    }
  }
});

await check('the areas in the schema map are the areas on the server', () => {
  const mapped = Object.keys(GROUPS).sort();
  const live = VERTICALS.map((v) => v.id).sort();
  assert(mapped.join(',') === live.join(','), `schema map has ${mapped.join(',')}, server has ${live.join(',')}`);
});

console.log(`\n${pass} passed, ${fail} failed\n`);
process.exit(fail ? 1 : 0);
