// One question across the whole book.
//
// "Where is that bill", "what did I decide about the wiring", "who was the
// plumber" - the answer is in the book, and until now the agent had to know which
// area to ask. This is the one door that looks in all of them at once.
//
// Two rules make it safe rather than clever. It only reads the areas this
// connection actually holds, so a Business key cannot see a Health row. And it
// never invents a hit: it returns the row it found, the line around the match, and
// the tool and action that open it properly, or it says nothing was found and
// names the areas it looked in.

import { z } from 'zod';
import { ToolError } from './registry.mjs';
import { all } from './db.mjs';

// What each area keeps, and how to read one of its rows back. The columns are the
// ones a person would search: the name, the words, the reference. Amounts and ids
// are left out, because "4850" is not a question anyone asks of a book.
const SOURCES = {
  business: [
    { table: 'biz_customers', what: 'a customer', label: ['name'], body: ['phone', 'notes', 'kind'], when: 'created_at', open: { tool: 'customers', op: 'history' } },
    { table: 'biz_invoices', what: 'an invoice', label: ['number'], body: ['description'], when: 'issued_on', open: { tool: 'invoices', op: 'unpaid' } },
    { table: 'biz_enquiries', what: 'an enquiry', label: ['customer_name'], body: ['message', 'reply_draft'], when: 'created_at', open: { tool: 'customers', op: 'history' } },
    { table: 'biz_message_threads', what: 'a message thread', label: ['party_name', 'subject'], body: ['body'], when: 'logged_at', open: { tool: 'messages', op: 'threads' } },
    { table: 'biz_purchase_orders', what: 'a purchase order', label: ['po_number', 'supplier_name'], body: ['body'], when: 'created_at', open: { tool: 'stock', op: 'purchase_order' } },
  ],
  finance: [
    { table: 'fin_bills', what: 'a bill', label: ['vendor'], body: ['description'], when: 'due_on', open: { tool: 'bills', op: 'list' } },
    { table: 'fin_transactions', what: 'a bank row', label: ['counterparty'], body: ['description', 'category'], when: 'posted_on', open: { tool: 'books', op: 'transactions' } },
    { table: 'fin_loans', what: 'a loan', label: ['name', 'lender'], body: [], when: 'started_on', open: { tool: 'loans', op: 'read' } },
    { table: 'fin_goals', what: 'a savings goal', label: ['name'], body: ['notes'], when: 'created_at', open: { tool: 'savings', op: 'goals' } },
    { table: 'fin_credit_notes', what: 'a credit note', label: ['number', 'customer'], body: ['reason', 'notes'], when: 'issued_on', open: { tool: 'bills', op: 'credit_notes' } },
  ],
  time: [
    { table: 'tim_events', what: 'a calendar entry', label: ['summary'], body: ['location', 'notes'], when: 'start_at', open: { tool: 'calendar', op: 'read' } },
    { table: 'tim_tasks', what: 'a task', label: ['title'], body: ['notes'], when: 'created_at', open: { tool: 'tasks', op: 'read' } },
  ],
  health: [
    { table: 'hlt_records', what: 'a health record', label: ['title', 'kind'], body: ['doctor', 'clinic', 'notes'], when: 'filed_at', open: { tool: 'records', op: 'read' } },
    { table: 'hlt_medicines', what: 'a medicine', label: ['name'], body: ['dose', 'notes', 'prescriber'], when: 'started_on', open: { tool: 'medicines', op: 'list' } },
    { table: 'hlt_appointments', what: 'an appointment', label: ['doctor', 'clinic'], body: ['reason', 'notes'], when: 'at_time', open: { tool: 'appointments', op: 'upcoming' } },
    { table: 'hlt_vaccines', what: 'a vaccine', label: ['vaccine', 'member_name'], body: ['place', 'notes'], when: 'due_on', open: { tool: 'vaccines', op: 'due' } },
    { table: 'hlt_claims', what: 'a claim', label: ['insurer', 'hospital'], body: ['policy_no', 'status'], when: 'filed_on', open: { tool: 'claims', op: 'open' } },
  ],
  people: [
    { table: 'ppl_people', what: 'a contact', label: ['name'], body: ['phone', 'email', 'relation', 'notes'], when: 'created_at', open: { tool: 'contacts', op: 'read' } },
    { table: 'ppl_memory', what: 'something remembered', label: ['person_name'], body: ['about'], when: 'noted_on', open: { tool: 'contacts', op: 'remembered' } },
    { table: 'ppl_promises', what: 'a promise', label: ['person_name', 'promise'], body: ['note'], when: 'made_on', open: { tool: 'promises', op: 'read' } },
    { table: 'ppl_threads', what: 'a thread', label: ['last_from'], body: ['last_text'], when: 'last_at', open: { tool: 'threads', op: 'last_exchange' } },
  ],
  everyday: [
    { table: 'evd_documents', what: 'a document', label: ['title', 'kind'], body: ['tags', 'notes'], when: 'filed_at', open: { tool: 'documents', op: 'find' } },
    { table: 'evd_notes', what: 'a note', label: ['about'], body: ['text', 'tags'], when: 'created_at', open: { tool: 'notes', op: 'search' } },
    { table: 'evd_renewals', what: 'a renewal', label: ['what', 'with_party'], body: ['reference', 'notes'], when: 'due_on', open: { tool: 'renewals', op: 'read' } },
    { table: 'evd_subscriptions', what: 'a subscription', label: ['service'], body: ['notes', 'card_note'], when: 'created_at', open: { tool: 'subscriptions', op: 'read' } },
    { table: 'evd_notices', what: 'a notice', label: ['title', 'source'], body: ['body', 'action'], when: 'received_on', open: { tool: 'notices', op: 'read' } },
    { table: 'evd_deliveries', what: 'a parcel', label: ['item', 'vendor'], body: ['tracking_no', 'carrier', 'notes'], when: 'ordered_on', open: { tool: 'parcels', op: 'read' } },
    { table: 'evd_vendors', what: 'a vendor', label: ['name', 'trade'], body: ['phone', 'area', 'notes'], when: 'last_used_on', open: { tool: 'vendors', op: 'find' } },
  ],
  education: [
    { table: 'edu_syllabus', what: 'a syllabus', label: ['subject', 'title'], body: ['topics', 'body'], when: 'added_on', open: { tool: 'syllabus', op: 'read' } },
    { table: 'edu_papers', what: 'a paper', label: ['subject', 'title'], body: ['topics'], when: 'added_on', open: { tool: 'papers', op: 'find' } },
    { table: 'edu_exams', what: 'an exam', label: ['subject', 'title'], body: ['class_name'], when: 'on_date', open: { tool: 'exams', op: 'read' } },
    { table: 'edu_marks', what: 'a mark', label: ['subject', 'title'], body: [], when: 'on_date', open: { tool: 'reports', op: 'progress' } },
  ],
};

