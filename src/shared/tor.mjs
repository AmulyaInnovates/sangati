// Optional Tor mode for the public lookups.
//
// Off unless SANGATI_TOR=1. When it is on, the three fixed-provider reads
// (a package's docs, one public repository, one encyclopaedia entry) go out
// through a local Tor SOCKS port instead of the machine's own connection. Two
// rules make that worth having rather than decorative:
//
//   1. The hostname is sent to the proxy, not resolved here. Tor resolves it and
//      connects, so this process never asks the local resolver who the provider
//      is, and a name that answers differently a moment later is Tor's problem.
//   2. There is no direct fallback. If the Tor port is not there, or it refuses,
//      the read fails and says so. Quietly going out over the normal connection
//      would turn a privacy choice into a false claim.
//
// What this is not: anonymity for the toolkit. Signed-in tools (Gmail, Calendar,
// Notion, Zapier, payments) are untouched by this mode, arbitrary URL fetching is
// refused while it is on, and the provider still knows who is asking if anything
// on its side identifies the caller. Tor hides the network path for these reads;
// it does not hide the person.
//
// No dependency is added: Tor speaks SOCKS5 as RFC 1928 defines it, and Tor's own
// specification notes the extensions it adds (no BIND, no UDP ASSOCIATE, no
// GSSAPI). This file implements the one command it needs, CONNECT, with a domain
// name, and reads one HTTP response. Node's own tls module wraps the socket for
// https.

import { connect as netConnect } from 'node:net';
import { connect as tlsConnect } from 'node:tls';
import { ToolError } from './registry.mjs';

export const TOR_DEFAULT_SOCKS = '127.0.0.1:9050';

export function torEnabled() {
  return process.env.SANGATI_TOR === '1';
}

export function torEndpoint() {
  const raw = String(process.env.SANGATI_TOR_SOCKS || TOR_DEFAULT_SOCKS).trim();
  const m = /^\[?([^\]\s]+)\]?:(\d{1,5})$/.exec(raw);
  if (!m) throw new ToolError('TOR_MISCONFIGURED', `SANGATI_TOR_SOCKS is "${raw}", which is not host:port. Nothing was read.`);
  return { host: m[1], port: Number(m[2]) };
}

