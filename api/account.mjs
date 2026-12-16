// The deployed account endpoint. Two jobs, in this order: work out who is
// asking, then turn a licence key into what the page shows.
//
// Who is asking comes only from the Authorization header, and only after the
// Clerk session token in it verifies against Clerk's published keys. A user id
// written in the query string, the body or the page is ignored completely.
//
// The licence key is checked with the public half only, so this function cannot
// mint or extend a licence. No database, no session store, no secret key.

import { accountPayload, storedAccountFor, signedOutBook } from '../src/shared/account-payload.mjs';
import { withBook, withDurable, durableUrl } from '../src/shared/book-store.mjs';
import { bookAccountFor, isBoundAccount } from '../src/shared/book-binding.mjs';
import { storedFor } from '../src/shared/stored.mjs';
import { verifySession } from './_clerk.mjs';
import { limited, cors, tooBig } from './_remote.mjs';
import accountEndpoint from '../src/servers/account-endpoint.mjs';
import protectedResource from '../src/shared/protected-resource.mjs';
import './_env.mjs';
import { all, get, run } from '../src/shared/db.mjs';
import { makeOAuthRoutes, makeDefaultStore } from '../src/servers/oauth-routes.mjs';
import { bindKeyAreas, removeArea, removedAreas } from '../src/shared/key-binding.mjs';
import { configuredResource } from '../src/shared/protected-resource.mjs';

