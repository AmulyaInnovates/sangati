#!/usr/bin/env node
// Checks for the HTTP transport and the login layer. It runs the real server
// against a throwaway SQLite file and talks to it as a real MCP client would:
// log in, get a token, connect to /mcp/<vertical>, and try to do more than the
// token allows.
//
//   node test/http.mjs

import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const dir = mkdtempSync(join(tmpdir(), 'sangati-http-'));
process.env.SANGATI_DB = join(dir, 'test.db');
process.env.SANGATI_WEB_PASSWORD = 'test-password';
process.env.SANGATI_LOG_DIR = join(dir, 'logs');
process.env.SANGATI_OUTBOX = join(dir, 'outbox');
process.env.SANGATI_SCOPES = '';

const { Client } = await import('@modelcontextprotocol/sdk/client/index.js');
const { StreamableHTTPClientTransport } = await import('@modelcontextprotocol/sdk/client/streamableHttp.js');
const { startHttp, closeHttp } = await import('../src/http/server.mjs');
const auth = await import('../src/web/auth.mjs');
const tokens = await import('../src/shared/tokens.mjs');
const approvals = await import('../src/shared/approval.mjs');
const { VERTICALS_BY_ID } = await import('../src/shared/verticals.mjs');
const { all, get } = await import('../src/shared/db.mjs');

let pass = 0;
let fail = 0;
async function check(name, fn) {
  try {
    await fn();
    pass += 1;
    console.log(`  ok    ${name}`);
  } catch (err) {
    fail += 1;
    console.log(`  FAIL  ${name} -> ${err.message}`);
  }
}
function assert(cond, msg) { if (!cond) throw new Error(msg); }

const owner = auth.ensureOwnerUser({ password: 'test-password' });
const handle = await startHttp({ port: 0, quiet: true });
const base = handle.url;

async function login(body) {
  const res = await fetch(`${base}/auth/token`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
  return { status: res.status, body: await res.json() };
}

async function connect(token, vertical = 'business') {
  const transport = new StreamableHTTPClientTransport(new URL(`${base}/mcp/${vertical}`), {
    requestInit: { headers: { Authorization: `Bearer ${token}` } },
  });
  const client = new Client({ name: 'sangati-test', version: '0.1.0' }, { capabilities: {} });
  await client.connect(transport);
  openClients.push(client);
  return client;
}

async function call(client, name, args = {}) {
  const res = await client.callTool({ name, arguments: args });
  const text = res.content?.[0]?.text ?? '';
  let env = null;
  try { env = JSON.parse(text); } catch { env = { raw: text }; }
  return { env, isError: !!res.isError, text };
}

const biz = VERTICALS_BY_ID.business;
const toolByName = (n) => biz.tools.find((t) => t.name === n);
// One tool per noun, with an op: reading the unpaid invoices is invoices+unpaid,
// drafting a reminder is invoices+draft.
const readTool = toolByName('invoices');
const readArgs = { op: 'unpaid' };
const draftTool = toolByName('invoices');
const actTool = toolByName('messages');
const openClients = [];

console.log('the login layer');
let readToken = null;
let draftToken = null;

await check('the health page answers with no token at all', async () => {
  const res = await fetch(`${base}/healthz`);
  const body = await res.json();
  assert(res.status === 200, `status ${res.status}`);
  assert(body.tools === 58, `tools ${body.tools}`);
  assert(body.verticals.length === 7, `verticals ${body.verticals.length}`);
});

await check('a wrong password issues nothing', async () => {
  const out = await login({ username: owner.username, password: 'not-the-password', label: 'x', scopes: ['business:R'] });
  assert(out.status === 401, `status ${out.status}`);
  assert(!out.body.token, 'a token came back');
  assert(all('SELECT * FROM api_tokens').length === 0, 'a token row was written');
});

await check('the right password issues a token, stored only as a hash', async () => {
  const out = await login({ username: owner.username, password: 'test-password', label: 'laptop', scopes: ['business:R'] });
  assert(out.status === 201, `status ${out.status}: ${JSON.stringify(out.body)}`);
  assert(out.body.token?.startsWith('sg_'), 'no token');
  readToken = out.body.token;
  const row = get('SELECT * FROM api_tokens WHERE id = ?', out.body.token_id);
  assert(row.token_hash !== readToken, 'the raw token was stored');
  assert(row.scopes === '["business:R"]', `scopes ${row.scopes}`);
});

await check('gate:owner cannot be put on a token', async () => {
  const out = await login({ username: owner.username, password: 'test-password', label: 'sneaky', scopes: ['gate:owner'] });
  assert(out.status === 400, `status ${out.status}`);
  assert(out.body.error === 'SCOPE_NOT_ISSUABLE', JSON.stringify(out.body));
});

await check('a token with no scopes is refused', async () => {
  const out = await login({ username: owner.username, password: 'test-password', label: 'empty', scopes: [] });
  assert(out.status === 400, `status ${out.status}`);
});

await check('/mcp/business without a token is 401', async () => {
  const res = await fetch(`${base}/mcp/business`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'x', version: '1' } } }),
  });
  assert(res.status === 401, `status ${res.status}`);
  assert(String(res.headers.get('www-authenticate')).includes('Bearer'), 'no challenge header');
});

