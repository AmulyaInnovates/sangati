// External leaves, shared by every vertical.
//
// The tree's power without building the power.
//
// Each of these reaches a service someone else runs. They are leaves, not new
// branches: the same registry, the same R/D/A scopes, the same audit row, the
// same source and timestamp on every result.
//
// One rule, and it is the whole point: a leaf with no credential refuses with
// NOT_CONFIGURED naming exactly what is missing. It never returns an empty list
// as if that were the answer, and it never invents a result. `fetch_page` is the
// one leaf that needs nothing, so it runs here today.
//
// Docs: docs/status.md carries the table (wired and tested / wired, needs a key /
// written only).

import { z } from 'zod';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, writeFileSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ToolError } from './registry.mjs';
import { planLink, hostAllowed } from './link-reader.mjs';
import { inr } from './format.mjs';
import { upiLink, upiExplain } from './paylink.mjs';

const SOURCE = {
  zapier: 'zapier.com/mcp (their app actions, their credentials)',
  google: 'Google Workspace APIs (gmail, sheets, drive, calendar, tasks, docs)',
  razorpay: 'api.razorpay.com payment links',
  notion: 'api.notion.com / api.airtable.com',
  web: 'the open web, fetched by this process',
};

function missing(vars, what) {
  // The message has to be a next step, not a dead end: what to connect, and
  // where that connection is made.
  const where = {
    // Only what exists is named here. Connecting a buyer's own Google, Notion or
    // Airtable account is not built yet: that needs an OAuth client per provider,
    // which this build does not carry. So the message says what is true today.
    GOOGLE_ACCESS_TOKEN: 'a Google token set on the server as GOOGLE_ACCESS_TOKEN. Connecting a Google account to a licence is not built yet, so there is no connect step on the account page',
    NOTION_TOKEN: 'a Notion integration token set on the server as NOTION_TOKEN. Connecting a Notion workspace to a licence is not built yet',
    AIRTABLE_TOKEN: 'an Airtable token set on the server as AIRTABLE_TOKEN. Connecting an Airtable base to a licence is not built yet',
    ZAPIER_MCP_URL: 'a Zapier MCP server URL set on the server as ZAPIER_MCP_URL',
    RAZORPAY_KEY_ID: 'a Razorpay key set on the server (RAZORPAY_KEY_ID and RAZORPAY_KEY_SECRET)',
  };
  const told = vars.map((v) => where[v]).filter(Boolean);
  return new ToolError('NOT_CONFIGURED',
    `${what} needs ${vars.join(' and ')}. ${told.length ? 'To connect it: ' + told.join('; ') + '. ' : ''}Nothing was called and no result was invented.`);
}

function need(env, vars, what) {
  const absent = vars.filter((v) => !process.env[v]);
  if (absent.length) throw missing(absent, what);
}

async function jsonOrThrow(res, what) {
  const text = await res.text();
  if (!res.ok) throw new ToolError('UPSTREAM_ERROR', `${what} answered ${res.status}: ${text.slice(0, 300)}`);
  try { return JSON.parse(text); } catch { throw new ToolError('UPSTREAM_ERROR', `${what} answered with something that is not JSON.`); }
}

function stripHtml(html) {
  return String(html)
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>')
    .replace(/\s+/g, ' ')
    .trim();
}

// A body is read with a ceiling even when the source does not declare its length:
// a chunked answer would otherwise be pulled into memory whole before any check.
async function readCapped(res, maxBytes, label) {
  if (!res.body || typeof res.body.getReader !== 'function') return res.text();
  const reader = res.body.getReader();
  const chunks = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.length;
    if (total > maxBytes) {
      try { await reader.cancel(); } catch { /* the socket is going away anyway */ }
      throw new ToolError('RESPONSE_TOO_LARGE', `${label} sent more than ${maxBytes} bytes in one answer, so nothing was read.`);
    }
    chunks.push(Buffer.from(value));
  }
  return Buffer.concat(chunks).toString('utf8');
}