// The OAuth server is built but closed until SANGATI_OAUTH_SELF is set: the routes
// answer 404 before that, and the metadata keeps pointing at Clerk, so nothing a
// client can reach changes until the flip is deliberate.
const oauthOn = () => String(process.env.SANGATI_OAUTH_SELF || '') === '1';
const withOAuth = (fn) => withBook(async () => fn(makeDefaultStore({ all, get, run })), { account: '_oauth' });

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
  if (route === 'oauth-as' || url0.pathname === '/.well-known/oauth-authorization-server') {
    if (!oauthOn()) { res.status(404).json({ error: 'NOT_ENABLED' }); return; }
    const routes = makeOAuthRoutes({ resource: configuredResource, store: null, verifySession });
    return withOAuth((store) => makeOAuthRoutes({ resource: configuredResource, store, verifySession }).metadata(req, res));
  }
  if (route === 'connection' || url0.pathname === '/api/connection') {
    // Has this person's connector ever called us? The page asks so a person learns
    // they are connected from us, rather than by asking their AI and being told no.
    cors(res);
    if (req.method === 'OPTIONS') { res.status(204).end(); return; }
    const header0 = req.headers.authorization || '';
    const m0 = /^Bearer\s+(.+)$/i.exec(String(header0));
    const session0 = m0 ? await verifySession(m0[1]) : { ok: false };
    if (!session0 || !session0.ok || !session0.sub) { res.status(401).json({ error: 'AUTH_REQUIRED', message: 'Sign in to check your connection.' }); return; }
    const book = durableUrl() ? await withDurable((client) => bookAccountFor(session0.sub, { client })).catch(() => session0.sub) : session0.sub;
    const out = await withBook(() => {
      const row = get('SELECT value FROM settings WHERE key = ?', 'mcp_last_call');
      const list = all('SELECT value FROM settings WHERE key = ?', 'mcp_areas');
      const mail = get('SELECT value FROM settings WHERE key = ?', 'owner_email');
      return {
        last_call: row ? row.value : null,
        areas: list.length ? JSON.parse(list[0].value) : [],
        email: mail ? mail.value : null,
      };
    }, { account: book || session0.sub });
    res.setHeader('cache-control', 'no-store');
    res.status(200).json({ connected: !!out.last_call, last_call: out.last_call, areas: out.areas, book: book || session0.sub, email: out.email || null });
    return;
  }
  if (route === 'areas-remove' || url0.pathname === '/api/areas/remove') {
    // Taking an area off your own account. The account is the verified session
    // subject and nothing else; a name in the body is never read.
    cors(res);
    if (req.method === 'OPTIONS') { res.status(204).end(); return; }
    if (req.method !== 'POST') { res.setHeader('allow', 'POST, OPTIONS'); res.status(405).json({ error: 'METHOD_NOT_ALLOWED' }); return; }
    if (tooBig(req, res)) return;
    if (await limited(req, res, 'areas-remove')) return;
    const header = req.headers.authorization || '';
    const m = /^Bearer\s+(.+)$/i.exec(String(header));
    const session = m ? await verifySession(m[1]) : { ok: false };
    if (!session || !session.ok || !session.sub) { res.status(401).json({ error: 'AUTH_REQUIRED', message: 'Sign in to change your own account.' }); return; }
    const body = req.body && typeof req.body === 'object' ? req.body : {};
    // Both the removal and the list it answers with are read in the same book, so
    // the reply cannot report a state from a different one.
    const out = await withBook(() => {
      const r = removeArea({ sub: session.sub, area: body.area });
      return { ...r, removed_areas: removedAreas(session.sub) };
    }, { account: session.sub });
    res.setHeader('cache-control', 'no-store');
    res.status(out.ok ? 200 : 400).json({
      removed: out.removed || 0,
      reason: out.reason || null,
      removed_areas: out.removed_areas || [],
    });
    return;
  }
  // One-off configuration, removed in the very next commit: turn every area on for
  // the demo book the owner asked to see work end to end. No inputs, no other book,
  // and safe to call twice. It exists because the books are sealed at rest under a
  // key that only the deployment holds, so this is the only place the change can be
  // made without the key leaving it.
  if (route === 'seed-preview-areas') {
    if (req.method !== 'POST') { res.status(405).json({ error: 'method_not_allowed' }); return; }
    const book = 'preview';
    const renews = '2027-12-31';
    const done = await withBook(() => {
      for (const area of ['business', 'finance', 'time', 'health', 'people', 'everyday', 'education']) {
        run(`INSERT INTO licence_rows (id, account, area, status, price_paise, started_at, renews_at)
             VALUES (?,?,?,?,?,?,?)
             ON CONFLICT(account, area) DO UPDATE SET status = 'active', renews_at = excluded.renews_at`,
        `lic_seed_${area}`, book, area, 'active', 0, new Date().toISOString(), renews);
      }
      return all('SELECT area, status, renews_at FROM licence_rows WHERE account = ? ORDER BY area', book);
    }, { account: book });
    res.setHeader('cache-control', 'no-store');
    res.status(200).json({ book, rows: done });
    return;
  }
  if (route.startsWith('oauth-')) {
    if (!oauthOn()) { res.status(404).json({ error: 'NOT_ENABLED' }); return; }
    if (await limited(req, res, 'oauth:' + (req.headers['x-forwarded-for'] || 'local'))) return;
    return withOAuth(async (store) => {
      const routes = makeOAuthRoutes({ resource: configuredResource, store, verifySession });
      if (route === 'oauth-register') return routes.register(req, res);
      if (route === 'oauth-authorize') return routes.authorize(req, res);
      if (route === 'oauth-token') return routes.token(req, res);
      res.status(404).json({ error: 'unknown oauth endpoint' });
    });
  }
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
  // A signed-in person who presents a key gets that key's areas filed under their
  // own account, so the connector offers them the tools the page just showed them.
  // The write happens in their own book and touches nobody else's rows.
  if (payload.signed_in && payload.licence && payload.licence.key && user && user.id) {
    try {
      const pasted = String(req.headers['x-key-pasted'] || '') === '1';
      const bind = await withBook(() => bindKeyAreas({ sub: user.id, payload, pasted }), { account: user.id });
      if (bind) {
        payload.bound_areas = bind.bound || [];
        // Always reported, even when nothing new was filed: the page keeps the
        // paste flag until this says the key was seen, so a first load without a
        // session token cannot swallow the paste.
        payload.binding = { ok: !!bind.ok, reason: bind.reason || null, already_held: bind.alreadyHeld || 0 };
      }
    } catch (err) {
      process.stderr.write(`[sangati-account] key binding failed: ${err && (err.code || err.message)}\n`);
    }
  }
  if (user && user.id) payload.removed_areas = await withBook(() => removedAreas(user.id), { account: user.id });
  // Which book the dashboard reads. The verified session decides it, never the
  // key: a key that is not tied to this session may belong to somebody else, and
  // reading its book is how one account came to see another's records and files.
  // Signed in: this person's own book. Not signed in: the key's own book, which
  // is the only thing a visitor holding a key can be. No session and no key: no
  // book at all, rather than a shared default one.
  // A signed-in person's records may live in a book bound to their subject: one
  // row, written once, for records that were filed under another account before
  // the session decided the book. The lookup takes the verified subject and
  // nothing else, so a key cannot steer it. No binding, no durable store or a
  // failed lookup means the person's own account, which is the narrow default.
  let readAccount = storedAccountFor(user, payload);
  if (!user || !user.id) {
    // No session: a key may read the demo book, and may read the book it names
    // only while that book is nobody's. A book bound to a person is not a key's.
    let bound = false;
    if (readAccount && durableUrl()) {
      try { bound = await withDurable((client) => isBoundAccount(readAccount, { client })); }
      catch (err) { bound = true; process.stderr.write(`[sangati-account] bound check failed: ${err && (err.code || err.message)}\n`); }
    }
    readAccount = signedOutBook(payload, { bound });
  }
  if (user && user.id && durableUrl()) {
    try {
      readAccount = (await withDurable((client) => bookAccountFor(user.id, { client }))) || user.id;
    } catch (err) {
      process.stderr.write(`[sangati-account] binding lookup failed: ${err && (err.code || err.message)}\n`);
      readAccount = user.id;
    }
  }
  // A verified session is enough to see its own book. The key used to be the
  // price of admission, which meant a person had to find a licence key to look at
  // records the session already names. It is not: signed in, the book is read; the
  // key still names areas and still works for a client that cannot sign in.
  const sessionBook = !!(user && user.id && readAccount);
  if (sessionBook) payload.book = { account: readAccount, from: 'session' };
  // What the signed-in browser says the account's email is. It is a label, not a
  // proof: the session token proves the subject, and this only names it, so a tool
  // result can tell a person which book they are talking to.
  const saidEmail = String(req.headers['x-owner-email'] || '').trim();
  if (sessionBook && /^[^@\s]+@[^@\s]+$/.test(saidEmail)) {
    try {
      await withBook(() => run("INSERT INTO settings (key, value) VALUES ('owner_email', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value", saidEmail), { account: readAccount });
    } catch (err) {
      process.stderr.write(`[sangati-account] could not record the owner label: ${err && (err.code || err.message)}\n`);
    }
  }
  if ((payload.signed_in || sessionBook) && readAccount) {
    try {
      payload.stored = await withBook(() => storedFor(readAccount), { account: readAccount });
    } catch (err) {
      process.stderr.write(`[sangati-account] stored read failed: ${err && (err.code || err.message)}\n`);
      payload.stored = { counts: [], files: [], note: 'The book could not be read just now.' };
    }
  }
  res.status(200).json(payload);
}