const MAX_PER_SOURCE = 200;

const words = (query) => String(query ?? '').toLowerCase().split(/\s+/).map((w) => w.trim()).filter(Boolean);

function lineAround(text, at, width = 96) {
  const start = Math.max(0, at - Math.floor(width / 2));
  const end = Math.min(text.length, start + width);
  const slice = text.slice(start, end);
  const cut = start > 0 ? slice.replace(/^\S*\s/, '') : slice;
  return `${start > 0 ? '…' : ''}${cut.trim()}${end < text.length ? '…' : ''}`;
}

function textOf(row, columns) {
  return columns.map((c) => String(row[c] ?? '')).filter(Boolean).join(' · ');
}

// One source: the rows that contain the first word, filtered to the ones that
// contain all of them, scored so a name beats a mention and a newer row beats an
// older one.
function searchSource(source, area, terms) {
  const cols = [...source.label, ...source.body];
  if (!cols.length) return [];
  const where = cols.map((c) => `LOWER(COALESCE(${c},'')) LIKE ?`).join(' OR ');
  const params = cols.map(() => `%${terms[0]}%`);
  let rows;
  try {
    rows = all(`SELECT * FROM ${source.table} WHERE ${where} LIMIT ${MAX_PER_SOURCE}`, ...params);
  } catch {
    // A table that does not exist in this build is skipped, not fatal: the book
    // may be older than the schema.
    return [];
  }
  const hits = [];
  for (const row of rows) {
    const label = textOf(row, source.label).toLowerCase();
    const body = textOf(row, source.body).toLowerCase();
    const haystack = `${label} ${body}`;
    if (!terms.every((t) => haystack.includes(t))) continue;
    const inLabel = terms.some((t) => label.includes(t));
    const at = body.indexOf(terms.find((t) => body.includes(t)) ?? '');
    hits.push({
      area,
      what: source.what,
      title: textOf(row, source.label) || textOf(row, source.body).slice(0, 60) || row.id,
      line: at >= 0 ? lineAround(body, at) : null,
      when: source.when ? row[source.when] ?? null : null,
      id: row.id ?? null,
      open_with: source.open,
      matched_in: inLabel ? 'the name' : 'the words',
      _score: (inLabel ? 3000 : 1000) + Date.parse(row[source.when] || 0) / 1e9,
    });
  }
  return hits;
}

