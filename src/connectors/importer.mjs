// The connector contract.
//
// A shop's books already live somewhere: Vyapar, Khatabook, Tally, a sheet. This
// module is the one door they come through. Every source is reduced to the same
// five things, and every tool reads only our own store afterwards:
//
//   customers  name, phone, language, kind, notes
//   invoices   number, customer, issued_on, due_on, amount, paid, description
//   payments   invoice_number, paid_on, amount, mode
//   stock      sku, name, unit, qty, reorder_point, cost, supplier
//   suppliers  name, phone, notes
//
// The rules the contract keeps, because a wrong book is worse than no book:
//
//   dry run first    a dry run computes the whole diff and writes nothing to the
//                    shop's tables. It does record that it ran.
//   idempotent       invoices key on number plus customer, customers on name,
//                    stock on sku. A second sync of the same file creates nothing.
//   no invented rows a missing required column is a problem, reported with the
//                    row number and the column name. It is never filled in.
//   every run says so  each run writes a conn_runs row, and every read that
//                    follows reports the source and the time of its last sync.

import { readFileSync } from 'node:fs';
import { basename, resolve } from 'node:path';
import { all, get, newId, run, tx, ROOT } from '../shared/db.mjs';
import { findColumn, parseAmount, parseCsv, parseDate } from '../shared/csv.mjs';
import { nowIso } from '../shared/time.mjs';
import * as audit from '../shared/audit.mjs';
import { readXlsx } from './xlsx.mjs';

export const ENTITIES = {
  customers: {
    key: ['name'],
    required: ['name'],
    optional: ['phone', 'language', 'kind', 'notes'],
    says: 'one customer per row',
  },
  invoices: {
    key: ['number', 'customer'],
    required: ['number', 'customer', 'amount'],
    optional: ['issued_on', 'due_on', 'paid', 'description'],
    says: 'one invoice per row; the customer must already exist or be imported first',
  },
  payments: {
    key: ['invoice_number', 'paid_on', 'amount'],
    required: ['invoice_number', 'paid_on', 'amount'],
    optional: ['mode', 'customer'],
    says: 'one receipt per row, matched to an invoice number',
  },
  stock: {
    key: ['sku'],
    required: ['sku', 'name', 'qty'],
    optional: ['unit', 'reorder_point', 'cost', 'supplier'],
    says: 'one item per row, keyed on sku',
  },
  suppliers: {
    key: ['name'],
    required: ['name'],
    optional: ['phone', 'notes'],
    says: 'one supplier per row',
  },
};

const MONEY = new Set(['amount', 'paid', 'cost']);
const DATES = new Set(['issued_on', 'due_on', 'paid_on']);
const COUNTS = new Set(['qty', 'reorder_point']);

export function loadRows(file) {
  const path = resolve(file);
  const buf = readFileSync(path);
  if (/\.xlsx$/i.test(path)) return { rows: readXlsx(buf), file: path, kind: 'xlsx' };
  if (/\.csv$/i.test(path)) return { rows: parseCsv(buf.toString('utf8')), file: path, kind: 'csv' };
  throw new Error(`Cannot read ${basename(path)}: the importer reads .csv and .xlsx. A Tally XML export goes through its own path (see docs/connectors.md).`);
}

// A mapping names, for each normalised field, the source columns that could hold
// it. The first one present in the file's header wins, so one mapping file covers
// the several spellings the same exporter uses across versions.
export function mapRows(rows, mapping, entity) {
  const spec = ENTITIES[entity];
  if (!spec) throw new Error(`Unknown entity "${entity}". Try: ${Object.keys(ENTITIES).join(', ')}.`);
  if (!rows.length) return { records: [], problems: [{ row: 0, field: null, reason: 'The file has no rows at all.' }], header: [] };
  const header = rows[0].map((h) => String(h ?? '').trim());
  const idx = {};
  const missing = [];
  for (const field of [...spec.required, ...spec.optional]) {
    const names = mapping.columns?.[field];
    if (!names) { if (spec.required.includes(field)) missing.push(field); continue; }
    const at = findColumn(header, Array.isArray(names) ? names : [names]);
    if (at === -1) { if (spec.required.includes(field)) missing.push(`${field} (no column matching ${[].concat(names).join(' / ')})`); continue; }
    idx[field] = at;
  }
  if (missing.length) {
    return { records: [], header, problems: [{ row: 0, field: null, reason: `The file cannot be mapped: ${missing.join('; ')}. Nothing was read, and nothing was guessed.` }] };
  }

  const records = [];
  const problems = [];
  rows.slice(1).forEach((cells, i) => {
    const rowNo = i + 2; // 1-based, and row 1 is the header
    const rec = {};
    let bad = null;
    for (const field of [...spec.required, ...spec.optional]) {
      if (idx[field] === undefined) continue;
      const raw = String(cells[idx[field]] ?? '').trim();
      if (!raw) {
        if (spec.required.includes(field)) bad = bad || { row: rowNo, field, reason: 'required column is empty in this row' };
        continue;
      }
      if (MONEY.has(field)) {
        const n = parseAmount(raw);
        if (n === null) { bad = bad || { row: rowNo, field, reason: `"${raw}" is not an amount`, value: raw }; continue; }
        rec[field] = Math.round(n * 100);
      } else if (DATES.has(field)) {
        const d = parseDate(raw);
        if (!d) { bad = bad || { row: rowNo, field, reason: `"${raw}" is not a date this reader trusts (YYYY-MM-DD or DD/MM/YYYY)`, value: raw }; continue; }
        rec[field] = d;
      } else if (COUNTS.has(field)) {
        const n = Number(String(raw).replace(/[,\s]/g, ''));
        if (!Number.isFinite(n)) { bad = bad || { row: rowNo, field, reason: `"${raw}" is not a number`, value: raw }; continue; }
        rec[field] = n;
      } else {
        rec[field] = raw;
      }
    }
    if (bad) { problems.push(bad); return; }
    rec._row = rowNo;
    records.push(rec);
  });
  return { records, problems, header };
}

