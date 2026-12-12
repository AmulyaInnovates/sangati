import { readFileSync } from 'node:fs';
import { GROUPS, MERGED_AWAY } from './src/shared/merge.mjs';
import { VERTICALS } from './src/shared/verticals.mjs';

const files = {
  business: ['src/verticals/business/tools.mjs'],
  finance: ['src/verticals/finance/tools.mjs', 'src/verticals/finance/quick.mjs'],
  time: ['src/verticals/time/tools.mjs'],
  health: ['src/verticals/health/tools.mjs'],
  people: ['src/verticals/people/tools.mjs'],
  everyday: ['src/verticals/everyday/tools.mjs', 'src/verticals/everyday/automation.mjs'],
  education: ['src/verticals/education/tools.mjs'],
};
const MARK = /putFile\(|keepScratch\(|makeAndFile\(|documentPdf\(|invoicePdf\(|receiptPdf\(|sheetPdf\(|statementPdf\(|reviewPptx\(|qrPng\(|fileMadeDocument\(|await save\(|saveOrFile\(/;

function blocks(area) {
  const out = {};
  for (const f of files[area]) {
    const src = readFileSync(f, 'utf8');
    const re = /name: '([a-z0-9_]+)'/g;
    let m; const hits = [];
    while ((m = re.exec(src))) hits.push({ name: m[1], at: m.index });
    hits.forEach((h, i) => {
      const body = src.slice(h.at, i + 1 < hits.length ? hits[i + 1].at : src.length);
      if (!(h.name in out)) out[h.name] = body;
    });
  }
  return out;
}
const areaSrc = {};
const isMaker = (area, tool) => {
  // documents tools come from area-tools.mjs, which writes a file on every op
  if (/^make_/.test(tool)) return 'documents maker (area-tools)';
  areaSrc[area] = areaSrc[area] || blocks(area);
  const body = areaSrc[area][tool];
  if (!body) return null;
  const m = MARK.exec(body);
  return m ? m[0] : null;
};

for (const v of VERTICALS) {
  const groups = GROUPS[v.id] || [];
  const opTool = {};
  for (const g of groups) for (const o of g.ops) opTool[`${g.name}.${o[0]}`] = o[1];
  const makers = []; const others = [];
  for (const t of v.tools) {
    const ops = Array.isArray(t.ops) && t.ops.length ? t.ops : [t.name];
    for (const op of ops) {
      const orig = opTool[`${t.name}.${op}`] || t.name;
      const mark = isMaker(v.id, orig);
      (mark ? makers : others).push(`${t.name}.${op}${orig !== t.name ? ` (${orig})` : ''}${mark ? ` [${mark}]` : ''}`);
    }
  }
  console.log(`\n## ${v.id}: ${makers.length} makers, ${others.length} other, ${makers.length + others.length} total`);
  console.log('MAKERS: ' + makers.join('\n        '));
}
