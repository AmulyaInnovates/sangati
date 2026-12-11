// The shop's money, from a statement the owner downloads and hands us, plus the
// bills and tariffs they record. No bank feed: India's Account Aggregator
// framework needs a regulated entity or an AA partner, which this is not.

import { readFileSync } from 'node:fs';
import { all, get, newId, run } from '../../shared/db.mjs';
import { ToolError } from '../../shared/tool-error.mjs';
import { addDays, daysBetween, nowIso, ymd } from '../../shared/time.mjs';
import { findColumn, parseAmount, parseCsv, parseDate } from '../../shared/csv.mjs';
import { categorise } from './categorise.mjs';

export const SOURCE = {
  statement: 'sangati.finance.store: fin_transactions (SQLite, imported from a statement CSV the owner downloaded)',
  bills: 'sangati.finance.store: fin_bills (SQLite, bills the owner recorded or uploaded)',
  tariffs: 'sangati.finance.store: fin_tariffs (SQLite, tariffs someone typed in from a provider page)',
  cashflow: 'sangati.finance.store: fin_transactions + biz_invoices + biz_payments + fin_bills (SQLite)',
};

function insertTransaction({ postedOn, description, amountPaise, direction, balancePaise = null, importId = null, category = null, categorySource = null }) {
  const id = newId('txn');
  const res = run(
    `INSERT OR IGNORE INTO fin_transactions (id, posted_on, description, counterparty, amount_paise, direction, balance_paise, category, category_source, import_id, created_at)
     VALUES (?,?,?,?,?,?,?,?,?,?,?)`,
    id, postedOn, description, counterpartyOf(description), Math.abs(amountPaise), direction,
    balancePaise, category, categorySource, importId, nowIso(),
  );
  return res.changes > 0;
}

export function counterpartyOf(description) {
  const s = String(description || '');
  const upi = /UPI\/([^/]+)\//i.exec(s);
  if (upi) return upi[1].trim().replace(/\s+/g, ' ');
  const neft = /NEFT[^-]*-([A-Za-z .&]+)/i.exec(s);
  if (neft) return neft[1].trim();
  return s.split(/[-,/]/)[0].trim().slice(0, 40) || s.slice(0, 40);
}

// Imports a statement CSV. Columns are found by name, so a different bank's
// export works as long as it names its date, description and amount columns.
export function importStatement({ filePath, accountLabel = 'shop current account' }) {
  const text = readFileSync(filePath, 'utf8');
  const rows = parseCsv(text);
  if (rows.length < 2) throw new Error('That file has no rows under its header.');
  const header = rows[0];
  const iDate = findColumn(header, ['date', 'posted', 'txn date', 'value date']);
  const iDesc = findColumn(header, ['description', 'narration', 'particulars', 'details', 'remarks']);
  const iAmount = findColumn(header, ['amount']);
  const iDebit = findColumn(header, ['debit', 'withdrawal', 'paid out']);
  const iCredit = findColumn(header, ['credit', 'deposit', 'paid in']);
  const iBalance = findColumn(header, ['balance']);
  if (iDate === -1 || iDesc === -1) throw new Error('The file needs a date column and a description column.');
  if (iAmount === -1 && iDebit === -1 && iCredit === -1) throw new Error('The file needs an amount column, or debit and credit columns.');

  const importId = newId('imp');
  let imported = 0;
  let skipped = 0;
  const bad = [];
  for (const row of rows.slice(1)) {
    const postedOn = parseDate(row[iDate]);
    const description = String(row[iDesc] || '').trim();
    if (!postedOn || !description) { skipped += 1; if (bad.length < 5) bad.push({ row, why: 'no readable date or description' }); continue; }
    let signed = null;
    if (iAmount !== -1) signed = parseAmount(row[iAmount]);
    if (signed === null && iDebit !== -1 && parseAmount(row[iDebit]) !== null) signed = -Math.abs(parseAmount(row[iDebit]));
    if (signed === null && iCredit !== -1 && parseAmount(row[iCredit]) !== null) signed = Math.abs(parseAmount(row[iCredit]));
    if (signed === null || signed === 0) { skipped += 1; if (bad.length < 5) bad.push({ row, why: 'no readable amount' }); continue; }
    const balance = iBalance !== -1 ? parseAmount(row[iBalance]) : null;
    const direction = signed < 0 ? 'out' : 'in';
    const category = categorise(description);
    const wrote = insertTransaction({
      postedOn, description, amountPaise: Math.round(Math.abs(signed) * 100), direction,
      balancePaise: balance === null ? null : Math.round(balance * 100), importId,
      category: category === 'Uncategorised' ? null : category,
      categorySource: category === 'Uncategorised' ? null : 'rule',
    });
    if (wrote) imported += 1; else skipped += 1;
  }
  run('INSERT INTO fin_imports (id, source_file, account_label, rows_total, rows_imported, rows_skipped, imported_at, note) VALUES (?,?,?,?,?,?,?,?)',
    importId, filePath, accountLabel, rows.length - 1, imported, skipped, nowIso(),
    bad.length ? `${bad.length} row(s) could not be read` : null);
  return { import_id: importId, rows_total: rows.length - 1, imported, skipped, unreadable: bad };
}

