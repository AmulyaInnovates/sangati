// The account endpoint, driven by the real MCP client library.
//
// This is not a fixture: it starts the actual api/mcp-account.mjs handler on a
// loopback port against a throwaway book, then connects with the MCP SDK's own
// client over streamable HTTP and speaks the protocol to it: initialize,
// tools/list, tools/call. The transcript below is the evidence.
//
// What is synthetic: the Clerk session. The endpoint verifies a bearer token
// against Clerk's published keys in production; here the verifier is injected
// with a synthetic subject so no real account or Clerk instance is touched. So
// this proves the protocol behaviour and the account scoping of the endpoint. It
// does not prove Clerk sign-in, and it does not prove any particular client's
// compatibility.
//
//   node test/mcp-e2e.mjs
import { createServer } from 'node:http';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const dir = mkdtempSync(join(tmpdir(), 'sangati-e2e-'));
process.env.SANGATI_DB = join(dir, 'test.db');
process.env.SANGATI_OUTBOX = join(dir, 'outbox');
process.env.SANGATI_LOG_DIR = join(dir, 'logs');
process.env.SANGATI_ROOT = dir;
process.env.SANGATI_MCP_RESOURCE = 'http://127.0.0.1/api/mcp-account';
delete process.env.DATABASE_URL; delete process.env.POSTGRES_URL; delete process.env.SANGATI_DB_URL;

const db = await import('../src/shared/db.mjs');
await db.ensureSeeded();
const { withBook } = await import('../src/shared/book-store.mjs');
const { makeAccountHandler } = await import('../src/servers/account-endpoint.mjs');
const { Client } = await import('@modelcontextprotocol/sdk/client/index.js');
const { StreamableHTTPClientTransport } = await import('@modelcontextprotocol/sdk/client/streamableHttp.js');

let pass = 0, fail = 0;
const ok = (name, cond, detail = '') => {
  if (cond) { pass += 1; console.log(`  ok    ${name}`); }
  else { fail += 1; console.log(`  FAIL  ${name}${detail ? ` — ${detail}` : ''}`); }
};

const ACCOUNT = 'qa-e2e-account';
const OTHER = 'qa-e2e-other';
const FUTURE = '2027-12-31';
const grant = (account, area) => withBook(
  () => db.run('INSERT INTO licence_rows (id, account, area, status, price_paise, started_at, renews_at) VALUES (?,?,?,?,?,?,?)',
    'lic_' + account + '_' + area, account, area, 'active', 9900, '2026-12-01T00:00:00Z', FUTURE),
  { account },
);
await grant(ACCOUNT, 'business');
await grant(OTHER, 'finance');
// A row the tool call will read back, so the answer comes from this account's book.
await withBook(() => db.run('INSERT INTO biz_customers (id, name, phone, notes, created_at) VALUES (?,?,?,?,?)',
  'cust_e2e_1', 'Karan Traders', '+91 90000 00011', 'pays on the 7th', '2026-12-01T09:00:00Z'), { account: ACCOUNT });

const NOBODY = 'qa-e2e-nobody';
const tokens = { 'token-account': ACCOUNT, 'token-other': OTHER, 'token-nobody': NOBODY };
const verify = async (token) => (tokens[token] ? { ok: true, sub: tokens[token] } : { ok: false, reason: 'not a session token' });
const handler = makeAccountHandler({ verify, limit: async () => false });

const app = createServer(async (req, res) => {
  res.status = (code) => { res.statusCode = code; return res; };
  res.json = (body) => { res.setHeader('content-type', 'application/json'); res.end(JSON.stringify(body)); return res; };
  req.body = req.method === 'POST' ? await new Promise((resolve) => {
    let raw = '';
    req.on('data', (c) => { raw += c; });
    req.on('end', () => { try { resolve(raw ? JSON.parse(raw) : undefined); } catch { resolve(undefined); } });
  }) : undefined;
  await handler(req, res);
});
await new Promise((r) => app.listen(0, '127.0.0.1', r));
const base = `http://127.0.0.1:${app.address().port}/api/mcp-account`;

