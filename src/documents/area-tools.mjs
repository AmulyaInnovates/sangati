// The documents, inside the areas that own them.
//
// There is one maker module (./generate.mjs) and one file store, but no seventh
// area: each area carries the file tools that belong to its own rows, on its own
// URL and its own licence. A health key makes a visit summary; it cannot make an
// invoice, because the invoice tool is not on the health server.
//
// Every maker writes a file, so every maker is A: it stops, and the words it is
// bound to are what will be made.

import { z } from 'zod';
import { ToolError } from '../shared/registry.mjs';
import { nowIso, ymd, addDays } from '../shared/time.mjs';
import { inr } from '../shared/format.mjs';
import { putFile } from '../shared/file-store.mjs';
import { canKeepDocuments, keepScratch, publicPath } from '../shared/doc-dir.mjs';
import { fileLink } from '../shared/signed-link.mjs';
import { all } from '../shared/db.mjs';
// Loaded on use: a document library that fails to load must break these tools
// only, never the whole API.
const gen = () => import('./generate.mjs');

const SOURCE = 'sangati.documents: book_files (Postgres) · made from this area\'s own rows';

function setting(key) {
  const row = all('SELECT value FROM settings WHERE key = ?', key)[0];
  return (row && row.value) || null;
}

// A document is the shop speaking on paper, so it may only carry a name the
// account actually chose. There is no fallback and no seed value here: a file
// with somebody else's shop name on it is worse than no file, and "The shop" is
// a placeholder that would go out to a customer. If the book has not been named,
// every maker refuses and says which action names it.
function shopName() { return setting('shop_name'); }

function assertNamed() {
  const name = shopName();
  if (!name || !String(name).trim()) {
    throw new ToolError('SHOP_NOT_NAMED',
      'This book has no shop name yet, so nothing was made: a document would have to print a name the account never chose. Set it with business shop (op set) and make the file again.');
  }
  return String(name).trim();
}

function shopMeta() {
  assertNamed();
  return {
    name: shopName(),
    address: setting('shop_address'),
    phone: setting('shop_phone'),
    upi: setting('shop_upi'),
    gstin: setting('shop_gstin'),
    state: setting('shop_state'),
    gstStateCode: setting('shop_gst_state_code'),
    gstProfile: JSON.parse(setting('shop_gst_registration') || 'null'),
    website: setting('shop_website'),
  };
}

function slug(s) {
  return String(s).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 40);
}

// A deployment with no file store still made the file. It goes to the local
// documents folder and the answer says where, instead of throwing after the
// owner already said yes.
async function save(ctx, name, mime, bytes) {
  let saved;
  try {
    saved = await putFile({ account: ctx.account, name, mime, bytes });
  } catch (err) {
    if (!(err && err.code === 'NO_FILE_STORE')) throw err;
    const kept = keepScratch(name, bytes);
    return {
      id: null, name, mime, byte_size: bytes.length, link: null,
      stored: publicPath(kept),
      note: kept
        ? 'No file store is configured on this deployment, so there is no download link. The file was made and a scratch copy was kept on the machine that made it.'
        : 'No file store is configured on this deployment and the file could not be kept here either. The document was made but there is nothing to hand back.',
    };
  }
  // One link, and it is the one that works: the signed URL on the product's own
  // host, with a note saying it needs no key, or the gated path when this
  // deployment cannot sign.
  return { ...saved, ...fileLink({ id: saved.id, account: ctx.account }) };
}

// A study document is filed in its own area first. The file store gives it a link
// for a chat window; a deployment without one still has the paper on disk and says
// where, instead of failing after the yes was given.
async function saveOrFile(ctx, name, bytes, filed) {
  const out = await save(ctx, name, 'application/pdf', bytes);
  if (out.id) return out;
  return {
    ...out,
    stored: filed.file_path || out.stored,
    note: `No file store is configured on this deployment, so there is no download link. The file was written and filed in this area at ${filed.file_path}.`,
  };
}

function outstanding(limit = 40) {
  return all(`SELECT i.number, i.due_on, c.name AS customer, (i.amount_paise - i.paid_paise) AS due_paise
    FROM biz_invoices i JOIN biz_customers c ON c.id = i.customer_id
    WHERE i.amount_paise > i.paid_paise ORDER BY i.due_on ASC LIMIT ?`, limit);
}

function invoiceById(id) {
  return all(`SELECT i.*, c.name AS customer_name, c.phone AS customer_phone
    FROM biz_invoices i JOIN biz_customers c ON c.id = i.customer_id
    WHERE i.id = ? OR i.number = ?`, id, id)[0] || null;
}

function paymentById(id) {
  return all(`SELECT p.*, i.number, i.description, i.customer_id, c.name AS customer_name, c.phone AS customer_phone
    FROM biz_invoices i JOIN biz_customers c ON c.id = i.customer_id
    JOIN biz_payments p ON p.invoice_id = i.id
    WHERE p.id = ? ORDER BY p.paid_on DESC`, id)[0] || null;
}

function latestPayment() {
  return all(`SELECT p.*, i.number, i.description, i.customer_id, c.name AS customer_name, c.phone AS customer_phone
    FROM biz_payments p JOIN biz_invoices i ON i.id = p.invoice_id JOIN biz_customers c ON c.id = i.customer_id
    ORDER BY p.paid_on DESC LIMIT 1`)[0] || null;
}

// A maker may look at the book before it asks for a yes: `look` runs inside the
// approval spec, so a call naming an invoice or a payment that is not there
// refuses before the owner is asked, and the answer is handed to `build` on ctx
// so the same work is not done twice.
const maker = ({ name, title, description, input, words, look, build }) => ({
  name,
  title,
  scope: 'A',
  status: 'ours',
  built: 'real',
  description,
  source: SOURCE,
  input,
  approvalSpec: async (args, ctx) => {
    // Nowhere to put the bytes is a refusal before the yes, not a failure after it.
    if (!canKeepDocuments()) {
      throw new ToolError('NO_FILE_STORE', 'This deployment has no file store and no writable scratch space, so a made document could not be kept or handed back. Nothing was made. Ask the owner to set DATABASE_URL.');
    }
    const prepared = look ? await look(args, ctx) : null;
    if (ctx) ctx.prepared = prepared;
    return { action: name, recipient: 'your document store', channel: 'file', words: words(args), payload: { args } };
  },
  handler: async (args, ctx) => build(args, ctx),
});

// ---- business ------------------------------------------------------------

