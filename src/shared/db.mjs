// One SQLite file holds the shop's facts and the framework's own bookkeeping:
// approvals, audit rows, rule runs, tool switches.
//
// node:sqlite is built into Node 22, so there is no native build step. It prints
// an experimental-feature warning; we filter that one line so the demo output
// stays readable.

const origEmit = process.emitWarning;
process.emitWarning = function patched(warning, ...rest) {
  const msg = typeof warning === 'string' ? warning : warning?.message || '';
  if (/SQLite is an experimental feature/i.test(msg)) return;
  return origEmit.call(process, warning, ...rest);
};

const { DatabaseSync } = await import('node:sqlite');
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, isAbsolute, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { AsyncLocalStorage } from 'node:async_hooks';
import { tmpdir } from 'node:os';
import { nowIso } from './time.mjs';

// Paths are anchored to the repo, not to the working directory, because an MCP
// client spawns these servers from wherever it happens to be.
export const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const DEFAULT_DB = resolve(ROOT, 'data/sangati.db');
export const dbPath = resolve(process.env.SANGATI_DB || DEFAULT_DB);
// The file every result's `source` line names: the one this process actually opened,
// written from the repo root when it is inside it, and whole when it is not.
// Where the book is really kept. The SQLite file is the working copy: on a host
// with no writable disk it lives in /tmp and is put back from Postgres before every
// request that reads. A source line that only named the file read like data loss,
// so the label says which store the rows are actually saved to.
export const durableStore = process.env.SANGATI_DB_URL || process.env.DATABASE_URL || process.env.POSTGRES_URL || null;
export const dbLabel = (() => {
  const rel = relative(ROOT, dbPath);
  const file = !rel || rel.startsWith('..') || isAbsolute(rel) ? dbPath : rel;
  return durableStore
    ? `${file} (working copy, saved to Postgres under this account after every write)`
    : `${file} (local file, no durable store configured)`;
})();

// A deployment must never land silently in a throwaway file: if this is a
// production runtime with no Postgres URL, stop at boot and say so, rather than
// serving reads and writes that vanish with the next instance.
if (!durableStore && process.env.VERCEL_ENV === 'production') {
  process.stderr.write('[sangati] FATAL: this deployment is running with no durable store. ' +
    'Set DATABASE_URL or POSTGRES_URL; without it every book lives in a file that is thrown away.\n');
  throw new Error('No durable store configured in this production deployment: refusing to run on a throwaway file.');
}
if (!durableStore && process.env.NODE_ENV === 'production') {
  process.stderr.write('[sangati] WARNING: production mode with no durable store; books are a local file only.\n');
}

mkdirSync(dirname(dbPath), { recursive: true });

