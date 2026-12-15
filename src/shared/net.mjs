// Outbound requests, with an optional Tor path.
//
// Everything this build asks of somebody else's server goes through here, so one
// switch decides how it leaves: direct, or through a SOCKS5 proxy that hands it to
// a Tor exit. Off by default. Nothing about a tool's behaviour changes when it is
// off: same URL, same headers, same timeout, same answer.
//
//   SANGATI_TOR=1                              turn the path on
//   SANGATI_TOR_PROXY=socks5://127.0.0.1:9050  where the proxy is (the default)
//   SANGATI_TOR_TIMEOUT_MS=15000               the floor a Tor request is given
//
// Two rules this file keeps, because a privacy feature that takes the product
// down is worse than no privacy feature:
//
//   1. If the proxy is not there, or the request through it fails, the request is
//      made directly and the fallback is logged. It never throws because Tor is
//      missing.
//   2. After three Tor failures in a row the path is left alone for five minutes
//      rather than paying a failed attempt on every call. It comes back by itself.
//
// What it covers, in the only terms that are true: what a third-party service sees
// when we call it is a Tor exit instead of this machine. It does not cover the
// hop between a user and us, it hides nothing from an AI client that talks to us
// directly, and it does not encrypt anything we store.

import { connect as netConnect } from 'node:net';
import { connect as tlsConnect } from 'node:tls';
import { request as httpRequest } from 'node:http';
import { request as httpsRequest } from 'node:https';

const ON = /^(1|true|on|yes)$/i.test(String(process.env.SANGATI_TOR || ''));
const PROXY = process.env.SANGATI_TOR_PROXY || 'socks5://127.0.0.1:9050';
const FLOOR_MS = Number(process.env.SANGATI_TOR_TIMEOUT_MS || 15000);
const CEILING_MS = 30000;
const BREAKER_AFTER = 3;
const BREAKER_FOR_MS = 5 * 60 * 1000;

const state = { fails: 0, openUntil: 0, lastError: null, lastFallbackAt: null, torOk: 0 };

export function torConfig() {
  const url = new URL(PROXY);
  return {
    on: ON,
    proxy: PROXY,
    host: url.hostname || '127.0.0.1',
    port: Number(url.port || 9050),
    floorMs: FLOOR_MS,
    ceilingMs: CEILING_MS,
  };
}

/**
 * What a route should allow itself. A direct call keeps its own budget; through
 * Tor the same route is given the larger of its own budget and the Tor floor,
 * because a circuit is slower than a direct connection by design. Measured on
 * this machine: the five public lookups take 39-809ms direct and 1317-2273ms
 * through Tor.
 */
export function routeBudget(directMs) {
  const cfg = torConfig();
  if (!cfg.on) return directMs;
  return Math.min(cfg.ceilingMs, Math.max(directMs, cfg.floorMs));
}

export function torState() {
  return { ...state, config: torConfig() };
}

const parseProxy = () => {
  const url = new URL(PROXY);
  return { host: url.hostname || '127.0.0.1', port: Number(url.port || 9050) };
};

// A SOCKS5 CONNECT with no authentication, which is what a local Tor daemon
// offers. Resolves to a raw socket already connected to the far end.
function socksConnect({ host, port, timeoutMs = 10000 }) {
  const { host: proxyHost, port: proxyPort } = parseProxy();
  return new Promise((resolve, reject) => {
    const sock = netConnect({ host: proxyHost, port: proxyPort });
    let stage = 'greeting';
    let buf = Buffer.alloc(0);
    const fail = (err) => {
      sock.destroy();
      // Nothing has been written to the far end yet: a retry cannot duplicate an
      // effect, so the caller may fall back to a direct request.
      err.beforeSend = true;
      reject(err);
    };
    sock.setTimeout(timeoutMs, () => fail(new Error(`the proxy did not answer within ${timeoutMs}ms`)));
    sock.on('error', fail);
    sock.on('connect', () => sock.write(Buffer.from([0x05, 0x01, 0x00])));
    sock.on('data', (chunk) => {
      buf = Buffer.concat([buf, chunk]);
      if (stage === 'greeting') {
        if (buf.length < 2) return;
        if (buf[0] !== 0x05) return fail(new Error('the proxy is not SOCKS5'));
        if (buf[1] !== 0x00) return fail(new Error('the proxy wants authentication this build does not send'));
        buf = buf.subarray(2);
        stage = 'reply';
        const name = Buffer.from(host, 'utf8');
        const req = Buffer.alloc(4 + 1 + name.length + 2);
        req[0] = 0x05; // version
        req[1] = 0x01; // CONNECT
        req[2] = 0x00; // reserved
        req[3] = 0x03; // domain name
        req[4] = name.length;
        name.copy(req, 5);
        req.writeUInt16BE(port, 5 + name.length);
        sock.write(req);
        return;
      }
      if (buf.length < 5) return;
      if (buf[1] !== 0x00) {
        const why = { 1: 'a general failure', 2: 'a rule that forbids it', 3: 'a network that cannot be reached', 4: 'a host that cannot be reached', 5: 'a refused connection', 6: 'an expired TTL', 7: 'a command it does not support', 8: 'an address type it does not support' }[buf[1]] || `code ${buf[1]}`;
        return fail(new Error(`the proxy refused the connection (${why})`));
      }
      sock.setTimeout(0);
      sock.removeAllListeners('data');
      sock.removeAllListeners('error');
      resolve(sock);
    });
  });
}

