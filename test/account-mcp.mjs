// One connection per signed-in account, driven locally.
//
// The token is synthetic and the book is a throwaway file: no Clerk call, no
// production storage, no real account. What is being checked is the rule Amulya
// asked for: one connection, and the tools it exposes are exactly the areas that
// account has paid for, re-read on every request.
//
//   node test/account-mcp.mjs
import { createServer } from 'node:http';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const dir = mkdtempSync(join(tmpdir(), 'sangati-account-'));
process.env.SANGATI_DB = join(dir, 'test.db');
process.env.SANGATI_OUTBOX = join(dir, 'outbox');
process.env.SANGATI_LOG_DIR = join(dir, 'logs');
process.env.SANGATI_ROOT = dir;
delete process.env.DATABASE_URL;
delete process.env.POSTGRES_URL;
delete process.env.SANGATI_DB_URL;
// The endpoint refuses every call until it is told which resource it is, so these
// synthetic runs declare one. The last checks take it away again to prove that.
const RESOURCE = 'https://sangati.test/api/mcp-account';
process.env.SANGATI_MCP_RESOURCE = RESOURCE;

const db = await import('../src/shared/db.mjs');
const { ensureSeeded } = db;
const { withBook } = await import('../src/shared/book-store.mjs');
const { VERTICALS_BY_ID } = await import('../src/shared/verticals.mjs');
const { makeAccountHandler } = await import('../src/servers/account-endpoint.mjs');
const { StreamableHTTPServerTransport } = await import('@modelcontextprotocol/sdk/server/streamableHttp.js');
const { Client } = await import('@modelcontextprotocol/sdk/client/index.js');
const { StreamableHTTPClientTransport } = await import('@modelcontextprotocol/sdk/client/streamableHttp.js');

await ensureSeeded();

const FUTURE = '2027-12-31';
let seq = 0;
async function grant(account, area, status = 'active', renews = FUTURE) {
  seq += 1;
  await withBook(() => db.run('INSERT INTO licence_rows (id, account, area, status, price_paise, started_at, renews_at) VALUES (?,?,?,?,?,?,?)',
    `lic_test_${seq}`, account, area, status, 9900, '2026-12-01T00:00:00Z', renews), { account });
}
async function setStatus(account, area, status) {
  await withBook(() => db.run('UPDATE licence_rows SET status = ? WHERE account = ? AND area = ?', status, account, area), { account });
}
async function rowsFor(account) {
  return withBook(() => db.all('SELECT account, area, status FROM licence_rows'), { account });
}

// Two synthetic people, each with one area to start.
await setStatus('qa-account', 'business', 'active');
await grant('qa-other', 'everyday');

const tokens = { 'qa-token': 'qa-account', 'other-token': 'qa-other', 'empty-token': 'qa-nobody', 'paid-token': 'qa-paid' };
const verify = async (token) => (tokens[token] ? { ok: true, sub: tokens[token] } : { ok: false, reason: 'not a session token' });
const handler = makeAccountHandler({ verify });

const app = createServer(async (req, res) => {
  const url = new URL(req.url, 'http://127.0.0.1');
  res.status = (code) => { res.statusCode = code; return res; };
  res.json = (body) => { res.setHeader('content-type', 'application/json'); res.end(JSON.stringify(body)); return res; };
  req.query = Object.fromEntries(url.searchParams);
  if (url.pathname === '/api/mcp-account') { await handler(req, res); return; }
  res.statusCode = 404; res.end('no route');
});
await new Promise((r) => app.listen(0, '127.0.0.1', r));
const base = `http://127.0.0.1:${app.address().port}`;

let pass = 0; let fail = 0;
const ok = (name, cond, extra = '') => { if (cond) { pass += 1; console.log('  ok    ' + name); } else { fail += 1; console.log('  FAIL  ' + name + (extra ? ' :: ' + extra : '')); } };

const clients = [];
async function connect(token) {
  const transport = new StreamableHTTPClientTransport(new URL(`${base}/api/mcp-account`), { requestInit: { headers: token ? { Authorization: `Bearer ${token}` } : {} } });
  const client = new Client({ name: 'account-check', version: '0.1.0' }, { capabilities: {} });
  await client.connect(transport);
  clients.push(client);
  return client;
}
const names = async (client) => (await client.listTools()).tools.map((t) => t.name);

const businessTool = VERTICALS_BY_ID.business.tools[0].name;
const everydayTool = VERTICALS_BY_ID.everyday.tools[0].name;
const calendarTool = VERTICALS_BY_ID.time.tools.find((t) => t.name === 'calendar');

