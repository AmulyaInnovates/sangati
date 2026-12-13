// Three read-only research actions, exercised against a local fixture server so
// no real registry, repository or encyclopaedia is touched. Each one has to
// return what the fixture says, and to refuse with a named reason when there is
// nothing there or nothing reachable.
import { createServer } from 'node:http';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const dir = mkdtempSync(join(tmpdir(), 'sangati-research-'));
process.env.SANGATI_DB = join(dir, 'test.db');
process.env.SANGATI_OUTBOX = join(dir, 'outbox');
process.env.SANGATI_LOG_DIR = join(dir, 'logs');
process.env.SANGATI_ROOT = dir;
process.env.SANGATI_ALLOW_PRIVATE_FETCH = '1'; // the fixture is on loopback

const fixture = createServer((req, res) => {
  const url = new URL(req.url, 'http://127.0.0.1');
  const send = (code, body) => { res.writeHead(code, { 'content-type': 'application/json' }); res.end(JSON.stringify(body)); };
  if (url.pathname === '/zod/latest') return send(200, { name: 'zod', version: '9.9.9', description: 'TypeScript-first schema validation', license: 'MIT', repository: { url: 'git+https://example.test/zod.git' }, homepage: 'https://example.test/zod', readme: '# zod\n\nThe fixture README.' });
  if (url.pathname === '/noreadme/latest') return send(200, { name: 'noreadme', version: '1.0.0', license: 'MIT' });
  if (url.pathname === '/noreadme') return send(200, { name: 'noreadme', readme: '# from the package document' });
  if (url.pathname === '/repos/o/r') return send(200, { full_name: 'o/r', description: 'a fixture repository', stargazers_count: 42, forks_count: 7, open_issues_count: 3, license: { spdx_id: 'MIT' }, archived: false, pushed_at: '2026-12-01T00:00:00Z', default_branch: 'main', html_url: 'https://example.test/o/r' });
  if (url.pathname === '/repos/o/r/releases/latest') return send(200, { tag_name: 'v1.2.3', name: 'One two three', published_at: '2026-11-30T00:00:00Z', html_url: 'https://example.test/o/r/releases/v1.2.3' });
  if (url.pathname === '/repos/o/r/issues') return send(200, [{ title: 'An issue' }, { title: 'A pull request', pull_request: {} }]);
  if (url.pathname === '/w/api.php') return send(200, { query: { pages: [{ title: 'Model Context Protocol', extract: 'A fixture summary of the protocol.', fullurl: 'https://example.test/wiki/MCP' }] } });
  return send(404, { message: 'not found' });
});
await new Promise((r) => fixture.listen(0, '127.0.0.1', r));
const base = `http://127.0.0.1:${fixture.address().port}`;
process.env.SANGATI_NPM_REGISTRY = base;
process.env.SANGATI_GITHUB_API = base;
process.env.SANGATI_WIKI_API = `${base}/w/api.php`;

const { ensureSeeded } = await import('../src/shared/db.mjs');
const { dispatch } = await import('../src/shared/registry.mjs');
const { VERTICALS_BY_ID } = await import('../src/shared/verticals.mjs');
const { ScopeSet } = await import('../src/shared/scopes.mjs');

await ensureSeeded();

let pass = 0; let fail = 0;
const ok = (name, cond, extra = '') => { if (cond) { pass += 1; console.log('  ok    ' + name); } else { fail += 1; console.log('  FAIL  ' + name + (extra ? ' :: ' + extra : '')); } };

const V = VERTICALS_BY_ID.business;
const tool = V.tools.find((t) => t.name === 'connect');
const G = new ScopeSet(['business:R']);
const call = (args) => dispatch({ vertical: V, tool, args, grants: G, caller: 'test' });
const bodyOf = (out) => (out.content ? JSON.parse(out.content.map((c) => c.text || '').join(' ')) : out);

// docs_lookup
const docs = bodyOf(await call({ op: 'docs_lookup', package: 'zod' }));
ok('docs_lookup returns the version the registry names', docs.data && docs.data.version === '9.9.9', JSON.stringify(docs).slice(0, 160));
ok('docs_lookup returns the licence', docs.data && docs.data.licence === 'MIT');
ok('docs_lookup returns the README as written', docs.data && /fixture README/.test(docs.data.readme || ''));
ok('docs_lookup names the registry it read', docs.data && docs.data.registry === base);

