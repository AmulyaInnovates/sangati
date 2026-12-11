// Everyday operations: 9 tools, on our own store.
//
// Documents, their expiry dates, the vendors the owner already uses and the visits
// agreed with them all live here now. Two limits stay and are named in the results:
// a photographed bill needs OCR (not built), and paying produces a UPI link that a
// person taps, never a payment made by this software.

import { z } from 'zod';
import { mergedTools } from '../../shared/merge.mjs';
import { leavesFor } from '../../shared/leaves.mjs';
import { commonFor } from '../../shared/common-tools.mjs';
import { ToolError } from '../../shared/registry.mjs';
import * as store from './store.mjs';
import { documentToolsFor } from '../../documents/area-tools.mjs';
import { everydayExtraTools } from './tools-extra.mjs';
import * as finStore from '../finance/store.mjs';
import * as timeStore from '../time/store.mjs';
import { inr } from '../../shared/format.mjs';
import { daysBetween, ymd } from '../../shared/time.mjs';
import { upiLink, upiExplain } from '../../shared/paylink.mjs';
import { deliver } from '../../shared/transports.mjs';
import { shop } from '../business/seed.mjs';

export const everydayTools = [
  {
    name: 'read_bill',
    title: 'Read a bill from a file',
    scope: 'R',
    status: 'ours',
    built: 'real',
    description: 'Reads a bill from a text, CSV or PDF file the owner saved: vendor, amount, due date, with the lines it could not read named. A PDF goes through pdftotext when it is installed. A photograph needs an OCR engine this build does not carry, and reading one out of an email needs GOOGLE_ACCESS_TOKEN; both refuse by name rather than guessing.',
    source: 'sangati.everyday.parse: the bill file itself, read on this machine',
    input: {
      source: z.enum(['file', 'email', 'photo']).default('file').describe('file reads text, CSV or PDF. email needs Google access. photo needs an OCR engine.'),
      path: z.string().describe('Path to the bill file.'),
    },
    handler: ({ source = 'file', path }) => {
      if (source === 'email') throw new ToolError('NOT_CONFIGURED', "Reading a bill out of an email needs GOOGLE_ACCESS_TOKEN so this can search the owner's Gmail. Nothing was read.");
      if (source === 'photo') throw new ToolError('NOT_SUPPORTED', 'A photograph needs an OCR engine, which this build does not carry. Save the bill as text or PDF, or type the amount in when you record it.');
      const parsed = store.parseBillFile({ filePath: path });
      return {
        data: {
          ...parsed,
          amount_display: parsed.amount_paise === null ? null : inr(parsed.amount_paise),
          reading: parsed.amount_paise === null
            ? 'No total line matched, so no amount is reported. This parser will not guess at a number.'
            : 'Amount and dates read from the text of the file. Check them against the bill before acting on them.',
          next: 'To keep it, record it as a bill with manage_bills_and_payments (op add).',
        },
      };
    },
    summary: (a, env) => `bill read${env?.data?.amount_display ? `, ${env.data.amount_display}` : ''}`,
  },
  {
    name: 'draft_bill_reminder',
    title: 'Draft a reminder before it is due',
    scope: 'D',
    status: 'ours',
    built: 'real',
    description: 'Writes the reminder for a recorded bill, with the amount, the due date and a UPI link when the shop has one. It stores nothing and sends nothing.',
    source: finStore.SOURCE.bills,
    input: {
      bill_id: z.string(),
      days_before: z.number().int().min(0).max(30).default(3),
    },
    handler: ({ bill_id, days_before = 3 }) => {
      const bill = finStore.billById(bill_id);
      if (!bill) throw new ToolError('BILL_NOT_FOUND', `No bill ${bill_id}.`);
      const daysToDue = -daysBetween(bill.due_on);
      const link = upiLink({ amountPaise: bill.amount_paise, note: bill.vendor });
      const body = [
        `${bill.vendor}${bill.description ? ` - ${bill.description}` : ''}`,
        `Amount: ${inr(bill.amount_paise)}`,
        `Due: ${bill.due_on} (${daysToDue} day(s) away)`,
        link ? `Pay: ${link}` : null,
        '',
        `From ${shop().name}.`,
      ].filter((l) => l !== null).join('\n');
      return {
        data: {
          bill_id: bill.id, vendor: bill.vendor, due_on: bill.due_on, days_to_due: daysToDue,
          remind_on: ymd(new Date(Date.parse(`${bill.due_on}T00:00:00Z`) - days_before * 86_400_000)),
          link, body,
          next: 'Nothing was sent. To message it, use manage_bills_and_payments (op request_payment), which stops for one yes.',
        },
      };
    },
    summary: (a, env) => `reminder for ${env?.data?.vendor || a.bill_id}`,
  },
  {
    name: 'pay_bill',
    title: 'Prepare the payment',
    scope: 'A',
    status: 'ours',
    built: 'real',
    description: 'Builds a UPI link for the exact amount of a bill, or sends that link to the biller when asked to. No tool here pays: the link is tapped by a person, in their own app.',
    source: finStore.SOURCE.bills,
    input: {
      bill_id: z.string(),
      amount_paise: z.number().int().optional().describe('Only if paying part of it. Defaults to the bill amount.'),
      send_to: z.string().optional().describe('A phone number to send the link to. Omit to just get the link.'),
    },
    requiresApproval: (args) => Boolean(args.send_to),
    approvalSpec: (args) => {
      if (!args.send_to) return null;
      const bill = finStore.billById(args.bill_id);
      if (!bill) throw new ToolError('BILL_NOT_FOUND', `No bill ${args.bill_id}.`);
      const amount = args.amount_paise || bill.amount_paise;
      const link = upiLink({ amountPaise: amount, note: bill.vendor });
      if (!link) throw new ToolError('NO_UPI_ID', upiExplain(null));
      return {
        action: 'send_payment_link', recipient: args.send_to, channel: 'whatsapp',
        words: `${bill.vendor}: ${inr(amount)} due ${bill.due_on}. Pay here: ${link}`,
        payload: { bill_id: bill.id, amount_paise: amount },
      };
    },
    handler: async (args, ctx) => {
      const bill = finStore.billById(args.bill_id);
      if (!bill) throw new ToolError('BILL_NOT_FOUND', `No bill ${args.bill_id}.`);
      const amount = args.amount_paise || bill.amount_paise;
      const link = upiLink({ amountPaise: amount, note: bill.vendor });
      if (!link) throw new ToolError('NO_UPI_ID', upiExplain(null));
      const body = `${bill.vendor}: ${inr(amount)} due ${bill.due_on}. Pay here: ${link}`;
      if (!args.send_to) {
        return { data: { bill_id: bill.id, vendor: bill.vendor, amount_display: inr(amount), link, note: upiExplain(link) } };
      }
      const result = await deliver({ channel: 'whatsapp', to: args.send_to, body, approvalId: ctx.approval?.approval?.id || null, meta: { kind: 'payment_link', bill_id: bill.id } });
      if (!result.ok) throw new ToolError(result.code || 'DELIVERY_FAILED', result.message || 'Delivery failed.');
      return {
        source: `sangati.everyday.transport: ${result.transport}`,
        data: { bill_id: bill.id, to: args.send_to, link, message_id: result.id, transport: result.transport, status: result.status, note: 'The link was sent. Nobody has paid: a person taps it in their own UPI app.' },
      };
    },
    summary: (a, env) => `payment link for ${env?.data?.vendor || a.bill_id}`,
  },
  {
    name: 'read_what_expires_next',
    title: 'Read what expires next',
    scope: 'R',
    status: 'ours',
    built: 'real',
    description: 'Insurance, licences, warranties and agreements coming up for expiry, with the days left and the document each one refers to.',
    source: store.SOURCE.documents,
    input: { days_ahead: z.number().int().min(1).max(365).default(30) },
    handler: ({ days_ahead = 30 }) => {
      const rows = store.expiringSoon({ days: days_ahead });
      return {
        data: {
          days_ahead, count: rows.length,
          items: rows.map((d) => ({ id: d.id, title: d.title, kind: d.kind, expires_on: d.expires_on, days_left: d.days_away, file: d.file_path, notes: d.notes })),
          reading: 'Only documents filed here with an expiry date. Something in a drawer that nobody photographed is invisible.',
        },
      };
    },
    summary: (a, env) => `${env?.data?.count ?? 0} expiring in ${a.days_ahead || 30} days`,
  },
  {
    name: 'find_document',
    title: 'Find a document',
    scope: 'R',
    status: 'close',
    built: 'real',
    description: 'Finds a document in our own store by title, kind, tag or note, and says where the file is. It does not search Google Drive; that needs the owner\'s OAuth token.',
    source: store.SOURCE.documents,
    input: {
      query: z.string(),
      where: z.enum(['local', 'drive', 'any']).default('local'),
    },
    handler: ({ query, where = 'local' }) => {
      if (where === 'drive') throw new ToolError('NOT_BUILT', 'Drive is not connected in this build. Set the owner\'s Google token and the Drive upstream, or search the local store with where=local.');
      const rows = store.documents({ query });
      return {
        data: {
          count: rows.length,
          items: rows.map((d) => ({ id: d.id, title: d.title, kind: d.kind, filed_at: d.filed_at, expires_on: d.expires_on, file: d.file_path, tags: d.tags })),
          reading: 'Search is over what was filed here: title, kind, tags and notes.',
        },
      };
    },
    summary: (a, env) => `${env?.data?.count ?? 0} document(s)`,
  },
  {
    name: 'file_document',
    title: 'File a new document with its expiry date',
    scope: 'A',
    status: 'ours',
    built: 'real',
    description: 'Files a document into the owner\'s store, copying the bytes in and recording its expiry date and tags so it can surface 30 days before it lapses. Stops for one yes.',
    source: store.SOURCE.documents,
    input: {
      file_path: z.string(),
      title: z.string(),
      kind: z.string().optional().describe('insurance, licence, warranty, agreement, other.'),
      expires_on: z.string().optional().describe('YYYY-MM-DD.'),
      tags: z.string().optional().describe('Comma separated.'),
      notes: z.string().optional(),
    },
    approvalSpec: (args) => ({
      action: 'file_document', recipient: 'own-store', channel: 'own-store',
      words: `File "${args.title}"${args.expires_on ? ` expiring ${args.expires_on}` : ''}`,
      payload: { file_path: args.file_path, title: args.title },
    }),
    handler: (args) => {
      const doc = store.fileDocument({ title: args.title, kind: args.kind || null, fromPath: args.file_path, expiresOn: args.expires_on || null, tags: args.tags || null, notes: args.notes || null });
      return { data: { document: doc, note: 'Filed. It will surface 30 days before its expiry date.' } };
    },
    summary: (a, env) => `filed "${env?.data?.document?.title || a.title}"`,
  },
  {
    name: 'find_vendor',
    title: 'Find a vendor',
    scope: 'R',
    status: 'ours',
    built: 'real',
    description: 'Finds a plumber, electrician, carpenter or repair service in the owner\'s own list, with the last time each was used. It does not search the web for new numbers.',
    source: store.SOURCE.vendors,
    input: { trade: z.string(), area: z.string().optional() },
    handler: ({ trade, area }) => {
      const rows = store.vendors({ trade, area: area || null });
      if (!rows.length) throw new ToolError('NO_VENDOR', `Nobody in the list does "${trade}"${area ? ` in ${area}` : ''}. The list only holds people the owner already used.`);
      return {
        data: {
          count: rows.length,
          vendors: rows.map((v) => ({ id: v.id, name: v.name, trade: v.trade, phone: v.phone, area: v.area, last_used_on: v.last_used_on, rate_note: v.rate_note, days_since_used: v.last_used_on ? daysBetween(v.last_used_on) : null })),
          reading: 'Ordered by most recently used. A vendor never used is listed last, not recommended.',
        },
      };
    },
    summary: (a, env) => `${env?.data?.count ?? 0} vendor(s) for ${a.trade}`,
  },
  {
    name: 'draft_request_with_photos',
    title: 'Draft the request with photos',
    scope: 'D',
    status: 'ours',
    built: 'real',
    description: 'Drafts the message to a vendor about a problem, names the photos to attach, and stores the request. It does not send it, and it does not upload photos: WhatsApp media upload is not built.',
    source: store.SOURCE.requests,
    input: {
      vendor: z.string(),
      problem: z.string(),
      photo_paths: z.array(z.string()).optional(),
      language: z.enum(['hi', 'en']).default('hi'),
    },
    handler: ({ vendor, problem, photo_paths = [], language = 'hi' }) => {
      const v = store.vendorById(vendor);
      if (!v) throw new ToolError('VENDOR_NOT_FOUND', `No vendor matching "${vendor}". Find one first.`);
      const body = language === 'hi'
        ? `नमस्ते ${v.name}, ${problem}\n${photo_paths.length ? `फोटो भेज रहा हूँ (${photo_paths.length})। ` : ''}कब आ सकते हैं?`
        : `Hello ${v.name}, ${problem}\n${photo_paths.length ? `Sending ${photo_paths.length} photo(s). ` : ''}When can you come?`;
      const req = store.saveRequest({ vendorId: v.id, vendorName: v.name, problem, photoPaths: photo_paths, draftedBody: body });
      return {
        data: {
          request_id: req.id, vendor: v.name, phone: v.phone, body, photos: photo_paths,
          next: 'Nothing was sent. send_message is not the right path for a vendor: use the outbox transport through a message tool, and note that photos cannot be attached in this build.',
        },
      };
    },
    summary: (a, env) => `request to ${env?.data?.vendor || a.vendor}`,
  },
  {
    name: 'book_visit',
    title: 'Record the agreed visit',
    scope: 'A',
    status: 'ours',
    built: 'real',
    description: 'Records the visit the owner agreed with a vendor and puts it on the local calendar. It does not call or message the vendor: the agreement happens on a call or a message.',
    source: store.SOURCE.visits,
    input: {
      vendor: z.string(),
      when: z.string().describe('YYYY-MM-DD HH:MM, the time agreed.'),
      note: z.string().optional(),
    },
    approvalSpec: (args) => {
      const v = store.vendorById(args.vendor);
      if (!v) throw new ToolError('VENDOR_NOT_FOUND', `No vendor matching "${args.vendor}".`);
      return {
        action: 'book_visit', recipient: v.name, channel: 'own-store',
        words: `${v.name} to visit on ${args.when}${args.note ? ` for ${args.note}` : ''}`,
        payload: { vendor: v.name, when: args.when },
      };
    },
    handler: (args) => {
      const v = store.vendorById(args.vendor);
      const visit = store.addVisit({ vendorId: v.id, vendorName: v.name, whenAt: args.when, note: args.note || null });
      const start = `${String(args.when).slice(0, 10)}T${String(args.when).slice(11, 16) || '10:00'}:00+05:30`;
      const endHour = String(Number(String(args.when).slice(11, 13) || 10) + 1).padStart(2, '0');
      const event = timeStore.addEvent({
        summary: `${v.name} (${v.trade})`, startAt: start,
        endAt: `${String(args.when).slice(0, 10)}T${endHour}:${String(args.when).slice(14, 16) || '00'}:00+05:30`,
        location: v.area, notes: args.note || null, source: 'everyday',
      });
      return { data: { visit, calendar_event_id: event.id, note: 'Recorded, and on the local calendar. The vendor was not contacted by this tool.' } };
    },
    summary: (a, env) => `visit from ${env?.data?.visit?.vendor_name || a.vendor}`,
  },
  {
    name: 'index_documents',
    title: 'Index the words inside the filed documents',
    scope: 'R·D',
    status: 'ours',
    built: 'real',
    description: 'Reads the file behind each filed document and keeps its words, its keywords and a short excerpt in our own store, so a search finds the rent clause and not only a document called "agreement". A document with no file, or a file this build cannot read, is named in the result rather than skipped.',
    source: store.SOURCE.documents,
    input: {
      op: z.enum(['all', 'one', 'search']).default('all').describe('all indexes every document, one indexes a single one, search looks through what is indexed.'),
      document_id: z.string().optional().describe('one: which document.'),
      query: z.string().optional().describe('search: the word or phrase to look for.'),
    },
    handler: ({ op = 'all', document_id, query }) => {
      if (op === 'search') {
        if (!query) throw new ToolError('NO_QUERY', 'search needs a query: the word to look for inside the files.');
        const rows = store.searchIndex(query);
        return {
          data: {
            query, count: rows.length,
            matches: rows.map((r) => ({ document_id: r.document_id, keywords: r.keywords, excerpt: r.excerpt })),
            note: rows.length
              ? 'Matched against the words read out of each file.'
              : 'Nothing indexed contains that word. That is not proof the document is absent: a record with no file has no words to search.',
          },
        };
      }
      if (op === 'one') {
        if (!document_id) throw new ToolError('NO_DOCUMENT', 'one needs document_id.');
        return { data: store.indexDocument({ documentId: document_id }) };
      }
      const out = store.indexAll();
      return {
        data: {
          indexed: out.indexed.length, no_file: out.no_file.length, unreadable: out.unreadable.length,
          documents: out.indexed, without_a_file: out.no_file, could_not_read: out.unreadable,
          note: 'Only the words inside the files are indexed. A record with no file attached has nothing to read, and says so here.',
        },
      };
    },
    summary: (a, env) => (a.op === 'search' ? `${env?.data?.count ?? 0} match(es)` : `${env?.data?.indexed ?? 0} indexed`),
  },
  {
    name: 'register_vendor',
    title: 'Add someone to the vendor register',
    scope: 'D',
    status: 'ours',
    built: 'real',
    description: "Adds one person or shop to the register of people who fix things: name, trade, phone, area, the rate they last quoted and a note. It writes the record and nothing else; no message is sent.",
    source: store.SOURCE.vendors,
    input: {
      name: z.string().describe('Who they are, as the owner would say it.'),
      trade: z.string().describe('Plumber, electrician, carpenter, AC repair, and so on.'),
      phone: z.string().optional(),
      area: z.string().optional(),
      rate_note: z.string().optional().describe("What they charge, in the owner's words."),
      notes: z.string().optional(),
    },
    handler: ({ name, trade, phone, area, rate_note, notes }) => {
      if (!String(name || '').trim()) throw new ToolError('NO_NAME', 'A vendor needs a name.');
      if (!String(trade || '').trim()) throw new ToolError('NO_TRADE', 'A vendor needs a trade, so a search can find them later.');
      const vendor = store.addVendor({ name, trade, phone: phone || null, area: area || null, rateNote: rate_note || null, notes: notes || null });
      return { data: { vendor, next: 'Nothing was sent. draft_request_with_photos writes the message when there is a problem to describe.' } };
    },
    summary: (a, env) => `registered ${env?.data?.vendor?.name || a.name}`,
  },

];

export const everydayVertical = {
  id: 'everyday',
  name: 'Everyday operations',
  mcpName: 'sangati-everyday',
  summary: 'Documents, bills read from a file, vendors and repair requests on our own store, plus the leaves everyday needs.',
  tools: mergedTools('everyday', [
    ...everydayTools,
    ...everydayExtraTools,
    ...documentToolsFor('everyday'),
    ...commonFor('everyday', ['draft_email', 'send_email', 'fill_form']),
    ...leavesFor('everyday', ['zapier_action', 'google_read', 'google_write', 'payment_link', 'list_store_read', 'list_store_append', 'fetch_page']),
  ]),
};
