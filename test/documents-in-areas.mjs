#!/usr/bin/env node
// The documents live inside the areas, not in an area of their own.
//
// What this checks: there is no seventh area; each area carries the file tools
// that belong to its rows and none of another area's; every file tool is A and
// stops for a yes before it writes; and the sheet every non-business document is
// built from really is a PDF that carries the words.
//
//   node test/documents-in-areas.mjs

import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { execFileSync } from 'node:child_process';

const dir = mkdtempSync(join(tmpdir(), 'sangati-docareas-'));
process.env.SANGATI_DB = join(dir, 'test.db');
process.env.SANGATI_OUTBOX = join(dir, 'outbox');
process.env.SANGATI_LOG_DIR = join(dir, 'logs');

const { ensureSeeded } = await import('../src/shared/db.mjs');
const { dispatch } = await import('../src/shared/registry.mjs');
const { VERTICALS, VERTICALS_BY_ID, totalTools } = await import('../src/shared/verticals.mjs');
const { ScopeSet } = await import('../src/shared/scopes.mjs');
const { sheetPdf } = await import('../src/documents/generate.mjs');

await ensureSeeded();

let pass = 0;
let fail = 0;
async function check(name, fn) {
  try { await fn(); pass += 1; console.log(`  ok    ${name}`); }
  catch (err) { fail += 1; console.log(`  FAIL  ${name} -> ${err.message}`); }
}
function assert(cond, msg) { if (!cond) throw new Error(msg); }

// One tool per noun now: each area's files are the ops of that area's
// `documents` tool, and the op list is what a host reads to find them.
const expected = {
  business: ['invoice', 'quote', 'receipt', 'statement', 'deck', 'challan'],
  finance: ['statement', 'deck'],
  health: ['visit_summary', 'medicine_sheet', 'claim_pack'],
  time: ['plan_file', 'review_file'],
  everyday: ['notice_sheet', 'warranty_sheet', 'make', 'list'],
  people: [],
  education: [],
};

console.log('the shape of it');
await check('there is no documents area, and the seven areas hold every tool', async () => {
  assert(VERTICALS.length === 7, `${VERTICALS.length} area(s)`);
  assert(!VERTICALS_BY_ID.documents, 'documents is still an area');
  assert(totalTools() === 54, `${totalTools()} tools`);
});

await check('each area carries its own documents and none of another area\'s', async () => {
  for (const [area, names] of Object.entries(expected)) {
    const docs = VERTICALS_BY_ID[area].tools.find((t) => t.name === 'documents');
    const mine = docs ? docs.ops.filter((op) => op !== 'expiring' && op !== 'find' && op !== 'file' && op !== 'index' && op !== 'index_one' && op !== 'index_search') : [];
    assert(JSON.stringify(mine.sort()) === JSON.stringify([...names].sort()), `${area}: ${mine.join(', ') || '(none)'}`);
  }
  // Finance keeps its two sheet-makers on the tools whose rows they print.
  assert(VERTICALS_BY_ID.finance.tools.find((t) => t.name === 'gst').ops.includes('summary_file'), 'the GST sheet went missing');
  assert(VERTICALS_BY_ID.finance.tools.find((t) => t.name === 'receivables').ops.includes('ageing_file'), 'the ageing sheet went missing');
  // The one that would be wrong: a health key must not be able to make an invoice.
  assert(!VERTICALS_BY_ID.health.tools.find((t) => t.name === 'documents').ops.includes('invoice'), 'health can make an invoice');
  assert(!VERTICALS_BY_ID.people.tools.some((t) => t.name === 'documents'), 'people grew a document tool nobody asked for');
});

await check('every file tool is A, stops for a yes, and writes only after it', async () => {
  for (const [area, names] of Object.entries(expected)) {
    for (const name of names) {
      const tool = VERTICALS_BY_ID[area].tools.find((t) => t.name === 'documents');
      assert(tool && tool.ops.includes(name), `${area}/${name} is missing`);
      // `list` reads what was filed and writes nothing, so it is R by design.
      if (name === 'list') {
        assert(tool.scopeFor({ op: name }) === 'R', `${area}/${name} is ${tool.scopeFor({ op: name })}`);
        continue;
      }
      // Scope and the yes are decided per action now, not by the tool's union.
      assert(tool.scopeFor({ op: name }) === 'A', `${area}/${name} is ${tool.scopeFor({ op: name })}`);
      assert(tool.requiresApproval({ op: name }) === true, `${area}/${name} has no approval step`);
      assert(typeof tool.approvalSpec === 'function', `${area}/${name} has no approval step`);
      assert(/file/i.test(tool.description), `${area}/${name} does not say it writes a file`);
    }
  }
});

await check('a health document stops for a yes, and the words say what will be made', async () => {
  const V = VERTICALS_BY_ID.health;
  const tool = V.tools.find((t) => t.name === 'documents');
  const G = new ScopeSet(['health:R', 'health:D', 'health:A']);
  const env = await dispatch({ vertical: V, tool, args: { op: 'visit_summary', months: 4 }, grants: G, caller: 'test' });
  assert(env.error?.code === 'APPROVAL_REQUIRED', `${env.error?.code} ${env.error?.message || ''}`);
  assert(/visit summary/i.test(env.approval.words), env.approval.words);
});

console.log('\nthe sheet every non-business document is built from');
await check('the sheet is a PDF that carries the heading, the rows and the total', async () => {
  const bytes = await sheetPdf({
    shop: { name: 'Aarav', phone: null },
    title: 'Visit summary',
    subtitle: '2026-09-01 to 2026-12-11',
    meta: ['Appointments kept: 2'],
    columns: [{ header: 'What', width: 120 }, { header: 'Detail', width: 300 }, { header: 'When', width: 80, align: 'right' }],
    rows: [['Symptom', 'fever', '2026-12-07'], ['Adherence', 'Metformin: 12 of 14', '']],
    total: '2',
    totalLabel: 'Entries',
    note: 'Every line is pulled from what is stored.',
  });
  assert(bytes.subarray(0, 5).toString() === '%PDF-', bytes.subarray(0, 8).toString());
  const path = join(dir, 'sheet.pdf');
  writeFileSync(path, bytes);
  const text = execFileSync('pdftotext', [path, '-'], { encoding: 'utf8' });
  for (const want of ['Aarav', 'Visit summary', 'Appointments kept: 2', 'fever', 'Metformin: 12 of 14', 'Entries', 'pulled from what is stored']) {
    assert(text.includes(want), `the sheet is missing "${want}"`);
  }
});

await check('a sheet with no rows still makes a page rather than failing', async () => {
  const bytes = await sheetPdf({ shop: { name: 'Aarav' }, title: 'Nothing', columns: [{ header: 'A', width: 100 }], rows: [] });
  assert(bytes.subarray(0, 5).toString() === '%PDF-', 'not a PDF');
});

console.log(`\n${pass} passed, ${fail} failed\n`);
process.exit(fail ? 1 : 0);
