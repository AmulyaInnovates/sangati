// The network switch for local mode.
//
// Three settings, one env var:
//
//   SANGATI_NETWORK=off      nothing leaves this machine. A tool that needs the
//                            internet refuses in a sentence and names the switch.
//   SANGATI_NETWORK=tor      (the default) every outbound call goes through a
//                            SOCKS5 proxy - Tor at 127.0.0.1:9050 unless
//                            SANGATI_TOR_SOCKS says otherwise. If the proxy is not
//                            there, the call refuses. There is no fallback to the
//                            clear net, ever: a silent fallback is worse than no
//                            feature, because the person believes they are covered.
//   SANGATI_NETWORK=direct   the ordinary internet, for a developer debugging a
//                            connector. Not the default, and the banner says so.
//
// Only `fetch` is replaced, because that is the one way this tree reaches out:
// every connector and every remote tool in src/ uses global fetch.
//
// The SOCKS5 client below is ours, over node:net and node:tls, so Tor is reached
// without a native module and without a dependency.

import net from 'node:net';
import tls from 'node:tls';
import http from 'node:http';
import https from 'node:https';

export class NetworkRefused extends Error {
  constructor(message, code = 'NETWORK_OFF') {
    super(message);
    this.name = 'NetworkRefused';
    this.code = code;
  }
}

const OFF_SENTENCE =
  'Sangati is set to stay offline, so it did not fetch anything. Nothing left this machine. ' +
  'Every tool that only touches your own book still works. To let this one reach the internet, start the ' +
  'local server with SANGATI_NETWORK=tor (it then goes out through Tor) instead of off.';

const TOR_DOWN_SENTENCE = (proxy) =>
  `Sangati is set to go through Tor, but nothing is listening at ${proxy}, so the call was refused rather ` +
  'than sent over the ordinary internet. Start Tor (or point SANGATI_TOR_SOCKS at your proxy) and try again. ' +
  'Nothing left this machine.';

export function policy(env = process.env) {
  const raw = String(env.SANGATI_NETWORK || 'tor').trim().toLowerCase();
  const mode = ['off', 'tor', 'direct'].includes(raw) ? raw : 'tor';
  const proxy = String(env.SANGATI_TOR_SOCKS || '127.0.0.1:9050').trim();
  return { mode, proxy, asked: raw };
}

export function describePolicy(p = policy()) {
  if (p.mode === 'off') return 'network: off - nothing leaves this machine';
  if (p.mode === 'direct') return 'network: DIRECT - outbound calls use the ordinary internet (developer setting, not private)';
  return `network: tor - outbound calls go through the SOCKS5 proxy at ${p.proxy}, and refuse if it is not running`;
}

// What a tool call reports when the network refused it. The local server asks
// this after every call so a tool that swallowed the error still tells the truth.
let blockedForThisCall = null;
export function beginCall() { blockedForThisCall = null; }
export function takeBlocked() { const b = blockedForThisCall; blockedForThisCall = null; return b; }

function parseProxy(proxy) {
  const [host, port] = proxy.includes(':') ? proxy.split(':') : [proxy, '9050'];
  return { host: host || '127.0.0.1', port: Number(port) || 9050 };
}

// SOCKS5, no auth, CONNECT. Resolves with a plain socket to the far end.
export function socksConnect(targetHost, targetPort, proxy, timeoutMs = 15000) {
  const { host, port } = parseProxy(proxy);
  return new Promise((resolve, reject) => {
    const socket = net.connect({ host, port });
    let settled = false;
    const fail = (err) => {
      if (settled) return;
      settled = true;
      socket.destroy();
      reject(err);
    };
    socket.setTimeout(timeoutMs, () => fail(new NetworkRefused(TOR_DOWN_SENTENCE(proxy), 'TOR_NOT_RUNNING')));
    socket.once('error', () => fail(new NetworkRefused(TOR_DOWN_SENTENCE(proxy), 'TOR_NOT_RUNNING')));
    socket.once('connect', () => {
      // greeting: version 5, one method, no auth
      socket.write(Buffer.from([0x05, 0x01, 0x00]));
      let stage = 'greeting';
      let buf = Buffer.alloc(0);
      const onData = (chunk) => {
        buf = Buffer.concat([buf, chunk]);
        if (stage === 'greeting') {
          if (buf.length < 2) return;
          if (buf[0] !== 0x05) return fail(new NetworkRefused(`The proxy at ${proxy} did not answer as a SOCKS5 proxy, so the call was refused.`, 'SOCKS_BAD_REPLY'));
          if (buf[1] !== 0x00) return fail(new NetworkRefused(`The proxy at ${proxy} asked for a login. Sangati only supports an open SOCKS5 proxy such as Tor's default.`, 'SOCKS_AUTH'));
          buf = buf.slice(2);
          stage = 'connect';
          const hostBuf = Buffer.from(targetHost, 'utf8');
          const req = Buffer.concat([
            Buffer.from([0x05, 0x01, 0x00, 0x03, hostBuf.length]),
            hostBuf,
            Buffer.from([(targetPort >> 8) & 0xff, targetPort & 0xff]),
          ]);
          socket.write(req);
        }
        if (stage === 'connect') {
          if (buf.length < 5) return;
          if (buf[0] !== 0x05) return fail(new NetworkRefused(`The proxy at ${proxy} sent an answer Sangati did not understand, so the call was refused.`, 'SOCKS_BAD_REPLY'));
          if (buf[1] !== 0x00) {
            const why = { 1: 'a general failure', 2: 'its rules forbid the connection', 3: 'the network is unreachable', 4: 'the host is unreachable', 5: 'the far end refused', 6: 'the time limit passed', 7: 'the command is not supported', 8: 'the address type is not supported' }[buf[1]] || `code ${buf[1]}`;
            return fail(new NetworkRefused(`The proxy at ${proxy} refused to connect to ${targetHost}:${targetPort} (${why}). Nothing was sent.`, 'SOCKS_REFUSED'));
          }
          const atyp = buf[3];
          const addrLen = atyp === 0x01 ? 4 : atyp === 0x04 ? 16 : buf[4] + 1;
          const need = 4 + addrLen + 2;
          if (buf.length < need) return;
          socket.removeListener('data', onData);
          socket.setTimeout(0);
          settled = true;
          resolve(socket);
        }
      };
      socket.on('data', onData);
    });
  });
}

