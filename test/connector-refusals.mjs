// Every connector action, called with nothing connected. The answer that is
// correct here is a refusal that names what is missing, on a loopback address so
// no real service is touched. A connector that invented a result would fail.
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const dir = mkdtempSync(join(tmpdir(), 'sangati-conn-refuse-'));
process.env.SANGATI_DB = join(dir, 'test.db');
process.env.SANGATI_OUTBOX = join(dir, 'outbox');
process.env.SANGATI_LOG_DIR = join(dir, 'logs');
process.env.SANGATI_ROOT = dir;
for (const k of Object.keys(process.env)) {
  if (/^(GOOGLE|ZAPIER|NOTION|AIRTABLE|INDIA_MART|INDIAMART|TALLY|SLACK)_/.test(k)) delete process.env[k];
}

const { ensureSeeded } = await import('../src/shared/db.mjs');
const { dispatch } = await import('../src/shared/registry.mjs');
const { VERTICALS } = await import('../src/shared/verticals.mjs');
const { inputJsonSchema } = await import('../src/shared/registry.mjs');
const { ScopeSet } = await import('../src/shared/scopes.mjs');

await ensureSeeded();

let pass = 0; let fail = 0;
const ok = (name, cond, extra = '') => { if (cond) { pass += 1; console.log('  ok    ' + name); } else { fail += 1; console.log('  FAIL  ' + name + (extra ? ' :: ' + extra : '')); } };

function verdict(out) {
  const text = (out.content || []).map((c) => c.text || '').join(' ') || JSON.stringify(out);
  let body = null;
  try { body = JSON.parse(text); } catch { /* plain text answer */ }
  const refused = (body && (body.ok === false || body.status === 'error')) || !!out.isError;
  const claimedSuccess = (body && (body.ok === true || body.status === 'ok')) || (!body && !out.isError && /ok/i.test(text));
  const named = /(code|needs|missing|not connected|no .*connection|configure|token|credential|Nothing ran|could not|refus|unreachable)/i.test(text);
  return { refused, claimedSuccess, named, text: text.slice(0, 200) };
}

for (const vertical of VERTICALS) {
  const tool = (vertical.tools || []).find((t) => t.name === 'connect');
  if (!tool) continue;
  const grants = new ScopeSet([`${vertical.id}:R`, `${vertical.id}:D`, `${vertical.id}:A`]);
  const schema = inputJsonSchema(tool);
  const modesFor = (schema && schema['x-sub-ops-per-op']) || {};
  for (const entry of tool.ops || []) {
    const op = Array.isArray(entry) ? entry[0] : entry;
    const modes = modesFor[op] && modesFor[op].length ? modesFor[op] : [null];
    for (const mode of modes) {
      const args = { op };
      if (mode) args.sub_op = mode;
      if (mode === 'fetch_page') args.url = 'http://127.0.0.1:9/nothing';
      const out = await dispatch({ vertical, tool, args, grants, caller: 'test' });
      const v = verdict(out);
      ok(`${vertical.id}/${op}${mode ? '/' + mode : ''}: refuses without inventing a result`,
        v.refused && !v.claimedSuccess && v.named, v.text);
    }
  }
}

console.log(`  ${pass} passed, ${fail} failed`);
if (fail) process.exit(1);
