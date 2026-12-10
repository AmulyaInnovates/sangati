// The tree over HTTP.
//
// Stdio is fine for one client on one machine. This is the same six MCP servers
// reachable over the network, with the two things that makes necessary:
//
//   a login layer   POST /auth/token trades the owner's username and password
//                   for a per-client token that carries an explicit scope set.
//                   A local identity provider, not Google: it is the shop's own
//                   owner login, the same one the billing tool uses.
//
//   a transport     POST /mcp/<vertical> speaks MCP's Streamable HTTP transport.
//                   Every request carries "Authorization: Bearer <token>"; the
//                   token's scopes become the connection's grants, so the same
//                   registry check that guards stdio guards this too.
//
// Nothing here widens what a tool can do. A token that holds business:R can read
// the book and nothing else, and no token can ever hold gate:owner.

import { createServer } from 'node:http';
import { randomUUID } from 'node:crypto';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import { VERTICALS, VERTICALS_BY_ID, totalTools } from '../shared/verticals.mjs';
import { ScopeSet } from '../shared/scopes.mjs';
import { buildServer } from '../servers/factory.mjs';
import { ensureSeeded } from '../shared/db.mjs';
import * as tokens from '../shared/tokens.mjs';
import * as auth from '../web/auth.mjs';

const MAX_BODY = 1_000_000;
const PROTOCOL = '2025-06-18';

function readBody(req) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on('data', (c) => {
      size += c.length;
      if (size > MAX_BODY) { reject(new Error('Body too large.')); req.destroy(); return; }
      chunks.push(c);
    });
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    req.on('error', reject);
  });
}

async function readJson(req) {
  const text = await readBody(req);
  if (!text.trim()) return {};
  try { return JSON.parse(text); } catch { throw Object.assign(new Error('Body is not JSON.'), { status: 400 }); }
}

function sendJson(res, status, body, headers = {}) {
  const buf = Buffer.from(JSON.stringify(body, null, 2) + '\n');
  res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'content-length': buf.length, 'cache-control': 'no-store', ...headers });
  res.end(buf);
}

function bearer(req) {
  const raw = String(req.headers.authorization || '');
  const m = raw.match(/^Bearer\s+(.+)$/i);
  return m ? m[1].trim() : null;
}

function challenge(res, code, message) {
  return sendJson(res, 401, { error: code, message }, {
    'www-authenticate': 'Bearer realm="sangati", error="invalid_token"',
  });
}

