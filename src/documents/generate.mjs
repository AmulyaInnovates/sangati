// Documents: real files, made from the book's own numbers.
//
// Not a description of a document. These functions return bytes that a person can
// open: a PDF statement and a PPTX deck, built from the same rows the tools read.
// Both take plain data, so they can be tested without a database.

import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';

const require = createRequire(import.meta.url);
const PDFDocument = require('pdfkit');
const PptxGenJS = require('pptxgenjs');

// The site's own logo, rendered once from its own SVG by tools/build-doc-logo.mjs.
const LOGO = readFileSync(new URL('./assets/sangati-logo.png', import.meta.url));
const INK = '#141210';
const MUTED = '#6E665C';

const rupees = (paise) => 'Rs ' + (Number(paise) / 100).toLocaleString('en-IN', { minimumFractionDigits: 2 });

// A one-page statement of what is outstanding, one row per invoice.
export function statementPdf({ shop = 'The shop', asOf = new Date().toISOString().slice(0, 10), rows = [] }) {
  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({ size: 'A4', margin: 48 });
    const chunks = [];
    doc.on('data', (c) => chunks.push(c));
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);

    // Logo first, the same asset the site's header uses, at its own aspect ratio.
    // The header logo is the one he asked to be bigger; the footer stays small.
    doc.image(LOGO, 48, 40, { height: 35 });
    doc.y = 104;
    doc.fontSize(20).fillColor(INK).text(shop);
    doc.moveDown(0.2).fontSize(11).fillColor(MUTED).text(`Outstanding, as of ${asOf}`);
    doc.moveDown(1).fillColor(INK).fontSize(12);

    let y = doc.y;
    doc.text('Invoice', 48, y);
    doc.text('Customer', 150, y);
    doc.text('Due on', 330, y);
    doc.text('Amount', 430, y, { width: 110, align: 'right' });
    doc.moveTo(48, y + 16).lineTo(547, y + 16).stroke('#999999');
    y += 26;
    for (const r of rows) {
      doc.text(String(r.number || ''), 48, y);
      doc.text(String(r.customer || ''), 150, y);
      doc.text(String(r.due_on || ''), 330, y);
      doc.text(rupees(r.due_paise || 0), 430, y, { width: 110, align: 'right' });
      y += 20;
    }
    const total = rows.reduce((n, r) => n + Number(r.due_paise || 0), 0);
    doc.moveTo(48, y + 4).lineTo(547, y + 4).stroke('#999999');
    doc.fontSize(13).text('Total due', 330, y + 12).text(rupees(total), 430, y + 12, { width: 110, align: 'right' });

    // Footer: the logo again, small, with where the numbers came from.
    const footY = doc.page.height - 62;
    doc.moveTo(48, footY - 12).lineTo(547, footY - 12).stroke('#DDDDDD');
    doc.image(LOGO, 48, footY, { height: 11 });
    doc.fontSize(8).fillColor(MUTED)
      .text('Made from your own book by Sangati', 130, footY + 1, { width: 300 })
      .text(asOf, 430, footY + 1, { width: 110, align: 'right' });
    doc.end();
  });
}

// A short deck: the number, the rows behind it, and what to do next.
export async function reviewPptx({ shop = 'The shop', asOf = new Date().toISOString().slice(0, 10), rows = [], next = [] }) {
  const pptx = new PptxGenJS();
  pptx.layout = 'LAYOUT_16x9';
  const total = rows.reduce((n, r) => n + Number(r.due_paise || 0), 0);

  // The same logo asset on the cover, and a small one in every slide's footer.
  const LOGO_URI = 'data:image/png;base64,' + LOGO.toString('base64');
  // A dense table slide gets the footer line only: the logo there lands on the last
  // row, which is worse than not having it. Cover and the closing slide carry it.
  const footer = (slide, { logo = true } = {}) => {
    if (logo) slide.addImage({ data: LOGO_URI, x: 0.55, y: 5.05, w: 1.0, h: 0.39 });
    slide.addText('Made from your own book', { x: 6.3, y: 5.1, w: 3.1, h: 0.3, fontSize: 9, color: '6E665C', align: 'right' });
  };

  const cover = pptx.addSlide();
  cover.addImage({ data: LOGO_URI, x: 0.55, y: 0.3, w: 2.0, h: 0.78 });
  footer(cover);
  cover.addText(shop, { x: 0.6, y: 2.0, w: 9, h: 0.8, fontSize: 34, bold: true, color: '1A1A1A' });
  cover.addText(`Month in review · ${asOf}`, { x: 0.6, y: 2.9, w: 9, h: 0.5, fontSize: 16, color: '666666' });

  const money = pptx.addSlide();
  footer(money, { logo: false });
  money.addText('Money owed to you', { x: 0.6, y: 0.5, w: 9, h: 0.6, fontSize: 26, bold: true });
  money.addText(rupees(total), { x: 0.6, y: 1.3, w: 9, h: 0.9, fontSize: 44, bold: true, color: 'FF3B00' });
  money.addText(`${rows.length} invoices outstanding`, { x: 0.6, y: 2.3, w: 9, h: 0.4, fontSize: 14, color: '666666' });
  if (rows.length) {
    money.addTable(
      [['Invoice', 'Customer', 'Due on', 'Amount']].concat(rows.map((r) => [String(r.number || ''), String(r.customer || ''), String(r.due_on || ''), rupees(r.due_paise || 0)])),
      { x: 0.6, y: 2.75, w: 8.8, fontSize: 10.5, border: { type: 'solid', color: 'DDDDDD', pt: 1 } },
    );
  }

  const todo = pptx.addSlide();
  footer(todo);
  todo.addText('What to do next', { x: 0.6, y: 0.5, w: 9, h: 0.6, fontSize: 26, bold: true });
  todo.addText(next.length ? next.map((t) => ({ text: t, options: { bullet: true, breakLine: true } })) : [{ text: 'Nothing outstanding.' }],
    { x: 0.7, y: 1.4, w: 8.6, h: 2.4, fontSize: 16 });

  return pptx.write({ outputType: 'nodebuffer' });
}

// What the two makers can be asked for, in one place.
export const MAKERS = {
  pdf: { ext: 'pdf', mime: 'application/pdf', make: statementPdf },
  pptx: { ext: 'pptx', mime: 'application/vnd.openxmlformats-officedocument.presentationml.presentation', make: reviewPptx },
};
