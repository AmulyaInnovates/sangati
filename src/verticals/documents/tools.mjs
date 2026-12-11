// Documents: the automation area. It makes real files from the book's own rows.
//
// Two makers and two readers:
//   make_pdf        a statement of what is outstanding, as an A4 PDF
//   make_ppt        a short review deck, as a PPTX
//   list_documents  what has been made, with links
//   get_document    one link, for one file
//
// Making a document writes a file into the owner's storage, so both makers are A:
// they stop and ask, and the words they are bound to are what will be made.

import { z } from 'zod';
import { ToolError } from '../../shared/registry.mjs';
import { nowIso } from '../../shared/time.mjs';
// Loaded on use, not at import: the document libraries are heavy and one of them
// failing to load must break this area's tools only, never the whole API.
const gen = () => import('../../documents/generate.mjs');
import { putFile, listFiles, getFile } from '../../shared/file-store.mjs';
import { all } from '../../shared/db.mjs';

const SOURCE = 'sangati.documents: book_files (Postgres) · made from the book\'s own rows';

// The rows a document is made from: what is still owed, oldest first.
function outstanding(limit = 12) {
  return all(`SELECT i.number, i.due_on, c.name AS customer, (i.amount_paise - i.paid_paise) AS due_paise
    FROM biz_invoices i JOIN biz_customers c ON c.id = i.customer_id
    WHERE i.amount_paise > i.paid_paise ORDER BY i.due_on ASC LIMIT ?`, limit);
}

function setting(key) {
  const row = all('SELECT value FROM settings WHERE key = ?', key)[0];
  return (row && row.value) || null;
}

function shopName() { return setting('shop_name') || 'The shop'; }

// What the page may print about the shop: only what the book actually holds. No
// GSTIN row, no GSTIN line.
function shopMeta() {
  return {
    name: shopName(),
    address: setting('shop_address'),
    phone: setting('shop_phone'),
    upi: setting('shop_upi'),
  };
}

function invoiceById(id) {
  return all(`SELECT i.*, c.name AS customer_name, c.phone AS customer_phone
    FROM biz_invoices i JOIN biz_customers c ON c.id = i.customer_id
    WHERE i.id = ? OR i.number = ?`, id, id)[0] || null;
}

function paymentById(id) {
  return all(`SELECT p.*, i.number, i.description, i.customer_id, c.name AS customer_name, c.phone AS customer_phone
    FROM biz_payments p JOIN biz_invoices i ON i.id = p.invoice_id JOIN biz_customers c ON c.id = i.customer_id
    WHERE p.id = ? ORDER BY p.paid_on DESC`, id)[0] || null;
}

