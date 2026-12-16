// The deeper half of finance: GST, ageing, the bank statement, loans, goals, tax
// set aside, payables, credit notes and the monthly close. Every write stops for
// one yes, and no tax rate or balance is ever stated as authoritative.

import { z } from 'zod';
import { ToolError } from '../../shared/registry.mjs';
import { inr } from '../../shared/format.mjs';
import * as store from './store.mjs';
import * as extra from './extras.mjs';
import { nothingYet } from '../../shared/nothing-yet.mjs';

export const financeExtraTools = [
  {
    name: 'record_gst_entry',
    title: 'Record the GST on one bill or invoice',
    scope: 'A',
    status: 'ours',
    built: 'real',
    description: 'Writes the tax on one sale (output) or one purchase (input): the taxable value, the rate and the tax. The tax is computed from the two and shown, so the figure on the row can be checked. It stops for one yes because it writes a tax figure.',
    source: extra.SOURCE.gst,
    input: {
      on: z.string().optional().describe('YYYY-MM-DD the supply happened. Defaults to today.'),
      kind: z.enum(['output', 'input']).describe('output for a sale, input for a purchase.'),
      against: z.string().optional().describe('The invoice number, bill id or vendor this belongs to.'),
      taxable_paise: z.number().int().min(0),
      rate_bps: z.number().int().min(0).max(10000).describe('The rate in basis points: 18% is 1800, 5% is 500.'),
      tax_paise: z.number().int().min(0).optional().describe('Only when the bill states the tax and it differs from the arithmetic.'),
      note: z.string().optional(),
    },
    approvalSpec: (args) => ({
      action: 'record_gst_entry', recipient: args.against || 'own-store', channel: 'own-store',
      words: `${args.kind === 'output' ? 'Output' : 'Input'} GST on ${inr(args.taxable_paise)} at ${(args.rate_bps / 100).toFixed(2)}%${args.against ? ` (${args.against})` : ''}`,
      payload: { kind: args.kind, taxable_paise: args.taxable_paise, rate_bps: args.rate_bps },
    }),
    handler: (args) => {
      const row = extra.recordGstEntry({
        on: args.on || null, kind: args.kind, against: args.against || null,
        taxablePaise: args.taxable_paise, rateBps: args.rate_bps, taxPaise: args.tax_paise ?? null, note: args.note || null,
      });
      return {
        data: {
          entry: { ...row, taxable_display: inr(row.taxable_paise), tax_display: inr(row.tax_paise) },
          arithmetic: `${inr(row.taxable_paise)} x ${(row.rate_bps / 100).toFixed(2)}% = ${inr(row.tax_paise)}${args.tax_paise !== undefined ? ' (the tax on the bill, not the arithmetic)' : ''}`,
          undo: 'A tax row is never deleted: it is what the month\'s return is built from, and removing it after the return was filed would leave the two disagreeing. If it was recorded wrong, record the correcting row (finance gst, op record) with the difference and a note saying why, so the month still adds up.'
        },
      };
    },
    summary: (a, env) => `${env?.data?.entry?.kind || a.kind} GST ${env?.data?.entry?.tax_display || ''}`,
  },
  {
    name: 'prepare_gst_return',
    title: 'Prepare the GST return for a month',
    scope: 'D',
    status: 'ours',
    built: 'real',
    description: 'Adds up the output and input tax rows for one month, gives the net, and names the invoices and purchases in that month that carry no GST row, so the return is not read as complete when it is not. It does not file anything and it does not state a rate: every figure comes from a row the owner wrote.',
    source: extra.SOURCE.gst,
    input: { month: z.string().optional().describe('YYYY-MM. Defaults to this month.') },
    handler: ({ month }) => {
      const out = extra.gstReturn({ month: month || null });
      return {
        data: {
          ...out,
          output_tax_display: inr(out.output.tax_paise),
          input_tax_display: inr(out.input.tax_paise),
          net_display: inr(Math.abs(out.net_paise)),
          summary: out.payable
            ? `Output ${inr(out.output.tax_paise)} minus input ${inr(out.input.tax_paise)} leaves ${inr(out.net_paise)} to pay.`
            : `Input ${inr(out.input.tax_paise)} is more than output ${inr(out.output.tax_paise)} by ${inr(Math.abs(out.net_paise))}, which is a credit to carry.`,
          caveat: 'Built only from the GST rows recorded here. It is not a filed return, the rate is the owner\'s, and the portal and the CA are the authority. The date shown is the usual one for a monthly return, not a legal promise.',
        },
      };
    },
    summary: (a, env) => `${env?.data?.month || a.month}: ${env?.data?.net_display || ''} net`,
  },
  {
    name: 'read_receivables_ageing',
    title: 'Read what customers owe, by how late it is',
    scope: 'R',
    status: 'ours',
    built: 'real',
    description: 'Every unpaid invoice in buckets: not due yet, 1 to 15 days late, 16 to 30, 31 to 60, 61 to 90, and past 90, with the total in each and the customers in it. The age is counted from the due date on the invoice, and a part-paid invoice sits in the bucket with what is actually left.',
    source: extra.SOURCE.receivables,
    input: {},
    handler: () => {
      const out = extra.receivablesAgeing();
      return {
        data: {
          ...out,
          total_outstanding_display: inr(out.total_outstanding_paise),
          overdue_display: inr(out.overdue_paise),
          buckets: out.buckets.map((b) => ({
            ...b,
            total_display: inr(b.total_paise),
            customers: b.customers.map((c) => ({ ...c, outstanding_display: inr(c.outstanding_paise) })),
          })),
          reading: 'Counted from the due date on each invoice, on the amounts still owed. An invoice nobody recorded is not in the total.',
        },
      };
    },
    summary: (a, env) => `${env?.data?.total_outstanding_display || ''} outstanding`,
  },
  {
    name: 'suggest_bank_matches',
    title: 'Suggest which invoice or bill a bank row settled',
    scope: 'R',
    status: 'ours',
    built: 'real',
    description: 'For each bank row not yet matched, lists the invoices and bills whose amount is exactly the same and whose date is within a week. One fit is a suggestion, two fits is a question, and nothing is written here: match_bank_row records the answer after a yes.',
    source: extra.SOURCE.bank,
    input: {
      window_days: z.number().int().min(0).max(30).default(7),
      limit: z.number().int().min(1).max(200).default(50),
    },
    handler: ({ window_days = 7, limit = 50 }) => {
      const rows = extra.suggestMatches({ windowDays: window_days, limit });
      return {
        data: {
          window_days,
          unmatched_rows: rows.length,
          nothing_yet: rows.length ? undefined : nothingYet('a bank row to match', 'Importing a bank statement is what puts rows here, and it is a separate step.'),
          one_fit: rows.filter((r) => r.verdict === 'one fit'),
          ambiguous: rows.filter((r) => r.candidates.length > 1),
          nothing_fits: rows.filter((r) => !r.candidates.length),
          all: rows.map((r) => ({
            ...r,
            transaction: { ...r.transaction, amount_display: inr(r.transaction.amount_paise) },
            candidates: r.candidates.map((c) => ({ ...c, amount_display: inr(c.amount_paise) })),
          })),
          reading: 'Matched on the exact amount and a date within the window. Two rows with the same amount are the common case in a shop, so a tie is left as a question rather than guessed.',
        },
      };
    },
    summary: (a, env) => `${env?.data?.one_fit?.length ?? 0} one-fit match(es)`,
  },
  {
    name: 'match_bank_row',
    title: 'Match a bank row to an invoice or a bill',
    scope: 'A',
    status: 'ours',
    built: 'real',
    description: 'Records that one bank row settled one invoice or bill. It stops for one yes, refuses a row that is already matched, and refuses an amount that does not equal the row, because a match that does not add up is worse than no match.',
    source: extra.SOURCE.bank,
    input: {
      transaction_id: z.string(),
      kind: z.enum(['invoice', 'bill']),
      ref: z.string().describe('The invoice number, or the bill id.'),
    },
    approvalSpec: (args) => {
      const rows = extra.suggestMatches({ windowDays: 30, limit: 500 }).find((r) => r.transaction.id === args.transaction_id);
      if (!rows) throw new ToolError('BANK_ROW_NOT_FOUND', `No unmatched bank row ${args.transaction_id}. Read suggest_bank_matches first.`);
      const fit = rows.candidates.find((c) => c.kind === args.kind && (c.ref === args.ref || c.id === args.ref));
      if (!fit) {
        throw new ToolError('NO_SUCH_FIT', `No ${args.kind} ${args.ref} with the same amount (${inr(rows.transaction.amount_paise)}) within 30 days of ${rows.transaction.posted_on}. A match that does not add up is worse than none.`);
      }
      return {
        action: 'match_bank_row', recipient: fit.party || 'own-store', channel: 'own-store',
        words: `${inr(rows.transaction.amount_paise)} on ${rows.transaction.posted_on} settled ${args.kind} ${fit.ref}`,
        payload: { transaction_id: args.transaction_id, kind: args.kind, ref: fit.ref },
      };
    },
    handler: (args) => {
      const rows = extra.suggestMatches({ windowDays: 30, limit: 500 }).find((r) => r.transaction.id === args.transaction_id);
      const fit = rows.candidates.find((c) => c.kind === args.kind && (c.ref === args.ref || c.id === args.ref));
      const row = extra.recordMatch({ transactionId: args.transaction_id, kind: args.kind, ref: fit.ref });
      return { data: { bank_row: { ...row, amount_display: inr(row.amount_paise) }, matched_to: fit, note: 'Recorded against the bank row. Nothing was paid or received by this tool.' } };
    },
    summary: (a, env) => `matched to ${env?.data?.matched_to?.ref || a.ref}`,
  },
  {
    name: 'add_loan',
    title: 'Add a loan or an EMI',
    scope: 'A',
    status: 'ours',
    built: 'real',
    description: 'Writes one loan: what it is, how much was borrowed, the rate, the EMI, the tenure and how many EMIs have gone. It stops for one yes because it writes a money figure. Nothing is paid to any lender from here.',
    source: extra.SOURCE.loans,
    input: {
      name: z.string(),
      principal_paise: z.number().int().min(1),
      emi_paise: z.number().int().min(1),
      rate_bps: z.number().int().min(0).max(10000).describe('Annual rate in basis points: 11.5% is 1150. Zero is a friendly loan.'),
      lender: z.string().optional(),
      started_on: z.string().optional().describe('YYYY-MM-DD.'),
      tenure_months: z.number().int().min(1).max(600).optional(),
      emis_paid: z.number().int().min(0).max(600).default(0),
      next_due_on: z.string().optional().describe('YYYY-MM-DD of the next EMI.'),
      notes: z.string().optional(),
    },
    approvalSpec: (args) => ({
      action: 'add_loan', recipient: args.lender || 'own-store', channel: 'own-store',
      words: `${args.name}: ${inr(args.principal_paise)} at ${(args.rate_bps / 100).toFixed(2)}%, EMI ${inr(args.emi_paise)}`,
      payload: { name: args.name, principal_paise: args.principal_paise, emi_paise: args.emi_paise },
    }),
    handler: (args) => {
      const row = extra.addLoan({
        name: args.name, lender: args.lender || null, principalPaise: args.principal_paise,
        rateBps: args.rate_bps, emiPaise: args.emi_paise, startedOn: args.started_on || null,
        tenureMonths: args.tenure_months ?? null, emisPaid: args.emis_paid ?? 0,
        nextDueOn: args.next_due_on || null, notes: args.notes || null,
      });
      return { data: { loan: extra.loanBalance(row), principal_display: inr(row.principal_paise), emi_display: inr(row.emi_paise),
        undo: 'A loan is money the shop owes, so there is no delete: the row is the record a lender and an accountant both read. A loan typed by mistake is corrected by recording the right one and saying in its note what it replaces, not by removing this one.' } };
    },
    summary: (a, env) => `${env?.data?.loan?.name || a.name} added`,
  },
  {
    name: 'read_loans',
    title: 'Read the loans and what is left on each',
    scope: 'R',
    status: 'ours',
    built: 'real',
    description: 'Every loan with the EMIs paid and left, what is still owed, what the remaining payments add up to and how much of that is interest, and the monthly EMI total. The balance is declining-balance arithmetic on the rate and the EMI on the row, and it says so: the lender\'s statement is the authority.',
    source: extra.SOURCE.loans,
    input: {},
    handler: () => {
      const rows = extra.loans();
      const monthly = rows.reduce((t, l) => t + Number(l.emi_paise), 0);
      return {
        data: {
          count: rows.length,
          monthly_emi_display: inr(monthly),
          nothing_yet: rows.length ? undefined : nothingYet('a loan', 'finance loans (op add)'),
          total_outstanding_display: inr(rows.reduce((t, l) => t + l.outstanding_paise, 0)),
          loans: rows.map((l) => ({
            id: l.id, name: l.name, lender: l.lender, principal_display: inr(l.principal_paise),
            rate: `${(l.rate_bps / 100).toFixed(2)}%`, emi_display: inr(l.emi_paise),
            emis_paid: l.emis_paid, emis_left: l.emis_left,
            principal_paise: l.principal_paise, outstanding_paise: l.outstanding_paise,
            outstanding_display: inr(l.outstanding_paise),
            remaining_payments_display: l.remaining_payments_paise === null ? null : inr(l.remaining_payments_paise),
            interest_left_display: l.interest_left_paise === null ? null : inr(l.interest_left_paise),
            next_due_on: l.next_due_on,
          })),
          reading: 'Balance is declining-balance arithmetic on the rate and EMI written on each loan, not a lender statement. A prepayment or a rate change makes it wrong until the row is updated.',
        },
      };
    },
    summary: (a, env) => `${env?.data?.count ?? 0} loan(s), ${env?.data?.total_outstanding_display || ''} left`,
  },
  {
    name: 'pay_emi',
    title: 'Record an EMI paid',
    scope: 'A',
    status: 'ours',
    built: 'real',
    description: 'Records that one or more EMIs went out, moves the next due date on, and shows the balance after. It stops for one yes because it writes a payment. It does not move money: the debit happens at the bank.',
    source: extra.SOURCE.loans,
    input: {
      loan_id: z.string(),
      count: z.number().int().min(1).max(12).default(1),
    },
    approvalSpec: (args) => {
      const row = extra.loans().find((l) => l.id === args.loan_id);
      if (!row) throw new ToolError('LOAN_NOT_FOUND', `No loan ${args.loan_id}.`);
      return {
        action: 'pay_emi', recipient: row.lender || row.name, channel: 'own-store',
        words: `${row.name}: ${args.count || 1} EMI of ${inr(row.emi_paise)} recorded as paid`,
        payload: { loan_id: row.id, count: args.count || 1 },
      };
    },
    handler: (args) => {
      const after = extra.payEmi({ loanId: args.loan_id, count: args.count || 1 });
      return {
        data: {
          loan: after,
          outstanding_display: inr(after.outstanding_paise),
          note: 'Recorded here. The bank made the debit, not this tool.',
        },
      };
    },
    summary: (a, env) => `${env?.data?.loan?.name || a.loan_id} paid`,
  },
  {
    name: 'add_savings_goal',
    title: 'Add a savings goal',
    scope: 'A',
    status: 'ours',
    built: 'real',
    description: 'Writes one thing being saved for, with the target, the date it is wanted by and how much goes in a month. It stops for one yes because it writes a money plan.',
    source: extra.SOURCE.goals,
    input: {
      name: z.string(),
      target_paise: z.number().int().min(1),
      by_on: z.string().optional().describe('YYYY-MM-DD, when the money is wanted.'),
      monthly_plan_paise: z.number().int().min(0).optional(),
      saved_paise: z.number().int().min(0).default(0).describe('What is already put away for it.'),
      notes: z.string().optional(),
    },
    approvalSpec: (args) => ({
      action: 'add_savings_goal', recipient: 'own-store', channel: 'own-store',
      words: `Save ${inr(args.target_paise)} for ${args.name}${args.by_on ? ` by ${args.by_on}` : ''}`,
      payload: { name: args.name, target_paise: args.target_paise },
    }),
    handler: (args) => {
      const goal = extra.addGoal({
        name: args.name, targetPaise: args.target_paise, byOn: args.by_on || null,
        monthlyPlanPaise: args.monthly_plan_paise ?? null, savedPaise: args.saved_paise ?? 0, notes: args.notes || null,
      });
      return { data: { goal: { ...goal, target_display: inr(goal.target_paise), saved_display: inr(goal.saved_paise) },
        undo: 'There is no delete for a goal: money put into it is recorded against it, and removing the goal would leave those contributions pointing at nobody. A goal no longer wanted is left in place, and the progress read (finance savings, op goals) shows what is still in it.' } };
    },
    summary: (a, env) => `goal ${env?.data?.goal?.name || a.name}`,
  },
  {
    name: 'save_towards_goal',
    title: 'Put money into a savings goal',
    scope: 'A',
    status: 'ours',
    built: 'real',
    description: 'Records one amount put aside for a goal, on a date, and shows the progress after. It stops for one yes because it writes a money figure. Nothing is transferred: the money moved at the bank or the wallet.',
    source: extra.SOURCE.goals,
    input: {
      goal: z.string().describe('The goal name or id.'),
      amount_paise: z.number().int().describe('Negative takes money back out, when a goal has to be dipped into.'),
      on: z.string().optional().describe('YYYY-MM-DD. Defaults to today.'),
      note: z.string().optional(),
    },
    approvalSpec: (args) => {
      const found = extra.goals().find((g) => g.id === args.goal || String(g.name).toLowerCase().includes(String(args.goal).toLowerCase()));
      if (!found) throw new ToolError('GOAL_NOT_FOUND', `No savings goal matching "${args.goal}".`);
      return {
        action: 'save_towards_goal', recipient: 'own-store', channel: 'own-store',
        words: `${inr(args.amount_paise)} towards ${found.name}`,
        payload: { goal: found.id, amount_paise: args.amount_paise },
      };
    },
    handler: (args) => {
      const goal = extra.contributeToGoal({ goalRef: args.goal, amountPaise: args.amount_paise, on: args.on || null, note: args.note || null });
      return {
        data: {
          goal: { ...goal, target_display: inr(goal.target_paise), saved_display: inr(goal.saved_paise), left_display: inr(goal.left_paise) },
          progress: `${goal.percent}% there, ${inr(goal.left_paise)} to go${goal.months_left_at_plan ? `, about ${goal.months_left_at_plan} ${goal.months_left_at_plan === 1 ? 'month' : 'months'} at the plan` : ''}.`,
        },
      };
    },
    summary: (a, env) => `${env?.data?.goal?.name || a.goal}: ${env?.data?.goal?.percent ?? 0}%`,
  },
  {
    name: 'read_savings_goals',
    title: 'Read the savings goals and how far along they are',
    scope: 'R',
    status: 'ours',
    built: 'real',
    description: 'Each goal with what is saved against the target, the percentage, how much is left, how many months that takes at the planned monthly amount, the last contribution, and whether the date has passed with money still to save.',
    source: extra.SOURCE.goals,
    input: {},
    handler: () => {
      const rows = extra.goals();
      return {
        data: {
          count: rows.length,
          goals: rows.map((g) => ({
            id: g.id, name: g.name, target_display: inr(g.target_paise), saved_display: inr(g.saved_paise),
            left_display: inr(g.left_paise), percent: g.percent, months_left_at_plan: g.months_left_at_plan,
            by_on: g.by_on, days_to_deadline: g.days_to_deadline, last_contribution_on: g.last_contribution_on,
            behind: g.days_to_deadline !== null && g.days_to_deadline < 0 && g.left_paise > 0,
          })),
          reading: 'Progress is the contributions recorded here, nothing else. Money put aside that was never recorded is not in the number.',
        },
      };
    },
    summary: (a, env) => `${env?.data?.count ?? 0} goal(s)`,
  },
  {
    name: 'set_aside_tax',
    title: 'Set aside a share of the month for tax',
    scope: 'A',
    status: 'ours',
    built: 'real',
    description: 'Takes the payments recorded in a month, applies the rate the owner gives, and records what to put aside for tax. The rate is the owner\'s, never this tool\'s, and the receipts figure is the sum of the payments on the book for that month. It stops for one yes because it writes a money figure.',
    source: extra.SOURCE.tax,
    input: {
      month: z.string().optional().describe('YYYY-MM. Defaults to this month.'),
      rate_bps: z.number().int().min(0).max(10000).describe('The share to set aside, in basis points: 30% is 3000.'),
      note: z.string().optional(),
    },
    approvalSpec: (args) => {
      const receipts = extra.receiptsForMonth(args.month || new Date().toISOString().slice(0, 7));
      return {
        action: 'set_aside_tax', recipient: 'own-store', channel: 'own-store',
        words: `Set aside ${(args.rate_bps / 100).toFixed(2)}% of ${inr(receipts.total_paise)} received in ${args.month || 'this month'}`,
        payload: { month: args.month || null, rate_bps: args.rate_bps },
      };
    },
    handler: (args) => {
      const out = extra.setAsideTax({ month: args.month || null, rateBps: args.rate_bps, note: args.note || null });
      return {
        data: {
          set_aside: { ...out.row, amount_display: inr(out.row.set_aside_paise) },
          receipts_display: inr(out.receipts.total_paise),
          receipts_payments: out.receipts.payments,
          receipts_source: out.receipts.source,
          arithmetic: `${inr(out.receipts.total_paise)} received (${out.receipts.source}) x ${(args.rate_bps / 100).toFixed(2)}% = ${inr(out.row.set_aside_paise)}`,
          caveat: 'Receipts are the payments recorded on the book for that month. Cash that never went through the book is not counted, and the rate is the owner\'s own judgement, not advice.',
          undo: 'The figure is a record of what was set aside, so it is not deleted. Setting it again for the same month (finance savings, op set_aside_tax) replaces the rate and leaves the earlier arithmetic in the record.'
        },
      };
    },
    summary: (a, env) => `${env?.data?.set_aside?.amount_display || ''} set aside`,
  },
  {
    name: 'read_tax_set_aside',
    title: 'Read what has been set aside for tax',
    scope: 'R',
    status: 'ours',
    built: 'real',
    description: 'By month: what was received on the book, what has been set aside, the rates used and the date of each set-aside. It does not know the actual tax liability, and it says so rather than implying the figure is the bill.',
    source: extra.SOURCE.tax,
    input: { months: z.number().int().min(1).max(24).default(6) },
    handler: ({ months = 6 }) => {
      const rows = extra.taxSetAside({ months });
      return {
        data: {
          nothing_yet: rows.length ? undefined : nothingYet('money set aside for tax', 'finance savings (op set_aside_tax)'),
          months: rows.map((m) => ({ ...m, receipts_display: inr(m.receipts_paise), set_aside_display: inr(m.set_aside_paise) })),
          total_set_aside_display: inr(rows.reduce((t, m) => t + m.set_aside_paise, 0)),
          reading: 'What was put aside, month by month. The tax actually due comes from the GST rows and the year\'s income, and the CA works it out.',
        },
      };
    },
    summary: (a, env) => `${env?.data?.total_set_aside_display || ''} set aside`,
  },
  {
    name: 'read_payables',
    title: 'Read the bills in the order to pay them',
    scope: 'R',
    status: 'ours',
    built: 'real',
    description: 'The bills that are due, oldest first, with how many days are left or how late they are, plus the total owed to each vendor so one payment can clear several. Paying is not done here: manage_bills_and_payments records a payment that was already made.',
    source: 'sangati.finance.store: fin_bills (SQLite)',
    input: { include_paid: z.boolean().default(false) },
    handler: ({ include_paid = false }) => {
      const out = extra.payables();
      const paid = include_paid ? store.bills({ status: 'paid' }).slice(0, 20) : [];
      return {
        data: {
          due_count: out.due.length,
          due_total_display: inr(out.due.reduce((t, b) => t + Number(b.amount_paise), 0)),
          overdue_count: out.due.filter((b) => b.overdue).length,
          nothing_yet: out.due.length ? undefined : nothingYet('a bill to pay', 'finance bills (op add)'),
          pay_in_this_order: out.due.map((b) => ({
            id: b.id, vendor: b.vendor, description: b.description, amount_display: inr(b.amount_paise),
            due_on: b.due_on, days_left: b.days_left, overdue: b.overdue,
          })),
          by_vendor: out.byVendor.map((v) => ({ vendor: v.vendor, bills: v.bills, total_display: inr(v.total_paise), oldest_due: v.oldest_due })),
          paid_recently: paid.map((b) => ({ vendor: b.vendor, amount_display: inr(b.amount_paise), paid_on: b.paid_on })),
          reading: 'Ordered by the due date on the bill, not by how loudly anyone asked. A vendor who is owed the most is shown separately.',
        },
      };
    },
    summary: (a, env) => `${env?.data?.due_count ?? 0} bill(s) due`,
  },
  {
    name: 'add_credit_note',
    title: 'Issue a credit note',
    scope: 'A',
    status: 'ours',
    built: 'real',
    description: 'Writes a credit note against a customer or an invoice: the number, what it is for, the amount and the date. It stops for one yes because it writes a money figure. It does not send the note and it does not move money.',
    source: extra.SOURCE.credit,
    input: {
      amount_paise: z.number().int().min(1),
      customer: z.string().optional(),
      against: z.string().optional().describe('The invoice number it credits.'),
      reason: z.string().optional(),
      issued_on: z.string().optional().describe('YYYY-MM-DD. Defaults to today.'),
      notes: z.string().optional(),
    },
    approvalSpec: (args) => ({
      action: 'add_credit_note', recipient: args.customer || 'own-store', channel: 'own-store',
      words: `Credit note for ${inr(args.amount_paise)}${args.customer ? ` to ${args.customer}` : ''}${args.against ? ` against ${args.against}` : ''}${args.reason ? `: ${args.reason}` : ''}`,
      payload: { amount_paise: args.amount_paise, customer: args.customer || null },
    }),
    handler: (args) => {
      const row = extra.addCreditNote({
        customer: args.customer || null, against: args.against || null, reason: args.reason || null,
        amountPaise: args.amount_paise, issuedOn: args.issued_on || null, notes: args.notes || null,
      });
      return { data: { credit_note: { ...row, amount_display: inr(row.amount_paise) }, note: 'Written here. Nothing was sent and nothing was refunded yet.',
        undo: 'A credit note is a numbered money document, so there is no delete: it is the paper the customer may be holding. One issued by mistake is answered by recording what actually happened against it (finance bills, op credit_notes shows what is still open), not by removing the number.' } };
    },
    summary: (a, env) => `${env?.data?.credit_note?.number || ''} for ${env?.data?.credit_note?.amount_display || ''}`,
  },
  {
    name: 'read_credit_notes',
    title: 'Read the credit notes and what is still open',
    scope: 'R',
    status: 'ours',
    built: 'real',
    description: 'Credit notes issued, with the amount, who they were for, what they were against, and whether the money has gone back yet. A note marked refunded carries the date and the mode; an open one has neither.',
    source: extra.SOURCE.credit,
    input: { status: z.enum(['open', 'refunded', 'all']).default('all') },
    handler: ({ status = 'all' }) => {
      const rows = extra.creditNotes({ status });
      return {
        data: {
          count: rows.length,
          open_total_display: inr(rows.filter((r) => r.status === 'open').reduce((t, r) => t + Number(r.amount_paise), 0)),
          notes: rows.map((r) => ({ ...r, amount_display: inr(r.amount_paise) })),
          reading: 'Only credit notes written here. A refund given in cash with no note is not in this list.',
        },
      };
    },
    summary: (a, env) => `${env?.data?.count ?? 0} credit note(s)`,
  },
  {
    name: 'monthly_close',
    title: 'Close the month, and say what does not add up',
    scope: 'D',
    status: 'ours',
    built: 'real',
    description: 'One page for the month: what came in and went out on the bank rows, the GST net, what customers owe and what is owed to vendors, and a list of what is not reconciled, uncategorised bank rows, unmatched rows, invoices with no GST row, late bills, open credit notes, EMIs and goals behind. It writes nothing: the close is a decision, not a button.',
    source: extra.SOURCE.bank,
    input: { month: z.string().optional().describe('YYYY-MM. Defaults to this month.') },
    handler: ({ month }) => {
      const out = extra.monthlyClose({ month: month || null });
      return {
        data: {
          ...out,
          income_display: inr(out.income_paise),
          spend_display: inr(out.spend_paise),
          gst_net_display: inr(Math.abs(out.gst_net_paise)),
          receivables_display: inr(out.receivables_outstanding_paise),
          payables_display: inr(out.payables_due_paise),
          verdict: out.clean ? 'Nothing is left open for this month on the rows that exist.' : `${out.not_reconciled.length} thing(s) are still open before this month can be called closed.`,
          caveat: 'This reads the book as it stands. It does not post a closing entry, and a month with nothing recorded will read as clean while being empty.',
        },
      };
    },
    summary: (a, env) => `${env?.data?.month || ''}: ${env?.data?.clean ? 'clean' : `${env?.data?.not_reconciled?.length || 0} open`}`,
  },

  {
    name: 'compare_months',
    title: 'This month against last month, by category',
    description: 'Spending recorded as bank rows, category by category, this month against last month, biggest change first. A category that appears in only one of the two months is shown against zero rather than dropped. Reads only, and it counts what was entered, not what was spent in cash.',
    scope: 'R',
    status: 'ours',
    built: 'real',
    source: store.SOURCE.transactions,
    input: { month: z.string().optional().describe('YYYY-MM to compare. Defaults to this month.') },
    handler: ({ month }) => {
      const out = store.monthAgainstMonth({ month: month || null });
      return {
        data: {
          ...out,
          nothing_yet: out.by_category.length ? undefined : nothingYet('a bank row to compare', 'Importing a bank statement is what puts rows here, and it is a separate step.'),
          by_category: out.by_category.map((c) => ({ ...c, this_month_display: inr(c.this_month_paise), last_month_display: inr(c.last_month_paise) })),
          this_month_display: inr(out.this_month_total_paise),
          last_month_display: inr(out.last_month_total_paise),
        },
      };
    },
    summary: (a, env) => `${a.month || 'this month'}: ${env?.data?.by_category?.length ?? 0} categories`,
  },
  {
    name: 'read_gst_gaps',
    title: 'What is missing before the GST return',
    description: 'The invoices in a month with no GST row recorded against them, the usual date for a monthly return, and the tax rows that are on file. It says plainly that this is not a filed return. Reads only.',
    scope: 'R',
    status: 'ours',
    built: 'real',
    source: store.SOURCE.gst,
    input: { month: z.string().optional().describe('YYYY-MM. Defaults to this month.') },
    handler: ({ month }) => {
      const out = extra.gstReturn({ month: month || null });
      return {
        data: {
          month: out.month,
          usual_due_on: out.usual_due_on,
          entries_on_file: out.entries.length,
          nothing_yet: out.invoices_without_a_gst_row.length ? undefined : nothingYet('an invoice with no GST row against it', 'finance gst (op record) is the call that adds a GST row'),
          invoices_without_a_gst_row: out.invoices_without_a_gst_row,
          net_paise: out.net_paise,
          net_display: inr(Math.abs(out.net_paise)),
          payable: out.payable,
          caveat: 'Built only from the GST rows recorded here. It is not a filed return, the rate is the owner\'s, and the portal and the CA are the authority. The date shown is the usual one for a monthly return, not a legal promise.',
        },
      };
    },
    summary: (a, env) => `${env?.data?.invoices_without_a_gst_row?.length ?? 0} invoice(s) without GST`,
  },
];
