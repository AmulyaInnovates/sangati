// Documents: real files, made from the book's own numbers.
//
// Not a description of a document. These functions return bytes that a person can
// open: a PDF statement and a PPTX deck, built from the same rows the tools read.
// Both take plain data, so they can be tested without a database.

import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const PDFDocument = require('pdfkit');
const PptxGenJS = require('pptxgenjs');

const rupees = (paise) => 'Rs ' + (Number(paise) / 100).toLocaleString('en-IN', { minimumFractionDigits: 2 });

// A one-page statement of what is outstanding, one row per invoice.
export function statementPdf({ shop = 'The shop', asOf = new Date().toISOString().slice(0, 10), rows = [] }) {
  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({ size: 'A4', margin: 48 });
    const chunks = [];
    doc.on('data', (c) => chunks.push(c));
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);

    doc.fontSize(20).text(shop);
    doc.moveDown(0.2).fontSize(11).fillColor('#555555').text(`Outstanding, as of ${asOf}`);
    doc.moveDown(1).fillColor('#000000').fontSize(12);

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
    doc.end();
  });
}

// A short deck: the number, the rows behind it, and what to do next.
export async function reviewPptx({ shop = 'The shop', asOf = new Date().toISOString().slice(0, 10), rows = [], next = [] }) {
  const pptx = new PptxGenJS();
  pptx.layout = 'LAYOUT_16x9';
  const total = rows.reduce((n, r) => n + Number(r.due_paise || 0), 0);

  const cover = pptx.addSlide();
  cover.addText(shop, { x: 0.6, y: 2.0, w: 9, h: 0.8, fontSize: 34, bold: true, color: '1A1A1A' });
  cover.addText(`Month in review · ${asOf}`, { x: 0.6, y: 2.9, w: 9, h: 0.5, fontSize: 16, color: '666666' });

  const money = pptx.addSlide();
  money.addText('Money owed to you', { x: 0.6, y: 0.5, w: 9, h: 0.6, fontSize: 26, bold: true });
  money.addText(rupees(total), { x: 0.6, y: 1.3, w: 9, h: 0.9, fontSize: 44, bold: true, color: 'FF3B00' });
  money.addText(`${rows.length} invoices outstanding`, { x: 0.6, y: 2.3, w: 9, h: 0.4, fontSize: 14, color: '666666' });
  if (rows.length) {
    money.addTable(
      [['Invoice', 'Customer', 'Due on', 'Amount']].concat(rows.map((r) => [String(r.number || ''), String(r.customer || ''), String(r.due_on || ''), rupees(r.due_paise || 0)])),
      { x: 0.6, y: 2.9, w: 8.8, fontSize: 11, border: { type: 'solid', color: 'DDDDDD', pt: 1 } },
    );
  }

  const todo = pptx.addSlide();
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
