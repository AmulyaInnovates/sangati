// The optional Tor mode, exercised against a local SOCKS5 server of our own that
// speaks the same protocol Tor does and relays to a local fixture. Nothing here
// touches a real provider, and no real Tor is needed to prove the shape:
// the request leaves through the SOCKS port, the hostname is sent to it rather
// than resolved here, and when the port is not there the read fails instead of
// going out directly.
import { createServer as createHttpServer } from 'node:http';
import { createServer as createTcpServer, connect as netConnect } from 'node:net';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const dir = mkdtempSync(join(tmpdir(), 'sangati-tor-'));
process.env.SANGATI_DB = join(dir, 'test.db');
process.env.SANGATI_OUTBOX = join(dir, 'outbox');
process.env.SANGATI_LOG_DIR = join(dir, 'logs');
process.env.SANGATI_ROOT = dir;
process.env.SANGATI_ALLOW_PRIVATE_FETCH = '1';

// A hard stop, so a mistake in this file cannot hang the suite.
const guard = setTimeout(() => { console.log('  FAIL  the test did not finish in 20s'); process.exit(1); }, 20000);
guard.unref();

const fixture = createHttpServer((req, res) => {
  const url = new URL(req.url, 'http://127.0.0.1');
  const send = (code, body) => { res.writeHead(code, { 'content-type': 'application/json' }); res.end(JSON.stringify(body)); };
  if (url.pathname === '/zod/latest') return send(200, { name: 'zod', version: '9.9.9', license: 'MIT', readme: '# zod\n\nthe fixture README' });
  if (url.pathname === '/repos/o/r') return send(200, { full_name: 'o/r', description: 'fixture', stargazers_count: 5, license: { spdx_id: 'MIT' }, archived: false, pushed_at: '2026-12-01T00:00:00Z', default_branch: 'main', html_url: 'https://example.test/o/r' });
  if (url.pathname === '/big') { const big = JSON.stringify({ pad: 'x'.repeat(200000), tail: 'end' }); res.writeHead(200, { 'content-type': 'application/json', 'content-length': Buffer.byteLength(big) }); res.end(big); return; }
  if (url.pathname === '/redirect') { res.writeHead(302, { location: 'http://elsewhere.test/landing' }); res.end(); return; }
  if (url.pathname === '/w/api.php') return send(200, { query: { pages: [{ title: 'Fixture', extract: 'a fixture summary', fullurl: 'https://example.test/wiki/F' }] } });
  return send(404, { message: 'not found' });
});
await new Promise((r) => fixture.listen(0, '127.0.0.1', r));
const fixturePort = fixture.address().port;

// A SOCKS5 server that does what Tor's does for CONNECT with a domain name, then
// hands the bytes to the fixture.
const seen = [];
const socks = createTcpServer((client) => {
  let stage = 'greeting';
  let buf = Buffer.alloc(0);
  let upstream = null;
  client.on('error', () => {});
  client.on('data', (chunk) => {
    if (upstream) { upstream.write(chunk); return; }
    buf = Buffer.concat([buf, chunk]);
    if (stage === 'greeting') {
      if (buf.length < 2) return;
      const methodCount = buf[1];
      if (buf.length < 2 + methodCount) return;
      buf = buf.subarray(2 + methodCount);
      client.write(Buffer.from([0x05, 0x00]));
      stage = 'request';
    }
    if (stage === 'request') {
      if (buf.length < 5) return;
      const atyp = buf[3];
      if (atyp !== 0x03) { seen.push({ atyp }); client.destroy(); return; }
      const len = buf[4];
      if (buf.length < 5 + len + 2) return;
      const host = buf.subarray(5, 5 + len).toString('utf8');
      const port = buf.readUInt16BE(5 + len);
      seen.push({ atyp, host, port });
      client.write(Buffer.from([0x05, 0x00, 0x00, 0x01, 127, 0, 0, 1, 0, 0]));
      upstream = netConnect(fixturePort, '127.0.0.1', () => {
        upstream.on('data', (d) => client.write(d));
        upstream.on('end', () => client.end());
      });
      upstream.on('error', () => client.destroy());
      stage = 'tunnel';
    }
  });
});
await new Promise((r) => socks.listen(0, '127.0.0.1', r));
const socksPort = socks.address().port;

const { ensureSeeded } = await import('../src/shared/db.mjs');
const { dispatch } = await import('../src/shared/registry.mjs');
const { VERTICALS_BY_ID } = await import('../src/shared/verticals.mjs');
const { ScopeSet } = await import('../src/shared/scopes.mjs');
const { torEnabled, torEndpoint, torGet } = await import('../src/shared/tor.mjs');

await ensureSeeded();
const V = VERTICALS_BY_ID.business;
const tool = V.tools.find((t) => t.name === 'connect');
const G = new ScopeSet(['business:R']);
const call = async (args) => { const o = await dispatch({ vertical: V, tool, args, grants: G, caller: 'test' }); return o.content ? JSON.parse(o.content.map((c) => c.text || '').join(' ')) : o; };