export const LEAVES = [
  // ---- 1. Zapier MCP -------------------------------------------------------
  {
    name: 'zapier_action',
    title: 'Run a Zapier app action',
    scope: 'A',
    status: 'ours',
    built: 'real',
    description: 'Runs one action from a Zapier MCP server: Gmail, Slack, Sheets, HubSpot, anything the shop has connected there. The action is chosen at call time and the credentials stay on Zapier\'s side. It stops for one yes naming the action and its arguments. Needs ZAPIER_MCP_URL (and ZAPIER_MCP_TOKEN if the server asks for one).',
    source: SOURCE.zapier,
    input: {
      action: z.string().describe('The Zapier action to run, e.g. "gmail_send_email".'),
      args: z.record(z.string(), z.string()).optional().describe('The action\'s arguments.'),
    },
    approvalSpec: (args) => {
      // Refuse before asking: the owner should never be asked to approve a call
      // that cannot run.
      need(process.env, ['ZAPIER_MCP_URL'], 'Zapier MCP');
      return {
      action: 'zapier_action',
      recipient: `zapier:${args.action}`,
      channel: 'zapier',
      words: `Run ${args.action} on Zapier with ${JSON.stringify(args.args || {})}`,
      payload: { action: args.action, args: args.args || {} },
      };
    },
    handler: async (args) => {
      need(process.env, ['ZAPIER_MCP_URL'], 'Zapier MCP');
      const res = await fetch(process.env.ZAPIER_MCP_URL, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Accept: 'application/json, text/event-stream',
          ...(process.env.ZAPIER_MCP_TOKEN ? { Authorization: `Bearer ${process.env.ZAPIER_MCP_TOKEN}` } : {}),
        },
        body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: args.action, arguments: args.args || {} } }),
      });
      const body = await jsonOrThrow(res, 'Zapier MCP');
      return {
        data: {
          action: args.action,
          result: body.result ?? body,
          note: 'Zapier ran it with its own credentials. This result is theirs, reported as it came back.',
        },
      };
    },
    summary: (a) => `zapier ${a.action}`,
  },

  // ---- 2. Google's own servers --------------------------------------------
  {
    name: 'google_read',
    title: 'Read from Google (Gmail, Sheets, Drive, Calendar, Tasks, Docs)',
    scope: 'R',
    status: 'ours',
    built: 'real',
    description: 'Reads from the shop\'s own Google account: search Gmail, read a Sheets range, search Drive, list Calendar events, list Tasks, read a Doc. Needs GOOGLE_ACCESS_TOKEN with the matching read scope; without it the tool refuses and names the token.',
    source: SOURCE.google,
    input: {
      op: z.enum(['gmail_search', 'sheets_read', 'drive_search', 'calendar_list', 'tasks_list', 'docs_read']).describe('Which read to do.'),
      query: z.string().optional().describe('gmail_search / drive_search: the search string.'),
      spreadsheet_id: z.string().optional().describe('sheets_read'),
      range: z.string().optional().describe('sheets_read: e.g. Sheet1!A1:F50'),
      document_id: z.string().optional().describe('docs_read'),
      calendar_id: z.string().optional().describe('calendar_list, default primary'),
      max: z.number().int().min(1).max(50).optional().describe('How many items, default 10.'),
    },
    handler: async (args) => {
      need(process.env, ['GOOGLE_ACCESS_TOKEN'], 'Google Workspace reads');
      const auth = { Authorization: `Bearer ${process.env.GOOGLE_ACCESS_TOKEN}` };
      const max = args.max || 10;
      let data;
      if (args.op === 'gmail_search') {
        const q = encodeURIComponent(args.query || '');
        const body = await jsonOrThrow(await fetch(`https://gmail.googleapis.com/gmail/v1/users/me/messages?q=${q}&maxResults=${max}`, { headers: auth }), 'Gmail');
        data = { messages: body.messages || [], count: (body.messages || []).length, result_size_estimate: body.resultSizeEstimate ?? null };
      } else if (args.op === 'sheets_read') {
        if (!args.spreadsheet_id || !args.range) throw new ToolError('BAD_REQUEST', 'sheets_read needs spreadsheet_id and range.');
        const body = await jsonOrThrow(await fetch(`https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(args.spreadsheet_id)}/values/${encodeURIComponent(args.range)}`, { headers: auth }), 'Sheets');
        data = { range: body.range, rows: body.values || [] };
      } else if (args.op === 'drive_search') {
        const q = encodeURIComponent(args.query ? `name contains '${args.query.replace(/'/g, '')}'` : 'trashed = false');
        const body = await jsonOrThrow(await fetch(`https://www.googleapis.com/drive/v3/files?q=${q}&pageSize=${max}&fields=files(id,name,mimeType,modifiedTime)`, { headers: auth }), 'Drive');
        data = { files: body.files || [] };
      } else if (args.op === 'calendar_list') {
        const cal = encodeURIComponent(args.calendar_id || 'primary');
        const body = await jsonOrThrow(await fetch(`https://www.googleapis.com/calendar/v3/calendars/${cal}/events?maxResults=${max}&singleEvents=true&orderBy=startTime&timeMin=${encodeURIComponent(new Date().toISOString())}`, { headers: auth }), 'Calendar');
        data = { events: (body.items || []).map((e) => ({ id: e.id, summary: e.summary, start: e.start, end: e.end, location: e.location })) };
      } else if (args.op === 'tasks_list') {
        const body = await jsonOrThrow(await fetch(`https://tasks.googleapis.com/tasks/v1/lists/@default/tasks?maxResults=${max}`, { headers: auth }), 'Tasks');
        data = { tasks: (body.items || []).map((t) => ({ id: t.id, title: t.title, due: t.due, status: t.status })) };
      } else {
        if (!args.document_id) throw new ToolError('BAD_REQUEST', 'docs_read needs document_id.');
        const body = await jsonOrThrow(await fetch(`https://docs.googleapis.com/v1/documents/${encodeURIComponent(args.document_id)}`, { headers: auth }), 'Docs');
        const text = (body.body?.content || []).flatMap((el) => (el.paragraph?.elements || []).map((x) => x.textRun?.content || '')).join('');
        data = { title: body.title, text: text.slice(0, 20000) };
      }
      return { data: { op: args.op, ...data, note: 'Read from the shop\'s own Google account. Nothing was written.' } };
    },
    summary: (a) => `google ${a.op}`,
  },
  {
    name: 'google_write',
    title: 'Write to Google (send Gmail, append a row, create an event or task)',
    scope: 'A',
    status: 'ours',
    built: 'real',
    description: 'Writes to the shop\'s own Google account: send one Gmail, append one row to a sheet, create one calendar event, create one task. It stops for one yes naming the exact words, row or event. Needs GOOGLE_ACCESS_TOKEN with the matching write scope.',
    source: SOURCE.google,
    input: {
      op: z.enum(['gmail_send', 'sheets_append', 'calendar_create', 'task_create']).describe('Which write to do.'),
      to: z.string().optional().describe('gmail_send: the address.'),
      subject: z.string().optional(),
      body: z.string().optional().describe('gmail_send: the words.'),
      spreadsheet_id: z.string().optional(),
      range: z.string().optional().describe('sheets_append: e.g. Sheet1!A1'),
      values: z.array(z.string()).optional().describe('sheets_append: one row.'),
      summary: z.string().optional().describe('calendar_create / task_create: the title.'),
      start: z.string().optional().describe('calendar_create: ISO start.'),
      end: z.string().optional().describe('calendar_create: ISO end.'),
      due: z.string().optional().describe('task_create: ISO due date.'),
    },
    approvalSpec: (args) => {
      need(process.env, ['GOOGLE_ACCESS_TOKEN'], 'Google Workspace writes');
      const what = {
        gmail_send: `Send an email to ${args.to || '(no address)'} with subject "${args.subject || '(none)'}" and the body: ${String(args.body || '').slice(0, 400)}`,
        sheets_append: `Append the row ${JSON.stringify(args.values || [])} to ${args.spreadsheet_id || '(no sheet)'} at ${args.range || '(no range)'}`,
        calendar_create: `Create the calendar event "${args.summary || '(no title)'}" from ${args.start || '(no start)'} to ${args.end || '(no end)'}`,
        task_create: `Create the task "${args.summary || '(no title)'}" due ${args.due || '(no due date)'}`,
      }[args.op];
      if (!what) throw new ToolError('BAD_REQUEST', `Unknown op ${args.op}.`);
      return { action: `google_${args.op}`, recipient: args.to || args.spreadsheet_id || 'google', channel: 'google', words: what, payload: { ...args } };
    },
    handler: async (args) => {
      need(process.env, ['GOOGLE_ACCESS_TOKEN'], 'Google Workspace writes');
      const auth = { Authorization: `Bearer ${process.env.GOOGLE_ACCESS_TOKEN}`, 'Content-Type': 'application/json' };
      let data;
      if (args.op === 'gmail_send') {
        if (!args.to || !args.subject || !args.body) throw new ToolError('BAD_REQUEST', 'gmail_send needs to, subject and body.');
        const raw = Buffer.from(`To: ${args.to}\r\nSubject: ${args.subject}\r\nContent-Type: text/plain; charset="UTF-8"\r\n\r\n${args.body}`).toString('base64url');
        data = await jsonOrThrow(await fetch('https://gmail.googleapis.com/gmail/v1/users/me/messages/send', { method: 'POST', headers: auth, body: JSON.stringify({ raw }) }), 'Gmail send');
      } else if (args.op === 'sheets_append') {
        if (!args.spreadsheet_id || !args.range || !args.values) throw new ToolError('BAD_REQUEST', 'sheets_append needs spreadsheet_id, range and values.');
        data = await jsonOrThrow(await fetch(`https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(args.spreadsheet_id)}/values/${encodeURIComponent(args.range)}:append?valueInputOption=USER_ENTERED`, { method: 'POST', headers: auth, body: JSON.stringify({ values: [args.values] }) }), 'Sheets append');
      } else if (args.op === 'calendar_create') {
        if (!args.summary || !args.start || !args.end) throw new ToolError('BAD_REQUEST', 'calendar_create needs summary, start and end.');
        data = await jsonOrThrow(await fetch('https://www.googleapis.com/calendar/v3/calendars/primary/events', {
          method: 'POST', headers: auth, body: JSON.stringify({ summary: args.summary, start: { dateTime: args.start }, end: { dateTime: args.end } }),
        }), 'Calendar create');
      } else {
        if (!args.summary) throw new ToolError('BAD_REQUEST', 'task_create needs a summary.');
        data = await jsonOrThrow(await fetch('https://tasks.googleapis.com/tasks/v1/lists/@default/tasks', {
          method: 'POST', headers: auth, body: JSON.stringify({ title: args.summary, due: args.due || undefined }),
        }), 'Tasks create');
      }
      return { data: { op: args.op, upstream: data, note: 'Written to the shop\'s own Google account.' } };
    },
    summary: (a) => `google ${a.op}`,
  },

  // ---- 4. payment links ----------------------------------------------------
  {
    name: 'payment_link',
    title: 'Make a payment link for one invoice or bill',
    scope: 'D',
    status: 'ours',
    built: 'real',
    description: 'Builds a link the customer or the owner taps to pay one invoice or one bill, for the exact amount. With RAZORPAY_KEY_ID and RAZORPAY_KEY_SECRET it creates a real Razorpay payment link; without them it returns the shop\'s own UPI intent link. Either way it never charges anyone: a person taps and pays.',
    source: SOURCE.razorpay,
    input: {
      invoice_id: z.string().optional().describe('The invoice the link is for.'),
      bill_id: z.string().optional().describe('Or the bill the link is for (a bill recorded in the finance store).'),
      note: z.string().optional().describe('What the payer sees.'),
    },
    handler: async (args) => {
      let due = 0;
      let reference = null;
      let label = null;
      if (args.bill_id) {
        const fin = await import('../verticals/finance/store.mjs');
        const bill = fin.billById(args.bill_id);
        if (!bill) throw new ToolError('BILL_NOT_FOUND', `No bill ${args.bill_id}.`);
        if (bill.status === 'paid') throw new ToolError('NOTHING_DUE', `The ${bill.vendor} bill is already marked paid.`);
        due = bill.amount_paise;
        reference = `bill_${bill.id}`;
        label = `${bill.vendor}${bill.description ? ` - ${bill.description}` : ''}`;
      } else {
        const store = await import('../verticals/business/store.mjs');
        const inv = store.invoiceById(args.invoice_id);
        if (!inv) throw new ToolError('INVOICE_NOT_FOUND', `No invoice ${args.invoice_id}.`);
        due = inv.amount_paise - inv.paid_paise;
        if (due <= 0) throw new ToolError('NOTHING_DUE', `${inv.number} has nothing left to pay.`);
        reference = inv.number;
        label = `Invoice ${inv.number}`;
      }
      if (process.env.RAZORPAY_KEY_ID && process.env.RAZORPAY_KEY_SECRET) {
        const auth = Buffer.from(`${process.env.RAZORPAY_KEY_ID}:${process.env.RAZORPAY_KEY_SECRET}`).toString('base64');
        const res = await fetch('https://api.razorpay.com/v1/payment_links', {
          method: 'POST',
          headers: { Authorization: `Basic ${auth}`, 'Content-Type': 'application/json' },
          body: JSON.stringify({ amount: due, currency: 'INR', accept_partial: false, description: args.note || label, reference_id: reference }),
        });
        const body = await jsonOrThrow(res, 'Razorpay');
        return { data: { provider: 'razorpay', for: label, amount_display: inr(due), url: body.short_url, id: body.id, note: 'A real Razorpay link. The payer taps it; this tool never charges anyone.' } };
      }
      const link = upiLink({ amountPaise: due, note: args.note || label });
      if (!link) throw new ToolError('NO_UPI_ID', 'No UPI id is set for this shop (settings key shop_upi) and no Razorpay keys are set, so there is no link to build.');
      return { data: { provider: 'upi', for: label, amount_display: inr(due), url: link, link, note: upiExplain(link) } };
    },
    summary: (a, env) => `payment link for ${env?.data?.for || a.invoice_id || a.bill_id}`,
  },

  // ---- 5. a list store -----------------------------------------------------
  {
    name: 'list_store_read',
    title: 'Read a list from Notion or Airtable',
    scope: 'R',
    status: 'ours',
    built: 'real',
    description: 'Reads rows from one Notion database or one Airtable table. Needs NOTION_TOKEN with NOTION_DATABASE_ID, or AIRTABLE_TOKEN with AIRTABLE_BASE_ID and AIRTABLE_TABLE.',
    source: SOURCE.notion,
    input: { max: z.number().int().min(1).max(100).optional().describe('How many rows, default 20.') },
    handler: async (args) => {
      const max = args.max || 20;
      if (process.env.NOTION_TOKEN && process.env.NOTION_DATABASE_ID) {
        const body = await jsonOrThrow(await fetch(`https://api.notion.com/v1/databases/${process.env.NOTION_DATABASE_ID}/query`, {
          method: 'POST',
          headers: { Authorization: `Bearer ${process.env.NOTION_TOKEN}`, 'Notion-Version': '2022-06-28', 'Content-Type': 'application/json' },
          body: JSON.stringify({ page_size: max }),
        }), 'Notion');
        return { data: { provider: 'notion', rows: (body.results || []).map((r) => ({ id: r.id, properties: r.properties })) } };
      }
      if (process.env.AIRTABLE_TOKEN && process.env.AIRTABLE_BASE_ID && process.env.AIRTABLE_TABLE) {
        const body = await jsonOrThrow(await fetch(`https://api.airtable.com/v0/${process.env.AIRTABLE_BASE_ID}/${encodeURIComponent(process.env.AIRTABLE_TABLE)}?maxRecords=${max}`, {
          headers: { Authorization: `Bearer ${process.env.AIRTABLE_TOKEN}` },
        }), 'Airtable');
        return { data: { provider: 'airtable', rows: (body.records || []).map((r) => ({ id: r.id, fields: r.fields })) } };
      }
      throw missing(['NOTION_TOKEN + NOTION_DATABASE_ID (or AIRTABLE_TOKEN + AIRTABLE_BASE_ID + AIRTABLE_TABLE)'], 'Reading a list store');
    },
    summary: (a, env) => `read ${env?.data?.rows?.length ?? 0} rows`,
  },
  {
    name: 'list_store_append',
    title: 'Add one row to a Notion or Airtable list',
    scope: 'A',
    status: 'ours',
    built: 'real',
    description: 'Adds exactly one row to one Notion database or one Airtable table, after one yes naming the values. Needs the same tokens as list_store_read.',
    source: SOURCE.notion,
    input: { record: z.record(z.string(), z.string()).describe('The row: field name to value. Named record, not fields, because another action in this tool takes fields as a list.') },
    approvalSpec: (args) => {
      if (!process.env.NOTION_TOKEN && !process.env.AIRTABLE_TOKEN) {
        throw missing(['NOTION_TOKEN + NOTION_DATABASE_ID (or AIRTABLE_TOKEN + AIRTABLE_BASE_ID + AIRTABLE_TABLE)'], 'Writing to a list store');
      }
      return {
      action: 'list_store_append',
      recipient: process.env.NOTION_DATABASE_ID || process.env.AIRTABLE_TABLE || 'list store',
      channel: 'list',
      words: `Add this row: ${JSON.stringify(args.record)}`,
      payload: { record: args.record },
      };
    },
    handler: async (args) => {
      if (process.env.NOTION_TOKEN && process.env.NOTION_DATABASE_ID) {
        const properties = {};
        for (const [k, v] of Object.entries(args.record)) properties[k] = { rich_text: [{ text: { content: String(v) } }] };
        const body = await jsonOrThrow(await fetch('https://api.notion.com/v1/pages', {
          method: 'POST',
          headers: { Authorization: `Bearer ${process.env.NOTION_TOKEN}`, 'Notion-Version': '2022-06-28', 'Content-Type': 'application/json' },
          body: JSON.stringify({ parent: { database_id: process.env.NOTION_DATABASE_ID }, properties }),
        }), 'Notion');
        return { data: { provider: 'notion', page_id: body.id, url: body.url } };
      }
      if (process.env.AIRTABLE_TOKEN && process.env.AIRTABLE_BASE_ID && process.env.AIRTABLE_TABLE) {
        const body = await jsonOrThrow(await fetch(`https://api.airtable.com/v0/${process.env.AIRTABLE_BASE_ID}/${encodeURIComponent(process.env.AIRTABLE_TABLE)}`, {
          method: 'POST',
          headers: { Authorization: `Bearer ${process.env.AIRTABLE_TOKEN}`, 'Content-Type': 'application/json' },
          body: JSON.stringify({ fields: args.record }),
        }), 'Airtable');
        return { data: { provider: 'airtable', record_id: body.id } };
      }
      throw missing(['NOTION_TOKEN + NOTION_DATABASE_ID (or AIRTABLE_TOKEN + AIRTABLE_BASE_ID + AIRTABLE_TABLE)'], 'Writing to a list store');
    },
    summary: (a) => `appended a row`,
  },

  // ---- 6. read a page ------------------------------------------------------
  {
    name: 'fetch_page',
    title: 'Read a page or a PDF',
    scope: 'R',
    status: 'ours',
    built: 'real',
    description: 'Fetches one URL and returns its text: HTML is reduced to readable text, a PDF is passed through pdftotext when it is installed. It needs no credential. On a hosted build it is switched off: the caller picks the address, and nothing here can hold the connection to the address it inspected. What it cannot read, it says.',
    source: SOURCE.web,
    input: {
      url: z.string().url().describe('The page to read.'),
      max_chars: z.number().int().min(200).max(40000).optional().describe('How much text to return, default 8000.'),
    },
    handler: async (args) => {
      // The one thing here the caller chooses is the address, and on a hosted
      // build there is no check that can hold the connection to the address it
      // inspected. So a hosted build does not read a named address at all until a
      // network control enforces the destination. No environment setting turns it
      // back on: a variable set by whoever controls the deployment would turn a
      // documented no into a silent yes. A self-hosted run is unaffected, because
      // that network is the operator's own to police.
      if (process.env.VERCEL) {
        throw new ToolError('ARBITRARY_FETCH_DISABLED', 'Reading an address the caller names is switched off on this hosted build: nothing here can hold the connection to the address it inspected, so the safe answer is no. Nothing was read, and no environment setting switches it on. A self-hosted run reads pages as before.');
      }
      const res = await fetch(args.url, { headers: { 'User-Agent': 'sangati-mcp/0.1 (reading one page)' } });
      const type = res.headers.get('content-type') || '';
      const max = args.max_chars || 8000;
      if (!res.ok) throw new ToolError('UPSTREAM_ERROR', `${args.url} answered ${res.status}. Nothing was read.`);
      if (/pdf/i.test(type)) {
        const buf = Buffer.from(await res.arrayBuffer());
        const dir = mkdtempSync(join(tmpdir(), 'sangati-pdf-'));
        const file = join(dir, 'page.pdf');
        writeFileSync(file, buf);
        const run = spawnSync('pdftotext', [file, '-'], { encoding: 'utf8' });
        if (run.error || run.status !== 0) {
          throw new ToolError('PDF_TEXT_UNAVAILABLE', `The page is a PDF (${buf.length} bytes) and pdftotext is not available here, so its text was not read. Install poppler-utils, or fetch an HTML version of the same page.`);
        }
        return { data: { url: args.url, content_type: type, bytes: buf.length, text: run.stdout.slice(0, max), note: 'PDF text extracted with pdftotext.' } };
      }
      if (/json/i.test(type)) {
        const text = await res.text();
        return { data: { url: args.url, content_type: type, text: text.slice(0, max), note: 'JSON, returned as it came.' } };
      }
      const html = await res.text();
      const text = stripHtml(html);
      return { data: { url: args.url, content_type: type, title: /<title[^>]*>([\s\S]*?)<\/title>/i.exec(html)?.[1]?.trim() || null, text: text.slice(0, max), note: 'HTML reduced to text.' } };
    },
    summary: (a) => `read ${a.url}`,
  },

  // ---- 9. read a link, from the source's own API ----------------------------
  {
    name: 'link_read',
    title: 'Read a link from a supported public source',
    scope: 'R',
    status: 'ours',
    built: 'real',
    description: 'Takes a link from Wikipedia, GitHub, npm, arXiv or the RFC Editor and returns the text that source publishes for it, read from the source\'s own API. The address in the link is never fetched: this build recognises the source, takes the identifier out of the link, and asks the API instead, so a link cannot point it anywhere else. A link from any other site is refused by name and nothing goes out.',
    source: SOURCE.web,
    input: {
      url: z.string().min(8).max(2000).describe('The link, for example https://en.wikipedia.org/wiki/Model_Context_Protocol'),
      max_chars: z.number().int().min(200).max(20000).optional().describe('How much text to return, default 4000.'),
    },
    handler: async (args) => {
      // This prototype is local only. A hosted build keeps the page reader off, and
      // it does not get a link reader either until the destinations and the redirect
      // rule have been reviewed against a deployed build. One condition, no switch.
      if (process.env.VERCEL) {
        throw new ToolError('LINK_READ_LOCAL_ONLY', 'Reading a link is switched off on this hosted build: the prototype is local only. A link is read from a supported source\'s own API, and that path has not been reviewed for a hosted build. Nothing was read.');
      }
      const plan = planLink(args.url);
      // Redirects are followed here, one hop at a time, and a hop may not leave the
      // source's own hosts. `redirect: manual` is what makes that possible: with the
      // default, fetch would follow up to twenty hops wherever they pointed.
      let res = null;
      let url = plan.apiUrl;
      for (let hop = 0; hop <= 2; hop += 1) {
        let next;
        try {
          next = await fetch(url, { redirect: 'manual', headers: { accept: plan.accept, 'user-agent': plan.userAgent }, signal: AbortSignal.timeout(12000) });
        } catch (e) {
          throw new ToolError('UNREACHABLE', `${plan.label} could not be reached from here (${e.message}). Nothing was read.`);
        }
        if (next.status >= 300 && next.status < 400) {
          const location = next.headers.get('location');
          if (!location) { res = next; break; }
          let target;
          try { target = new URL(location, url); } catch { throw new ToolError('REDIRECT_REFUSED', `${plan.label} answered with a redirect this build cannot read. Nothing was read.`); }
          // The hop may stay on the source's own domains, or on the very host this
          // build configured for that source's API. Nothing else.
          const configured = (() => { try { return new URL(plan.apiUrl).hostname; } catch { return ''; } })();
          if (!hostAllowed(target.hostname, plan) && target.hostname !== configured) {
            throw new ToolError('REDIRECT_OFF_SOURCE', `${plan.label} redirected to ${target.hostname}, which is not that source's own host, so nothing was read. A read may not be carried to another site by a redirect.`);
          }
          url = target.toString();
          continue;
        }
        res = next;
        break;
      }
      if (!res) throw new ToolError('TOO_MANY_REDIRECTS', `${plan.label} redirected more than twice, so nothing was read.`);
      const declared = Number(res.headers.get('content-length'));
      if (Number.isFinite(declared) && declared > 4_000_000) {
        throw new ToolError('RESPONSE_TOO_LARGE', `${plan.label} offered ${declared} bytes, more than this build reads in one answer. Nothing was read.`);
      }
      if (res.status === 404) throw new ToolError('NOT_FOUND', `${plan.label} has nothing at that link. Nothing was invented.`);
      if (!res.ok) throw new ToolError('UPSTREAM_ERROR', `${plan.label} answered ${res.status}. Nothing was read.`);
      const body = await readCapped(res, 4_000_000, plan.label);
      let read = null;
      try { read = plan.parse(body); } catch { read = null; }
      if (!read || !String(read.text || '').trim()) throw new ToolError('NOT_FOUND', `${plan.label} had no text at that link. Nothing was invented.`);
      const max = args.max_chars || 4000;
      return {
        data: {
          link: args.url,
          source: plan.label,
          read_from: plan.apiUrl,
          title: read.title || null,
          text: String(read.text).slice(0, max),
          note: `Read from ${plan.label}'s own API. The page at the link was not fetched, no script on it ran, and the only address this build contacted is the one in read_from.`,
        },
      };
    },
    summary: (a) => `read ${a.url}`,
  },
];

// Each vertical takes only the leaves that belong to it, and the result names the
// domain it came through so an audit row says which server reached out.
export function leavesFor(domain, names) {
  const missingNames = names.filter((n) => !LEAVES.some((t) => t.name === n));
  if (missingNames.length) throw new Error(`No leaf called ${missingNames.join(', ')}.`);
  return LEAVES.filter((t) => names.includes(t.name)).map((t) => ({ ...t, source: `${t.source} · reached through the ${domain} server` }));
}
