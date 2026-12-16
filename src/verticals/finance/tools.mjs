// Financial management: 4 tools. All four now run against our own store: a
// statement CSV the owner downloaded, the bills they recorded, the tariffs they
// typed in, and the shop's own invoices. No bank feed (India's Account Aggregator
// framework needs a regulated entity), and no tool moves money: the furthest any
// of them goes is a UPI link for the exact amount, which a person taps.

import { cardTools } from './cards.mjs';
import { findTool } from '../../shared/search.mjs';
import { creditScoreTools } from './credit-score.mjs';
import { z } from 'zod';
import { mergedTools } from '../../shared/merge.mjs';
import { ToolError } from '../../shared/registry.mjs';
import { inr } from '../../shared/format.mjs';
import { ymd, isRealDate } from '../../shared/time.mjs';
import * as store from './store.mjs';
import { documentToolsFor } from '../../documents/area-tools.mjs';
import { financeExtraTools } from './tools-extra.mjs';
import { billReminderBody, paymentRequestBody } from './messages.mjs';
import { upiExplain, upiLink } from '../../shared/paylink.mjs';
import { deliver } from '../../shared/transports.mjs';
import { shop } from '../business/seed.mjs';
import * as bizStore from '../business/store.mjs';
import { leavesFor } from '../../shared/leaves.mjs';
import { nothingYet } from '../../shared/nothing-yet.mjs';
function i_am_not_a_prediction() {
  return 'This is arithmetic on recorded history, not a forecast of what will happen.';
}


import { quickFinanceTools } from './quick.mjs';
import { rulesTool } from '../../shared/rules-tool.mjs';

// What a bill is worth in rupees. A bill in another currency carries the rate that
// was taken and the day it was taken, so the rupees are that day's and not
// today's. Used by the approval words and by the write, so the two cannot
// disagree about the number.
function billRupees(args) {
  const foreign = args.currency && String(args.currency).toUpperCase() !== 'INR';
  if (!foreign) return Number(args.amount_paise);
  const fx = Number(args.amount_foreign);
  const rate = Number(args.rate);
  if (!Number.isFinite(fx) || fx <= 0 || !Number.isFinite(rate) || rate <= 0) return NaN;
  return Math.round(fx * 100 * rate);
}

