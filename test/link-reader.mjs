// The link reader, exercised against local fixtures only. Every supported link
// has to reach its source's own API and come back with text; every other link has
// to be refused by name with nothing leaving the machine.
//
//   node test/link-reader.mjs
import { createServer } from 'node:http';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const dir = mkdtempSync(join(tmpdir(), 'sangati-link-'));
process.env.SANGATI_DB = join(dir, 'test.db');
process.env.SANGATI_OUTBOX = join(dir, 'outbox');
process.env.SANGATI_LOG_DIR = join(dir, 'logs');
process.env.SANGATI_ROOT = dir;

const seen = [];
const fixture = createServer((req, res) => {
  const url = new URL(req.url, 'http://127.0.0.1');
  seen.push(url.pathname + url.search);
  const json = (code, body) => { res.writeHead(code, { 'content-type': 'application/json' }); res.end(JSON.stringify(body)); };
  if (url.pathname === '/w/api.php') return json(200, { query: { pages: [{ title: 'Model Context Protocol', extract: 'A fixture article about a protocol.', fullurl: 'https://en.wikipedia.org/wiki/Model_Context_Protocol' }] } });
  if (url.pathname === '/repos/o/r') return json(200, { full_name: 'o/r', description: 'a fixture repository', stargazers_count: 11, license: { spdx_id: 'MIT' }, archived: false, pushed_at: '2026-12-01T00:00:00Z', html_url: 'https://github.com/o/r' });
  if (url.pathname === '/zod/latest') return json(200, { name: 'zod', version: '9.9.9', description: 'fixture package', license: 'MIT', readme: '# zod\n\nfixture readme' });
  if (url.pathname === '/api/query') { res.writeHead(200, { 'content-type': 'application/atom+xml' }); res.end('<?xml version="1.0"?><feed><entry><title>Fixture Paper</title><summary>A fixture abstract about a paper.</summary></entry></feed>'); return; }
  if (url.pathname === '/rfc/rfc9110.txt') { res.writeHead(200, { 'content-type': 'text/plain' }); res.end('RFC 9110\nHTTP Semantics\n\nA fixture body for the RFC reader.\n'); return; }
  if (url.pathname === '/repos/o/missing') return json(404, { message: 'Not Found' });
  if (url.pathname === '/repos/o/moved') { res.writeHead(302, { location: '/repos/o/r' }); res.end(); return; }
  if (url.pathname === '/repos/o/away') { res.writeHead(302, { location: 'http://elsewhere.test/x' }); res.end(); return; }
  if (url.pathname === '/repos/o/loop1') { res.writeHead(302, { location: '/repos/o/loop2' }); res.end(); return; }
  if (url.pathname === '/repos/o/loop2') { res.writeHead(302, { location: '/repos/o/loop3' }); res.end(); return; }
  if (url.pathname === '/repos/o/loop3') { res.writeHead(302, { location: '/repos/o/loop4' }); res.end(); return; }
  if (url.pathname === '/repos/o/stream') {
    res.writeHead(200, { 'content-type': 'application/json' });
    const chunk = 'x'.repeat(512 * 1024);
    for (let i = 0; i < 10; i += 1) res.write(chunk);
    res.end();
    return;
  }
  if (url.pathname === '/repos/o/huge') { res.writeHead(200, { 'content-type': 'application/json', 'content-length': '9000000' }); res.end('{}'); return; }
  return json(404, { message: 'not found' });
});
await new Promise((r) => fixture.listen(0, '127.0.0.1', r));
const base = `http://127.0.0.1:${fixture.address().port}`;
process.env.SANGATI_WIKI_API = `${base}/w/api.php`;
process.env.SANGATI_GITHUB_API = base;
process.env.SANGATI_NPM_REGISTRY = base;
process.env.SANGATI_ARXIV_API = `${base}/api/query`;
process.env.SANGATI_RFC_BASE = `${base}/rfc`;

const { ensureSeeded } = await import('../src/shared/db.mjs');
const { dispatch } = await import('../src/shared/registry.mjs');
const { VERTICALS_BY_ID } = await import('../src/shared/verticals.mjs');
const { ScopeSet } = await import('../src/shared/scopes.mjs');
await ensureSeeded();

const V = VERTICALS_BY_ID.business;
const tool = V.tools.find((t) => t.name === 'connect');
const call = async (args) => {
  const o = await dispatch({ vertical: V, tool, args, grants: new ScopeSet(['business:R']), caller: 'link-reader-test' });
  return o.content ? JSON.parse(o.content.map((c) => c.text || '').join(' ')) : o;
};

let pass = 0; let fail = 0;
const ok = (name, cond, extra = '') => { if (cond) { pass += 1; console.log('  ok    ' + name); } else { fail += 1; console.log('  FAIL  ' + name + (extra ? ' :: ' + extra : '')); } };

