// Documents: real files, made from the book's own numbers.
//
// Not a description of a document. These functions return bytes that a person can
// open: a PDF statement and a PPTX deck, built from the same rows the tools read.
// Both take plain data, so they can be tested without a database.

import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
// Static imports, so the host's file tracer puts both packages (and the font
// metrics pdfkit reads at run time) inside the function bundle. A require() at
// run time is invisible to it, and the first cold start failed on exactly that.
import PDFDocument from 'pdfkit';
// pptxgenjs is loaded on use, through its CommonJS entry: its ESM entry is a .js
// file in a package with no "type", and the host's loader refused it. Loading it
// here rather than at import means a PDF never depends on the deck library.
const requireCjs = createRequire(import.meta.url);
let PptxCtor = null;
function pptxgen() {
  if (!PptxCtor) PptxCtor = requireCjs('pptxgenjs');
  return PptxCtor;
}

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
  const PptxGenJS = pptxgen();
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

// ---- the shop's own paperwork ---------------------------------------------
// A receipt, an invoice and a quotation are the shop's documents, handed to the
// shop's customer. The shop leads the page; Sangati is the maker, small, in the
// footer. Nothing is addressed to the owner and nothing is invented: a field the
// book does not hold (a GSTIN, a tax rate) is simply not printed.

const ONES = ['', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten',
  'eleven', 'twelve', 'thirteen', 'fourteen', 'fifteen', 'sixteen', 'seventeen', 'eighteen', 'nineteen'];
const TENS = ['', '', 'twenty', 'thirty', 'forty', 'fifty', 'sixty', 'seventy', 'eighty', 'ninety'];

function under1000(n) {
  if (n === 0) return '';
  if (n < 20) return ONES[n];
  if (n < 100) return TENS[Math.floor(n / 10)] + (n % 10 ? '-' + ONES[n % 10] : '');
  const rest = n % 100;
  return ONES[Math.floor(n / 100)] + ' hundred' + (rest ? ' and ' + under1000(rest) : '');
}

// Indian grouping: crore, lakh, thousand, hundred.
function wholeInWords(n) {
  if (n === 0) return 'zero';
  const crore = Math.floor(n / 10000000);
  const lakh = Math.floor((n % 10000000) / 100000);
  const thousand = Math.floor((n % 100000) / 1000);
  const rest = n % 1000;
  const parts = [];
  if (crore) parts.push(wholeInWords(crore) + ' crore');
  if (lakh) parts.push(under1000(lakh) + ' lakh');
  if (thousand) parts.push(under1000(thousand) + ' thousand');
  if (rest) parts.push(under1000(rest));
  return parts.join(' ').replace(/\s+/g, ' ').trim();
}

// Rupees in words, the way the Indian books write them on a document:
// "Rupees Fourteen Thousand Only". Every word capitalised, Rupees first, Only
// last, and paise kept in the same sentence when there are any.
export function rupeesInWords(paise) {
  const total = Math.max(0, Math.round(Number(paise) || 0));
  const rupees = Math.floor(total / 100);
  const paiseLeft = total % 100;
  const title = (t) => String(t).split(/\s+/).filter(Boolean)
    .map((w) => w.split('-').map((p) => p.charAt(0).toUpperCase() + p.slice(1)).join('-')).join(' ');
  const head = rupees ? title(wholeInWords(rupees)) : 'Zero';
  const tail = paiseLeft ? ` and ${title(under1000(paiseLeft))} Paise` : '';
  return `Rupees ${head}${tail} Only`;
}

// The line a document is signed on. Every paper a shop hands over carries one:
// who issued it, and a place for the pen.
function signatory(doc, y, label = 'Authorised signatory') {
  const lineY = Math.min(y, doc.page.height - 96);
  doc.moveTo(380, lineY).lineTo(547, lineY).stroke('#999999');
  doc.fontSize(8).fillColor(MUTED).text(label, 380, lineY + 4, { width: 167, align: 'center' });
  return lineY + 22;
}

