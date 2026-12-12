#!/usr/bin/env node
// The small file jobs. Each one has to end in a file that opens: a merge is
// opened again and its pages counted, a split is opened and its pages counted, an
// image becomes a page, and a QR code has to be a PNG. A call that returns ok and
// hands back bytes nobody checked is not proof.
//
//   node test/file-tools.mjs

import { mkdtempSync, writeFileSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const dir = mkdtempSync(join(tmpdir(), 'sangati-files-'));
process.env.SANGATI_DB = join(dir, 'test.db');
process.env.SANGATI_OUTBOX = join(dir, 'outbox');
process.env.SANGATI_LOG_DIR = join(dir, 'logs');
process.env.SANGATI_DOC_DIR = join(dir, 'documents');
process.env.SANGATI_ROOT = dir;

const { VERTICALS_BY_ID } = await import('../src/shared/verticals.mjs');
const { dispatch } = await import('../src/shared/registry.mjs');
const { ScopeSet } = await import('../src/shared/scopes.mjs');
const { docDir } = await import('../src/shared/doc-dir.mjs');
const { PDFDocument } = await import('pdf-lib');

let pass = 0;
let fail = 0;
async function check(name, fn) {
  try { await fn(); pass += 1; console.log(`  ok    ${name}`); }
  catch (err) { fail += 1; console.log(`  FAIL  ${name} -> ${err.message}`); }
}
const assert = (cond, msg) => { if (!cond) throw new Error(msg || 'assertion failed'); };

const E = VERTICALS_BY_ID.everyday;
const files = E.tools.find((t) => t.name === 'files');
const grants = new ScopeSet(['everyday:R', 'everyday:D', 'everyday:A']);
const call = (op, args) => dispatch({ vertical: E, tool: files, args: { op, ...args }, grants, caller: 'test' });

// Two source PDFs with a known number of pages, written where the tool can read them.
async function makePdf(pages, label) {
  const doc = await PDFDocument.create();
  for (let i = 0; i < pages; i += 1) {
    const page = doc.addPage([300, 200]);
    page.drawText(`${label} page ${i + 1}`, { x: 20, y: 100, size: 14 });
  }
  const path = join(dir, `${label}.pdf`);
  writeFileSync(path, await doc.save());
  return path;
}

const a = await makePdf(2, 'alpha');
const b = await makePdf(3, 'beta');

// The file the tool kept, found by its name: the store is absent in a test run, so
// the scratch copy in the documents folder is the file under test.
const { readdirSync } = await import('node:fs');
const findKept = (name) => {
  const slug = String(name).replace(/\.(pdf|png)$/i, '');
  const hit = readdirSync(docDir()).find((f) => f.includes(slug));
  return hit ? join(docDir(), hit) : null;
};

console.log('\nthe small file jobs');

await check('a merge runs with no question, and the file it makes opens with every page in order', async () => {
  const env = await call('merge', { paths: [a, b], title: 'Merged proof' });
  assert(env.status === 'ok', `${env.status} ${env.error?.code || ''} ${env.error?.message || ''}`);
  assert(env.made && env.made.id, 'no made row for a merge');
  const path = findKept(env.data.document.name);
  assert(path, `no file for ${env.data.document.name}`);
  const opened = await PDFDocument.load(readFileSync(path));
  assert(opened.getPageCount() === 5, `${opened.getPageCount()} page(s), expected 5`);
});

await check('a split copies the pages named, and leaves the original alone', async () => {
  const env = await call('split', { path: b, pages: '2-3', title: 'Split proof' });
  assert(env.status === 'ok', `${env.status} ${env.error?.code || ''}`);
  const path = findKept(env.data.document.name);
  const opened = await PDFDocument.load(readFileSync(path));
  assert(opened.getPageCount() === 2, `${opened.getPageCount()} page(s), expected 2`);
  const original = await PDFDocument.load(readFileSync(b));
  assert(original.getPageCount() === 3, 'the original changed');
});

await check('a page number that is not in the file is refused, and nothing is made', async () => {
  const env = await call('split', { path: b, pages: '9', title: 'Bad pages' });
  assert(env.error && env.error.code === 'BAD_PAGES', `${env.status} ${env.error?.code || ''}`);
  assert(!env.made, 'something was made for a refusal');
});

await check('photos become one PDF, one a page', async () => {
  // A real 1x1 PNG, so the embedder is doing the work rather than a stub.
  const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');
  const one = join(dir, 'one.png');
  const two = join(dir, 'two.png');
  writeFileSync(one, png);
  writeFileSync(two, png);
  const env = await call('images_to_pdf', { paths: [one, two], title: 'Photos proof' });
  assert(env.status === 'ok', `${env.status} ${env.error?.code || ''} ${env.error?.message || ''}`);
  const path = findKept(env.data.document.name);
  const opened = await PDFDocument.load(readFileSync(path));
  assert(opened.getPageCount() === 2, `${opened.getPageCount()} page(s), expected 2`);
});

await check('a QR code is a PNG of the text given', async () => {
  const env = await call('qr', { text: 'upi://pay?pa=sharma@okhdfcbank&am=485.00', size: 256 });
  assert(env.status === 'ok', `${env.status} ${env.error?.code || ''}`);
  const path = findKept(env.data.document.name);
  const bytes = readFileSync(path);
  assert(bytes.subarray(1, 4).toString('latin1') === 'PNG', 'not a PNG');
  assert(bytes.length > 200, `${bytes.length} bytes`);
});

await check('a list is cleaned: trimmed, blanks gone, repeats dropped, order kept', async () => {
  const env = await call('tidy', { text: '  milk \n\nMilk\nbread\n  bread  \neggs\n' });
  assert(env.status === 'ok', `${env.status} ${env.error?.code || ''}`);
  assert(JSON.stringify(env.data.list) === JSON.stringify(['milk', 'bread', 'eggs']), JSON.stringify(env.data.list));
  assert(env.data.dropped === 4, `${env.data.dropped} dropped`); // a blank, two repeats and the trailing newline
  const path = findKept(env.data.document.name);
  assert(readFileSync(path, 'utf8').trim().split('\n').length === 3, 'the file does not hold the cleaned list');
});

await check('a text file is counted, and a PDF reports its pages honestly', async () => {
  const txt = join(dir, 'notes.txt');
  writeFileSync(txt, 'one two three four five\n');
  const env = await call('count', { path: txt });
  assert(env.status === 'ok', `${env.status} ${env.error?.code || ''}`);
  assert(env.data.words === 5, `${env.data.words} words`);
  const pdf = await call('count', { path: b });
  assert(pdf.data.pages === 3, `${pdf.data.pages} pages`);
  assert(pdf.data.words === null, 'a PDF cannot have its words counted here, and it should say so');
});

await check('units convert, and an unknown unit is refused by name', async () => {
  const km = await call('convert', { value: 5, from: 'km', to: 'mile' });
  assert(Math.abs(km.data.result - 3.106856) < 0.0001, `${km.data.result}`);
  const c = await call('convert', { value: 100, from: 'c', to: 'f' });
  assert(c.data.result === 212, `${c.data.result}`);
  const bad = await call('convert', { value: 1, from: 'parsec', to: 'm' });
  assert(bad.error && bad.error.code === 'NO_SUCH_UNIT', `${bad.status} ${bad.error?.code}`);
});

await check('an image is resized into a new file, and the original is untouched', async () => {
  const Jimp = (await import('jimp')).default;
  const src = new Jimp(200, 100, 0x9ed14bff);
  const path = join(dir, 'wide.png');
  writeFileSync(path, await src.getBufferAsync(Jimp.MIME_PNG));
  const before = readFileSync(path);
  const env = await call('resize', { path, width: 50 });
  assert(env.status === 'ok', `${env.status} ${env.error?.code || ''} ${env.error?.message || ''}`);
  assert(env.data.was === '200x100' && env.data.now === '50x25', `${env.data.was} -> ${env.data.now}`);
  const out = await Jimp.read(readFileSync(findKept(env.data.document.name)));
  assert(out.bitmap.width === 50 && out.bitmap.height === 25, `${out.bitmap.width}x${out.bitmap.height}`);
  assert(Buffer.compare(before, readFileSync(path)) === 0, 'the original file changed');
});

await check('an image converts to another format, and the row names the format and size', async () => {
  const env = await call('to_format', { path: join(dir, 'wide.png'), to: 'jpeg' });
  assert(env.status === 'ok', `${env.status} ${env.error?.code || ''}`);
  assert(env.data.format === 'jpeg' && env.data.size === '200x100', `${env.data.format} ${env.data.size}`);
  const bytes = readFileSync(findKept(env.data.document.name));
  assert(bytes[0] === 0xff && bytes[1] === 0xd8, 'not a JPEG');
});

await check('compress only claims a saving when the file really got smaller', async () => {
  const env = await call('compress', { path: a });
  assert(env.status === 'ok', `${env.status} ${env.error?.code || ''}`);
  if (env.data.saved_bytes > 0) {
    assert(env.data.now_bytes < env.data.was_bytes, 'it claims a saving and the file is not smaller');
    assert(findKept(env.data.document.name), 'a saving with no file');
  } else {
    assert(env.data.document === null, 'it wrote a file while claiming no saving');
    assert(/already as small/.test(env.data.reading), env.data.reading);
  }
});

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