const SCHEMA = `
CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS fin_card_benefits (
 card TEXT NOT NULL, benefit TEXT NOT NULL, card_name TEXT NOT NULL, benefit_name TEXT NOT NULL,
 categories TEXT NOT NULL, rate_bps INTEGER NOT NULL, cap_paise INTEGER, verified_on TEXT NOT NULL, terms TEXT NOT NULL,
 PRIMARY KEY(card,benefit));
CREATE TABLE IF NOT EXISTS fin_card_usage (
 card TEXT NOT NULL, benefit TEXT NOT NULL, month TEXT NOT NULL, used_paise INTEGER NOT NULL,
 PRIMARY KEY(card,benefit,month));
CREATE TABLE IF NOT EXISTS fin_credit_scores (
  bureau TEXT NOT NULL, score_date TEXT NOT NULL, score INTEGER NOT NULL, PRIMARY KEY (bureau, score_date));


CREATE TABLE IF NOT EXISTS biz_customers (
  id TEXT PRIMARY KEY, name TEXT NOT NULL, phone TEXT, language TEXT DEFAULT 'en',
  kind TEXT, notes TEXT, created_at TEXT, deleted_at TEXT);

CREATE TABLE IF NOT EXISTS biz_invoices (
  id TEXT PRIMARY KEY, number TEXT UNIQUE NOT NULL, customer_id TEXT NOT NULL,
  description TEXT, issued_on TEXT NOT NULL, due_on TEXT NOT NULL,
  amount_paise INTEGER NOT NULL, paid_paise INTEGER NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'open');

-- An invoice nobody will pay leaves the unpaid list without being called paid:
-- the reason and the day are kept, so the books still add up and still explain.
CREATE TABLE IF NOT EXISTS biz_payments (
  id TEXT PRIMARY KEY, invoice_id TEXT NOT NULL, paid_on TEXT NOT NULL,
  amount_paise INTEGER NOT NULL, mode TEXT, receipt_number TEXT);

CREATE TABLE IF NOT EXISTS biz_suppliers (
  id TEXT PRIMARY KEY, name TEXT NOT NULL, phone TEXT, notes TEXT);

CREATE TABLE IF NOT EXISTS biz_stock (
  id TEXT PRIMARY KEY, sku TEXT UNIQUE NOT NULL, name TEXT NOT NULL, unit TEXT,
  qty REAL NOT NULL, reorder_point REAL NOT NULL, cost_paise INTEGER,
  supplier_id TEXT);

-- Every change to what is on the shelf, with why. The quantity on a stock line is
-- a number; without this table it is a number nobody can explain a week later.
CREATE TABLE IF NOT EXISTS biz_stock_moves (
  id TEXT PRIMARY KEY, sku TEXT NOT NULL, kind TEXT NOT NULL,
  delta REAL NOT NULL, qty_after REAL NOT NULL, reason TEXT,
  supplier_id TEXT, supplier_name TEXT, reference TEXT, moved_at TEXT NOT NULL, source TEXT);

CREATE TABLE IF NOT EXISTS biz_supplier_rates (
  supplier_id TEXT NOT NULL, sku TEXT NOT NULL, rate_paise INTEGER NOT NULL,
  quoted_on TEXT, PRIMARY KEY (supplier_id, sku));

CREATE TABLE IF NOT EXISTS biz_enquiries (
  id TEXT PRIMARY KEY, customer_id TEXT, customer_name TEXT, message TEXT,
  source TEXT, created_at TEXT, reply_draft TEXT, status TEXT);

CREATE TABLE IF NOT EXISTS biz_indiamart_leads (
  query_id TEXT PRIMARY KEY, enquiry_id TEXT NOT NULL, customer_id TEXT,
  name TEXT, phone TEXT, email TEXT, query_type TEXT, query_time TEXT,
  company TEXT, product TEXT);
CREATE TABLE IF NOT EXISTS biz_indiamart_state (
  id INTEGER PRIMARY KEY CHECK (id = 1), retry_at INTEGER NOT NULL, last_end INTEGER);

CREATE TABLE IF NOT EXISTS biz_gst_deadlines (
  gstin TEXT NOT NULL, form TEXT NOT NULL, period TEXT NOT NULL, due_on TEXT NOT NULL,
  date_source TEXT NOT NULL, task_id TEXT NOT NULL, PRIMARY KEY (gstin, form, period));

CREATE TABLE IF NOT EXISTS biz_message_threads (
  id TEXT PRIMARY KEY, party_type TEXT NOT NULL, party_id TEXT NOT NULL, party_name TEXT NOT NULL,
  channel TEXT NOT NULL, sender TEXT NOT NULL, subject TEXT, body TEXT NOT NULL, logged_at TEXT NOT NULL);

CREATE TABLE IF NOT EXISTS biz_drafts (
  id TEXT PRIMARY KEY, kind TEXT NOT NULL, invoice_id TEXT, customer_id TEXT,
  channel TEXT, to_handle TEXT, language TEXT, body TEXT NOT NULL,
  created_at TEXT NOT NULL, created_by TEXT, status TEXT DEFAULT 'draft');

CREATE TABLE IF NOT EXISTS biz_outbox (
  id TEXT PRIMARY KEY, draft_id TEXT, channel TEXT, to_handle TEXT, body TEXT,
  payload_json TEXT, transport TEXT, status TEXT, created_at TEXT,
  delivered_at TEXT, approval_id TEXT);

CREATE TABLE IF NOT EXISTS gate_approvals (
  id TEXT PRIMARY KEY, account TEXT, vertical TEXT NOT NULL, tool TEXT NOT NULL,
  action TEXT NOT NULL, recipient TEXT, channel TEXT, words TEXT,
  payload_json TEXT, binding TEXT NOT NULL, created_at TEXT NOT NULL,
  expires_at TEXT NOT NULL, status TEXT NOT NULL, decided_at TEXT,
  decided_by TEXT, decided_note TEXT, used_at TEXT, standing_rule_id TEXT,
  result_json TEXT);

CREATE TABLE IF NOT EXISTS gate_standing_rules (
  id TEXT PRIMARY KEY, vertical TEXT NOT NULL, action TEXT NOT NULL,
  recipient TEXT, channel TEXT, limit_paise INTEGER, expires_at TEXT NOT NULL,
  created_at TEXT NOT NULL, created_by TEXT, revoked_at TEXT, note TEXT);

CREATE TABLE IF NOT EXISTS made_by_agent (
  id TEXT PRIMARY KEY, account TEXT, vertical TEXT, tool TEXT, action TEXT,
  file_id TEXT, name TEXT, mime TEXT, byte_size INTEGER, title TEXT, detail TEXT,
  made_at TEXT NOT NULL, undone_at TEXT, rule_id TEXT);

CREATE TABLE IF NOT EXISTS audit_log (
  id INTEGER PRIMARY KEY AUTOINCREMENT, ts TEXT NOT NULL, vertical TEXT,
  tool TEXT, scope TEXT, caller TEXT, decision TEXT, code TEXT, source TEXT,
  approval_id TEXT, rule_id TEXT, summary TEXT, payload_hash TEXT);

CREATE TABLE IF NOT EXISTS tool_switches (
  tool_key TEXT PRIMARY KEY, enabled INTEGER NOT NULL, updated_at TEXT, note TEXT);

CREATE TABLE IF NOT EXISTS biz_invoice_lines (
  id TEXT PRIMARY KEY, invoice_id TEXT NOT NULL, description TEXT NOT NULL,
  qty REAL NOT NULL, unit_price_paise INTEGER NOT NULL, line_total_paise INTEGER NOT NULL);

CREATE TABLE IF NOT EXISTS biz_purchase_orders (
  id TEXT PRIMARY KEY, po_number TEXT NOT NULL, supplier_id TEXT, supplier_name TEXT,
  body TEXT NOT NULL, total_paise INTEGER, status TEXT NOT NULL DEFAULT 'draft',
  draft_id TEXT, created_at TEXT NOT NULL, created_by TEXT);


-- ---- finance: statements, bills, tariffs -----------------------------------
CREATE TABLE IF NOT EXISTS fin_imports (
  id TEXT PRIMARY KEY, source_file TEXT, account_label TEXT, rows_total INTEGER,
  rows_imported INTEGER, rows_skipped INTEGER, imported_at TEXT, note TEXT);

CREATE TABLE IF NOT EXISTS fin_transactions (
  id TEXT PRIMARY KEY, posted_on TEXT NOT NULL, description TEXT NOT NULL,
  counterparty TEXT, amount_paise INTEGER NOT NULL, direction TEXT NOT NULL,
  balance_paise INTEGER, category TEXT, category_source TEXT, import_id TEXT,
  created_at TEXT NOT NULL, UNIQUE(posted_on, description, amount_paise, direction));

CREATE TABLE IF NOT EXISTS fin_bills (
  id TEXT PRIMARY KEY, vendor TEXT NOT NULL, description TEXT, amount_paise INTEGER NOT NULL,
  issued_on TEXT, due_on TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'due', source TEXT,
  file_path TEXT, recorded_at TEXT NOT NULL, paid_on TEXT, note TEXT);

CREATE TABLE IF NOT EXISTS fin_tariffs (
  id TEXT PRIMARY KEY, category TEXT NOT NULL, provider TEXT NOT NULL, plan_name TEXT,
  price_paise INTEGER NOT NULL, unit TEXT, city TEXT, read_on TEXT, note TEXT);

-- GST rows the owner records against a bill or an invoice. The return is built
-- from these and from nothing else: a tax figure is never computed from a total
-- that does not say what tax it carried.
CREATE TABLE IF NOT EXISTS fin_gst_entries (
  id TEXT PRIMARY KEY, on_date TEXT NOT NULL, kind TEXT NOT NULL, against TEXT,
  taxable_paise INTEGER NOT NULL, rate_bps INTEGER NOT NULL, tax_paise INTEGER NOT NULL,
  note TEXT, created_at TEXT NOT NULL);

CREATE TABLE IF NOT EXISTS fin_loans (
  id TEXT PRIMARY KEY, name TEXT NOT NULL, lender TEXT, principal_paise INTEGER NOT NULL,
  rate_bps INTEGER NOT NULL DEFAULT 0, emi_paise INTEGER NOT NULL, started_on TEXT,
  tenure_months INTEGER, emis_paid INTEGER NOT NULL DEFAULT 0, next_due_on TEXT,
  notes TEXT, created_at TEXT NOT NULL);

CREATE TABLE IF NOT EXISTS fin_goals (
  id TEXT PRIMARY KEY, name TEXT NOT NULL, target_paise INTEGER NOT NULL,
  saved_paise INTEGER NOT NULL DEFAULT 0, by_on TEXT, monthly_plan_paise INTEGER,
  notes TEXT, created_at TEXT NOT NULL, updated_at TEXT);

CREATE TABLE IF NOT EXISTS fin_goal_contributions (
  id TEXT PRIMARY KEY, goal_id TEXT NOT NULL, amount_paise INTEGER NOT NULL,
  on_date TEXT NOT NULL, note TEXT);

CREATE TABLE IF NOT EXISTS fin_tax_set_asides (
  id TEXT PRIMARY KEY, for_month TEXT NOT NULL, receipts_paise INTEGER NOT NULL,
  rate_bps INTEGER NOT NULL, set_aside_paise INTEGER NOT NULL, on_date TEXT NOT NULL, note TEXT);

CREATE TABLE IF NOT EXISTS fin_credit_notes (
  id TEXT PRIMARY KEY, number TEXT NOT NULL, customer TEXT, against TEXT, reason TEXT,
  amount_paise INTEGER NOT NULL, issued_on TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'open',
  refunded_on TEXT, refund_mode TEXT, notes TEXT, created_at TEXT NOT NULL);

-- ---- people ---------------------------------------------------------------
CREATE TABLE IF NOT EXISTS ppl_people (
  id TEXT PRIMARY KEY, name TEXT NOT NULL, phone TEXT, email TEXT, language TEXT DEFAULT 'en',
  important INTEGER NOT NULL DEFAULT 0, relation TEXT, notes TEXT, created_at TEXT);

CREATE TABLE IF NOT EXISTS ppl_family (person_id TEXT PRIMARY KEY,family_role TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS ppl_family_dates (
 person_id TEXT NOT NULL,kind TEXT NOT NULL,title TEXT NOT NULL,due_on TEXT NOT NULL,task_id TEXT NOT NULL,
 PRIMARY KEY(person_id,kind,title,due_on));
CREATE TABLE IF NOT EXISTS ppl_dates (
  id TEXT PRIMARY KEY, person_id TEXT NOT NULL, kind TEXT NOT NULL, on_date TEXT NOT NULL, label TEXT);

CREATE TABLE IF NOT EXISTS ppl_threads (
  id TEXT PRIMARY KEY, person_id TEXT, channel TEXT NOT NULL, last_from TEXT NOT NULL,
  last_at TEXT NOT NULL, last_text TEXT, awaiting_reply INTEGER NOT NULL DEFAULT 0, thread_ref TEXT);

CREATE TABLE IF NOT EXISTS ppl_promises (
  id TEXT PRIMARY KEY, person_id TEXT, person_name TEXT NOT NULL, promise TEXT NOT NULL,
  made_on TEXT NOT NULL, due_on TEXT, status TEXT NOT NULL DEFAULT 'open', note TEXT);

-- What the owner remembers about a person, kept so a message can start from it
-- instead of from nothing.
CREATE TABLE IF NOT EXISTS ppl_memory (
  id TEXT PRIMARY KEY, person_id TEXT, person_name TEXT NOT NULL, about TEXT NOT NULL,
  kind TEXT, noted_on TEXT NOT NULL, source TEXT);

CREATE TABLE IF NOT EXISTS ppl_drafts (
  id TEXT PRIMARY KEY, person_id TEXT, person_name TEXT, kind TEXT NOT NULL, channel TEXT,
  to_handle TEXT, language TEXT, body TEXT NOT NULL, created_at TEXT NOT NULL,
  created_by TEXT, status TEXT NOT NULL DEFAULT 'draft');

CREATE TABLE IF NOT EXISTS ppl_groups (
  id TEXT PRIMARY KEY, name TEXT NOT NULL, kind TEXT, notes TEXT, created_at TEXT NOT NULL);

CREATE TABLE IF NOT EXISTS ppl_group_members (
  group_id TEXT NOT NULL, person_id TEXT NOT NULL, person_name TEXT NOT NULL, added_on TEXT NOT NULL,
  PRIMARY KEY (group_id, person_id));

CREATE TABLE IF NOT EXISTS ppl_intros (
  id TEXT PRIMARY KEY, a_person_id TEXT, a_name TEXT NOT NULL, b_person_id TEXT, b_name TEXT NOT NULL,
  reason TEXT, made_on TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'suggested', note TEXT);

-- ---- health ---------------------------------------------------------------
CREATE TABLE IF NOT EXISTS hlt_records (
  id TEXT PRIMARY KEY, kind TEXT NOT NULL, title TEXT NOT NULL, taken_on TEXT, filed_at TEXT NOT NULL,
  file_path TEXT, sha256 TEXT, doctor TEXT, clinic TEXT, notes TEXT);

CREATE TABLE IF NOT EXISTS hlt_medicines (
  id TEXT PRIMARY KEY, name TEXT NOT NULL, dose TEXT, timing TEXT, prescriber TEXT,
  started_on TEXT, until_on TEXT, notes TEXT);

CREATE TABLE IF NOT EXISTS hlt_schedules (
  id TEXT PRIMARY KEY, medicine_id TEXT, medicine_name TEXT, times_csv TEXT NOT NULL,
  days INTEGER NOT NULL, start_on TEXT NOT NULL, end_on TEXT, created_at TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'draft');

CREATE TABLE IF NOT EXISTS hlt_reminders (
  id TEXT PRIMARY KEY, schedule_id TEXT, medicine_name TEXT, at_time TEXT NOT NULL,
  starts_on TEXT, ends_on TEXT, channel TEXT NOT NULL DEFAULT 'local', created_at TEXT NOT NULL,
  external_ref TEXT);

CREATE TABLE IF NOT EXISTS hlt_appointments (
  id TEXT PRIMARY KEY, doctor TEXT NOT NULL, clinic TEXT, at_time TEXT NOT NULL, reason TEXT,
  status TEXT NOT NULL DEFAULT 'planned', created_at TEXT NOT NULL, source TEXT, notes TEXT);

CREATE TABLE IF NOT EXISTS hlt_followups (
  id TEXT PRIMARY KEY, doctor TEXT, due_on TEXT NOT NULL, reason TEXT,
  status TEXT NOT NULL DEFAULT 'open', created_at TEXT NOT NULL);

CREATE TABLE IF NOT EXISTS hlt_members (
  id TEXT PRIMARY KEY, name TEXT NOT NULL, relation TEXT, dob TEXT, blood_group TEXT,
  notes TEXT, created_at TEXT NOT NULL);

CREATE TABLE IF NOT EXISTS hlt_symptoms (
  id TEXT PRIMARY KEY, member_id TEXT, member_name TEXT, symptom TEXT NOT NULL,
  severity INTEGER, started_on TEXT NOT NULL, ended_on TEXT, at_time TEXT,
  notes TEXT, logged_at TEXT NOT NULL);

CREATE TABLE IF NOT EXISTS hlt_doses (
  id TEXT PRIMARY KEY, member_id TEXT, medicine_id TEXT, medicine_name TEXT NOT NULL,
  for_date TEXT NOT NULL, at_time TEXT, status TEXT NOT NULL, reason TEXT, logged_at TEXT NOT NULL);

CREATE TABLE IF NOT EXISTS hlt_vaccines (
  id TEXT PRIMARY KEY, member_id TEXT, member_name TEXT, vaccine TEXT NOT NULL,
  dose_no INTEGER, given_on TEXT, due_on TEXT, place TEXT, batch TEXT, notes TEXT,
  created_at TEXT NOT NULL);

CREATE TABLE IF NOT EXISTS hlt_claims (
  id TEXT PRIMARY KEY, member_id TEXT, member_name TEXT, insurer TEXT NOT NULL, policy_no TEXT,
  hospital TEXT, claimed_paise INTEGER NOT NULL DEFAULT 0, settled_paise INTEGER,
  filed_on TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'pending', reference TEXT,
  notes TEXT, created_at TEXT NOT NULL, updated_at TEXT);

-- ---- everyday: documents, vendors, visits ---------------------------------
CREATE TABLE IF NOT EXISTS evd_documents (
  id TEXT PRIMARY KEY, title TEXT NOT NULL, kind TEXT, file_path TEXT, sha256 TEXT,
  expires_on TEXT, tags TEXT, filed_at TEXT NOT NULL, notes TEXT);

-- Notes: one line in, its tags, who or what it is about, and whether it is
-- pinned. Nothing deletes a row: archive sets archived_at and the note stays.
CREATE TABLE IF NOT EXISTS evd_notes (
  id TEXT PRIMARY KEY, text TEXT NOT NULL, tags TEXT, about TEXT,
  pinned INTEGER NOT NULL DEFAULT 0, created_at TEXT NOT NULL, updated_at TEXT,
  archived_at TEXT, archived_reason TEXT, source TEXT);

CREATE TABLE IF NOT EXISTS evd_vendors (
  id TEXT PRIMARY KEY, name TEXT NOT NULL, trade TEXT, phone TEXT, area TEXT,
  last_used_on TEXT, rate_note TEXT, notes TEXT);

CREATE TABLE IF NOT EXISTS evd_requests (
  id TEXT PRIMARY KEY, vendor_id TEXT, vendor_name TEXT, problem TEXT NOT NULL,
  photo_paths TEXT, drafted_body TEXT, status TEXT NOT NULL DEFAULT 'drafted',
  created_at TEXT NOT NULL, message_id TEXT);

CREATE TABLE IF NOT EXISTS evd_visits (
  id TEXT PRIMARY KEY, vendor_id TEXT, vendor_name TEXT, when_at TEXT NOT NULL,
  note TEXT, created_at TEXT NOT NULL);

CREATE TABLE IF NOT EXISTS evd_renewals (
  id TEXT PRIMARY KEY, what TEXT NOT NULL, kind TEXT, with_party TEXT, reference TEXT,
  due_on TEXT NOT NULL, remind_days INTEGER NOT NULL DEFAULT 30, amount_paise INTEGER,
  notes TEXT, created_at TEXT NOT NULL);

CREATE TABLE IF NOT EXISTS evd_subscriptions (
  id TEXT PRIMARY KEY, service TEXT NOT NULL, amount_paise INTEGER NOT NULL, cycle TEXT NOT NULL,
  next_on TEXT, card_note TEXT, notes TEXT, status TEXT NOT NULL DEFAULT 'active',
  created_at TEXT NOT NULL);

CREATE TABLE IF NOT EXISTS evd_notices (
  id TEXT PRIMARY KEY, source TEXT NOT NULL, title TEXT NOT NULL, body TEXT,
  received_on TEXT NOT NULL, action_by TEXT, action TEXT,
  status TEXT NOT NULL DEFAULT 'open', created_at TEXT NOT NULL);

CREATE TABLE IF NOT EXISTS evd_deliveries (
  id TEXT PRIMARY KEY, item TEXT NOT NULL, vendor TEXT, tracking_no TEXT, carrier TEXT,
  ordered_on TEXT, expected_on TEXT, return_by TEXT, status TEXT NOT NULL DEFAULT 'in_transit',
  notes TEXT, created_at TEXT NOT NULL);

CREATE TABLE IF NOT EXISTS evd_list (
  id TEXT PRIMARY KEY, item TEXT NOT NULL, qty TEXT, cadence TEXT NOT NULL DEFAULT 'once',
  next_on TEXT, last_bought_on TEXT, status TEXT NOT NULL DEFAULT 'open', notes TEXT,
  created_at TEXT NOT NULL);

-- Education: the syllabus a subject is taught from, the papers already
-- sat, the exams ahead, and the work due before each one. The exam and its work are
-- also written into tim_events and tim_tasks, so the week plan shows them like any
-- other date without a second place to look.
CREATE TABLE IF NOT EXISTS edu_syllabus (
  id TEXT PRIMARY KEY, subject TEXT NOT NULL, class_name TEXT, title TEXT,
  source_path TEXT, body TEXT NOT NULL, topics TEXT, added_on TEXT NOT NULL, created_at TEXT NOT NULL);

CREATE TABLE IF NOT EXISTS edu_papers (
  id TEXT PRIMARY KEY, subject TEXT NOT NULL, class_name TEXT, year INTEGER, exam_on TEXT,
  title TEXT NOT NULL, source_path TEXT, body TEXT, topics TEXT, added_on TEXT NOT NULL, created_at TEXT NOT NULL);

CREATE TABLE IF NOT EXISTS edu_exams (
  id TEXT PRIMARY KEY, subject TEXT NOT NULL, class_name TEXT, title TEXT, on_date TEXT NOT NULL,
  start_time TEXT, duration_minutes INTEGER, event_id TEXT, created_at TEXT NOT NULL);

CREATE TABLE IF NOT EXISTS edu_marks (
  id TEXT PRIMARY KEY, subject TEXT NOT NULL, paper_id TEXT, title TEXT,
  scored REAL NOT NULL, out_of REAL NOT NULL, on_date TEXT NOT NULL, created_at TEXT NOT NULL);

CREATE TABLE IF NOT EXISTS edu_exam_work (
  id TEXT PRIMARY KEY, exam_id TEXT NOT NULL, task_id TEXT, what TEXT NOT NULL, due_on TEXT,
  created_at TEXT NOT NULL);

-- What was read out of each filed document, so a search hits the words inside the
-- file and not only its title.
CREATE TABLE IF NOT EXISTS evd_index (
  document_id TEXT PRIMARY KEY, indexed_at TEXT NOT NULL, method TEXT NOT NULL,
  chars INTEGER NOT NULL DEFAULT 0, keywords TEXT, excerpt TEXT, sha256 TEXT);

-- ---- time: the local calendar and task list -------------------------------
CREATE TABLE IF NOT EXISTS tim_events (
  id TEXT PRIMARY KEY, calendar_id TEXT NOT NULL DEFAULT 'local', summary TEXT NOT NULL,
  start_at TEXT NOT NULL, end_at TEXT NOT NULL, location TEXT, attendees TEXT,
  notes TEXT, created_at TEXT NOT NULL, source TEXT NOT NULL DEFAULT 'local', external_id TEXT);

-- A recurring block: the shape the owner asked for, and the events it wrote.
CREATE TABLE IF NOT EXISTS tim_blocks (
  id TEXT PRIMARY KEY, summary TEXT NOT NULL, kind TEXT, days_csv TEXT NOT NULL,
  start_time TEXT NOT NULL, end_time TEXT NOT NULL, weeks INTEGER NOT NULL DEFAULT 8,
  location TEXT, notes TEXT, created_at TEXT NOT NULL);

CREATE TABLE IF NOT EXISTS tim_tasks (
  id TEXT PRIMARY KEY, list_id TEXT NOT NULL DEFAULT 'local', title TEXT NOT NULL, notes TEXT,
  due_on TEXT, planned_on TEXT, done_at TEXT, created_at TEXT NOT NULL,
  source TEXT NOT NULL DEFAULT 'local', external_id TEXT, priority INTEGER NOT NULL DEFAULT 0);

CREATE TABLE IF NOT EXISTS auth_users (
  id TEXT PRIMARY KEY, username TEXT UNIQUE NOT NULL, password_hash TEXT NOT NULL,
  salt TEXT NOT NULL, display_name TEXT, created_at TEXT);

CREATE TABLE IF NOT EXISTS api_tokens (
  id TEXT PRIMARY KEY, user_id TEXT NOT NULL, label TEXT NOT NULL, token_hash TEXT UNIQUE NOT NULL,
  scopes TEXT NOT NULL, created_at TEXT NOT NULL, expires_at TEXT, last_used_at TEXT, revoked_at TEXT);

CREATE TABLE IF NOT EXISTS web_sessions (
  id TEXT PRIMARY KEY, user_id TEXT NOT NULL, created_at TEXT NOT NULL,
  expires_at TEXT NOT NULL, csrf TEXT NOT NULL, last_seen_at TEXT);

CREATE TABLE IF NOT EXISTS biz_form_fills (
  id TEXT PRIMARY KEY, form_name TEXT NOT NULL, fields_json TEXT, answers_json TEXT,
  missing_json TEXT, refused_json TEXT, text TEXT, filled_at TEXT NOT NULL, created_by TEXT);

CREATE TABLE IF NOT EXISTS biz_registrations (
  id TEXT PRIMARY KEY, event TEXT NOT NULL, person_name TEXT NOT NULL, phone TEXT, email TEXT,
  consent INTEGER NOT NULL DEFAULT 0, consent_text TEXT, form_name TEXT, answers_json TEXT,
  created_at TEXT NOT NULL, created_by TEXT);

CREATE TABLE IF NOT EXISTS conn_sources (
  key TEXT PRIMARY KEY, kind TEXT NOT NULL, label TEXT NOT NULL, config_json TEXT,
  last_sync_at TEXT, last_mode TEXT, last_result TEXT);

CREATE TABLE IF NOT EXISTS conn_runs (
  id TEXT PRIMARY KEY, source_key TEXT NOT NULL, entity TEXT NOT NULL, mode TEXT NOT NULL,
  started_at TEXT NOT NULL, created INTEGER NOT NULL DEFAULT 0, updated INTEGER NOT NULL DEFAULT 0,
  unchanged INTEGER NOT NULL DEFAULT 0, problems INTEGER NOT NULL DEFAULT 0, detail_json TEXT);

CREATE TABLE IF NOT EXISTS runner_log (
  id INTEGER PRIMARY KEY AUTOINCREMENT, ts TEXT NOT NULL, kind TEXT NOT NULL DEFAULT 'info', line TEXT NOT NULL);

CREATE TABLE IF NOT EXISTS rule_runs (
  id INTEGER PRIMARY KEY AUTOINCREMENT, rule_id TEXT NOT NULL, ran_at TEXT NOT NULL,
  outcome TEXT NOT NULL, detail TEXT, audit_id INTEGER);

-- ---- our own OAuth server: clients, single-use codes, hashed tokens ----
CREATE TABLE IF NOT EXISTS oauth_clients (
  client_id TEXT PRIMARY KEY, client_name TEXT NOT NULL, redirect_uris TEXT NOT NULL,
  created_at TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS oauth_codes (
  code_hash TEXT PRIMARY KEY, client_id TEXT NOT NULL, user_id TEXT NOT NULL, redirect_uri TEXT NOT NULL,
  code_challenge TEXT NOT NULL, created_at TEXT NOT NULL, expires_at TEXT NOT NULL, used_at TEXT);
CREATE TABLE IF NOT EXISTS oauth_tokens (
  token_hash TEXT PRIMARY KEY, kind TEXT NOT NULL, family TEXT NOT NULL, client_id TEXT NOT NULL,
  user_id TEXT NOT NULL, scope TEXT, created_at TEXT NOT NULL, expires_at TEXT NOT NULL,
  used_at TEXT, revoked_at TEXT);
CREATE INDEX IF NOT EXISTS oauth_tokens_family ON oauth_tokens(family);

-- ---- licences: one row per account per area, as docs/licensing.md describes ----
CREATE TABLE IF NOT EXISTS licence_rows (
  id TEXT PRIMARY KEY, account TEXT NOT NULL, area TEXT NOT NULL,
  status TEXT NOT NULL, price_paise INTEGER NOT NULL, started_at TEXT NOT NULL,
  renews_at TEXT, token TEXT, note TEXT, UNIQUE(account, area));
`;