const business = [
  maker({
    name: 'make_invoice',
    title: 'Make an invoice for one bill, to hand to the customer',
    description: 'A proper invoice for one of the book\'s invoices: the shop, the customer, the line, tax only if the row carries it, the total and the pay-by date. Writes a file, so it stops for one yes.',
    input: {
      invoice_id: z.string().describe('The invoice id or number, e.g. INV-2411.'),
      place_of_supply: z.string().regex(/^\d{2}$/).optional().describe('Verified GST place-of-supply state code, required when adding a tax rate.'),
      gst_rate_pct: z.number().min(0).max(28).optional().describe('The GST rate on this bill, when the owner knows it: 5, 12, 18 or 28. Omit it and no tax line is printed.'),
    },
    words: (a) => `Make the invoice ${a.invoice_id} to hand to the customer.`,
    look: (a) => {
      const inv = invoiceById(a.invoice_id);
      if (!inv) throw new ToolError('INVOICE_NOT_FOUND', `No invoice ${a.invoice_id}. Nothing was made.`);
      return inv;
    },
    build: async (args, ctx) => {
      const inv = (ctx && ctx.prepared) || invoiceById(args.invoice_id);
      if (!inv) throw new ToolError('INVOICE_NOT_FOUND', `No invoice ${args.invoice_id}.`);
      const { invoicePdf } = await gen();
      const shop = shopMeta();
      const buyer = all('SELECT gstin, state, address FROM biz_customers WHERE id = ?', inv.customer_id)[0] || {};
      // The rate is the owner's to state. Without it there is no tax block: a
      // tax line is never inferred from a total that does not name one.
      const rate = args.gst_rate_pct;
      const registration = shop.gstProfile;
      if (registration && inv.issued_on < registration.registered_on) shop.gstin = null;
      const composition = shop.gstin && registration?.gst_scheme === 'composition';
      if (rate != null && composition) throw new ToolError('GST_COMPOSITION','A composition taxpayer cannot collect GST on a bill of supply. Omit the tax rate.');
      if (rate != null && !shop.gstin) throw new ToolError('GSTIN_REQUIRED','A GST registration on the invoice date is needed before adding a tax line.');
      const taxable = inv.amount_paise;
      let gst = null;
      if (rate !== undefined && rate !== null) {
        const sellerCode = shop.gstStateCode || shop.gstin?.slice(0,2);
        const buyerCode = args.place_of_supply || null;
        if (!buyerCode || !sellerCode) throw new ToolError('GST_SUPPLY_STATE_REQUIRED','Give the verified two-digit place-of-supply state code. The customer’s address alone does not establish place of supply.');
        const interState = sellerCode !== buyerCode;
        const tax = Math.round((taxable * rate) / 100);
        const half = Math.round(tax / 2);
        gst = interState
          ? { rate_pct: rate, taxable_paise: taxable, igst_paise: tax, grand_total_paise: taxable + tax }
          : { rate_pct: rate, taxable_paise: taxable, cgst_paise: half, sgst_paise: tax - half, grand_total_paise: taxable + tax };
      }
      const stored = all('SELECT description, qty, unit_price_paise FROM biz_invoice_lines WHERE invoice_id = ? ORDER BY id', inv.id);
      const lines = stored.length
        ? stored.map((l) => ({ description: l.description, qty: l.qty, ratePaise: l.unit_price_paise, amountPaise: Math.round(Number(l.qty) * Number(l.unit_price_paise)) }))
        : [{ description: inv.description || 'Goods supplied', amountPaise: taxable }];
      const bytes = await invoicePdf({
        shop,
        customer: { name: inv.customer_name, phone: inv.customer_phone, gstin: buyer.gstin || null, address: buyer.address || null },
        number: inv.number, issuedOn: inv.issued_on, dueOn: inv.due_on,
        lines, heading: composition ? 'Bill of supply' : 'Invoice', gst,
        notice: composition ? 'Composition taxable person, not eligible to collect tax on supplies' : '',
      });
      const doc = await save(ctx, `${slug(inv.number)}-${inv.issued_on}.pdf`, 'application/pdf', bytes);
      return { document: doc, invoice: { number: inv.number, total_paise: gst ? gst.grand_total_paise : inv.amount_paise, gst } };
    },
  }),
  maker({
    name: 'make_cash_memo',
    title: 'Make a cash memo for a sale',
    description: 'The paper a shop hands over when the goods are paid for on the spot: heading CASH MEMO, the shop, the number and date, quantity, particulars, rate and amount, the total in figures and in words, and "Goods once sold will not be taken back" as part of the form. No tax columns: a cash memo is the untaxed sale. Writes a file, so it stops for one yes.',
    input: { invoice_id: z.string().describe('The sale to put on the memo: the invoice id or number, e.g. INV-2411.') },
    words: (a) => `Make the cash memo for ${a.invoice_id}.`,
    look: (a) => {
      const inv = invoiceById(a.invoice_id);
      if (!inv) throw new ToolError('INVOICE_NOT_FOUND', `No sale ${a.invoice_id}. Nothing was made.`);
      return inv;
    },
    build: async (args, ctx) => {
      const inv = (ctx && ctx.prepared) || invoiceById(args.invoice_id);
      if (!inv) throw new ToolError('INVOICE_NOT_FOUND', `No sale ${args.invoice_id}.`);
      const { cashMemoPdf } = await gen();
      const shop = shopMeta();
      const stored = all('SELECT description, qty, unit_price_paise FROM biz_invoice_lines WHERE invoice_id = ? ORDER BY id', inv.id);
      const lines = stored.length
        ? stored.map((l) => ({ description: l.description, qty: l.qty, ratePaise: l.unit_price_paise, amountPaise: Math.round(Number(l.qty) * Number(l.unit_price_paise)) }))
        : [{ description: inv.description || 'Goods supplied', qty: null, ratePaise: null, amountPaise: inv.amount_paise }];
      const bytes = await cashMemoPdf({
        shop,
        customer: { name: inv.customer_name, phone: inv.customer_phone },
        number: inv.number, issuedOn: inv.issued_on, lines,
      });
      const doc = await save(ctx, `cash-memo-${slug(inv.number)}-${inv.issued_on}.pdf`, 'application/pdf', bytes);
      return { document: doc, cash_memo: { number: inv.number, total_paise: inv.amount_paise } };
    },
  }),
  maker({
    name: 'make_quote',
    title: 'Make a quotation for the same work',
    description: 'A quotation with the same shape as the invoice, headed Quotation, with a valid-until date instead of a pay-by date. Writes a file, so it stops for one yes.',
    input: {
      invoice_id: z.string(),
      valid_days: z.number().int().min(1).max(180).optional().describe('How many days the quote holds. Default 15.'),
    },
    words: (a) => `Make a quotation for ${a.invoice_id}${a.valid_days ? ` valid ${a.valid_days} days` : ''}.`,
    look: (a) => {
      const inv = invoiceById(a.invoice_id);
      if (!inv) throw new ToolError('INVOICE_NOT_FOUND', `No invoice ${a.invoice_id}. Nothing was made.`);
      return inv;
    },
    build: async (args, ctx) => {
      const inv = (ctx && ctx.prepared) || invoiceById(args.invoice_id);
      if (!inv) throw new ToolError('INVOICE_NOT_FOUND', `No invoice ${args.invoice_id}.`);
      const days = args.valid_days || 15;
      const validUntil = ymd(addDays(days, new Date(`${String(inv.issued_on).slice(0, 10)}T00:00:00Z`)));
      const { invoicePdf } = await gen();
      const bytes = await invoicePdf({
        shop: shopMeta(),
        customer: { name: inv.customer_name, phone: inv.customer_phone },
        number: `Q-${inv.number}`, issuedOn: inv.issued_on, dueOn: validUntil,
        lines: [{ description: inv.description || 'Goods supplied', amountPaise: inv.amount_paise }],
        heading: 'Quotation',
      });
      const doc = await save(ctx, `quotation-${slug(inv.number)}-${inv.issued_on}.pdf`, 'application/pdf', bytes);
      return { document: doc, quotation: { number: `Q-${inv.number}`, valid_until: validUntil } };
    },
  }),
  maker({
    name: 'make_receipt',
    title: 'Make a receipt for one payment',
    description: 'A receipt the shop gives the customer who paid: who paid, how much in figures and in words, what it was for, the date and a serial. Writes a file, so it stops for one yes.',
    input: { payment_id: z.string().optional().describe('The payment to receipt. Omit for the most recent.') },
    words: (a) => `Make a receipt${a.payment_id ? ` for payment ${a.payment_id}` : ' for the latest payment'}.`,
    look: (a) => {
      const payment = a.payment_id ? paymentById(a.payment_id) : latestPayment();
      if (!payment) throw new ToolError('PAYMENT_NOT_FOUND', 'No payment to receipt on this book. Nothing was made.');
      return payment;
    },
    build: async (args, ctx) => {
      const payment = (ctx && ctx.prepared) || (args.payment_id ? paymentById(args.payment_id) : latestPayment());
      if (!payment) throw new ToolError('PAYMENT_NOT_FOUND', 'No payment to receipt on this book.');
      const { receiptPdf, rupeesInWords } = await gen();
      const shop = shopMeta();
      if (shop.gstProfile && payment.paid_on < shop.gstProfile.registered_on) shop.gstin = null;
      const bytes = await receiptPdf({
        shop,
        customer: { name: payment.customer_name, phone: payment.customer_phone },
        amountPaise: payment.amount_paise,
        forWhat: `${payment.number}${payment.description ? ' · ' + payment.description : ''}`,
        paidOn: payment.paid_on, mode: payment.mode,
        // The invoice this money was received against, as its own field: the
        // textbook receipt prints it beside the cheque details, not folded into
        // the free-text line.
        onAccountOf: payment.number ? `${payment.number}${payment.description ? ' · ' + payment.description : ''}` : '',
        // The payment's own receipt serial when it has one. A row written before
        // the series existed has none, and keeps printing the id it always printed
        // rather than being renumbered after the fact.
        serial: payment.receipt_number || payment.id.replace('_', '-').toUpperCase(),
      });
      const doc = await save(ctx, `receipt-${slug(payment.id)}-${payment.paid_on}.pdf`, 'application/pdf', bytes);
      return { document: doc, receipt: { serial: payment.receipt_number || payment.id, paid_on: payment.paid_on, amount_paise: payment.amount_paise, in_words: rupeesInWords(payment.amount_paise) } };
    },
  }),
  maker({
    name: 'make_statement',
    title: 'Make a statement of what you are owed',
    description: 'An A4 statement of the invoices still unpaid: one row each, the total, and the shop\'s own letterhead. Writes a file, so it stops for one yes.',
    input: { title: z.string().optional().describe('What the statement is called, e.g. "Outstanding, December".') },
    words: (a) => `Make a statement of what is outstanding${a.title ? ` called "${a.title}"` : ''}.`,
    build: async (args, ctx) => {
      const rows = outstanding();
      if (!rows.length) throw new ToolError('NOTHING_TO_MAKE', 'Nothing is outstanding, so there is no statement to make.');
      const { statementPdf } = await gen();
      const bytes = await statementPdf({ shop: assertNamed(), asOf: ymd(), rows });
      const doc = await save(ctx, `${slug(args.title || 'outstanding')}-${ymd()}.pdf`, 'application/pdf', bytes);
      return { document: doc, made_from: { invoices: rows.length, total_paise: rows.reduce((n, r) => n + r.due_paise, 0) } };
    },
  }),
  maker({
    name: 'make_deck',
    title: 'Make a PowerPoint review of the month',
    description: 'A three-slide PPTX: cover, money owed with the invoice table, and what to do next. Writes a file, so it stops for one yes.',
    input: { title: z.string().optional().describe('What the deck is called.') },
    words: (a) => `Make a PowerPoint review${a.title ? ` called "${a.title}"` : ''} of what is outstanding.`,
    build: async (args, ctx) => {
      const rows = outstanding(12);
      const { reviewPptx } = await gen();
      const bytes = await reviewPptx({
        shop: assertNamed(), asOf: ymd(), rows,
        next: rows.length
          ? ['Send the two oldest reminders first', 'Call the largest balance before Friday', 'Nothing here was sent without a yes']
          : ['Nothing outstanding.'],
      });
      const doc = await save(ctx, `${slug(args.title || 'month-review')}-${ymd()}.pptx`, 'application/vnd.openxmlformats-officedocument.presentationml.presentation', bytes);
      return { document: doc, slides: 3, made_from: { invoices: rows.length, total_paise: rows.reduce((n, r) => n + r.due_paise, 0) } };
    },
  }),
  maker({
    name: 'make_challan',
    title: 'Make a delivery challan for one bill',
    description: 'A delivery note for the goods on one invoice: what went, how much, to whom, the vehicle or person carrying it, and a line for the receiver to sign. It carries no prices, because a challan travels with the goods, not the money. Writes a file, so it stops for one yes.',
    input: {
      invoice_id: z.string(),
      carried_by: z.string().optional().describe('The vehicle number or the person carrying it.'),
      delivered_on: z.string().optional().describe('YYYY-MM-DD. Defaults to today.'),
    },
    words: (a) => `Make the delivery challan for ${a.invoice_id}${a.carried_by ? ` carried by ${a.carried_by}` : ''}.`,
    look: (a) => {
      const inv = invoiceById(a.invoice_id);
      if (!inv) throw new ToolError('INVOICE_NOT_FOUND', `No invoice ${a.invoice_id}. Nothing was made.`);
      return inv;
    },
    build: async (args, ctx) => {
      const inv = (ctx && ctx.prepared) || invoiceById(args.invoice_id);
      if (!inv) throw new ToolError('INVOICE_NOT_FOUND', `No invoice ${args.invoice_id}.`);
      const { sheetPdf } = await gen();
      const day = args.delivered_on || ymd();
      const bytes = await sheetPdf({
        shop: shopMeta(),
        title: 'Delivery challan',
        subtitle: `Against invoice ${inv.number} · ${day}`,
        meta: [`To: ${inv.customer_name}${inv.customer_phone ? ` · ${inv.customer_phone}` : ''}`, args.carried_by ? `Carried by: ${args.carried_by}` : null].filter(Boolean),
        columns: [{ header: 'Goods', width: 320 }, { header: 'Note', width: 180 }],
        rows: [[inv.description || 'Goods supplied', 'Delivered in good condition']],
        note: 'Received by ______________________   Signature and date. This challan carries no prices.',
        footerLeft: 'Made with Sangati · delivery challan',
      });
      const doc = await save(ctx, `challan-${slug(inv.number)}-${day}.pdf`, 'application/pdf', bytes);
      return { document: doc, challan: { invoice: inv.number, delivered_on: day, carried_by: args.carried_by || null } };
    },
  }),
  maker({
    name: 'make_purchase_order',
    title: 'Print a purchase order already drafted',
    description: 'Takes a purchase order recorded in this book and sets it as a page on the shop\'s letterhead, with a line for the person who authorises it. It prints the order exactly as it was recorded, so it cannot add an item or a price. It sends nothing to the supplier.',
    input: { po_id: z.string().optional().describe('The recorded purchase order. Omit for the most recent one.') },
    words: (a) => `Print purchase order ${a.po_id || 'most recently drafted'}.`,
    look: async (a) => {
      const biz = await import('../verticals/business/store.mjs');
      const po = a.po_id ? biz.purchaseOrders(100).find((r) => r.id === a.po_id) : biz.purchaseOrders(1)[0];
      if (!po) throw new ToolError('PURCHASE_ORDER_NOT_FOUND', 'No purchase order is recorded in this book, so there is nothing to print. Draft one from the stock that is below its reorder point first.');
      return po;
    },
    build: async (args, ctx) => {
      const po = ctx.prepared;
      const { makeAndFile } = await import('./make.mjs');
      const recorded = String(po.created_at || '').slice(0, 10);
      const total = po.total_paise ? inr(po.total_paise).replace('₹', 'Rs ') : 'no total recorded';
      // The recorded body opens with the order's own number, which is already the
      // page title. Dropping that one repeated line is layout, not editing: every
      // item, rate and total below it is printed exactly as it was recorded.
      // The stored body is written with the rupee sign, which the page font has no
      // glyph for: printed as it stands it comes out as a stray mark. Spelling it
      // "Rs" is a font substitution on the same number, not a change to it.
      const bodyLines = String(po.body || '').replace(/\u20b9/g, 'Rs ').trim().split('\n');
      if (/^purchase order\b/i.test(bodyLines[0] || '')) bodyLines.shift();
      const blocks = [
        { type: 'paragraph', text: bodyLines.join('\n').trim() },
        { type: 'heading', text: 'As recorded' },
        { type: 'table', columns: [{ header: 'Field', width: 150 }, { header: 'Value', width: 349 }], rows: [
          ['Number', po.po_number],
          ['Supplier', po.supplier_name || 'not named'],
          ['Status', po.status],
          ['Total', total],
          ['Recorded on', recorded || 'not recorded'],
        ] },
        { type: 'heading', text: 'Authorised by' },
        { type: 'paragraph', text: 'Name and signature ______________________________   Date ______________' },
      ];
      const file = await makeAndFile(ctx, {
        title: `Purchase order ${po.po_number}`,
        subtitle: `${po.supplier_name || 'Supplier not named'} · recorded ${recorded || 'with no date'}`,
        kind: 'purchase_order',
        blocks,
        footerNote: 'The order as it is recorded in this book. Nothing was sent to the supplier, and printing it does not place the order.',
      });
      return { data: { ...file, po_number: po.po_number, status: po.status, total_paise: po.total_paise || 0 } };
    },
  }),
];

