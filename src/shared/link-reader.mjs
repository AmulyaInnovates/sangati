// A link a person was given, read from the source's own API.
//
// The point of this file is what it refuses to do. It never fetches the address
// it was handed. It recognises a link from a small set of public sources, takes
// the identifier out of it, and asks that source's own API instead, at an address
// built here from configuration. So the destination is always one this build
// knows, whatever the link says, and the caller chooses a document rather than a
// place to connect to.
//
// Adding a source means adding a row here: how to recognise its links, how to
// validate the identifier, which API to ask, and how to read the answer. Nothing
// else in the build changes, and a link that matches no row is refused by name
// without a single request going out.

import { ToolError } from './registry.mjs';

const UA = 'sangati-mcp/0.1 (reading one public document from its own API)';

// Identifiers are validated before they are ever put in a path, so a link cannot
// smuggle a second request or walk out of the directory it names.
const TITLE = /^[^\u0000-\u001f/\\]{1,200}$/;          // Wikipedia article title
const SLUG = /^[A-Za-z0-9._-]{1,100}$/;                 // one path segment
const PACKAGE = /^(@[a-z0-9-~][a-z0-9-._~]*\/)?[a-z0-9-~][a-z0-9-._~]*$/i;
const ARXIV_ID = /^\d{4}\.\d{4,5}(v\d+)?$/;
const RFC_NUMBER = /^[1-9]\d{0,4}$/;

const env = (name, fallback) => String(process.env[name] || fallback);

function decodeEntities(s) {
  return String(s || '')
    .replace(/&lt;/g, '<').replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"').replace(/&#39;/g, "'")
    .replace(/&amp;/g, '&');
}

function wikiTitleFrom(path) {
  const m = /^\/wiki\/(.+)$/.exec(path);
  if (!m) return null;
  let title = m[1];
  try { title = decodeURIComponent(title); } catch { return null; }
  title = title.replace(/_/g, ' ');
  return TITLE.test(title) ? title : null;
}

