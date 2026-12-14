// The authorization server Sangati now runs for itself. Every test here is named
// for the failure it would catch, because this is the one file where a quiet
// mistake becomes a hole rather than a bug.
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createHash, randomBytes } from 'node:crypto';

const dir = mkdtempSync(join(tmpdir(), 'sangati-oauth-'));
process.env.SANGATI_DB = join(dir, 'test.db');
delete process.env.DATABASE_URL; delete process.env.POSTGRES_URL; delete process.env.SANGATI_DB_URL;

const { all, get, run } = await import('../src/shared/db.mjs');
const { makeStore, s256, sha256, MAX_CLIENTS, CODE_TTL_MS } = await import('../src/shared/oauth-server.mjs');
const { makeOAuthRoutes, authorizationServerDocument } = await import('../src/servers/oauth-routes.mjs');
const { resourceDocument, oauthSelf } = await import('../src/shared/protected-resource.mjs');

let pass = 0; const fails = [];
const ok = (name, cond, detail = '') => { if (cond) { pass += 1; } else { fails.push(name + (detail ? ' :: ' + detail : '')); } };

const RESOURCE = 'https://sangati.example/api/mcp-account';
const now0 = Date.now();
let clock = now0;
const store = makeStore({ all, get, run, now: () => clock });
const verifyGood = async (t) => (String(t) === 'session-good' ? { ok: true, sub: 'user-1' } : { ok: false, reason: 'not a session' });
const routes = makeOAuthRoutes({ resource: () => RESOURCE, store, verifySession: verifyGood, now: () => clock });

function makeRes() {
  const res = { code: 0, body: null, headers: {}, sent: null, redirected: null };
  res.status = (c) => { res.code = c; return res; };
  res.json = (b) => { res.body = b; return res; };
  res.send = (b) => { res.sent = b; return res; };
  res.setHeader = (k, v) => { res.headers[k.toLowerCase()] = v; return res; };
  res.redirect = (c, u) => { res.code = c; res.redirected = u; return res; };
  return res;
}
const makeReq = ({ method = 'GET', url = '/', body = null } = {}) => ({ method, url, body, headers: {} });
const verifier = randomBytes(32).toString('base64url');
const challenge = s256(verifier);
const post = (obj) => makeReq({ method: 'POST', url: '/oauth/token', body: obj });

// ---- registration --------------------------------------------------------
{
  const res = makeRes();
  await routes.register(makeReq({ method: 'POST', body: { redirect_uris: ['https://claude.ai/api/mcp/auth_callback'], client_name: 'Claude' } }), res);
  ok('register takes an https redirect uri and returns a client_id', res.code === 201 && /^[0-9a-f-]{36}$/.test(res.body.client_id || ''), JSON.stringify(res.body).slice(0, 120));
}
{
  const res = makeRes();
  await routes.register(makeReq({ method: 'POST', body: { redirect_uris: ['http://example.com/cb'] } }), res);
  ok('register refuses a plain http redirect that is not localhost', res.code === 400 && /https/.test(res.body.error_description || ''), String(res.code));
}
{
  const res = makeRes();
  await routes.register(makeReq({ method: 'POST', body: { redirect_uris: ['http://localhost:33418/callback'] } }), res);
  ok('register accepts a loopback redirect for a desktop client', res.code === 201, String(res.code));
}
{
  const res = makeRes();
  await routes.register(makeReq({ method: 'POST', body: { redirect_uris: [] } }), res);
  ok('register refuses an empty redirect_uris list', res.code === 400, String(res.code));
}
{
  // Fill to the cap with a tiny cap of our own, then one more.
  const small = makeOAuthRoutes({ resource: () => RESOURCE, store: { ...store, countClients: () => MAX_CLIENTS, addClient: () => {} }, verifySession: verifyGood });
  const res = makeRes();
  await small.register(makeReq({ method: 'POST', body: { redirect_uris: ['https://x.example/cb'] } }), res);
  ok('register stops at the client cap so the store cannot be filled', res.code === 429, String(res.code));
}