// One book per account. A book is a SQLite file with its own dirty flag and its
// own version, so two buyers never share a row. Until a request names an
// account, the process runs on the book this build has always had, which keeps
// scripts, tests and a single-tenant run exactly as they were.
const DEFAULT_BOOK = '';
// The preview account whose book is the demo household. A real buyer's book is
// never seeded with it: someone else's shop is not a starting point.
export const DEMO_ACCOUNT = 'buyer-test';

const books = new Map();
const bookContext = new AsyncLocalStorage();

function bookKey(account) {
  const raw = String(account || '').trim();
  if (!raw) return DEFAULT_BOOK;
  // An account id becomes a file name, so anything that is not a letter, digit,
  // dash or underscore is folded rather than trusted as a path.
  return raw.replace(/[^A-Za-z0-9_-]/g, '_').slice(0, 80);
}

export function bookPathFor(account) {
  const key = bookKey(account);
  return key === DEFAULT_BOOK ? dbPath : resolve(dirname(dbPath), 'books', `${key}.db`);
}

export function bookFor(account) {
  const key = bookKey(account);
  const open = books.get(key);
  if (open) return open;
  const path = bookPathFor(account);
  mkdirSync(dirname(path), { recursive: true });
  const book = { key, path, db: new DatabaseSync(path), dirty: false, version: 0 };
  books.set(key, book);
  openSchema(book.db);
  return book;
}