export const financeTools = [
  {
    name: 'track_expenses_and_subscriptions',
    title: 'Track expenses and subscriptions',
    scope: 'R·D',
    status: 'close',
    built: 'real',
    description: 'Imports a bank statement CSV the owner downloaded, categorises each line with fixed rules, and flags what looks like a subscription and what went up in price. Import writes to our own store; nothing is sent anywhere.',
    source: store.SOURCE.statement,
    input: {
      op: z.enum(['summary', 'import', 'categorise', 'subscriptions', 'transactions']).default('summary').describe('summary, import, categorise, subscriptions or transactions'),
      statement_path: z.string().optional().describe('import: the statement CSV, as a path on this machine or a file id from POST /api/v1/files/upload.'),
      account_label: z.string().optional().describe('import: which account this statement is for.'),
      month: z.string().optional().describe('transactions: YYYY-MM. Defaults to the current month.'),
      months: z.number().int().min(1).max(24).default(3).describe('summary: how many months of spending to group.'),
    },
    handler: async ({ op = 'summary', statement_path, account_label, month, months = 3 }, ctx) => {
      if (op === 'import') {
        if (!statement_path) throw new ToolError('NO_FILE', 'import needs statement_path: the CSV you downloaded from the bank.');
        const { refPath } = await import('../../shared/file-ref.mjs');
        const got = await refPath(statement_path, { account: ctx && ctx.account, what: 'statement' });
        const out = store.importStatement({ filePath: got.path, accountLabel: account_label || 'shop current account' });
        return {
          data: {
            ...out,
            reading: `Read ${out.rows_total} row(s), kept ${out.imported}, skipped ${out.skipped}. A skipped row is a duplicate or one this parser could not read; it is never guessed at.`,
            next: 'Run categorise to fill in what the rules can, then subscriptions to see what recurs.',
          },
        };
      }
      if (op === 'categorise') {
        const out = store.categorisePending();
        return { data: { ...out, reading: 'Rules only. Anything the rules do not recognise stays Uncategorised rather than being guessed.' } };
      }
      if (op === 'subscriptions') {
        const rows = store.subscriptions();
        return {
          data: {
            count: rows.length,
            subscriptions: rows.map((s) => ({ ...s, amount_display: inr(s.amount_paise), price_rise_display: s.price_rise ? inr(s.price_rise_paise) : null })),
            reading: 'A subscription here is the same payee charging a similar amount in two or more different months. One charge is never called a subscription.',
          },
        };
      }
      if (op === 'transactions') {
        const key = month || ymd().slice(0, 7);
        const rows = store.transactions({ month: key, limit: 100 });
        return {
          data: {
            month: key, count: rows.length,
            items: rows.map((t) => ({ posted_on: t.posted_on, description: t.description, category: t.category || 'Uncategorised', direction: t.direction, amount_display: inr(t.amount_paise) })),
          },
        };
      }
      const byCategory = store.spendByCategory({ months });
      const subs = store.subscriptions();
      return {
        data: {
          months,
          spend_by_category: byCategory.map((c) => ({ ...c, total_display: inr(c.total_paise) })),
          subscriptions: subs.length,
          price_rises: subs.filter((s) => s.price_rise).map((s) => ({ counterparty: s.counterparty, from: inr(s.amount_paise - s.price_rise_paise), to: inr(s.amount_paise), on: s.last_paid_on })),
          note: 'Only what is in the imported statements. Cash spending never appears in a bank statement, so the shop\'s true outgoings are higher than this.',
        },
      };
    },
    summary: (a, env) => `finance ${a.op || 'summary'}${env?.data?.imported ? `, ${env.data.imported} rows` : ''}`,
  },

{
    name: 'manage_bills_and_payments',
    title: 'Manage bills and payments',
    scope: 'D·A',
    status: 'ours',
    built: 'real',
    description: 'Lists bills and what is due, drafts the reminder, and builds a UPI link for the exact amount. Requesting payment sends that reminder to the customer and stops for one yes, and mark_paid writes down a payment the owner already made. No tool here moves money: the link is tapped by a person.',
    source: store.SOURCE.bills,
    input: {
      op: z.enum(['list', 'add', 'remind', 'payment_link', 'request_payment', 'mark_paid']).default('list'),
      bill_id: z.string().optional().describe('remind, payment_link and request_payment: the bill.'),
      invoice_id: z.string().optional().describe('payment_link: use an invoice instead of a bill.'),
      vendor: z.string().optional().describe('add: who the bill is from.'),
      description: z.string().optional(),
      amount_paise: z.number().int().optional().describe('add: the amount in paise.'),
      due_on: z.string().optional().describe('add: YYYY-MM-DD.'),
      status: z.enum(['due', 'paid', 'all']).default('due').describe('list: which bills.'),
      to: z.string().optional().describe('request_payment: the customer phone number.'),
      currency: z.string().optional().describe('add: the bill\'s own currency, such as USD. Leave it out for rupees.'),
      amount_foreign: z.number().optional().describe('add: the amount in that currency, in whole units, e.g. 240.50.'),
      rate: z.number().optional().describe('add: the rupees one unit of that currency was worth on the day the rate was taken, e.g. 83.2.'),
      rate_on: z.string().optional().describe('add: the day the rate was taken, YYYY-MM-DD. A bill in another currency keeps the rate of its own day, not today\'s.'),
    },
    // Every op that writes the book stops for a yes: adding a bill and recording a
    // payment change what the owner owes or has paid, so they are writes like any
    // other. Reading and drafting do not.
    requiresApproval: (args) => ['request_payment', 'add', 'mark_paid'].includes(args.op),
    approvalSpec: (args) => {
      if (args.op === 'add') {
        // Look before asking: a bill with no vendor, no amount or an unreadable
        // date refuses here rather than after the owner said yes.
        const vendor = String(args.vendor || '').trim();
        if (!vendor) throw new ToolError('NO_VENDOR', 'A bill needs the vendor it is from. Nothing was written.');
        const foreign = args.currency && String(args.currency).toUpperCase() !== 'INR';
        let amount = Number(args.amount_paise);
        if (foreign) {
          const cur = String(args.currency).toUpperCase();
          const fx = Number(args.amount_foreign);
          const rate = Number(args.rate);
          if (!Number.isFinite(fx) || fx <= 0) throw new ToolError('NO_FOREIGN_AMOUNT', `A bill in ${cur} needs amount_foreign: the amount in ${cur}. Nothing was written.`);
          if (!Number.isFinite(rate) || rate <= 0) throw new ToolError('NO_RATE', `A bill in ${cur} needs rate: what one ${cur} was worth in rupees. Nothing was written.`);
          if (!args.rate_on || !isRealDate(String(args.rate_on))) throw new ToolError('NO_RATE_DATE', `A bill in ${cur} needs rate_on: the day that rate was taken, as YYYY-MM-DD. Nothing was written.`);
          amount = Math.round(fx * 100 * rate);
          args.amount_paise = amount;
        }
        if (!Number.isFinite(amount) || amount <= 0) throw new ToolError('NO_AMOUNT', 'A bill needs an amount in paise, more than zero. Nothing was written.');
        if (!args.due_on || !isRealDate(String(args.due_on))) {
          throw new ToolError('BAD_DATE', 'A bill needs its due date as YYYY-MM-DD. Nothing was written.');
        }
        return {
          action: 'add_bill', recipient: 'your bills', channel: 'own-store',
          words: foreign
            ? `Record the ${vendor} bill for ${args.amount_foreign} ${String(args.currency).toUpperCase()} at ${args.rate} rupees each on ${args.rate_on}, which is ${inr(amount)}, due ${args.due_on}.`
            : `Record the ${vendor} bill for ${inr(amount)}${args.description ? ` (${args.description})` : ''}, due ${args.due_on}.`,
          payload: { vendor, amount_paise: amount, due_on: args.due_on },
        };
      }
      if (args.op === 'mark_paid') {
        if (!args.bill_id) throw new ToolError('NO_BILL', 'mark_paid needs bill_id: the bill the owner paid.');
        const bill = store.billById(args.bill_id);
        if (!bill) throw new ToolError('BILL_NOT_FOUND', `No bill ${args.bill_id}. Nothing was changed.`);
        return {
          action: 'mark_bill_paid', recipient: 'your bills', channel: 'own-store',
          words: `Mark the ${bill.vendor} bill for ${inr(bill.amount_paise)} paid.`,
          payload: { bill_id: bill.id },
        };
      }
      if (args.op !== 'request_payment') return null;
      if (!args.to) throw new ToolError('NO_RECIPIENT', 'request_payment needs the phone number to send to.');
      const built = buildPaymentMessage(args);
      return {
        action: 'request_payment', recipient: args.to, channel: 'whatsapp',
        words: built.body, payload: { bill_id: args.bill_id || null, invoice_id: args.invoice_id || null, amount_paise: built.amount_paise },
      };
    },
    handler: async (args, ctx) => {
      const op = args.op || 'list';
      if (op === 'list') {
        const rows = store.bills({ status: args.status || 'due' });
        return {
          data: {
            count: rows.length,
            items: rows.map((b) => ({ ...b, amount_display: inr(b.amount_paise) })),
            total_paise: rows.reduce((s, b) => s + b.amount_paise, 0),
            reading: 'days_to_due counts forward to the due date, so a negative number means it is already late.',
          },
        };
      }
      if (op === 'add') {
        const bill = store.addBill({
          vendor: args.vendor, description: args.description || null, amountPaise: billRupees(args),
          dueOn: args.due_on, source: 'typed',
          note: args.currency && String(args.currency).toUpperCase() !== 'INR'
            ? `${args.amount_foreign} ${String(args.currency).toUpperCase()} at ${args.rate} rupees each, rate taken on ${args.rate_on}`
            : null,
        });
        return {
          data: {
            bill, amount_display: inr(bill.amount_paise),
            ...(args.currency && String(args.currency).toUpperCase() !== 'INR'
              ? { in_its_own_currency: `${args.amount_foreign} ${String(args.currency).toUpperCase()}`, rate_used: args.rate, rate_on: args.rate_on,
                  note: `The rupees are that day's: ${args.rate} rupees per ${String(args.currency).toUpperCase()} on ${args.rate_on}, not today's rate.` }
              : { next: 'Nothing was paid. A bill is a record of what is owed.' }),
            undo: 'A bill is money the shop owes, so there is no delete: the row is what the payables list and the ageing sheet are built from. One typed by mistake is corrected by marking what actually happened against it (finance bills, op mark_paid) or by recording the credit note that cancels it, so the books still add up.',
          },
        };
      }
      if (op === 'payment_link') {
        const amount = amountFor(args);
        const link = upiLink({ amountPaise: amount, note: args.bill_id || args.invoice_id || 'Bill payment' });
        if (!link) throw new ToolError('NO_UPI_ID', upiExplain(null));
        return { data: { amount_paise: amount, amount_display: inr(amount), link, note: upiExplain(link) } };
      }
      if (op === 'mark_paid') {
        if (!args.bill_id) throw new ToolError('NO_BILL', 'mark_paid needs bill_id: the bill the owner paid.');
        const before = store.billById(args.bill_id);
        if (!before) throw new ToolError('BILL_NOT_FOUND', `No bill ${args.bill_id}.`);
        const paid = store.markBillPaid({ billId: args.bill_id });
        return {
          data: {
            bill_id: paid.id, vendor: paid.vendor, amount_display: inr(paid.amount_paise), paid_on: paid.paid_on,
            note: 'Recorded as paid by the owner. This tool moved no money; it wrote down what already happened.',
          },
        };
      }
      if (op === 'remind') {
        const built = buildPaymentMessage(args);
        return { data: { ...built, next: 'Nothing was sent. request_payment sends it, and that stops for one yes.' } };
      }
      const built = buildPaymentMessage(args);
      const result = await deliver({
        channel: 'whatsapp', to: args.to, body: built.body,
        approvalId: ctx.approval?.approval?.id || null,
        meta: { kind: 'payment_request', bill_id: args.bill_id || null, invoice_id: args.invoice_id || null },
      });
      if (!result.ok) throw new ToolError(result.code || 'DELIVERY_FAILED', result.message || 'Delivery failed.');
      return {
        source: `sangati.finance.transport: ${result.transport}`,
        data: {
          message_id: result.id, transport: result.transport, status: result.status, to: args.to, body: built.body,
          note: result.transport === 'outbox' ? 'Written to the outbox with the exact Cloud API payload. No WhatsApp credentials are set, so nothing left this machine.' : 'Posted to the WhatsApp Cloud API.',
        },
      };
    },
    summary: (a, env) => `bills ${a.op || 'list'}${env?.data?.count !== undefined ? `, ${env.data.count}` : ''}`,
  },

  {
    name: 'compare_service_providers',
    title: 'Compare service providers',
    scope: 'R',
    status: 'ours',
    built: 'real',
    description: 'Puts the tariffs on file side by side for one category, cheapest first, with the date each price was read. It does not fetch provider pages itself, so a provider nobody typed in is absent, not expensive.',
    source: store.SOURCE.tariffs,
    input: {
      category: z.enum(['broadband', 'insurance', 'electricity']).optional(),
      city: z.string().optional().describe('Filter to tariffs that name this city.'),
    },
    handler: ({ category, city }) => {
      const rows = store.tariffs({ category: category || null, city: city || null });
      if (!rows.length) throw new ToolError('NO_TARIFFS', `No tariffs on file${category ? ` for ${category}` : ''}. Add them from the provider page; this tool will not invent a price.`);
      const cheapest = rows[0];
      return {
        data: {
          count: rows.length,
          tariffs: rows.map((t) => ({
            category: t.category, provider: t.provider, plan: t.plan_name,
            price_display: `${inr(t.price_paise)} per ${t.unit || 'month'}`, city: t.city, read_on: t.read_on,
          })),
          cheapest: { provider: cheapest.provider, plan: cheapest.plan_name, price_display: inr(cheapest.price_paise) },
          caveat: 'Prices are whatever someone typed in, with the date they read it. A missing provider is unknown, not expensive, and a tariff is only comparable if the plan is comparable.',
        },
      };
    },
    summary: (a, env) => `${env?.data?.count ?? 0} tariff(s) on file`,
  },

  {
    name: 'understand_cash_flow_and_budgets',
    title: 'Understand cash flow and budgets',
    scope: 'R',
    status: 'ours',
    built: 'real',
    description: 'Money in, money out and what is left, month by month, from the imported statements plus the shop\'s own invoices and bills. It names the month that broke the pattern instead of averaging it away.',
    source: store.SOURCE.cashflow,
    input: { months: z.number().int().min(1).max(24).default(6) },
    handler: ({ months = 6 }) => {
      const flow = store.cashflow({ months });
      const nets = flow.months.map((m) => m.net_paise);
      const avg = nets.reduce((s, n) => s + n, 0) / (nets.length || 1);
      const worst = flow.months.reduce((a, b) => (b.net_paise < a.net_paise ? b : a), flow.months[0]);
      return {
        data: {
          months: flow.months.map((m) => ({
            month: m.month, in_display: inr(m.statement_in_paise), out_display: inr(m.statement_out_paise),
            net_display: inr(m.net_paise), billed_display: inr(m.billed_paise), collected_display: inr(m.collected_paise),
            statement_rows: m.rows,
          })),
          average_net_display: inr(Math.round(avg)),
          worst_month: worst ? { month: worst.month, net_display: inr(worst.net_paise) } : null,
          nothing_yet: flow.bills_due_30d.length ? undefined : nothingYet('a bill due in the next 30 days', 'finance bills (op add)'),
          bills_due_30d: flow.bills_due_30d.map((b) => ({ vendor: b.vendor, due_on: b.due_on, amount_display: inr(b.amount_paise), days_to_due: b.days_to_due })),
          bills_due_30d_total_display: inr(flow.bills_due_30d_total_paise),
          caveat: 'Statement figures only cover the account that was imported, and cash never shows up in a bank statement. Treat this as a floor on outgoings, not a full budget.',
        },
      };
    },
    summary: (a, env) => `cash flow, ${env?.data?.months?.length ?? 0} ${(env?.data?.months?.length ?? 0) === 1 ? 'month' : 'months'}`,
  },
  {
    name: 'forecast_cash_flow',
    title: 'Forecast the next few months',
    scope: 'R',
    status: 'ours',
    built: 'real',
    description: 'Projects the next months from what is actually recorded: the average money in and out of the months that have a statement, the subscriptions it found, and the bills already on file with a due date. It is arithmetic on history, not a prediction, and it says which months it used.',
    source: 'sangati.finance.store: fin_transactions + fin_bills (SQLite)',
    input: {
      months_back: z.number().int().min(1).max(12).default(3).describe('How many past months to average.'),
      months_ahead: z.number().int().min(1).max(6).default(3).describe('How many months to project.'),
    },
    handler: ({ months_back = 3, months_ahead = 3 }) => {
      const hist = store.cashflow({ months: months_back });
      const used = hist.months.filter((m) => m.rows > 0);
      if (!used.length) {
        throw new ToolError('NO_STATEMENT', 'No statement has been imported for these months, so there is nothing to project from. Import a statement first; a forecast with no history would be a guess.');
      }
      const avgIn = Math.round(used.reduce((s, m) => s + m.statement_in_paise, 0) / used.length);
      const avgOut = Math.round(used.reduce((s, m) => s + m.statement_out_paise, 0) / used.length);
      const subs = store.subscriptions();
      const subsMonthly = subs.reduce((s, x) => s + (x.amount_paise || 0), 0);
      const ahead = [];
      const today = new Date();
      for (let i = 1; i <= months_ahead; i += 1) {
        const d = new Date(today.getFullYear(), today.getMonth() + i, 1);
        const key = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
        const extraBills = i === 1 ? hist.bills_due_30d_total_paise : 0;
        const out = avgOut + extraBills;
        ahead.push({
          month: key,
          expected_in_paise: avgIn, expected_in_display: inr(avgIn),
          expected_out_paise: out, expected_out_display: inr(out),
          expected_net_paise: avgIn - out, expected_net_display: inr(avgIn - out),
          bills_counted_paise: extraBills,
        });
      }
      return {
        data: {
          basis: {
            months_used: used.map((m) => m.month),
            avg_in_paise: avgIn, avg_in_display: inr(avgIn),
            avg_out_paise: avgOut, avg_out_display: inr(avgOut),
          },
          subscriptions_monthly_paise: subsMonthly,
          subscriptions_monthly_display: inr(subsMonthly),
          bills_due_30d_paise: hist.bills_due_30d_total_paise,
          bills_due_30d_display: inr(hist.bills_due_30d_total_paise),
          forecast: ahead,
          assumptions: [
            `Money in and out repeat the average of ${used.map((m) => m.month).join(', ')}, the months with a statement on file.`,
            i_am_not_a_prediction(),
            `The bills on file due in the next 30 days are added to the first month only (${inr(hist.bills_due_30d_total_paise)}).`,
            `The subscriptions found come to ${inr(subsMonthly)} a month and are already inside the average, so they are not added twice.`,
          ],
          caveat: 'A month with no statement is left out rather than counted as zero, so the average is of the months we can see. Anything not on file, such as a new bill or a customer who pays late, is not in here.',
        },
      };
    },
    summary: (a, env) => `${env?.data?.forecast?.length ?? 0} ${(env?.data?.forecast?.length ?? 0) === 1 ? 'month' : 'months'} projected from ${env?.data?.basis?.months_used?.length ?? 0} ${(env?.data?.basis?.months_used?.length ?? 0) === 1 ? 'month' : 'months'} on file`,
  },
];