export function categorisePending() {
  const rows = all("SELECT * FROM fin_transactions WHERE category IS NULL OR category = 'Uncategorised'");
  let changed = 0;
  for (const r of rows) {
    const c = categorise(r.description);
    if (c !== 'Uncategorised') {
      run('UPDATE fin_transactions SET category = ?, category_source = ? WHERE id = ?', c, 'rule', r.id);
      changed += 1;
    }
  }
  return { examined: rows.length, changed };
}

export function setCategory({ transactionId, category }) {
  const row = get('SELECT * FROM fin_transactions WHERE id = ?', transactionId);
  if (!row) throw new Error(`No transaction ${transactionId}.`);
  run('UPDATE fin_transactions SET category = ?, category_source = ? WHERE id = ?', category, 'owner', row.id);
  return get('SELECT * FROM fin_transactions WHERE id = ?', row.id);
}

export function transactions({ month = null, limit = 50 } = {}) {
  const rows = month
    ? all('SELECT * FROM fin_transactions WHERE substr(posted_on,1,7) = ? ORDER BY posted_on DESC LIMIT ?', month, limit)
    : all('SELECT * FROM fin_transactions ORDER BY posted_on DESC LIMIT ?', limit);
  return rows;
}

export function spendByCategory({ months = 3 } = {}) {
  const since = ymd(addDays(-30 * months));
  const rows = all("SELECT * FROM fin_transactions WHERE posted_on >= ? AND direction = 'out'", since);
  const by = new Map();
  for (const r of rows) {
    const key = r.category || 'Uncategorised';
    by.set(key, (by.get(key) || 0) + r.amount_paise);
  }
  return [...by.entries()].map(([category, paise]) => ({ category, total_paise: paise }))
    .sort((a, b) => b.total_paise - a.total_paise);
}

// This month against last month, category by category, from the bank rows that
// were actually recorded. A category that only appears in one of the two months is
// shown against zero rather than dropped.
export function monthAgainstMonth({ month = null } = {}) {
  const thisMonth = month || String(ymd()).slice(0, 7);
  const [y, m] = thisMonth.split('-').map(Number);
  const prev = new Date(Date.UTC(y, m - 2, 1));
  const lastMonth = `${prev.getUTCFullYear()}-${String(prev.getUTCMonth() + 1).padStart(2, '0')}`;
  const rows = all("SELECT * FROM fin_transactions WHERE direction = 'out' ORDER BY posted_on DESC LIMIT 5000");
  const bucket = (label) => {
    const by = new Map();
    for (const r of rows) {
      if (String(r.posted_on || '').slice(0, 7) !== label) continue;
      const key = r.category || 'Uncategorised';
      by.set(key, (by.get(key) || 0) + Number(r.amount_paise || 0));
    }
    return by;
  };
  const now = bucket(thisMonth);
  const before = bucket(lastMonth);
  const categories = [...new Set([...now.keys(), ...before.keys()])];
  const rowsOut = categories.map((category) => {
    const a = now.get(category) || 0;
    const b = before.get(category) || 0;
    return { category, this_month_paise: a, last_month_paise: b, change_paise: a - b, change_pct: b ? Math.round(((a - b) / b) * 1000) / 10 : null };
  }).sort((x, y2) => Math.abs(y2.change_paise) - Math.abs(x.change_paise));
  const total = (m2) => [...m2.values()].reduce((n, v) => n + v, 0);
  return {
    this_month: thisMonth, last_month: lastMonth,
    this_month_total_paise: total(now), last_month_total_paise: total(before),
    change_paise: total(now) - total(before),
    by_category: rowsOut,
    note: 'Only spending that was recorded as a bank row. A cash payment nobody entered is not in either month.',
  };
}

// A subscription is the same counterparty charging a similar amount in two or more
// different months. A price rise is the last charge being more than 5% above the
// first. Anything with a single charge is not called a subscription.
export function subscriptions() {
  const rows = all("SELECT * FROM fin_transactions WHERE direction = 'out' ORDER BY posted_on ASC");
  const by = new Map();
  for (const r of rows) {
    const key = (r.counterparty || r.description).toLowerCase();
    if (!by.has(key)) by.set(key, []);
    by.get(key).push(r);
  }
  const out = [];
  for (const [key, list] of by) {
    const months = new Set(list.map((r) => r.posted_on.slice(0, 7)));
    if (months.size < 2 || list.length < 2) continue;
    const amounts = list.map((r) => r.amount_paise);
    const first = amounts[0];
    const last = amounts[amounts.length - 1];
    const similar = amounts.every((a) => Math.abs(a - first) <= first * 0.25);
    if (!similar) continue;
    out.push({
      counterparty: list[0].counterparty || key,
      occurrences: list.length,
      months: [...months].sort(),
      first_paid_on: list[0].posted_on,
      last_paid_on: list[list.length - 1].posted_on,
      amount_paise: last,
      price_rise_paise: last - first,
      price_rise: last > first * 1.05,
      category: list[list.length - 1].category || 'Uncategorised',
    });
  }
  return out.sort((a, b) => b.amount_paise - a.amount_paise);
}

