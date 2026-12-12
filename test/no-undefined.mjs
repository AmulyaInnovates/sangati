#!/usr/bin/env node
// A refusal never says "undefined".
//
// Every action is called with nothing but its op, on a book with no rows in it.
// A handler that reaches a lookup with a value it was never given prints the value
// it looked for, and the caller reads a missing record where the truth is a
// missing argument. A refusal may name the field; it may not leak the empty value.
//
//   node test/no-undefined.mjs

import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const dir = mkdtempSync(join(tmpdir(), 'sangati-undefined-'));
process.env.SANGATI_DB = join(dir, 'test.db');
process.env.SANGATI_OUTBOX = join(dir, 'outbox');
process.env.SANGATI_LOG_DIR = join(dir, 'logs');
process.env.SANGATI_ROOT = dir;
process.env.SANGATI_DOC_DIR = join(dir, 'documents');

const { ensureSeeded, withAccount } = await import('../src/shared/db.mjs');
const { dispatch } = await import('../src/shared/registry.mjs');
const { VERTICALS } = await import('../src/shared/verticals.mjs');
const { ScopeSet } = await import('../src/shared/scopes.mjs');

await withAccount('undefined-audit', async () => { await ensureSeeded(); });

const leaks = [];
let called = 0;
await withAccount('undefined-audit', async () => {
  for (const vertical of VERTICALS) {
    const grants = new ScopeSet([`${vertical.id}:R`, `${vertical.id}:A`, `${vertical.id}:D`]);
    for (const tool of vertical.tools) {
      for (const op of tool.ops || [tool.name]) {
        const args = tool.ops ? { op } : {};
        let env;
        try { env = await dispatch({ vertical, tool, args, grants, caller: 'test' }); } catch { continue; }
        called += 1;
        const message = env && env.error && env.error.message;
        if (message && /undefined|null|NaN/.test(String(message))) {
          leaks.push(`${vertical.id}/${tool.name}:${op} -> ${env.error.code}: ${String(message).slice(0, 100)}`);
        }
      }
    }
  }
});

console.log(`\na refusal never leaks an empty value (${called} calls with only op)`);
if (leaks.length) {
  for (const leak of leaks.slice(0, 10)) console.log('  FAIL  ' + leak);
  console.log(`\n0 passed, 1 failed  (${leaks.length} leak(s))`);
  process.exit(1);
}
console.log('  ok    every refusal names a field or a record, never "undefined"');
console.log('\n1 passed, 0 failed');
