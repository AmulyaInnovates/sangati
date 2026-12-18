// One MCP connection per signed-in account.
//
// The client connects once. The token names the person; that person's book says
// which areas are in force; this handler builds a server from exactly those areas,
// inside that account's own book, and re-reads it on every request, so an upgrade
// or a lapse takes effect without reconnecting.
//
// The token is checked the way the rest of this site checks one: a Clerk session
// or OAuth access token, verified against the instance's published keys, with the
// subject as the account. No two accounts are linked by matching email addresses,
// and signing in here grants no Google service.
//
// The verifier is injectable so a test can drive this file with a synthetic
// subject and a throwaway book. The default is the real one.
import '../../api/_env.mjs';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import { cors, limited, ready, tooBig } from '../../api/_remote.mjs';
import { withBook, withDurable, durableUrl } from '../shared/book-store.mjs';
import { bookAccountFor } from '../shared/book-binding.mjs';
import { verifySession } from '../../api/_clerk.mjs';
import { entitledAreas, ensureEarlyAccess } from '../shared/entitlements.mjs';
import { AREAS as ALL_AREAS } from '../shared/licence.mjs';
import { buildAccountServer } from './account.mjs';
import { withEntitledAreas } from '../shared/licence.mjs';
import { configuredResource } from '../shared/protected-resource.mjs';
import { makeStore } from '../shared/oauth-server.mjs';
import { all, get, run } from '../shared/db.mjs';

// Our own OAuth access tokens, kept in the deployment's system book. A licence key
// or a Clerk session token is checked first and unchanged; this is the third way
// in, and it is the one a connector registered for itself uses.
export async function resolveOwnToken(token) {
  if (!token || !token.startsWith('sg_at_')) return null;
  return withBook(async () => makeStore({ all, get, run }).resolveAccess(token), { account: '_oauth' });
}

export const RESOURCE_METADATA_PATH = '/.well-known/oauth-protected-resource';

function bearer(req) {
  const m = /^Bearer\s+([^\s]+)$/i.exec(String(req.headers.authorization || ''));
  return m ? m[1] : null;
}

export function makeAccountHandler({ verify = verifySession, limit = limited, resolveOwn = resolveOwnToken } = {}) {
  return async function accountHandler(req, res) {
    cors(res);
    try {
      if (req.method === 'OPTIONS') { res.status(204).end(); return; }
      if (tooBig(req, res)) return;
      const token = bearer(req);
      // A token minted for another resource, or a website session token, must not
      // open this endpoint. The audience is the resource this deployment is
      // configured to be, the same value the metadata document advertises. With
      // no such value the endpoint refuses every call rather than accepting a
      // token whose audience nobody checked: fail closed, not fail open.
      const audience = configuredResource();
      if (!audience) {
        res.status(503).json({ error: 'MCP_NOT_CONFIGURED', message: 'This endpoint has not been told which resource it is, so it refuses every call. Set SANGATI_MCP_RESOURCE.' });
        return;
      }
      let check = token ? await verify(token, { audience }) : { ok: false, reason: 'no token' };
      if ((!check || !check.ok) && token) {
        const own = await resolveOwn(token);
        if (own) check = { ok: true, sub: own.userId, reason: null };
      }
      if (!check || !check.ok || !check.sub) {
        // A 401 with this header is what starts sign-in in a client that speaks
        // the MCP authorization spec.
        // The metadata address is written out in full: a bare path is not a URL a
        // client is required to resolve, and a client that cannot resolve it never
        // starts the sign-in at all.
        res.setHeader('www-authenticate', `Bearer resource_metadata="${String(audience).replace(/\/api\/mcp-account\/?$/, '')}${RESOURCE_METADATA_PATH}"`);
        res.status(401).json({ error: 'AUTH_REQUIRED', message: `Sign in to Sangati to connect.${check && check.reason ? ` (${check.reason})` : ''}` });
        return;
      }
      if (req.method !== 'POST') {
        res.setHeader('allow', 'POST, OPTIONS');
        res.status(405).json({ error: 'METHOD_NOT_ALLOWED', message: 'This endpoint answers MCP over POST.' });
        return;
      }
      // The same limiter the per-area endpoint uses, keyed by the person, so one
      // account cannot hammer the endpoint through a shared connection.
      if (await limit(req, res, check.sub)) return;
      // The verified subject picks the book. A binding, if this person has one,
      // says their records live in another book; without one it is their own.
      let account = String(check.sub);
      if (durableUrl()) {
        try {
          account = (await withDurable((client) => bookAccountFor(account, { client }))) || account;
        } catch (err) {
          process.stderr.write(`[sangati-account-http] binding lookup failed: ${err && (err.code || err.message)}\n`);
        }
      }
      // The book is chosen from the verified subject, and everything below runs
      // inside it: this account's rows, never another's.
      await withBook(async () => {
        await ready();
        // Leave the same mark the per-area endpoint leaves, so the account page can
        // tell a person their connector has reached us.
        try {
          run("INSERT INTO settings (key, value) VALUES ('mcp_last_call', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value", new Date().toISOString());
          const held = get("SELECT value FROM settings WHERE key = 'mcp_areas'");
          const seen = new Set(held ? JSON.parse(held.value) : []);
          seen.add('account');
          run("INSERT INTO settings (key, value) VALUES ('mcp_areas', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value", JSON.stringify([...seen]));
        } catch { /* a mark is a convenience, never a reason to refuse a call */ }
        // An account seen here for the first time, before payments open, is given
        // every area free, as real licence rows. Without this a person can sign
        // in, connect, and find all seven areas switched off with no way to put
        // one on, because the page can remove an area but cannot add one.
        const granted = ensureEarlyAccess(account);
        if (granted.granted) process.stderr.write(`[sangati-account-http] early access: granted ${granted.granted} areas to ${account}\n`);
        // Every area's tools are on the connection, whatever the book says, so a
        // connector that has just been approved has something to show. What the
        // book decides is whether a call does the work or answers with one plain
        // sentence saying the area is off and that it can come back when payments open.
        const areas = entitledAreas(account);
        const { server } = buildAccountServer({ account, areas: ALL_AREAS, active: areas, caller: `http:${account}`, log: (m) => process.stderr.write(`[sangati-account-http] ${m}\n`) });
        const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined });
        res.on('close', () => { transport.close().catch(() => {}); server.close().catch(() => {}); });
        await server.connect(transport);
        const parsed = req.body && typeof req.body === 'object' ? req.body : undefined;
        await withEntitledAreas(areas, () => transport.handleRequest(req, res, parsed));
      }, { account });
    } catch (err) {
      if (!res.headersSent) res.status(500).json({ error: 'ACCOUNT_MCP_FAILED', message: String(err && err.message || err).slice(0, 200) });
    }
  };
}

export default makeAccountHandler();