// ---- authorize -----------------------------------------------------------
const client = store.findClient(get("SELECT client_id FROM oauth_clients WHERE client_name = 'Claude'").client_id);
const goodQ = (over = {}) => {
  const p = new URLSearchParams({
    client_id: client.clientId, redirect_uri: client.redirectUris[0], response_type: 'code',
    code_challenge: challenge, code_challenge_method: 'S256', state: 'xyz', ...over,
  });
  return { method: 'GET', url: '/oauth/authorize?' + p.toString(), body: null, headers: {} };
};
{
  const res = makeRes();
  await routes.authorize(goodQ({ redirect_uri: 'https://evil.example/cb' }), res);
  ok('authorize refuses a redirect_uri the client never registered', res.code === 400 && !res.redirected, String(res.code));
}
{
  const res = makeRes();
  await routes.authorize(goodQ({ code_challenge: '', code_challenge_method: 'S256' }), res);
  ok('authorize refuses a request with no PKCE challenge', res.code === 400, String(res.code));
}
{
  const res = makeRes();
  await routes.authorize(goodQ({ code_challenge_method: 'plain' }), res);
  ok('authorize refuses code_challenge_method plain, so there is no downgrade', res.code === 400, String(res.code));
}
{
  const res = makeRes();
  await routes.authorize(goodQ(), res);
  ok('the consent page names the client and offers a refuse button', res.code === 200 && /Connect Claude to Sangati/.test(res.sent || '') && /id="refuse"/.test(res.sent || ''), String(res.code));
}
{
  const res = makeRes();
  await routes.authorize(makeReq({ method: 'POST', url: '/oauth/authorize', body: { ...Object.fromEntries(new URL(goodQ().url, 'https://x').searchParams), approve: '1', clerk_token: 'session-bad' } }), res);
  ok('allow without a verified sign-in grants nothing', res.code === 400 && !res.redirected, String(res.code));
}
let issuedCode = null;
{
  const res = makeRes();
  const q = Object.fromEntries(new URL(goodQ().url, 'https://x').searchParams);
  await routes.authorize(makeReq({ method: 'POST', url: '/oauth/authorize', body: { ...q, approve: '1', clerk_token: 'session-good' } }), res);
  const loc = res.redirected || '';
  issuedCode = new URL(loc).searchParams.get('code');
  ok('allow with a verified sign-in redirects back with a code and the state', res.code === 303 && !!issuedCode && new URL(loc).searchParams.get('state') === 'xyz', loc.slice(0, 80));
}
{
  const res = makeRes();
  const q = Object.fromEntries(new URL(goodQ().url, 'https://x').searchParams);
  await routes.authorize(makeReq({ method: 'POST', url: '/oauth/authorize', body: { ...q, approve: '0', clerk_token: 'session-good' } }), res);
  const loc = res.redirected || '';
  ok('refusing redirects back with access_denied and no code', res.code === 303 && /error=access_denied/.test(loc) && !/code=/.test(loc), loc.slice(0, 80));
}

// ---- token ---------------------------------------------------------------
{
  const res = makeRes();
  await routes.token(post({ grant_type: 'authorization_code', client_id: client.clientId, code: issuedCode, redirect_uri: 'https://claude.ai/api/mcp/other_callback', code_verifier: verifier }), res);
  ok('token refuses a redirect_uri that is not the exact one used at authorize', res.code === 400 && /redirect_uri/.test(res.body.error_description || ''), String(res.code));
}
{
  const res = makeRes();
  await routes.token(post({ grant_type: 'authorization_code', client_id: client.clientId, code: issuedCode, redirect_uri: client.redirectUris[0], code_verifier: randomBytes(32).toString('base64url') }), res);
  ok('token refuses a wrong PKCE verifier', res.code === 400 && /PKCE/.test(res.body.error_description || ''), String(res.code));
}
let tokens = null;
{
  const res = makeRes();
  await routes.token(post({ grant_type: 'authorization_code', client_id: client.clientId, code: issuedCode, redirect_uri: client.redirectUris[0], code_verifier: verifier }), res);
  tokens = res.body;
  ok('a good exchange issues an access token, a refresh token and a 30 day expiry', res.code === 200 && /^sg_at_/.test(tokens.access_token || '') && /^sg_rt_/.test(tokens.refresh_token || '') && tokens.expires_in === 2592000, JSON.stringify(tokens || {}).slice(0, 100));
}
{
  const res = makeRes();
  await routes.token(post({ grant_type: 'authorization_code', client_id: client.clientId, code: issuedCode, redirect_uri: client.redirectUris[0], code_verifier: verifier }), res);
  ok('a code cannot be used twice', res.code === 400 && /used/.test(res.body.error_description || ''), String(res.code));
}
{
  const rows = all('SELECT token_hash, kind FROM oauth_tokens');
  const hashes = rows.map((r) => r.token_hash);
  const plain = [tokens.access_token, tokens.refresh_token];
  ok('the store keeps only hashes, never the token itself', plain.every((t) => !hashes.includes(t)) && hashes.includes(sha256(tokens.access_token)), String(rows.length));
}
{
  const found = store.resolveAccess(tokens.access_token);
  ok('an access token resolves to the person it was issued for', !!found && found.userId === 'user-1', JSON.stringify(found));
}
{
  clock = now0 + 31 * 24 * 3600 * 1000;
  const found = store.resolveAccess(tokens.access_token);
  ok('an expired access token resolves to nobody', found === null, JSON.stringify(found));
  clock = now0;
}
{
  const res = makeRes();
  await routes.token(post({ grant_type: 'refresh_token', client_id: client.clientId, refresh_token: tokens.refresh_token }), res);
  ok('a refresh rotates into a new pair', res.code === 200 && res.body.refresh_token !== tokens.refresh_token, String(res.code));
  const rotated = res.body;
  const replay = makeRes();
  await routes.token(post({ grant_type: 'refresh_token', client_id: client.clientId, refresh_token: tokens.refresh_token }), replay);
  ok('replaying a used refresh token is refused', replay.code === 400 && /replayed/.test(replay.body.error_description || ''), String(replay.code));
  const afterFamily = store.resolveAccess(rotated.access_token);
  ok('replaying a used refresh token revokes the whole family, including the newest access token', afterFamily === null, JSON.stringify(afterFamily));
}

