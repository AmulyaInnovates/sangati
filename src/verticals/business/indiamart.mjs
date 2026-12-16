import { PUBLIC_PREVIEW_ACCOUNT } from '../../shared/public-preview.mjs';
import { z } from 'zod';
import { all, get, run, tx } from '../../shared/db.mjs';
import { ToolError } from '../../shared/tool-error.mjs';
import { isRealDate } from '../../shared/time.mjs';
import { addCustomer, draftById, recordEnquiry, saveDraft, SOURCE } from './store.mjs';

const DAY = 86_400_000;
const FIVE_MIN = 300_000;
const ENDPOINT = 'https://mapi.indiamart.com/wservce/crm/crmListing/v2/';
const HELP = 'Generate a Pull API key in IndiaMART Seller → Lead Manager → Import/Export Leads → Pull API (seller.indiamart.com). Keep the key private and ask your Sangati administrator to connect it to your book.';
const LISTINGS = 'Manage product listings in the IndiaMART seller dashboard. The connector imports leads, not listings.';
const text = (x, max = 500) => typeof x === 'string' || typeof x === 'number' ? String(x).trim().slice(0, max) || null : null;
const essential = (x) => (typeof x === 'string' && x.trim() && x.length <= 200) || (typeof x === 'number' && Number.isSafeInteger(x));
const normalizePhone = (x) => String(x || '').replace(/[\s()\-]/g, '').replace(/^00/, '+');
const isoPhone = (x) => /^\+[1-9][0-9]{7,14}$/.test(normalizePhone(x)) ? normalizePhone(x) : null;
const emailAddress = (x) => /^[^\s@,;<>]+@[^\s@,;<>]+\.[^\s@,;<>]+$/.test(x || '') ? x : null;
const lead = (id) => get('SELECT * FROM biz_indiamart_leads WHERE query_id = ?', id);
const state = () => get('SELECT retry_at, last_end FROM biz_indiamart_state WHERE id = 1');

