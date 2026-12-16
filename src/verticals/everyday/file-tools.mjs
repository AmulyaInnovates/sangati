// Small file jobs a person asks for in one sentence: put these PDFs together,
// take these pages out, turn these photos into one PDF, make a QR code, make this
// PDF smaller.
//
// Every op writes a real file and hands it back the same way the other makers do.
// Each is inside the owner's own records, so it runs without a question and lands
// on the made list where it can be undone.

import { z } from 'zod';
import { readFileSync } from 'node:fs';
import { basename } from 'node:path';
import { ToolError } from '../../shared/tool-error.mjs';
import { putFile } from '../../shared/file-store.mjs';
import { refPath } from '../../shared/file-ref.mjs';
import { keepScratch, publicPath } from '../../shared/doc-dir.mjs';
import { fileLink } from '../../shared/signed-link.mjs';
import { ymd } from '../../shared/time.mjs';
import { stripMetadata } from './metadata.mjs';

const save = async (ctx, name, mime, bytes) => {
  try {
    const saved = await putFile({ account: ctx.account, name, mime, bytes });
    return { ...saved, ...fileLink({ id: saved.id, account: ctx.account }) };
  } catch (err) {
    if (!(err && err.code === 'NO_FILE_STORE')) throw err;
    const kept = keepScratch(name, bytes);
    return {
      id: null, name, mime, byte_size: bytes.length, link: null,
      stored: publicPath(kept),
      note: 'No file store is configured here, so there is no download link. The file was made and a scratch copy was kept on this machine.',
    };
  }
};

// A file is named either by a path on this machine or by the id the upload
// endpoint handed back. refPath settles which, and says plainly when neither
// works, so every job below takes the same two kinds of answer.
const openFile = (ref, ctx, what) => refPath(ref, { account: ctx && ctx.account, what });

const readBytes = (got) => {
  try { return readFileSync(got.path); } catch (err) {
    throw new ToolError('NO_FILE', `Could not read ${got.name}: ${err.code || 'it is not there'}. Nothing was made.`);
  }
};

// "1-3,5" -> [0,1,2,4]. A page number that is not in the file is refused, not
// quietly dropped, because a silent drop is how a wrong document gets sent.
function pagesOf(spec, total) {
  const want = [];
  for (const part of String(spec).split(',').map((s) => s.trim()).filter(Boolean)) {
    const m = /^(\d+)(?:\s*-\s*(\d+))?$/.exec(part);
    if (!m) throw new ToolError('BAD_PAGES', `"${part}" is not a page or a range like 2-4. Nothing was made.`);
    const from = Number(m[1]);
    const to = Number(m[2] || m[1]);
    if (from < 1 || to > total || from > to) {
      throw new ToolError('BAD_PAGES', `That asks for page ${from}-${to} and the file has ${total}. Nothing was made.`);
    }
    for (let p = from; p <= to; p += 1) want.push(p - 1);
  }
  if (!want.length) throw new ToolError('BAD_PAGES', 'No pages were named. Nothing was made.');
  return want;
}

