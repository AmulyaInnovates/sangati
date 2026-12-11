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
import { statementPdf, reviewPptx } from '../../documents/generate.mjs';
import { putFile, listFiles, getFile } from '../../shared/file-store.mjs';
import { all } from '../../shared/db.mjs';

const SOURCE = 'sangati.documents: book_files (Postgres) · made from the book\'s own rows';

// The rows a document is made from: what is still owed, oldest first.
function outstanding(limit = 12) {
  return all(`SELECT i.number, i.due_on, c.name AS customer, (i.amount_paise - i.paid_paise) AS due_paise
    FROM biz_invoices i JOIN biz_customers c ON c.id = i.customer_id
    WHERE i.amount_paise > i.paid_paise ORDER BY i.due_on ASC LIMIT ?`, limit);
}

function shopName() {
  const row = all("SELECT value FROM settings WHERE key = 'shop_name'")[0];
  return (row && row.value) || 'The shop';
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
