// Posters, thumbnails and social images made from a sentence.
//
// The layout is ours: a paper or ink ground, one accent bar as the loud object,
// the headline set tight and left, a kicker above it and a footer under it. No clip
// art, no stock images, nothing borrowed.
//
// Two files come back from the same layout: a PDF at the exact size in points, so
// it prints and renders 1:1, and an SVG at the same size in pixels, which opens in
// any browser and is what a designer would want to tweak. A PNG would need a
// headless browser to rasterise type this build does not carry, and this tool says
// so rather than handing back a blocky approximation.

import { z } from 'zod';
import { ToolError } from '../../shared/tool-error.mjs';
import { putFile } from '../../shared/file-store.mjs';
import { keepScratch, publicPath } from '../../shared/doc-dir.mjs';
import { openLink } from '../../shared/signed-link.mjs';
import { ymd } from '../../shared/time.mjs';

// Our palette. The paper and the ink are the page's, the accent is the page's.
const THEME = {
  light: { paper: '#F2EDE3', ink: '#141210', accent: '#FF3B00' },
  dark: { paper: '#141210', ink: '#F2EDE3', accent: '#FF3B00' },
};

const SIZES = {
  square: { w: 1080, h: 1080, what: 'a square post' },
  story: { w: 1080, h: 1920, what: 'a story' },
  portrait: { w: 1080, h: 1350, what: 'a portrait post' },
  landscape: { w: 1920, h: 1080, what: 'a landscape image' },
  thumbnail: { w: 1280, h: 720, what: 'a video thumbnail' },
  a4: { w: 1240, h: 1754, what: 'an A4 sheet' },
  a3: { w: 1754, h: 2480, what: 'an A3 sheet' },
};

// Type measured the plain way: an average sans glyph is a little over half its
// size wide. The same measure is used for the PDF and the SVG, so the two files
// break their lines in the same places.
const glyph = (size) => size * 0.56;

function wrap(text, size, width) {
  const words = String(text || '').replace(/\s+/g, ' ').trim().split(' ').filter(Boolean);
  const lines = [];
  let line = '';
  for (const word of words) {
    const next = line ? `${line} ${word}` : word;
    if (glyph(size) * next.length <= width || !line) line = next;
    else { lines.push(line); line = word; }
  }
  if (line) lines.push(line);
  return lines;
}

