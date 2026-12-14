// The deployed account endpoint. Two jobs, in this order: work out who is
// asking, then turn a licence key into what the page shows.
//
// Who is asking comes only from the Authorization header, and only after the
// Clerk session token in it verifies against Clerk's published keys. A user id
// written in the query string, the body or the page is ignored completely.
//
// The licence key is checked with the public half only, so this function cannot
// mint or extend a licence. No database, no session store, no secret key.

import { accountPayload } from '../src/shared/account-payload.mjs';
import { withBook } from '../src/shared/book-store.mjs';
import { storedFor } from '../src/shared/stored.mjs';
import { verifySession } from './_clerk.mjs';
import accountEndpoint from '../src/servers/account-endpoint.mjs';
import protectedResource from '../src/shared/protected-resource.mjs';
import './_env.mjs';

// Three URLs, one function. A Vercel deployment on this plan may carry twelve
// serverless functions, and the account MCP endpoint and the metadata document
// would have made thirteen. They are routes, not separate programs, so they are
// dispatched here and reachable at their own paths through the rewrites in
// vercel.json.
export default async function handler(req, res) {
  const url0 = new URL(req.url, 'https://' + (req.headers.host || 'localhost'));
  const route = url0.searchParams.get('__route') || '';
  if (route === 'mcp-account' || url0.pathname === '/api/mcp-account') return accountEndpoint(req, res);
  if (route === 'resource' || url0.pathname.startsWith('/.well-known/oauth-protected-resource')) return protectedResource(req, res);
  if (req.method !== 'GET') { res.status(405).json({ error: 'method not allowed' }); return; }
  const url = new URL(req.url, 'https://' + (req.headers.host || 'localhost'));
  // The dashboard sends the licence in x-licence-key. The query form stays as a
  // fallback for a link someone was handed, but it is never the page's own way of
  // asking: a key in a URL is a key in a log.
  const key = String(req.headers['x-licence-key'] || '') || url.searchParams.get('key') || '';

  let user = null;
  const header = req.headers.authorization || req.headers.Authorization || '';
  const token = /^Bearer\s+(.+)$/i.exec(String(header));
  if (token) {
    const session = await verifySession(token[1]);
    if (session.ok) user = { id: session.sub, email: null };
  }

  res.setHeader('cache-control', 'no-store');
  const payload = accountPayload(key, { user });
  // What the AI is working from, read from this account's own book and its own
  // files. A page that shows nothing here is an account with nothing stored yet,
  // which is the honest state of a new key.
  if (payload.signed_in && payload.account) {
    try {
      payload.stored = await withBook(() => storedFor(payload.account.id), { account: payload.account.id });
    } catch (err) {
      process.stderr.write(`[sangati-account] stored read failed: ${err && (err.code || err.message)}\n`);
      payload.stored = { counts: [], files: [], note: 'The book could not be read just now.' };
    }
  }
  res.status(200).json(payload);
}
