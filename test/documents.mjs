// The documents area makes real files: a PDF that starts with %PDF and carries the
// numbers, and a PPTX that is a zip whose slides carry the same numbers.
import { statementPdf, reviewPptx } from '../src/documents/generate.mjs';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

let pass = 0; let fail = 0;
const ok = (name, cond, extra = '') => { if (cond) { pass += 1; console.log('  ok    ' + name); } else { fail += 1; console.log('  FAIL  ' + name + (extra ? ' :: ' + extra : '')); } };

const rows = [
  { number: 'INV-2411', customer: 'Ramesh Yadav', due_on: '2026-10-31', due_paise: 485000 },
  { number: 'INV-2418', customer: 'Anjali Traders', due_on: '2026-10-17', due_paise: 820000 },
];
const dir = mkdtempSync(join(tmpdir(), 'sangati-docs-'));

const pdf = await statementPdf({ shop: 'Sharma General Store', asOf: '2026-12-11', rows });
writeFileSync(join(dir, 's.pdf'), pdf);
ok('the PDF is a PDF', pdf.subarray(0, 5).toString() === '%PDF-', pdf.subarray(0, 8).toString());
const pdfText = execFileSync('pdftotext', [join(dir, 's.pdf'), '-'], { encoding: 'utf8' });
ok('the PDF carries the customer', pdfText.includes('Ramesh Yadav'));
ok('the PDF carries the total', pdfText.includes('13,050.00'), pdfText.slice(0, 200));

const pptx = await reviewPptx({ shop: 'Sharma General Store', asOf: '2026-12-11', rows, next: ['Send the two oldest reminders first'] });
writeFileSync(join(dir, 's.pptx'), pptx);
ok('the PPTX is a zip', pptx.subarray(0, 2).toString() === 'PK', pptx.subarray(0, 4).toString());
const xml = execFileSync('unzip', ['-p', join(dir, 's.pptx'), 'ppt/slides/slide2.xml'], { encoding: 'utf8' });
ok('slide 2 carries the total', xml.includes('13,050.00'));
ok('slide 2 carries a customer', xml.includes('Anjali Traders'));

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