// One layout, described as shapes and lines of type. Both renderers draw this, so
// the PDF and the SVG cannot disagree about where anything goes.
export function layoutPoster({ headline, subline = '', kicker = '', footer = '', size = 'square', theme = 'light' }) {
  const spec = SIZES[size] || SIZES.square;
  const { w, h } = spec;
  const palette = THEME[theme] || THEME.light;
  const short = Math.min(w, h);
  const pad = Math.round(short * 0.08);
  const barW = Math.max(8, Math.round(short * 0.012));
  const barH = Math.round(short * 0.13);
  const kickerSize = Math.max(14, Math.round(short * 0.022));
  const headSize = Math.round(Math.min(w * 0.115, h * 0.115));
  const lineHeight = Math.round(headSize * 1.06);
  const bodySize = Math.max(16, Math.round(headSize * 0.3));
  const footSize = Math.max(12, Math.round(short * 0.019));

  const textLeft = pad + barW + Math.round(pad * 0.5);
  const textWidth = w - textLeft - pad;

  const shapes = [];
  const lines = [];

  // The loud object: one accent bar, and the rule that repeats it small.
  shapes.push({ kind: 'rect', x: pad, y: pad, w: barW, h: barH, fill: palette.accent });

  if (String(kicker || '').trim()) {
    lines.push({ text: String(kicker).toUpperCase(), x: textLeft, y: pad, size: kickerSize, weight: 'regular', mono: true, fill: palette.accent, spacing: Math.round(kickerSize * 0.14) });
  }

  const headTop = pad + barH + Math.round(pad * 0.55);
  const headLines = wrap(headline, headSize, textWidth);
  if (headLines.length > 6) {
    throw new ToolError('HEADLINE_TOO_LONG', `That headline needs ${headLines.length} lines at this size, which will not fit. Shorten it, or ask for a bigger size. Nothing was made.`);
  }
  headLines.forEach((text, i) => {
    lines.push({ text, x: textLeft, y: headTop + i * lineHeight, size: headSize, weight: 'bold', fill: palette.ink });
  });
  const headBottom = headTop + headLines.length * lineHeight;

  shapes.push({ kind: 'rect', x: pad, y: headBottom + Math.round(pad * 0.35), w: Math.round(short * 0.14), h: Math.max(5, Math.round(short * 0.008)), fill: palette.accent });

  let cursor = headBottom + Math.round(pad * 0.35) + Math.round(short * 0.008) + Math.round(pad * 0.45);
  if (String(subline || '').trim()) {
    const subLines = wrap(subline, bodySize, textWidth);
    subLines.forEach((text, i) => {
      lines.push({ text, x: textLeft, y: cursor + i * Math.round(bodySize * 1.35), size: bodySize, weight: 'regular', fill: palette.ink });
    });
    cursor += subLines.length * Math.round(bodySize * 1.35);
  }

  const footY = h - pad - footSize;
  if (String(footer || '').trim()) {
    lines.push({ text: String(footer), x: pad, y: footY, size: footSize, weight: 'regular', fill: palette.ink, mono: true });
  }
  lines.push({ text: 'sangati', x: w - pad - Math.round(glyph(footSize) * 7), y: footY, size: footSize, weight: 'regular', fill: palette.ink, mono: true });

  return { size: spec, width: w, height: h, palette, shapes, lines, headlineLines: headLines.length };
}

function svgOf(plan) {
  const esc = (v) => String(v == null ? '' : v).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const family = (mono, weight) => (mono
    ? "ui-monospace, SFMono-Regular, Menlo, Consolas, monospace"
    : `Adventor, 'Century Gothic', Futura, 'Avenir Next', 'Segoe UI', system-ui, sans-serif`);
  const parts = [
    `<svg xmlns="http://www.w3.org/2000/svg" width="${plan.width}" height="${plan.height}" viewBox="0 0 ${plan.width} ${plan.height}">`,
    `<rect width="${plan.width}" height="${plan.height}" fill="${plan.palette.paper}"/>`,
  ];
  for (const s of plan.shapes) {
    parts.push(`<rect x="${s.x}" y="${s.y}" width="${s.w}" height="${s.h}" fill="${s.fill}"/>`);
  }
  for (const l of plan.lines) {
    // The baseline sits a little below the top of the line box, as it does in the PDF.
    const baseline = Math.round(l.y + l.size * 0.8);
    parts.push(`<text x="${l.x}" y="${baseline}" fill="${l.fill}" font-family="${family(l.mono)}" font-size="${l.size}" font-weight="${l.weight === 'bold' ? 700 : 400}"${l.spacing ? ` letter-spacing="${l.spacing}"` : ''}>${esc(l.text)}</text>`);
  }
  parts.push('</svg>');
  return parts.join('\n');
}

async function pdfOf(plan) {
  const PDFDocument = (await import('pdfkit')).default;
  const doc = new PDFDocument({ size: [plan.width, plan.height], margin: 0, autoFirstPage: true, info: { Producer: 'Sangati' } });
  const chunks = [];
  doc.on('data', (c) => chunks.push(c));
  const done = new Promise((resolve, reject) => { doc.on('end', resolve); doc.on('error', reject); });
  doc.rect(0, 0, plan.width, plan.height).fill(plan.palette.paper);
  for (const s of plan.shapes) doc.rect(s.x, s.y, s.w, s.h).fill(s.fill);
  for (const l of plan.lines) {
    const font = l.mono ? 'Courier' : (l.weight === 'bold' ? 'Helvetica-Bold' : 'Helvetica');
    doc.font(font).fontSize(l.size).fillColor(l.fill);
    // Letter spacing is carried by the SVG only: this build's pdfkit does not
    // expose characterSpacing, and a missing method must not take the poster down.
    doc.text(l.text, l.x, l.y, { lineBreak: false });
  }
  doc.end();
  await done;
  return Buffer.concat(chunks);
}

