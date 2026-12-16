// Shared ground for the hosted surface.
//
// The buyer holds one thing: the licence key. It is a signed token that names its
// areas and carries its own proof, so the hosted API checks it with the public
// key and needs no session table, no cookie and no database of accounts.
//
// Where the book lives on a serverless host: /tmp. Vercel's filesystem is read
// only except /tmp, so the demo book is created there on a cold start. Reads are
// real. Writes land in that instance's /tmp and are not durable across instances,
// which is said on the page and in docs/remote-api.md rather than papered over.

// Static imports, so the host's file tracer puts every module this needs inside
// the function. A dynamic import here was found missing at run time.
import './_env.mjs';
import { verifyToken, areasOf } from '../src/shared/licence-key.mjs';
import { keyBookAccount } from '../src/shared/account-payload.mjs';
import { verifyCredential } from '../src/shared/api-credentials.mjs';
import { refreshRevocations } from '../src/shared/revocations.mjs';
import { VERTICALS_BY_ID } from '../src/shared/verticals.mjs';
import { ensureSeeded } from '../src/shared/db.mjs';
import { ScopeSet } from '../src/shared/scopes.mjs';
import { withBook, withBookRead } from '../src/shared/book-store.mjs';
import * as RATE from '../src/shared/rate-limit.mjs';

// The seven areas a key can be issued for, in the order the page lists them.
// Documents are not an area: each area carries the file tools that belong to its
// own rows.
export const AREAS = ['business', 'finance', 'time', 'health', 'people', 'everyday', 'education'];
export const PRICED_AREAS = AREAS;

// ---- the two limits -------------------------------------------------------
//
// A rate limit per licence key and per address, sized so a normal agent working a
// book never notices it and a loop does. The counters live in the same Postgres
// the book is snapshotted to, so the limit holds across instances and cold
// starts; with no database configured (a clone on a laptop) they live in the
// instance and the response says so. See src/shared/rate-limit.mjs.
const PER_KEY = RATE.PER_KEY;
const PER_IP = RATE.PER_IP;

function clientIp(req) {
  const f = String(req.headers['x-forwarded-for'] || '').split(',')[0].trim();
  return f || String(req.socket && req.socket.remoteAddress || 'unknown');
}

// Returns null when the request may proceed, or true once it has answered 429.
export async function limited(req, res, key) {
  const ip = clientIp(req);
  const byIp = await RATE.limitedBy(`ip:${ip}`, PER_IP);
  const byKey = key ? await RATE.limitedBy(RATE.keyBucket(key), PER_KEY) : { ok: true, mode: byIp.mode, retry: 0 };
  const hit = !byIp.ok ? byIp : (!byKey.ok ? byKey : null);
  // The budget is on every answer, not only on the refusal: an agent that can see
  // how much room is left slows down before it is stopped, which is the point of a
  // limit that is meant to stop loops without punishing a busy book.
  const remaining = Math.max(0, Math.min(byIp.left ?? PER_IP, byKey.left ?? PER_KEY));
  res.setHeader('x-ratelimit-limit', String(key ? PER_KEY : PER_IP));
  res.setHeader('x-ratelimit-remaining', String(hit ? 0 : remaining));
  res.setHeader('x-ratelimit-where', byIp.mode);
  if (!hit) return null;
  res.setHeader('retry-after', String(Math.max(1, hit.retry)));
  res.status(429).json({
    error: 'RATE_LIMITED',
    message: `Too many requests in a minute. Wait ${Math.max(1, hit.retry)} second(s) and try again. Nothing ran.`,
  });
  return true;
}

// A body bigger than this is not an arguments object, it is an upload.
export const MAX_BODY_BYTES = 256 * 1024;

export function tooBig(req, res) {
  const given = Number(req.headers['content-length'] || 0);
  if (given && given > MAX_BODY_BYTES) {
    res.status(413).json({
      error: 'BODY_TOO_LARGE',
      message: `That body is ${given} bytes. The limit is ${MAX_BODY_BYTES}. Send arguments, not files. Nothing ran.`,
    });
    return true;
  }
  return false;
}

export function cors(res) {
  res.setHeader('access-control-allow-origin', '*');
  res.setHeader('access-control-allow-headers', 'authorization, content-type, mcp-protocol-version, mcp-session-id');
  res.setHeader('access-control-allow-methods', 'GET, POST, DELETE, OPTIONS');
  res.setHeader('access-control-expose-headers', 'mcp-session-id');
  // A response that echoes a URL is a response that can leak one: no referrer
  // leaves the page, and nothing that carries a licence is cached.
  res.setHeader('referrer-policy', 'no-referrer');
  res.setHeader('cache-control', 'no-store');
}

// The key arrives either as a bearer token (hosts that send headers) or as
// ?key= (hosts that only take a URL). Both are the same signed token.
export function keyFrom(req) {
  const auth = String(req.headers.authorization || '');
  const m = auth.match(/^Bearer\s+(.+)$/i);
  if (m) return m[1].trim();
  const q = req.query && (req.query.key || req.query.licence);
  if (typeof q === 'string' && q.trim()) return q.trim();
  return null;
}