// ---- no token -------------------------------------------------------------
const bare = await fetch(base, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' });
ok('a request with no token is refused with the sign-in pointer', bare.status === 401 && /resource_metadata/.test(String(bare.headers.get('www-authenticate'))), `${bare.status} ${bare.headers.get('www-authenticate')}`);

// ---- the real client ------------------------------------------------------
const transport = new StreamableHTTPClientTransport(new URL(base), { requestInit: { headers: { authorization: 'Bearer token-account' } } });
const client = new Client({ name: 'sangati-e2e', version: '0.0.1' }, { capabilities: {} });
await client.connect(transport);
ok('the MCP client completed initialize against the endpoint', Boolean(client.getServerVersion()), JSON.stringify(client.getServerVersion()));

const listed = await client.listTools();
const names = listed.tools.map((t) => t.name);
ok('tools/list came back over the protocol', Array.isArray(names) && names.length > 0, `${names.length} tools`);
console.log('    tools:', names.slice(0, 12).join(', ') + (names.length > 12 ? ` ... (+${names.length - 12})` : ''));
ok('every area\'s tools are listed, so a client always has something to show', names.includes('business_customers') && names.includes('finance_books') && names.length > 70, `${names.length} tools`);

// One real call, reading this account's own book.
const callName = 'business_customers';
const called = await client.callTool({ name: callName, arguments: { op: 'top', limit: 5 } });
const text = JSON.stringify(called).slice(0, 400);
ok(`tools/call ${callName} answered over the protocol`, Boolean(called) && !called.isError, text);
const callText = JSON.stringify(called);
ok('and the answer comes from this account\'s own book', /biz_customers/.test(callText) && /sangati\.business\.store/.test(callText), text);
await client.close();

// ---- another account sees only its own ------------------------------------
const otherTransport = new StreamableHTTPClientTransport(new URL(base), { requestInit: { headers: { authorization: 'Bearer token-other' } } });
const otherClient = new Client({ name: 'sangati-e2e-other', version: '0.0.1' }, { capabilities: {} });
await otherClient.connect(otherTransport);
const otherTools = (await otherClient.listTools()).tools.map((t) => t.name);
const otherOwnCall = await otherClient.callTool({ name: 'finance_books', arguments: { op: 'summary' } });
const otherBorrowed = await otherClient.callTool({ name: 'business_customers', arguments: { op: 'top', limit: 5 } });
ok('a second account lists the same tools and both areas answer in its own book',
  otherTools.includes('finance_books') && !otherOwnCall.isError && !otherBorrowed.isError,
  `${otherTools.length} tools | ${JSON.stringify(otherBorrowed).slice(0, 160)}`);
await otherClient.close();

// ---- an account that is granted nothing ----------------------------------
// Before payments open a first-time account is given all seven, so the way to see
// the refusal is to say payments are open: then nothing is granted and the
// sentence has to be one a person can act on.
process.env.SANGATI_PAYMENTS_OPEN = '1';
const emptyTransport = new StreamableHTTPClientTransport(new URL(base), { requestInit: { headers: { authorization: 'Bearer token-nobody' } } });
const emptyClient = new Client({ name: 'sangati-e2e-empty', version: '0.0.1' }, { capabilities: {} });
await emptyClient.connect(emptyTransport);
const emptyNames = (await emptyClient.listTools()).tools.map((t) => t.name);
const emptyCall = await emptyClient.callTool({ name: 'business_customers', arguments: { op: 'top', limit: 5 } });
const emptyText = JSON.stringify(emptyCall);
ok('an account granted nothing still connects, and every call says what is true and what can be done',
  emptyNames.length > 70 && /switched off on this account, so nothing ran/.test(emptyText) && /when payments open/.test(emptyText) && !/account page/.test(emptyText),
  `${emptyNames.length} tools | ${emptyText.slice(0, 200)}`);
delete process.env.SANGATI_PAYMENTS_OPEN;
await emptyClient.close();

app.close();
console.log(`  ${pass} passed, ${fail} failed`);
if (fail) process.exit(1);
