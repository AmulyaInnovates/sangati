// The hosted MCP handler, driven on this machine. Nothing here needs a production
// credential, a deployed build or the production database: the licence check runs
// against the published preview keys (which are already public, not minted here),
// and the three new lookups are driven through the same server-building call the
// handler makes after it authorises a key, with synthetic grants.
//
// What this proves: the handler boots, seeds a throwaway book, refuses a request
// with no key, refuses a key for the wrong area, answers a real MCP client for a
// valid key, keeps the shared preview out of external leaves, and that the three
// lookups answer over MCP rather than only through dispatch.
// What it cannot prove: Vercel's runtime, real provider egress, or a paid key's
// path through the licence check. Those need an isolated hosted environment.
//
//   node test/hosted-handler-local.mjs
import { createServer } from 'node:http';
import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const dir = mkdtempSync(join(tmpdir(), 'sangati-hosted-local-'));
process.env.SANGATI_DB = join(dir, 'test.db');
process.env.SANGATI_OUTBOX = join(dir, 'outbox');
process.env.SANGATI_LOG_DIR = join(dir, 'logs');
process.env.SANGATI_ROOT = dir;
// No production storage may be reachable from this test, and none of these is set
// in a clean shell; they are cleared here so a stray shell cannot leak one in.
delete process.env.DATABASE_URL;
delete process.env.POSTGRES_URL;
delete process.env.SANGATI_DB_URL;

// A local stand-in for the three providers, so nothing leaves this machine.
const fixture = createServer((req, res) => {
  const url = new URL(req.url, 'http://127.0.0.1');
  const send = (code, body) => { res.writeHead(code, { 'content-type': 'application/json' }); res.end(JSON.stringify(body)); };
  if (url.pathname === '/zod/latest') return send(200, { name: 'zod', version: '9.9.9', license: 'MIT', readme: '# zod\n\nlocal fixture README' });
  if (url.pathname === '/repos/o/r') return send(200, { full_name: 'o/r', description: 'local fixture', stargazers_count: 7, license: { spdx_id: 'MIT' }, archived: false, pushed_at: '2026-12-01T00:00:00Z', default_branch: 'main', html_url: 'https://example.test/o/r' });
  if (url.pathname === '/w/api.php') return send(200, { query: { pages: [{ title: 'Fixture', extract: 'local fixture summary', fullurl: 'https://example.test/wiki/F' }] } });
  return send(404, { message: 'not found' });
});
await new Promise((r) => fixture.listen(0, '127.0.0.1', r));
const upstream = `http://127.0.0.1:${fixture.address().port}`;
process.env.SANGATI_NPM_REGISTRY = upstream;
process.env.SANGATI_GITHUB_API = upstream;
process.env.SANGATI_WIKI_API = `${upstream}/w/api.php`;

const handler = (await import('../api/mcp/[area].mjs')).default;
const { buildServer } = await import('../src/servers/factory.mjs');
const { ScopeSet } = await import('../src/shared/scopes.mjs');
const { StreamableHTTPServerTransport } = await import('@modelcontextprotocol/sdk/server/streamableHttp.js');
const { Client } = await import('@modelcontextprotocol/sdk/client/index.js');
const { StreamableHTTPClientTransport } = await import('@modelcontextprotocol/sdk/client/streamableHttp.js');
const keys = JSON.parse(readFileSync(new URL('../public/demo-keys.json', import.meta.url), 'utf8')).keys;

let pass = 0; let fail = 0;
const ok = (name, cond, extra = '') => { if (cond) { pass += 1; console.log('  ok    ' + name); } else { fail += 1; console.log('  FAIL  ' + name + (extra ? ' :: ' + extra : '')); } };

// A Vercel-shaped request on a real socket: the handler gets req.query and a
// res.status().json() it expects, and the MCP transport still gets a real
// response object to write to.
const app = createServer(async (req, res) => {
  const url = new URL(req.url, 'http://127.0.0.1');
  res.status = (code) => { res.statusCode = code; return res; };
  res.json = (body) => { res.setHeader('content-type', 'application/json'); res.end(JSON.stringify(body)); return res; };
  req.query = Object.fromEntries(url.searchParams);
  if (url.pathname.startsWith('/api/mcp/')) {
    req.query.area = url.pathname.split('/').pop();
    await handler(req, res);
    return;
  }
  if (url.pathname.startsWith('/synthetic/')) {
    const area = url.pathname.split('/').pop();
    const { server } = buildServer(area, { grants: new ScopeSet([`${area}:R`]), account: 'qa-local-reads', caller: 'http:qa-local-reads' });
    const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined });
    res.on('close', () => { transport.close().catch(() => {}); server.close().catch(() => {}); });
    await server.connect(transport);
    await transport.handleRequest(req, res);
    return;
  }
  res.statusCode = 404; res.end('no route');
});
await new Promise((r) => app.listen(0, '127.0.0.1', r));
const base = `http://127.0.0.1:${app.address().port}`;

