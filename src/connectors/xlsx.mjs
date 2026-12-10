// A minimal .xlsx reader. No dependency: an xlsx file is a zip of XML, and the
// only thing we need out of it is the first sheet's cells as strings.
//
// Why not a library: the shop's export is a plain grid of numbers and names, and
// pulling in a parser to read one sheet is more surface than the job needs. What
// it does not do is stated in docs/connectors.md: no formulas are evaluated (the
// cached value is used), no styles, no dates converted from Excel serials unless
// the cell says it is a date.

import { inflateRawSync } from 'node:zlib';

function u16(b, o) { return b.readUInt16LE(o); }
function u32(b, o) { return b.readUInt32LE(o); }

// The zip's central directory is the only reliable place for sizes: a local
// header can carry zeros and a data descriptor instead.
export function unzip(buf) {
  let eocd = -1;
  for (let i = buf.length - 22; i >= 0 && i > buf.length - 66_000; i -= 1) {
    if (u32(buf, i) === 0x06054b50) { eocd = i; break; }
  }
  if (eocd === -1) throw new Error('Not a zip file: no end-of-central-directory record.');
  const count = u16(buf, eocd + 10);
  let off = u32(buf, eocd + 16);
  const files = new Map();
  for (let n = 0; n < count; n += 1) {
    if (u32(buf, off) !== 0x02014b50) break;
    const method = u16(buf, off + 10);
    const compSize = u32(buf, off + 20);
    const nameLen = u16(buf, off + 28);
    const extraLen = u16(buf, off + 30);
    const commentLen = u16(buf, off + 32);
    const localOff = u32(buf, off + 42);
    const name = buf.toString('utf8', off + 46, off + 46 + nameLen);
    const dataStart = localOff + 30 + u16(buf, localOff + 26) + u16(buf, localOff + 28);
    const raw = buf.subarray(dataStart, dataStart + compSize);
    files.set(name, method === 0 ? raw : inflateRawSync(raw));
    off += 46 + nameLen + extraLen + commentLen;
  }
  return files;
}

function decodeXml(s) {
  return String(s)
    .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'").replace(/&#(\d+);/g, (_, d) => String.fromCharCode(Number(d)))
    .replace(/&amp;/g, '&');
}

function colIndex(ref) {
  const letters = /^([A-Z]+)/.exec(ref)?.[1] || 'A';
  let n = 0;
  for (const ch of letters) n = n * 26 + (ch.charCodeAt(0) - 64);
  return n - 1;
}

// Returns rows of strings, first row is the header row of the sheet.
export function readXlsx(buffer) {
  const files = unzip(buffer);
  const shared = [];
  const sst = files.get('xl/sharedStrings.xml');
  if (sst) {
    for (const m of sst.toString('utf8').matchAll(/<si>([\s\S]*?)<\/si>/g)) {
      const texts = [...m[1].matchAll(/<t[^>]*>([\s\S]*?)<\/t>/g)].map((x) => decodeXml(x[1]));
      shared.push(texts.join(''));
    }
  }
  const sheetName = [...files.keys()].filter((k) => /^xl\/worksheets\/sheet\d+\.xml$/.test(k)).sort()[0];
  if (!sheetName) throw new Error('The workbook has no worksheet.');
  const sheet = files.get(sheetName).toString('utf8');
  const rows = [];
  for (const rm of sheet.matchAll(/<row[^>]*>([\s\S]*?)<\/row>/g)) {
    const cells = [];
    for (const cm of rm[1].matchAll(/<c([^>]*)>([\s\S]*?)<\/c>/g)) {
      const attrs = cm[1];
      const ref = /r="([A-Z]+\d+)"/.exec(attrs)?.[1];
      const type = /t="([^"]+)"/.exec(attrs)?.[1];
      const v = /<v>([\s\S]*?)<\/v>/.exec(cm[2])?.[1];
      const inline = /<is>[\s\S]*?<t[^>]*>([\s\S]*?)<\/t>/.exec(cm[2])?.[1];
      let value = '';
      if (type === 's' && v !== undefined) value = shared[Number(v)] ?? '';
      else if (type === 'inlineStr' && inline !== undefined) value = decodeXml(inline);
      else if (v !== undefined) value = decodeXml(v);
      const at = ref ? colIndex(ref) : cells.length;
      while (cells.length < at) cells.push('');
      cells[at] = value;
    }
    if (cells.some((c) => String(c).trim() !== '')) rows.push(cells);
  }
  return rows;
}
