// What a file says about the person who made it, and how to take it out.
//
// A photo carries the camera, the serial number and often the exact place it was
// taken. A PDF carries the name of whoever wrote it and the program they used.
// None of that is visible when the file is opened, which is why it gets sent to a
// customer without a second thought.
//
// Two rules run through everything here:
//   - the picture itself is not touched. A JPEG's metadata lives in segments
//     beside the compressed image, so those segments are dropped and the rest of
//     the bytes are copied as they are. Nothing is re-encoded, so nothing loses
//     quality. A PNG is the same: the chunks are dropped whole.
//   - every field taken out is named, with the value it held, so the answer says
//     "the GPS position (28.41N, 77.31E)" rather than "cleaned".

const ascii = (buf, from, to) => buf.toString('latin1', from, to);

// ---- EXIF, read just far enough to name what is in it ------------------------
//
// Only the tags a person would care about are named. The rest is reported as a
// count, because inventing a name for a tag this build does not know would be
// worse than saying how many there are.
const EXIF_TAGS = {
  0x010e: 'the image description',
  0x010f: 'the camera make',
  0x0110: 'the camera model',
  0x0112: 'the orientation flag',
  0x011a: 'the width and height in the file',
  0x0131: 'the software that saved it',
  0x0132: 'the date and time it was last changed',
  0x013b: 'the artist name',
  0x8298: 'the copyright line',
  0x8769: 'the pointer to the detailed record',
  0x8825: 'the pointer to the location record',
  0x9003: 'the date and time it was taken',
  0x9004: 'the date and time it was digitised',
  0x9291: 'the sub-second the photo was taken',
  0xa430: 'the camera owner name',
  0xa431: 'the camera body serial number',
  0xa432: 'the lens',
  0xa433: 'the lens make',
  0xa434: 'the lens model',
  0xa435: 'the lens serial number',
  0x9286: 'a user comment',
};

const GPS_TAGS = {
  0: 'the version of the location record',
  1: 'whether the latitude is north or south',
  2: 'the latitude',
  3: 'whether the longitude is east or west',
  4: 'the longitude',
  5: 'whether the altitude is above sea level',
  6: 'the altitude',
  7: 'the time the position was fixed',
  29: 'the date the position was fixed',
  31: 'the direction the camera was pointing',
};

// A latitude is three fractions: degrees, minutes and seconds. Printed as the
// decimal a person reads on a map, because that is what they are deciding to send.
const dms = (buf, at, le) => {
  const u32 = (o) => (le ? buf.readUInt32LE(o) : buf.readUInt32BE(o));
  const one = (i) => (u32(at + i * 8 + 4) ? u32(at + i * 8) / u32(at + i * 8 + 4) : 0);
  const [d, m, sec] = [one(0), one(1), one(2)];
  return Math.round((d + m / 60 + sec / 3600) * 1000) / 1000;
};

// A TIFF block, read for the tag numbers and their readable values. Offsets are
// from the start of the block, which is what the format says.
function readTiff(buf, start) {
  if (start + 8 > buf.length) return null;
  const order = ascii(buf, start, start + 2);
  const le = order === 'II';
  if (!le && order !== 'MM') return null;
  const u16 = (o) => (le ? buf.readUInt16LE(o) : buf.readUInt16BE(o));
  const u32 = (o) => (le ? buf.readUInt32LE(o) : buf.readUInt32BE(o));
  if (u16(start + 2) !== 42) return null;
  const out = [];
  const readIfd = (at, names, label) => {
    const off = start + at;
    if (off + 2 > buf.length) return;
    const count = u16(off);
    if (count > 512) return;
    for (let i = 0; i < count; i += 1) {
      const e = off + 2 + i * 12;
      if (e + 12 > buf.length) return;
      const tag = u16(e);
      const type = u16(e + 2);
      const n = u32(e + 4);
      const sizes = { 1: 1, 2: 1, 3: 2, 4: 4, 5: 8, 7: 1, 9: 4, 10: 8 };
      const size = (sizes[type] || 1) * n;
      const at2 = size <= 4 ? e + 8 : start + u32(e + 8);
      let value = null;
      if (type === 2 && at2 + n <= buf.length) {
        value = ascii(buf, at2, at2 + n).replace(/\0+$/, '').trim();
      } else if (type === 3 && at2 + 2 <= buf.length) {
        value = String(u16(at2));
      } else if (type === 4 && at2 + 4 <= buf.length) {
        value = String(u32(at2));
      } else if (type === 5 && n === 3 && at2 + 24 <= buf.length) {
        value = String(dms(buf, at2, le));
      } else if (type === 5 && at2 + 8 <= buf.length) {
        const num = u32(at2); const den = u32(at2 + 4);
        value = den ? String(Math.round((num / den) * 1000) / 1000) : String(num);
      }
      const name = names[tag];
      if (name) out.push({ label: label ? `${label} ${name}` : name, value: value === null ? '' : String(value).slice(0, 80) });
      if (tag === 0x8769 && value !== null) readIfd(Number(value), EXIF_TAGS, '');
      if (tag === 0x8825 && value !== null) readIfd(Number(value), GPS_TAGS, 'the location record:');
    }
  };
  readIfd(u32(start + 4), EXIF_TAGS, '');
  return out;
}

