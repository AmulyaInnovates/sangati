// Writes src/shared/catalogue.mjs from the live registry, so the public
// catalogue cannot drift from the servers. Run after changing any area's tools:
//   node tools/gen-catalogue.mjs
import { readFileSync, writeFileSync } from 'node:fs';
import { VERTICALS } from '../src/shared/verticals.mjs';

// The ladder has one home: src/shared/licence.mjs. It is copied here at generation
// time so the deployed catalogue cannot carry an older set of prices, which is
// exactly what it did when the seventh area was added.
const licenceSrc = readFileSync(new URL('../src/shared/licence.mjs', import.meta.url), 'utf8');
const ladderMatch = /export const PAISE = \[([^\]]+)\]/.exec(licenceSrc);
if (!ladderMatch) throw new Error('could not read PAISE from src/shared/licence.mjs');
const PAISE = ladderMatch[1].split(',').map((n) => Number(n.trim()));
if (PAISE.length !== VERTICALS.length + 1) {
  throw new Error(`the ladder has ${PAISE.length - 1} prices for ${VERTICALS.length} areas`);
}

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

// The price ladder, copied from src/shared/licence.mjs at generation time. It is
// the only ladder in the build; a test fails if the two ever disagree.
export const PAISE = ${JSON.stringify(PAISE)};

export const short = (a) => a.id.charAt(0).toUpperCase() + a.id.slice(1);
`;
writeFileSync(new URL('../src/shared/catalogue.mjs', import.meta.url), body);
console.log(rows.map((r) => `${r.id} ${r.tools} tools ${r.actions} actions`).join('\n'));
console.log('total', rows.reduce((n, r) => n + r.tools, 0), 'tools', rows.reduce((n, r) => n + r.actions, 0), 'actions');
