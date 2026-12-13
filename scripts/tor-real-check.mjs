// Run the optional Tor mode once against a real Tor daemon and print what came
// back. Needs a daemon listening on SANGATI_TOR_SOCKS (127.0.0.1:9050 by
// default) and a network that can reach the three public providers. It reads
// only: one package's metadata, one public repository, one encyclopaedia entry.
//
//   tor --SocksPort 127.0.0.1:9050 &
//   node --disable-warning=ExperimentalWarning scripts/tor-real-check.mjs
//
// The last two checks are the ones worth reading: with the mode on, reading an
// address the caller names must be refused, and with the port wrong the read
// must fail rather than go out over this machine's own connection.
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const dir = mkdtempSync(join(tmpdir(), 'sangati-tor-check-'));
process.env.SANGATI_DB = join(dir, 'check.db');
process.env.SANGATI_OUTBOX = join(dir, 'outbox');
process.env.SANGATI_LOG_DIR = join(dir, 'logs');
process.env.SANGATI_ROOT = dir;
process.env.SANGATI_TOR = '1';

const { torGet } = await import('../src/shared/tor.mjs');
const { ensureSeeded } = await import('../src/shared/db.mjs');
const { dispatch } = await import('../src/shared/registry.mjs');
const { VERTICALS_BY_ID } = await import('../src/shared/verticals.mjs');
const { ScopeSet } = await import('../src/shared/scopes.mjs');

const out = {};
try {
  const ip = await torGet('https://check.torproject.org/api/ip');
  out.exit = await ip.json();
} catch (e) { out.exit = { error: e.code || e.message }; }

await ensureSeeded();
const V = VERTICALS_BY_ID.business;
const tool = V.tools.find((t) => t.name === 'connect');
const G = new ScopeSet(['business:R']);
const call = async (args) => {
  const o = await dispatch({ vertical: V, tool, args, grants: G, caller: 'tor-real-check' });
  return o.content ? JSON.parse(o.content.map((c) => c.text || '').join(' ')) : o;
};

const docs = await call({ op: 'docs_lookup', package: 'zod' });
out.docs_lookup = { status: docs.status, version: docs.data && docs.data.version, error: docs.error && docs.error.code, message: docs.error && docs.error.message };
const repo = await call({ op: 'repo_read', repo: 'colinhacks/zod' });
out.repo_read = { status: repo.status, stars: repo.data && repo.data.stars, error: repo.error && repo.error.code, message: repo.error && repo.error.message };
const topic = await call({ op: 'topic_lookup', query: 'Tor (network)' });
out.topic_lookup = { status: topic.status, chars: topic.data && String(topic.data.extract || '').length, error: topic.error && topic.error.code, message: topic.error && topic.error.message };
const page = await call({ op: 'fetch_page', url: 'https://example.com' });
out.fetch_page = { status: page.status, error: page.error && page.error.code };

const good = process.env.SANGATI_TOR_SOCKS;
process.env.SANGATI_TOR_SOCKS = '127.0.0.1:9';
const down = await call({ op: 'docs_lookup', package: 'zod' });
out.port_missing = { status: down.status, error: down.error && down.error.code };
process.env.SANGATI_TOR_SOCKS = good;

console.log(JSON.stringify(out, null, 2));
