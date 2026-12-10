// Everyday paperwork and the people who fix things: documents with expiry dates,
// bills read from a file the owner saved, vendors, repair requests and visits.

import { readFileSync } from 'node:fs';
import { all, get, newId, run } from '../../shared/db.mjs';
import { daysBetween, nowIso, ymd } from '../../shared/time.mjs';
import { fileInfo } from '../../shared/files.mjs';
import { resolve } from 'node:path';
import { ROOT } from '../../shared/db.mjs';
import { mkdirSync, copyFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';

export const SOURCE = {
  documents: 'sangati.everyday.store: evd_documents + data/documents/ (SQLite and files on this machine)',
  vendors: 'sangati.everyday.store: evd_vendors (SQLite, the owner\'s own list of people who fix things)',
  requests: 'sangati.everyday.store: evd_requests (SQLite)',
  visits: 'sangati.everyday.store: evd_visits (SQLite)',
};

export function documents({ query = null, limit = 50 } = {}) {
  const rows = all("SELECT * FROM evd_documents ORDER BY COALESCE(expires_on, '9999-12-31') ASC LIMIT ?", limit);
  if (!query) return rows;
  const q = String(query).toLowerCase();
  return rows.filter((d) => [d.title, d.kind, d.tags, d.notes].filter(Boolean).join(' ').toLowerCase().includes(q));
}

export function expiringSoon({ days = 30 } = {}) {
  return all('SELECT * FROM evd_documents WHERE expires_on IS NOT NULL ORDER BY expires_on ASC')
    .map((d) => ({ ...d, days_away: -daysBetween(d.expires_on) }))
    .filter((d) => d.days_away <= days);
}

export function fileDocument({ title, kind = null, fromPath = null, expiresOn = null, tags = null, notes = null }) {
  if (!String(title || '').trim()) throw new Error('A document needs a title.');
  const id = newId('doc');
  let storedPath = null;
  let sha = null;
  if (fromPath) {
    const info = fileInfo(fromPath);
    const dir = resolve(ROOT, 'data/documents');
    mkdirSync(dir, { recursive: true });
    const target = resolve(dir, `${info.sha256.slice(0, 8)}-${info.name}`);
    copyFileSync(info.path, target);
    storedPath = `data/documents/${info.sha256.slice(0, 8)}-${info.name}`;
    sha = info.sha256;
  }
  run('INSERT INTO evd_documents (id, title, kind, file_path, sha256, expires_on, tags, filed_at, notes) VALUES (?,?,?,?,?,?,?,?,?)',
    id, title, kind, storedPath, sha, expiresOn, tags, nowIso(), notes);
  return get('SELECT * FROM evd_documents WHERE id = ?', id);
}

export function vendors({ trade = null, area = null } = {}) {
  let rows = all('SELECT * FROM evd_vendors ORDER BY last_used_on DESC');
  if (trade) rows = rows.filter((v) => String(v.trade || '').toLowerCase().includes(String(trade).toLowerCase()));
  if (area) rows = rows.filter((v) => String(v.area || '').toLowerCase().includes(String(area).toLowerCase()));
  return rows;
}

export function vendorById(idOrName) {
  return get('SELECT * FROM evd_vendors WHERE id = ? OR lower(name) = lower(?)', String(idOrName || ''), String(idOrName || '')) || null;
}

export function addVendor({ name, trade, phone = null, area = null, rateNote = null, notes = null }) {
  const id = newId('ven');
  run('INSERT INTO evd_vendors (id, name, trade, phone, area, last_used_on, rate_note, notes) VALUES (?,?,?,?,?,?,?,?)',
    id, name, trade, phone, area, null, rateNote, notes);
  return get('SELECT * FROM evd_vendors WHERE id = ?', id);
}

export function saveRequest({ vendorId = null, vendorName, problem, photoPaths = [], draftedBody, status = 'drafted' }) {
  const id = newId('req');
  run('INSERT INTO evd_requests (id, vendor_id, vendor_name, problem, photo_paths, drafted_body, status, created_at, message_id) VALUES (?,?,?,?,?,?,?,?,?)',
    id, vendorId, vendorName, problem, (photoPaths || []).join(','), draftedBody, status, nowIso(), null);
  return get('SELECT * FROM evd_requests WHERE id = ?', id);
}

export function requests({ status = null, limit = 20 } = {}) {
  const rows = status
    ? all('SELECT * FROM evd_requests WHERE status = ? ORDER BY created_at DESC LIMIT ?', status, limit)
    : all('SELECT * FROM evd_requests ORDER BY created_at DESC LIMIT ?', limit);
  return rows;
}

export function requestById(id) { return get('SELECT * FROM evd_requests WHERE id = ?', id); }

export function markRequestSent({ id, messageId = null }) {
  run("UPDATE evd_requests SET status = 'sent', message_id = ? WHERE id = ?", messageId, id);
  return requestById(id);
}

export function addVisit({ vendorId = null, vendorName, whenAt, note = null }) {
  const id = newId('vis');
  run('INSERT INTO evd_visits (id, vendor_id, vendor_name, when_at, note, created_at) VALUES (?,?,?,?,?,?)',
    id, vendorId, vendorName, whenAt, note, nowIso());
  if (vendorId) run('UPDATE evd_vendors SET last_used_on = ? WHERE id = ?', String(whenAt).slice(0, 10), vendorId);
  return get('SELECT * FROM evd_visits WHERE id = ?', id);
}

export function visits({ limit = 20 } = {}) {
  return all('SELECT * FROM evd_visits ORDER BY when_at DESC LIMIT ?', limit);
}

// Reading a bill from a file. Text and CSV only: a photograph needs OCR, and a PDF
// needs a text extractor, neither of which is in this build. The parser refuses to
// guess an amount, and says which lines it could not read.
export function parseBillFile({ filePath }) {
  const raw = readDocumentText(filePath);
  const text = raw.replace(/\r/g, '');
  const lines = text.split('\n').map((l) => l.trim()).filter(Boolean);
  const amountMatch = /(?:total|amount|net payable|grand total)\s*[:\-]?\s*(?:rs\.?|inr|₹)?\s*([\d,]+(?:\.\d{1,2})?)/i.exec(text);
  const dueMatch = /(?:due|pay by|due date)\s*[:\-]?\s*(\d{4}-\d{2}-\d{2}|\d{1,2}[/-]\d{1,2}[/-]\d{4})/i.exec(text);
  const issuedMatch = /(?:date|bill date|invoice date)\s*[:\-]?\s*(\d{4}-\d{2}-\d{2}|\d{1,2}[/-]\d{1,2}[/-]\d{4})/i.exec(text);
  const vendorLine = /(?:from|vendor|biller|supplier)\s*[:\-]\s*(.+)/i.exec(text);
  const vendor = vendorLine ? vendorLine[1].trim() : (lines[0] || null);
  const normalize = (s) => {
    const m = /^(\d{1,2})[/-](\d{1,2})[/-](\d{4})$/.exec(s);
    return m ? `${m[3]}-${m[2].padStart(2, '0')}-${m[1].padStart(2, '0')}` : s;
  };
  return {
    vendor,
    amount_paise: amountMatch ? Math.round(Number(amountMatch[1].replace(/,/g, '')) * 100) : null,
    due_on: dueMatch ? normalize(dueMatch[1]) : null,
    issued_on: issuedMatch ? normalize(issuedMatch[1]) : null,
    lines_read: lines.length,
    text_preview: lines.slice(0, 6),
  };
}

// ---- reading the text out of a filed document ------------------------------
//
// Text and CSV are read directly. A PDF goes through pdftotext when it is on the
// machine; when it is not, this says so instead of returning nothing.
export function readDocumentText(filePath) {
  const lower = String(filePath).toLowerCase();
  if (lower.endsWith('.pdf')) {
    const out = spawnSync('pdftotext', [filePath, '-'], { encoding: 'utf8' });
    if (out.error || out.status !== 0) {
      throw new Error('This is a PDF and pdftotext is not available here, so its text was not read. Install poppler-utils, or save the bill as text.');
    }
    return out.stdout;
  }
  if (/\.(xlsx|xls|png|jpe?g|heic)$/.test(lower)) {
    throw new Error(`${lower.split('.').pop()} needs an extractor this build does not carry. Save it as text, CSV or PDF.`);
  }
  return readFileSync(filePath, 'utf8');
}

const STOP = new Set(['the', 'and', 'for', 'with', 'from', 'this', 'that', 'have', 'has', 'are', 'was', 'were', 'not', 'you', 'your', 'all', 'any', 'can', 'will', 'shall', 'may', 'per', 'our', 'its', 'their', 'been', 'into', 'over', 'under', 'such', 'than', 'then', 'them', 'they', 'there', 'here', 'when', 'which', 'who', 'what', 'how']);

function keywordsOf(text, limit = 12) {
  const counts = new Map();
  for (const w of String(text).toLowerCase().match(/[a-z][a-z0-9]{3,}/g) || []) {
    if (STOP.has(w)) continue;
    counts.set(w, (counts.get(w) || 0) + 1);
  }
  return [...counts.entries()].sort((a, b) => b[1] - a[1]).slice(0, limit).map(([w]) => w);
}

// Index one document: read its file, keep the words, the keywords and a short
// excerpt. A document with no file on disk is reported as such, never skipped
// silently.
export function indexDocument({ documentId }) {
  const doc = get('SELECT * FROM evd_documents WHERE id = ?', documentId);
  if (!doc) throw new Error(`No document ${documentId}.`);
  if (!doc.file_path) return { document_id: doc.id, title: doc.title, indexed: false, reason: 'no file is stored with this document, only its record' };
  const path = resolve(ROOT, doc.file_path);
  let text;
  try { text = readDocumentText(path); }
  catch (err) { return { document_id: doc.id, title: doc.title, indexed: false, reason: err.message }; }
  const clean = String(text).replace(/\s+/g, ' ').trim();
  const keywords = keywordsOf(clean);
  run(`INSERT INTO evd_index (document_id, indexed_at, method, chars, keywords, excerpt, sha256) VALUES (?,?,?,?,?,?,?)
       ON CONFLICT(document_id) DO UPDATE SET indexed_at=excluded.indexed_at, method=excluded.method,
       chars=excluded.chars, keywords=excluded.keywords, excerpt=excluded.excerpt, sha256=excluded.sha256`,
    doc.id, nowIso(), String(doc.file_path).toLowerCase().endsWith('.pdf') ? 'pdftotext' : 'plain text',
    clean.length, keywords.join(' '), clean.slice(0, 600), doc.sha256);
  return { document_id: doc.id, title: doc.title, indexed: true, chars: clean.length, keywords };
}

export function indexAll() {
  const docs = all('SELECT * FROM evd_documents ORDER BY filed_at DESC');
  const out = { indexed: [], no_file: [], unreadable: [] };
  for (const d of docs) {
    const r = indexDocument({ documentId: d.id });
    if (r.indexed) out.indexed.push(r);
    else if (/no file is stored/.test(r.reason)) out.no_file.push({ document_id: d.id, title: d.title });
    else out.unreadable.push({ document_id: d.id, title: d.title, reason: r.reason });
  }
  return out;
}

export function indexRows() {
  return all('SELECT * FROM evd_index ORDER BY indexed_at DESC');
}

// A search over the words inside the files, not only their titles.
export function searchIndex(query, { limit = 20 } = {}) {
  const q = String(query || '').toLowerCase();
  if (!q) return [];
  return all('SELECT * FROM evd_index ORDER BY indexed_at DESC')
    .filter((r) => `${r.keywords || ''} ${r.excerpt || ''}`.toLowerCase().includes(q))
    .slice(0, limit);
}

// Requests that went out and heard nothing back: the vendor-silent case.
export function silentRequests({ days = 2 } = {}) {
  const sent = all("SELECT * FROM evd_requests WHERE status = 'sent' ORDER BY created_at ASC");
  return sent.map((r) => ({ ...r, days_waiting: daysBetween(String(r.created_at).slice(0, 10)) }))
    .filter((r) => r.days_waiting >= days);
}

// The requests with the visits that followed them, so a page can show what
// happened after a request without a second query.
export function requestHistory({ limit = 20 } = {}) {
  return requests({ limit }).map((r) => ({
    ...r,
    visits: all('SELECT * FROM evd_visits WHERE vendor_id = ? AND when_at >= ?', r.vendor_id || '', String(r.created_at).slice(0, 10)),
  }));
}