export function bills({ status = 'due' } = {}) {
  const rows = status === 'all'
    ? all('SELECT * FROM fin_bills ORDER BY due_on ASC')
    : all('SELECT * FROM fin_bills WHERE status = ? ORDER BY due_on ASC', status);
  return rows.map((b) => ({ ...b, days_to_due: -daysBetween(b.due_on), overdue: daysBetween(b.due_on) > 0 }));
}

export function billById(id) {
  return get('SELECT * FROM fin_bills WHERE id = ?', id);
}

export function addBill({ vendor, description = null, amountPaise, dueOn, issuedOn = null, source = 'typed', filePath = null, note = null }) {
  if (!vendor) throw new ToolError('NO_VENDOR', 'A bill needs a vendor: the name of who is being paid. Nothing was written.');
  if (!(Number(amountPaise) > 0)) throw new Error('A bill needs an amount.');
  if (!parseDate(dueOn)) throw new Error('A bill needs a due date as YYYY-MM-DD.');
  const id = newId('bill');
  run(`INSERT INTO fin_bills (id, vendor, description, amount_paise, issued_on, due_on, status, source, file_path, recorded_at, note)
       VALUES (?,?,?,?,?,?,?,?,?,?,?)`,
    id, vendor, description, Math.round(Number(amountPaise)), issuedOn, parseDate(dueOn), 'due', source, filePath, nowIso(), note);
  return get('SELECT * FROM fin_bills WHERE id = ?', id);
}

export function markBillPaid({ billId, paidOn = null }) {
  const b = billById(billId);
  if (!b) throw new Error(`No bill ${billId}.`);
  run("UPDATE fin_bills SET status = 'paid', paid_on = ? WHERE id = ?", paidOn || ymd(), b.id);
  return get('SELECT * FROM fin_bills WHERE id = ?', b.id);
}

export function tariffs({ category = null, city = null } = {}) {
  let rows = all('SELECT * FROM fin_tariffs ORDER BY category, price_paise');
  if (category) rows = rows.filter((r) => r.category === category);
  if (city) rows = rows.filter((r) => !r.city || r.city.toLowerCase() === String(city).toLowerCase());
  return rows;
}

export function addTariff({ category, provider, planName, pricePaise, unit = 'month', city = null, readOn = null, note = null }) {
  const id = newId('tar');
  run('INSERT INTO fin_tariffs (id, category, provider, plan_name, price_paise, unit, city, read_on, note) VALUES (?,?,?,?,?,?,?,?,?)',
    id, category, provider, planName, Math.round(Number(pricePaise)), unit, city, readOn || ymd(), note);
  return get('SELECT * FROM fin_tariffs WHERE id = ?', id);
}

// Money in and out per month: the statement's own rows plus what the shop billed
// and collected, so the view is the shop's position, not just the bank's.
export function cashflow({ months = 6 } = {}) {
  const out = [];
  const today = new Date();
  for (let i = months - 1; i >= 0; i -= 1) {
    const d = new Date(today.getFullYear(), today.getMonth() - i, 1);
    const key = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
    const txn = all('SELECT * FROM fin_transactions WHERE substr(posted_on,1,7) = ?', key);
    const moneyIn = txn.filter((t) => t.direction === 'in').reduce((s, t) => s + t.amount_paise, 0);
    const moneyOut = txn.filter((t) => t.direction === 'out').reduce((s, t) => s + t.amount_paise, 0);
    const billed = all('SELECT * FROM biz_invoices WHERE substr(issued_on,1,7) = ?', key).reduce((s, i2) => s + i2.amount_paise, 0);
    const collected = all('SELECT * FROM biz_payments WHERE substr(paid_on,1,7) = ?', key).reduce((s, p) => s + p.amount_paise, 0);
    out.push({ month: key, statement_in_paise: moneyIn, statement_out_paise: moneyOut, net_paise: moneyIn - moneyOut, billed_paise: billed, collected_paise: collected, rows: txn.length });
  }
  const dueSoon = bills({ status: 'due' }).filter((b) => b.days_to_due <= 30);
  return { months: out, bills_due_30d: dueSoon, bills_due_30d_total_paise: dueSoon.reduce((s, b) => s + b.amount_paise, 0) };
}