// Run fn with this account's book as the current one. Everything inside that
// calls all/get/run reads and writes that book and no other.
export function withAccount(account, fn) {
  return bookContext.run(bookFor(account), fn);
}

export function currentBook() {
  return bookContext.getStore() || bookFor(null);
}

export function bookLabel() {
  const book = currentBook();
  const rel = relative(ROOT, book.path);
  return !rel || rel.startsWith('..') || isAbsolute(rel) ? book.path : rel;
}

export const db = new Proxy({}, {
  get(_t, prop) {
    const handle = currentBook().db;
    const value = handle[prop];
    return typeof value === 'function' ? value.bind(handle) : value;
  },
});

export function all(sql, ...params) { return currentBook().db.prepare(sql).all(...params); }
export function get(sql, ...params) { return currentBook().db.prepare(sql).get(...params); }

// Every write marks the book dirty. The hosted surface uses that to decide
// whether it has anything to persist; a read-only request uploads nothing.
export function run(sql, ...params) {
  const book = currentBook();
  const out = book.db.prepare(sql).run(...params);
  book.dirty = true;
  return out;
}
export const isDirty = () => currentBook().dirty;

// ---- durability ----------------------------------------------------------
// A book is one SQLite file. On a host with no writable disk it lives in /tmp,
// which survives nothing, so the file is snapshotted to Postgres, under that
// account's own key, and put back before a request that reads.

