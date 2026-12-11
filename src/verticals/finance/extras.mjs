// Finance, deepened for a small Indian business: GST rows and the return built
// from them, ageing receivables, the bank statement matched against the book,
// loans and their balance, savings goals, tax set aside, payables in pay-by
// order, credit notes, and the monthly close that names what is not reconciled.
//
// The rule everywhere in here: a figure is either on a row the owner wrote, or it
// is arithmetic on those rows with the arithmetic shown. No tax rate, no interest
// and no balance is stated as authoritative.

import { all, get, newId, run } from '../../shared/db.mjs';
import { addDays, daysBetween, nowIso, ymd } from '../../shared/time.mjs';
import * as store from './store.mjs';
import * as business from '../business/store.mjs';

export const SOURCE = {
  gst: 'sangati.finance.store: fin_gst_entries (SQLite)',
  loans: 'sangati.finance.store: fin_loans (SQLite)',
  goals: 'sangati.finance.store: fin_goals + fin_goal_contributions (SQLite)',
  tax: 'sangati.finance.store: fin_tax_set_asides (SQLite)',
  credit: 'sangati.finance.store: fin_credit_notes (SQLite)',
  receivables: 'sangati.business.store: biz_invoices + biz_payments (SQLite)',
  bank: 'sangati.finance.store: fin_transactions (SQLite)',
};

const monthOf = (d) => String(d || ymd()).slice(0, 7);

// ---- GST ----------------------------------------------------------------

export function recordGstEntry({ on, kind, against = null, taxablePaise, rateBps, taxPaise = null, note = null }) {
  if (!['output', 'input'].includes(kind)) throw new Error('A GST row is either output (on a sale) or input (on a purchase).');
  if (!Number.isFinite(Number(taxablePaise)) || Number(taxablePaise) < 0) throw new Error('A GST row needs the taxable value, in paise.');
  if (!Number.isFinite(Number(rateBps)) || Number(rateBps) < 0) throw new Error('A GST row needs the rate, in basis points (18% is 1800).');
  const tax = taxPaise === null || taxPaise === undefined ? Math.round((Number(taxablePaise) * Number(rateBps)) / 10000) : Number(taxPaise);
  const id = newId('gst');
  run('INSERT INTO fin_gst_entries (id, on_date, kind, against, taxable_paise, rate_bps, tax_paise, note, created_at) VALUES (?,?,?,?,?,?,?,?,?)',
    id, on || ymd(), kind, against, Number(taxablePaise), Number(rateBps), tax, note, nowIso());
  return get('SELECT * FROM fin_gst_entries WHERE id = ?', id);
}

export function gstEntries({ month = null } = {}) {
  const rows = all('SELECT * FROM fin_gst_entries ORDER BY on_date ASC');
  return month ? rows.filter((r) => monthOf(r.on_date) === month) : rows;
}

// The return, built from the rows and from nothing else. Sales and purchases that
// carry no GST row are counted and named, because a return that silently leaves
// them out is worse than one that says it is incomplete.
export function gstReturn({ month = null } = {}) {
  const m = month || monthOf(ymd());
  const rows = gstEntries({ month: m });
  const output = rows.filter((r) => r.kind === 'output');
  const input = rows.filter((r) => r.kind === 'input');
  const outputTax = output.reduce((t, r) => t + r.tax_paise, 0);
  const inputTax = input.reduce((t, r) => t + r.tax_paise, 0);
  const net = outputTax - inputTax;

  const invoices = business.allInvoices({ status: 'all', limit: 500 }).filter((i) => monthOf(i.issued_on) === m);
  const covered = new Set(rows.map((r) => String(r.against || '').toLowerCase()).filter(Boolean));
  const invoicesWithoutGst = invoices.filter((i) => !covered.has(String(i.number).toLowerCase()));

  const purchases = all("SELECT * FROM fin_transactions WHERE direction = 'out' AND substr(posted_on, 1, 7) = ?", m);
  const purchasesWithoutGst = purchases.filter((t) => !covered.has(String(t.id).toLowerCase()) && !covered.has(String(t.counterparty || '').toLowerCase()));

  const [year, mon] = m.split('-').map(Number);
  const next = new Date(Date.UTC(year, mon, 20));
  return {
    month: m,
    output: { rows: output.length, taxable_paise: output.reduce((t, r) => t + r.taxable_paise, 0), tax_paise: outputTax },
    input: { rows: input.length, taxable_paise: input.reduce((t, r) => t + r.taxable_paise, 0), tax_paise: inputTax },
    net_paise: net,
    payable: net > 0,
    invoices_in_month: invoices.length,
    invoices_without_a_gst_row: invoicesWithoutGst.map((i) => i.number).slice(0, 20),
    purchases_in_month: purchases.length,
    purchases_without_a_gst_row: purchasesWithoutGst.length,
    usual_due_on: `${next.getUTCFullYear()}-${String(next.getUTCMonth() + 1).padStart(2, '0')}-${String(next.getUTCDate()).padStart(2, '0')}`,
    entries: rows,
  };
}

