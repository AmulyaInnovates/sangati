// Financial management: 4 tools. All four now run against our own store: a
// statement CSV the owner downloaded, the bills they recorded, the tariffs they
// typed in, and the shop's own invoices. No bank feed (India's Account Aggregator
// framework needs a regulated entity), and no tool moves money: the furthest any
// of them goes is a UPI link for the exact amount, which a person taps.

import { z } from 'zod';
import { ToolError } from '../../shared/registry.mjs';
import { inr } from '../../shared/format.mjs';
import { ymd } from '../../shared/time.mjs';
import * as store from './store.mjs';
import { billReminderBody, paymentRequestBody } from './messages.mjs';
import { upiExplain, upiLink } from '../../shared/paylink.mjs';
import { deliver } from '../../shared/transports.mjs';
import { shop } from '../business/seed.mjs';
import * as bizStore from '../business/store.mjs';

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
      statement_path: z.string().optional().describe('import: path to the statement CSV on this machine.'),
      account_label: z.string().optional().describe('import: which account this statement is for.'),
      month: z.string().optional().describe('transactions: YYYY-MM. Defaults to the current month.'),
      months: z.number().int().min(1).max(24).default(3).describe('summary: how many months of spending to group.'),
    },
    handler: ({ op = 'summary', statement_path, account_label, month, months = 3 }) => {
      if (op === 'import') {
        if (!statement_path) throw new ToolError('NO_FILE', 'import needs statement_path: the CSV you downloaded from the bank.');
        const out = store.importStatement({ filePath: statement_path, accountLabel: account_label || 'shop current account' });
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
    description: 'Lists bills and what is due, drafts the reminder, and builds a UPI link for the exact amount. Requesting payment sends that reminder to the customer and stops for one yes. No tool here pays anything: the link is tapped by a person.',
    source: store.SOURCE.bills,
    input: {
      op: z.enum(['list', 'add', 'remind', 'payment_link', 'request_payment']).default('list'),
      bill_id: z.string().optional().describe('remind, payment_link and request_payment: the bill.'),
      invoice_id: z.string().optional().describe('payment_link: use an invoice instead of a bill.'),
      vendor: z.string().optional().describe('add: who the bill is from.'),
      description: z.string().optional(),
      amount_paise: z.number().int().optional().describe('add: the amount in paise.'),
      due_on: z.string().optional().describe('add: YYYY-MM-DD.'),
      status: z.enum(['due', 'paid', 'all']).default('due').describe('list: which bills.'),
      to: z.string().optional().describe('request_payment: the customer phone number.'),
    },
    requiresApproval: (args) => args.op === 'request_payment',
    approvalSpec: (args) => {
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
          vendor: args.vendor, description: args.description || null, amountPaise: args.amount_paise,
          dueOn: args.due_on, source: 'typed',
        });
        return { data: { bill, amount_display: inr(bill.amount_paise), next: 'Nothing was paid. A bill is a record of what is owed.' } };
      }
      if (op === 'payment_link') {
        const amount = amountFor(args);
        const link = upiLink({ amountPaise: amount, note: args.bill_id || args.invoice_id || 'Bill payment' });
        if (!link) throw new ToolError('NO_UPI_ID', upiExplain(null));
        return { data: { amount_paise: amount, amount_display: inr(amount), link, note: upiExplain(link) } };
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
    built: 'partial',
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
          bills_due_30d: flow.bills_due_30d.map((b) => ({ vendor: b.vendor, due_on: b.due_on, amount_display: inr(b.amount_paise), days_to_due: b.days_to_due })),
          bills_due_30d_total_display: inr(flow.bills_due_30d_total_paise),
          caveat: 'Statement figures only cover the account that was imported, and cash never shows up in a bank statement. Treat this as a floor on outgoings, not a full budget.',
        },
      };
    },
    summary: (a, env) => `cash flow, ${env?.data?.months?.length ?? 0} month(s)`,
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
  summary: 'Four tools about position, on our own store. None of them moves money.',
  tools: financeTools,
};