const cases = [
  ['https://en.wikipedia.org/wiki/Model_Context_Protocol', 'Wikipedia', /fixture article/],
  ['https://github.com/o/r', 'GitHub', /fixture repository/],
  ['https://www.npmjs.com/package/zod', 'the npm registry', /fixture readme/],
  ['https://arxiv.org/abs/2401.12345', 'arXiv', /fixture abstract/],
  ['https://www.rfc-editor.org/rfc/rfc9110.txt', 'the RFC Editor', /fixture body/],
];
for (const [link, label, expected] of cases) {
  const before = seen.length;
  const out = await call({ op: 'link_read', url: link });
  ok(`${label}: a link is read from its own API`, out.status === 'ok' && expected.test(out.data.text), JSON.stringify(out).slice(0, 200));
  ok(`${label}: the page address in the link was never fetched`, seen.length === before + 1 && !seen.slice(before).some((p) => /\/wiki\/|\/package\/|\/abs\/|github\.com|rfc-editor\.org\/rfc\/rfc9110\.html/.test(p)), seen.slice(before).join(' '));
}

// A link from anywhere else is refused by name, and nothing goes out.
const beforeRefusals = seen.length;
for (const link of ['https://example.com/an-article', 'https://en.wikipedia.org.evil.test/wiki/A', 'https://news.ycombinator.com/item?id=1']) {
  const out = await call({ op: 'link_read', url: link });
  ok(`refused: ${link}`, out.status === 'error' && out.error.code === 'UNSUPPORTED_SOURCE', JSON.stringify(out).slice(0, 160));
}
ok('no request went out for any refused link', seen.length === beforeRefusals, `${seen.length - beforeRefusals} request(s)`);

// A malformed link, and a link that tries to walk out of its directory.
const bad = await call({ op: 'link_read', url: 'not a link' });
ok('a string that is not a link is refused at the schema, before any code runs', bad.status === 'error' && bad.error.code === 'BAD_ARGUMENTS', JSON.stringify(bad).slice(0, 140));
const scheme = await call({ op: 'link_read', url: 'ftp://example.com/file.txt' });
ok('a link that is not http or https is refused by the reader', scheme.status === 'error' && scheme.error.code === 'BAD_URL', JSON.stringify(scheme).slice(0, 140));
const traversal = await call({ op: 'link_read', url: 'https://en.wikipedia.org/wiki/../../etc/passwd' });
ok('a link that climbs out of the article path is refused', traversal.status === 'error' && ['UNSUPPORTED_SOURCE', 'BAD_URL'].includes(traversal.error.code), JSON.stringify(traversal).slice(0, 160));
ok('and that refusal sent nothing', seen.length === beforeRefusals, `${seen.length - beforeRefusals} request(s)`);

// A source that has nothing at the link says so, by name.
const missing = await call({ op: 'link_read', url: 'https://github.com/o/missing' });
ok('a source with nothing there is named as missing', missing.status === 'error' && missing.error.code === 'NOT_FOUND', JSON.stringify(missing).slice(0, 160));

// A redirect may move within the source and nowhere else.
const moved = await call({ op: 'link_read', url: 'https://github.com/o/moved' });
ok('a redirect inside the source is followed once', moved.status === 'ok' && /fixture repository/.test(moved.data.text), JSON.stringify(moved).slice(0, 160));
const away = await call({ op: 'link_read', url: 'https://github.com/o/away' });
ok('a redirect to another site is refused', away.status === 'error' && away.error.code === 'REDIRECT_OFF_SOURCE', JSON.stringify(away).slice(0, 200));
const loop = await call({ op: 'link_read', url: 'https://github.com/o/loop1' });
ok('a redirect chain is cut off', loop.status === 'error' && loop.error.code === 'TOO_MANY_REDIRECTS', JSON.stringify(loop).slice(0, 160));
const huge = await call({ op: 'link_read', url: 'https://github.com/o/huge' });
ok('an answer larger than the cap is refused before it is read', huge.status === 'error' && huge.error.code === 'RESPONSE_TOO_LARGE', JSON.stringify(huge).slice(0, 160));

const streamed = await call({ op: 'link_read', url: 'https://github.com/o/stream' });
ok('an answer with no declared length is still capped while it is read', streamed.status === 'error' && streamed.error.code === 'RESPONSE_TOO_LARGE', JSON.stringify(streamed).slice(0, 160));

// Local only. A hosted build gets neither the link reader nor the page reader.
process.env.VERCEL = '1';
const hostedLink = await call({ op: 'link_read', url: 'https://github.com/o/r' });
ok('a hosted build refuses the link reader', hostedLink.status === 'error' && hostedLink.error.code === 'LINK_READ_LOCAL_ONLY', JSON.stringify(hostedLink).slice(0, 160));
const hostedPage = await call({ op: 'fetch_page', url: `${base}/page` });
ok('the hosted page reader is still refused', hostedPage.status === 'error' && hostedPage.error.code === 'ARBITRARY_FETCH_DISABLED', JSON.stringify(hostedPage).slice(0, 160));
delete process.env.VERCEL;
const localAgain = await call({ op: 'link_read', url: 'https://github.com/o/r' });
ok('and a local run still reads the link', localAgain.status === 'ok', JSON.stringify(localAgain).slice(0, 140));

fixture.close();
console.log(`  ${pass} passed, ${fail} failed`);
if (fail) process.exit(1);