export const version = () => currentBook().version;
export const setVersion = (v) => { currentBook().version = Number(v) || 0; };

function openSchema(handle = currentBook().db) {
  handle.exec('PRAGMA journal_mode = WAL;');
  handle.exec('PRAGMA foreign_keys = ON;');
  handle.exec('PRAGMA busy_timeout = 5000;');
  handle.exec(SCHEMA);
  for (const ddl of [
    'ALTER TABLE biz_drafts ADD COLUMN payload_json TEXT',
    // Health rows learned to name whose they are, so a family's records can be
    // kept apart in one store instead of three.
    'ALTER TABLE hlt_records ADD COLUMN member_id TEXT',
    // A filed report keeps its bytes in the durable file store and the row keeps
    // the id. The copy inside the deployment is best-effort: on a hosted function
    // the code's own directory is read-only, and a filing that only worked on a
    // laptop would fail for every buyer.
    'ALTER TABLE hlt_records ADD COLUMN file_id TEXT',
    'ALTER TABLE evd_documents ADD COLUMN file_id TEXT',
    'ALTER TABLE hlt_medicines ADD COLUMN member_id TEXT',
    'ALTER TABLE hlt_appointments ADD COLUMN member_id TEXT',
    'ALTER TABLE hlt_followups ADD COLUMN member_id TEXT',
    'ALTER TABLE ppl_promises ADD COLUMN kept_on TEXT',
    // A bank row learns which invoice or bill it settled, so a statement can be
    // reconciled instead of re-read by eye.
    'ALTER TABLE fin_transactions ADD COLUMN matched_ref TEXT',
    'ALTER TABLE fin_transactions ADD COLUMN matched_kind TEXT',
    // An approval belongs to the account that raised it, not to the area its key
    // happened to name, so the owner's page can list all of them together.
    'ALTER TABLE gate_approvals ADD COLUMN account TEXT',
    // A bill that arrives as a photograph keeps the figures it was read with, so
    // the row can be checked against the paper later.
    'ALTER TABLE fin_bills ADD COLUMN gstin TEXT',
    'ALTER TABLE fin_bills ADD COLUMN bill_number TEXT',
    'ALTER TABLE fin_bills ADD COLUMN tax_paise INTEGER',
    'ALTER TABLE fin_bills ADD COLUMN file_id TEXT',
    'ALTER TABLE fin_bills ADD COLUMN qr_note TEXT',
    'ALTER TABLE fin_bills ADD COLUMN lines_json TEXT',
    'ALTER TABLE fin_bills ADD COLUMN math_note TEXT',
    // How a yes was given: on the signed-in page, or in a chat by the model's
    // report of what the person said.
    'ALTER TABLE gate_approvals ADD COLUMN decided_via TEXT',
    'ALTER TABLE gate_approvals ADD COLUMN decided_words TEXT',
    'ALTER TABLE gate_approvals ADD COLUMN claimed_by TEXT',
    // A GST invoice needs the buyer's own registration and place of supply, and
    // the shop's, to print a tax block at all.
    'ALTER TABLE biz_customers ADD COLUMN gstin TEXT',
    'ALTER TABLE biz_customers ADD COLUMN state TEXT',
    'ALTER TABLE biz_customers ADD COLUMN address TEXT',
    // The line that tells two made documents apart: how many rows it was built
    // from and what it adds up to.
    'ALTER TABLE made_by_agent ADD COLUMN detail TEXT',
    // A delivery names who it came from even when the book has never heard of
    // them, so the name lives on the move as well as in the supplier table.
    'ALTER TABLE biz_stock_moves ADD COLUMN supplier_name TEXT',
    // An invoice written off keeps why and when, next to the money it still says
    // was owed.
    'ALTER TABLE biz_invoices ADD COLUMN written_off_on TEXT',
    'ALTER TABLE biz_invoices ADD COLUMN written_off_reason TEXT',
    // Why an area is on an account, when no money changed hands: early access
    // before payments open is a grant, and the row has to say so.
    'ALTER TABLE licence_rows ADD COLUMN note TEXT',
    // A receipt is a numbered document a shop files, so a payment carries its own
    // serial the way an invoice does. Additive: a row written before this keeps a
    // NULL and goes on printing the id it always printed, because renumbering a
    // receipt already handed over would falsify it.
    'ALTER TABLE biz_payments ADD COLUMN receipt_number TEXT',
    // Two payments landing together must never print the same serial. The counter
    // runs inside the book's write lock; this index is the backstop that turns a
    // collision into a refused write rather than a duplicated number.
    'CREATE UNIQUE INDEX IF NOT EXISTS biz_payments_receipt_number ON biz_payments(receipt_number) WHERE receipt_number IS NOT NULL',
    // Removing a customer has to be undoable, or it is a trap rather than a
    // delete. The row stays with the day it was removed and leaves every list at
    // once; it can be put back for thirty days.
    'ALTER TABLE biz_customers ADD COLUMN deleted_at TEXT',
  ]) {
    try { handle.exec(ddl); } catch { /* already there */ }
  }
}

