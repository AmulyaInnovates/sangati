// Reads and writes over the shop's own tables. The only place that knows SQL.

import { all, get, newId, run } from '../../shared/db.mjs';
import { daysBetween, nowIso } from '../../shared/time.mjs';

export const SOURCE = {
  invoices: 'sangati.business.store: biz_invoices + biz_payments + biz_customers (SQLite, data/sangati.db)',
  customers: 'sangati.business.store: biz_customers (SQLite, data/sangati.db)',
  stock: 'sangati.business.store: biz_stock + biz_suppliers (SQLite, data/sangati.db)',
  rates: 'sangati.business.store: biz_supplier_rates (SQLite, typed in by the shop; not a live vendor feed)',
  drafts: 'sangati.business.store: biz_drafts (SQLite, data/sangati.db)',
  outbox: 'sangati.business.store: biz_outbox (SQLite, data/sangati.db)',
  enquiries: 'sangati.business.store: biz_enquiries (SQLite, data/sangati.db)',
};

export function unpaidInvoices({ minDaysOverdue = 0, customerId = null } = {}) {
  const rows = all(`
    SELECT i.id, i.number, i.description, i.issued_on, i.due_on, i.amount_paise, i.paid_paise, i.status,
           c.id AS customer_id, c.name AS customer_name, c.phone, c.language
    FROM biz_invoices i JOIN biz_customers c ON c.id = i.customer_id
    WHERE i.status IN ('open', 'part_paid')
    ORDER BY i.due_on ASC`);
  return rows
    .map((r) => ({
      invoice_id: r.id,
      invoice_number: r.number,
      customer_id: r.customer_id,
      customer_name: r.customer_name,
      phone: r.phone,
      language: r.language,
      description: r.description,
      issued_on: r.issued_on,
      due_on: r.due_on,
      amount_due_paise: r.amount_paise - r.paid_paise,
      invoice_total_paise: r.amount_paise,
      paid_paise: r.paid_paise,
      status: r.status,
      days_overdue: Math.max(0, daysBetween(r.due_on)),
    }))
    .filter((r) => r.days_overdue >= minDaysOverdue && (!customerId || r.customer_id === customerId));
}

export function invoiceById(id) {
  return get(`SELECT i.*, c.name AS customer_name, c.phone, c.language FROM biz_invoices i
              JOIN biz_customers c ON c.id = i.customer_id WHERE i.id = ? OR i.number = ?`, id, id);
}

export function customerById(id) {
  return get('SELECT * FROM biz_customers WHERE id = ? OR phone = ? OR name = ?', id, id, id);
}

export function customers() {
  return all('SELECT * FROM biz_customers ORDER BY name');
}

export function customerLedger(customerId) {
  return {
    invoices: all('SELECT * FROM biz_invoices WHERE customer_id = ? ORDER BY due_on DESC', customerId),
    payments: all(`SELECT p.* FROM biz_payments p JOIN biz_invoices i ON i.id = p.invoice_id
                   WHERE i.customer_id = ? ORDER BY p.paid_on DESC`, customerId),
    drafts: all('SELECT id, kind, channel, body, created_at, status FROM biz_drafts WHERE customer_id = ? ORDER BY created_at DESC', customerId),
  };
}

export function stockRows({ belowReorderOnly = false } = {}) {
  const rows = all(`SELECT s.*, sup.name AS supplier_name FROM biz_stock s
                    LEFT JOIN biz_suppliers sup ON sup.id = s.supplier_id ORDER BY s.name`);
  return rows
    .map((r) => ({
      sku: r.sku, name: r.name, unit: r.unit, qty_on_hand: r.qty,
      reorder_point: r.reorder_point, below_reorder: r.qty <= r.reorder_point,
      cost_paise: r.cost_paise, supplier: r.supplier_name,
    }))
    .filter((r) => !belowReorderOnly || r.below_reorder);
}

export function supplierRates(sku = null) {
  const sql = `SELECT r.sku, r.rate_paise, r.quoted_on, s.name AS supplier, s.id AS supplier_id
               FROM biz_supplier_rates r JOIN biz_suppliers s ON s.id = r.supplier_id
               ${sku ? 'WHERE r.sku = ?' : ''} ORDER BY r.sku, r.rate_paise ASC`;
  return sku ? all(sql, sku) : all(sql);
}

export function saveDraft({ kind, invoiceId = null, customerId = null, channel = 'whatsapp', to = null, language = 'en', body, createdBy = 'agent' }) {
  const id = newId('drf');
  run(`INSERT INTO biz_drafts (id, kind, invoice_id, customer_id, channel, to_handle, language, body, created_at, created_by, status)
       VALUES (?,?,?,?,?,?,?,?,?,?,?)`,
    id, kind, invoiceId, customerId, channel, to, language, body, nowIso(), createdBy, 'draft');
  return draftById(id);
}

export function draftById(id) {
  return get('SELECT * FROM biz_drafts WHERE id = ?', id);
}

export function markDraftSent(id, status = 'sent') {
  run('UPDATE biz_drafts SET status = ? WHERE id = ?', status, id);
  return draftById(id);
}

export function recordEnquiry({ customerId = null, customerName, message, source, replyDraft }) {
  const id = newId('enq');
  run(`INSERT INTO biz_enquiries (id, customer_id, customer_name, message, source, created_at, reply_draft, status)
       VALUES (?,?,?,?,?,?,?,?)`,
    id, customerId, customerName, message, source, nowIso(), replyDraft, 'logged');
  return get('SELECT * FROM biz_enquiries WHERE id = ?', id);
}

export function outboxRows(limit = 20) {
  return all('SELECT * FROM biz_outbox ORDER BY created_at DESC LIMIT ?', limit);
}