const badName = bodyOf(await call({ op: 'docs_lookup', package: 'not a package name!' }));
ok('docs_lookup refuses a name that is not a package', badName.status === 'error' && badName.error.code === 'BAD_PACKAGE', JSON.stringify(badName).slice(0, 140));

const missingPkg = bodyOf(await call({ op: 'docs_lookup', package: 'nope' }));
ok('docs_lookup says a missing package is missing', missingPkg.status === 'error' && missingPkg.error.code === 'NOT_FOUND', JSON.stringify(missingPkg).slice(0, 140));

const fallback = bodyOf(await call({ op: 'docs_lookup', package: 'noreadme' }));
ok('docs_lookup falls back to the package document for the README', fallback.data && /from the package document/.test(fallback.data.readme || '') && fallback.data.readme_from === 'the package document', JSON.stringify(fallback.data && fallback.data.readme_from));

// repo_read
const meta = bodyOf(await call({ op: 'repo_read', repo: 'o/r' }));
ok('repo_read returns the stars the API reports', meta.data && meta.data.stars === 42, JSON.stringify(meta).slice(0, 160));
ok('repo_read returns the licence and the archived flag', meta.data && meta.data.licence === 'MIT' && meta.data.archived === false);
ok('repo_read returns when it last moved', meta.data && meta.data.pushed_at === '2026-12-01T00:00:00Z');

const rel = bodyOf(await call({ op: 'repo_read', repo: 'o/r', include: 'release' }));
ok('repo_read returns the latest release when asked', rel.data && rel.data.latest_release && rel.data.latest_release.tag === 'v1.2.3', JSON.stringify(rel.data && rel.data.latest_release));

const issues = bodyOf(await call({ op: 'repo_read', repo: 'o/r', include: 'issues' }));
ok('repo_read lists issue titles and leaves pull requests out', issues.data && issues.data.open_issue_titles.length === 1 && issues.data.open_issue_titles[0] === 'An issue', JSON.stringify(issues.data && issues.data.open_issue_titles));

const gone = bodyOf(await call({ op: 'repo_read', repo: 'o/gone' }));
ok('repo_read says a repository it cannot see is missing', gone.status === 'error' && gone.error.code === 'NOT_FOUND', JSON.stringify(gone).slice(0, 140));

const badRepo = bodyOf(await call({ op: 'repo_read', repo: 'just-a-name' }));
ok('repo_read refuses a repo that is not owner/name', badRepo.status === 'error' && badRepo.error.code === 'BAD_REPO', JSON.stringify(badRepo).slice(0, 140));

// topic_lookup
const topic = bodyOf(await call({ op: 'topic_lookup', query: 'model context protocol' }));
ok('topic_lookup returns the article title and address', topic.data && topic.data.title === 'Model Context Protocol' && /wiki/.test(topic.data.url || ''), JSON.stringify(topic).slice(0, 160));
ok('topic_lookup returns the summary', topic.data && /fixture summary/.test(topic.data.extract || ''));

const shortQuery = bodyOf(await call({ op: 'topic_lookup', query: 'x' }));
ok('topic_lookup refuses a query too short to look up, before anything is read',
  shortQuery.status === 'error' && ['BAD_QUERY', 'BAD_ARGUMENTS'].includes(shortQuery.error.code), JSON.stringify(shortQuery).slice(0, 140));

// unreachable upstream, and the read scope
process.env.SANGATI_NPM_REGISTRY = 'http://127.0.0.1:9';
const down = bodyOf(await call({ op: 'docs_lookup', package: 'zod' }));
ok('an unreachable registry is reported, not answered with an empty result', down.status === 'error' && down.error.code === 'UNREACHABLE', JSON.stringify(down).slice(0, 140));

const leaves = (await import('../src/shared/leaves.mjs')).LEAVES;
for (const name of ['docs_lookup', 'repo_read', 'topic_lookup']) {
  const leaf = leaves.find((l) => l.name === name);
  ok(`${name} is a read-only action`, !!leaf && leaf.scope === 'R', leaf && leaf.scope);
}

fixture.close();
console.log(`  ${pass} passed, ${fail} failed`);
if (fail) process.exit(1);