export function refusal(status, code, message) {
  return { status, body: { error: code, message } };
}

// One area, one key. A key that names another area is refused by name, not
// quietly widened.
export async function authorise(req, area) {
  if (!AREAS.includes(area)) return refusal(404, 'UNKNOWN_AREA', `No area "${area}". Try: ${AREAS.join(', ')}.`);
  const key = keyFrom(req);
  if (!key) return refusal(401, 'LICENCE_REQUIRED', 'Send the licence key as "Authorization: Bearer <key>". A host that can only take a URL may use ?key=<key> instead; it is a fallback, not the way in.');
  // Read the revocation registry before checking: on a durable deployment the
  // rows live in Postgres and the sync check can only see what was loaded.
  await refreshRevocations();
  let check = verifyToken(key);
  if (!check.ok) {
    // A credential made on the dashboard is the other way in. It carries the
    // account and exactly the areas that account's rows say, so it is checked
    // the same way and widens nothing.
    const cred = verifyCredential(key);
    if (!cred.ok && cred.revoked && String(key).startsWith('sang_cred_')) {
      // A revoked credential is not a missing area: telling somebody to pick an
      // area would send them round a loop that cannot fix a revoked key.
      return refusal(403, 'CREDENTIAL_REVOKED', `That credential is no longer usable: ${cred.reason}. Nothing ran. Make a new one on the account page if you still need a client.`);
    }
    if (!cred.ok && String(key).startsWith('sang_cred_')) {
      // A credential the dashboard made, on an account that has bought nothing
      // yet, is valid and covers no area. Calling it "not a licence key" sends a
      // person looking for the wrong problem: the key is fine, the account has
      // no area in force.
      return refusal(403, 'CREDENTIAL_NO_AREA', `That credential is real, but it is not usable yet: ${cred.reason}. Pick an area on the account page first, then the same key works.`);
    }
    if (cred.ok) {
      const grantsFor = (areas) => new ScopeSet([`${area}:R`, `${area}:D`, `${area}:A`, 'gate:read', 'gate:chat']);
      if (PRICED_AREAS.includes(area) && !cred.areas.includes(area)) {
        return refusal(403, 'LICENCE_WRONG_AREA', `This credential covers ${cred.areas.join(', ')}; ${area} is not on it.`);
      }
      return { ok: true, key, payload: { v: 1, account: cred.account, area, status: 'active', credential: cred.id }, grants: grantsFor(cred.areas), account: cred.account };
    }
    return refusal(403, 'LICENCE_INVALID', `That licence key is not usable: ${check.reason}.`);
  }
  const areas = areasOf(check.payload);
  // Every area has to be named by the key. Documents are not an area: the file
  // tools sit inside the areas above and are covered by that area's licence.
  if (PRICED_AREAS.includes(area) && !areas.includes(area)) {
    return refusal(403, 'LICENCE_WRONG_AREA', `This licence covers ${areas.join(', ')}; ${area} is not on it.`);
  }
  // gate:chat lets a connection take a yes from the conversation for an everyday
  // action. It never opens a send or a payment: that is checked per approval, and
  // gate:owner (the signed-in page) is what those need.
  const grants = new ScopeSet([`${area}:R`, `${area}:D`, `${area}:A`, 'gate:read', 'gate:chat']);
  // The book this connection runs in. A published demo key always runs in the
  // demo book, never in the account its payload was signed with: that account is
  // where one person's records live, and the demo key is held by anyone.
  return { ok: true, key, payload: check.payload, grants, account: keyBookAccount(check.payload) };
}

// Seed once per instance, and never twice at the same time. Two cold-start
// requests landing in the same instance used to race the seed against itself and
// one of them failed the invocation.
let seedPromise = null;

export async function ready() {
  if (!seedPromise) {
    seedPromise = ensureSeeded().catch((err) => {
      seedPromise = null;
      process.stderr.write(`[sangati-remote] seed failed: ${err && err.message}\n`);
      throw err;
    });
  }
  await seedPromise;
  return VERTICALS_BY_ID;
}

export function verticalFor(area) {
  return VERTICALS_BY_ID[area] || null;
}