// ---- metadata ------------------------------------------------------------
{
  const doc = authorizationServerDocument(RESOURCE);
  ok('the metadata advertises a registration endpoint and S256 only', /\/oauth\/register$/.test(doc.registration_endpoint) && doc.code_challenge_methods_supported.join() === 'S256' && doc.token_endpoint_auth_methods_supported.join() === 'none', JSON.stringify(doc).slice(0, 120));
}
{
  delete process.env.SANGATI_OAUTH_SELF;
  process.env.SANGATI_MCP_RESOURCE = RESOURCE;
  const before = resourceDocument();
  process.env.SANGATI_OAUTH_SELF = '1';
  const after = resourceDocument();
  ok('the resource document points at Clerk until the switch is on, and at us after', before.authorization_servers[0] === 'https://clerk.alpha-forge.dev' && after.authorization_servers[0] === 'https://sangati.example', JSON.stringify([before.authorization_servers, after.authorization_servers]));
  delete process.env.SANGATI_OAUTH_SELF;
}
{
  const codeRow = get('SELECT code_hash FROM oauth_codes LIMIT 1');
  ok('a stored code is a hash of the code, not the code', !!codeRow && codeRow.code_hash === sha256(issuedCode) && codeRow.code_hash !== issuedCode, String(codeRow && codeRow.code_hash).slice(0, 12));
}


// ---- the other two ways in still work ------------------------------------
{
  const { authorise } = await import('../api/_remote.mjs');
  const { readFileSync } = await import('node:fs');
  const keys = JSON.parse(readFileSync(new URL('../public/demo-keys.json', import.meta.url), 'utf8')).keys;
  const fakeReq = { headers: { authorization: `Bearer ${keys.business}` }, method: 'POST', socket: {} };
  const fakeRes = makeRes();
  const out = await authorise(fakeReq, 'business');
  ok('a licence key still authorises exactly as it did before this server existed', out && out.ok === true, JSON.stringify(out).slice(0, 100));
}
{
  // The deployment keeps OAuth state in its own system book, so this test issues
  // a token there, exactly where the live handler reads and writes.
  const { resolveOwnToken } = await import('../src/servers/account-endpoint.mjs');
  const { withBook } = await import('../src/shared/book-store.mjs');
  const issuedFresh = await withBook(async () => makeStore({ all, get, run }).issue({ userId: 'user-2', clientId: client.clientId }), { account: '_oauth' });
  const found = await resolveOwnToken(issuedFresh.access);
  ok('the account endpoint resolves our own access token to its person', !!found && found.userId === 'user-2', JSON.stringify(found));
  const notOurs = await resolveOwnToken('pk_live_somethingelse');
  ok('the account endpoint ignores a token that is not one of ours', notOurs === null, JSON.stringify(notOurs));
}

console.log(`${pass} ok, ${fails.length} failed`);
for (const f of fails) console.log('FAIL ' + f);
process.exit(fails.length ? 1 : 0);
