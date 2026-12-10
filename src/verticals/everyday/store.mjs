// Everyday paperwork and the people who fix things: documents with expiry dates,
// bills read from a file the owner saved, vendors, repair requests and visits.

import { readFileSync } from 'node:fs';
import { all, get, newId, run } from '../../shared/db.mjs';
import { daysBetween, nowIso, ymd } from '../../shared/time.mjs';
import { fileInfo } from '../../shared/files.mjs';
import { resolve } from 'node:path';
import { ROOT } from '../../shared/db.mjs';
import { mkdirSync, copyFileSync } from 'node:fs';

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
  const raw = readFileSync(filePath, 'utf8');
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