// ---- receivables, by age ------------------------------------------------

const BUCKETS = [
  ['not_due', -Infinity, 0],
  ['1_15', 1, 15],
  ['16_30', 16, 30],
  ['31_60', 31, 60],
  ['61_90', 61, 90],
  ['over_90', 91, Infinity],
];

export function receivablesAgeing() {
  const rows = business.allInvoices({ status: 'all', limit: 500 })
    .map((i) => {
      const outstanding = Number(i.amount_paise) - Number(i.paid_paise || 0);
      const late = daysBetween(String(i.due_on).slice(0, 10));
      return { ...i, outstanding_paise: outstanding, days_overdue: late > 0 ? late : 0, days_until_due: late > 0 ? 0 : -late };
    })
    .filter((i) => i.outstanding_paise > 0);
  const buckets = BUCKETS.map(([name, lo, hi]) => {
    const inBucket = rows.filter((r) => r.days_overdue >= lo && r.days_overdue <= hi);
    return {
      bucket: name,
      count: inBucket.length,
      total_paise: inBucket.reduce((t, r) => t + r.outstanding_paise, 0),
      customers: inBucket.map((r) => ({ number: r.number, customer: r.customer || null, outstanding_paise: r.outstanding_paise, days_overdue: r.days_overdue })),
    };
  });
  return {
    invoices_open: rows.length,
    total_outstanding_paise: rows.reduce((t, r) => t + r.outstanding_paise, 0),
    overdue_paise: rows.filter((r) => r.days_overdue > 0).reduce((t, r) => t + r.outstanding_paise, 0),
    oldest_days: rows.length ? Math.max(...rows.map((r) => r.days_overdue)) : 0,
    buckets,
  };
}

// ---- the bank statement, matched ----------------------------------------

export function unmatchedBankRows({ limit = 100 } = {}) {
  return all("SELECT * FROM fin_transactions WHERE matched_ref IS NULL ORDER BY posted_on DESC LIMIT ?", limit);
}

// A match needs the amount to be exact and the date to be near. Two candidates
// that both fit is not a match, it is a question, so nothing is written for it.
export function suggestMatches({ windowDays = 7, limit = 200 } = {}) {
  const rows = unmatchedBankRows({ limit });
  const invoices = business.allInvoices({ status: 'all', limit: 500 })
    .map((i) => ({ kind: 'invoice', ref: i.number, id: i.id, party: i.customer, on: i.issued_on, amount_paise: Number(i.amount_paise) }))
    .filter((i) => i.amount_paise > 0);
  const bills = store.bills({ status: 'due' })
    .map((b) => ({ kind: 'bill', ref: b.id, id: b.id, party: b.vendor, on: b.due_on, amount_paise: Number(b.amount_paise) }));
  const pool = [...invoices, ...bills];
  return rows.map((t) => {
    const candidates = pool.filter((p) => {
      if (p.amount_paise !== Math.abs(Number(t.amount_paise))) return false;
      const gap = Math.abs(daysBetween(String(p.on).slice(0, 10), String(t.posted_on).slice(0, 10)));
      return gap <= windowDays;
    });
    return {
      transaction: { id: t.id, posted_on: t.posted_on, description: t.description, counterparty: t.counterparty, amount_paise: t.amount_paise, direction: t.direction },
      candidates,
      verdict: candidates.length === 1 ? 'one fit' : candidates.length === 0 ? 'nothing fits' : `${candidates.length} fit, so it is a question`,
    };
  });
}

export function recordMatch({ transactionId, kind, ref, note = null }) {
  const t = get('SELECT * FROM fin_transactions WHERE id = ?', transactionId);
  if (!t) throw new Error(`No bank row ${transactionId}.`);
  if (t.matched_ref) throw new Error(`Bank row ${transactionId} is already matched to ${t.matched_ref}.`);
  if (!['invoice', 'bill'].includes(kind)) throw new Error('A match is against an invoice or a bill.');
  run('UPDATE fin_transactions SET matched_ref = ?, matched_kind = ? WHERE id = ?', ref, kind, transactionId);
  return { ...get('SELECT * FROM fin_transactions WHERE id = ?', transactionId), note };
}

