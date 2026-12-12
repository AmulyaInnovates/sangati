#!/usr/bin/env node
// A tool whose actions have their own actions has to publish which ones it takes,
// as data. A strict client builds its call from the schema and never reads the
// description, so a list that lives only in prose is a tool it cannot call.
//
//   node test/sub-ops.mjs

process.env.SANGATI_DB = process.env.SANGATI_DB || ':memory:';

const { VERTICALS } = await import('../src/shared/verticals.mjs');
const { inputJsonSchema } = await import('../src/shared/registry.mjs');

let pass = 0;
let fail = 0;
function check(name, fn) {
  try { fn(); pass += 1; console.log(`  ok    ${name}`); }
  catch (err) { fail += 1; console.log(`  FAIL  ${name} -> ${err.message}`); }
}
const assert = (cond, msg) => { if (!cond) throw new Error(msg || 'assertion failed'); };

console.log('\nthe sub-ops a strict client can read');

const withSubOps = [];
for (const vertical of VERTICALS) {
  for (const tool of vertical.tools) {
    const schema = inputJsonSchema(tool);
    if (schema && schema.properties && schema.properties.sub_op) withSubOps.push({ vertical, tool, schema });
  }
}

check('at least one tool publishes sub-ops, so this test is not passing on nothing', () => {
  assert(withSubOps.length > 0, 'no tool publishes a sub_op at all');
});

for (const { vertical, tool, schema } of withSubOps) {
  const label = `${vertical.id}/${tool.name}`;
  check(`${label} publishes its sub-ops as an enum`, () => {
    const node = schema.properties.sub_op;
    assert(Array.isArray(node.enum) && node.enum.length > 0, 'sub_op is not an enum with values');
    for (const value of node.enum) assert(typeof value === 'string' && value.length, `a sub-op is not a name: ${String(value)}`);
  });
  check(`${label} says which sub-ops each action takes`, () => {
    const map = schema['x-sub-ops-per-op'];
    assert(map && typeof map === 'object', 'no x-sub-ops-per-op in the published schema');
    const ops = tool.ops || [];
    for (const op of Object.keys(map)) {
      assert(ops.includes(op), `x-sub-ops-per-op names ${op}, which is not an action of this tool`);
      assert(Array.isArray(map[op]) && map[op].length, `${op} lists no sub-ops`);
      for (const sub of map[op]) {
        assert(schema.properties.sub_op.enum.includes(sub), `${op} lists ${sub}, which is not in the enum`);
      }
    }
  });
  check(`${label} keeps the words a person reads`, () => {
    const text = String(schema.properties.sub_op.description || '');
    assert(text.length > 20, 'the description is gone: the enum is the machine copy, the prose is the explanation');
  });
}

console.log(`\n${pass} passed, ${fail} failed  (${withSubOps.length} tool(s) read)`);
process.exit(fail ? 1 : 0);