function findCustomer(name) {
  return get('SELECT * FROM biz_customers WHERE lower(name) = lower(?)', String(name || '').trim());
}

// The diff is the whole contract in one function: what would be created, what
// would change, what is already the same, and what cannot be read.
export function diffRecords(entity, records) {
  const create = [];
  const update = [];
  const unchanged = [];
  const problems = [];
  for (const rec of records) {
    if (entity === 'customers') {
      const existing = findCustomer(rec.name);
      if (!existing) { create.push(rec); continue; }
      const changed = ['phone', 'language', 'kind', 'notes'].filter((f) => rec[f] !== undefined && String(rec[f]) !== String(existing[f] ?? ''));
      if (changed.length) update.push({ ...rec, _id: existing.id, _changes: changed });
      else unchanged.push(rec);
    } else if (entity === 'suppliers') {
      const existing = get('SELECT * FROM biz_suppliers WHERE lower(name) = lower(?)', rec.name);
      if (!existing) { create.push(rec); continue; }
      const changed = ['phone', 'notes'].filter((f) => rec[f] !== undefined && String(rec[f]) !== String(existing[f] ?? ''));
      if (changed.length) update.push({ ...rec, _id: existing.id, _changes: changed });
      else unchanged.push(rec);
    } else if (entity === 'invoices') {
      const customer = findCustomer(rec.customer);
      if (!customer) {
        problems.push({ row: rec._row, field: 'customer', reason: `no customer named "${rec.customer}". Import the customers first; this row is not invented.` });
        continue;
      }
      const existing = get('SELECT * FROM biz_invoices WHERE number = ?', rec.number);
      if (!existing) { create.push({ ...rec, _customer_id: customer.id }); continue; }
      if (existing.customer_id !== customer.id) {
        problems.push({ row: rec._row, field: 'number', reason: `invoice ${rec.number} already exists for another customer. Not overwritten.` });
        continue;
      }
      const paid = rec.paid ?? 0;
      const changed = [];
      if (rec.amount !== undefined && rec.amount !== existing.amount_paise) changed.push('amount');
      if (paid !== existing.paid_paise) changed.push('paid');
      if (rec.due_on && rec.due_on !== existing.due_on) changed.push('due_on');
      if (changed.length) update.push({ ...rec, _id: existing.id, _customer_id: customer.id, _changes: changed });
      else unchanged.push(rec);
    } else if (entity === 'payments') {
      const inv = get('SELECT * FROM biz_invoices WHERE number = ?', rec.invoice_number);
      if (!inv) {
        problems.push({ row: rec._row, field: 'invoice_number', reason: `no invoice ${rec.invoice_number}. Import the invoices first.` });
        continue;
      }
      const existing = get('SELECT * FROM biz_payments WHERE invoice_id = ? AND paid_on = ? AND amount_paise = ?', inv.id, rec.paid_on, rec.amount);
      if (existing) { unchanged.push(rec); continue; }
      create.push({ ...rec, _invoice_id: inv.id });
    } else if (entity === 'stock') {
      const existing = get('SELECT * FROM biz_stock WHERE sku = ?', rec.sku);
      if (!existing) { create.push(rec); continue; }
      const changed = [];
      if (rec.qty !== undefined && Number(rec.qty) !== Number(existing.qty)) changed.push('qty');
      if (rec.name && rec.name !== existing.name) changed.push('name');
      if (rec.reorder_point !== undefined && Number(rec.reorder_point) !== Number(existing.reorder_point)) changed.push('reorder_point');
      if (rec.cost !== undefined && Number(rec.cost) !== Number(existing.cost_paise)) changed.push('cost');
      if (changed.length) update.push({ ...rec, _id: existing.id, _changes: changed });
      else unchanged.push(rec);
    }
  }
  return { create, update, unchanged, problems };
}