const clients = [];
async function connect(path, key) {
  const transport = new StreamableHTTPClientTransport(new URL(`${base}${path}`), { requestInit: { headers: key ? { Authorization: `Bearer ${key}` } : {} } });
  const client = new Client({ name: 'local-check', version: '0.1.0' }, { capabilities: {} });
  await client.connect(transport);
  clients.push(client);
  return client;
}
const call = async (client, name, args) => {
  const out = await client.callTool({ name, arguments: args });
  return JSON.parse((out.content || []).map((c) => c.text || '').join(' '));
};

// 1. The handler refuses a request with no key, before anything else runs.
const noKey = await fetch(`${base}/api/mcp/business`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list' }) });
const noKeyBody = await noKey.json();
ok('a request with no licence key is refused by the handler', noKey.status === 401 && noKeyBody.error === 'LICENCE_REQUIRED', `${noKey.status} ${JSON.stringify(noKeyBody)}`);

// 2. A published preview key for business is refused on the finance endpoint.
const wrong = await fetch(`${base}/api/mcp/finance`, { method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${keys.business}` }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list' }) });
const wrongBody = await wrong.json();
ok('a key for one area is refused on another', wrong.status === 403 && wrongBody.error === 'LICENCE_WRONG_AREA', `${wrong.status} ${JSON.stringify(wrongBody)}`);

// 3. The same key works on its own area, through a real MCP client.
const hosted = await connect('/api/mcp/business', keys.business);
const tools = (await hosted.listTools()).tools.map((t) => t.name);
ok('the handler answers a real MCP client with a valid key', tools.includes('invoices') && tools.includes('connect'), tools.join(','));

// 4. The shared preview still cannot reach an external leaf: the product rule,
//    not the Tor mode and not the hosted gate.
const page = await call(hosted, 'connect', { op: 'fetch_page', url: `${upstream}/` });
ok('the shared preview is refused an external read', page.status === 'denied' && page.error && page.error.code === 'PREVIEW_LOCAL_ONLY', JSON.stringify(page).slice(0, 200));

// 5. The three new lookups, over MCP, through the same call the handler makes
//    after it authorises a key, with synthetic read-only grants.
const synth = await connect('/synthetic/business', null);
const docs = await call(synth, 'connect', { op: 'docs_lookup', package: 'zod' });
ok('docs_lookup answers over MCP', docs.status === 'ok' && docs.data.version === '9.9.9', JSON.stringify(docs).slice(0, 160));
const repo = await call(synth, 'connect', { op: 'repo_read', repo: 'o/r' });
ok('repo_read answers over MCP', repo.status === 'ok' && repo.data.stars === 7, JSON.stringify(repo).slice(0, 160));
const topic = await call(synth, 'connect', { op: 'topic_lookup', query: 'fixture' });
ok('topic_lookup answers over MCP', topic.status === 'ok' && /local fixture summary/.test(JSON.stringify(topic.data)), JSON.stringify(topic).slice(0, 160));

// 6. No production storage was reachable while all of that ran: the durable
//    book resolves to nothing without a database URL, so the throwaway file was
//    the only book, and nothing was written to Postgres.
const bookStore = await import('../src/shared/book-store.mjs');
const durable = typeof bookStore.durableUrl === 'function' ? bookStore.durableUrl() : 'not exported';
ok('the durable book resolves to nothing here', durable === null, String(durable));
ok('the book this ran against is a throwaway file', String(process.env.SANGATI_DB).startsWith(tmpdir()) && !process.env.DATABASE_URL && !process.env.POSTGRES_URL);

for (const c of clients) await c.close().catch(() => {});
app.close();
fixture.close();
console.log(`  ${pass} passed, ${fail} failed`);
if (fail) process.exit(1);