// The shop's paperwork leads with the shop, not with us: the Sangati mark is the
// small one in the footer ("Made with Sangati"), never the header.
function letterhead(doc, shop) {
  // The mark sits above the shop's own name: the paper comes from Sangati, and
  // the shop is who it is from. A missing or unreadable asset must never break a
  // document or print as an empty box, so it is drawn inside a guard and the page
  // carries on without it.
  let top = 56;
  try {
    doc.image(LOGO, 48, 40, { height: 34 });
    top = 88;
  } catch { top = 56; }
  doc.y = top;
  doc.fontSize(22).fillColor(INK).text(shop.name || 'The shop');
  const line = [shop.address, shop.phone].filter(Boolean).join(' · ');
  if (line) doc.moveDown(0.15).fontSize(9).fillColor(MUTED).text(line);
  if (shop.website) doc.fontSize(9).fillColor(MUTED).text(shop.website, { link: shop.website, underline: true });
  if (shop.upi) doc.fontSize(9).fillColor(MUTED).text(`UPI ${shop.upi}`);
}

function docFooter(doc, { left = 'Made with Sangati', right = new Date().toISOString().slice(0, 10) } = {}) {
  const footY = doc.page.height - 62;
  doc.moveTo(48, footY - 12).lineTo(547, footY - 12).stroke('#DDDDDD');
  doc.image(LOGO, 48, footY, { height: 10 });
  doc.fontSize(7.5).fillColor(MUTED).text(left, 118, footY + 1, { width: 300 })
    .text(right, 430, footY + 1, { width: 110, align: 'right' });
}

function render(build) {
  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({ size: 'A4', margin: 48 });
    const chunks = [];
    doc.on('data', (c) => chunks.push(c));
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);
    build(doc);
    doc.end();
  });
}

// A receipt for one payment, handed to the customer who paid.
// ---- the payment QR ------------------------------------------------------
//
// A QR built for one document: the NPCI UPI intent with the payee, the exact
// amount on this paper and a note naming it. No UPI id on file means no QR and
// no empty box where one would go.
const QRCode = requireCjs('qrcode');

export function upiIntent({ pa, pn, amountPaise, note }) {
  if (!pa) return null;
  const parts = [`pa=${encodeURIComponent(pa)}`];
  if (pn) parts.push(`pn=${encodeURIComponent(pn)}`);
  if (amountPaise) parts.push(`am=${(Number(amountPaise) / 100).toFixed(2)}`);
  parts.push('cu=INR');
  if (note) parts.push(`tn=${encodeURIComponent(String(note).slice(0, 50))}`);
  return `upi://pay?${parts.join('&')}`;
}

export async function qrPng(text) {
  if (!text) return null;
  return QRCode.toBuffer(text, { type: 'png', width: 300, margin: 1, errorCorrectionLevel: 'M' });
}