let pass = 0; let fail = 0;
const ok = (name, cond, extra = '') => { if (cond) { pass += 1; console.log('  ok    ' + name); } else { fail += 1; console.log('  FAIL  ' + name + (extra ? ' :: ' + extra : '')); } };

// Off by default.
ok('Tor mode is off unless it is asked for', torEnabled() === false);

process.env.SANGATI_TOR = '1';
process.env.SANGATI_TOR_SOCKS = `127.0.0.1:${socksPort}`;
process.env.SANGATI_NPM_REGISTRY = 'http://registry.example';
process.env.SANGATI_GITHUB_API = 'http://api.example';
process.env.SANGATI_WIKI_API = 'http://wiki.example/w/api.php';

ok('Tor mode reads its endpoint from the environment', torEndpoint().port === socksPort);

const docs = await call({ op: 'docs_lookup', package: 'zod' });
ok('a package read goes through the SOCKS port and comes back', docs.status === 'ok' && docs.data.version === '9.9.9', JSON.stringify(docs).slice(0, 160));
ok('the hostname was sent to the proxy, not resolved here', seen.some((s) => s.atyp === 0x03 && s.host === 'registry.example' && s.port === 80), JSON.stringify(seen));

const repo = await call({ op: 'repo_read', repo: 'o/r' });
ok('a repository read goes through the same port', repo.status === 'ok' && repo.data.stars === 5, JSON.stringify(repo).slice(0, 140));
ok('that read named its host to the proxy too', seen.some((s) => s.host === 'api.example'));

const topic = await call({ op: 'topic_lookup', query: 'fixture' });
ok('an encyclopaedia read goes through it as well', topic.status === 'ok' && /fixture summary/.test(topic.data.extract), JSON.stringify(topic).slice(0, 140));

const page = await call({ op: 'fetch_page', url: 'http://example.test/page' });
ok('the page reader is refused while Tor mode is on', page.status === 'error' && page.error.code === 'TOR_MODE_FETCH_PAGE_DISABLED', JSON.stringify(page).slice(0, 140));

// No Tor, no read: nothing may leave over the direct connection instead.
const before = seen.length;
process.env.SANGATI_TOR_SOCKS = '127.0.0.1:9';
const down = await call({ op: 'docs_lookup', package: 'zod' });
ok('a Tor port that is not there is an error', down.status === 'error' && down.error.code === 'TOR_UNAVAILABLE', JSON.stringify(down).slice(0, 160));
ok('and it does not fall back to a direct connection', seen.length === before, `${before} -> ${seen.length}`);
ok('the refusal says there is no direct fallback', /does not fall back/i.test(JSON.stringify(down)));

process.env.SANGATI_TOR_SOCKS = `127.0.0.1:${socksPort}`;

// A document bigger than one packet has to arrive whole: a short body parses as
// garbage, which is worse than an error.
const bigRes = await torGet('http://registry.example/big', { allowHosts: (h) => h === 'registry.example' });
const bigText = await bigRes.text();
let bigDoc = null; try { bigDoc = JSON.parse(bigText); } catch { bigDoc = null; }
ok('a document that spans several packets arrives whole', bigDoc && bigDoc.pad.length === 200000 && bigDoc.tail === 'end', `got ${bigText.length} bytes`);

// A redirect may not carry the read off the hosts this action is allowed to read.
process.env.SANGATI_TOR_SOCKS = `127.0.0.1:${socksPort}`;
let offList = null;
try { await torGet('http://registry.example/redirect', { allowHosts: (h) => h === 'registry.example' }); } catch (e) { offList = e; }
ok('a redirect to a host outside the approved list is refused', offList && offList.code === 'UNAPPROVED_HOST', offList && `${offList.code} ${offList.message}`);
ok('the refused redirect never opened a second connection', seen.every((s) => s.host !== 'elsewhere.test'));

let named = null;
try { await torGet('http://not-approved.test/x', { allowHosts: (h) => h === 'registry.example' }); } catch (e) { named = e; }
ok('an address outside the approved list is refused before anything is sent', named && named.code === 'UNAPPROVED_HOST', named && named.code);

let scheme = null;
try { await torGet('ftp://registry.example/x', { allowHosts: () => true }); } catch (e) { scheme = e; }
ok('only http and https go through this path', scheme && scheme.code === 'BAD_DESTINATION', scheme && scheme.code);

delete process.env.SANGATI_TOR;
ok('Tor mode is off again when the variable goes', torEnabled() === false);
const beforeDirect = seen.length;
const direct = await call({ op: 'docs_lookup', package: 'zod' });
ok('with the mode off the read leaves the direct way, not through the proxy', seen.length === beforeDirect && !/^TOR_/.test(String(direct.error && direct.error.code)), `${seen.length} vs ${beforeDirect} :: ${JSON.stringify(direct).slice(0, 120)}`);

clearTimeout(guard);
fixture.close();
socks.close();
console.log(`  ${pass} passed, ${fail} failed`);
if (fail) process.exit(1);
