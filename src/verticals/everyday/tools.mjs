// Everyday operations: 9 tools. Files and dates are solvable; vendors and prices
// are not in any API. So the document half is close and the vendor half is ours.

import { z } from 'zod';
import { stubTool } from '../../shared/stub-tool.mjs';

export const everydayTools = [
  stubTool({
    name: 'read_bill', title: 'Read a bill from email or a photo', scope: 'R', status: 'ours',
    description: 'Reads a bill and pulls out the amount and the due date.',
    input: { source: z.enum(['email', 'photo']), path: z.string().optional(), query: z.string().optional() },
    blockedOn: 'Gmail is not wired in this build, and reading a photographed bill needs an OCR step that has not been built or checked against real bills.',
    plannedSource: 'Gmail MCP server, and an OCR pass for photos',
    wouldDo: 'The vendor, the amount and the due date, with the bill attached.',
  }),
  stubTool({
    name: 'draft_bill_reminder', title: 'Draft a reminder before it is due', scope: 'D', status: 'ours',
    description: 'Drafts a reminder for a bill that is about to be due.',
    input: { bill_id: z.string(), days_before: z.number().int().min(0).max(30).default(3) },
    blockedOn: 'Sits on read_bill.',
    plannedSource: 'the bill from read_bill',
    wouldDo: 'A short reminder with the amount, the due date and the bill attached.',
  }),
  stubTool({
    name: 'pay_bill', title: 'Pay it', scope: 'A', status: 'ours',
    description: 'Pays a bill.',
    input: { bill_id: z.string(), amount_paise: z.number().int() },
    blockedOn: 'No tool moves money. The honest ceiling is a payment link, and that link provider is not chosen yet.',
    plannedSource: 'a payment-link provider (not chosen)',
    wouldDo: 'Produce a payment link for the exact amount and stop. A person pays.',
  }),
  stubTool({
    name: 'read_what_expires_next', title: 'Read what expires next', scope: 'R', status: 'ours',
    description: 'Lists insurance, licences and warranties coming up for expiry.',
    input: { days_ahead: z.number().int().min(1).max(365).default(30) },
    blockedOn: 'Needs the expiry dates to be recorded somewhere first. That is file_document below.',
    plannedSource: 'our own document store (not built)',
    wouldDo: 'What expires in the next N days, with the document attached.',
  }),
  stubTool({
    name: 'find_document', title: 'Find a document', scope: 'R', status: 'close',
    description: 'Finds a document in Drive or on disk.',
    input: { query: z.string(), where: z.enum(['drive', 'local', 'any']).default('any') },
    blockedOn: 'Drive and the filesystem are solvable, but Drive is not connected in this build and the local index has not been built.',
    plannedSource: 'Google Drive MCP server, and a local file index',
    wouldDo: 'The file, its path, when it was last changed, and the line that matched.',
  }),
  stubTool({
    name: 'file_document', title: 'File a new document with its expiry date', scope: 'A', status: 'ours',
    description: 'Files a document and records its expiry date.',
    input: { file_path: z.string(), expires_on: z.string().optional(), kind: z.string().optional() },
    blockedOn: 'Needs the document store, which is the same missing piece as read_what_expires_next.',
    plannedSource: 'our own document store (not built)',
    wouldDo: 'Store the file with its expiry date and tag, ready to surface 30 days before.',
  }),
  stubTool({
    name: 'find_vendor', title: 'Find a vendor', scope: 'R', status: 'ours',
    description: 'Finds a plumber, electrician or repair person.',
    input: { trade: z.string(), area: z.string().optional() },
    blockedOn: 'No clean price or availability source exists for local trades. A phone book is not a database.',
    plannedSource: 'the owner\'s own past vendors, then public listings (unverified)',
    wouldDo: 'Two or three names with the number, and the last time each was used.',
  }),
  stubTool({
    name: 'draft_request_with_photos', title: 'Draft the request with photos', scope: 'D', status: 'ours',
    description: 'Drafts the message to a vendor with the photos attached.',
    input: { vendor: z.string(), problem: z.string(), photo_paths: z.array(z.string()).optional() },
    blockedOn: 'Sits on find_vendor. Sending photos over WhatsApp Cloud API needs media upload, which the business transport does not do yet.',
    plannedSource: 'the vendor from find_vendor, plus WhatsApp media upload',
    wouldDo: 'A short message with the problem and the photos, ready for one yes.',
  }),
  stubTool({
    name: 'book_visit', title: 'Book the visit', scope: 'A', status: 'ours',
    description: 'Books the vendor\'s visit.',
    input: { vendor: z.string(), when: z.string() },
    blockedOn: 'Vendors are booked by a phone call or a WhatsApp message. The honest build drafts the message; it does not book.',
    plannedSource: 'none: the visit is agreed on a call or a message',
    wouldDo: 'Send the request and put the agreed time on the calendar, once the owner confirms.',
  }),
];

export const everydayVertical = {
  id: 'everyday',
  name: 'Everyday operations',
  mcpName: 'sangati-everyday',
  summary: 'Nine tools. Documents are close, vendors and prices are not in any API.',
  tools: everydayTools,
};