export async function receiptPdf({ shop = {}, customer = {}, amountPaise = 0, forWhat = '', paidOn = '', mode = '', serial = '', chequeNo = '', drawnOn = '', onAccountOf = '' }) {
  const intent = upiIntent({ pa: shop.upi, pn: shop.name, amountPaise, note: forWhat || serial || 'Payment' });
  const qr = await qrPng(intent);
  // Four things make a receipt: who paid, how much, what for, and the date. Every
  // other line is printed only when the row carries it, and nothing is printed as
  // an empty box. A shop with a name and nothing else still gets a finished page.
  return render((doc) => {
    letterhead(doc, shop);
    if (shop.gstin) doc.fontSize(9).fillColor(MUTED).text(`GSTIN ${shop.gstin}`);
    let y = doc.y + 26;
    doc.moveTo(48, y).lineTo(547, y).stroke('#BBBBBB');
    y += 16;
    doc.fontSize(15).fillColor(INK).text('Receipt', 48, y, { width: 300 });
    const stamp = paidOn || new Date().toISOString().slice(0, 10);
    doc.fontSize(9.5).fillColor(MUTED).text(stamp, 300, y + 4, { width: 247, align: 'right' });
    if (serial) doc.fontSize(9).fillColor(MUTED).text(`No. ${serial}`, 300, y + 18, { width: 247, align: 'right' });
    y += 40;

    doc.fontSize(10).fillColor(MUTED).text('RECEIVED WITH THANKS FROM', 48, y);
    y = doc.y + 4;
    doc.fontSize(13).fillColor(INK).text(customer.name || 'the customer', 48, y, { width: 480 });
    if (customer.phone) doc.fontSize(9).fillColor(MUTED).text(customer.phone, { width: 480 });
    y = doc.y + 22;

    // The amount is the loud object on the page: it is what the paper is for.
    doc.fontSize(30).fillColor(INK).text(rupees(amountPaise), 48, y, { width: 480 });
    doc.fontSize(9.5).fillColor(MUTED).text(rupeesInWords(amountPaise), 48, doc.y + 2, { width: 480 });
    y = doc.y + 24;

    if (qr) {
      // Beside the amount, not below the fold: the QR is what the payer looks for.
      doc.image(qr, 400, y - 62, { width: 96 });
      doc.fontSize(7.5).fillColor(MUTED).text('Scan to pay on UPI', 380, y + 38, { width: 150, align: 'center' });
    }
    const lines = [];
    if (mode) lines.push(['Paid by', mode]);
    if (chequeNo) lines.push(['Cheque / DD no.', chequeNo]);
    if (drawnOn) lines.push(['Drawn on', drawnOn]);
    if (onAccountOf) lines.push(['On account of', onAccountOf]);
    // One reason prints once. A caller that passes the same words for both fields
    // would otherwise print the same sentence twice and read as machine-made.
    if (forWhat && forWhat !== onAccountOf) lines.push(['For', forWhat]);
    for (const [label, value] of lines) {
      doc.fontSize(9).fillColor(MUTED).text(label.toUpperCase(), 48, y, { width: 90 });
      doc.fontSize(10.5).fillColor(INK).text(String(value), 140, y, { width: 400 });
      y = doc.y + 8;
    }
    // The line a shop prints under a cheque receipt, so nobody mistakes a slip
    // for cleared money.
    doc.fontSize(8.5).fillColor(MUTED).text('Cheques are subject to realisation.', 48, y + 6, { width: 480 });
    signatory(doc, Math.max(y + 40, doc.page.height - 150), 'Authorised signatory');
    docFooter(doc, { right: stamp });
  });
}