// ---- loans --------------------------------------------------------------

function monthlyRate(rateBps) { return Number(rateBps || 0) / 10000 / 12; }

// What is left on a loan, from the rate and the EMI on the row. Declining
// balance, and the arithmetic is named in the result: the lender's own statement
// is the authority on the exact figure.
export function loanBalance(loan) {
  const r = monthlyRate(loan.rate_bps);
  const n = Number(loan.tenure_months || 0);
  const k = Number(loan.emis_paid || 0);
  const P = Number(loan.principal_paise);
  const emi = Number(loan.emi_paise);
  let outstanding;
  if (!r) outstanding = Math.max(0, P - emi * k);
  else {
    const growth = (1 + r) ** k;
    outstanding = Math.max(0, Math.round(P * growth - emi * ((growth - 1) / r)));
  }
  const emisLeft = n ? Math.max(0, n - k) : null;
  const totalLeft = emisLeft === null ? null : emi * emisLeft;
  return {
    ...loan,
    emis_left: emisLeft,
    outstanding_paise: outstanding,
    paid_so_far_paise: emi * k,
    remaining_payments_paise: totalLeft,
    interest_left_paise: totalLeft === null ? null : Math.max(0, totalLeft - outstanding),
    next_due_on: loan.next_due_on || null,
  };
}

export function loans() {
  return all('SELECT * FROM fin_loans ORDER BY created_at').map(loanBalance);
}

export function addLoan({ name, lender = null, principalPaise, rateBps = 0, emiPaise, startedOn = null, tenureMonths = null, emisPaid = 0, nextDueOn = null, notes = null }) {
  if (!String(name || '').trim()) throw new Error('A loan needs a name.');
  if (!Number.isFinite(Number(principalPaise)) || Number(principalPaise) <= 0) throw new Error('A loan needs the amount borrowed, in paise.');
  if (!Number.isFinite(Number(emiPaise)) || Number(emiPaise) <= 0) throw new Error('A loan needs the EMI, in paise.');
  const id = newId('loan');
  run('INSERT INTO fin_loans (id, name, lender, principal_paise, rate_bps, emi_paise, started_on, tenure_months, emis_paid, next_due_on, notes, created_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)',
    id, name, lender, Number(principalPaise), Number(rateBps || 0), Number(emiPaise), startedOn, tenureMonths, Number(emisPaid || 0), nextDueOn, notes, nowIso());
  return get('SELECT * FROM fin_loans WHERE id = ?', id);
}

export function payEmi({ loanId, count = 1 }) {
  const loan = get('SELECT * FROM fin_loans WHERE id = ?', loanId);
  if (!loan) throw new Error(`No loan ${loanId}.`);
  const paid = Number(loan.emis_paid || 0) + Number(count || 1);
  const nextDue = loan.next_due_on ? ymd(addDays(30 * Number(count || 1), new Date(`${String(loan.next_due_on).slice(0, 10)}T00:00:00Z`))) : loan.next_due_on;
  run('UPDATE fin_loans SET emis_paid = ?, next_due_on = ? WHERE id = ?', paid, nextDue, loanId);
  return loanBalance(get('SELECT * FROM fin_loans WHERE id = ?', loanId));
}

// ---- savings goals ------------------------------------------------------

export function goals() {
  return all('SELECT * FROM fin_goals ORDER BY created_at').map((g) => {
    const contributions = all('SELECT * FROM fin_goal_contributions WHERE goal_id = ? ORDER BY on_date ASC', g.id);
    const saved = Number(g.saved_paise || 0);
    const left = Math.max(0, Number(g.target_paise) - saved);
    const plan = Number(g.monthly_plan_paise || 0);
    return {
      ...g,
      saved_paise: saved,
      left_paise: left,
      percent: Number(g.target_paise) ? Math.round((saved / Number(g.target_paise)) * 100) : 0,
      months_left_at_plan: plan ? Math.ceil(left / plan) : null,
      contributions: contributions.length,
      last_contribution_on: contributions.length ? contributions[contributions.length - 1].on_date : null,
      days_to_deadline: g.by_on ? -daysBetween(String(g.by_on).slice(0, 10)) : null,
    };
  });
}

export function addGoal({ name, targetPaise, byOn = null, monthlyPlanPaise = null, savedPaise = 0, notes = null }) {
  if (!String(name || '').trim()) throw new Error('A goal needs a name.');
  if (!Number.isFinite(Number(targetPaise)) || Number(targetPaise) <= 0) throw new Error('A goal needs a target, in paise.');
  const id = newId('goal');
  run('INSERT INTO fin_goals (id, name, target_paise, saved_paise, by_on, monthly_plan_paise, notes, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?,?)',
    id, name, Number(targetPaise), Number(savedPaise || 0), byOn, monthlyPlanPaise, notes, nowIso(), nowIso());
  return goals().find((g) => g.id === id);
}