async function fetchThroughSocks(url, init = {}, proxy) {
  const u = new URL(url);
  const isHttps = u.protocol === 'https:';
  const port = Number(u.port || (isHttps ? 443 : 80));
  const headers = { ...(init.headers || {}) };
  // Ask for the body as it is: we hand the bytes straight back to the caller.
  for (const k of Object.keys(headers)) if (k.toLowerCase() === 'accept-encoding') delete headers[k];
  headers['accept-encoding'] = 'identity';
  const body = init.body == null ? null : (typeof init.body === 'string' ? Buffer.from(init.body) : Buffer.from(init.body));
  if (body && !Object.keys(headers).some((k) => k.toLowerCase() === 'content-length')) headers['content-length'] = String(body.length);

  const socket = await socksConnect(u.hostname, port, proxy);
  return new Promise((resolve, reject) => {
    let done = false;
    const fail = (err) => { if (done) return; done = true; try { socket.destroy(); } catch { /* already gone */ } reject(err); };
    const makeSocket = () => {
      if (!isHttps) return socket;
      return tls.connect({ socket, servername: u.hostname, ALPNProtocols: ['http/1.1'] });
    };
    const mod = isHttps ? https : http;
    const req = mod.request(
      {
        host: u.hostname,
        port,
        path: u.pathname + u.search,
        method: (init.method || 'GET').toUpperCase(),
        headers,
        createConnection: () => makeSocket(),
      },
      (res) => {
        const chunks = [];
        res.on('data', (c) => chunks.push(c));
        res.on('end', () => {
          done = true;
          const h = new Headers();
          for (const [k, v] of Object.entries(res.headers)) if (v != null) h.set(k, Array.isArray(v) ? v.join(', ') : String(v));
          resolve(new Response(Buffer.concat(chunks), { status: res.statusCode, statusText: res.statusMessage, headers: h }));
        });
        res.on('error', fail);
      },
    );
    req.on('error', fail);
    // A proxy that drops the connection must end the call, not leave it waiting.
    req.setTimeout(init.timeout || 30000, () => fail(new NetworkRefused(`The call through ${proxy} did not answer within ${Math.round((init.timeout || 30000) / 1000)} seconds, so it was abandoned. Nothing was sent over the ordinary internet.`, 'NETWORK_TIMEOUT')));
    if (init.signal) init.signal.addEventListener('abort', () => fail(new NetworkRefused(`The call through ${proxy} was cancelled. Nothing was sent over the ordinary internet.`, 'NETWORK_ABORTED')), { once: true });
    if (body) req.write(body);
    req.end();
  });
}

// Replace global fetch with the switch. Returns a small status object.
export function installNetwork(env = process.env) {
  const p = policy(env);
  const realFetch = globalThis.fetch;
  globalThis.fetch = async function sangatiFetch(input, init = {}) {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
    const options = typeof input === 'object' && !(input instanceof URL) ? { ...input, ...init } : init;
    if (p.mode === 'off') {
      blockedForThisCall = { code: 'NETWORK_OFF', message: OFF_SENTENCE };
      throw new NetworkRefused(OFF_SENTENCE, 'NETWORK_OFF');
    }
    if (p.mode === 'direct') return realFetch(input, init);
    try {
      return await fetchThroughSocks(url, options, p.proxy);
    } catch (err) {
      if (err instanceof NetworkRefused) {
        blockedForThisCall = { code: err.code, message: err.message };
        throw err;
      }
      blockedForThisCall = { code: 'NETWORK_REFUSED', message: `The call through ${p.proxy} failed (${err?.message || err}). Nothing was sent over the ordinary internet.` };
      throw new NetworkRefused(blockedForThisCall.message, 'NETWORK_REFUSED');
    }
  };
  return { ...p, describe: describePolicy(p) };
}