export async function startHttp({ port = 7790, host = '127.0.0.1', quiet = false } = {}) {
  await ensureSeeded();
  const log = quiet ? () => {} : (m) => process.stderr.write(`[sangati-http] ${m}\n`);
  const sessions = new Map(); // session id -> { transport, server, tokenId, vertical }

  async function openSession(verticalId, token, req, res) {
    const vertical = VERTICALS_BY_ID[verticalId];
    const grants = new ScopeSet(token.scopes);
    const { server } = buildServer(verticalId, { caller: `http:${token.label}`, grants, log });
    const transport = new StreamableHTTPServerTransport({
      sessionIdGenerator: () => randomUUID(),
      onsessioninitialized: (sid) => {
        sessions.set(sid, { transport, server, tokenId: token.id, vertical: verticalId, opened_at: new Date().toISOString() });
        log(`${vertical.mcpName}: session ${sid} for "${token.label}" (${token.scopes.join(', ') || 'no scopes'})`);
      },
    });
    transport.onclose = () => {
      if (transport.sessionId) sessions.delete(transport.sessionId);
    };
    await server.connect(transport);
    await transport.handleRequest(req, res);
  }

  async function handle(req, res) {
    const url = new URL(req.url, 'http://localhost');
    const path = url.pathname.replace(/\/+$/, '') || '/';

    if (path === '/healthz') {
      return sendJson(res, 200, {
        ok: true,
        service: 'sangati-mcp',
        verticals: VERTICALS.map((v) => ({ id: v.id, mcp_name: v.mcpName, tools: v.tools.length })),
        tools: totalTools(),
        sessions_open: sessions.size,
        transport: 'streamable-http',
        protocol: PROTOCOL,
      });
    }

    if (path === '/') {
      return sendJson(res, 200, {
        name: 'Sangati MCP over HTTP',
        what: 'Six MCP servers, one per vertical, reachable at /mcp/<vertical> with a bearer token.',
        login: 'POST /auth/token {username, password, label, scopes} -> a token, shown once.',
        scopes: tokens.issuableScopes(),
        gate: 'gate:owner is never issued to a token. The owner approves through the gate, not through a client.',
        tools: totalTools(),
      });
    }

    // ---- the login layer -------------------------------------------------
    if (path === '/auth/token' && req.method === 'POST') {
      const body = await readJson(req);
      const user = auth.verifyLogin(body.username, body.password);
      if (!user) {
        log(`login failed for "${String(body.username || '').slice(0, 40)}"`);
        return sendJson(res, 401, { error: 'LOGIN_FAILED', message: 'Username or password is wrong. No token was issued.' });
      }
      const issued = tokens.createToken({ userId: user.id, label: body.label, scopes: body.scopes, ttlDays: body.ttl_days ?? tokens.DEFAULT_TTL_DAYS });
      if (!issued.ok) return sendJson(res, 400, { error: issued.code, message: issued.message });
      log(`issued token ${issued.id} to "${issued.label}" with ${issued.scopes.join(', ')}`);
      return sendJson(res, 201, {
        token: issued.token,
        token_id: issued.id,
        label: issued.label,
        scopes: issued.scopes,
        expires_at: issued.expires_at,
        note: 'This is the only time the token is shown. Send it as "Authorization: Bearer <token>".',
      });
    }

    if (path === '/auth/revoke' && req.method === 'POST') {
      const raw = bearer(req);
      const token = tokens.resolveToken(raw);
      if (!token || !token.ok) return challenge(res, token?.code || 'INVALID_TOKEN', token?.message || 'No live token on this request.');
      const out = tokens.revokeToken(token.id);
      return sendJson(res, 200, out);
    }

    // ---- the MCP transport ----------------------------------------------
    const m = path.match(/^\/mcp\/([a-z]+)$/);
    if (m) {
      const verticalId = m[1];
      if (!VERTICALS_BY_ID[verticalId]) {
        return sendJson(res, 404, { error: 'NO_SUCH_VERTICAL', message: `No vertical "${verticalId}". Try: ${VERTICALS.map((v) => v.id).join(', ')}.` });
      }
      const raw = bearer(req);
      if (!raw) return challenge(res, 'NO_TOKEN', 'This endpoint needs "Authorization: Bearer <token>". Get one at POST /auth/token.');
      const token = tokens.resolveToken(raw);
      if (!token) return challenge(res, 'INVALID_TOKEN', 'That token is not one of ours. Nothing ran.');
      if (!token.ok) return challenge(res, token.code, token.message);

      const sid = req.headers['mcp-session-id'];
      if (sid) {
        const session = sessions.get(String(sid));
        if (!session) return sendJson(res, 404, { error: 'NO_SUCH_SESSION', message: 'That session is gone. Send a fresh initialize without Mcp-Session-Id.' });
        if (session.tokenId !== token.id) return sendJson(res, 403, { error: 'SESSION_NOT_YOURS', message: 'That session belongs to a different token.' });
        return session.transport.handleRequest(req, res);
      }
      return openSession(verticalId, token, req, res);
    }

    return sendJson(res, 404, { error: 'NOT_FOUND', message: `No route for ${req.method} ${path}.` });
  }

  const server = createServer((req, res) => {
    handle(req, res).catch((err) => {
      const status = err.status || 500;
      log(`error: ${err.message}`);
      if (!res.headersSent) sendJson(res, status, { error: status === 400 ? 'BAD_REQUEST' : 'INTERNAL', message: err.message });
      else res.end();
    });
  });

  await new Promise((resolve) => server.listen(port, host, resolve));
  const actual = server.address().port;
  const url = `http://${host}:${actual}`;
  if (!quiet) process.stderr.write(`[sangati-http] listening on ${url} · ${totalTools()} tools · POST /auth/token then POST /mcp/<vertical>\n`);
  return { server, url, port: actual, sessions };
}

export function closeHttp(handle) {
  return new Promise((resolve) => handle.server.close(() => resolve()));
}