// The sources this build knows. Each one: how a link looks, what to validate, the
// API address built from that identifier, and how to read the answer.
export const SOURCES = [
  {
    id: 'wikipedia',
    label: 'Wikipedia',
    hosts: ['wikipedia.org'],
    recognise(url) {
      const title = wikiTitleFrom(url.pathname);
      if (!title) return null;
      const base = env('SANGATI_WIKI_API', 'https://en.wikipedia.org/w/api.php');
      return {
        apiUrl: `${base}?action=query&titles=${encodeURIComponent(title)}&prop=extracts|info&explaintext=1&inprop=url&format=json&formatversion=2&redirects=1`,
        accept: 'application/json',
        parse: (text) => {
          const body = JSON.parse(text);
          const page = body && body.query && Array.isArray(body.query.pages) ? body.query.pages[0] : null;
          if (!page || page.missing) return null;
          return { title: page.title || title, text: String(page.extract || ''), url: page.fullurl || null };
        },
      };
    },
  },
  {
    id: 'github',
    label: 'GitHub',
    hosts: ['github.com'],
    recognise(url) {
      const parts = url.pathname.split('/').filter(Boolean);
      if (parts.length !== 2) return null;
      const [owner, repo] = parts.map((p) => p.replace(/\.git$/, ''));
      if (!SLUG.test(owner) || !SLUG.test(repo)) return null;
      const base = env('SANGATI_GITHUB_API', 'https://api.github.com');
      return {
        apiUrl: `${base}/repos/${owner}/${repo}`,
        accept: 'application/vnd.github+json',
        parse: (text) => {
          const b = JSON.parse(text);
          if (!b || !b.full_name) return null;
          const lines = [
            b.full_name,
            b.description || '',
            b.language ? `language: ${b.language}` : '',
            `stars: ${b.stargazers_count ?? 0}`,
            b.license && b.license.spdx_id ? `licence: ${b.license.spdx_id}` : '',
            b.archived ? 'archived' : '',
            b.pushed_at ? `last push: ${b.pushed_at}` : '',
          ].filter(Boolean);
          return { title: b.full_name, text: lines.join('\n'), url: b.html_url || null };
        },
      };
    },
  },
  {
    id: 'npm',
    label: 'the npm registry',
    hosts: ['npmjs.com'],
    recognise(url) {
      const m = /^\/package\/(.+)$/.exec(url.pathname);
      if (!m) return null;
      let name = m[1];
      try { name = decodeURIComponent(name); } catch { return null; }
      if (!PACKAGE.test(name)) return null;
      const base = env('SANGATI_NPM_REGISTRY', 'https://registry.npmjs.org').replace(/\/+$/, '');
      return {
        apiUrl: `${base}/${name.replace('/', '%2F')}/latest`,
        accept: 'application/json',
        parse: (text) => {
          const b = JSON.parse(text);
          if (!b || !b.name) return null;
          const lines = [b.name, b.version ? `version ${b.version}` : '', b.description || '', b.license ? `licence: ${b.license}` : ''].filter(Boolean);
          return { title: `${b.name}${b.version ? '@' + b.version : ''}`, text: [lines.join('\n'), String(b.readme || '')].filter(Boolean).join('\n\n'), url: b.homepage || null };
        },
      };
    },
  },
  {
    id: 'arxiv',
    label: 'arXiv',
    hosts: ['arxiv.org'],
    recognise(url) {
      const m = /^\/abs\/(.+?)\/?$/.exec(url.pathname);
      if (!m) return null;
      const id = m[1];
      if (!ARXIV_ID.test(id)) return null;
      const base = env('SANGATI_ARXIV_API', 'https://export.arxiv.org/api/query');
      return {
        apiUrl: `${base}?id_list=${encodeURIComponent(id)}`,
        accept: 'application/atom+xml',
        parse: (text) => {
          const entry = /<entry>([\s\S]*?)<\/entry>/.exec(text);
          if (!entry) return null;
          const grab = (tag) => {
            const m2 = new RegExp(`<${tag}[^>]*>([\\s\\S]*?)</${tag}>`).exec(entry[1]);
            return m2 ? decodeEntities(m2[1]).replace(/\s+/g, ' ').trim() : '';
          };
          return { title: grab('title'), text: grab('summary'), url: `https://arxiv.org/abs/${id}` };
        },
      };
    },
  },
  {
    id: 'rfc',
    label: 'the RFC Editor',
    hosts: ['rfc-editor.org'],
    recognise(url) {
      const m = /^\/(?:rfc\/rfc|info\/rfc)(\d{1,5})(?:\.txt)?$/.exec(url.pathname);
      if (!m || !RFC_NUMBER.test(m[1])) return null;
      const n = m[1];
      const base = env('SANGATI_RFC_BASE', 'https://www.rfc-editor.org/rfc');
      return {
        apiUrl: `${base}/rfc${n}.txt`,
        accept: 'text/plain',
        parse: (text) => {
          const lines = text.split('\n');
          const title = (lines.find((l) => /^\s*\S/.test(l) && !/^RFC \d+/.test(l)) || `RFC ${n}`).trim();
          return { title, text: text.slice(0, 20000), url: `https://www.rfc-editor.org/rfc/rfc${n}.html` };
        },
      };
    },
  },
];

export const SUPPORTED = SOURCES.map((s) => `${s.id} (${s.hosts.map((h) => `${h}`).join(', ')})`);

// The host a link may name: the source's own domain, at any subdomain (en.,
// www., export.), and nothing that merely ends in the same letters.
export function hostAllowed(host, source) {
  const h = String(host || '').toLowerCase();
  return source.hosts.some((d) => h === d || h.endsWith(`.${d}`));
}

// The whole decision, in one place: a link in, an API call out, or a named
// refusal. Nothing here touches the network.
export function planLink(rawUrl) {
  const raw = String(rawUrl || '').trim();
  if (!raw) throw new ToolError('BAD_URL', 'A link is needed. Nothing was read.');
  let url;
  try { url = new URL(raw); } catch { throw new ToolError('BAD_URL', `"${raw}" is not a link this build can read. Nothing was read.`); }
  if (!/^https?:$/.test(url.protocol)) throw new ToolError('BAD_URL', `${url.protocol} is not a link on the web. Nothing was read.`);
  for (const source of SOURCES) {
    if (!hostAllowed(url.hostname, source)) continue;
    const plan = source.recognise(url);
    if (plan) return { source: source.id, label: source.label, hosts: source.hosts, userAgent: UA, ...plan };
  }
  throw new ToolError('UNSUPPORTED_SOURCE', `This build reads links from ${SOURCES.map((s) => s.label).join(', ')} only, and ${url.hostname} is not one of them. Nothing was read, and no request went out.`);
}