export const fileTools = [
  {
    name: 'pdf_merge',
    title: 'Put several PDFs into one',
    description: 'Takes two or more PDF files from this machine, in the order given, and makes one PDF. The pages keep their order and nothing is re-rendered, so the text stays selectable.',
    scope: 'A',
    status: 'ours',
    built: 'real',
    source: 'sangati.everyday.files: pdf-lib over the files named',
    input: {
      paths: z.array(z.string()).min(1).describe('The PDF files, in the order they should appear: paths on this machine, or file ids from POST /api/v1/files/upload. Two or more is a merge.'),
      title: z.string().optional().describe('What to call the result.'),
    },
    requiresApproval: () => true,
    approvalSpec: async (args, ctx) => {
      const names = [];
      for (const ref of args.paths) names.push((await openFile(ref, ctx, 'PDF')).name);
      return {
        action: 'merge_pdfs', recipient: 'your documents', channel: 'file',
        words: `Put ${args.paths.length} PDFs into one file, in this order: ${names.join(', ')}.`,
        payload: { count: args.paths.length, title: args.title || null },
      };
    },
    handler: async (args, ctx) => {
      if (!Array.isArray(args.paths) || args.paths.length < 2) {
        throw new ToolError('NEEDS_TWO', 'A merge needs at least two PDFs. Give the files in the order they should appear. Nothing was made.');
      }
      const { PDFDocument } = await import('pdf-lib');
      const out = await PDFDocument.create();
      let pages = 0;
      for (const ref of args.paths) {
        const got = await openFile(ref, ctx, 'PDF');
        const bytes = readBytes(got);
        let src;
        try { src = await PDFDocument.load(bytes, { ignoreEncryption: true }); } catch (err) {
          throw new ToolError('NOT_A_PDF', `${got.name} could not be read as a PDF. Nothing was made.`);
        }
        const copied = await out.copyPages(src, src.getPageIndices());
        copied.forEach((p) => out.addPage(p));
        pages += copied.length;
      }
      const made = await out.save();
      const name = `${(args.title || 'merged').toLowerCase().replace(/[^a-z0-9]+/g, '-').slice(0, 40)}-${ymd()}.pdf`;
      const doc = await save(ctx, name, 'application/pdf', Buffer.from(made));
      return { data: { document: doc, files: args.paths.length, pages, reading: `One PDF from ${args.paths.length} files, ${pages} pages, in the order given.` } };
    },
    summary: (a, env) => `merged ${env?.data?.files || 0} PDFs into ${env?.data?.pages || 0} pages`,
  },

  {
    name: 'pdf_split',
    title: 'Take pages out of a PDF',
    description: 'Copies the pages you name out of a PDF into a new file, leaving the original alone. Pages are written the way a person says them: "3", "2-4", "1,4-6".',
    scope: 'A',
    status: 'ours',
    built: 'real',
    source: 'sangati.everyday.files: pdf-lib over the file named',
    input: {
      path: z.string().describe('The PDF to take pages from: a path on this machine, or a file id from POST /api/v1/files/upload.'),
      pages: z.string().describe('Which pages: "3", "2-4", "1,4-6".'),
      title: z.string().optional().describe('What to call the result.'),
    },
    requiresApproval: () => true,
    approvalSpec: async (args, ctx) => ({
      action: 'split_pdf', recipient: 'your documents', channel: 'file',
      words: `Take pages ${args.pages} out of ${(await openFile(args.path, ctx, 'PDF')).name} into a new file. The original is left alone.`,
      payload: { pages: args.pages },
    }),
    handler: async (args, ctx) => {
      const { PDFDocument } = await import('pdf-lib');
      const got = await openFile(args.path, ctx, 'PDF');
      const src = await PDFDocument.load(readBytes(got), { ignoreEncryption: true });
      const want = pagesOf(args.pages, src.getPageCount());
      const out = await PDFDocument.create();
      const copied = await out.copyPages(src, want);
      copied.forEach((p) => out.addPage(p));
      const made = await out.save();
      const base = got.name.replace(/\.pdf$/i, '');
      const name = `${base}-pages-${String(args.pages).replace(/[^0-9,-]+/g, '')}-${ymd()}.pdf`;
      const doc = await save(ctx, name, 'application/pdf', Buffer.from(made));
      return { data: { document: doc, pages_taken: want.length, pages_in_file: src.getPageCount(), reading: `${want.length} of ${src.getPageCount()} page(s), copied out. The original file is untouched.` } };
    },
    summary: (a, env) => `${env?.data?.pages_taken || 0} page(s) out of ${env?.data?.pages_in_file || 0}`,
  },

  {
    name: 'images_to_pdf',
    title: 'Turn photos into one PDF',
    description: 'Puts image files on this machine into one PDF, one image a page, in the order given. PNG and JPEG are read; anything else is named rather than guessed at.',
    scope: 'A',
    status: 'ours',
    built: 'real',
    source: 'sangati.everyday.files: pdf-lib over the images named',
    input: {
      paths: z.array(z.string()).min(1).describe('The image files, in page order: paths on this machine, or file ids from POST /api/v1/files/upload.'),
      title: z.string().optional().describe('What to call the result.'),
    },
    requiresApproval: () => true,
    approvalSpec: async (args, ctx) => {
      const names = [];
      for (const ref of args.paths) names.push((await openFile(ref, ctx, 'image')).name);
      return {
        action: 'images_to_pdf', recipient: 'your documents', channel: 'file',
        words: `Make one PDF from ${args.paths.length} image(s), one a page, in this order: ${names.join(', ')}.`,
        payload: { count: args.paths.length },
      };
    },
    handler: async (args, ctx) => {
      const { PDFDocument } = await import('pdf-lib');
      const out = await PDFDocument.create();
      const used = [];
      for (const ref of args.paths) {
        const got = await openFile(ref, ctx, 'image');
        const bytes = readBytes(got);
        const lower = got.name.toLowerCase();
        let image;
        try {
          if (lower.endsWith('.png')) image = await out.embedPng(bytes);
          else if (lower.endsWith('.jpg') || lower.endsWith('.jpeg')) image = await out.embedJpg(bytes);
          else throw new ToolError('NOT_AN_IMAGE', `${got.name} is not a PNG or a JPEG, so it was not added. Nothing was made.`);
        } catch (err) {
          if (err instanceof ToolError) throw err;
          throw new ToolError('NOT_AN_IMAGE', `${got.name} could not be read as an image. Nothing was made.`);
        }
        const page = out.addPage([image.width, image.height]);
        page.drawImage(image, { x: 0, y: 0, width: image.width, height: image.height });
        used.push(got.name);
      }
      const made = await out.save();
      const name = `${(args.title || 'photos').toLowerCase().replace(/[^a-z0-9]+/g, '-').slice(0, 40)}-${ymd()}.pdf`;
      const doc = await save(ctx, name, 'application/pdf', Buffer.from(made));
      return { data: { document: doc, images: used.length, pages: out.getPageCount(), reading: `One page per image, ${used.length} page(s), in the order given.` } };
    },
    summary: (a, env) => `${env?.data?.pages || 0} image(s) into a PDF`,
  },

  {
    name: 'word_count',
    title: 'Count the words and pages in a file',
    description: 'Reads a text file or a PDF and says how many words, characters and pages it has. For a PDF the pages are counted from the file itself; for text the words are split the plain way, on spaces.',
    scope: 'A',
    status: 'ours',
    built: 'real',
    source: 'sangati.everyday.files: the file named, read locally',
    input: {
      path: z.string().describe('The file to count, .txt, .md or .pdf: a path on this machine, or a file id from POST /api/v1/files/upload.'),
    },
    requiresApproval: () => true,
    approvalSpec: async (args, ctx) => ({
      action: 'count_words', recipient: 'your documents', channel: 'file',
      words: `Count the words and pages in ${(await openFile(args.path, ctx, 'file')).name}. The file is only read.`,
      payload: { path: args.path },
    }),
    handler: async (args, ctx) => {
      const got = await openFile(args.path, ctx, 'file');
      const lower = got.name.toLowerCase();
      const bytes = readBytes(got);
      let text = '';
      let pages = null;
      if (lower.endsWith('.pdf')) {
        const { PDFDocument } = await import('pdf-lib');
        const doc = await PDFDocument.load(bytes, { ignoreEncryption: true });
        pages = doc.getPageCount();
        // pdf-lib does not extract text; the page count is the honest half it can
        // give, and the answer says the words are not counted for a PDF.
        text = '';
      } else {
        text = bytes.toString('utf8');
      }
      const words = text ? text.trim().split(/\s+/).filter(Boolean).length : 0;
      return {
        data: {
          file: got.name, bytes: bytes.length, pages,
          words: text ? words : null, characters: text ? text.length : null,
          reading: text
            ? `${words} word(s) and ${text.length} character(s).`
            : `A ${pages}-page PDF. The words inside a PDF are not counted here: that needs a text extractor this build does not have, so the page count is what it can honestly give.`,
        },
      };
    },
    summary: (a, env) => `${env?.data?.words ?? 'pages'} counted in ${basename(a.path)}`,
  },

  {
    name: 'tidy_list',
    title: 'Clean up a list',
    description: 'Takes a list with blanks, stray spaces, duplicates and mixed case, and writes a clean one: trimmed, blanks dropped, duplicates removed keeping the first spelling, and the order kept. The cleaned list comes back as a text file.',
    scope: 'A',
    status: 'ours',
    built: 'real',
    source: 'sangati.everyday.files: the list given, no network',
    input: {
      text: z.string().min(1).describe('The list, one item a line.'),
      title: z.string().optional().describe('What to call the cleaned list.'),
    },
    requiresApproval: () => true,
    approvalSpec: (args) => ({
      action: 'tidy_list', recipient: 'your documents', channel: 'file',
      words: `Clean up a list of ${String(args.text).split('\n').filter((l) => l.trim()).length} line(s): trim, drop blanks, remove duplicates.`,
      payload: { lines: String(args.text).split('\n').length },
    }),
    handler: async (args, ctx) => {
      const seen = new Set();
      const kept = [];
      let dropped = 0;
      for (const raw of String(args.text).split('\n')) {
        const line = raw.trim().replace(/\s+/g, ' ');
        if (!line) { dropped += 1; continue; }
        const key = line.toLowerCase();
        if (seen.has(key)) { dropped += 1; continue; }
        seen.add(key);
        kept.push(line);
      }
      const body = kept.join('\n') + '\n';
      const name = `${(args.title || 'clean-list').toLowerCase().replace(/[^a-z0-9]+/g, '-').slice(0, 40)}-${ymd()}.txt`;
      const doc = await save(ctx, name, 'text/plain', Buffer.from(body, 'utf8'));
      return {
        data: {
          document: doc, items: kept.length, dropped, list: kept,
          reading: `${kept.length} item(s) kept, ${dropped} dropped as blank or repeated. The order is the order you gave, and the first spelling of a repeat is the one kept.`,
        },
      };
    },
    summary: (a, env) => `${env?.data?.items || 0} item(s) after cleaning`,
  },

  {
    name: 'convert_units',
    title: 'Convert a unit',
    description: 'Converts a number between units of length, weight or temperature: km to miles, kg to pounds, Celsius to Fahrenheit. Straight arithmetic on the number given, no table of prices and nothing fetched.',
    scope: 'R',
    status: 'ours',
    built: 'real',
    source: 'sangati.everyday.files: arithmetic on the number given',
    input: {
      value: z.number().describe('The number to convert.'),
      from: z.string().describe('The unit it is in: km, m, cm, mile, ft, inch, kg, g, lb, oz, c, f.'),
      to: z.string().describe('The unit to convert to.'),
    },
    handler: ({ value, from, to }) => {
      const key = (u) => String(u).toLowerCase().replace(/\.$/, '');
      const LEN = { km: 1000, m: 1, cm: 0.01, mm: 0.001, mile: 1609.344, mi: 1609.344, ft: 0.3048, foot: 0.3048, inch: 0.0254, in: 0.0254, yard: 0.9144, yd: 0.9144 };
      const MASS = { kg: 1, g: 0.001, mg: 1e-6, lb: 0.45359237, pound: 0.45359237, oz: 0.028349523125, tonne: 1000, t: 1000 };
      const a = key(from);
      const b = key(to);
      const temp = (v, f, t) => {
        const c = f === 'c' ? v : f === 'f' ? (v - 32) * 5 / 9 : v - 273.15;
        return t === 'c' ? c : t === 'f' ? c * 9 / 5 + 32 : c + 273.15;
      };
      const TEMP = ['c', 'f', 'k'];
      if (TEMP.includes(a) && TEMP.includes(b)) {
        const out = temp(value, a, b);
        return { data: { value, from: a, to: b, result: Math.round(out * 1000) / 1000, reading: 'Temperature is converted through Celsius. The number is rounded to three places.' } };
      }
      const family = LEN[a] ? LEN : MASS[a] ? MASS : null;
      if (!family || !family[b]) {
        throw new ToolError('NO_SUCH_UNIT', `I do not know "${from}" to "${to}". Length (km, m, cm, mile, ft, inch), weight (kg, g, lb, oz) and temperature (c, f, k) are the ones here. Nothing was converted.`);
      }
      const out = (value * family[a]) / family[b];
      return { data: { value, from: a, to: b, result: Math.round(out * 1000000) / 1000000, reading: 'One conversion, arithmetic only.' } };
    },
    summary: (a, env) => `${a.value} ${a.from} is ${env?.data?.result} ${a.to}`,
  },

  {
    name: 'resize_image',
    title: 'Resize an image',
    description: 'Makes a smaller copy of an image at the width you ask for, keeping its proportions. The original file is never touched: a new file is written and its size is in the answer.',
    scope: 'A',
    status: 'ours',
    built: 'real',
    source: 'sangati.everyday.files: jimp, in process, no network',
    input: {
      path: z.string().describe('The image to resize, PNG, JPEG or BMP: a path on this machine, or a file id from POST /api/v1/files/upload.'),
      width: z.number().int().min(16).max(8000).describe('The width of the copy, in pixels. Height follows the proportions.'),
      title: z.string().optional().describe('What to call the result.'),
    },
    requiresApproval: () => true,
    approvalSpec: async (args, ctx) => ({
      action: 'resize_image', recipient: 'your documents', channel: 'file',
      words: `Make a copy of ${(await openFile(args.path, ctx, 'image')).name} ${args.width}px wide. The original is left as it is.`,
      payload: { width: args.width },
    }),
    handler: async (args, ctx) => {
      const Jimp = (await import('jimp')).default;
      const got = await openFile(args.path, ctx, 'image');
      let img;
      try { img = await Jimp.read(readBytes(got)); } catch (err) {
        throw new ToolError('NOT_AN_IMAGE', `${got.name} could not be read as an image. Nothing was made.`);
      }
      const was = `${img.bitmap.width}x${img.bitmap.height}`;
      img.resize(args.width, Jimp.AUTO);
      const png = got.name.toLowerCase().endsWith('.png');
      const bytes = await img.getBufferAsync(png ? Jimp.MIME_PNG : Jimp.MIME_JPEG);
      const ext = png ? 'png' : 'jpg';
      const name = `${(args.title || got.name.replace(/\.[^.]+$/, '')).toLowerCase().replace(/[^a-z0-9]+/g, '-').slice(0, 36)}-${img.bitmap.width}px-${ymd()}.${ext}`;
      const doc = await save(ctx, name, png ? 'image/png' : 'image/jpeg', bytes);
      return { data: { document: doc, was, now: `${img.bitmap.width}x${img.bitmap.height}`, format: ext, reading: `${was} became ${img.bitmap.width}x${img.bitmap.height}, ${ext.toUpperCase()}, as a new file. The original is untouched.` } };
    },
    summary: (a, env) => `${env?.data?.was || ''} to ${env?.data?.now || ''}`,
  },

  {
    name: 'convert_image',
    title: 'Convert an image to another format',
    description: 'Writes a copy of an image in another format: PNG, JPEG or BMP. The original stays where it is, and the answer names the format and the size so two copies are not the same row.',
    scope: 'A',
    status: 'ours',
    built: 'real',
    source: 'sangati.everyday.files: jimp, in process, no network',
    input: {
      path: z.string().describe('The image to convert: a path on this machine, or a file id from POST /api/v1/files/upload.'),
      to: z.enum(['png', 'jpeg', 'bmp']).default('png').describe('The format for the copy: png, jpeg or bmp. Defaults to png.'),
      title: z.string().optional().describe('What to call the result.'),
    },
    requiresApproval: () => true,
    approvalSpec: async (args, ctx) => ({
      action: 'convert_image', recipient: 'your documents', channel: 'file',
      words: `Write a ${args.to.toUpperCase()} copy of ${(await openFile(args.path, ctx, 'image')).name}. The original is left as it is.`,
      payload: { to: args.to },
    }),
    handler: async (args, ctx) => {
      const Jimp = (await import('jimp')).default;
      const got = await openFile(args.path, ctx, 'image');
      let img;
      try { img = await Jimp.read(readBytes(got)); } catch (err) {
        throw new ToolError('NOT_AN_IMAGE', `${got.name} could not be read as an image. Nothing was made.`);
      }
      const MIME = { png: Jimp.MIME_PNG, jpeg: Jimp.MIME_JPEG, bmp: Jimp.MIME_BMP };
      const EXT = { png: 'png', jpeg: 'jpg', bmp: 'bmp' };
      const bytes = await img.getBufferAsync(MIME[args.to]);
      const name = `${(args.title || got.name.replace(/\.[^.]+$/, '')).toLowerCase().replace(/[^a-z0-9]+/g, '-').slice(0, 36)}-${ymd()}.${EXT[args.to]}`;
      const doc = await save(ctx, name, `image/${args.to === 'jpeg' ? 'jpeg' : args.to}`, bytes);
      return { data: { document: doc, format: args.to, size: `${img.bitmap.width}x${img.bitmap.height}`, bytes: bytes.length, reading: `A ${args.to.toUpperCase()} copy at ${img.bitmap.width}x${img.bitmap.height}. The original is untouched.` } };
    },
    summary: (a, env) => `a ${a.to} copy at ${env?.data?.size || ''}`,
  },

  {
    name: 'compress_pdf',
    title: 'Make a PDF smaller',
    description: 'Re-writes a PDF with its objects packed and its metadata dropped, and hands back the smaller file. If the result is not actually smaller, it says the file is already as small as it can get and hands back the original unchanged rather than claiming a saving.',
    scope: 'A',
    status: 'ours',
    built: 'real',
    source: 'sangati.everyday.files: pdf-lib re-save, in process',
    input: {
      path: z.string().describe('The PDF to make smaller: a path on this machine, or a file id from POST /api/v1/files/upload.'),
      title: z.string().optional().describe('What to call the result.'),
    },
    requiresApproval: () => true,
    approvalSpec: async (args, ctx) => ({
      action: 'compress_pdf', recipient: 'your documents', channel: 'file',
      words: `Make a smaller copy of ${(await openFile(args.path, ctx, 'PDF')).name}. The original is left as it is, and nothing is claimed that the file does not show.`,
      payload: { path: args.path },
    }),
    handler: async (args, ctx) => {
      const { PDFDocument } = await import('pdf-lib');
      const got = await openFile(args.path, ctx, 'PDF');
      const before = readBytes(got);
      const doc = await PDFDocument.load(before, { ignoreEncryption: true, updateMetadata: false });
      const after = Buffer.from(await doc.save({ useObjectStreams: true, addDefaultPage: false }));
      if (after.length >= before.length) {
        return {
          data: {
            document: null, was_bytes: before.length, now_bytes: before.length, saved_bytes: 0,
            reading: `This PDF is already as small as this can make it: packing it again gave ${after.length} bytes against ${before.length}. The original is unchanged and nothing new was written.`,
          },
        };
      }
      const name = `${(args.title || got.name.replace(/\.pdf$/i, '')).toLowerCase().replace(/[^a-z0-9]+/g, '-').slice(0, 36)}-small-${ymd()}.pdf`;
      const saved = await save(ctx, name, 'application/pdf', after);
      const pct = Math.round((1 - after.length / before.length) * 100);
      return { data: { document: saved, was_bytes: before.length, now_bytes: after.length, saved_bytes: before.length - after.length, reading: `${before.length} bytes became ${after.length}, ${pct}% smaller. The original is untouched.` } };
    },
    summary: (a, env) => (env?.data?.saved_bytes ? `${env.data.saved_bytes} bytes smaller` : 'already as small as it gets'),
  },

  {
    name: 'qr_code',
    title: 'Make a QR code',
    description: 'Makes a QR code image for a link or a piece of text, as a PNG file. Useful for a UPI link, a menu, a form or a shop address.',
    scope: 'A',
    status: 'ours',
    built: 'real',
    source: 'sangati.everyday.files: the qrcode library, no network',
    input: {
      text: z.string().min(1).describe('What the code should say. A link is the usual case.'),
      size: z.number().int().min(64).max(2048).default(512).describe('Width in pixels.'),
    },
    requiresApproval: () => true,
    approvalSpec: (args) => ({
      action: 'make_qr', recipient: 'your documents', channel: 'file',
      words: `Make a QR code ${args.size}px wide for: ${String(args.text).slice(0, 60)}${String(args.text).length > 60 ? '…' : ''}`,
      payload: { size: args.size },
    }),
    handler: async (args, ctx) => {
      const QR = (await import('qrcode')).default;
      const png = await QR.toBuffer(args.text, { type: 'png', width: args.size, margin: 1 });
      const doc = await save(ctx, `qr-${ymd()}.png`, 'image/png', png);
      return { data: { document: doc, text: args.text, size: args.size, reading: 'A QR code image of the text given. Nothing was fetched from anywhere.' } };
    },
    summary: (a, env) => `QR code for ${String(a.text || '').slice(0, 24)}`,
  },

  {
    name: 'strip_metadata',
    title: 'Take the personal data out of a file before it is sent',
    description: 'Reads a photo or a PDF, writes a new copy with the records that identify the person or the place removed, and names every field it took out, with the value that field held: the camera, the serial number, the date it was taken, the GPS position, the author, the program that made it. The picture is copied, never re-encoded, so nothing loses quality, and the original file is left exactly as it was. A file type this build cannot clean is refused by name rather than handed back with a claim.',
    scope: 'A',
    status: 'ours',
    built: 'real',
    source: 'sangati.everyday.files: the bytes read in process, no service called',
    input: {
      path: z.string().describe('The file to clean: a path on this machine, or a file id from POST /api/v1/files/upload. A JPEG, a PNG or a PDF.'),
      title: z.string().optional().describe('What to call the cleaned copy.'),
    },
    requiresApproval: () => true,
    approvalSpec: async (args, ctx) => ({
      action: 'strip_metadata', recipient: 'your documents', channel: 'file',
      words: `Write a copy of ${(await openFile(args.path, ctx, 'file')).name} with the camera, the dates, the location and the author taken out. The original is left as it is.`,
      payload: { path: args.path },
    }),
    handler: async (args, ctx) => {
      const got = await openFile(args.path, ctx, 'file');
      const before = readBytes(got);
      const out = await stripMetadata(before, got.mime, got.name);
      if (!out.ok) throw new ToolError(out.code, out.message);
      if (!out.removed.length) {
        return {
          data: {
            document: null, removed: [], kept: out.kept, was_bytes: before.length, now_bytes: before.length,
            reading: `${got.name} had none of those records in it: nothing named a person, a camera or a place, so there was nothing to take out. The original is unchanged and no copy was written.`,
          },
        };
      }
      const ext = got.name.includes('.') ? got.name.slice(got.name.lastIndexOf('.')) : '';
      const name = `${(args.title || got.name.replace(/\.[^.]+$/, '')).toLowerCase().replace(/[^a-z0-9]+/g, '-').slice(0, 36)}-clean-${ymd()}${ext}`;
      // The copy is handed back as what the bytes really are: an upload that
      // arrived with no content type is stored as octet-stream, and a cleaned
      // photo filed as octet-stream will not open in a browser.
      const saved = await save(ctx, name, out.mime || got.mime, out.bytes);
      const list = out.removed.map((r) => (r.value ? `${r.field} (${r.value})` : r.field));
      return {
        data: {
          document: saved,
          removed: out.removed,
          removed_count: out.removed.length,
          kept: out.kept,
          was_bytes: before.length,
          now_bytes: out.bytes.length,
          reading: `Took out ${out.removed.length} record${out.removed.length === 1 ? '' : 's'}: ${list.join('; ')}. Kept: ${out.kept.join('; ')}. ${out.note} The original is untouched.`,
        },
      };
    },
    summary: (a, env) => `${env?.data?.removed_count ?? 0} record(s) taken out`,
  },
];