// Run fn with a book opened from a snapshot's bytes, in a throwaway directory, so
// a read never touches the connection a writer is using in the same process. The
// copy is thrown away: anything written inside it is not persisted, which is what
// makes this safe for a read.
export function withSnapshotBook(bytes, key, fn) {
  const dir = mkdtempSync(join(tmpdir(), 'sangati-read-'));
  const path = join(dir, 'book.db');
  writeFileSync(path, Buffer.isBuffer(bytes) ? bytes : Buffer.from(bytes));
  const book = { key: 'read:' + bookKey(key), path, db: new DatabaseSync(path), dirty: false, version: 0 };
  openSchema(book.db);
  return bookContext.run(book, async () => {
    try { return await fn(); } finally {
      try { book.db.close(); } catch { /* already closed */ }
      try { rmSync(dir, { recursive: true, force: true }); } catch { /* best effort */ }
    }
  });
}

// Replace the local book with a snapshot from the durable store.
export function reloadFrom(bytes) {
  const book = currentBook();
  const buf = Buffer.isBuffer(bytes) ? bytes : Buffer.from(bytes);
  try { book.db.close(); } catch { /* already closed */ }
  for (const suffix of ['', '-wal', '-shm']) {
    try { rmSync(book.path + suffix, { force: true }); } catch { /* not there */ }
  }
  writeFileSync(book.path, buf);
  book.db = new DatabaseSync(book.path);
  openSchema(book.db);
  book.dirty = false;
  return true;
}