function amountFor(args) {
  if (args.invoice_id) {
    const inv = bizStore.invoiceById(args.invoice_id);
    if (!inv) throw new ToolError('INVOICE_NOT_FOUND', `No invoice ${args.invoice_id}.`);
    return inv.amount_paise - inv.paid_paise;
  }
  if (args.bill_id) {
    const bill = store.billById(args.bill_id);
    if (!bill) throw new ToolError('BILL_NOT_FOUND', `No bill ${args.bill_id}.`);
    return bill.amount_paise;
  }
  throw new ToolError('NO_SUBJECT', 'Give a bill_id or an invoice_id.');
}

function buildPaymentMessage(args) {
  const amount = amountFor(args);
  if (args.invoice_id) {
    const inv = bizStore.invoiceById(args.invoice_id);
    const link = upiLink({ amountPaise: amount, note: inv.number });
    return {
      amount_paise: amount, link,
      body: paymentRequestBody({ customerName: inv.customer_name, amountPaise: amount, invoiceNumber: inv.number, shopName: shop().name, link }),
      to: args.to || inv.phone,
    };
  }
  const bill = store.billById(args.bill_id);
  const link = upiLink({ amountPaise: amount, note: bill.vendor });
  return {
    amount_paise: amount, link,
    body: billReminderBody({ vendor: bill.vendor, description: bill.description, amountPaise: amount, dueOn: bill.due_on, shopName: shop().name, link }),
    to: args.to,
  };
}

export const financeVertical = {
  id: 'finance',
  name: 'Financial management',
  mcpName: 'sangati-finance',
  summary: 'Position, bills and subscriptions on our own store, plus the leaves finance needs. None of them moves money.',
  tools: mergedTools('finance', [...financeTools, ...quickFinanceTools, ...financeExtraTools, ...creditScoreTools, ...cardTools, ...documentToolsFor('finance'), ...leavesFor('finance', ['payment_link', 'list_store_read', 'list_store_append', 'zapier_action', 'fetch_page', 'currency']), rulesTool('finance', 'your money'), findTool('finance')]),
};