// The areas this connection may read. A key that holds only Business searches
// Business: the licence is the boundary, not the wording of the question.
export function searchableAreas(grants) {
  const held = new Set((grants?.list?.() || []).map((g) => String(g).split(':')[0]));
  return Object.keys(SOURCES).filter((area) => held.has(area));
}

export function searchBook({ query, areas = null, limit = 20, since = null }, ctx) {
  const terms = words(query);
  if (!terms.length) throw new ToolError('NOTHING_TO_SEARCH', 'A search needs a word. Nothing was searched.');
  if (terms.length > 6) throw new ToolError('TOO_MANY_WORDS', 'A search takes up to six words. Nothing was searched.');
  const allowed = searchableAreas(ctx?.grants);
  const wanted = Array.isArray(areas) && areas.length ? areas.filter((a) => allowed.includes(a)) : allowed;
  const refused = Array.isArray(areas) && areas.length ? areas.filter((a) => !allowed.includes(a)) : [];
  if (!wanted.length) {
    throw new ToolError('NO_AREA_TO_SEARCH', `This connection holds no area that can be searched${refused.length ? ` (it asked for ${refused.join(', ')}, which it does not hold)` : ''}. Nothing was searched.`);
  }
  const hits = [];
  for (const area of wanted) {
    for (const source of SOURCES[area]) hits.push(...searchSource(source, area, terms));
  }
  const kept = since ? hits.filter((h) => !h.when || String(h.when).slice(0, 10) >= since) : hits;
  if (!kept.length) {
    throw new ToolError('NOTHING_FOUND', `Nothing in ${wanted.join(', ')} matches "${String(query).trim()}". Nothing was found, and nothing is offered in its place.`);
  }
  kept.sort((a, b) => b._score - a._score);
  const out = kept.slice(0, Math.max(1, Math.min(50, limit))).map(({ _score, ...rest }) => rest);
  return {
    query: String(query).trim(),
    areas_searched: wanted,
    areas_refused: refused,
    count: out.length,
    more: kept.length > out.length ? `${kept.length - out.length} more row(s) matched than this answer carries; narrow the words or ask again with a higher limit.` : null,
    hits: out,
    note: 'Each hit is one row from one area, with the tool and action that opens it properly. Nothing was written.',
  };
}

export function findTool(area) {
  return {
    name: 'find',
    title: 'Find one thing across the book',
    scope: 'R',
    status: 'ours',
    built: 'real',
    description: `Searches every area this connection holds for the words given, and returns the rows it found with the tool and action that opens each one. From the ${area} server it also reaches the other areas the same key holds, which is the point: "where is that bill" does not have to know it lives in Finance. It reads only the areas the key holds, never writes, and when nothing matches it says so and names the areas it looked in.`,
    source: 'sangati.search: every area this licence holds, read across its own tables',
    input: {
      query: z.string().describe('The words to look for, up to six.'),
      areas: z.array(z.string()).optional().describe('Only these areas, e.g. ["finance","everyday"]. Areas the key does not hold are refused by name.'),
      since: z.string().optional().describe('Only rows on or after this day, YYYY-MM-DD.'),
      limit: z.number().int().min(1).max(50).optional().describe('How many hits, default 20.'),
    },
    handler: (args, ctx) => ({ data: searchBook(args, ctx) }),
    summary: (a, env) => `${env?.data?.count ?? 0} hit(s) for "${a.query}"`,
  };
}