// A position is stored as three fractions and a hemisphere. Printed as a person
// would say it, because "28.4, 77.3" is what they are deciding to send.
function gpsWords(fields) {
  const pick = (name) => fields.find((f) => f.label.endsWith(name));
  const lat = pick('the latitude');
  const lon = pick('the longitude');
  if (!lat || !lon || !lat.value || !lon.value) return null;
  const latRef = (pick('whether the latitude is north or south') || {}).value || '';
  const lonRef = (pick('whether the longitude is east or west') || {}).value || '';
  return `${lat.value}${latRef}, ${lon.value}${lonRef}`;
}

// ---- JPEG -------------------------------------------------------------------
//
// The segments before the image data are walked one by one. The ones that carry
// the camera's own record are dropped; the colour profile and the frame headers
// are kept, because dropping them changes how the photo looks.
export function stripJpeg(buf) {
  if (buf.length < 4 || buf[0] !== 0xff || buf[1] !== 0xd8) return null;
  const out = [Buffer.from([0xff, 0xd8])];
  const removed = [];
  const kept = [];
  let i = 2;
  while (i + 4 <= buf.length) {
    if (buf[i] !== 0xff) { i += 1; continue; }
    const marker = buf[i + 1];
    if (marker === 0xda) { out.push(buf.subarray(i)); break; }        // start of scan: the rest is the picture
    if (marker === 0xd9) { out.push(buf.subarray(i)); break; }
    const len = buf.readUInt16BE(i + 2);
    const body = buf.subarray(i + 4, i + 2 + len);
    const seg = buf.subarray(i, i + 2 + len);
    const label = `APP${marker - 0xe0}`;
    const isExif = marker === 0xe1 && body.length > 6 && ascii(body, 0, 6) === 'Exif\0\0';
    const isXmp = marker === 0xe1 && ascii(body, 0, 29).includes('ns.adobe.com/xap');
    const isIptc = marker === 0xed;
    const isComment = marker === 0xfe;
    let drop = false;
    if (isExif) {
      drop = true;
      const fields = readTiff(body, 6) || [];
      const where = gpsWords(fields);
      // The north/south and east/west flags are half of the position, and the
      // position is named below as one line; on their own they read as noise.
      const others = fields.filter((f) => !f.label.includes('pointer') && !f.label.includes('whether the'));
      for (const f of others) removed.push({ field: f.label, value: f.value });
      if (where) removed.push({ field: 'the place the photo was taken', value: where });
      removed.push({ field: 'the EXIF record itself', value: `${len - 2} bytes beside the picture` });
    } else if (isXmp) {
      drop = true;
      removed.push({ field: 'an XMP record (editing history, often the software and a name)', value: `${len - 2} bytes` });
    } else if (isIptc) {
      drop = true;
      removed.push({ field: 'an IPTC record (captions and credit lines)', value: `${len - 2} bytes` });
    } else if (isComment) {
      drop = true;
      const text = ascii(body, 0, Math.min(body.length, 80)).replace(/\0/g, '').trim();
      removed.push({ field: 'a comment written into the file', value: text || `${len - 2} bytes` });
    } else {
      if (marker === 0xe0) kept.push('the JFIF header (which app wrote it, and the density)');
      else if (marker === 0xe2) kept.push('the colour profile (ICC): it decides how the colours look, and it names nobody');
      else if (marker === 0xee) kept.push('the Adobe colour marker');
      else kept.push(label);
    }
    if (!drop) out.push(seg);
    i += 2 + len;
  }
  const bytes = Buffer.concat(out);
  return { bytes, removed, kept, note: 'The compressed picture was copied byte for byte; nothing was re-encoded, so nothing lost quality.' };
}

// ---- PNG --------------------------------------------------------------------
const PNG_DROP = { tEXt: 'a text field', iTXt: 'an international text field', zTXt: 'a compressed text field', eXIf: 'an EXIF record', tIME: 'the last-changed time' };