export function contributeToGoal({ goalRef, amountPaise, on = null, note = null }) {
  const all_ = all('SELECT * FROM fin_goals');
  const s = String(goalRef).toLowerCase();
  const goal = all_.find((g) => g.id === goalRef) || all_.find((g) => String(g.name).toLowerCase().includes(s));
  if (!goal) throw new Error(`No savings goal matching "${goalRef}".`);
  if (!Number.isFinite(Number(amountPaise)) || Number(amountPaise) === 0) throw new Error('A contribution needs an amount, in paise.');
  run('INSERT INTO fin_goal_contributions (id, goal_id, amount_paise, on_date, note) VALUES (?,?,?,?,?)',
    newId('gct'), goal.id, Number(amountPaise), on || ymd(), note);
  run('UPDATE fin_goals SET saved_paise = saved_paise + ?, updated_at = ? WHERE id = ?', Number(amountPaise), nowIso(), goal.id);
  return goals().find((g) => g.id === goal.id);
}

// ---- tax set aside ------------------------------------------------------
//
// Money comes in, a share of it is put aside for tax. The receipts figure comes
// from the book: the payments recorded in that month. The rate is the owner's,
// never ours, and the rate used is written on the row.
export function receiptsForMonth(month) {
  // Money received against an invoice first. Only when none was recorded does the
  // bank feed stand in, and the result says which one was used, so a payment that
  // is in both places is never counted twice.
  const payments = all("SELECT * FROM biz_payments WHERE substr(paid_on, 1, 7) = ?", month);
  const sales = payments.filter((p) => Number(p.amount_paise) > 0);
  if (sales.length) {
    return {
      source: 'payments recorded against invoices',
      payments: sales.length,
      total_paise: sales.reduce((t, p) => t + Number(p.amount_paise), 0),
    };
  }
  const credits = all("SELECT * FROM fin_transactions WHERE direction = 'in' AND substr(posted_on, 1, 7) = ?", month);
  return {
    source: 'bank credits, because no payment was recorded against an invoice this month',
    payments: credits.length,
    total_paise: credits.reduce((t, c) => t + Number(c.amount_paise), 0),
  };
}

export function setAsideTax({ month = null, rateBps, note = null }) {
  const m = month || monthOf(ymd());
  if (!Number.isFinite(Number(rateBps)) || Number(rateBps) < 0 || Number(rateBps) > 10000) throw new Error('The rate is in basis points, from 0 to 10000 (18% is 1800).');
  const receipts = receiptsForMonth(m);
  const amount = Math.round((receipts.total_paise * Number(rateBps)) / 10000);
  const id = newId('tax');
  run('INSERT INTO fin_tax_set_asides (id, for_month, receipts_paise, rate_bps, set_aside_paise, on_date, note) VALUES (?,?,?,?,?,?,?)',
    id, m, receipts.total_paise, Number(rateBps), amount, ymd(), note);
  return { row: get('SELECT * FROM fin_tax_set_asides WHERE id = ?', id), receipts };
}

export function taxSetAside({ months = 6 } = {}) {
  const rows = all('SELECT * FROM fin_tax_set_asides ORDER BY for_month DESC');
  const byMonth = new Map();
  for (const r of rows) {
    const cur = byMonth.get(r.for_month) || { month: r.for_month, receipts_paise: r.receipts_paise, set_aside_paise: 0, rows: [] };
    cur.set_aside_paise += r.set_aside_paise;
    cur.rows.push({ on: r.on_date, rate_bps: r.rate_bps, set_aside_paise: r.set_aside_paise, note: r.note });
    byMonth.set(r.for_month, cur);
  }
  return [...byMonth.values()].slice(0, months);
}

// ---- payables, in the order to pay them ---------------------------------

export function payables() {
  const due = store.bills({ status: 'due' })
    .map((b) => ({ ...b, days_left: -daysBetween(String(b.due_on).slice(0, 10)), overdue: daysBetween(String(b.due_on).slice(0, 10)) > 0 }))
    .sort((a, b) => a.days_left - b.days_left);
  const byVendor = new Map();
  for (const b of due) {
    const cur = byVendor.get(b.vendor) || { vendor: b.vendor, total_paise: 0, bills: 0, oldest_due: b.due_on };
    cur.total_paise += Number(b.amount_paise);
    cur.bills += 1;
    if (b.due_on < cur.oldest_due) cur.oldest_due = b.due_on;
    byVendor.set(b.vendor, cur);
  }
  return { due, byVendor: [...byVendor.values()].sort((a, b) => b.total_paise - a.total_paise) };
}