// The bytes to persist, or null when nothing has been written since the last
// snapshot. The WAL is folded into the file first, so the snapshot is complete.
export function snapshot() {
  const book = currentBook();
  if (!book.dirty) return null;
  try { book.db.exec('PRAGMA wal_checkpoint(TRUNCATE);'); } catch { /* not in WAL mode */ }
  const buf = readFileSync(book.path);
  book.dirty = false;
  return buf;
}

// One call, one transaction. A handler that writes two rows writes both or
// neither, and a refusal in the middle of a write leaves the book as it was.
// A handler that calls tx() itself nests, and the nested call becomes a
// savepoint rather than a second BEGIN, which SQLite would refuse.
let txDepth = 0;

export function tx(fn) {
  const handle = currentBook().db;
  if (txDepth > 0) {
    const name = `sp_${txDepth}`;
    txDepth += 1;
    handle.exec(`SAVEPOINT ${name}`);
    try {
      const out = fn();
      handle.exec(`RELEASE ${name}`);
      return out;
    } catch (err) {
      try { handle.exec(`ROLLBACK TO ${name}`); handle.exec(`RELEASE ${name}`); } catch { /* already gone */ }
      throw err;
    } finally {
      txDepth -= 1;
    }
  }
  handle.exec('BEGIN');
  txDepth = 1;
  try {
    const out = fn();
    handle.exec('COMMIT');
    return out;
  } catch (err) {
    try { handle.exec('ROLLBACK'); } catch { /* already rolled back */ }
    throw err;
  } finally {
    txDepth = 0;
  }
}

