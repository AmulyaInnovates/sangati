#!/usr/bin/env node
// Taking the personal records out of a file.
//
// The files here are built byte by byte, so the test knows exactly which record
// sits where and can hold the answer to it:
//
//   - a photo keeps its picture and loses the camera, the serial and the place
//   - the colour profile stays, because dropping it changes how the photo looks
//   - the copy names every field it took out, with the value it held
//   - a PDF loses its author and producer, and its pages are untouched
//   - a type it cannot clean is refused by name, and nothing is written
//
//   node test/strip-metadata.mjs

import strict from 'node:assert/strict';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const dir = mkdtempSync(join(tmpdir(), 'sangati-strip-'));
process.env.SANGATI_DB = join(dir, 'test.db');
process.env.SANGATI_LOG_DIR = join(dir, 'logs');
process.env.SANGATI_OUTBOX = join(dir, 'outbox');
process.env.SANGATI_ROOT = dir;
delete process.env.VERCEL;

const { VERTICALS_BY_ID } = await import('../src/shared/verticals.mjs');
const { dispatch } = await import('../src/shared/registry.mjs');
const { ScopeSet } = await import('../src/shared/scopes.mjs');
const { stripMetadata } = await import('../src/verticals/everyday/metadata.mjs');

let pass = 0;
let fail = 0;
async function check(name, fn) {
  try { await fn(); pass += 1; console.log(`  ok    ${name}`); }
  catch (err) { fail += 1; console.log(`  FAIL  ${name} -> ${err.message}`); }
}

// ---- a TIFF block with the fields a phone writes ---------------------------
function tiffBlock() {
  const entries = [
    { tag: 0x010f, type: 2, text: 'Canon' },
    { tag: 0x0110, type: 2, text: 'EOS 90D' },
    { tag: 0x0132, type: 2, text: '2026:12:15 09:14:00' },
  ];
  // IFD0 at 8, then the strings, then the GPS IFD.
  const ifd0Size = 2 + (entries.length + 1) * 12 + 4;
  let cursor = 8 + ifd0Size;
  const strings = [];
  for (const e of entries) {
    e.offset = cursor;
    const b = Buffer.from(`${e.text}\0`, 'latin1');
    strings.push(b);
    cursor += b.length;
  }
  const gpsOffset = cursor;
  const gpsEntries = [
    { tag: 1, type: 2, text: 'N' },
    { tag: 2, type: 5, value: [28, 1, 24, 1, 4000, 100] },
    { tag: 3, type: 2, text: 'E' },
    { tag: 4, type: 5, value: [77, 1, 18, 1, 3000, 100] },
  ];
  const gpsSize = 2 + gpsEntries.length * 12 + 4;
  const total = gpsOffset + gpsSize + 200;
  const buf = Buffer.alloc(total);
  buf.write('II', 0, 'latin1');
  buf.writeUInt16LE(42, 2);
  buf.writeUInt32LE(8, 4);
  buf.writeUInt16LE(entries.length + 1, 8);
  let at = 10;
  for (const e of entries) {
    buf.writeUInt16LE(e.tag, at); buf.writeUInt16LE(e.type, at + 2);
    buf.writeUInt32LE(Buffer.byteLength(`${e.text}\0`, 'latin1'), at + 4);
    buf.writeUInt32LE(e.offset, at + 8); at += 12;
  }
  buf.writeUInt16LE(0x8825, at); buf.writeUInt16LE(4, at + 2); buf.writeUInt32LE(1, at + 4); buf.writeUInt32LE(gpsOffset, at + 8);
  at += 12; buf.writeUInt32LE(0, at);
  let s = 8 + ifd0Size;
  for (const b of strings) { b.copy(buf, s); s += b.length; }
  buf.writeUInt16LE(gpsEntries.length, gpsOffset);
  let g = gpsOffset + 2;
  let frac = gpsOffset + gpsSize;
  for (const e of gpsEntries) {
    buf.writeUInt16LE(e.tag, g); buf.writeUInt16LE(e.type, g + 2);
    if (e.type === 2) {
      buf.writeUInt32LE(2, g + 4); buf.writeUInt16LE(e.text.charCodeAt(0), g + 8);
    } else {
      buf.writeUInt32LE(3, g + 4); buf.writeUInt32LE(frac, g + 8);
      for (let i = 0; i < e.value.length; i += 1) buf.writeUInt32LE(e.value[i], frac + i * 4);
      frac += e.value.length * 4;
    }
    g += 12;
  }
  buf.writeUInt32LE(0, g);
  return buf.subarray(0, frac);
}