// ---- finance -------------------------------------------------------------

const finance = [
  maker({
    name: 'make_recurring_charge_review',
    title: 'Print a recurring charge review',
    description: 'Files repeated similar bank debits for review, with the number seen, last date and last amount. These are possible subscriptions, not verified renewals.',
    input: {},
    words: () => 'Make a review of recurring-looking bank charges.',
    look: async () => (await import('../verticals/finance/store.mjs')).subscriptions(),
    build: async (_args, ctx) => {
      const entries = ctx.prepared;
      if (!entries.length) throw new ToolError('NO_RECURRING_CHARGES', 'There are no repeated similar bank debits on file. Import bank statements to look for patterns.');
      const { makeAndFile } = await import('./make.mjs');
      const columns = [{header:'Merchant',width:215},{header:'Debits seen',width:77},{header:'Last debit',width:92},{header:'Last amount',width:100,align:'right'}];
      const blocks=[];
      for(let i=0;i<entries.length;i+=16){
        if(i) blocks.push({type:'pagebreak'});
        blocks.push({type:'table',columns,rows:entries.slice(i,i+16).map(r=>[String(r.counterparty).slice(0,94),r.occurrences,r.last_paid_on,inr(r.amount_paise).replace('₹','Rs ')])});
      }
      const file=await makeAndFile(ctx,{title:'Recurring charges to review',subtitle:'Possible subscriptions, based on repeated similar bank debits',kind:'recurring_charge_review',blocks,
        footerNote:'Past debits do not confirm a subscription or its next renewal. Check the provider before taking action.'});
      return {data:{...file,entries:entries.length}};
    },
  }),
  maker({
    name: 'make_payables_checklist',
    title: 'Make a checklist of bills to pay',
    description: 'Files the due bills in date order with amounts, a total and a box for a pen. Does not pay them or mark them paid.',
    input: {},
    words: () => 'Make a checklist of the bills still to pay.',
    look: async () => {
      const { bills } = await import('../verticals/finance/store.mjs');
      return bills({ status: 'due' });
    },
    build: async (_args, ctx) => {
      const bills = ctx.prepared;
      if (!bills.length) throw new ToolError('NO_DUE_BILLS', 'There are no due bills recorded, so no checklist was made.');
      const { makeAndFile } = await import('./make.mjs');
      const total = bills.reduce((n,b)=>n+b.amount_paise,0);
      const columns = [{header:'Done',width:44},{header:'Due',width:78},{header:'Bill',width:266},{header:'Amount',width:100,align:'right'}];
      const blocks=[];
      for(let i=0;i<bills.length;i+=16){
        if(i) blocks.push({type:'pagebreak'});
        blocks.push({type:'table',columns,rows:bills.slice(i,i+16).map(b=>['[ ]', b.due_on, String(b.description ? `${b.vendor}: ${b.description}` : b.vendor).slice(0,86), inr(b.amount_paise).replace("₹", "Rs ")])});
      }
      const file = await makeAndFile(ctx,{title:'Bills to pay', subtitle:`${bills.length} recorded ${bills.length === 1 ? "bill" : "bills"} · ${inr(total).replace("₹", "Rs ")} due · ${ymd()}`,kind:'payables_checklist',blocks,
        footerNote:'A checklist, not a payment. Checking a box here does not mark a bill paid in Sangati.'});
      return { data:{ ...file, bills:bills.length,total_paise:total } };
    },
  }),
  maker({
    name: 'make_statement',
    title: 'Make a statement of what you are owed',
    description: 'An A4 statement of the invoices still unpaid, with the total, on the shop\'s letterhead. Writes a file, so it stops for one yes.',
    input: { title: z.string().optional() },
    words: (a) => `Make a statement of what is outstanding${a.title ? ` called "${a.title}"` : ''}.`,
    build: async (args, ctx) => {
      const rows = outstanding();
      if (!rows.length) throw new ToolError('NOTHING_TO_MAKE', 'Nothing is outstanding, so there is no statement to make.');
      const { statementPdf } = await gen();
      const bytes = await statementPdf({ shop: assertNamed(), asOf: ymd(), rows });
      const doc = await save(ctx, `${slug(args.title || 'outstanding')}-${ymd()}.pdf`, 'application/pdf', bytes);
      return { document: doc, made_from: { invoices: rows.length, total_paise: rows.reduce((n, r) => n + r.due_paise, 0) } };
    },
  }),
  maker({
    name: 'make_deck',
    title: 'Make a PowerPoint review of the month',
    description: 'A three-slide PPTX: cover, money owed with the invoice table, and what to do next. Writes a file, so it stops for one yes.',
    input: { title: z.string().optional() },
    words: (a) => `Make a PowerPoint review${a.title ? ` called "${a.title}"` : ''} of what is outstanding.`,
    build: async (args, ctx) => {
      const rows = outstanding(12);
      const { reviewPptx } = await gen();
      const bytes = await reviewPptx({
        shop: assertNamed(), asOf: ymd(), rows,
        next: rows.length
          ? ['Send the two oldest reminders first', 'Call the largest balance before Friday', 'Nothing here was sent without a yes']
          : ['Nothing outstanding.'],
      });
      const doc = await save(ctx, `${slug(args.title || 'month-review')}-${ymd()}.pptx`, 'application/vnd.openxmlformats-officedocument.presentationml.presentation', bytes);
      return { document: doc, slides: 3, made_from: { invoices: rows.length, total_paise: rows.reduce((n, r) => n + r.due_paise, 0) } };
    },
  }),
  maker({
    name: 'make_gst_summary',
    title: 'Make the GST summary sheet for a month',
    description: 'The month\'s GST as a page a CA can read: output tax, input tax, the net, and the rows each figure came from. Built only from the GST rows in the book, and it says on the page that it is not a filed return. Writes a file, so it stops for one yes.',
    input: { month: z.string().optional().describe('YYYY-MM. Defaults to this month.') },
    words: (a) => `Make the GST summary sheet${a.month ? ` for ${a.month}` : ' for this month'}.`,
    look: async (a) => {
      const extra = await import('../verticals/finance/extras.mjs');
      const out = extra.gstReturn({ month: a.month || null });
      if (!out.entries.length) throw new ToolError('NOTHING_TO_MAKE', `No GST rows for ${out.month}, so there is no summary to make. Record the tax on the bills first.`);
      return out;
    },
    build: async (args, ctx) => {
      const extra = await import('../verticals/finance/extras.mjs');
      const out = (ctx && ctx.prepared) || extra.gstReturn({ month: args.month || null });
      if (!out.entries.length) throw new ToolError('NOTHING_TO_MAKE', `No GST rows for ${out.month}, so there is no summary to make. Record the tax on the bills first.`);
      const { sheetPdf } = await gen();
      const rows = out.entries.map((r) => [r.against || '—', r.kind === 'output' ? 'Output' : 'Input', `${(r.rate_bps / 100).toFixed(2)}%`, inr(r.taxable_paise), inr(r.tax_paise)]);
      const bytes = await sheetPdf({
        shop: shopMeta(),
        title: `GST summary, ${out.month}`,
        subtitle: out.payable ? `${inr(out.net_paise)} payable after input credit` : `${inr(Math.abs(out.net_paise))} credit to carry`,
        meta: [
          `Output tax ${inr(out.output.tax_paise)} on ${inr(out.output.taxable_paise)}`,
          `Input tax ${inr(out.input.tax_paise)} on ${inr(out.input.taxable_paise)}`,
          out.invoices_without_a_gst_row.length ? `Invoices with no GST row: ${out.invoices_without_a_gst_row.join(', ')}` : 'Every invoice in the month has a GST row',
        ],
        columns: [{ header: 'Against', width: 200 }, { header: 'Kind', width: 80 }, { header: 'Rate', width: 60, align: 'right' }, { header: 'Taxable', width: 100, align: 'right' }, { header: 'Tax', width: 100, align: 'right' }],
        rows,
        total: inr(Math.abs(out.net_paise)),
        totalLabel: out.payable ? 'Net payable' : 'Net credit',
        note: `Built from the GST rows recorded in the book. Not a filed return, and the rate on each row is the owner's. The usual date for a monthly return is ${out.usual_due_on}; confirm it on the portal.`,
        footerLeft: 'Made with Sangati · GST summary',
      });
      const doc = await save(ctx, `gst-summary-${out.month}.pdf`, 'application/pdf', bytes);
      return { document: doc, gst: { month: out.month, net_paise: out.net_paise, rows: out.entries.length } };
    },
  }),
  maker({
    name: 'make_ageing_sheet',
    title: 'Make the receivables ageing sheet',
    description: 'What customers owe, in buckets by how late it is, with the customers named in each and the total. Writes a file, so it stops for one yes.',
    input: {},
    words: () => 'Make the receivables ageing sheet.',
    build: async (args, ctx) => {
      const extra = await import('../verticals/finance/extras.mjs');
      const out = extra.receivablesAgeing();
      if (!out.invoices_open) throw new ToolError('NOTHING_TO_MAKE', 'Nothing is outstanding, so there is no ageing sheet to make.');
      const { sheetPdf } = await gen();
      const rows = [];
      for (const b of out.buckets) {
        for (const c of b.customers) rows.push([b.bucket.replace('_', ' to '), c.number, c.customer || '—', `${c.days_overdue} day(s)`, inr(c.outstanding_paise)]);
      }
      const bytes = await sheetPdf({
        shop: shopMeta(),
        title: 'Receivables ageing',
        subtitle: `${inr(out.total_outstanding_paise)} outstanding · ${inr(out.overdue_paise)} past its due date · oldest ${out.oldest_days} day(s)`,
        meta: out.buckets.filter((b) => b.count).map((b) => `${b.bucket.replace('_', ' to ')}: ${b.count} invoice(s), ${inr(b.total_paise)}`),
        columns: [{ header: 'Bucket', width: 110 }, { header: 'Invoice', width: 110 }, { header: 'Customer', width: 160 }, { header: 'Late', width: 70, align: 'right' }, { header: 'Outstanding', width: 100, align: 'right' }],
        rows,
        total: inr(out.total_outstanding_paise),
        totalLabel: 'Total outstanding',
        note: 'Counted from the due date on each invoice, on the amount still owed.',
        footerLeft: 'Made with Sangati · ageing',
      });
      const doc = await save(ctx, `ageing-${ymd()}.pdf`, 'application/pdf', bytes);
      return { document: doc, ageing: { invoices: out.invoices_open, total_paise: out.total_outstanding_paise } };
    },
  }),
];