const documentsTools = [
  {
    name: 'make_pdf',
    title: 'Make a PDF statement of what you are owed',
    scope: 'A',
    status: 'ours',
    built: 'real',
    description: 'Builds an A4 PDF statement from the invoices still unpaid: one row each, the total, and the Sangati logo. Writes a file, so it stops for one yes first.',
    source: SOURCE,
    input: {
      title: z.string().optional().describe('What the statement is called, e.g. "Outstanding, December".'),
    },
    approvalSpec: (args) => ({
      action: 'make_pdf',
      recipient: 'your document store',
      channel: 'file',
      words: `Make a PDF statement of what is outstanding${args.title ? ` called "${args.title}"` : ''}.`,
      payload: { title: args.title || null },
    }),
    handler: async (args, ctx) => {
      const rows = outstanding();
      if (!rows.length) throw new ToolError('NOTHING_TO_MAKE', 'Nothing is outstanding, so there is no statement to make.');
      const { statementPdf } = await gen();
      const bytes = await statementPdf({ shop: shopName(), asOf: nowIso().slice(0, 10), rows });
      const name = `${(args.title || 'outstanding').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '')}-${nowIso().slice(0, 10)}.pdf`;
      const saved = await putFile({ account: ctx.account, name, mime: 'application/pdf', bytes });
      return {
        document: { ...saved, link: `/api/v1/files/${saved.id}` },
        made_from: { invoices: rows.length, total_paise: rows.reduce((n, r) => n + r.due_paise, 0) },
        how_to_open: `GET ${'/api/v1/files/' + saved.id} with your licence key returns the file itself.`,
      };
    },
  },
  {
    name: 'make_ppt',
    title: 'Make a PowerPoint review of the month',
    scope: 'A',
    status: 'ours',
    built: 'real',
    description: 'Builds a three-slide PPTX: cover, money owed with the invoice table, and what to do next. Writes a file, so it stops for one yes first.',
    source: SOURCE,
    input: {
      title: z.string().optional().describe('What the deck is called, e.g. "November review".'),
    },
    approvalSpec: (args) => ({
      action: 'make_ppt',
      recipient: 'your document store',
      channel: 'file',
      words: `Make a PowerPoint review${args.title ? ` called "${args.title}"` : ''} of what is outstanding.`,
      payload: { title: args.title || null },
    }),
    handler: async (args, ctx) => {
      const rows = outstanding();
      const { reviewPptx } = await gen();
      const bytes = await reviewPptx({
        shop: shopName(),
        asOf: nowIso().slice(0, 10),
        rows,
        next: rows.length
          ? ['Send the two oldest reminders first', 'Call the largest balance before Friday', 'Nothing here was sent without a yes']
          : ['Nothing outstanding.'],
      });
      const name = `${(args.title || 'month-review').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '')}-${nowIso().slice(0, 10)}.pptx`;
      const saved = await putFile({
        account: ctx.account,
        name,
        mime: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
        bytes,
      });
      return {
        document: { ...saved, link: `/api/v1/files/${saved.id}` },
        slides: 3,
        made_from: { invoices: rows.length, total_paise: rows.reduce((n, r) => n + r.due_paise, 0) },
      };
    },
  },
  {
    name: 'make_receipt',
    title: 'Make a receipt for one payment, to hand to the customer',
    scope: 'A',
    status: 'ours',
    built: 'real',
    description: 'A receipt the shop gives the customer who paid: who paid, how much in figures and in words, what it was for, the date and a serial. Writes a file, so it stops for one yes.',
    source: SOURCE,
    input: {
      payment_id: z.string().optional().describe('The payment to receipt. Omit for the most recent payment.'),
    },
    approvalSpec: (args) => ({
      action: 'make_receipt',
      recipient: 'the customer it names',
      channel: 'file',
      words: `Make a receipt${args.payment_id ? ` for payment ${args.payment_id}` : ' for the latest payment'}.`,
      payload: { payment_id: args.payment_id || null },
    }),
    handler: async (args, ctx) => {
      const payment = args.payment_id
        ? paymentById(args.payment_id)
        : all(`SELECT p.*, i.number, i.description, i.customer_id, c.name AS customer_name, c.phone AS customer_phone
               FROM biz_payments p JOIN biz_invoices i ON i.id = p.invoice_id JOIN biz_customers c ON c.id = i.customer_id
               ORDER BY p.paid_on DESC LIMIT 1`)[0];
      if (!payment) throw new ToolError('PAYMENT_NOT_FOUND', 'No payment to receipt on this book.');
      const { receiptPdf, rupeesInWords } = await gen();
      const bytes = await receiptPdf({
        shop: shopMeta(),
        customer: { name: payment.customer_name, phone: payment.customer_phone },
        amountPaise: payment.amount_paise,
        forWhat: `${payment.number}${payment.description ? ' · ' + payment.description : ''}`,
        paidOn: payment.paid_on,
        mode: payment.mode,
        serial: payment.id.replace('_', '-').toUpperCase(),
      });
      const name = `receipt-${payment.id}-${payment.paid_on}.pdf`;
      const saved = await putFile({ account: ctx.account, name, mime: 'application/pdf', bytes });
      return {
        document: { ...saved, link: `/api/v1/files/${saved.id}` },
        receipt: { serial: payment.id, paid_on: payment.paid_on, amount_paise: payment.amount_paise, in_words: rupeesInWords(payment.amount_paise) },
      };
    },
  },
  {
    name: 'make_invoice',
    title: 'Make an invoice for one bill, to hand to the customer',
    scope: 'A',
    status: 'ours',
    built: 'real',
    description: 'A proper invoice for one of the book\'s invoices: the shop, the customer, the line, tax only if the row carries it, the total and the pay-by date. Writes a file, so it stops for one yes.',
    source: SOURCE,
    input: { invoice_id: z.string().describe('The invoice id or number, e.g. INV-2411.') },
    approvalSpec: (args) => ({
      action: 'make_invoice',
      recipient: 'the customer it names',
      channel: 'file',
      words: `Make the invoice ${args.invoice_id} to hand to the customer.`,
      payload: { invoice_id: args.invoice_id },
    }),
    handler: async (args, ctx) => {
      const inv = invoiceById(args.invoice_id);
      if (!inv) throw new ToolError('INVOICE_NOT_FOUND', `No invoice ${args.invoice_id}.`);
      const lines = [{ description: inv.description || 'Goods supplied', amountPaise: inv.amount_paise }];
      const { invoicePdf } = await gen();
      const bytes = await invoicePdf({
        shop: shopMeta(),
        customer: { name: inv.customer_name, phone: inv.customer_phone },
        number: inv.number,
        issuedOn: inv.issued_on,
        dueOn: inv.due_on,
        lines,
        heading: 'Invoice',
      });
      const name = `${inv.number.toLowerCase()}-${inv.issued_on}.pdf`;
      const saved = await putFile({ account: ctx.account, name, mime: 'application/pdf', bytes });
      return { document: { ...saved, link: `/api/v1/files/${saved.id}` }, invoice: { number: inv.number, total_paise: inv.amount_paise } };
    },
  },
  {
    name: 'make_quote',
    title: 'Make a quotation for the same work, to hand to the customer',
    scope: 'A',
    status: 'ours',
    built: 'real',
    description: 'A quotation with the same shape as the invoice, headed Quotation, with a valid-until date instead of a pay-by date. Writes a file, so it stops for one yes.',
    source: SOURCE,
    input: {
      invoice_id: z.string().describe('The invoice to quote the same work as.'),
      valid_days: z.number().int().optional().describe('How many days the quote holds. Default 15.'),
    },
    approvalSpec: (args) => ({
      action: 'make_quote',
      recipient: 'the customer it names',
      channel: 'file',
      words: `Make a quotation for ${args.invoice_id} to hand to the customer.`,
      payload: { invoice_id: args.invoice_id, valid_days: args.valid_days || 15 },
    }),
    handler: async (args, ctx) => {
      const inv = invoiceById(args.invoice_id);
      if (!inv) throw new ToolError('INVOICE_NOT_FOUND', `No invoice ${args.invoice_id}.`);
      const days = args.valid_days || 15;
      const validUntil = new Date(Date.parse(inv.issued_on) + days * 86400000).toISOString().slice(0, 10);
      const { invoicePdf } = await gen();
      const bytes = await invoicePdf({
        shop: shopMeta(),
        customer: { name: inv.customer_name, phone: inv.customer_phone },
        number: `Q-${inv.number}`,
        issuedOn: inv.issued_on,
        dueOn: validUntil,
        lines: [{ description: inv.description || 'Goods supplied', amountPaise: inv.amount_paise }],
        heading: 'Quotation',
      });
      const name = `quotation-${inv.number.toLowerCase()}-${inv.issued_on}.pdf`;
      const saved = await putFile({ account: ctx.account, name, mime: 'application/pdf', bytes });
      return { document: { ...saved, link: `/api/v1/files/${saved.id}` }, quotation: { number: `Q-${inv.number}`, valid_until: validUntil } };
    },
  },
  {
    name: 'list_documents',
    title: 'List the documents you have made',
    scope: 'R',
    status: 'ours',
    built: 'real',
    description: 'Every PDF and deck made for this licence, newest first, with the link to each.',
    source: SOURCE,
    input: {},
    handler: async (args, ctx) => {
      const rows = await listFiles(ctx.account);
      return {
        count: rows.length,
        documents: rows.map((r) => ({ ...r, link: `/api/v1/files/${r.id}` })),
      };
    },
  },
  {
    name: 'get_document',
    title: 'Get the link for one document',
    scope: 'R',
    status: 'ours',
    built: 'real',
    description: 'One document by id, with its link. The link needs the licence key: it is not a public URL.',
    source: SOURCE,
    input: { document_id: z.string().describe('The document id from list_documents or a make_* result.') },
    handler: async (args, ctx) => {
      const file = await getFile(args.document_id, ctx.account);
      if (!file) throw new ToolError('DOCUMENT_NOT_FOUND', `No document ${args.document_id} on this licence.`);
      return { document: { id: file.id, name: file.name, mime: file.mime, byte_size: file.byte_size, created_at: file.created_at, link: `/api/v1/files/${file.id}` } };
    },
  },
];

export const documentsVertical = {
  id: 'documents',
  name: 'Documents',
  mcpName: 'sangati-documents',
  summary: 'Makes real files from the book: a PDF statement, a PowerPoint review, and the links to open them.',
  tools: documentsTools,
};