// A crash answers with what happened instead of the host's generic page. The
// message is short and never carries a key.
// The response is held until the book is durable. Without this, a handler that
// wrote would send its answer first and persist afterwards, and a reader arriving
// in that gap would see the old book: exactly the lost write this is meant to
// prevent.
function buffered(res) {
  const out = { statusCode: 200, headers: {}, chunks: [], ended: false };
  const shim = {
    get statusCode() { return out.statusCode; },
    set statusCode(v) { out.statusCode = v; },
    get headersSent() { return false; },
    setHeader(k, v) { out.headers[String(k).toLowerCase()] = v; return shim; },
    getHeader(k) { return out.headers[String(k).toLowerCase()]; },
    removeHeader(k) { delete out.headers[String(k).toLowerCase()]; },
    writeHead(code, headers) {
      out.statusCode = code;
      if (headers && typeof headers === 'object') for (const [k, v] of Object.entries(headers)) out.headers[k.toLowerCase()] = v;
      return shim;
    },
    status(code) { out.statusCode = code; return shim; },
    json(obj) {
      out.headers['content-type'] = 'application/json; charset=utf-8';
      out.chunks.push(Buffer.from(JSON.stringify(obj)));
      out.ended = true;
      return shim;
    },
    write(chunk) { if (chunk) out.chunks.push(Buffer.from(chunk)); return true; },
    end(chunk) { if (chunk) out.chunks.push(Buffer.from(chunk)); out.ended = true; return shim; },
    flushHeaders() {},
    on() { return shim; },
    once() { return shim; },
    off() { return shim; },
    addListener() { return shim; },
    removeListener() { return shim; },
    prependListener() { return shim; },
    listenerCount() { return 0; },
    emit() { return false; },
    // The MCP transport treats the response as a Node stream and can destroy it
    // when a client goes away. The shim has to answer those calls.
    destroy() { out.ended = true; },
    setTimeout() { return shim; },
    cork() {},
    uncork() {},
    get writableEnded() { return out.ended; },
    get finished() { return out.ended; },
    writable: true,
    socket: {},
  };
  return { shim, out };
}

// The same guard for a request that only reads. It resolves the account the same
// way and then runs the handler against the snapshot without taking the write
// lease, so serving a stored file never queues behind a write and never answers
// "the book is being written by another request" to a person clicking a link.
export function guardRead(handler, { accountForRequest = null } = {}) {
  return async function guardedRead(req, res) {
    try {
      const { shim, out } = buffered(res);
      const key = keyFrom(req);
      const check = key ? verifyToken(key) : null;
      const asked = accountForRequest ? await accountForRequest(req) : null;
      const account = asked || (check?.ok ? keyBookAccount(check.payload) : null);
      await withBookRead(() => handler(req, shim), { account });
      res.statusCode = out.statusCode;
      for (const [k, v] of Object.entries(out.headers)) res.setHeader(k, v);
      res.end(Buffer.concat(out.chunks));
    } catch (err) {
      process.stderr.write(`[sangati-remote-read] ${req.method} ${String(req.url || '').split('?')[0]} failed: ${err && err.stack || err}\n`);
      const given = Number(err && (err.status || err.statusCode)) || 0;
      if (!res.headersSent) {
        if (given >= 400 && given < 500) res.status(given).json({ error: 'BAD_REQUEST', message: String(err && err.message || err).slice(0, 200) });
        else res.status(500).json({ error: 'SERVER_ERROR', message: 'That file could not be opened just now. Nothing changed; try the link again.' });
      } else { try { res.end(); } catch {} }
    }
  };
}

export function guard(handler, { accountForRequest = null } = {}) {
  return async function guarded(req, res) {
    try {
      const { shim, out } = buffered(res);
      // Every hosted request runs with the book in the state the durable store
      // says it is in, and any write is persisted before the answer goes out.
      // The book is chosen from the licence before anything reads it: two
      // accounts never share a row.
      const key = keyFrom(req);
      const check = key ? verifyToken(key) : null;
      // The book, not the name the key was signed with: a published demo key is
      // held by anyone, and the account it names is where one person's records
      // live. keyBookAccount sends a demo key to the demo book, and everything
      // else to the book its payload names.
      // The route may know who is asking better than the key does: a signed-in
      // person's book is theirs, whatever key the browser is holding. It is
      // awaited because that answer needs a lookup.
      const asked = accountForRequest ? await accountForRequest(req) : null;
      const account = asked || (check?.ok ? keyBookAccount(check.payload) : null);
      await withBook(() => handler(req, shim), { account });
      res.statusCode = out.statusCode;
      for (const [k, v] of Object.entries(out.headers)) res.setHeader(k, v);
      res.end(Buffer.concat(out.chunks));
    } catch (err) {
      // The query string is dropped before it is written: a key in ?key= must
      // never reach our own logs.
      process.stderr.write(`[sangati-remote] ${req.method} ${String(req.url || '').split('?')[0]} failed: ${err && err.stack || err}\n`);
      const busy = err && err.code === 'BOOK_BUSY';
      // A body the caller got wrong is the caller's to fix: 400 with a code, not a
      // 500 that reads like our fault. Vercel's body parser marks its own parse
      // failures with a 4xx status or a type of entity.parse.failed.
      const given = Number(err && (err.status || err.statusCode)) || 0;
      const badBody = (err && err.type === 'entity.parse.failed') || /invalid json|unexpected token|unexpected end of json/i.test(String(err && err.message || ''));
      if (!res.headersSent) {
        if (badBody) {
          res.status(400).json({ error: 'BAD_JSON', message: 'The body was not valid JSON. Send one JSON object of arguments, for example {}. Nothing ran.' });
        } else if (given >= 400 && given < 500) {
          res.status(given).json({ error: 'BAD_REQUEST', message: String(err && err.message || err).slice(0, 200) });
        } else {
          res.status(busy ? 503 : 500).json({
            error: busy ? 'BOOK_BUSY' : 'SERVER_ERROR',
            message: String(err && err.message || err).slice(0, 200),
          });
        }
      } else {
        try { res.end(); } catch {}
      }
    }
  };
}