function writeRecords(entity, diff) {
  tx(() => {
    for (const rec of diff.create) {
      if (entity === 'customers') {
        run('INSERT INTO biz_customers (id, name, phone, language, kind, notes, created_at) VALUES (?,?,?,?,?,?,?)',
          newId('c'), rec.name, rec.phone || null, rec.language || 'en', rec.kind || 'imported', rec.notes || null, nowIso());
      } else if (entity === 'suppliers') {
        run('INSERT INTO biz_suppliers (id, name, phone, notes) VALUES (?,?,?,?)',
          newId('s'), rec.name, rec.phone || null, rec.notes || null);
      } else if (entity === 'invoices') {
        const paid = rec.paid ?? 0;
        const status = paid >= rec.amount ? 'paid' : paid > 0 ? 'part_paid' : 'open';
        run('INSERT INTO biz_invoices (id, number, customer_id, description, issued_on, due_on, amount_paise, paid_paise, status) VALUES (?,?,?,?,?,?,?,?,?)',
          newId('i'), rec.number, rec._customer_id, rec.description || null,
          rec.issued_on || rec.due_on || nowIso().slice(0, 10), rec.due_on || rec.issued_on || nowIso().slice(0, 10),
          rec.amount, paid, status);
      } else if (entity === 'payments') {
        run('INSERT INTO biz_payments (id, invoice_id, paid_on, amount_paise, mode) VALUES (?,?,?,?,?)',
          newId('p'), rec._invoice_id, rec.paid_on, rec.amount, rec.mode || 'imported');
      } else if (entity === 'stock') {
        run('INSERT INTO biz_stock (id, sku, name, unit, qty, reorder_point, cost_paise, supplier_id) VALUES (?,?,?,?,?,?,?,NULL)',
          newId('st'), rec.sku, rec.name, rec.unit || 'piece', rec.qty, rec.reorder_point ?? 0, rec.cost ?? null);
      }
    }
    for (const rec of diff.update) {
      if (entity === 'customers') {
        run('UPDATE biz_customers SET phone = COALESCE(?, phone), language = COALESCE(?, language), kind = COALESCE(?, kind), notes = COALESCE(?, notes) WHERE id = ?',
          rec.phone ?? null, rec.language ?? null, rec.kind ?? null, rec.notes ?? null, rec._id);
      } else if (entity === 'suppliers') {
        run('UPDATE biz_suppliers SET phone = COALESCE(?, phone), notes = COALESCE(?, notes) WHERE id = ?', rec.phone ?? null, rec.notes ?? null, rec._id);
      } else if (entity === 'invoices') {
        const paid = rec.paid ?? 0;
        const status = paid >= rec.amount ? 'paid' : paid > 0 ? 'part_paid' : 'open';
        run('UPDATE biz_invoices SET amount_paise = ?, paid_paise = ?, status = ?, due_on = COALESCE(?, due_on) WHERE id = ?',
          rec.amount, paid, status, rec.due_on ?? null, rec._id);
      } else if (entity === 'stock') {
        run('UPDATE biz_stock SET name = COALESCE(?, name), qty = ?, reorder_point = ?, cost_paise = COALESCE(?, cost_paise) WHERE id = ?',
          rec.name ?? null, rec.qty, rec.reorder_point ?? 0, rec.cost ?? null, rec._id);
      }
    }
  });
}

function touchSource({ sourceKey, label, kind, file, mode, result }) {
  const existing = get('SELECT * FROM conn_sources WHERE key = ?', sourceKey);
  const stamp = nowIso();
  if (existing) {
    run('UPDATE conn_sources SET label = ?, kind = ?, last_sync_at = ?, last_mode = ?, last_result = ? WHERE key = ?',
      label || existing.label, kind || existing.kind, mode === 'commit' ? stamp : existing.last_sync_at, mode, JSON.stringify(result), sourceKey);
  } else {
    run('INSERT INTO conn_sources (key, kind, label, config_json, last_sync_at, last_mode, last_result) VALUES (?,?,?,?,?,?,?)',
      sourceKey, kind || 'file', label || sourceKey, JSON.stringify({ file: file || null }), mode === 'commit' ? stamp : null, mode, JSON.stringify(result));
  }
  return get('SELECT * FROM conn_sources WHERE key = ?', sourceKey);
}

