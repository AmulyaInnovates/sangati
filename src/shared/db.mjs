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
import { mkdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { nowIso } from './time.mjs';

// Paths are anchored to the repo, not to the working directory, because an MCP
// client spawns these servers from wherever it happens to be.
export const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const DEFAULT_DB = resolve(ROOT, 'data/sangati.db');
export const dbPath = resolve(process.env.SANGATI_DB || DEFAULT_DB);

mkdirSync(dirname(dbPath), { recursive: true });

const SCHEMA = `
CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);

CREATE TABLE IF NOT EXISTS biz_customers (
  id TEXT PRIMARY KEY, name TEXT NOT NULL, phone TEXT, language TEXT DEFAULT 'en',
  kind TEXT, notes TEXT, created_at TEXT);

CREATE TABLE IF NOT EXISTS biz_invoices (
  id TEXT PRIMARY KEY, number TEXT UNIQUE NOT NULL, customer_id TEXT NOT NULL,
  description TEXT, issued_on TEXT NOT NULL, due_on TEXT NOT NULL,
  amount_paise INTEGER NOT NULL, paid_paise INTEGER NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'open');

CREATE TABLE IF NOT EXISTS biz_payments (
  id TEXT PRIMARY KEY, invoice_id TEXT NOT NULL, paid_on TEXT NOT NULL,
  amount_paise INTEGER NOT NULL, mode TEXT);

CREATE TABLE IF NOT EXISTS biz_suppliers (
  id TEXT PRIMARY KEY, name TEXT NOT NULL, phone TEXT, notes TEXT);

CREATE TABLE IF NOT EXISTS biz_stock (
  id TEXT PRIMARY KEY, sku TEXT UNIQUE NOT NULL, name TEXT NOT NULL, unit TEXT,
  qty REAL NOT NULL, reorder_point REAL NOT NULL, cost_paise INTEGER,
  supplier_id TEXT);

CREATE TABLE IF NOT EXISTS biz_supplier_rates (
  supplier_id TEXT NOT NULL, sku TEXT NOT NULL, rate_paise INTEGER NOT NULL,
  quoted_on TEXT, PRIMARY KEY (supplier_id, sku));

CREATE TABLE IF NOT EXISTS biz_enquiries (
  id TEXT PRIMARY KEY, customer_id TEXT, customer_name TEXT, message TEXT,
  source TEXT, created_at TEXT, reply_draft TEXT, status TEXT);

CREATE TABLE IF NOT EXISTS biz_drafts (
  id TEXT PRIMARY KEY, kind TEXT NOT NULL, invoice_id TEXT, customer_id TEXT,
  channel TEXT, to_handle TEXT, language TEXT, body TEXT NOT NULL,
  created_at TEXT NOT NULL, created_by TEXT, status TEXT DEFAULT 'draft');

CREATE TABLE IF NOT EXISTS biz_outbox (
  id TEXT PRIMARY KEY, draft_id TEXT, channel TEXT, to_handle TEXT, body TEXT,
  payload_json TEXT, transport TEXT, status TEXT, created_at TEXT,
  delivered_at TEXT, approval_id TEXT);

CREATE TABLE IF NOT EXISTS gate_approvals (
  id TEXT PRIMARY KEY, vertical TEXT NOT NULL, tool TEXT NOT NULL,
  action TEXT NOT NULL, recipient TEXT, channel TEXT, words TEXT,
  payload_json TEXT, binding TEXT NOT NULL, created_at TEXT NOT NULL,
  expires_at TEXT NOT NULL, status TEXT NOT NULL, decided_at TEXT,
  decided_by TEXT, decided_note TEXT, used_at TEXT, standing_rule_id TEXT,
  result_json TEXT);

CREATE TABLE IF NOT EXISTS gate_standing_rules (
  id TEXT PRIMARY KEY, vertical TEXT NOT NULL, action TEXT NOT NULL,
  recipient TEXT, channel TEXT, limit_paise INTEGER, expires_at TEXT NOT NULL,
  created_at TEXT NOT NULL, created_by TEXT, revoked_at TEXT, note TEXT);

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

CREATE TABLE IF NOT EXISTS auth_users (
  id TEXT PRIMARY KEY, username TEXT UNIQUE NOT NULL, password_hash TEXT NOT NULL,
  salt TEXT NOT NULL, display_name TEXT, created_at TEXT);

CREATE TABLE IF NOT EXISTS web_sessions (
  id TEXT PRIMARY KEY, user_id TEXT NOT NULL, created_at TEXT NOT NULL,
  expires_at TEXT NOT NULL, csrf TEXT NOT NULL, last_seen_at TEXT);

CREATE TABLE IF NOT EXISTS rule_runs (
  id INTEGER PRIMARY KEY AUTOINCREMENT, rule_id TEXT NOT NULL, ran_at TEXT NOT NULL,
  outcome TEXT NOT NULL, detail TEXT, audit_id INTEGER);
`;

const db = new DatabaseSync(dbPath);
db.exec('PRAGMA journal_mode = WAL;');
db.exec('PRAGMA foreign_keys = ON;');
db.exec(SCHEMA);

export { db };

export function all(sql, ...params) { return db.prepare(sql).all(...params); }
export function get(sql, ...params) { return db.prepare(sql).get(...params); }
export function run(sql, ...params) { return db.prepare(sql).run(...params); }

export function tx(fn) {
  db.exec('BEGIN');
  try {
    const out = fn();
    db.exec('COMMIT');
    return out;
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }
}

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
export async function ensureSeeded() {
  if (setting('shop_name')) return false;
  const { seedBusiness } = await import('../verticals/business/seed.mjs');
  seedBusiness();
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

export function dbStamp() { return nowIso(); }