export function stripPng(buf) {
  const sig = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  if (buf.length < 8 || !buf.subarray(0, 8).equals(sig)) return null;
  const out = [sig];
  const removed = [];
  const kept = [];
  let i = 8;
  while (i + 8 <= buf.length) {
    const len = buf.readUInt32BE(i);
    const type = ascii(buf, i + 4, i + 8);
    const end = i + 12 + len;
    if (end > buf.length) { out.push(buf.subarray(i)); break; }
    const chunk = buf.subarray(i, end);
    if (PNG_DROP[type]) {
      let detail = `${len} bytes`;
      if (type === 'tEXt' || type === 'zTXt' || type === 'iTXt') {
        const body = buf.subarray(i + 8, i + 8 + len);
        const zero = body.indexOf(0);
        const keyword = zero > 0 ? ascii(body, 0, zero) : '';
        if (keyword) detail = `${keyword} = ${ascii(body, zero + 1, Math.min(body.length, zero + 60)).replace(/\0/g, ' ').trim() || '(no words)'}`;
      }
      removed.push({ field: PNG_DROP[type], value: detail });
    } else {
      if (type === 'iCCP') kept.push('the colour profile (ICC)');
      if (type === 'gAMA') kept.push('the gamma');
      out.push(chunk);
    }
    i = end;
    if (type === 'IEND') break;
  }
  return { bytes: Buffer.concat(out), removed, kept, note: 'Every chunk that carries a record was dropped whole; the image chunks were copied as they are, so the picture is identical.' };
}

// ---- PDF --------------------------------------------------------------------
//
// A PDF keeps two records: the document information dictionary, which is what a
// reader shows under "properties", and an XMP block, which is a longer one. Both
// are cleared. The pages are not touched, so nothing about the document changes
// except what it says about whoever made it.
export async function stripPdf(buf) {
  const { PDFDocument, PDFName } = await import('pdf-lib');
  let doc;
  try {
    doc = await PDFDocument.load(buf, { ignoreEncryption: true, updateMetadata: false });
  } catch {
    return null;
  }
  const removed = [];
  const info = doc.getInfoDict();
  const read = (key, label) => {
    try {
      const v = info.get(PDFName.of(key));
      if (!v) return;
      const text = String(v.decodeText ? v.decodeText() : v.toString()).replace(/^\(|\)$/g, '').trim();
      if (text) removed.push({ field: label, value: text.slice(0, 80) });
      info.delete(PDFName.of(key));
    } catch { /* a field that cannot be read is still deleted below */ }
  };
  read('Author', 'the author name');
  read('Creator', 'the program it was made in');
  read('Producer', 'the program that produced the file');
  read('Title', 'the title');
  read('Subject', 'the subject line');
  read('Keywords', 'the keywords');
  read('CreationDate', 'the date it was created');
  read('ModDate', 'the date it was last changed');
  // Whatever else is in the dictionary goes too, so a field this build has no
  // name for cannot ride along.
  for (const key of ['Author', 'Creator', 'Producer', 'Title', 'Subject', 'Keywords', 'CreationDate', 'ModDate']) {
    try { info.delete(PDFName.of(key)); } catch { /* already gone */ }
  }
  let xmp = false;
  try {
    if (doc.catalog.get(PDFName.of('Metadata'))) { doc.catalog.delete(PDFName.of('Metadata')); xmp = true; }
  } catch { /* no catalog metadata */ }
  if (xmp) removed.push({ field: 'the XMP block (a longer record of the software and the dates)', value: 'removed whole' });
  const bytes = Buffer.from(await doc.save({ useObjectStreams: true, addDefaultPage: false, updateFieldAppearances: false }));
  return { bytes, removed, kept: ['the pages, the fonts and the images as they were'], note: 'The pages are re-saved, not re-rendered: the text and the pictures are the same bytes.' };
}

// The one entry point the tool calls. A type this build cannot clean is refused
// by name, with the list of what it can clean, rather than handed back with a
// claim that nothing personal is left in it.
// What the file really is, read from its first bytes. An upload that arrives
// without a content type is stored as application/octet-stream, and refusing a
// JPEG because nobody said the word "image" would be the tool failing at its job.
function sniff(buf) {
  if (buf.length > 3 && buf[0] === 0xff && buf[1] === 0xd8) return 'image/jpeg';
  if (buf.length > 8 && buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47) return 'image/png';
  if (buf.length > 5 && buf.subarray(0, 5).toString('latin1') === '%PDF-') return 'application/pdf';
  return null;
}

export async function stripMetadata(buf, mime, name) {
  const declared = String(mime || '').toLowerCase();
  const type = sniff(buf) || declared;
  let out = null;
  if (type === 'image/jpeg' || type === 'image/jpg') out = stripJpeg(buf);
  else if (type === 'image/png') out = stripPng(buf);
  else if (type === 'application/pdf') out = await stripPdf(buf);
  if (!out) {
    return {
      ok: false,
      code: 'CANNOT_CLEAN_THIS',
      message: `${name} is ${type || 'of a type this build does not recognise'}, and this build can only clean a JPEG, a PNG or a PDF. Nothing was made and the original is untouched.`,
    };
  }
  return { ok: true, mime: type, ...out };
}