export function runImport({ sourceKey, sourceLabel = null, kind = 'file', entity, mapping, file = null, rows = null, mode = 'dry' }) {
  const started = nowIso();
  const loaded = rows ? { rows, file, kind: kind === 'sheet' ? 'sheet' : 'rows' } : loadRows(file);
  const mapped = mapRows(loaded.rows, mapping, entity);
  const diff = mapped.problems.length && !mapped.records.length
    ? { create: [], update: [], unchanged: [], problems: [] }
    : diffRecords(entity, mapped.records);
  const problems = [...mapped.problems, ...diff.problems];
  const would = { create: diff.create.length, update: diff.update.length, unchanged: diff.unchanged.length };

  // A row that cannot be read never blocks the rows that can. It is reported and
  // skipped, and `ok` stays false so the caller knows the file was not clean.
  if (mode === 'commit') writeRecords(entity, diff);

  const syncAt = nowIso();
  const result = {
    source: { key: sourceKey, label: sourceLabel || sourceKey, kind: loaded.kind, file: loaded.file ? basename(loaded.file) : null },
    entity, mode, started_at: started, sync_at: syncAt,
    rows_read: Math.max(0, mapped.rows ? mapped.rows.length - 1 : loaded.rows.length - 1),
    would,
    committed: mode === 'commit' ? would : null,
    problems,
    preview: [...diff.create.map((r) => ({ action: 'create', key: keyOf(entity, r), fields: pick(entity, r) })),
      ...diff.update.map((r) => ({ action: 'update', key: keyOf(entity, r), changes: r._changes, fields: pick(entity, r) })),
      ...diff.unchanged.map((r) => ({ action: 'unchanged', key: keyOf(entity, r) }))].slice(0, 200),
  };

  const source = touchSource({ sourceKey, label: sourceLabel, kind: loaded.kind, file: loaded.file, mode, result: { mode, entity, would, problems: problems.length, at: syncAt } });
  const runId = newId('imp');
  run('INSERT INTO conn_runs (id, source_key, entity, mode, started_at, created, updated, unchanged, problems, detail_json) VALUES (?,?,?,?,?,?,?,?,?,?)',
    runId, sourceKey, entity, mode, started, would.create, would.update, would.unchanged, problems.length, JSON.stringify(result));
  audit.record({
    vertical: 'business', tool: 'import', scope: 'A', caller: `connector:${sourceKey}`,
    decision: audit.DECISION.EXECUTED, code: mode === 'commit' ? null : 'DRY_RUN',
    summary: `${entity} from ${sourceKey}: ${would.create} create, ${would.update} update, ${would.unchanged} unchanged, ${problems.length} problem(s)`,
    source: `sangati.connectors: conn_runs + biz_* (SQLite, ${loaded.file ? basename(loaded.file) : 'rows'})`,
  });
  return { ok: problems.length === 0, ...result, run_id: runId, source_row: source };
}

function keyOf(entity, rec) {
  if (entity === 'invoices') return `${rec.number} / ${rec.customer}`;
  if (entity === 'payments') return `${rec.invoice_number} / ${rec.paid_on}`;
  if (entity === 'stock') return rec.sku;
  return rec.name;
}

function pick(entity, rec) {
  const out = {};
  for (const f of [...ENTITIES[entity].required, ...ENTITIES[entity].optional]) if (rec[f] !== undefined) out[f] = rec[f];
  return out;
}

// What every read reports: where the shop's book came from and when it last moved.
export function syncNote() {
  const sources = all('SELECT key, label, kind, last_sync_at, last_mode FROM conn_sources ORDER BY key');
  const last = sources.filter((s) => s.last_sync_at).sort((a, b) => String(b.last_sync_at).localeCompare(String(a.last_sync_at)))[0] || null;
  return {
    sources: sources.map((s) => ({ key: s.key, label: s.label, kind: s.kind, last_sync_at: s.last_sync_at })),
    last_sync_at: last ? last.last_sync_at : null,
    note: sources.length
      ? `The book is ours. Imported from: ${sources.map((s) => `${s.label}${s.last_sync_at ? ` (last sync ${s.last_sync_at})` : ' (no sync yet)'}`).join(', ')}.`
      : 'The book is ours. Nothing has been imported: every row on it was entered here.',
  };
}

export function recentImports(limit = 10) {
  return all('SELECT * FROM conn_runs ORDER BY started_at DESC LIMIT ?', limit);
}

export function sources() {
  return all('SELECT * FROM conn_sources ORDER BY key');
}

export function loadMapping(path) {
  return JSON.parse(readFileSync(resolve(path), 'utf8'));
}

export function mappingPath(name) {
  return resolve(ROOT, 'demo/maps', `${name}.json`);
}
