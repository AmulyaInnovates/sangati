// Everyday operations: 9 tools, on our own store.
//
// Documents, their expiry dates, the vendors the owner already uses and the visits
// agreed with them all live here now. Two limits stay and are named in the results:
// a photographed bill needs OCR (not built), and paying produces a UPI link that a
// person taps, never a payment made by this software.

import { z } from 'zod';
import { findTool } from '../../shared/search.mjs';
import { mergedTools } from '../../shared/merge.mjs';
import { leavesFor } from '../../shared/leaves.mjs';
import { commonFor } from '../../shared/common-tools.mjs';
import { ToolError } from '../../shared/registry.mjs';
import * as store from './store.mjs';
import { documentToolsFor } from '../../documents/area-tools.mjs';
import { fileTools } from './file-tools.mjs';
import { posterTools } from './poster-tools.mjs';
import { everydayExtraTools } from './tools-extra.mjs';
import { notesTools } from './notes.mjs';
import { everydayAutomationTools } from './automation.mjs';
import * as finStore from '../finance/store.mjs';
import * as timeStore from '../time/store.mjs';
import { inr } from '../../shared/format.mjs';
import { daysBetween, ymd, isRealDate } from '../../shared/time.mjs';
import { upiLink, upiExplain } from '../../shared/paylink.mjs';
import { deliver } from '../../shared/transports.mjs';
import { shop } from '../business/seed.mjs';
import { openLink } from '../../shared/signed-link.mjs';
import { nothingYet } from '../../shared/nothing-yet.mjs';
import { rulesTool } from '../../shared/rules-tool.mjs';