// A cash memo: the paper a shop hands over when the goods are paid for on the
// spot. No tax columns, because a cash memo is the untaxed sale; the same columns
// the textbook prints, quantity, particulars, rate and amount; the total in words;
// and the line every Indian cash memo carries, "Goods once sold will not be taken
// back", printed as part of the form rather than waiting to be passed in.
export async function cashMemoPdf({
  shop = {}, customer = {}, number = '', issuedOn = '', lines = [],
}) {
  const total = (Array.isArray(lines) ? lines : []).reduce((n, l) => n + Number(l.amountPaise ?? Math.round(Number(l.qty || 0) * Number(l.ratePaise || 0))), 0);
  return render((doc) => {
    letterhead(doc, shop);
    if (shop.gstin) doc.fontSize(9).fillColor(MUTED).text(`GSTIN ${shop.gstin}`);
    let y = doc.y + 26;
    doc.moveTo(48, y).lineTo(547, y).stroke('#BBBBBB');
    y += 16;
    doc.fontSize(15).fillColor(INK).text('CASH MEMO', 48, y, { width: 300 });
    const stamp = issuedOn || new Date().toISOString().slice(0, 10);
    doc.fontSize(9.5).fillColor(MUTED).text(stamp, 300, y + 4, { width: 247, align: 'right' });
    if (number) doc.fontSize(9).fillColor(MUTED).text(`No. ${number}`, 300, y + 18, { width: 247, align: 'right' });
    y += 44;

    doc.fontSize(8.5).fillColor(MUTED).text('SOLD TO', 48, y);
    y = doc.y + 4;
    doc.fontSize(12).fillColor(INK).text(customer.name || 'Cash sale', 48, y, { width: 300 });
    if (customer.phone) doc.fontSize(9).fillColor(MUTED).text(customer.phone, { width: 300 });
    y = doc.y + 18;

    const cols = [48, 100, 300, 350, 440, 547];
    doc.fontSize(8.5).fillColor(MUTED);
    doc.text('QTY', cols[0], y, { width: 45 });
    doc.text('PARTICULARS', cols[1], y, { width: 195 });
    doc.text('RATE', cols[3], y, { width: 85, align: 'right' });
    doc.text('AMOUNT', cols[4], y, { width: 107, align: 'right' });
    doc.moveTo(48, y + 13).lineTo(547, y + 13).stroke('#999999');
    y += 22;
    doc.fillColor(INK).fontSize(9.5);
    for (const l of lines) {
      const amount = Number(l.amountPaise ?? Math.round(Number(l.qty || 0) * Number(l.ratePaise || 0)));
      if (l.qty !== undefined && l.qty !== null) doc.text(String(l.qty), cols[0], y, { width: 45 });
      doc.text(String(l.description || ''), cols[1], y, { width: 195 });
      if (l.ratePaise !== undefined && l.ratePaise !== null) doc.text(rupees(l.ratePaise), cols[3], y, { width: 85, align: 'right' });
      doc.text(rupees(amount), cols[4], y, { width: 107, align: 'right' });
      y += 18;
    }
    doc.moveTo(48, y + 2).lineTo(547, y + 2).stroke('#999999');
    y += 12;
    doc.fontSize(11.5).fillColor(INK).text('Total', 300, y, { width: 137, align: 'right' });
    doc.text(rupees(total), 440, y, { width: 107, align: 'right' });
    y = doc.y + 8;
    doc.fontSize(9).fillColor(MUTED).text(rupeesInWords(total), 48, y, { width: 480 });
    y = doc.y + 14;
    doc.fontSize(9).fillColor(MUTED).text('Goods once sold will not be taken back.', 48, y, { width: 480 });
    signatory(doc, Math.max(y + 40, doc.page.height - 150), 'For ' + (shop.name || 'the shop'));
    docFooter(doc, { right: stamp });
  });
}