// 1. No token: refused, and the refusal points a client at the sign-in metadata.
const bare = await fetch(`${base}/api/mcp-account`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' });
ok('a connection with no sign-in is refused', bare.status === 401, String(bare.status));
ok('the refusal points at the protected-resource metadata', /resource_metadata/.test(String(bare.headers.get('www-authenticate'))), String(bare.headers.get('www-authenticate')));

const text = (r) => (r && r.content ? r.content.map((c) => c.text || '').join(' ') : '');
const NOT_ON = /switched off on this account, so nothing ran/;
const NOT_A_DEAD_END = (t) => !/account page/i.test(t) || /when payments open/i.test(t);

// 2. Every area's tools are on the connection, and an area that is on answers with
//    data. A first sight of a signed-in account puts all seven on it (test 4).
const mine = await connect('qa-token');
let listed = await names(mine);
ok('a connection lists every area\'s tools, not only the ones in force',
  listed.includes(`business_${businessTool}`) && listed.includes(`everyday_${everydayTool}`), listed.join(','));
const working = text(await mine.callTool({ name: `business_${businessTool}`, arguments: { op: 'unpaid' } }));
const workingJson = (() => { try { return JSON.parse(working); } catch { return null; } })();
ok('a call to an area that is on answers with data, not a sentence about settings',
  workingJson && workingJson.status === 'ok' && Array.isArray(workingJson.data && workingJson.data.items), working.slice(0, 160));

// 3. Another person's connection lists the same tools and works in its own book.
const other = await connect('other-token');
const theirs = await names(other);
const theirBusiness = text(await other.callTool({ name: `business_${businessTool}`, arguments: { op: 'unpaid' } }));
ok('a second account lists the same tools and its own call works too',
  theirs.includes(`business_${businessTool}`) && !NOT_ON.test(theirBusiness), `${theirs.length} tools | ${theirBusiness.slice(0, 120)}`);

// 4. Early access: a signed-in account seen for the first time, before payments
//    open, is given every area free as real licence rows, and a real call returns
//    data rather than a sentence about a page that cannot help.
const { entitledAreas, earlyAccessState } = await import('../src/shared/entitlements.mjs');
const { revoke } = await import('../src/shared/licence.mjs');
const empty = await connect('empty-token');
const emptyTools = await names(empty);
const earlyCall = await empty.callTool({ name: `business_${businessTool}`, arguments: { op: 'unpaid' } })
  .then((r) => JSON.parse((r.content || []).map((c) => c.text || '').join(' ')))
  .catch((e) => ({ error: { code: 'THREW', message: e.message } }));
ok('a first-time signed-in account connects and lists every area', emptyTools.length > 10, `${emptyTools.length} tools`);
ok('and its first call returns data instead of a refusal', earlyCall.status === 'ok', JSON.stringify(earlyCall).slice(0, 200));
const earlyRows = await withBook(() => db.all("SELECT area, status, price_paise, note FROM licence_rows WHERE account = 'qa-nobody'"), { account: 'qa-nobody' });
ok('the grant is real licence rows: seven areas, active, price 0, with the reason on the row',
  earlyRows.length === 7 && earlyRows.every((r) => r.status === 'active' && Number(r.price_paise) === 0 && /early access/.test(String(r.note))),
  JSON.stringify(earlyRows.slice(0, 2)));
const decision = await withBook(() => earlyAccessState(), { account: 'qa-nobody' });
const mineAreas = await withBook(() => entitledAreas('qa-nobody'), { account: 'qa-nobody' });
ok('the decision is recorded once in the book', /granted/.test(String(decision)), String(decision));
ok('the areas are the seven the gate knows', mineAreas.length === 7, mineAreas.join(','));

// 4b. Revoking an area afterwards still works, and stays revoked: the grant is a
//     grant, not a bypass, and it does not repeat itself on the next call.
await withBook(() => revoke('qa-nobody', 'people'), { account: 'qa-nobody' });
const peopleTool = emptyTools.find((n) => n.startsWith('people_'));
const afterRevoke = text(await empty.callTool({ name: peopleTool, arguments: { op: 'read' } }));
ok('a revoked area is switched off and says so without sending anyone to the account page',
  NOT_ON.test(afterRevoke) && NOT_A_DEAD_END(afterRevoke) && /payments open/.test(afterRevoke), afterRevoke.slice(0, 220));
const stillOn = text(await empty.callTool({ name: `everyday_${everydayTool}`, arguments: { op: 'read' } }));
ok('the other areas on the same connection keep working', !NOT_ON.test(stillOn), stillOn.slice(0, 140));
const peopleRows = await withBook(() => db.all("SELECT area FROM licence_rows WHERE account = 'qa-nobody'"), { account: 'qa-nobody' });
ok('the revocation is not undone by the next call', !peopleRows.some((r) => r.area === 'people'), peopleRows.map((r) => r.area).join(','));

// 4c. With payments open, nothing is granted: an area is bought, and until it is
//     the refusal still tells the truth about what can be done.
process.env.SANGATI_PAYMENTS_OPEN = '1';
const paid = await connect('paid-token');
const paidTools = await names(paid);
const beforeBuy = text(await paid.callTool({ name: `business_${businessTool}`, arguments: { op: 'unpaid' } }));
ok('with payments open a new account is not granted anything, and the sentence stays honest',
  paidTools.length > 10 && NOT_ON.test(beforeBuy) && /payments open/.test(beforeBuy) && !/account page/i.test(beforeBuy), beforeBuy.slice(0, 220));
delete process.env.SANGATI_PAYMENTS_OPEN;

// 7. Signing in grants no Google service: the Google leaves refuse by name while
//    the local book keeps working. Calendar on its own reads the local calendar,
//    which is this account's own record, not Google's.
const withTime = await connect('qa-token');
const listedWithTime = await names(withTime);
const connectName = listedWithTime.find((n) => n === 'time_connect' || n === 'connect');
const googleRead = await withTime.callTool({ name: connectName, arguments: { op: 'google_read', sub_op: 'gmail_search', query: 'anything' } })
  .then((r) => JSON.parse((r.content || []).map((c) => c.text || '').join(' ')))
  .catch((e) => ({ error: { code: 'THREW', message: e.message } }));
ok('Google stays unconnected until the owner connects it separately', googleRead.status === 'error' && ['NOT_CONFIGURED', 'ACCOUNT_REQUIRED', 'GOOGLE_NOT_CONNECTED'].includes(googleRead.error && googleRead.error.code), JSON.stringify(googleRead).slice(0, 260));
const calendarName = listedWithTime.find((n) => n === 'time_calendar' || n === 'calendar');
const localCalendar = await withTime.callTool({ name: calendarName, arguments: { op: 'read' } })
  .then((r) => JSON.parse((r.content || []).map((c) => c.text || '').join(' ')))
  .catch((e) => ({ error: { code: 'THREW', message: e.message } }));
ok('the local calendar still answers from the account\'s own book', localCalendar.status === 'ok' && localCalendar.data && localCalendar.data.backend === 'local', JSON.stringify(localCalendar).slice(0, 200));

// 8. The book each connection reads is its own.
const mineRows = (await rowsFor('qa-account')).map((r) => `${r.account}:${r.area}`);
const otherRows = (await rowsFor('qa-other')).map((r) => `${r.account}:${r.area}`);
ok('each account reads only its own book', mineRows.includes('qa-account:everyday') && !mineRows.some((r) => r.startsWith('qa-other:')) && otherRows.includes('qa-other:everyday') && !otherRows.some((r) => r.startsWith('qa-account:')), `${mineRows.join(' ')} | ${otherRows.join(' ')}`);

// 9. Rate limiting: the same limiter the per-area endpoint uses. A refused call
//    never reaches the tools.
const refusingLimit = async (req, res) => { res.status(429).json({ error: 'RATE_LIMITED', message: 'Too many requests. Try again shortly.' }); return true; };
const limitedHandler = makeAccountHandler({ verify, limit: refusingLimit });
const limitedApp = createServer(async (req, res) => {
  res.status = (code) => { res.statusCode = code; return res; };
  res.json = (body) => { res.setHeader('content-type', 'application/json'); res.end(JSON.stringify(body)); return res; };
  await limitedHandler(req, res);
});
await new Promise((r) => limitedApp.listen(0, '127.0.0.1', r));
const limitedRes = await fetch(`http://127.0.0.1:${limitedApp.address().port}/api/mcp-account`, { method: 'POST', headers: { 'content-type': 'application/json', authorization: 'Bearer qa-token' }, body: '{}' });
const limitedBody = await limitedRes.json();
ok('a rate-limited call is refused before any tool runs', limitedRes.status === 429 && limitedBody.error === 'RATE_LIMITED', `${limitedRes.status} ${JSON.stringify(limitedBody)}`);
limitedApp.close();

// 10. The audience the endpoint requires is passed to the verifier, so a token
//     minted for another resource cannot open it.
let seenOpts = null;
const recordingVerify = async (token, opts) => { seenOpts = opts; return { ok: true, sub: 'qa-account' }; };
const audienceApp = createServer(async (req, res) => {
  res.status = (code) => { res.statusCode = code; return res; };
  res.json = (body) => { res.setHeader('content-type', 'application/json'); res.end(JSON.stringify(body)); return res; };
  await makeAccountHandler({ verify: recordingVerify, limit: async () => false })(req, res);
});
await new Promise((r) => audienceApp.listen(0, '127.0.0.1', r));
await fetch(`http://127.0.0.1:${audienceApp.address().port}/api/mcp-account`, { method: 'POST', headers: { 'content-type': 'application/json', authorization: 'Bearer qa-token' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list' }) }).catch(() => {});
ok('the endpoint requires the configured resource as the audience', seenOpts && seenOpts.audience === RESOURCE, JSON.stringify(seenOpts));
audienceApp.close();

// 11. The metadata a client reads first says where to sign in, and names the
//     resource it is for. It says the same resource the endpoint enforces.
const { resourceDocument, configuredResource } = await import('../src/shared/protected-resource.mjs');
const doc = resourceDocument();
ok('the protected-resource document names this endpoint as the resource', doc.resource === RESOURCE, JSON.stringify(doc));
ok('and that is exactly the value the endpoint enforces', configuredResource() === doc.resource, `${configuredResource()} vs ${doc.resource}`);
ok('and points at the Clerk instance as the authorization server', Array.isArray(doc.authorization_servers) && /clerk/.test(doc.authorization_servers[0]), JSON.stringify(doc.authorization_servers));

// 12. With no configured resource the endpoint fails closed: every call is
//     refused and the verifier is never asked to bless a token.
delete process.env.SANGATI_MCP_RESOURCE;
let verifyCalls = 0;
const countingVerify = async () => { verifyCalls += 1; return { ok: true, sub: 'qa-account' }; };
const closedApp = createServer(async (req, res) => {
  res.status = (code) => { res.statusCode = code; return res; };
  res.json = (body) => { res.setHeader('content-type', 'application/json'); res.end(JSON.stringify(body)); return res; };
  await makeAccountHandler({ verify: countingVerify, limit: async () => false })(req, res);
});
await new Promise((r) => closedApp.listen(0, '127.0.0.1', r));
const closedRes = await fetch(`http://127.0.0.1:${closedApp.address().port}/api/mcp-account`, { method: 'POST', headers: { 'content-type': 'application/json', authorization: 'Bearer qa-token' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list' }) });
const closedBody = await closedRes.json();
ok('an unconfigured audience refuses every call instead of accepting one', closedRes.status === 503 && closedBody.error === 'MCP_NOT_CONFIGURED', `${closedRes.status} ${JSON.stringify(closedBody)}`);
ok('and no token is even examined in that state', verifyCalls === 0, `verify called ${verifyCalls} times`);
closedApp.close();

// 13. And the metadata refuses to advertise a resource it cannot vouch for: no
//     origin-derived value, because a Host header is whatever the caller sends.
const metaApp = createServer(async (req, res) => {
  res.status = (code) => { res.statusCode = code; return res; };
  res.json = (body) => { res.setHeader('content-type', 'application/json'); res.end(JSON.stringify(body)); return res; };
  await (await import('../src/shared/protected-resource.mjs')).default(req, res);
});
await new Promise((r) => metaApp.listen(0, '127.0.0.1', r));
const metaRes = await fetch(`http://127.0.0.1:${metaApp.address().port}/.well-known/oauth-protected-resource`, { headers: { 'x-forwarded-host': 'evil.example' } });
const metaBody = await metaRes.json();
ok('with no configured resource the metadata advertises nothing, whatever host is claimed', metaRes.status === 503 && metaBody.error === 'MCP_NOT_CONFIGURED' && !metaBody.resource, `${metaRes.status} ${JSON.stringify(metaBody)}`);
metaApp.close();
process.env.SANGATI_MCP_RESOURCE = RESOURCE;

for (const c of clients) await c.close().catch(() => {});
app.close();
console.log(`  ${pass} passed, ${fail} failed`);
if (fail) process.exit(1);
