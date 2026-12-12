// Writes public/browse.json, the data behind the browse panel on the page.
//
// The panel shows every tool in every area with the actions it takes. It is built
// from the live registry, the same source the API serves, so a count on the page
// cannot drift from the build. Run it after changing any area's tools:
//   node tools/gen-browse.mjs

import { writeFileSync } from 'node:fs';
import { VERTICALS } from '../src/shared/verticals.mjs';

// The first sentence of a description, for a tile that has room for one line. A
// description with no full stop is taken whole, and nothing is invented to pad it.
const firstSentence = (text) => {
  const clean = String(text || '').replace(/\s+/g, ' ').trim();
  const cut = clean.match(/^(.{0,150}?[.!?])(\s|$)/);
  const out = cut ? cut[1] : clean.slice(0, 150);
  return out.length < clean.length && !cut ? `${out.trim()}…` : out;
};

const rows = VERTICALS.map((v) => ({
  id: v.id,
  name: v.name,
  tools: v.tools.length,
  actions: v.tools.reduce((n, t) => n + (Array.isArray(t.ops) && t.ops.length ? t.ops.length : 1), 0),
  list: v.tools.map((t) => ({
    name: t.name,
    title: t.title || t.name,
    actions: Array.isArray(t.ops) && t.ops.length ? t.ops.slice() : [t.name],
    about: firstSentence(t.description),
    // A merged tool carries every scope its actions use, as "R·D·A", so the
    // write marker is the A anywhere in that string, not only at the front.
    changes: String(t.scope || '').split('·').map((x) => x.trim()).includes('A'),
  })),
}));

const totalTools = rows.reduce((n, a) => n + a.tools, 0);
const totalActions = rows.reduce((n, a) => n + a.actions, 0);

const body = {
  total_tools: totalTools,
  total_actions: totalActions,
  areas: rows,
};

writeFileSync(new URL('../public/browse.json', import.meta.url), `${JSON.stringify(body, null, 1)}\n`);
console.log(rows.map((r) => `${r.id} ${r.tools} tools ${r.actions} actions`).join('\n'));
console.log('total', totalTools, 'tools', totalActions, 'actions');