// ---- credit notes and refunds -------------------------------------------

export function addCreditNote({ customer = null, against = null, reason = null, amountPaise, issuedOn = null, notes = null }) {
  if (!Number.isFinite(Number(amountPaise)) || Number(amountPaise) <= 0) throw new Error('A credit note needs an amount, in paise.');
  const count = all('SELECT count(*) AS n FROM fin_credit_notes')[0].n;
  const number = `CN-${1001 + Number(count)}`;
  const id = newId('cn');
  run('INSERT INTO fin_credit_notes (id, number, customer, against, reason, amount_paise, issued_on, status, refunded_on, refund_mode, notes, created_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)',
    id, number, customer, against, reason, Number(amountPaise), issuedOn || ymd(), 'open', null, null, notes, nowIso());
  return get('SELECT * FROM fin_credit_notes WHERE id = ?', id);
}

export function creditNotes({ status = 'all' } = {}) {
  const rows = all('SELECT * FROM fin_credit_notes ORDER BY issued_on DESC');
  return status === 'all' ? rows : rows.filter((r) => r.status === status);
}

export function refundCreditNote({ noteId, mode = 'cash', on = null }) {
  const row = get('SELECT * FROM fin_credit_notes WHERE id = ?', noteId);
  if (!row) throw new Error(`No credit note ${noteId}.`);
  if (row.status === 'refunded') throw new Error(`Credit note ${row.number} was already refunded on ${row.refunded_on}.`);
  run("UPDATE fin_credit_notes SET status = 'refunded', refunded_on = ?, refund_mode = ? WHERE id = ?", on || ymd(), mode, noteId);
  return get('SELECT * FROM fin_credit_notes WHERE id = ?', noteId);
}

// ---- the month, closed --------------------------------------------------
//
// Not a closing entry: a list of what does not add up yet, so the close is a
// decision someone makes rather than a button that says done.
export function monthlyClose({ month = null } = {}) {
  const m = month || monthOf(ymd());
  const bank = all('SELECT * FROM fin_transactions WHERE substr(posted_on, 1, 7) = ?', m);
  const uncategorised = bank.filter((t) => !t.category);
  const unmatched = bank.filter((t) => !t.matched_ref);
  const gst = gstReturn({ month: m });
  const ageing = receivablesAgeing();
  const pay = payables();
  const notes = creditNotes({ status: 'open' });
  const loansDue = loans().filter((l) => l.next_due_on && monthOf(l.next_due_on) === m);
  const goalsBehind = goals().filter((g) => g.days_to_deadline !== null && g.days_to_deadline < 0 && g.left_paise > 0);

  const open = [];
  if (uncategorised.length) open.push({ what: 'bank rows with no category', count: uncategorised.length });
  if (unmatched.length) open.push({ what: 'bank rows not matched to an invoice or a bill', count: unmatched.length });
  if (gst.invoices_without_a_gst_row.length) open.push({ what: 'invoices with no GST row', count: gst.invoices_without_a_gst_row.length });
  if (pay.overdue?.length || pay.due.filter((b) => b.overdue).length) open.push({ what: 'bills past their due date', count: pay.due.filter((b) => b.overdue).length });
  if (ageing.overdue_paise > 0) open.push({ what: 'money owed to the shop past its due date', count: ageing.buckets.filter((b) => b.bucket !== 'not_due').reduce((t, b) => t + b.count, 0) });
  if (notes.length) open.push({ what: 'credit notes not yet refunded or set against a bill', count: notes.length });
  if (loansDue.length) open.push({ what: 'EMIs falling due this month', count: loansDue.length });
  if (goalsBehind.length) open.push({ what: 'savings goals past their date with money still to save', count: goalsBehind.length });

  return {
    month: m,
    bank_rows: bank.length,
    income_paise: bank.filter((t) => t.direction === 'in').reduce((t, x) => t + Number(x.amount_paise), 0),
    spend_paise: bank.filter((t) => t.direction === 'out').reduce((t, x) => t + Number(x.amount_paise), 0),
    gst_net_paise: gst.net_paise,
    receivables_outstanding_paise: ageing.total_outstanding_paise,
    payables_due_paise: pay.due.reduce((t, b) => t + Number(b.amount_paise), 0),
    not_reconciled: open,
    clean: open.length === 0,
  };
}