export const everydayTools = [
  ...posterTools,
  {
    name: 'read_bill',
    title: 'Read a bill from a file',
    scope: 'R',
    status: 'ours',
    built: 'real',
    description: 'Reads a bill from a text, CSV or PDF file the owner saved: vendor, amount, due date, with the lines it could not read named. A PDF goes through pdftotext when it is installed. A photograph needs an OCR engine this build does not carry, and reading one out of an email needs GOOGLE_ACCESS_TOKEN; both refuse by name rather than guessing.',
    source: 'sangati.everyday.parse: the bill file itself, read on this machine',
    input: {
      source: z.enum(['file', 'email', 'photo']).default('file').describe('file reads text, CSV or PDF. photo takes the fields read off a picture of the bill. email needs Google access.'),
      path: z.string().optional().describe('The bill file, for source=file: a path on this machine, or a file id from POST /api/v1/files/upload.'),
      extracted: z.record(z.string(), z.any()).optional().describe('For source=photo: what the reader saw on the bill - vendor, gstin, bill_number, issued_on, lines[{description,qty,unit_price_paise,line_total_paise}], cgst_paise, sgst_paise, igst_paise, discount_paise, service_charge_paise, round_off_paise, grand_total_paise, qr.'),
    },
    handler: async ({ source = 'file', path, extracted }, ctx) => {
      // An uploaded bill is named by its id; it comes down to a path before it is read.
      if (path) path = (await (await import('../../shared/file-ref.mjs')).refPath(path, { account: ctx && ctx.account, what: 'bill' })).path;
      if (source === 'email') throw new ToolError('NOT_CONFIGURED', "Reading a bill out of an email needs GOOGLE_ACCESS_TOKEN so this can search the owner's Gmail. Nothing was read.");
      if (source === 'photo') {
        // The words on a photograph are read by whatever read the picture; what
        // this tool owns is the part that must not be guessed: the GSTIN check
        // digit, the arithmetic, and saying plainly when it does not add up.
        if (!extracted || typeof extracted !== 'object') {
          throw new ToolError('NO_FIELDS', 'A photo needs the fields read off it: vendor, the lines, CGST and SGST, and the grand total. Nothing was read and nothing was stored.');
        }
        const bill = {
          vendor: extracted.vendor || null,
          gstin: extracted.gstin || null,
          bill_number: extracted.bill_number || null,
          issued_on: extracted.issued_on || null,
          lines: Array.isArray(extracted.lines) ? extracted.lines : [],
          cgst_paise: extracted.cgst_paise ?? null,
          sgst_paise: extracted.sgst_paise ?? null,
          igst_paise: extracted.igst_paise ?? null,
          discount_paise: extracted.discount_paise ?? 0,
          service_charge_paise: extracted.service_charge_paise ?? 0,
          round_off_paise: extracted.round_off_paise ?? 0,
          grand_total_paise: extracted.grand_total_paise ?? null,
        };
        const check = store.checkBillMath(bill);
        const gst = store.gstinCheck(bill.gstin);
        const qr = extracted.qr ? String(extracted.qr) : null;
        const missing = [];
        if (!bill.vendor) missing.push('the vendor');
        if (!bill.bill_number) missing.push('the bill number');
        if (!bill.issued_on) missing.push('the date');
        if (!bill.lines.length) missing.push('the line items');
        return {
          data: {
            bill: { ...bill, total_paise: bill.grand_total_paise, total_display: bill.grand_total_paise === null ? null : inr(bill.grand_total_paise) },
            arithmetic: check,
            gstin: gst,
            qr: qr ? { carried: qr, note: 'Noted from the picture, not fetched: this build does not open it.' } : { carried: null, note: 'No QR was read off this bill.' },
            missing,
            reading: check.ok
              ? 'The lines and the tax come to the printed total. Nothing was stored: filing it is a separate, gated call.'
              : `This bill does not add up: ${check.problems.join('; ')}. Nothing will be stored from it as it stands.`,
            next: check.ok
              ? 'To keep it: file_bill_from_photo with these fields, which stops for one yes and stores the picture with the row.'
              : 'Send it back to whoever reads the picture, or correct the figure here before filing.',
          },
        };
      }
      if (!path) throw new ToolError('NO_FILE', 'A bill read from a file needs a path. Nothing was read.');
      const parsed = store.parseBillFile({ filePath: path });
      return {
        data: {
          ...parsed,
          amount_display: parsed.amount_paise === null ? null : inr(parsed.amount_paise),
          reading: parsed.amount_paise === null
            ? 'No total line matched, so no amount is reported. This parser will not guess at a number.'
            : 'Amount and dates read from the text of the file. Check them against the bill before acting on them.',
          next: 'To keep it, record it as a bill in the finance area: bills (op add).',
        },
      };
    },
    summary: (a, env) => `bill read${env?.data?.amount_display ? `, ${env.data.amount_display}` : ''}`,
  },
  {
    name: 'file_bill_from_photo',
    title: 'File a bill that arrived as a photograph',
    description: 'Takes the fields read off a picture of a bill, checks the arithmetic again, and files it to the book with the picture stored behind the licence. It refuses to store a bill that does not add up. It stops for one yes before it writes.',
    scope: 'A',
    status: 'ours',
    built: 'real',
    source: 'sangati.everyday.bills: fin_bills (SQLite) and the picture in the file store',
    input: {
      vendor: z.string().describe('The shop or restaurant the bill is from.'),
      bill_number: z.string().optional(),
      issued_on: z.string().optional().describe('YYYY-MM-DD, as printed on the bill.'),
      due_on: z.string().optional(),
      gstin: z.string().optional().describe('The GSTIN printed on the bill, if it has one.'),
      lines: z.array(z.object({
        description: z.string(),
        qty: z.number().optional(),
        unit_price_paise: z.number().int().optional(),
        line_total_paise: z.number().int().optional(),
      })).default([]),
      cgst_paise: z.number().int().optional(),
      sgst_paise: z.number().int().optional(),
      igst_paise: z.number().int().optional(),
      discount_paise: z.number().int().optional(),
      service_charge_paise: z.number().int().optional(),
      round_off_paise: z.number().int().optional(),
      grand_total_paise: z.number().int().describe('The total printed on the bill.'),
      qr: z.string().optional().describe('What the QR on the bill carries, if anything was read off it. Noted, never fetched.'),
      photo_base64: z.string().optional().describe('The picture itself, base64, so the row can always be shown against the paper it came from.'),
      photo_mime: z.string().optional().describe('image/jpeg, image/png or image/webp. Defaults to image/jpeg.'),
    },
    approvalSpec: async (args) => {
      // The arithmetic is checked here, before the yes: a bill that does not add
      // up is refused by the same function the write uses, and a picture with
      // nowhere to live is refused before the owner is asked.
      const check = store.checkBillMath(args);
      if (!check.ok) throw new ToolError('BILL_DOES_NOT_ADD_UP', `${check.problems.join('; ')}. Nothing was stored.`);
      if (!String(args.vendor || '').trim()) throw new ToolError('NO_VENDOR', 'A bill needs the shop it came from. Nothing was stored.');
      if (args.photo_base64) {
        const { filesAvailable } = await import('../../shared/file-store.mjs');
        if (!filesAvailable()) throw new ToolError('NO_FILE_STORE', 'No file store is configured on this deployment, so the picture has nowhere to be kept. Nothing was stored.');
      }
      return {
        action: 'file_bill_from_photo',
        recipient: args.vendor || 'the book',
        channel: 'bills',
        words: `File the bill from ${args.vendor || 'a photo'}: ${inr(args.grand_total_paise || 0)}${args.bill_number ? `, bill ${args.bill_number}` : ''}.`,
        payload: { vendor: args.vendor, total: args.grand_total_paise, bill_number: args.bill_number || null },
      };
    },
    handler: async (args, ctx) => {
      let fileId = null;
      if (args.photo_base64) {
        const { putFile } = await import('../../shared/file-store.mjs');
        const bytes = Buffer.from(args.photo_base64, 'base64');
        if (bytes.length > 6 * 1024 * 1024) throw new ToolError('PHOTO_TOO_BIG', 'That picture is over 6 MB. Send a smaller one; nothing was stored.');
        const saved = await putFile({ account: ctx.account, name: `bill-${args.bill_number || Date.now()}.jpg`, mime: args.photo_mime || 'image/jpeg', bytes });
        fileId = saved.id;
      }
      const out = store.filePhotoBill({ ...args, file_id: fileId, source: 'photo' });
      if (!out.filed) throw new ToolError('BILL_DOES_NOT_ADD_UP', `${out.reason}. Nothing was stored.`);
      return {
        data: {
          bill_id: out.bill_id,
          vendor: args.vendor,
          total_display: inr(args.grand_total_paise || 0),
          arithmetic: out.check,
          gstin: out.gstin,
          file: fileId
            ? {
              id: fileId,
              link: `/api/v1/files/${fileId}`,
              open_link: openLink({ id: fileId, account: ctx.account }),
            }
            : null,
          stored: 'The bill is in the book with its figures and its picture. Paying it is not done here.',
        },
      };
    },
    summary: (a) => `bill from ${a.vendor || 'a photo'} filed`,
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
          next: 'Nothing was sent. To message it, use bills (op request_payment) in the finance area, which stops for one yes.',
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
          nothing_yet: rows.length ? undefined : nothingYet('a document with an expiry date', 'everyday documents (op file)'),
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
    description: 'Finds a document in our own store by title, kind, tag or note, and says where the file is. With no query it lists every document filed here, newest first, which is the same question asked without a word to search for; the answer says which of the two it answered. It does not search Google Drive; that needs the owner\'s OAuth token.',
    source: store.SOURCE.documents,
    input: {
      query: z.string().optional().describe('The word to look for in the title, kind, tags or notes. Leave it out to list everything filed here.'),
      kind: z.string().optional().describe('Only this kind: insurance, licence, warranty, agreement, question_paper, letter.'),
      limit: z.number().int().min(1).max(200).default(50),
      where: z.enum(['local', 'drive', 'any']).default('local'),
    },
    handler: ({ query, kind, limit = 50, where = 'local' }) => {
      if (where === 'drive') throw new ToolError('NOT_BUILT', 'Drive is not connected in this build. Set the owner\'s Google token and the Drive upstream, or search the local store with where=local.');
      const searching = String(query || '').trim().length > 0;
      const rows = store.documents({ query: searching ? query : '' })
        .filter((d) => !kind || String(d.kind || '').toLowerCase() === String(kind).toLowerCase())
        .slice(0, limit);
      return {
        data: {
          by: searching ? 'query' : 'all',
          count: rows.length,
          nothing_yet: rows.length ? undefined : nothingYet('a filed document', 'everyday documents (op file)'),
          items: rows.map((d) => ({ id: d.id, title: d.title, kind: d.kind, filed_at: d.filed_at, expires_on: d.expires_on, file: d.file_path, tags: d.tags })),
          reading: searching
            ? 'Search is over what was filed here: title, kind, tags and notes.'
            : 'Every document filed here, newest first. It is the same read as a search with nothing to search for.',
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
      file_path: z.string().describe('The document: a path on this machine, or a file id from POST /api/v1/files/upload.'),
      title: z.string(),
      kind: z.string().optional().describe('insurance, licence, warranty, agreement, other.'),
      expires_on: z.string().optional().describe('YYYY-MM-DD.'),
      tags: z.string().optional().describe('Comma separated.'),
      notes: z.string().optional(),
    },
    approvalSpec: async (args, ctx) => {
      // The file is checked before the yes: a file that is not there cannot be
      // filed, and the owner should not be asked to approve that. An uploaded
      // file is named by its id, and is brought down to a path first.
      const { refPath } = await import('../../shared/file-ref.mjs');
      const got = await refPath(args.file_path, { account: ctx && ctx.account, what: 'document' });
      const { fileInfo } = await import('../../shared/files.mjs');
      fileInfo(got.path);
      if (args.expires_on && !isRealDate(args.expires_on)) throw new ToolError('BAD_DATE', 'An expiry date has to be YYYY-MM-DD. Nothing was filed.');
      return {
        action: 'file_document', recipient: 'own-store', channel: 'own-store',
        words: `File "${args.title}"${args.expires_on ? ` expiring ${args.expires_on}` : ''}`,
        payload: { file_path: args.file_path, title: args.title },
      };
    },
    handler: async (args, ctx) => {
      const { refPath } = await import('../../shared/file-ref.mjs');
      const got = await refPath(args.file_path, { account: ctx && ctx.account, what: 'document' });
      // The bytes go into the durable file store first: a hosted function's own
      // directory is read-only, and a filing that only worked on a laptop would
      // fail for every buyer. The row keeps the store's id.
      const { readFileSync } = await import('node:fs');
      const { putFile } = await import('../../shared/file-store.mjs');
      const stored = await putFile({ account: ctx.account, name: got.name, mime: got.mime || 'application/octet-stream', bytes: readFileSync(got.path) })
        .catch((err) => { if (err && err.code === 'NO_FILE_STORE') return null; throw err; });
      const doc = store.fileDocument({ title: args.title, kind: args.kind || null, fromPath: got.path, expiresOn: args.expires_on || null, tags: args.tags || null, notes: args.notes || null, fileId: stored ? stored.id : null });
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
    handler: async ({ op = 'all', document_id, query }, ctx) => {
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
        return { data: await store.indexStoredDocument({ documentId: document_id, account: ctx.account }) };
      }
      const out = await store.indexAllStored({ account: ctx.account });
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
    ...notesTools,
    ...everydayAutomationTools,
    ...documentToolsFor('everyday'),
    ...fileTools,
    ...commonFor('everyday', ['draft_email', 'send_email', 'fill_form']),
    rulesTool('everyday', 'everyday operations'),
    findTool('everyday'),
    ...leavesFor('everyday', ['zapier_action', 'google_read', 'google_write', 'payment_link', 'list_store_read', 'list_store_append', 'fetch_page', 'weather', 'place', 'pincode']),
  ]),
};