export async function invoicePdf({
  shop = {}, customer = {}, number = '', issuedOn = '', dueOn = '', lines = [],
  taxPaise = 0, terms = '', heading = 'Invoice', note = '', gst = null, notice = '',
}) {
  // The QR carries the total this paper actually prints: the GST grand total when
  // there is a tax block, and otherwise the lines plus whatever tax was passed.
  const linesTotal = (Array.isArray(lines) ? lines : []).reduce((n, l) => n + Number(l.amountPaise ?? Math.round(Number(l.qty || 0) * Number(l.ratePaise || 0))), 0);
  const totalForQr = gst && gst.grand_total_paise !== undefined ? gst.grand_total_paise : linesTotal + Number(taxPaise || 0);
  const intent = upiIntent({ pa: shop.upi, pn: shop.name, amountPaise: totalForQr, note: number ? `${heading} ${number}` : heading });
  const qr = await qrPng(intent);
  // A bill that looks like the paper it is: the shop's own block, the customer's,
  // the lines with qty and rate, and the tax shown the way a GST invoice shows it,
  // CGST and SGST apart (or IGST when the sale crosses a state line). A field the
  // row does not carry is not printed: no GSTIN is invented, and a shop with no
  // GSTIN gets no tax block and no blank box where one would go.
  return render((doc) => {
    letterhead(doc, shop);
    // The letterhead already carries the address and phone; this adds only the
    // registration, and only when the shop has one.
    if (notice) doc.moveDown(0.2).fontSize(9).fillColor(INK).text(notice, 48, doc.y, { width: 490 });
    if (shop.gstin) doc.moveDown(0.2).fontSize(8.5).fillColor(MUTED).text(`GSTIN ${shop.gstin}`, { width: 300 });
    doc.moveDown(1).fontSize(15).fillColor(INK).text(`${heading} ${number}`.trim(), 300, doc.y, { width: 247, align: 'right' });
    doc.fontSize(9).fillColor(MUTED);
    if (issuedOn) doc.text(`Date ${issuedOn}`, 300, doc.y, { width: 247, align: 'right' });
    if (dueOn) doc.text(heading === 'Quotation' ? `Valid until ${dueOn}` : `Due ${dueOn}`, 300, doc.y, { width: 247, align: 'right' });

    doc.moveDown(0.9).fontSize(8.5).fillColor(MUTED).text('BILLED TO');
    doc.fontSize(11).fillColor(INK).text(customer.name || 'The customer', { width: 300 });
    doc.fontSize(8.5).fillColor(MUTED);
    if (customer.address) doc.text(String(customer.address), { width: 300 });
    if (customer.phone) doc.text(customer.phone, { width: 300 });
    if (customer.gstin) doc.text(`GSTIN ${customer.gstin}`, { width: 300 });

    const cols = [48, 300, 350, 440, 547];
    const money = (v) => rupees(v || 0);
    doc.moveDown(1).fontSize(8.5).fillColor(MUTED);
    let y = doc.y;
    doc.text('PARTICULARS', cols[0], y, { width: 245 });
    doc.text('QTY', cols[1], y, { width: 45, align: 'right' });
    doc.text('RATE', cols[2], y, { width: 85, align: 'right' });
    doc.text('AMOUNT', cols[3], y, { width: 107, align: 'right' });
    doc.moveTo(48, y + 13).lineTo(547, y + 13).stroke('#999999');
    y += 22;
    doc.fillColor(INK).fontSize(9.5);
    let subtotal = 0;
    for (const l of lines) {
      const amount = Number(l.amountPaise ?? Math.round(Number(l.qty || 0) * Number(l.ratePaise || 0)));
      doc.text(String(l.description || ''), cols[0], y, { width: 240 });
      if (l.qty !== undefined && l.qty !== null) doc.text(String(l.qty), cols[1], y, { width: 45, align: 'right' });
      if (l.ratePaise !== undefined && l.ratePaise !== null) doc.text(money(l.ratePaise), cols[2], y, { width: 85, align: 'right' });
      doc.text(money(amount), cols[3], y, { width: 107, align: 'right' });
      subtotal += amount;
      y += 18;
    }
    doc.moveTo(48, y + 2).lineTo(547, y + 2).stroke('#999999');
    y += 10;

    const row = (label, value, bold = false) => {
      doc.fontSize(bold ? 11.5 : 9.5).fillColor(bold ? INK : MUTED);
      doc.text(label, 300, y, { width: 137, align: 'right' });
      doc.fillColor(INK).text(value, 440, y, { width: 107, align: 'right' });
      y += bold ? 20 : 15;
    };
    row('Taxable value', money(gst && gst.taxable_paise !== undefined ? gst.taxable_paise : subtotal));
    if (gst && gst.cgst_paise !== undefined && gst.cgst_paise !== null) {
      row(`CGST @ ${gst.rate_pct ? gst.rate_pct / 2 : ''}${gst.rate_pct ? '%' : ''}`.replace(' @ %', ''), money(gst.cgst_paise));
      row(`SGST @ ${gst.rate_pct ? gst.rate_pct / 2 : ''}${gst.rate_pct ? '%' : ''}`.replace(' @ %', ''), money(gst.sgst_paise));
    }
    if (gst && gst.igst_paise) row(`IGST @ ${gst.rate_pct ? `${gst.rate_pct}%` : ''}`.replace(' @ ', ' @ '), money(gst.igst_paise));
    if (!gst && taxPaise) row('Tax', money(taxPaise));
    if (gst && gst.round_off_paise) row('Round off', money(gst.round_off_paise));
    const total = gst && gst.grand_total_paise !== undefined ? gst.grand_total_paise : subtotal + Number(taxPaise || 0);
    row('Total', money(total), true);
    doc.fontSize(9).fillColor(MUTED).text(rupeesInWords(total), 48, y, { width: 300 });
    // Under the totals and clear of them, so the tax lines are never covered.
    if (qr) {
      doc.image(qr, 448, y + 8, { width: 88 });
      doc.fontSize(7.5).fillColor(MUTED).text('Scan to pay on UPI', 420, y + 100, { width: 144, align: 'right' });
    }
    y = doc.y + (qr ? 120 : 12);
    doc.fontSize(9).fillColor(MUTED);
    // The standard line a tax invoice carries. A caller's own terms sit under it;
    // the paper never leaves the shop without E.&O.E. on a taxed sale.
    const standard = gst ? 'E.&O.E.' : '';
    if (standard) { doc.text(standard, 48, y, { width: 480 }); y = doc.y + 4; }
    if (terms) { doc.text(terms, 48, y, { width: 480 }); y = doc.y + 4; }
    if (note) { doc.text(note, 48, y, { width: 480 }); y = doc.y + 4; }
    signatory(doc, Math.max(y + 26, doc.page.height - 150), 'For ' + (shop.name || 'the shop'));
    docFooter(doc);
  });
}