// ---- health --------------------------------------------------------------

const health = [
  maker({
    name: 'make_vaccine_card',
    title: 'Print the vaccine card',
    description: 'One page for the clinic bag: the doses recorded as given, and the doses with a date that is due soon or already past, with the days left. It carries no national schedule, so a dose it was never told about is not on the card. Sends nothing.',
    input: {
      member: z.string().optional().describe('Whose card. Leave it out for the owner.'),
      days_ahead: z.number().int().min(1).max(730).default(60),
    },
    words: (a) => `Make the vaccine card${a.member ? ` for ${a.member}` : ''} for the next ${a.days_ahead || 60} day(s).`,
    look: async (a) => {
      const extra = await import('../verticals/health/extras.mjs');
      const member = a.member ? extra.memberByRef(a.member) : null;
      if (a.member && !member) throw new ToolError('MEMBER_NOT_FOUND', `No family member matching "${a.member}".`);
      const out = extra.vaccinesDue({ days: a.days_ahead || 60, memberId: member ? member.id : null, scoped: true });
      if (!out.due.length && !out.given.length) {
        throw new ToolError('NOTHING_TO_MAKE', 'No vaccination is recorded in this book, so there is no card to print. Record a dose that was given or one that is due first.');
      }
      return { ...out, who: member ? member.name : 'the owner' };
    },
    build: async (args, ctx) => {
      const w = ctx.prepared;
      const { makeAndFile } = await import('./make.mjs');
      const blank = (n) => [Array.from({ length: n }, (_, i) => (i === 0 ? 'Nothing on record' : ''))];
      const section = (heading, columns, rows) => [
        { type: 'heading', text: heading },
        { type: 'table', columns, rows: rows.length ? rows : blank(columns.length) },
      ];
      const blocks = [
        ...section('Due or overdue', [{ header: 'Vaccine', width: 220 }, { header: 'Dose', width: 60 }, { header: 'Due', width: 110 }, { header: 'Days', width: 109, align: 'right' }],
          w.due.map((v) => [v.vaccine, v.dose_no ?? '', v.due_on, v.overdue ? `${Math.abs(v.days_left)} day(s) overdue` : `${v.days_left} day(s) left`])),
        ...section('Recorded as given', [{ header: 'Vaccine', width: 200 }, { header: 'Dose', width: 55 }, { header: 'Given', width: 95 }, { header: 'Where', width: 149 }],
          w.given.map((v) => [v.vaccine, v.dose_no ?? '', v.given_on, v.place || ''])),
      ];
      const file = await makeAndFile(ctx, {
        title: 'Vaccine card',
        subtitle: `${w.who} · due in the next ${args.days_ahead || 60} day(s) · ${ymd()}`,
        kind: 'vaccine_card',
        blocks,
        footerNote: 'Only vaccines with a row in this book. This build carries no national immunisation schedule, so a dose it was never told about is not on the card. Nothing was sent.',
      });
      return { data: { ...file, who: w.who, due: w.due.length, overdue: w.due.filter((v) => v.overdue).length, given: w.given.length } };
    },
  }),
  maker({
    name: 'make_visit_summary',
    title: 'Make the visit summary for the doctor',
    description: 'One page for the doctor: appointments kept, how often each symptom came back, medicines started and stopped, the values that were out of range, adherence, follow-ups and what is missing from the record. It carries no diagnosis and no advice. Writes a file, so it stops for one yes.',
    input: {
      member: z.string().optional().describe('Whose summary. Leave it out for the owner.'),
      months: z.number().int().min(1).max(24).default(4),
    },
    words: (a) => `Make the visit summary${a.member ? ` for ${a.member}` : ''} covering ${a.months || 4} ${(a.months || 4) === 1 ? 'month' : 'months'}.`,
    build: async (args, ctx) => {
      const extra = await import('../verticals/health/extras.mjs');
      const member = args.member ? extra.memberByRef(args.member) : null;
      if (args.member && !member) throw new ToolError('MEMBER_NOT_FOUND', `No family member matching "${args.member}".`);
      const d = extra.prepareVisit({ months: args.months || 4, memberId: member ? member.id : null, scoped: true });
      const { sheetPdf } = await gen();
      const rows = [];
      for (const s of d.symptoms) rows.push(['Symptom', s.symptom, `${s.times} time(s)`, s.severity_average === null ? '—' : `${s.severity_average}/10`, s.last_on]);
      for (const m of d.medicines_running) rows.push(['Medicine now', m, '', '', '']);
      for (const v of d.out_of_range) rows.push(['Out of range', v, '', '', '']);
      for (const a of d.adherence) rows.push(['Adherence', `${a.medicine}: ${a.taken} of ${a.expected}`, `${a.percent}%`, '', '']);
      for (const f of d.followups) rows.push(['Follow-up', f.reason || '—', '', '', f.due_on]);
      const bytes = await sheetPdf({
        shop: { name: d.member === 'owner' ? 'Health record' : d.member },
        title: 'Visit summary',
        subtitle: `${d.window.from} to ${d.window.to} · prepared from the record, not a diagnosis`,
        meta: [
          `Appointments kept: ${d.appointments_kept.length}`,
          `Lab reports in the window: ${d.lab_reports.length}`,
          d.missing.length ? `Missing from the record: ${d.missing.join(' ')}` : 'The record has something in every section',
        ],
        columns: [{ header: 'What', width: 100 }, { header: 'Detail', width: 199 }, { header: 'How much', width: 65 }, { header: 'Severity', width: 55, align: 'right' }, { header: 'When', width: 80, align: 'right' }],
        rows: rows.length ? rows : [['—', 'Nothing recorded in this window', '', '', '']],
        note: 'Every line is pulled from what is stored. A visit nobody wrote down, a test done elsewhere and not filed, and a dose nobody logged are all absent rather than assumed.',
        footerLeft: 'Made with Sangati · health record',
      });
      const doc = await save(ctx, `visit-summary-${d.member.toLowerCase().replace(/\s+/g, '-')}-${ymd()}.pdf`, 'application/pdf', bytes);
      return { document: doc, summary: { member: d.member, window: d.window, sections: rows.length, missing: d.missing } };
    },
  }),
  maker({
    name: 'make_prescription_sheet',
    title: 'Make a sheet of the medicines running',
    description: 'The current medicines as one sheet for a visit: name, dose, when it is taken, who prescribed it and until when. It prints what the record says and never adds a medicine or a dose. Writes a file, so it stops for one yes.',
    input: { member: z.string().optional() },
    words: (a) => `Make the medicine sheet${a.member ? ` for ${a.member}` : ''}.`,
    look: async (a) => {
      const store = await import('../verticals/health/store.mjs');
      const extra = await import('../verticals/health/extras.mjs');
      const member = a.member ? extra.memberByRef(a.member) : null;
      if (a.member && !member) throw new ToolError('MEMBER_NOT_FOUND', `No family member matching "${a.member}". Nothing was made.`);
      const meds = store.medicines({ activeOnly: true }).filter((m) => (m.member_id || null) === (member ? member.id : null));
      if (!meds.length) throw new ToolError('NOTHING_TO_MAKE', 'No medicine is running for that person, so there is no sheet to make. Nothing was made.');
      return { member, meds };
    },
    build: async (args, ctx) => {
      const store = await import('../verticals/health/store.mjs');
      const extra = await import('../verticals/health/extras.mjs');
      const prepared = (ctx && ctx.prepared) || null;
      const member = prepared ? prepared.member : (args.member ? extra.memberByRef(args.member) : null);
      if (args.member && !member) throw new ToolError('MEMBER_NOT_FOUND', `No family member matching "${args.member}".`);
      const meds = prepared ? prepared.meds : store.medicines({ activeOnly: true }).filter((m) => (m.member_id || null) === (member ? member.id : null));
      if (!meds.length) throw new ToolError('NOTHING_TO_MAKE', 'No medicine is running for that person, so there is no sheet to make.');
      const { sheetPdf } = await gen();
      const bytes = await sheetPdf({
        shop: { name: member ? member.name : 'Health record' },
        title: 'Medicines running',
        subtitle: `As recorded on ${ymd()} · printed from the record, not prescribed here`,
        columns: [{ header: 'Medicine', width: 190 }, { header: 'Dose', width: 80 }, { header: 'When', width: 130 }, { header: 'Prescriber', width: 110 }, { header: 'Until', width: 70, align: 'right' }],
        rows: meds.map((m) => [m.name, m.dose || '—', m.timing || '—', m.prescriber || '—', m.until_on || 'running']),
        note: 'Every line was already in the record. Nothing was added, changed or advised.',
        footerLeft: 'Made with Sangati · medicine sheet',
      });
      const doc = await save(ctx, `medicines-${ymd()}.pdf`, 'application/pdf', bytes);
      return { document: doc, medicines: meds.length };
    },
  }),
  maker({
    name: 'make_claim_pack',
    title: 'Make the claim pack for an insurer',
    description: 'One page per claim: the insurer, the policy, the hospital, what was claimed, what was settled, the dates and the reference, plus what is still open. It does not submit anything to an insurer. Writes a file, so it stops for one yes.',
    input: {
      member: z.string().optional(),
      status: z.enum(['pending', 'all']).default('pending'),
    },
    words: (a) => `Make the claim pack${a.member ? ` for ${a.member}` : ''}.`,
    build: async (args, ctx) => {
      const extra = await import('../verticals/health/extras.mjs');
      const member = args.member ? extra.memberByRef(args.member) : null;
      if (args.member && !member) throw new ToolError('MEMBER_NOT_FOUND', `No family member matching "${args.member}".`);
      const rows = extra.claims({ status: args.status || 'pending', memberId: member ? member.id : null, scoped: true });
      if (!rows.length) throw new ToolError('NOTHING_TO_MAKE', 'No claim on file for that, so there is no pack to make.');
      const { sheetPdf } = await gen();
      const bytes = await sheetPdf({
        shop: { name: member ? member.name : 'Health record' },
        title: 'Insurance claim pack',
        subtitle: `${rows.length} claim(s) · ${rows.filter((c) => c.still_open).length} still open`,
        columns: [{ header: 'Insurer', width: 110 }, { header: 'Policy', width: 100 }, { header: 'Hospital', width: 130 }, { header: 'Claimed', width: 90, align: 'right' }, { header: 'Settled', width: 90, align: 'right' }],
        rows: rows.map((c) => [c.insurer, c.policy_no || '—', c.hospital || '—', inr(c.claimed_paise), c.settled_paise === null ? '—' : inr(c.settled_paise)]),
        total: inr(rows.filter((c) => c.still_open).reduce((t, c) => t + c.claimed_paise, 0)),
        totalLabel: 'Open claims',
        note: `Reference and dates: ${rows.map((c) => `${c.reference || c.id} filed ${c.filed_on} (${c.status})`).join('; ')}. Written from the record only; nothing was submitted to any insurer.`,
        footerLeft: 'Made with Sangati · claim pack',
      });
      const doc = await save(ctx, `claim-pack-${ymd()}.pdf`, 'application/pdf', bytes);
      return { document: doc, claims: rows.length };
    },
  }),
];