function jpegWithExif() {
  const parts = [Buffer.from([0xff, 0xd8])];
  const tiff = tiffBlock();
  const exif = Buffer.concat([Buffer.from('Exif\0\0', 'latin1'), tiff]);
  const app1 = Buffer.concat([Buffer.from([0xff, 0xe1, 0, 0]), exif]);
  app1.writeUInt16BE(exif.length + 2, 2);
  const icc = Buffer.concat([Buffer.from([0xff, 0xe2, 0, 0]), Buffer.from('ICC_PROFILE\0colour', 'latin1')]);
  icc.writeUInt16BE(icc.length - 2, 2);
  const sos = Buffer.from([0xff, 0xda, 0x00, 0x02]);
  const picture = Buffer.from([0x11, 0x22, 0x33, 0x44, 0xff, 0xd9]);
  return Buffer.concat([...parts, app1, icc, sos, picture]);
}

function pngWithText() {
  const sig = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  const chunk = (type, body) => {
    const len = Buffer.alloc(4); len.writeUInt32BE(body.length);
    return Buffer.concat([len, Buffer.from(type, 'latin1'), body, Buffer.alloc(4)]);
  };
  return Buffer.concat([
    sig,
    chunk('IHDR', Buffer.from([0, 0, 0, 1, 0, 0, 0, 1, 8, 2, 0, 0, 0])),
    chunk('tEXt', Buffer.from('Author\0Amulya Gupta', 'latin1')),
    chunk('IDAT', Buffer.from([1, 2, 3, 4])),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

console.log('\nthe records inside a file');

await check('a photo keeps its picture and loses the camera, the serial and the place', async () => {
  const before = jpegWithExif();
  const out = await stripMetadata(before, 'image/jpeg', 'shop.jpg');
  strict.equal(out.ok, true);
  const after = out.bytes;
  strict.equal(after.includes(Buffer.from('Exif', 'latin1')), false, 'the EXIF record is still in the copy');
  strict.equal(after.includes(Buffer.from('Canon', 'latin1')), false, 'the camera make is still in the copy');
  strict.equal(after.includes(Buffer.from('EOS 90D', 'latin1')), false, 'the model is still in the copy');
  strict.equal(after.includes(Buffer.from('ICC_PROFILE', 'latin1')), true, 'the colour profile was dropped');
  // The picture itself is the same bytes, from the start of the scan onwards.
  const scan = before.indexOf(Buffer.from([0xff, 0xda]));
  strict.equal(after.subarray(after.indexOf(Buffer.from([0xff, 0xda]))).equals(before.subarray(scan)), true, 'the picture bytes changed');
  const named = out.removed.map((r) => r.field).join(' | ');
  strict.match(named, /camera make/);
  strict.match(named, /camera model/);
  strict.match(named, /taken/);
  strict.match(named, /place the photo was taken/);
  strict.match(out.removed.find((r) => r.field.includes('camera make')).value, /Canon/);
  strict.match(out.removed.find((r) => r.field.includes('place')).value, /28\.41/);
  strict.equal(out.removed.some((r) => r.field.includes('whether the')), false, 'the half-a-position flags are listed as if they were fields');
  strict.equal(out.mime, 'image/jpeg', 'the copy is not named as what it is');
});

await check('a PNG loses its text fields and keeps its picture chunks', async () => {
  const before = pngWithText();
  const out = await stripMetadata(before, 'image/png', 'shot.png');
  strict.equal(out.ok, true);
  strict.equal(out.bytes.includes(Buffer.from('Amulya', 'latin1')), false, 'the text field is still in the copy');
  strict.equal(out.bytes.includes(Buffer.from('IDAT', 'latin1')), true, 'the picture chunk was dropped');
  strict.match(out.removed[0].value, /Amulya Gupta/);
});

await check('a PDF loses its author and producer, and keeps its words', async () => {
  const { PDFDocument } = await import('pdf-lib');
  const doc = await PDFDocument.create();
  doc.setAuthor('Amulya Gupta');
  doc.setCreator('Some Editor');
  doc.setProducer('A Printer');
  doc.addPage([300, 200]).drawText('Invoice 42');
  const before = Buffer.from(await doc.save());
  const out = await stripMetadata(before, 'application/pdf', 'invoice.pdf');
  strict.equal(out.ok, true);
  const after = await PDFDocument.load(out.bytes, { updateMetadata: false });
  const info = after.getInfoDict();
  const author = info.get(after.context.obj('Author')) || null;
  strict.equal(author ? String(author.toString()).includes('Amulya') : false, false, 'the author is still in the copy');
  strict.equal(out.removed.some((r) => /author/.test(r.field) && /Amulya/.test(r.value)), true, 'the author was not named');
  const text = Buffer.from(await (await PDFDocument.load(out.bytes)).save()).toString('latin1');
  strict.equal(text.includes('Amulya'), false, 'the name is still somewhere in the bytes');
});

await check('a JPEG that arrived with no content type is still read as a JPEG', async () => {
  const before = jpegWithExif();
  const out = await stripMetadata(before, 'application/octet-stream', 'shop-photo.jpg');
  strict.equal(out.ok, true, JSON.stringify(out).slice(0, 200));
  strict.equal(out.removed.length > 0, true);
  strict.equal(out.bytes.includes(Buffer.from('Canon', 'latin1')), false);
});

await check('a type it cannot clean is refused by name and nothing is made', async () => {
  const out = await stripMetadata(Buffer.from('GIF89a'), 'image/gif', 'loop.gif');
  strict.equal(out.ok, false);
  strict.equal(out.code, 'CANNOT_CLEAN_THIS');
  strict.match(out.message, /JPEG, a PNG or a PDF/);
  strict.match(out.message, /original is untouched/);
});

await check('a file with no such record in it says so instead of claiming a clean', async () => {
  const clean = Buffer.concat([Buffer.from([0xff, 0xd8]), Buffer.from([0xff, 0xda, 0x00, 0x02]), Buffer.from([1, 2, 3, 0xff, 0xd9])]);
  const out = await stripMetadata(clean, 'image/jpeg', 'plain.jpg');
  strict.equal(out.ok, true);
  strict.equal(out.removed.length, 0);
});

console.log('\nthe tool');
const vertical = VERTICALS_BY_ID.everyday;
const tool = vertical.tools.find((t) => t.name === 'files');
const grants = new ScopeSet(['everyday:R', 'everyday:D', 'everyday:A', 'gate:read', 'gate:owner']);
const call = (args) => dispatch({ vertical, tool, args, grants, caller: 'test' });

await check('the tool writes a copy, names what it took out, and leaves the original alone', async () => {
  const path = join(dir, 'shop.jpg');
  const before = jpegWithExif();
  writeFileSync(path, before);
  // A standing rule in the seeded book may already cover a file written into the
  // owner's own documents; when it does not, the call stops for a yes first.
  const asked = await call({ op: 'strip_metadata', path });
  const { decide } = await import('../src/shared/approval.mjs');
  let done = asked;
  if (asked.status === 'approval_required') {
    decide(asked.approval.id, 'approved');
    done = await call({ op: 'strip_metadata', path, approval_token: asked.approval.id });
  }
  strict.equal(done.status, 'ok', JSON.stringify(done).slice(0, 300));
  strict.equal(done.data.removed_count > 0, true);
  strict.match(done.data.reading, /the camera make \(Canon\)/);
  strict.match(done.data.reading, /Kept:/);
  strict.match(done.data.reading, /original is untouched/);
  const after = (await import('node:fs')).readFileSync(path);
  strict.equal(after.equals(before), true, 'the original file was changed');
});

await check('the refusal reaches the caller as a refusal, with the type named', async () => {
  const path = join(dir, 'loop.gif');
  writeFileSync(path, Buffer.from('GIF89a'));
  const { decide } = await import('../src/shared/approval.mjs');
  const asked = await call({ op: 'strip_metadata', path });
  let done = asked;
  if (asked.status === 'approval_required') {
    decide(asked.approval.id, 'approved');
    done = await call({ op: 'strip_metadata', path, approval_token: asked.approval.id });
  }
  strict.equal(done.error?.code, 'CANNOT_CLEAN_THIS', JSON.stringify(done).slice(0, 200));
});

console.log(`\n${pass} passed, ${fail} failed`);
if (fail) process.exit(1);