function parseTime(input) {
  const m = /^(\d{4}-\d{2}-\d{2})T(?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d(?:Z|[+-]\d\d:[0-5]\d)$/.exec(input);
  const n = Date.parse(input);
  return m && isRealDate(m[1]) && Number.isFinite(n) ? n : NaN;
}

function dateForIndiaMart(ms) {
  const val = new Date(ms + 330 * 60000).toISOString();
  return `${val.slice(8, 10)}-${val.slice(5, 7)}-${val.slice(0, 4)}${val.slice(11, 19)}`;
}

function pullWindow({ start, end }, now) {
  if (Boolean(start) !== Boolean(end)) throw new ToolError('INDIAMART_WINDOW', 'Give both the start and end with a timezone, or leave both out to continue from the last pull.');
  const prev = state()?.last_end;
  const until = end ? parseTime(end) : Math.floor(now / 1000) * 1000;
  if (prev && !start && prev - FIVE_MIN < until - 7 * DAY) throw new ToolError('INDIAMART_WINDOW', 'The last pull was over seven days ago. Give an explicit window of at most seven days to catch up.');
  const since = start ? parseTime(start) : prev ? Math.min(prev - FIVE_MIN, until - 1000) : until - DAY;
  if (![since, until].every(Number.isFinite) || until <= since || until - since > 7 * DAY || until > now || since < now - 365 * DAY) {
    throw new ToolError('INDIAMART_WINDOW', 'Use an ordered window of at most seven days, within the past 365 days. Include seconds and a timezone.');
  }
  return { since, until };
}

function ingest(rows) {
  let added = 0, duplicate = 0, skipped = 0;
  for (const row of rows) {
    if (!row || !essential(row.UNIQUE_QUERY_ID)) { skipped++; continue; }
    const id = String(row.UNIQUE_QUERY_ID).trim();
    if (get('SELECT 1 FROM biz_indiamart_leads WHERE query_id = ?', id)) { duplicate++; continue; }
    const name = text(row.SENDER_NAME), company = text(row.SENDER_COMPANY), phone = isoPhone(row.SENDER_MOBILE), email = emailAddress(text(row.SENDER_EMAIL, 254));
    // Only reuse a lead-side customer if both usable contact fields agree. A
    // matching display name is not evidence that these are the same person.
    const prev = (phone || email) ? get('SELECT customer_id FROM biz_indiamart_leads WHERE phone IS ? AND email IS ? AND customer_id IS NOT NULL LIMIT 1', phone, email) : null;
    const customer = prev || ((name || company) ? { customer_id: addCustomer({ name: name || company, phone, notes: 'Lead from IndiaMART' }).id } : null);
    const product = text(row.QUERY_PRODUCT_NAME);
    const enquiry = recordEnquiry({ customerId: customer?.customer_id || null, customerName: name || company, message: text(row.QUERY_MESSAGE, 8000) || text(row.SUBJECT), source: 'IndiaMART', replyDraft: null });
    run('INSERT INTO biz_indiamart_leads (query_id, enquiry_id, customer_id, name, phone, email, query_type, query_time, company, product) VALUES (?,?,?,?,?,?,?,?,?,?)', id, enquiry.id, customer?.customer_id || null, name, phone, email, text(row.QUERY_TYPE, 20), text(row.QUERY_TIME, 80), company, product);
    added++;
  }
  return { added, duplicate, skipped };
}

function replyInfo(id) {
  const draft = draftById(id);
  if (!draft || draft.kind !== 'indiamart_reply') throw new ToolError('DRAFT_NOT_FOUND', 'Use an IndiaMART reply draft from this book.');
  if (draft.status !== 'draft') throw new ToolError('DRAFT_ALREADY_HANDED_OFF', 'This draft was already handed off. No message was sent by Sangati.');
  const meta = JSON.parse(draft.payload_json || '{}');
  const source = lead(meta.query_id);
  if (!source || !draft.to_handle || draft.to_handle !== (draft.channel === 'email' ? source.email : source.phone)) {
    throw new ToolError('INDIAMART_RECIPIENT_CHANGED', 'The lead no longer matches the reply recipient. Draft the reply again from the lead.');
  }
  return { draft, meta, source };
}

export const indiamartTools = [
  {
    name: 'indiamart_pull', title: 'Pull leads from IndiaMART', scope: 'A', status: 'ours', built: 'real',
    source: 'IndiaMART Lead Manager Pull API',
    description: 'Imports IndiaMART leads into your Business book. No messages are sent. Product listings stay in the IndiaMART seller dashboard.',
    input: {
      start: z.string().optional().describe('Start with seconds and timezone, e.g. 2026-12-01T09:00:00+05:30. Maximum window: 7 days.'),
      end: z.string().optional().describe('End with seconds and timezone. Omit both fields to continue from the last pull.'),
    },
    approvalSpec: (args, ctx) => {
      const key = process.env.SANGATI_INDIAMART_PULL_KEY?.trim();
      if (!key || process.env.SANGATI_INDIAMART_ACCOUNT !== ctx.account || ctx.account === PUBLIC_PREVIEW_ACCOUNT) {
        throw new ToolError('INDIAMART_NOT_CONFIGURED', `${HELP} ${LISTINGS}`);
      }
      const window = pullWindow(args, Date.now());
      // The window default moves with the clock. Bind the requested range (or
      // the explicit rolling behavior), not a computed end that moves on retry.
      return { action: 'pull_indiamart', channel: 'indiamart-read', recipient: 'IndiaMART Lead Manager', words: args.start ? `Import IndiaMART enquiries from ${args.start} through ${args.end}. Nothing is sent to customers.` : 'Import new IndiaMART enquiries since the last pull, with a five-minute overlap. The first pull covers the past day. Nothing is sent to customers.', payload: args.start ? { ...window } : null };
    },
    handler: async (args) => {
      const now = Date.now();
      const { since, until } = pullWindow(args, now);
      const allowed = run(`INSERT INTO biz_indiamart_state (id, retry_at) VALUES (1, ?)
        ON CONFLICT(id) DO UPDATE SET retry_at = excluded.retry_at WHERE retry_at <= ?`, now + FIVE_MIN, now);
      if (!allowed.changes) throw new ToolError('INDIAMART_WAIT', 'IndiaMART allows one pull every five minutes. Wait until the time shown before trying again.', { retry_at: new Date(state().retry_at).toISOString() });
      const url = new URL(ENDPOINT);
      url.search = new URLSearchParams({ glusr_crm_key: process.env.SANGATI_INDIAMART_PULL_KEY.trim(), start_time: dateForIndiaMart(since), end_time: dateForIndiaMart(until) }).toString();
      let res, payload;
      try {
        res = await fetch(url, { signal: AbortSignal.timeout(12_000), redirect: 'error', headers: { accept: 'application/json' } });
        payload = res.status === 204 ? null : await res.json().catch(() => null);
      } catch {
        throw new ToolError('INDIAMART_UNAVAILABLE', 'IndiaMART did not answer. No leads were imported. Wait five minutes before trying again.');
      }
      const code = Number(payload?.CODE || res.status);
      if ([code, res.status].includes(429)) {
        run('UPDATE biz_indiamart_state SET retry_at = ? WHERE id = 1', Date.now() + 15 * 60_000);
        throw new ToolError('INDIAMART_WAIT', 'IndiaMART rejected the pull because of its rate limit. Wait 15 minutes before trying again.');
      }
      if ([code, res.status].some((c) => c === 401 || c === 403)) throw new ToolError('INDIAMART_KEY_REJECTED', `IndiaMART did not accept the Pull API key. ${HELP}`);
      const empty = code === 204 && res.ok;
      if (!empty && (!res.ok || code !== 200 || !Array.isArray(payload?.RESPONSE))) throw new ToolError('INDIAMART_UNAVAILABLE', 'IndiaMART did not return a usable list of leads. Nothing was imported.');
      const data = tx(() => {
        const counts = ingest(empty ? [] : payload.RESPONSE);
        // Do not move the cursor beyond data that IndiaMART temporarily withheld
        // (e.g. a new key that cannot read historical leads for the first day).
        if (!empty || !/available after/i.test(String(payload?.MESSAGE || ''))) {
          run('UPDATE biz_indiamart_state SET last_end = MAX(COALESCE(last_end, 0), ?) WHERE id = 1', until);
        }
        return counts;
      });
      return { data: { ...data, from: new Date(since).toISOString(), to: new Date(until).toISOString(), listings: LISTINGS } };
    },
  },
  {
    name: 'indiamart_leads', title: 'Read imported IndiaMART enquiries', scope: 'R', status: 'ours', built: 'real',
    source: SOURCE.enquiries,
    description: 'Shows the IndiaMART lead and related enquiry and customer IDs, as stored in this book.',
    input: { limit: z.number().int().min(1).max(100).default(20) },
    handler: ({ limit }) => ({ data: { items: all(`SELECT l.*, e.message, e.status, e.created_at AS imported_at FROM biz_indiamart_leads l JOIN biz_enquiries e ON e.id = l.enquiry_id ORDER BY e.created_at DESC, e.rowid DESC LIMIT ?`, limit), listings: LISTINGS } }),
  },
  {
    name: 'indiamart_draft_reply', title: 'Draft a reply to an IndiaMART lead', scope: 'D', status: 'ours', built: 'real',
    source: SOURCE.drafts,
    description: 'Saves exact reply words against an imported lead. The recipient comes from the lead. Nothing is handed off until a separate approval.',
    input: {
      query_id: z.string(), reply_channel: z.enum(['whatsapp', 'email']), reply_body: z.string().trim().min(1).max(4000),
      reply_subject: z.string().trim().min(1).max(160).regex(/^[^\r\n]+$/).optional(),
    },
    handler: ({ query_id, reply_channel, reply_body, reply_subject }) => {
      const source = lead(query_id);
      if (!source) throw new ToolError('LEAD_NOT_FOUND', 'Use the query ID shown in the imported IndiaMART leads.');
      if (reply_channel === 'email' && !reply_subject) throw new ToolError('INDIAMART_SUBJECT_REQUIRED', 'Provide the exact subject for the email reply.');
      const to = reply_channel === 'email' ? source.email : source.phone;
      if (!to) throw new ToolError('NO_RECIPIENT', 'This IndiaMART lead does not have a usable address on that channel. Nothing was drafted.');
      const draft = saveDraft({ kind: 'indiamart_reply', customerId: source.customer_id, channel: reply_channel, to, body: reply_body, payload: { query_id, enquiry_id: source.enquiry_id, subject: reply_channel === 'email' ? reply_subject : null } });
      return { data: { draft_id: draft.id, query_id, enquiry_id: source.enquiry_id, customer_name: source.name || source.company, channel: reply_channel, to, subject: reply_channel === 'email' ? reply_subject : null, body: reply_body, note: 'Draft saved. Nothing was sent.',
        undo: `Discard it with customers (op discard) and draft_id ${draft.id}. That deletes the words for good; a draft that has been handed over is refused.` } };
    },
  },
  {
    name: 'indiamart_handoff_reply', title: 'Hand off an approved IndiaMART reply', scope: 'A', status: 'ours', built: 'real',
    source: SOURCE.drafts,
    description: 'Asks the signed-in owner first, then gives them the approved WhatsApp or email reply to send themselves. IndiaMART does not provide a reply API. Nothing is sent by this tool.',
    input: { draft_id: z.string() },
    approvalSpec: ({ draft_id }) => {
      const { draft, meta, source } = replyInfo(draft_id);
      return { action: 'handoff_indiamart_reply', recipient: draft.to_handle, channel: draft.channel,
        words: draft.channel === 'email' ? `Subject: ${meta.subject}\n\n${draft.body}` : draft.body,
        context: `IndiaMART enquiry ${source.query_id} for ${source.name || source.company || 'the lead without a name'}. This prepares the reply for you to send; nothing is sent here.`,
        payload: { draft_id, query_id: source.query_id, enquiry_id: source.enquiry_id } };
    },
    handler: ({ draft_id }) => {
      const { draft, meta, source } = replyInfo(draft_id);
      run('UPDATE biz_drafts SET status = ? WHERE id = ?', 'handed_off', draft_id);
      return { data: { status: 'ready_to_send', query_id: source.query_id, enquiry_id: source.enquiry_id, customer_name: source.name || source.company, channel: draft.channel, to: draft.to_handle, subject: meta.subject, body: draft.body, note: 'Open WhatsApp or your email app, check the recipient and send these words there. Sangati did not send it or mark it sent.' } };
    },
  },
];