// One SOCKS5 CONNECT, addressed by name so the proxy does the resolving.
function socksConnect(proxy, targetHost, targetPort, timeoutMs) {
  return new Promise((resolve, reject) => {
    const socket = netConnect({ host: proxy.host, port: proxy.port });
    let settled = false;
    const fail = (code, message) => {
      if (settled) return;
      settled = true;
      socket.destroy();
      reject(new ToolError(code, message));
    };
    socket.setTimeout(timeoutMs, () => fail('TOR_UNAVAILABLE', `The Tor SOCKS port at ${proxy.host}:${proxy.port} did not answer in time, so nothing was read. This build does not fall back to a direct connection.`));
    socket.on('close', () => {
      if (settled) return;
      fail('TOR_ERROR', `The Tor SOCKS port at ${proxy.host}:${proxy.port} closed before the request was set up, so nothing was read. This build does not fall back to a direct connection.`);
    });
    socket.on('error', (e) => {
      const refused = e && (e.code === 'ECONNREFUSED' || e.code === 'EHOSTUNREACH' || e.code === 'ENOENT');
      fail(refused ? 'TOR_UNAVAILABLE' : 'TOR_ERROR',
        `The Tor SOCKS port at ${proxy.host}:${proxy.port} could not be used (${e.code || e.message}), so nothing was read. This build does not fall back to a direct connection.`);
    });
    socket.once('connect', () => {
      // greeting: version 5, one method offered, "no authentication"
      socket.write(Buffer.from([0x05, 0x01, 0x00]));
    });
    let stage = 'greeting';
    let buffer = Buffer.alloc(0);
    socket.on('data', (chunk) => {
      buffer = Buffer.concat([buffer, chunk]);
      if (stage === 'greeting') {
        if (buffer.length < 2) return;
        const [version, method] = buffer;
        if (version !== 0x05 || method !== 0x00) {
          fail('TOR_ERROR', 'The Tor SOCKS port did not accept an unauthenticated SOCKS5 connection, so nothing was read.');
          return;
        }
        buffer = buffer.subarray(2);
        const name = Buffer.from(targetHost, 'utf8');
        if (name.length > 255) { fail('TOR_ERROR', 'That hostname is too long for SOCKS5, so nothing was read.'); return; }
        const portHi = (targetPort >> 8) & 0xff;
        const portLo = targetPort & 0xff;
        socket.write(Buffer.concat([Buffer.from([0x05, 0x01, 0x00, 0x03, name.length]), name, Buffer.from([portHi, portLo])]));
        stage = 'reply';
        return;
      }
      if (stage === 'reply') {
        if (buffer.length < 5) return;
        const [, reply, , atyp] = buffer;
        if (reply !== 0x00) {
          const why = { 0x01: 'general failure', 0x02: 'not allowed by ruleset', 0x03: 'network unreachable', 0x04: 'host unreachable', 0x05: 'connection refused', 0x06: 'TTL expired', 0x07: 'command not supported', 0x08: 'address type not supported' }[reply] || `code ${reply}`;
          fail('TOR_REFUSED', `Tor refused to connect to ${targetHost}:${targetPort} (${why}), so nothing was read. This build does not fall back to a direct connection.`);
          return;
        }
        // VER, REP, RSV and ATYP are four bytes; the bound address and port follow.
        let end = 4;
        if (atyp === 0x01) end += 4;
        else if (atyp === 0x04) end += 16;
        else if (atyp === 0x03) { if (buffer.length < 6) return; end += 1 + buffer[5]; }
        else { fail('TOR_ERROR', 'Tor answered with an address type this build does not understand, so nothing was read.'); return; }
        end += 2;
        if (buffer.length < end) return;
        socket.setTimeout(0);
        socket.removeAllListeners('data');
        socket.removeAllListeners('error');
        socket.on('error', () => { /* the caller's read path reports a broken tunnel */ });
        settled = true;
        resolve({ socket, rest: buffer.subarray(end) });
      }
    });
  });
}

// Take apart a chunked body. Says whether the terminating chunk had arrived: a
// body is only whole when it had, because the last chunk can land in a later
// segment than the headers.
function dechunk(body) {
  const parts = [];
  let offset = 0;
  for (;;) {
    const lineEnd = body.indexOf('\r\n', offset);
    if (lineEnd === -1) return { payload: Buffer.concat(parts), complete: false };
    const size = parseInt(body.subarray(offset, lineEnd).toString('latin1').trim(), 16);
    if (!Number.isFinite(size)) return { payload: Buffer.concat(parts), complete: false };
    if (size === 0) return { payload: Buffer.concat(parts), complete: true };
    const start = lineEnd + 2;
    if (body.length < start + size) return { payload: Buffer.concat(parts), complete: false };
    parts.push(body.subarray(start, start + size));
    offset = start + size + 2;
  }
}