// True while a transaction is open on this book. A handler that has to write
// across an await asks first, because a SQLite transaction cannot be held open
// across one safely.
export const inTx = () => txDepth > 0;

export function setting(key, fallback = null) {
  const row = get('SELECT value FROM settings WHERE key = ?', key);
  return row ? row.value : fallback;
}

export function setSetting(key, value) {
  run('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value', key, String(value));
}

export function newId(prefix) {
  const rand = Math.random().toString(16).slice(2, 10);
  return `${prefix}_${rand}`;
}

// Loaded on demand: the seed module writes through this file, so a static
// import would be circular.
// Every vertical seeds from the same fictional household: a kirana and stationery
// shop in Faridabad, its owner, his money, his people and his paperwork. One call
// so a fresh checkout has something true to read.
const SEEDS = [
  ['../verticals/business/seed.mjs', 'seedBusiness'],
  ['../verticals/finance/seed.mjs', 'seedFinance'],
  ['../verticals/people/seed.mjs', 'seedPeople'],
  ['../verticals/health/seed.mjs', 'seedHealth'],
  ['../verticals/everyday/seed.mjs', 'seedEveryday'],
  ['../verticals/time/seed.mjs', 'seedTime'],
];

export async function seedAll({ force = false } = {}) {
  if (setting('shop_name') && !force) return false;
  const out = {};
  for (const [path, fn] of SEEDS) {
    const mod = await import(path);
    out[fn] = mod[fn]();
  }
  return out;
}

// The demo household, filled out, so every read in the demo book has something
// to return. Idempotent, fixed ids, demo only.
export async function seedDemoExtrasIfDemo() {
  const book = currentBook();
  if (book.key !== DEFAULT_BOOK && book.key !== DEMO_ACCOUNT) return [];
  const mod = await import('./seed-demo-extras.mjs');
  return mod.seedDemoExtras();
}

export async function ensureSeeded() {
  // Only the demo book is seeded with the demo household. A buyer's book starts
  // empty: schema, and then their own rows.
  const book = currentBook();
  if (book.key !== DEFAULT_BOOK && book.key !== DEMO_ACCOUNT) return false;
  if (setting('shop_name')) { await seedDemoExtrasIfDemo(); return false; }
  await seedAll();
  await seedDemoExtrasIfDemo();
  return true;
}

export function tableCounts() {
  const t = (name) => get(`SELECT count(*) AS n FROM ${name}`)?.n ?? 0;
  return {
    customers: t('biz_customers'), invoices: t('biz_invoices'), stock: t('biz_stock'),
    drafts: t('biz_drafts'), outbox: t('biz_outbox'), approvals: t('gate_approvals'),
    audit: t('audit_log'), rules: t('rule_runs'),
  };
}