// ---- time ----------------------------------------------------------------

const time = [
  maker({
    name: 'make_meeting_brief',
    title: 'Print the briefing for a meeting with one person',
    description: 'One page to carry into a meeting: the last exchange with that person, the promises still open to them, what is remembered, the meetings already booked and what is missing from the record. It reads the thread log and the calendar in this book, and sends nothing.',
    input: {
      person: z.string().describe('Name, phone or contact id.'),
      on: z.string().optional().describe('YYYY-MM-DD. Defaults to today.'),
    },
    words: (a) => `Print the briefing for the meeting with ${a.person}.`,
    look: async (a) => {
      const extra = await import('../verticals/time/extras.mjs');
      try {
        return extra.meetingPrep({ person: a.person, on: a.on || null });
      } catch (err) {
        throw new ToolError('PERSON_NOT_FOUND', err.message);
      }
    },
    build: async (args, ctx) => {
      const b = ctx.prepared;
      const { makeAndFile } = await import('./make.mjs');
      const blank = (n) => [Array.from({ length: n }, (_, i) => (i === 0 ? 'Nothing on record' : ''))];
      const section = (heading, columns, rows) => [
        { type: 'heading', text: heading },
        { type: 'table', columns, rows: rows.length ? rows : blank(columns.length) },
      ];
      const meeting = b.meeting_today.length
        ? b.meeting_today.map((m) => [String(m.start_at).slice(11, 16), m.summary, m.location || '']).join(' · ')
        : 'No meeting with them is on the calendar for that day';
      const blocks = [
        { type: 'heading', text: 'Who' },
        { type: 'table', columns: [{ header: 'Field', width: 140 }, { header: 'Value', width: 359 }], rows: [
          ['Person', b.person.name],
          ['How you know them', b.person.relation || 'not recorded'],
          ['Phone', b.person.phone || 'not recorded'],
          ['Booked', meeting],
        ] },
        { type: 'heading', text: 'Last exchange' },
        { type: 'paragraph', text: b.last_thread
          ? `${b.last_thread.on} (${b.last_thread.days_ago} day(s) ago), last word from ${b.last_thread.from}: ${b.last_thread.text || 'no text on record'}`
          : 'No thread on record with this person.' },
        ...section('Promises open to them', [{ header: 'Promise', width: 300 }, { header: 'Due', width: 100 }, { header: 'Made', width: 99 }],
          b.open_promises.map((x) => [x.promise, x.due_on || 'no day', `${x.days_since_made} day(s) ago`])),
        ...section('What is remembered', [{ header: 'What', width: 320 }, { header: 'Kind', width: 90 }, { header: 'Noted', width: 89 }],
          b.remembered.map((m) => [m.about, m.kind || '', m.noted_on])),
        ...section('Meetings booked with them', [{ header: 'On', width: 90 }, { header: 'What', width: 300 }, { header: 'Where', width: 109 }],
          b.past_meetings.map((m) => [m.on, m.summary, m.location || ''])),
      ];
      if (b.gaps.length) blocks.push({ type: 'heading', text: 'Missing from the record' }, { type: 'list', items: b.gaps });
      const file = await makeAndFile(ctx, {
        title: `Meeting with ${b.person.name}`,
        subtitle: `${args.on || ymd()} · briefing from this book`,
        kind: 'meeting_brief',
        blocks,
        footerNote: 'From the thread log and the calendar in this book. A call, a message after the last import, or a meeting nobody wrote down is not here. Nothing was sent.',
      });
      return { data: { ...file, person: b.person.name, promises_open: b.open_promises.length, gaps: b.gaps.length } };
    },
  }),
  maker({
    name: 'make_meeting_agenda',
    title: 'Print an agenda for a meeting',
    description: 'Makes a printable agenda from supplied topics, with optional minutes and space to note decisions. Does not read meetings, book time, or invite anyone.',
    input: {
      agenda_title: z.string().trim().min(1).max(90),
      agenda_topics: z.array(z.union([
        z.string().trim().min(1).max(150),
        z.object({ topic: z.string().trim().min(1).max(150), minutes: z.number().int().min(1).max(240).optional() }),
      ])).min(1).max(12).describe('The topics, in order. A plain line is enough: ["stock levels", "the short delivery"]. Give {topic, minutes} when the time each one takes is known.'),
    },
    words: () => 'Make a printable meeting agenda from the supplied topics.',
    build: async ({ agenda_title, agenda_topics }, ctx) => {
      const { makeAndFile } = await import('./make.mjs');
      // A plain line is a topic with no minutes: it is not a mistake, and refusing
      // over the shape is how a model gives up.
      agenda_topics = agenda_topics.map((t) => (typeof t === 'string' ? { topic: t } : t));
      const timed = agenda_topics.every(t=>t.minutes !== undefined);
      const total = timed ? agenda_topics.reduce((n,t)=>n+t.minutes,0) : null;
      const blocks=[{type:'table',columns:[{header:'Item',width:42},{header:'Topic',width:350},{header:'Minutes',width:95,align:'right'}],rows:agenda_topics.map((t,i)=>[i+1,t.topic,t.minutes??''])}];
      blocks.push({type:'heading',text:'Decisions and next steps'}, ...Array.from({length:4},()=>({type:'rule'})));
      const out=await makeAndFile(ctx,{title:agenda_title,subtitle:total===null?'Agenda from the topics supplied':`Agenda · ${total} minutes`,kind:'meeting_agenda',blocks,
        footerNote:'No calendar event was created and no invitation was sent.'});
      return {data:{...out,topics:agenda_topics.length,planned_minutes:total}};
    },
  }),
  maker({
    name: 'make_week_plan',
    title: 'Make the week as a page',
    description: 'The coming week as one printable page: each day\'s events in order, the gap between them, the tasks planned and the hours left. The travel between two places is counted at the minutes you give and named as an assumption. Writes a file, so it stops for one yes.',
    input: {
      from: z.string().optional().describe('YYYY-MM-DD, any day in the week.'),
      travel_minutes: z.number().int().min(0).max(180).default(20),
    },
    words: (a) => `Make the week plan${a.from ? ` for the week of ${a.from}` : ''}, ${a.travel_minutes || 20} minute(s) between places.`,
    build: async (args, ctx) => {
      const extra = await import('../verticals/time/extras.mjs');
      const w = extra.planWeek({ from: args.from || null, travelMinutes: args.travel_minutes ?? 20 });
      const { sheetPdf } = await gen();
      const rows = [];
      for (const d of w.days) {
        if (!d.events.length && !d.tasks.length) rows.push([d.day, 'Nothing on the calendar', '', '']);
        for (const e of d.events) rows.push([d.day, `${e.start}-${e.end}  ${e.summary}`, e.location || '', `${e.minutes} min`]);
        for (const t of d.tasks) rows.push([d.day, `task: ${t.title}`, t.done ? 'done' : 'open', '']);
      }
      const bytes = await sheetPdf({
        shop: { name: 'Week plan' },
        title: `Week of ${w.week_start}`,
        subtitle: `${w.totals.events} event(s) · ${Math.round(w.totals.booked_minutes / 60 * 10) / 10} hour(s) booked · ${Math.round(w.totals.free_minutes / 60 * 10) / 10} hour(s) free`,
        meta: [w.travel_assumption, w.totals.tight_days.length ? `No room for travel on: ${w.totals.tight_days.join(', ')}` : 'Every day has room for the travel between places'],
        columns: [{ header: 'Day', width: 90 }, { header: 'What', width: 280 }, { header: 'Where', width: 110 }, { header: 'Time', width: 70, align: 'right' }],
        rows,
        note: 'Built from the calendar and the task list in this book. A day with nothing on it may mean nothing was recorded rather than nothing to do.',
        footerLeft: 'Made with Sangati · week plan',
      });
      const doc = await save(ctx, `week-plan-${w.week_start}.pdf`, 'application/pdf', bytes);
      return { document: doc, week_start: w.week_start, events: w.totals.events };
    },
  }),
  maker({
    name: 'make_week_review',
    title: 'Make the review of the week as a page',
    description: 'The week behind and the week ahead on one page: what was planned, what got done, what slipped, and what next week already holds. Writes a file, so it stops for one yes.',
    input: { from: z.string().optional().describe('YYYY-MM-DD, any day in the week to review.') },
    words: (a) => `Make the week review${a.from ? ` for the week of ${a.from}` : ''}.`,
    build: async (args, ctx) => {
      const extra = await import('../verticals/time/extras.mjs');
      const r = extra.weeklyReview({ from: args.from || null });
      const { sheetPdf } = await gen();
      const rows = [
        ['Planned', `${r.this_week.planned} task(s)`],
        ['Done', `${r.this_week.done} task(s)${r.this_week.percent_done === null ? '' : ` (${r.this_week.percent_done}%)`}`],
        ['Not done', r.this_week.not_done.length ? r.this_week.not_done.map((t) => t.title).join('; ') : 'nothing'],
        ['Done without a plan', r.this_week.done_but_not_planned.length ? r.this_week.done_but_not_planned.map((t) => t.title).join('; ') : 'nothing'],
        ['Next week', `${r.next_week.events} event(s), ${r.next_week.booked_hours} hour(s) booked, ${r.next_week.free_hours} hour(s) free`],
      ];
      const bytes = await sheetPdf({
        shop: { name: 'Week review' },
        title: `Week of ${r.this_week.week_start}`,
        subtitle: r.what_to_say.join(' '),
        columns: [{ header: 'What', width: 130 }, { header: 'Detail', width: 400 }],
        rows,
        note: 'Counted from the rows in this book. Work done off the calendar and off the task list does not appear.',
        footerLeft: 'Made with Sangati · week review',
      });
      const doc = await save(ctx, `week-review-${r.this_week.week_start}.pdf`, 'application/pdf', bytes);
      return { document: doc, week_start: r.this_week.week_start };
    },
  }),
];