// Read one HTTP/1.1 response off a socket and return it as a Response, so the
// call sites in leaves.mjs do not care which way the bytes went out. The body is
// only handed back once it is whole: content-length satisfied, the last chunk
// seen, or the other end closed. A short body would be a truncated document that
// parses as garbage, which is worse than an error.
function readResponse(socket, rest, maxBytes) {
  return new Promise((resolve, reject) => {
    let buffer = Buffer.from(rest || Buffer.alloc(0));
    let settled = false;
    let head = null;
    let status = 0;
    let headers = null;
    const finish = (ended) => {
      if (settled) return;
      if (!head) {
        const split = buffer.indexOf('\r\n\r\n');
        if (split === -1) return;
        const raw = buffer.subarray(0, split).toString('latin1');
        const [statusLine, ...headerLines] = raw.split('\r\n');
        status = Number((/^HTTP\/1\.[01] (\d{3})/.exec(statusLine) || [])[1] || 0);
        headers = new Headers();
        for (const line of headerLines) {
          const i = line.indexOf(':');
          if (i > 0) headers.set(line.slice(0, i).trim().toLowerCase(), line.slice(i + 1).trim());
        }
        head = { bodyStart: split + 4 };
      }
      const body = buffer.subarray(head.bodyStart);
      let payload;
      let complete;
      if (/chunked/i.test(headers.get('transfer-encoding') || '')) {
        const parsed = dechunk(body);
        payload = parsed.payload;
        complete = parsed.complete;
      } else {
        const declared = Number(headers.get('content-length'));
        if (Number.isFinite(declared) && declared >= 0) {
          payload = body.subarray(0, declared);
          complete = body.length >= declared;
        } else {
          payload = body;
          complete = ended;
        }
      }
      if (!complete && !ended) return;
      settled = true;
      socket.destroy();
      resolve(new Response(payload, { status, headers }));
    };
    const onData = (chunk) => {
      buffer = Buffer.concat([buffer, chunk]);
      if (buffer.length > maxBytes) {
        settled = true;
        socket.destroy();
        reject(new ToolError('RESPONSE_TOO_LARGE', `The answer was larger than ${maxBytes} bytes, so nothing was returned.`));
        return;
      }
      finish(false);
    };
    socket.on('data', onData);
    socket.on('end', () => finish(true));
    socket.on('close', () => finish(true));
    socket.on('error', (e) => {
      if (settled) return;
      settled = true;
      reject(new ToolError('TOR_ERROR', `The Tor connection broke while reading (${e.code || e.message}), so nothing was read.`));
    });
    finish(false);
  });
}

// The one entry point: GET a fixed-provider address through Tor, following at
// most a few redirects, each of which must stay inside the same host list.
export async function torGet(rawUrl, { headers = {}, allowHosts = null, maxHops = 5, timeoutMs = 20000, maxBytes = 4_000_000 } = {}) {
  let url = new URL(rawUrl);
  for (let hop = 0; hop <= maxHops; hop += 1) {
    if (!/^https?:$/.test(url.protocol)) {
      throw new ToolError('BAD_DESTINATION', `${url.protocol} is not a page on the web, so nothing was read.`);
    }
    const host = url.hostname.toLowerCase();
    if (typeof allowHosts === 'function' && !allowHosts(host)) {
      throw new ToolError('UNAPPROVED_HOST', `${host} is not one of the hosts this action reads from, so nothing was read.`);
    }
    const port = Number(url.port || (url.protocol === 'https:' ? 443 : 80));
    const proxy = torEndpoint();
    const { socket, rest } = await socksConnect(proxy, host, port, timeoutMs);
    let stream = socket;
    if (url.protocol === 'https:') {
      stream = await new Promise((resolve, reject) => {
        const tls = tlsConnect({ socket, servername: host }, () => resolve(tls));
        tls.on('error', (e) => reject(new ToolError('TOR_ERROR', `The secure connection through Tor failed (${e.code || e.message}), so nothing was read.`)));
      });
    }
    const requestHeaders = {
      host: url.host,
      accept: 'application/json',
      'accept-encoding': 'identity',
      'user-agent': 'sangati-mcp/0.1 (reading one public page through Tor)',
      connection: 'close',
      ...headers,
    };
    const lines = [`GET ${url.pathname}${url.search} HTTP/1.1`, ...Object.entries(requestHeaders).map(([k, v]) => `${k}: ${v}`), '', ''];
    stream.write(lines.join('\r\n'));
    const res = await readResponse(stream, rest, maxBytes);
    if (res.status >= 300 && res.status < 400) {
      const location = res.headers.get('location');
      if (!location) return res;
      url = new URL(location, url);
      continue;
    }
    return res;
  }
  throw new ToolError('TOO_MANY_REDIRECTS', `The address redirected more than ${maxHops} times, so nothing was read.`);
}
