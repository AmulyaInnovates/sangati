// Reads and writes over the shop's own tables. The only place that knows SQL.

import { all, dbLabel, get, newId, run, tx } from '../../shared/db.mjs';
import { addDays, daysBetween, nowIso, ymd } from '../../shared/time.mjs';

const where = (what) => `sangati.business.store: ${what} (SQLite, ${dbLabel})`;

export const SOURCE = {
  invoices: where('biz_invoices + biz_payments + biz_customers'),
  customers: where('biz_customers'),
  stock: where('biz_stock + biz_suppliers'),
  rates: `sangati.business.store: biz_supplier_rates (SQLite, ${dbLabel}; typed in by the shop, not a live vendor feed)`,
  drafts: where('biz_drafts'),
  outbox: where('biz_outbox'),
  enquiries: where('biz_enquiries'),
  formFills: `sangati.common.forms: biz_form_fills (SQLite, ${dbLabel})`,
  registrations: `sangati.common.registrations: biz_registrations (SQLite, ${dbLabel})`,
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

// How long a removed customer can be put back. The window is the promise the
// delete result makes, so it lives in one place.
export const RESTORE_WINDOW_DAYS = 30;

export function customerById(id, { includeRemoved = false } = {}) {
  const row = get('SELECT * FROM biz_customers WHERE id = ? OR phone = ? OR name = ?', id, id, id);
  if (!row) return null;
  if (row.deleted_at && !includeRemoved) return null;
  return row;
}

// A removed customer is not on the book any more, so every list leaves them out.
// The row itself stays, because a delete nobody can undo is a trap.
export function customers() {
  return all('SELECT * FROM biz_customers WHERE deleted_at IS NULL ORDER BY name');
}

export function editCustomer(id, patch = {}) {
  const row = customerById(id);
  if (!row) return null;
  const next = {
    name: patch.name !== undefined ? String(patch.name).trim() : row.name,
    phone: patch.phone !== undefined ? (patch.phone ? String(patch.phone).trim() : null) : row.phone,
    language: patch.language !== undefined ? patch.language : row.language,
    kind: patch.kind !== undefined ? patch.kind : row.kind,
    notes: patch.notes !== undefined ? patch.notes : row.notes,
  };
  if (!next.name) throw new Error('A customer needs a name.');
  run('UPDATE biz_customers SET name = ?, phone = ?, language = ?, kind = ?, notes = ? WHERE id = ?',
    next.name, next.phone, next.language, next.kind, next.notes, row.id);
  return get('SELECT * FROM biz_customers WHERE id = ?', row.id);
}

export function removeCustomer(id) {
  const row = customerById(id);
  if (!row) return null;
  const at = nowIso();
  run('UPDATE biz_customers SET deleted_at = ? WHERE id = ?', at, row.id);
  return { ...row, deleted_at: at };
}

// What a restore would do, without doing it: the approval is written from this, so
// a call that cannot be restored is refused before the owner is asked.
export function restoreCustomerPreview(id) {
  const row = customerById(id, { includeRemoved: true });
  if (!row) return { row: null, status: 'missing' };
  if (!row.deleted_at) return { row, status: 'on_book' };
  const days = (Date.now() - Date.parse(row.deleted_at)) / 86400000;
  if (!(days <= RESTORE_WINDOW_DAYS)) return { row, status: 'window_closed', days: Math.floor(days) };
  return { row, status: 'restorable' };
}

export function restoreCustomer(id) {
  const found = restoreCustomerPreview(id);
  if (found.status !== 'restorable') return found;
  run('UPDATE biz_customers SET deleted_at = NULL WHERE id = ?', found.row.id);
  return { row: get('SELECT * FROM biz_customers WHERE id = ?', found.row.id), status: 'restored' };
}

// A draft is words nobody has seen yet. Discarding one deletes the words, and
// only while it is still a draft: a draft that was handed over or sent is a
// record of something that left the shop.
export function discardDraft(id) {
  const draft = draftById(id);
  if (!draft) return { draft: null, status: 'missing' };
  if (draft.status && draft.status !== 'draft') return { draft, status: draft.status };
  run('DELETE FROM biz_drafts WHERE id = ? AND status = ?', draft.id, 'draft');
  return { draft, status: 'discarded' };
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

export function saveDraft({ kind, invoiceId = null, customerId = null, channel = 'whatsapp', to = null, language = 'en', body, createdBy = 'agent', payload = null }) {
  const id = newId('drf');
  run(`INSERT INTO biz_drafts (id, kind, invoice_id, customer_id, channel, to_handle, language, body, created_at, created_by, status, payload_json)
       VALUES (?,?,?,?,?,?,?,?,?,?,?,?)`,
    id, kind, invoiceId, customerId, channel, to, language, body, nowIso(), createdBy, 'draft',
    payload ? JSON.stringify(payload) : null);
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

// Drafts the tools wrote that are still waiting for the owner's yes.
export function pendingDrafts(limit = 20) {
  return all(`SELECT d.*, c.name AS customer_name FROM biz_drafts d
              LEFT JOIN biz_customers c ON c.id = d.customer_id
              WHERE d.status = 'draft' ORDER BY d.created_at DESC LIMIT ?`, limit);
}

// A filled form, kept so the owner can see what was filled and what was missing.
export function saveFormFill({ formName, answers, missing = [], refused = [], text, fields = [], createdBy = 'agent' }) {
  const id = newId('fill');
  run('INSERT INTO biz_form_fills (id, form_name, fields_json, answers_json, missing_json, refused_json, text, filled_at, created_by) VALUES (?,?,?,?,?,?,?,?,?)',
    id, formName, JSON.stringify(fields), JSON.stringify(answers), JSON.stringify(missing), JSON.stringify(refused), text, nowIso(), createdBy);
  return id;
}

export function formFills(limit = 10) {
  return all('SELECT * FROM biz_form_fills ORDER BY filled_at DESC LIMIT ?', limit);
}

export function saveRegistration({ event, personName, phone, email, consent, consentText, formName, answers, createdBy = 'agent' }) {
  const id = newId('reg');
  run('INSERT INTO biz_registrations (id, event, person_name, phone, email, consent, consent_text, form_name, answers_json, created_at, created_by) VALUES (?,?,?,?,?,?,?,?,?,?,?)',
    id, event, personName, phone, email, consent ? 1 : 0, consentText, formName || null, JSON.stringify(answers || {}), nowIso(), createdBy);
  return get('SELECT * FROM biz_registrations WHERE id = ?', id);
}

export function registrations(limit = 20) {
  return all('SELECT * FROM biz_registrations ORDER BY created_at DESC LIMIT ?', limit);
}

export function outboxRows(limit = 20) {
  return all('SELECT * FROM biz_outbox ORDER BY created_at DESC LIMIT ?', limit);
}

// ---- writes: the shop's own books -----------------------------------------
// The web billing tool and the MCP tools call these same functions, so a page and
// a tool can never disagree about what an invoice is. Amounts stay in paise.

export function nextInvoiceNumber() {
  let max = 2400;
  for (const r of all('SELECT number FROM biz_invoices')) {
    const m = /^INV-(\d+)$/.exec(r.number || '');
    if (m) max = Math.max(max, Number(m[1]));
  }
  return `INV-${max + 1}`;
}

// A receipt gets a serial of its own: RCPT-0001, RCPT-0002, in the order the money
// was recorded. Gapless because it is taken inside the same transaction as the row
// it numbers, and safe from two payments at once because the book's write lock is
// held for that whole transaction and the column is unique.
export function nextReceiptNumber() {
  let max = 0;
  for (const r of all('SELECT receipt_number FROM biz_payments')) {
    const m = /^RCPT-(\d+)$/.exec(r.receipt_number || '');
    if (m) max = Math.max(max, Number(m[1]));
  }
  return `RCPT-${String(max + 1).padStart(4, '0')}`;
}

export function cleanLines(lines) {
  const clean = (lines || []).map((l) => ({
    description: String(l.description ?? '').trim(),
    qty: Number(l.qty),
    unit_price_paise: Math.round(Number(l.unit_price_paise)),
  }));
  if (!clean.length) throw new Error('An invoice needs at least one line.');
  for (const l of clean) {
    if (!l.description) throw new Error('Every invoice line needs a description.');
    if (!(l.qty > 0)) throw new Error(`Line "${l.description}" has no quantity.`);
    if (!(l.unit_price_paise > 0)) throw new Error(`Line "${l.description}" has no price.`);
  }
  return clean.map((l) => ({ ...l, line_total_paise: Math.round(l.qty * l.unit_price_paise) }));
}

export function addCustomer({ name, phone = null, language = 'en', kind = 'regular', notes = null }) {
  const clean = String(name ?? '').trim();
  if (!clean) throw new Error('A customer needs a name.');
  const id = newId('c');
  run('INSERT INTO biz_customers (id, name, phone, language, kind, notes, created_at) VALUES (?,?,?,?,?,?,?)',
    id, clean, phone || null, language, kind, notes, nowIso());
  return get('SELECT * FROM biz_customers WHERE id = ?', id);
}

// Creates a real invoice in the shop's book. Nothing leaves the machine, but the
// book changes, which is why the MCP tool that calls this is an act.
export function createInvoice({ customerId, lines, note = null, issuedOn = null, dueOn = null, createdBy = 'owner' }) {
  const c = customerById(customerId);
  if (!c) throw new Error(`No customer matching "${customerId}".`);
  const computed = cleanLines(lines);
  const total = computed.reduce((s, l) => s + l.line_total_paise, 0);
  const issued = issuedOn || ymd();
  const due = dueOn || ymd(addDays(14));
  const number = nextInvoiceNumber();
  const id = newId('i');
  tx(() => {
    run('INSERT INTO biz_invoices (id, number, customer_id, description, issued_on, due_on, amount_paise, paid_paise, status) VALUES (?,?,?,?,?,?,?,0,?)',
      id, number, c.id, note || computed.map((l) => l.description).join(', '), issued, due, total, 'open');
    for (const l of computed) {
      run('INSERT INTO biz_invoice_lines (id, invoice_id, description, qty, unit_price_paise, line_total_paise) VALUES (?,?,?,?,?,?)',
        newId('il'), id, l.description, l.qty, l.unit_price_paise, l.line_total_paise);
    }
  });
  return { invoice: get('SELECT * FROM biz_invoices WHERE id = ?', id), lines: computed, customer: c };
}

export function invoiceLines(invoiceId) {
  return all('SELECT * FROM biz_invoice_lines WHERE invoice_id = ? ORDER BY rowid', invoiceId);
}

export function recordPayment({ invoiceId, amountPaise, mode = 'cash', paidOn = null, note = null }) {
  const inv = get('SELECT * FROM biz_invoices WHERE id = ? OR number = ?', invoiceId, invoiceId);
  if (!inv) throw new Error(`No invoice ${invoiceId}.`);
  const amount = Math.round(Number(amountPaise));
  if (!(amount > 0)) throw new Error('A payment has to be more than zero.');
  const due = inv.amount_paise - inv.paid_paise;
  if (amount > due) throw new Error(`That is more than what is due (${due} paise outstanding). Record the exact amount, or fix the invoice.`);
  const paid = inv.paid_paise + amount;
  const status = paid >= inv.amount_paise ? 'paid' : 'part_paid';
  const paymentId = newId('p');
  tx(() => {
    run('INSERT INTO biz_payments (id, invoice_id, paid_on, amount_paise, mode, receipt_number) VALUES (?,?,?,?,?,?)',
      paymentId, inv.id, paidOn || ymd(), amount, mode, nextReceiptNumber());
    run('UPDATE biz_invoices SET paid_paise = ?, status = ? WHERE id = ?', paid, status, inv.id);
  });
  // The payment row is what a receipt is made from, so its id comes back with it.
  return {
    invoice: get('SELECT * FROM biz_invoices WHERE id = ?', inv.id),
    payment: get('SELECT * FROM biz_payments WHERE id = ?', paymentId),
    amount_paise: amount, status,
  };
}

// The same order again: a new invoice for the same customer with the same
// lines, a number of its own and a due date of its own. The original is not
// touched, because a repeat order is a second document and not an edit.
export function duplicateInvoice({ invoiceId, dueOn = null, note = null }) {
  const from = invoiceById(invoiceId);
  if (!from) throw new Error(`No invoice ${invoiceId}.`);
  const lines = invoiceLines(from.id).map((l) => ({
    description: l.description, qty: l.qty, unit_price_paise: l.unit_price_paise,
  }));
  if (!lines.length) throw new Error(`Invoice ${from.number} has no lines to copy.`);
  const made = createInvoice({
    customerId: from.customer_id, lines, note: note || from.description,
    issuedOn: null, dueOn: dueOn || null, createdBy: 'agent',
  });
  return { ...made, from: { id: from.id, number: from.number, status: from.status } };
}

// Money that is not coming. The invoice stops being unpaid, and the record says
// why and when: it is not a payment, and nothing here pretends it was.
export function writeOffInvoice({ invoiceId, reason }) {
  const inv = invoiceById(invoiceId);
  if (!inv) throw new Error(`No invoice ${invoiceId}.`);
  const why = String(reason || '').trim();
  if (!why) throw new Error('A write-off needs a reason.');
  if (!['open', 'part_paid'].includes(inv.status)) {
    throw new Error(`Invoice ${inv.number} is ${inv.status}, so there is nothing to write off.`);
  }
  const due = inv.amount_paise - inv.paid_paise;
  const on = ymd();
  run('UPDATE biz_invoices SET status = ?, written_off_on = ?, written_off_reason = ? WHERE id = ?', 'written_off', on, why, inv.id);
  return { invoice: get('SELECT * FROM biz_invoices WHERE id = ?', inv.id), written_off_paise: due, written_off_on: on, reason: why };
}

export function addStockLine({ sku, name, unit = 'piece', qty = 0, reorderPoint = 0, costPaise = 0, supplierId = null }) {
  const cleanSku = String(sku ?? '').trim().toUpperCase();
  if (!cleanSku) throw new Error('A stock line needs a SKU.');
  if (!String(name ?? '').trim()) throw new Error('A stock line needs a name.');
  run('INSERT INTO biz_stock (id, sku, name, unit, qty, reorder_point, cost_paise, supplier_id) VALUES (?,?,?,?,?,?,?,?)',
    newId('k'), cleanSku, String(name).trim(), unit, Number(qty) || 0, Number(reorderPoint) || 0, Math.round(Number(costPaise) || 0), supplierId || null);
  return get('SELECT * FROM biz_stock WHERE sku = ?', cleanSku);
}

// Every write to a stock line goes through here, so the shelf has a history and
// not just a number. A move names what it was (a delivery, a count, a set) and
// the reason in words, because "12" means nothing without it.
function recordMove({ sku, kind, delta, qtyAfter, reason = null, supplierId = null, supplierName = null, reference = null, source = 'agent' }) {
  const id = newId('mv');
  run(`INSERT INTO biz_stock_moves (id, sku, kind, delta, qty_after, reason, supplier_id, supplier_name, reference, moved_at, source)
       VALUES (?,?,?,?,?,?,?,?,?,?,?)`,
    id, sku, kind, delta, qtyAfter, reason, supplierId, supplierName, reference, nowIso(), source);
  return get('SELECT * FROM biz_stock_moves WHERE id = ?', id);
}

export function stockMoves({ sku = null, limit = 20 } = {}) {
  const clean = sku ? String(sku).trim().toUpperCase() : null;
  return clean
    // Two moves in the same millisecond are the normal case in a test and a
    // busy minute in a shop, so the row order is the tie-break and the newest
    // move is always first.
    ? all('SELECT * FROM biz_stock_moves WHERE sku = ? ORDER BY moved_at DESC, rowid DESC LIMIT ?', clean, Number(limit) || 20)
    : all('SELECT * FROM biz_stock_moves ORDER BY moved_at DESC, rowid DESC LIMIT ?', Number(limit) || 20);
}

export function setStockQty({ sku, qty, reason = null }) {
  const row = get('SELECT * FROM biz_stock WHERE sku = ?', String(sku || '').toUpperCase());
  if (!row) throw new Error(`No stock line ${sku}.`);
  const n = Number(qty);
  if (!(n >= 0)) throw new Error('Stock cannot be negative.');
  run('UPDATE biz_stock SET qty = ? WHERE sku = ?', n, row.sku);
  const move = recordMove({ sku: row.sku, kind: 'set', delta: n - row.qty, qtyAfter: n, reason });
  return { ...get('SELECT * FROM biz_stock WHERE sku = ?', row.sku), move };
}

// A delivery arrived: the shelf goes up by what came, and the move says from
// whom and against what paper.
export function receiveStock({ sku, qty, reason = null, supplier = null, reference = null }) {
  const row = get('SELECT * FROM biz_stock WHERE sku = ?', String(sku || '').toUpperCase());
  if (!row) throw new Error(`No stock line ${sku}.`);
  const n = Number(qty);
  if (!(n > 0)) throw new Error('A delivery is a positive quantity.');
  const after = row.qty + n;
  run('UPDATE biz_stock SET qty = ? WHERE sku = ?', after, row.sku);
  // A supplier named on a delivery is kept on the move even when the book has
  // never heard of them: dropping the name because it is not in the supplier
  // table would lose the one thing that explains where the stock came from.
  const given = supplier ? String(supplier).trim() : null;
  const sup = given ? get('SELECT id, name FROM biz_suppliers WHERE lower(name) = lower(?) OR id = ?', given, given) : null;
  const move = recordMove({
    sku: row.sku, kind: 'receive', delta: n, qtyAfter: after, reason,
    supplierId: sup ? sup.id : null, supplierName: given, reference,
  });
  return {
    ...get('SELECT * FROM biz_stock WHERE sku = ?', row.sku), move,
    supplier_name: given,
    supplier_on_the_book: Boolean(sup),
  };
}

// The shelf was counted and the count is the truth: the line moves by the
// difference, which can be either way, and the move says why it was wrong.
export function adjustStock({ sku, countedQty = null, delta = null, reason }) {
  const row = get('SELECT * FROM biz_stock WHERE sku = ?', String(sku || '').toUpperCase());
  if (!row) throw new Error(`No stock line ${sku}.`);
  const hasCount = countedQty !== null && countedQty !== undefined && countedQty !== '';
  const hasDelta = delta !== null && delta !== undefined && delta !== '';
  if (!hasCount && !hasDelta) throw new Error('An adjustment needs the counted quantity, or how much the shelf is off by.');
  const after = hasCount ? Number(countedQty) : row.qty + Number(delta);
  if (!(after >= 0)) throw new Error('Stock cannot be negative.');
  run('UPDATE biz_stock SET qty = ? WHERE sku = ?', after, row.sku);
  const move = recordMove({ sku: row.sku, kind: 'adjust', delta: after - row.qty, qtyAfter: after, reason });
  return { ...get('SELECT * FROM biz_stock WHERE sku = ?', row.sku), move };
}

export function suppliers() {
  return all('SELECT * FROM biz_suppliers ORDER BY name');
}

export function addSupplier({ name, phone = null, notes = null }) {
  const clean = String(name ?? '').trim();
  if (!clean) throw new Error('A supplier needs a name.');
  const id = newId('s');
  run('INSERT INTO biz_suppliers (id, name, phone, notes) VALUES (?,?,?,?)', id, clean, phone || null, notes || null);
  return get('SELECT * FROM biz_suppliers WHERE id = ?', id);
}

// A supplier, a stock line and a recorded rate are rows the shop typed in, so each
// can be taken back. None of them cascades: a supplier who still has rates or stock
// lines pointing at them is refused by name and count, and so is a line that still
// has stock on the shelf or a history of moves.
export function removeSupplier(id) {
  const sup = get('SELECT * FROM biz_suppliers WHERE id = ? OR name = ?', id, id);
  if (!sup) return { status: 'missing', supplier: null };
  const rates = all('SELECT sku FROM biz_supplier_rates WHERE supplier_id = ?', sup.id);
  const lines = all('SELECT sku FROM biz_stock WHERE supplier_id = ?', sup.id);
  if (rates.length || lines.length) return { status: 'in_use', supplier: sup, rates: rates.map((r) => r.sku), lines: lines.map((r) => r.sku) };
  run('DELETE FROM biz_suppliers WHERE id = ?', sup.id);
  return { status: 'removed', supplier: sup };
}

export function removeStockLine(sku) {
  const clean = String(sku || '').trim().toUpperCase();
  const row = get('SELECT * FROM biz_stock WHERE sku = ?', clean);
  if (!row) return { status: 'missing', line: null };
  const moves = get('SELECT count(*) AS n FROM biz_stock_moves WHERE sku = ?', clean).n;
  if (Number(row.qty) !== 0) return { status: 'has_stock', line: row, qty: Number(row.qty), moves };
  if (moves > 0) return { status: 'has_history', line: row, moves };
  tx(() => {
    run('DELETE FROM biz_supplier_rates WHERE sku = ?', clean);
    run('DELETE FROM biz_stock WHERE sku = ?', clean);
  });
  return { status: 'removed', line: row };
}

export function removeSupplierRate({ supplierId, sku }) {
  const sup = get('SELECT * FROM biz_suppliers WHERE id = ? OR name = ?', supplierId, supplierId);
  if (!sup) return { status: 'missing_supplier', rate: null };
  const clean = String(sku || '').trim().toUpperCase();
  const rate = get('SELECT * FROM biz_supplier_rates WHERE supplier_id = ? AND sku = ?', sup.id, clean);
  if (!rate) return { status: 'missing_rate', rate: null };
  run('DELETE FROM biz_supplier_rates WHERE supplier_id = ? AND sku = ?', sup.id, clean);
  return { status: 'removed', rate, supplier: sup };
}

export function setSupplierRate({ supplierId, sku, ratePaise, quotedOn = null }) {
  const sup = get('SELECT * FROM biz_suppliers WHERE id = ? OR name = ?', supplierId, supplierId);
  if (!sup) throw new Error(`No supplier ${supplierId}.`);
  const cleanSku = String(sku || '').trim().toUpperCase();
  if (!get('SELECT sku FROM biz_stock WHERE sku = ?', cleanSku)) throw new Error(`No stock line ${cleanSku}.`);
  const rate = Math.round(Number(ratePaise));
  if (!(rate > 0)) throw new Error('A rate has to be more than zero.');
  run(`INSERT INTO biz_supplier_rates (supplier_id, sku, rate_paise, quoted_on) VALUES (?,?,?,?)
       ON CONFLICT(supplier_id, sku) DO UPDATE SET rate_paise = excluded.rate_paise, quoted_on = excluded.quoted_on`,
    sup.id, cleanSku, rate, quotedOn || ymd());
  return get('SELECT * FROM biz_supplier_rates WHERE supplier_id = ? AND sku = ?', sup.id, cleanSku);
}

export function savePurchaseOrder({ poNumber, supplierId, supplierName, body, totalPaise, draftId = null, createdBy = 'agent' }) {
  const id = newId('po');
  run(`INSERT INTO biz_purchase_orders (id, po_number, supplier_id, supplier_name, body, total_paise, status, draft_id, created_at, created_by)
       VALUES (?,?,?,?,?,?,?,?,?,?)`,
    id, poNumber, supplierId || null, supplierName, body, Math.round(Number(totalPaise) || 0), 'draft', draftId, nowIso(), createdBy);
  return get('SELECT * FROM biz_purchase_orders WHERE id = ?', id);
}

export function purchaseOrders(limit = 20) {
  return all('SELECT * FROM biz_purchase_orders ORDER BY created_at DESC LIMIT ?', limit);
}

export function allInvoices({ status = 'all', limit = 100 } = {}) {
  const rows = status === 'all'
    ? all(`SELECT i.*, c.name AS customer_name, c.phone FROM biz_invoices i JOIN biz_customers c ON c.id = i.customer_id ORDER BY i.due_on DESC LIMIT ?`, limit)
    : all(`SELECT i.*, c.name AS customer_name, c.phone FROM biz_invoices i JOIN biz_customers c ON c.id = i.customer_id WHERE i.status = ? ORDER BY i.due_on DESC LIMIT ?`, status, limit);
  return rows;
}

export function recentPayments(limit = 10) {
  return all(`SELECT p.*, i.number AS invoice_number, c.name AS customer_name
              FROM biz_payments p JOIN biz_invoices i ON i.id = p.invoice_id
              JOIN biz_customers c ON c.id = i.customer_id ORDER BY p.paid_on DESC, p.rowid DESC LIMIT ?`, limit);
}

export function enquiries(limit = 20) {
  return all('SELECT * FROM biz_enquiries ORDER BY created_at DESC LIMIT ?', limit);
}

// The customers who have been invoiced the most in a window, what they owe, and
// how long since their last invoice. Ranked on what was invoiced, not on what was
// paid, so a big payer who is late still shows up.
export function customerRanking({ months = 12, limit = 10 } = {}) {
  const since = ymd(addDays(-30 * Math.abs(months)));
  const people = all('SELECT * FROM biz_customers ORDER BY name');
  const invoices = all('SELECT * FROM biz_invoices ORDER BY issued_on DESC');
  const rows = people.map((c) => {
    const mine = invoices.filter((i) => i.customer_id === c.id);
    const inWindow = mine.filter((i) => String(i.issued_on || '') >= since);
    const invoiced = inWindow.reduce((n, i) => n + Number(i.amount_paise || 0), 0);
    const paid = inWindow.reduce((n, i) => n + Number(i.paid_paise || 0), 0);
    const last = mine[0] ? String(mine[0].issued_on) : null;
    return {
      customer: c.name, customer_id: c.id, kind: c.kind,
      invoiced_paise: invoiced, paid_paise: paid, unpaid_paise: invoiced - paid,
      invoices: inWindow.length, last_invoice_on: last,
      days_since_last_invoice: last ? daysBetween(last) : null,
    };
  }).filter((r) => r.invoices > 0)
    .sort((a, b) => b.invoiced_paise - a.invoiced_paise || String(a.customer).localeCompare(String(b.customer)))
    .slice(0, Math.max(1, Number(limit) || 10));
  return {
    window: { from: since, months },
    count: rows.length,
    customers: rows,
    reading: 'Ranked on what was invoiced in the window, not on what was paid. A customer with no invoice in the window is not ranked, however old their account.',
  };
}

export function shopTotals() {
  const invoices = all('SELECT amount_paise, paid_paise, status, due_on FROM biz_invoices');
  let outstanding = 0;
  let overdue15 = 0;
  for (const i of invoices) {
    const due = i.amount_paise - i.paid_paise;
    if (due <= 0) continue;
    outstanding += due;
    if (daysBetween(i.due_on) >= 15) overdue15 += due;
  }
  const month = ymd().slice(0, 7);
  const collected = all('SELECT amount_paise, paid_on FROM biz_payments')
    .filter((p) => String(p.paid_on).slice(0, 7) === month)
    .reduce((s, p) => s + p.amount_paise, 0);
  return { outstanding_paise: outstanding, overdue_15d_paise: overdue15, collected_this_month_paise: collected };
}