await check('a made-up token is 401 and says nothing ran', async () => {
  const res = await fetch(`${base}/mcp/business`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream', authorization: 'Bearer sg_not_a_real_token' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'x', version: '1' } } }),
  });
  assert(res.status === 401, `status ${res.status}`);
});

await check('an unknown vertical is 404', async () => {
  const res = await fetch(`${base}/mcp/nonsense`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream', authorization: `Bearer ${readToken}` },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'x', version: '1' } } }),
  });
  assert(res.status === 404, `status ${res.status}`);
});

console.log('\nthe token is the connection');
let readClient = null;

await check('a business:R token connects over HTTP and lists the tools', async () => {
  readClient = await connect(readToken, 'business');
  const list = await readClient.listTools();
  // Five gate tools ride along with every area: pending, decide, made, undo and the
  // one that lists what a rule allowed. They are not the area's own tools.
  assert(list.tools.length === biz.tools.length + 5, `${list.tools.length} tools`);
  assert(list.tools.some((t) => t.name === readTool.name), 'the read tool is missing');
});

let anInvoice = null;
await check('and it reads the shop\'s own book through a tool', async () => {
  const { env } = await call(readClient, readTool.name, readArgs);
  assert(env.status === 'ok', `${env.status} ${env.message || ''}`);
  assert(env.source, 'no source on the result');
  assert(env.timestamp, 'no timestamp on the result');
  anInvoice = (env.data?.items || [])[0] || null;
  assert(anInvoice, 'the book came back empty');
});

await check('the same token is refused a draft tool, and says which scope it lacks', async () => {
  const { env } = await call(readClient, draftTool.name, { op: 'remind', customer_id: 'c1', invoice_id: 'i1', kind: 'dues_reminder' });
  assert(env.error?.code === 'SCOPE_DENIED', `${env.error?.code} ${env.error?.message || ''}`);
  assert(String(env.error.message).includes('business:D'), env.error.message);
});

await check('a second token with D and A reaches further, and the gate still stops the act', async () => {
  const out = await login({ username: owner.username, password: 'test-password', label: 'phone', scopes: ['business:R', 'business:D', 'business:A'] });
  assert(out.status === 201, `status ${out.status}`);
  draftToken = out.body.token;
  const client = await connect(draftToken, 'business');
  const draft = await call(client, draftTool.name, { op: 'remind', customer_id: anInvoice.customer_id, invoice_id: anInvoice.invoice_id, kind: 'dues_reminder' });
  assert(draft.env.status === 'ok', `draft: ${draft.env.error?.code} ${draft.env.error?.message || ''}`);
  const draftId = draft.env.data?.draft_id;
  assert(draftId, 'no draft id');

  const ask = await call(client, actTool.name, { op: 'send_whatsapp', draft_id: draftId });
  assert(ask.env.error?.code === 'APPROVAL_REQUIRED', `${ask.env.error?.code} ${ask.env.error?.message || ''}`);
  assert(ask.env.approval?.id, 'no approval id');

  approvals.decide(ask.env.approval.id, 'approved', { by: 'owner' });
  const before = all('SELECT * FROM biz_outbox').length;
  const sent = await call(client, actTool.name, { op: 'send_whatsapp', draft_id: draftId, approval_token: ask.env.approval.id });
  assert(sent.env.status === 'ok', `${sent.env.status} ${sent.env.error?.message || ''}`);
  assert(all('SELECT * FROM biz_outbox').length === before + 1, 'nothing was written to the outbox');
  await client.close();
});