// One page that carries a heading, a few facts, a table and a total: the shape
// every sheet in the other areas needs (a GST summary, an ageing sheet, a claim
// pack, a week plan, a warranty list). It reuses the same letterhead and footer
// as the shop's own paperwork, so a sheet made in health looks like it came from
// the same hand as a receipt made in business.
// Any document, set from a title and blocks of content.
//
// One door for a question paper, a checked essay, a project, a letter or a report:
// the caller brings the words, this sets them in the house style with the logo on
// every page and a page number in the footer. It writes none of the words and adds
// no content of its own.
export async function documentPdf({
  title = 'Document', subtitle = '', meta = [], blocks = [], footerNote = '',
} = {}) {
  const doc = new PDFDocument({ size: 'A4', margin: 48, bufferPages: true });
  const chunks = [];
  const done = new Promise((resolve, reject) => {
    doc.on('data', (c) => chunks.push(c));
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);
  });
  const bottom = () => doc.page.height - 96;
  const ensure = (need) => { if (doc.y + need > bottom()) doc.addPage(); };

  // The head: the logo, the title, the line under it, and the lines under that.
  doc.image(LOGO, 48, 48, { height: 16 });
  doc.y = 80;
  doc.fontSize(19).fillColor(INK).text(String(title), 48, doc.y, { width: 499 });
  if (subtitle) doc.moveDown(0.2).fontSize(9.5).fillColor(MUTED).text(String(subtitle), { width: 499 });
  for (const m of meta) doc.fontSize(9).fillColor(MUTED).text(String(m), { width: 499 });
  doc.moveDown(0.55);
  doc.moveTo(48, doc.y).lineTo(547, doc.y).stroke('#BBBBBB');
  doc.moveDown(0.8);

  for (const b of Array.isArray(blocks) ? blocks : []) {
    if (!b || !b.type) continue;
    if (b.type === 'heading') {
      ensure(46);
      doc.moveDown(0.35).fontSize(12.5).fillColor(INK).text(String(b.text || ''), { width: 499 });
      doc.moveDown(0.3);
    } else if (b.type === 'paragraph') {
      doc.fontSize(10.5).fillColor(INK).text(String(b.text || ''), { width: 499, lineGap: 2.2 });
      doc.moveDown(0.55);
    } else if (b.type === 'list') {
      const items = Array.isArray(b.items) ? b.items.filter((i) => String(i || '').trim()) : [];
      items.forEach((item, i) => {
        ensure(30);
        const y = doc.y;
        doc.fontSize(10.5).fillColor(INK).text(b.ordered ? `${i + 1}.` : '·', 48, y, { width: 16 });
        doc.text(String(item), 64, y, { width: 483, lineGap: 2.2 });
        doc.moveDown(0.28);
      });
      doc.x = 48;
      doc.moveDown(0.3);
    } else if (b.type === 'table') {
      const columns = Array.isArray(b.columns) ? b.columns : [];
      if (!columns.length) continue;
      const asked = columns.map((c) => c.width || 100);
      const sum = asked.reduce((n, w) => n + w, 0);
      const widths = sum > 499 ? asked.map((w) => Math.floor((w * 499) / sum)) : asked;
      ensure(60);
      let y = doc.y;
      let x = 48;
      doc.fontSize(8.5).fillColor(MUTED);
      columns.forEach((c, i) => { doc.text(String(c.header || ''), x, y, { width: widths[i], align: c.align || 'left' }); x += widths[i]; });
      doc.moveTo(48, y + 14).lineTo(547, y + 14).stroke('#BBBBBB');
      y += 22;
      doc.fillColor(INK).fontSize(9.5);
      for (const row of Array.isArray(b.rows) ? b.rows : []) {
        if (y > bottom()) { doc.addPage(); y = 60; }
        x = 48;
        const tallest = Math.max(...columns.map((c, i) => doc.heightOfString(String(row[i] ?? ''), { width: widths[i] })));
        columns.forEach((c, i) => {
          doc.text(String(row[i] ?? ''), x, y, { width: widths[i], align: c.align || 'left' });
          x += widths[i];
        });
        y = Math.max(y + tallest, y + 14) + 4;
        doc.y = y;
      }
      doc.x = 48;
      doc.moveDown(0.6);
    } else if (b.type === 'bar_chart') {
      const rows = b.points || [];
      const rowHeight = 28, start = 194, width = 244;
      ensure(rows.length * rowHeight + 36);
      const top = doc.y;
      const max = Math.max(0, ...rows.map(r => r.value));
      const valueLabel = new Intl.NumberFormat('en-IN', { maximumSignificantDigits: 16 });
      doc.save().strokeColor('#777777').moveTo(start, top).lineTo(start, top + rows.length * rowHeight).stroke().restore();
      rows.forEach(({ label, value }, i) => {
        const y = top + i * rowHeight + 5;
        doc.fontSize(9.5).fillColor(INK).text(label, 48, y + 2, { width: 136, height: 17, ellipsis: true });
        if (max > 0 && value > 0) doc.rect(start, y, width * (value / max), 16).fill('#006887');
        doc.fontSize(9).fillColor(INK).text(valueLabel.format(value), 447, y + 2, { width: 100, lineBreak: false });
      });
      const bottomY = top + rows.length * rowHeight + 4;
      doc.fontSize(8.5).fillColor(MUTED).text(`Zero baseline${b.unit ? ' · ' + b.unit : ''}`, 48, bottomY, { width: 499 });
      doc.x = 48;
      doc.y = bottomY + 25;
    } else if (b.type === 'image') {
      let buf = null;
      if (b.base64) buf = Buffer.from(String(b.base64), 'base64');
      else if (b.path) buf = readFileSync(b.path);
      if (!buf) continue;
      const img = doc.openImage(buf);
      const scale = Math.min(499 / img.width, 300 / img.height, 1);
      const w = img.width * scale;
      const h = img.height * scale;
      ensure(h + 20);
      doc.image(buf, 48, doc.y, { width: w, height: h });
      doc.y += h + 6;
      if (b.caption) doc.fontSize(8.5).fillColor(MUTED).text(String(b.caption), 48, doc.y, { width: 499 });
      doc.moveDown(0.6);
    } else if (b.type === 'rule') {
      ensure(24);
      doc.moveTo(48, doc.y).lineTo(547, doc.y).stroke('#DDDDDD');
      doc.moveDown(0.7);
    } else if (b.type === 'pagebreak') {
      doc.addPage();
    }
  }

  if (footerNote) {
    ensure(50);
    doc.moveDown(0.5).fontSize(8.5).fillColor(MUTED).text(String(footerNote), 48, doc.y, { width: 480 });
  }

  // The footer, on every page: the logo, what made it, and which page of how many.
  const range = doc.bufferedPageRange();
  for (let i = range.start; i < range.start + range.count; i += 1) {
    doc.switchToPage(i);
    doc.page.margins.bottom = 0;
    const footY = doc.page.height - 62;
    doc.moveTo(48, footY - 12).lineTo(547, footY - 12).stroke('#DDDDDD');
    doc.image(LOGO, 48, footY, { height: 10 });
    doc.fontSize(7.5).fillColor(MUTED).text('Made with Sangati', 118, footY + 1, { width: 200 });
    doc.text(`Page ${i - range.start + 1} of ${range.count}`, 380, footY + 1, { width: 167, align: 'right' });
  }
  doc.end();
  return done;
}