// ---- everyday ------------------------------------------------------------

const everyday = [
  maker({
    name: 'make_notice_sheet',
    title: 'Make the open notices as a page',
    description: 'Every notice still open, what it asks for, the date it is asked by and how many days are left, on one page to put on the fridge or take to the office. Writes a file, so it stops for one yes.',
    input: { days_ahead: z.number().int().min(1).max(180).default(60) },
    words: (a) => `Make the notice sheet for the next ${a.days_ahead || 60} days.`,
    build: async (args, ctx) => {
      const extra = await import('../verticals/everyday/extras.mjs');
      const rows = extra.notices({ days: args.days_ahead || 60 });
      if (!rows.length) throw new ToolError('NOTHING_TO_MAKE', 'No notice is open, so there is no sheet to make.');
      const { sheetPdf } = await gen();
      const bytes = await sheetPdf({
        shop: { name: 'Notices' },
        title: 'Open notices',
        subtitle: `${rows.length} open · ${rows.filter((n) => n.overdue).length} past the date it asked for`,
        columns: [{ header: 'From', width: 90 }, { header: 'What', width: 230 }, { header: 'Do', width: 150 }, { header: 'By', width: 70, align: 'right' }],
        rows: rows.map((n) => [n.source, n.title, n.action || '—', n.action_by || '—']),
        note: 'Only notices filed in this book. A circular that came home in a school bag and was never photographed is not here.',
        footerLeft: 'Made with Sangati · notices',
      });
      const doc = await save(ctx, `notices-${ymd()}.pdf`, 'application/pdf', bytes);
      return { document: doc, notices: rows.length };
    },
  }),
  maker({
    name: 'make_warranty_sheet',
    title: 'Make the warranty and renewal sheet',
    description: 'Everything in the house with a date on it: renewals, warranties, AMCs and licences, with how many days are left and who it is with, as one page. Writes a file, so it stops for one yes.',
    input: { days_ahead: z.number().int().min(1).max(365).default(120) },
    words: (a) => `Make the warranty and renewal sheet for the next ${a.days_ahead || 120} days.`,
    build: async (args, ctx) => {
      const extra = await import('../verticals/everyday/extras.mjs');
      const rows = extra.renewals({ days: args.days_ahead || 120 });
      if (!rows.length) throw new ToolError('NOTHING_TO_MAKE', 'Nothing has a date in that window, so there is no sheet to make.');
      const { sheetPdf } = await gen();
      const bytes = await sheetPdf({
        shop: { name: 'The house' },
        title: 'Renewals and warranties',
        subtitle: `${rows.length} date(s) · ${rows.filter((r) => r.overdue).length} already past`,
        columns: [{ header: 'What', width: 200 }, { header: 'Kind', width: 80 }, { header: 'With', width: 130 }, { header: 'Due', width: 80, align: 'right' }, { header: 'Days', width: 50, align: 'right' }],
        rows: rows.map((r) => [r.what, r.kind, r.with_party || '—', r.due_on, String(r.days_left)]),
        note: 'Only dates written down in this book. A policy someone else renews for you is not here.',
        footerLeft: 'Made with Sangati · renewals',
      });
      const doc = await save(ctx, `renewals-${ymd()}.pdf`, 'application/pdf', bytes);
      return { document: doc, renewals: rows.length };
    },
  }),
  maker({
    name: 'make_document',
    title: 'Make any document from a title and its content',
    description: 'One door for any document this area makes: a question paper, a checked essay, a project, a letter, a report. It takes the title and the content (headings, paragraphs, lists, tables and an optional image), sets it in the house style with the logo on every page and a page number, files it in this area, and hands back the download link. It writes none of the words: the agent connected to Sangati writes them, and this formats and files them. Writes a file, so it stops for one yes.',
    input: {
      title: z.string().describe('What the document is called, printed at the top and used as its filed title.'),
      subtitle: z.string().optional().describe('The line under the title: a name, a class, a date.'),
      meta: z.array(z.string()).default([]).describe('Lines under the subtitle: marks, duration, who it is for.'),
      kind: z.string().optional().describe('How it should be filed: "question_paper", "essay", "letter", "report". Defaults to "document".'),
      footer_note: z.string().optional().describe('The small line above the footer on the last page: where the words came from.'),
      blocks: z.array(z.object({
        type: z.enum(['heading', 'paragraph', 'list', 'table', 'image', 'rule', 'pagebreak']),
        text: z.string().optional().describe('For heading and paragraph.'),
        items: z.array(z.string()).optional().describe('For list: the lines.'),
        ordered: z.boolean().optional().describe('For list: numbers instead of dots.'),
        columns: z.array(z.object({ header: z.string(), width: z.number().optional(), align: z.string().optional() })).optional().describe('For table.'),
        rows: z.array(z.array(z.string())).optional().describe('For table: one array per row, as many cells as columns.'),
        path: z.string().optional().describe('For image: a path on this machine, or a file id from POST /api/v1/files/upload.'),
        base64: z.string().optional().describe('For image: the bytes, base64, when there is no file path.'),
        caption: z.string().optional().describe('For image: the line under it.'),
      })).default([]).describe('The document, in order. An empty list is refused: this build writes none of the words.'),
    },
    words: (a) => {
      if (!canKeepDocuments()) {
        throw new ToolError('NO_FILE_STORE', 'This deployment has no file store and no writable scratch space, so a made document could not be kept or handed back. Nothing was made.');
      }
      // The gate is asked for before the handler runs, so the check that the
      // document has something in it has to live here too: an approval for an
      // empty document must not be possible.
      const usable = (Array.isArray(a.blocks) ? a.blocks : []).filter((b) => b && b.type && (
        (b.type === 'heading' || b.type === 'paragraph') ? String(b.text || '').trim()
          : b.type === 'list' ? (Array.isArray(b.items) && b.items.some((i) => String(i || '').trim()))
            : b.type === 'table' ? (Array.isArray(b.columns) && b.columns.length)
              : b.type === 'image' ? Boolean(b.path || b.base64)
                : true));
      if (!String(a.title || '').trim()) {
        throw new ToolError('NOTHING_TO_SET', 'A document needs a title. Nothing was made and nothing was filed.');
      }
      if (!usable.length) {
        throw new ToolError('NOTHING_TO_SET', 'A document needs its content: a heading, a paragraph, a list, a table or an image. This build writes none of it, so nothing was made.');
      }
      return `Make the document "${a.title}", ${usable.length} part(s).`;
    },
    build: async (args, ctx) => {
      // An image in the document can be named by a path on this machine or by the
      // id the upload endpoint handed back. The id is brought down to a path here,
      // before the maker reads anything.
      const { refPath } = await import('../shared/file-ref.mjs');
      const blocks = await Promise.all((args.blocks || []).map(async (b) => {
        if (!b || b.type !== 'image' || !b.path) return b;
        const got = await refPath(b.path, { account: ctx && ctx.account, what: 'image' });
        return { ...b, path: got.path };
      })).then((list) => list.filter((b) => {
        if (!b || !b.type) return false;
        if (b.type === 'heading' || b.type === 'paragraph') return String(b.text || '').trim().length > 0;
        if (b.type === 'list') return Array.isArray(b.items) && b.items.some((i) => String(i || '').trim());
        if (b.type === 'table') return Array.isArray(b.columns) && b.columns.length > 0;
        if (b.type === 'image') return Boolean(b.path || b.base64);
        return true;
      }));
      if (!blocks.length) {
        throw new ToolError('NOTHING_TO_SET', 'A document needs its content: a heading, a paragraph, a list, a table or an image. This build writes none of it, so nothing was made.');
      }
      const { documentPdf } = await gen();
      const bytes = await documentPdf({
        title: args.title,
        subtitle: args.subtitle || '',
        meta: args.meta || [],
        blocks,
        footerNote: args.footer_note || '',
      });
      const kind = String(args.kind || 'document').toLowerCase().replace(/[^a-z0-9_]+/g, '_').slice(0, 40) || 'document';
      const name = `${slug(args.title)}-${ymd()}.pdf`;
      const everyday = await import('../verticals/everyday/store.mjs');
      const filed = everyday.fileMadeDocument({
        title: args.title, kind, name, bytes,
        notes: `Made by the documents tool: ${blocks.length} part(s). The words are the caller's; this build sets and files them.`,
      });
      const doc = await saveOrFile(ctx, name, bytes, filed);
      return {
        document: doc,
        filed: { id: filed.id, title: filed.title, kind: filed.kind, file: filed.file_path },
        parts: blocks.length,
      };
    },
  }),
];

const BY_AREA = { business, finance, health, time, everyday, people: [] };

export function documentToolsFor(area) {
  const tools = BY_AREA[area];
  if (!tools) throw new Error(`No document tools for "${area}".`);
  // The finance statement and deck are the same makers as business: one shape,
  // one code path, so a statement cannot say two different things in two areas.
  return tools.map((t) => (t.handler ? t : { ...t, handler: t.build }));
}
