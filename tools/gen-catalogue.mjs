// Writes src/shared/catalogue.mjs from the live registry, so the public
// catalogue cannot drift from the servers. Run after changing any area's tools:
//   node tools/gen-catalogue.mjs
import { writeFileSync } from 'node:fs';
import { VERTICALS } from '../src/shared/verticals.mjs';

const rows = VERTICALS.map((v) => ({
  id: v.id,
  name: v.name,
  tools: v.tools.length,
  actions: v.tools.reduce((n, t) => n + (t.ops ? t.ops.length : 1), 0),
}));

const body = `// Generated from src/shared/verticals.mjs so the public catalogue cannot drift
// from the servers. Pure data: safe to import in a serverless function.
// Regenerate with: node tools/gen-catalogue.mjs

export const CATALOGUE = ${JSON.stringify(rows, null, 2)};

export const TOTAL_TOOLS = CATALOGUE.reduce((n, a) => n + a.tools, 0);
export const TOTAL_ACTIONS = CATALOGUE.reduce((n, a) => n + a.actions, 0);

// The price ladder, one list, same numbers as the page and the licence doc.
export const PAISE = [0, 9900, 19800, 29700, 39600, 49500, 49900];

export const short = (a) => a.id.charAt(0).toUpperCase() + a.id.slice(1);
`;
writeFileSync(new URL('../src/shared/catalogue.mjs', import.meta.url), body);
console.log(rows.map((r) => `${r.id} ${r.tools} tools ${r.actions} actions`).join('\n'));
console.log('total', rows.reduce((n, r) => n + r.tools, 0), 'tools', rows.reduce((n, r) => n + r.actions, 0), 'actions');