export function sheetPdf({
  shop = {}, title = 'Sheet', subtitle = '', meta = [], columns = [], rows = [],
  total = null, totalLabel = 'Total', note = '', footerLeft = 'Made with Sangati',
  footerRight = new Date().toISOString().slice(0, 10),
} = {}) {
  return render((doc) => {
    letterhead(doc, shop);
    doc.moveDown(0.8);
    doc.fontSize(15).fillColor(INK).text(title);
    if (subtitle) doc.moveDown(0.15).fontSize(9.5).fillColor(MUTED).text(subtitle);
    let y = doc.y + 10;
    for (const m of meta) {
      doc.fontSize(9).fillColor(MUTED).text(m, 48, y, { width: 500 });
      y = doc.y + 2;
    }
    if (columns.length) {
      y += 8;
      // The sheet is 499pt wide between the margins. A table that asks for
      // more than that is scaled down rather than run off the page edge.
      const asked = columns.map((c) => c.width || 100);
      const askedSum = asked.reduce((n, w) => n + w, 0);
      const widths = askedSum > 499 ? asked.map((w) => Math.floor((w * 499) / askedSum)) : asked;
      let x = 48;
      doc.fontSize(8.5).fillColor(MUTED);
      columns.forEach((c, i) => { doc.text(String(c.header), x, y, { width: widths[i], align: c.align || 'left' }); x += widths[i]; });
      doc.moveTo(48, y + 14).lineTo(547, y + 14).stroke('#BBBBBB');
      y += 22;
      doc.fillColor(INK).fontSize(9.5);
      for (const row of rows) {
        x = 48;
        const startY = y;
        // A cell that wraps sets the height of its whole row, so the next row
        // starts under the tallest cell rather than over it.
        const tallest = Math.max(...columns.map((c, i) => doc.heightOfString(String(row[i] ?? ''), { width: widths[i] })));
        columns.forEach((c, i) => {
          doc.text(String(row[i] ?? ''), x, startY, { width: widths[i], align: c.align || 'left' });
          x += widths[i];
        });
        y = Math.max(startY + tallest, startY + 14) + 4;
        if (y > doc.page.height - 110) { doc.addPage(); y = 60; }
      }
      if (total !== null) {
        doc.moveTo(48, y + 2).lineTo(547, y + 2).stroke('#BBBBBB');
        doc.fontSize(11).fillColor(INK)
          .text(totalLabel, 300, y + 10, { width: 140, align: 'right' })
          .text(String(total), 440, y + 10, { width: 100, align: 'right' });
        y += 30;
      }
    }
    if (note) {
      doc.fontSize(8.5).fillColor(MUTED).text(note, 48, Math.min(y + 14, doc.page.height - 110), { width: 480 });
    }
    docFooter(doc, { left: footerLeft, right: footerRight });
  });
}