const headersToObject = (h) => {
  if (!h) return {};
  if (h instanceof Headers) return Object.fromEntries(h.entries());
  if (Array.isArray(h)) return Object.fromEntries(h);
  return { ...h };
};

// One request through the proxy, as a Response, so a caller sees the same shape
// as fetch(). Redirects are followed for GET and HEAD only.
async function viaProxy(url, init, cfg, depth = 0) {
  const target = new URL(url);
  const isHttps = target.protocol === 'https:';
  const port = Number(target.port || (isHttps ? 443 : 80));
  const timeoutMs = Math.min(cfg.ceilingMs, Math.max(Number(init.timeoutMs || 0) || cfg.floorMs, cfg.floorMs));
  const raw = await socksConnect({ host: target.hostname, port, timeoutMs });
  const socket = isHttps
    ? tlsConnect({ socket: raw, servername: target.hostname })
    : raw;
  if (isHttps) {
    await new Promise((resolve, reject) => {
      socket.once('secureConnect', resolve);
      socket.once('error', reject);
    });
  }

  const method = (init.method || 'GET').toUpperCase();
  const headers = { ...headersToObject(init.headers) };
  if (!Object.keys(headers).some((k) => k.toLowerCase() === 'accept-encoding')) headers['accept-encoding'] = 'identity';
  headers.host = target.host;
  headers.connection = 'close';
  const body = init.body == null ? null : Buffer.from(String(init.body));
  if (body) headers['content-length'] = String(body.length);

  const res = await new Promise((resolve, reject) => {
    const send = isHttps ? httpsRequest : httpRequest;
    const req = send({
      method,
      path: `${target.pathname}${target.search}`,
      headers,
      createConnection: () => socket,
      signal: init.signal,
    }, (r) => {
      const chunks = [];
      r.on('data', (c) => chunks.push(c));
      r.on('end', () => resolve({ status: r.statusCode || 0, headers: r.headers, body: Buffer.concat(chunks) }));
      r.on('error', reject);
    });
    req.setTimeout(timeoutMs, () => {
      const err = new Error(`no answer within ${timeoutMs}ms`);
      err.beforeSend = !sent;
      req.destroy(err);
    });
    req.on('error', (err) => {
      err.beforeSend = err.beforeSend ?? !sent;
      reject(err);
    });
    let sent = false;
    if (body) req.write(body);
    sent = true;
    req.end();
  });

  const location = res.headers.location;
  if (location && (method === 'GET' || method === 'HEAD') && res.status >= 300 && res.status < 400 && depth < 3) {
    return viaProxy(new URL(location, target).toString(), init, cfg, depth + 1);
  }
  const outHeaders = new Headers();
  for (const [k, v] of Object.entries(res.headers)) {
    if (v == null) continue;
    if (Array.isArray(v)) for (const one of v) outHeaders.append(k, one);
    else outHeaders.set(k, String(v));
  }
  return new Response(res.body.length ? res.body : null, { status: res.status, headers: outHeaders });
}

function noteFailure(err) {
  state.fails += 1;
  state.lastError = String(err && err.message ? err.message : err);
  if (state.fails >= BREAKER_AFTER) state.openUntil = Date.now() + BREAKER_FOR_MS;
  state.lastFallbackAt = new Date().toISOString();
  console.warn(`[tor] fell back to a direct request: ${state.lastError}`);
}

function noteSuccess() {
  state.fails = 0;
  state.torOk += 1;
}

/**
 * The one way this build asks somebody else's server for something.
 * Behaves exactly like fetch() when the Tor path is off, and like fetch() with a
 * direct retry when it is on and the proxy fails.
 *
 * @param {string} url
 * @param {RequestInit & { timeoutMs?: number }} init  timeoutMs is this route's
 *        own budget; through Tor it is raised to the configured floor.
 */
export async function outbound(url, init = {}) {
  const cfg = torConfig();
  if (!cfg.on) return fetch(url, init);
  if (Date.now() < state.openUntil) return fetch(url, init);
  try {
    const res = await viaProxy(url, init, cfg);
    noteSuccess();
    return res;
  } catch (err) {
    // A retry is only safe when the request certainly never reached the far end,
    // or when it cannot have an effect. A POST that failed after it was written
    // may already have happened, and asking again could send two messages or open
    // two payment links, so that error is surfaced instead of retried.
    const method = (init.method || 'GET').toUpperCase();
    const safe = err && err.beforeSend === true ? true : method === 'GET' || method === 'HEAD';
    noteFailure(err);
    if (!safe) throw err;
    return fetch(url, init);
  }
}

/** Whether a request through the proxy really left by a Tor exit, and how slow it was. */
export async function torHealth({ echo = 'https://check.torproject.org/api/ip' } = {}) {
  const cfg = torConfig();
  const started = Date.now();
  if (!cfg.on) {
    return { tor_enabled: false, proxy: cfg.proxy, reason: 'SANGATI_TOR is not set, so requests leave directly.', latency_ms: 0 };
  }
  try {
    const res = await viaProxy(echo, { headers: { accept: 'application/json' } }, cfg);
    const ms = Date.now() - started;
    const data = await res.json();
    return {
      tor_enabled: true,
      proxy: cfg.proxy,
      exit_ip: data.IP || null,
      is_tor_exit: data.IsTor === true,
      latency_ms: ms,
      state: torState(),
    };
  } catch (err) {
    return { tor_enabled: true, proxy: cfg.proxy, error: String(err && err.message ? err.message : err), latency_ms: Date.now() - started, state: torState() };
  }
}
