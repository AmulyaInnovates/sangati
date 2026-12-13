// The containment: on a hosted build the page reader does not read an address the
// caller names, and nothing switches it back on. Everything else in the book has
// to keep working, so this also checks a catalogue count and one stored read while
// the gate is on.
//
//   node test/hosted-page-gate.mjs
import { createServer } from 'node:http';
import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const dir = mkdtempSync(join(tmpdir(), 'sangati-hosted-gate-'));
process.env.SANGATI_DB = join(dir, 'gate.db');
process.env.SANGATI_LOG_DIR = join(dir, 'logs');
process.env.SANGATI_OUTBOX = join(dir, 'outbox');

let hits = 0;
const fixture = createServer((req, res) => {
  hits += 1;
  res.writeHead(200, { 'content-type': 'text/html' });
  res.end('<html><head><title>Fixture</title></head><body><p>page marker 2468</p></body></html>');
});
await new Promise((r) => fixture.listen(0, '127.0.0.1', r));
const base = `http://127.0.0.1:${fixture.address().port}`;

const { VERTICALS, VERTICALS_BY_ID } = await import('../src/shared/verticals.mjs');
const { dispatch } = await import('../src/shared/registry.mjs');
const { ScopeSet } = await import('../src/shared/scopes.mjs');
const { ensureSeeded } = await import('../src/shared/db.mjs');

const V = VERTICALS_BY_ID.business;
const tool = V.tools.find((t) => t.name === 'connect');
const call = async (args) => {
  const o = await dispatch({ vertical: V, tool, args, grants: new ScopeSet(['business:R']), caller: 'hosted-gate-test' });
  return o.content ? JSON.parse(o.content.map((c) => c.text || '').join(' ')) : o;
};
let pass = 0; let fail = 0;
const ok = (name, cond, extra = '') => { if (cond) { pass += 1; console.log('  ok    ' + name); } else { fail += 1; console.log('  FAIL  ' + name + (extra ? ' :: ' + extra : '')); } };
const readPage = async () => {
  const out = await call({ op: 'fetch_page', url: `${base}/page` });
  return out.status === 'ok'
    ? { ok: true, data: out }
    : { ok: false, code: out.error && out.error.code, message: out.error && out.error.message };
};

// Hosted.
process.env.VERCEL = '1';
const hosted = await readPage();
ok('a hosted build does not read an address the caller names', hosted.ok === false && hosted.code === 'ARBITRARY_FETCH_DISABLED', JSON.stringify(hosted).slice(0, 200));
ok('nothing was sent to the address at all', hits === 0, `${hits} request(s) reached the fixture`);
ok('the refusal says nothing switches it on', /no environment setting switches it on/i.test(hosted.message || ''));

process.env.SANGATI_ALLOW_ARBITRARY_FETCH = '1';
const still = await readPage();
ok('an environment setting does not switch it back on', still.ok === false && still.code === 'ARBITRARY_FETCH_DISABLED' && hits === 0, JSON.stringify(still).slice(0, 200));
delete process.env.SANGATI_ALLOW_ARBITRARY_FETCH;

// The tool as a client sees it says so, instead of promising a read that refuses.
// Unrelated work under the same gate.
await ensureSeeded();
const invoices = V.tools.find((t) => t.name === 'invoices');
const out = await dispatch({ vertical: V, tool: invoices, args: { op: 'unpaid' }, grants: new ScopeSet(['business:R']), caller: 'hosted-gate-test' });
const body = out.content ? JSON.parse(out.content.map((c) => c.text || '').join(' ')) : out;
ok('a stored read still answers while the gate is on', body.status === 'ok', JSON.stringify(body).slice(0, 200));
const browse = JSON.parse(readFileSync(new URL('../public/browse.json', import.meta.url), 'utf8'));
const codeTools = VERTICALS.reduce((n, v) => n + v.tools.length, 0);
const codeActions = VERTICALS.reduce((n, v) => n + v.tools.reduce((m, t) => m + ((t.ops && t.ops.length) || 1), 0), 0);
ok('the gate changes no count: the page ships the catalogue the code has', browse.total_tools === codeTools && browse.total_actions === codeActions, `page ${browse.total_tools}/${browse.total_actions} vs code ${codeTools}/${codeActions}`);

// Self-hosted is untouched.
delete process.env.VERCEL;
const local = await readPage();
ok('a self-hosted run reads the page as before', local.ok === true && /page marker 2468/.test(JSON.stringify(local.data)), JSON.stringify(local).slice(0, 200));
ok('and that read did reach the address once', hits === 1, `${hits} request(s)`);

fixture.close();
console.log(`  ${pass} passed, ${fail} failed`);
if (fail) process.exit(1);