const save = async (ctx, name, mime, bytes) => {
  try {
    const saved = await putFile({ account: ctx.account, name, mime, bytes });
    return { ...saved, link: `/api/v1/files/${saved.id}`, open_link: openLink({ id: saved.id, account: ctx.account }) };
  } catch (err) {
    if (!(err && err.code === 'NO_FILE_STORE')) throw err;
    const kept = keepScratch(name, bytes);
    return {
      id: null, name, mime, byte_size: bytes.length, link: null, open_link: null,
      stored: publicPath(kept),
      note: 'No file store is configured here, so there is no download link. The file was made and a scratch copy was kept on the machine that made it.',
    };
  }
};

const slug = (s) => String(s || 'poster').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 40) || 'poster';

export const posterTools = [
  {
    name: 'poster',
    title: 'A poster, thumbnail or social image from a sentence',
    description: 'Sets a headline, a kicker, a subline and a footer onto a canvas of the size you name, in this house style, and hands back two real files: a PDF at that exact size and an SVG of the same layout. It draws no pictures and uses no stock art. A PNG is not produced here, because that needs a browser to rasterise type this deployment does not carry, and the answer says so.',
    scope: 'A',
    status: 'ours',
    built: 'real',
    source: 'sangati.everyday.poster: pdfkit and an SVG of the same layout, no network',
    input: {
      headline: z.string().min(1).describe('The one loud line. Kept short: at a square size it fits about six words a line, six lines at most.'),
      kicker: z.string().optional().describe('A small line above the headline: a series, a date, a place. Set in capitals.'),
      subline: z.string().optional().describe('One or two lines under the headline: the detail.'),
      footer: z.string().optional().describe('A small line along the bottom: a handle, a link, a date.'),
      size: z.enum(['square', 'story', 'portrait', 'landscape', 'thumbnail', 'a4', 'a3']).default('square')
        .describe('square 1080x1080, story 1080x1920, portrait 1080x1350, landscape 1920x1080, thumbnail 1280x720, a4 1240x1754, a3 1754x2480.'),
      theme: z.enum(['light', 'dark']).default('light').describe('light is paper with ink type; dark is ink with paper type. The accent is the same in both.'),
    },
    requiresApproval: () => true,
    approvalSpec: (args) => {
      const plan = layoutPoster(args);
      return {
        action: 'make_poster', recipient: 'your documents', channel: 'file',
        words: `Set "${String(args.headline).trim()}" onto ${plan.size.what} at ${plan.width}x${plan.height}, as a PDF and an SVG.`,
        payload: { size: args.size || 'square', headline_lines: plan.headlineLines },
      };
    },
    handler: async (args, ctx) => {
      const plan = layoutPoster(args);
      const base = slug(args.headline);
      const pdf = await pdfOf(plan);
      const svg = Buffer.from(svgOf(plan), 'utf8');
      const doc = await save(ctx, `${base}-${plan.width}x${plan.height}-${ymd()}.pdf`, 'application/pdf', pdf);
      const image = await save(ctx, `${base}-${plan.width}x${plan.height}-${ymd()}.svg`, 'image/svg+xml', svg);
      return {
        data: {
          document: doc,
          image,
          width: plan.width,
          height: plan.height,
          size: args.size || 'square',
          headline_lines: plan.headlineLines,
          reading: `${plan.size.what} at ${plan.width}x${plan.height}, as a PDF and an SVG of the same layout. No picture is drawn and no stock art is used. A PNG would need a browser to rasterise the type, which this build does not carry.`,
        },
      };
    },
    summary: (a, env) => `${env?.data?.width || 0}x${env?.data?.height || 0} poster`,
  },
];