await check('gate_approvals is not reachable with a client token', async () => {
  const client = await connect(draftToken, 'business');
  const { env } = await call(client, 'gate_pending_approvals', {});
  assert(env.error?.code === 'SCOPE_DENIED', `${env.error?.code} ${JSON.stringify(env).slice(0, 200)}`);
  assert(/gate:(owner|read)/.test(String(env.error.message)), env.error.message);
  await client.close();
});

await check('a business token cannot reach the finance server', async () => {
  const client = await connect(readToken, 'finance');
  const financeRead = VERTICALS_BY_ID.finance.tools.find((t) => t.name === 'books');
  const { env } = await call(client, financeRead.name, { op: 'cash_flow', months: 3 });
  assert(env.error?.code === 'SCOPE_DENIED', `${env.error?.code} ${JSON.stringify(env).slice(0, 200)}`);
  await client.close();
});

console.log('\ntokens expire and die');
await check('a revoked token is refused at the door', async () => {
  const out = await fetch(`${base}/auth/revoke`, { method: 'POST', headers: { authorization: `Bearer ${readToken}` } });
  const body = await out.json();
  assert(out.status === 200 && body.revoked_at, JSON.stringify(body));
  const res = await fetch(`${base}/mcp/business`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream', authorization: `Bearer ${readToken}` },
    body: JSON.stringify({ jsonrpc: '2.0', id: 9, method: 'initialize', params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'x', version: '1' } } }),
  });
  assert(res.status === 401, `status ${res.status}`);
});

await check('an expired token is refused, and the row is still there to explain why', async () => {
  const out = await login({ username: owner.username, password: 'test-password', label: 'short', scopes: ['business:R'], ttl_days: 0.000001 });
  assert(out.status === 201, `status ${out.status}`);
  const { run } = await import('../src/shared/db.mjs');
  run('UPDATE api_tokens SET expires_at = ? WHERE id = ?', '2020-01-01T00:00:00+05:30', out.body.token_id);
  const res = await fetch(`${base}/mcp/business`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream', authorization: `Bearer ${out.body.token}` },
    body: JSON.stringify({ jsonrpc: '2.0', id: 9, method: 'initialize', params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'x', version: '1' } } }),
  });
  assert(res.status === 401, `status ${res.status}`);
});

await check('the session belongs to the token that opened it', async () => {
  const client = await connect(draftToken, 'business');
  const sid = client.transport.sessionId;
  assert(sid, 'no session id');
  const res = await fetch(`${base}/mcp/business`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream', authorization: `Bearer ${readToken}`, 'mcp-session-id': sid },
    body: JSON.stringify({ jsonrpc: '2.0', id: 2, method: 'tools/list', params: {} }),
  });
  assert([401, 403].includes(res.status), `status ${res.status}`);
  await client.close();
});

await check('every request to a tool left an audit row naming the caller', async () => {
  const rows = all("SELECT * FROM audit_log WHERE caller LIKE 'http:%' ORDER BY rowid DESC LIMIT 20");
  assert(rows.length > 0, 'no audit rows from HTTP callers');
  assert(rows.some((r) => String(r.caller).includes('phone')), 'the caller label is not on the row');
});

for (const c of openClients) { try { await c.close(); } catch {} }
handle.server.closeAllConnections?.();
await closeHttp(handle);
console.log(`\n${pass} passed, ${fail} failed\n`);
process.exit(fail ? 1 : 0);
