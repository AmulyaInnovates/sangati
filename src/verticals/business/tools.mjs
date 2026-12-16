// Business and entrepreneurship: 26 tools, all real against the shop's own store.
// The ones that reach outside it (WhatsApp, Razorpay, email) refuse by name when
// their key is absent, and never invent data. Nothing here is dressed up as more
// than it is.

import { z } from 'zod';
import { findTool } from '../../shared/search.mjs';
import { mergedTools } from '../../shared/merge.mjs';
import { ToolError } from '../../shared/registry.mjs';
import { inr } from '../../shared/format.mjs';
import { nowIso, ymd, isRealDate } from '../../shared/time.mjs';
import * as store from './store.mjs';
import { documentToolsFor } from '../../documents/area-tools.mjs';
import { shop, seedBusiness } from './seed.mjs';
import { broadcastBody, enquiryReply, purchaseOrderBody, reminderBody } from './messages.mjs';
import { deliver, transportName } from '../../shared/transports.mjs';
import { commonTools } from './common-tools.mjs';
import { externalTools } from './external.mjs';
import { gstProfileTools } from './gst-profile.mjs';
import { threadTools, getReplyThread } from './threads.mjs';
import { websiteTools, shopWebsite } from './site.mjs';
import { indiamartTools } from './indiamart.mjs';
import { nothingYet } from '../../shared/nothing-yet.mjs';
import { all, setting, setSetting } from '../../shared/db.mjs';
import { rulesTool } from '../../shared/rules-tool.mjs';

const CHANNELS = z.enum(['whatsapp', 'sms']).describe('Delivery channel. whatsapp is the only one wired.');

function shopName() { return shop().name; }

function requireInvoice(idOrNumber) {
  const inv = store.invoiceById(idOrNumber);
  if (!inv) throw new ToolError('INVOICE_NOT_FOUND', `No invoice ${idOrNumber} in the shop's books.`);
  return inv;
}

export const businessTools = [
  // ---- customers and sales -------------------------------------------------
  {
    name: 'read_customer_history',
    title: 'Read one customer\'s history',
    scope: 'R',
    status: 'ours',
    built: 'real',
    description: 'One customer\'s invoices, payments, enquiries and every message we drafted or sent them, from the shop\'s own store. The WhatsApp thread with them is still not here: a shop WhatsApp account has no export, so replies are invisible to this tool.',
    source: store.SOURCE.customers,
    input: {
      customer_id: z.string().describe('Customer id, phone number, or exact name.'),
    },
    handler: ({ customer_id }) => {
      const c = store.customerById(customer_id);
      if (!c) throw new ToolError('CUSTOMER_NOT_FOUND', `No customer matching "${customer_id}".`);
      const ledger = store.customerLedger(c.id);
      const outstanding = ledger.invoices.reduce((s, i) => s + (i.amount_paise - i.paid_paise), 0);
      const sent = store.outboxRows(100).filter((o) => o.to_handle && o.to_handle === c.phone);
      const enquiries = store.enquiries(100).filter((e) => e.customer_id === c.id);
      return {
        data: {
          customer: { id: c.id, name: c.name, phone: c.phone, language: c.language, kind: c.kind, notes: c.notes },
          outstanding_paise: outstanding,
          outstanding_display: inr(outstanding),
          invoices: ledger.invoices.map((i) => ({ number: i.number, due_on: i.due_on, total_paise: i.amount_paise, paid_paise: i.paid_paise, status: i.status })),
          payments: ledger.payments.map((p) => ({ paid_on: p.paid_on, amount_paise: p.amount_paise, mode: p.mode })),
          messages_drafted: ledger.drafts.map((d) => ({ draft_id: d.id, kind: d.kind, status: d.status, created_at: d.created_at })),
          messages_sent: sent.map((o) => ({ message_id: o.id, at: o.created_at, status: o.status, transport: o.transport, body: o.body })),
          enquiries: enquiries.map((e) => ({ at: e.created_at, asked: e.message, reply_drafted: e.reply_draft })),
          missing: 'What the customer wrote back is not here. A shop WhatsApp account has no message export, so their replies never reach this store.',
        },
      };
    },
    summary: (a) => `history for ${a.customer_id}`,
  },
  {
    name: 'draft_followup_message',
    title: 'Draft a follow-up message (or a dues reminder)',
    scope: 'D',
    status: 'ours',
    built: 'real',
    description: 'Composes a message to one customer from the shop\'s own facts and stores it as a draft. With an invoice_id it writes a dues reminder in the customer\'s language; without one it writes a plain follow-up. Drafting sends nothing.',
    source: store.SOURCE.drafts,
    // One of these two, never neither: a reminder is about a bill or a person.
    one_of: [['invoice_id', 'customer_id']],
    input: {
      customer_id: z.string().optional().describe('Customer id, phone or name. Not needed if invoice_id is given.'),
      invoice_id: z.string().optional().describe('Invoice id or number, e.g. INV-2411. Makes this a dues reminder.'),
      kind: z.enum(['dues_reminder', 'followup']).default('dues_reminder').describe('dues_reminder or followup'),
      language: z.enum(['hi', 'en']).optional().describe('Override the customer\'s stored language.'),
      channel: CHANNELS.default('whatsapp'),
    },
    handler: (args) => {
      let customer;
      let invoice = null;
      if (args.invoice_id) {
        invoice = requireInvoice(args.invoice_id);
        customer = { id: invoice.customer_id, name: invoice.customer_name, phone: invoice.phone, language: invoice.language };
      } else {
        const c = store.customerById(args.customer_id || '');
        if (!c) throw new ToolError('CUSTOMER_NOT_FOUND', `No customer matching "${args.customer_id}".`);
        customer = c;
      }
      if (!customer.phone) throw new ToolError('NO_PHONE', `${customer.name} has no phone number on file, so there is nowhere to send this.`);

      const language = args.language || customer.language || 'en';
      let body;
      let facts = {};
      if (invoice) {
        const due = invoice.amount_paise - invoice.paid_paise;
        const daysOverdue = Math.max(0, Math.floor((Date.now() - Date.parse(`${invoice.due_on}T00:00:00+05:30`)) / 86_400_000));
        body = reminderBody({
          customerName: customer.name, shopName: shopName(), invoiceNumber: invoice.number,
          amountPaise: due, daysOverdue, language, kind: 'dues_reminder',
        });
        facts = { invoice_number: invoice.number, amount_due_paise: due, due_on: invoice.due_on, days_overdue: daysOverdue };
      } else {
        body = reminderBody({ customerName: customer.name, shopName: shopName(), language, kind: args.kind === 'followup' ? 'followup' : 'dues_reminder' });
      }

      const website = shopWebsite();
      if (website) body += `\n${website}`;
      const draft = store.saveDraft({
        kind: args.kind || 'dues_reminder', invoiceId: invoice?.id || null, customerId: customer.id,
        channel: args.channel, to: customer.phone, language, body,
      });
      return {
        data: {
          draft_id: draft.id, kind: draft.kind, channel: draft.channel, to: draft.to_handle,
          to_name: customer.name, language, body,
          ...facts,
          next: 'Nothing has been sent. Sending is send_whatsapp_message, which stops for one yes.',
        },
      };
    },
    summary: (a, env) => `draft ${a.kind || 'dues_reminder'} for ${env?.data?.to_name || a.customer_id || a.invoice_id}`,
  },
  {
    name: 'log_new_enquiry',
    title: 'Log a new enquiry',
    scope: 'A',
    status: 'ours',
    built: 'real',
    description: 'Writes a walk-in or phone enquiry into the shop\'s book, with a drafted reply. Acts on the shop\'s records, so it stops for one yes first.',
    source: store.SOURCE.enquiries,
    input: {
      customer_name: z.string().describe('Who asked.'),
      message: z.string().describe('What they asked for, in their words.'),
      customer_id: z.string().optional().describe('Existing customer id if we know them.'),
      source: z.enum(['walk_in', 'whatsapp', 'phone']).default('walk_in'),
    },
    approvalSpec: (args) => {
      const reply = enquiryReply({ customerName: args.customer_name, shopName: shopName() });
      return {
        action: 'log_new_enquiry',
        recipient: args.customer_name,
        channel: 'shop-book',
        words: `Enquiry: ${args.message}\n\nReply drafted:\n${reply}`,
        payload: { customer_name: args.customer_name, message: args.message, source: args.source },
      };
    },
    handler: (args) => {
      const reply = enquiryReply({ customerName: args.customer_name, shopName: shopName() });
      const row = store.recordEnquiry({
        customerId: args.customer_id || null, customerName: args.customer_name,
        message: args.message, source: args.source, replyDraft: reply,
      });
      return { data: { enquiry_id: row.id, logged_at: row.created_at, reply_draft: reply } };
    },
    summary: (a) => `enquiry from ${a.customer_name}`,
  },

  // ---- invoices and dues ---------------------------------------------------
  {
    name: 'read_unpaid_invoices',
    title: 'Read unpaid invoices',
    scope: 'R',
    status: 'close',
    built: 'real',
    description: 'Every invoice with money still due, oldest first, with the days past due and the customer to call. Reads the shop\'s own store, not a vendor system.',
    source: store.SOURCE.invoices,
    input: {
      min_days_overdue: z.number().int().min(0).default(0).describe('Only invoices at least this many days past due. 15 matches the shop\'s own rule for a reminder.'),
      customer_id: z.string().optional().describe('Limit to one customer.'),
    },
    handler: ({ min_days_overdue = 0, customer_id = null }) => {
      const rows = store.unpaidInvoices({ minDaysOverdue: min_days_overdue, customerId: customer_id });
      const total = rows.reduce((s, r) => s + r.amount_due_paise, 0);
      return {
        data: {
          as_of: ymd(),
          count: rows.length,
          total_due_paise: total,
          total_due_display: inr(total),
          items: rows,
          nothing_yet: rows.length ? undefined : nothingYet('an invoice', 'business invoices (op create)'),
          reading: 'Outstanding = invoice total minus payments received. Days overdue counted from the due date, not the issue date.',
        },
        extra: { shop: shopName() },
      };
    },
    summary: (a, env) => `${env?.data?.count ?? 0} unpaid, ${env?.data?.total_due_display ?? ''}`,
  },
  {
    name: 'draft_invoice',
    title: 'Draft an invoice',
    scope: 'D',
    status: 'ours',
    built: 'real',
    description: 'Composes an invoice from the lines you give it and stores it as a draft in the shop\'s book. It does not create anything in a billing system.',
    source: store.SOURCE.drafts,
    input: {
      customer_id: z.string().describe('Customer id, phone or name.'),
      lines: z.array(z.object({
        description: z.string(),
        qty: z.number(),
        unit_price_paise: z.number().int(),
      })).min(1).describe('Invoice lines. Prices in paise.'),
      note: z.string().optional(),
    },
    handler: ({ customer_id, lines, note }) => {
      const c = store.customerById(customer_id);
      if (!c) throw new ToolError('CUSTOMER_NOT_FOUND', `No customer matching "${customer_id}".`);
      const computed = lines.map((l) => ({ ...l, line_total_paise: Math.round(l.qty * l.unit_price_paise) }));
      const total = computed.reduce((s, l) => s + l.line_total_paise, 0);
      const body = [
        `${shopName()} · invoice draft`,
        `Customer: ${c.name} (${c.phone})`,
        `Date: ${ymd()}`,
        '',
        ...computed.map((l) => `  ${l.description}: ${l.qty} x ${inr(l.unit_price_paise)} = ${inr(l.line_total_paise)}`),
        '',
        `Total: ${inr(total)}`,
        note ? `Note: ${note}` : '',
      ].join('\n');
      const draft = store.saveDraft({
        kind: 'invoice', customerId: c.id, channel: 'shop-book', to: c.phone, language: c.language, body,
        payload: { lines: computed, note: note || null },
      });
      return {
        data: {
          draft_id: draft.id, customer: c.name, lines: computed, total_paise: total, total_display: inr(total), body,
          next: 'Nothing is in the books yet. create_invoice_in_billing turns this draft into a real numbered invoice, and stops for one yes.',
          undo: `Discard it with business invoices (op discard_draft) and draft_id ${draft.id}. That deletes the draft for good; a draft that was already turned into an invoice is refused, because the invoice is the record then.`,
        },
      };
    },
    summary: (a, env) => `invoice draft for ${env?.data?.customer || a.customer_id}`,
  },
  {
    name: 'draft_invoice_from_text',
    title: 'Read a sentence into an invoice draft',
    description: 'Takes a plain sentence, like "invoice Ravi 4500 for the plumbing work, due in 14 days", and reads the fields out of it: who, how much, what for, when it is due. It writes nothing and creates no invoice: it returns each field it inferred with the words it took it from, names the fields it could not find, and gives the exact call that turns it into a real numbered invoice, which stops for one yes. Nothing is guessed silently: a field with no clear reading is left empty.',
    scope: 'D',
    status: 'ours',
    built: 'real',
    source: store.SOURCE.invoices,
    input: {
      sentence: z.string().describe('The sentence to read, as the owner said or typed it.'),
      document_kind: z.enum(['invoice', 'receipt']).default('invoice').describe('What to draft. A receipt is for money already received.'),
    },
    handler: ({ sentence, document_kind = 'invoice' }) => {
      const text = String(sentence || '');
      const kind = document_kind;
      const inferred = {};
      const couldNotRead = [];

      // The amount: a currency mark wins, otherwise the largest plain number with
      // two decimals or a rupee word near it.
      const money = /(?:₹|rs\.?|inr)\s*([\d,]+(?:\.\d{1,2})?)/i.exec(text) || /([\d,]+(?:\.\d{1,2})?)\s*(?:rupees|rs\b)/i.exec(text);
      if (money) {
        inferred.amount_paise = Math.round(Number(String(money[1]).replace(/,/g, '')) * 100);
        inferred.amount_from = money[0].trim();
      } else {
        // No currency mark: a single bare figure of three digits or more is the
        // amount, unless it is the "N days" of a due clause.
        const bare = [...text.matchAll(/(?<![\d.])([\d,]{3,}(?:\.\d{1,2})?)(?!\s*(?:days?|%|per\s?cent))/gi)]
          .map((m) => ({ raw: m[0], value: Number(String(m[0]).replace(/,/g, '')) }))
          .filter((m) => Number.isFinite(m.value) && m.value > 0);
        const distinct = [...new Set(bare.map((m) => m.value))];
        if (distinct.length === 1) {
          inferred.amount_paise = Math.round(distinct[0] * 100);
          inferred.amount_from = bare[0].raw;
        } else if (distinct.length > 1) {
          couldNotRead.push(`the amount: more than one figure in the sentence (${distinct.join(', ')}), so it was not picked`);
        } else {
          couldNotRead.push('the amount: no rupee figure in the sentence');
        }
      }

      // The customer: "to X", "invoice X", "bill X", "for X" before the amount.
      const customer = /(?:invoice|bill|receipt)\s+(?:to\s+)?([A-Z][\w.'-]*(?:\s+[A-Z][\w.'-]*){0,2})/.exec(text)
        || /\bto\s+([A-Z][\w.'-]*(?:\s+[A-Z][\w.'-]*){0,2})/.exec(text);
      if (customer) inferred.customer = customer[1].trim();
      else couldNotRead.push('the customer: no name after invoice/to');

      // What it is for: "for X", up to the amount or the due clause.
      const forWhat = /\bfor\s+(.+?)(?:,|\bdue\b|\b₹|\brs\.?\b|\binr\b|$)/i.exec(text);
      if (forWhat && forWhat[1].trim()) inferred.description = forWhat[1].trim().replace(/\s+/g, ' ').slice(0, 200);
      else couldNotRead.push('what it is for: no "for ..." in the sentence');

      // The due date: an explicit date, or "due in N days".
      const explicit = /\bdue\s+(?:on\s+)?(\d{4}-\d{2}-\d{2})/i.exec(text);
      const inDays = /\bdue\s+in\s+(\d{1,3})\s+days?/i.exec(text);
      if (explicit) inferred.due_on = explicit[1];
      else if (inDays) {
        const d = new Date();
        d.setDate(d.getDate() + Number(inDays[1]));
        inferred.due_on = d.toISOString().slice(0, 10);
      } else couldNotRead.push('the due date: no date and no "due in N days"');

      const ready = Boolean(inferred.customer && inferred.amount_paise);
      return {
        data: {
          kind,
          sentence: text,
          inferred,
          could_not_read: couldNotRead,
          ready,
          next: ready
            ? `If the fields are right, call invoices (op create) with customer_id or the customer name and lines of [{description, qty: 1, unit_price_paise: ${inferred.amount_paise}}]${inferred.due_on ? `, due_on "${inferred.due_on}"` : ''}. That stops for one yes; nothing is in the books yet.`
            : 'A customer and an amount are the least it takes. Say it again with those, or fill them in and call invoices (op create) yourself.',
          note: 'Nothing was written. This reads a sentence; it does not create an invoice.',
        },
      };
    },
    summary: (a) => `read "${String(a.sentence || '').slice(0, 30)}"`,
  },
  {
    name: 'create_invoice_in_billing',
    title: 'Create the invoice in the shop\'s books',
    scope: 'A',
    status: 'ours',
    built: 'real',
    description: 'Turns an invoice draft, or a set of lines, into a real numbered invoice in the shop\'s own billing store, which is the same book the billing pages read and the same numbers the shop quotes. It stops for one yes before it writes.',
    source: store.SOURCE.invoices,
    input: {
      draft_id: z.string().optional().describe('An invoice draft from draft_invoice. Its lines and customer are used.'),
      customer_id: z.string().optional().describe('Or name the customer and give the lines yourself.'),
      lines: z.array(z.object({
        description: z.string(),
        qty: z.number(),
        unit_price_paise: z.number().int(),
      })).optional().describe('Invoice lines in paise, when not using a draft.'),
      due_on: z.string().optional().describe('YYYY-MM-DD. Defaults to 14 days from today.'),
      note: z.string().optional(),
    },
    approvalSpec: (args) => {
      const plan = invoicePlan(args);
      return {
        action: 'create_invoice',
        recipient: plan.customer.name,
        channel: 'shop-book',
        words: `Invoice for ${plan.customer.name}: ${plan.lines.map((l) => `${l.description} x${l.qty} at ${inr(l.unit_price_paise)}`).join('; ')}. Total ${inr(plan.total)}${plan.dueOn ? `, due ${plan.dueOn}` : ''}`,
        payload: { customer_id: plan.customer.id, total_paise: plan.total, lines: plan.lines },
      };
    },
    handler: (args) => {
      const plan = invoicePlan(args);
      const out = store.createInvoice({
        customerId: plan.customer.id, lines: plan.lines, note: plan.note || null,
        dueOn: plan.dueOn || null, createdBy: 'agent',
      });
      return {
        data: {
          invoice_id: out.invoice.id, invoice_number: out.invoice.number,
          customer: out.customer.name, issued_on: out.invoice.issued_on, due_on: out.invoice.due_on,
          total_paise: out.invoice.amount_paise, total_display: inr(out.invoice.amount_paise),
          lines: out.lines,
          where: 'The shop\'s own billing store: the same tables the billing pages read.',
          undo: 'An issued invoice is permanent: there is no delete, because it is the paper the shop quoted and the customer may be holding a copy. If it will never be paid, write it off with business invoices (op write_off) and the reason saying why: the row stays and the books still add up.',
        },
      };
    },
    summary: (a, env) => `invoice ${env?.data?.invoice_number || ''} for ${env?.data?.customer || ''}`,
  },

  {
    name: 'read_suppliers',
    title: 'The suppliers and the rates they quote',
    scope: 'R',
    status: 'ours',
    built: 'real',
    description: 'Every supplier on the book and, for each stock item, what that supplier last quoted and when. Read this before comparing rates or drafting a purchase order, because both work from these rows.',
    source: store.SOURCE.rates,
    input: {},
    handler: () => {
      const rows = store.suppliers();
      return {
        data: {
          count: rows.length,
          suppliers: rows,
          rates: store.supplierRates(),
          nothing_yet: rows.length ? undefined : 'No suppliers on this book yet. Add one with business stock (op add_supplier).',
        },
      };
    },
    summary: (a, env) => `${env?.data?.count ?? 0} suppliers`,
  },
  {
    name: 'add_supplier',
    title: 'Add a supplier',
    scope: 'A',
    status: 'ours',
    built: 'real',
    description: 'Adds a supplier to the shop\'s own book: who they are and how to reach them. A supplier has to be on the book before a rate can be recorded against them or a purchase order drafted for them.',
    source: store.SOURCE.rates,
    input: {
      name: z.string().describe('The supplier\'s name, as the shop would say it.'),
      phone: z.string().optional(),
      notes: z.string().optional().describe('What they supply, delivery days, anything the shop wants next to the name.'),
    },
    approvalSpec: (args) => ({
      action: 'add_supplier',
      recipient: String(args.name || 'a new supplier'),
      channel: 'own-store',
      words: `Add supplier ${args.name}${args.phone ? `, phone ${args.phone}` : ''} to the shop's book`,
      payload: { name: args.name, phone: args.phone || null },
    }),
    handler: (args) => {
      const name = String(args.name || '').trim();
      if (!name) throw new ToolError('BAD_SUPPLIER', 'A supplier needs a name.');
      const row = store.addSupplier({ name, phone: args.phone || null, notes: args.notes || null });
      return { data: { supplier: row, next: 'Record what they charge with business stock (op set_rate), then compare_rates works on real numbers.',
        undo: `Take the supplier off with business stock (op remove_supplier) and supplier_id ${row.id}. A supplier who still has a rate or a stock line pointing at them is refused, by name and count, rather than removed and leaving those rows pointing at nobody.` } };
    },
    summary: (a, env) => `supplier ${env?.data?.supplier?.name || a.name}`,
  },
  {
    name: 'set_supplier_rate',
    title: 'Record what a supplier charges for a stock item',
    scope: 'A',
    status: 'ours',
    built: 'real',
    description: 'Records the rate one supplier quoted for one stock item, and the day they quoted it. A newer quote for the same supplier and item replaces the older one, so comparing rates always reads the latest price each supplier gave.',
    source: store.SOURCE.rates,
    input: {
      supplier: z.string().describe('Supplier id or name.'),
      sku: z.string().describe('The stock item\'s SKU, as it is on the stock list.'),
      rate_paise: z.number().int().describe('What they quoted, in paise.'),
      quoted_on: z.string().optional().describe('YYYY-MM-DD. Defaults to today.'),
    },
    approvalSpec: (args) => ({
      action: 'set_rate',
      recipient: String(args.supplier || 'a supplier'),
      channel: 'own-store',
      words: `Record ${args.supplier}'s rate for ${args.sku} at ${inr(Math.round(Number(args.rate_paise) || 0))}${args.quoted_on ? ` quoted ${args.quoted_on}` : ''}`,
      payload: { supplier: args.supplier, sku: args.sku, rate_paise: args.rate_paise },
    }),
    handler: (args) => {
      const sup = store.suppliers().find((x) => x.id === args.supplier || x.name === args.supplier);
      if (!sup) throw new ToolError('SUPPLIER_NOT_FOUND', `No supplier "${args.supplier}" on this book. Read business stock (op suppliers) to see them, or add one with op add_supplier.`);
      const sku = String(args.sku || '').trim().toUpperCase();
      if (!store.stockRows().some((r) => String(r.sku).toUpperCase() === sku)) throw new ToolError('STOCK_NOT_FOUND', `No stock item ${sku}. Read business stock (op check) to see the SKUs on the book.`);
      if (!(Math.round(Number(args.rate_paise)) > 0)) throw new ToolError('BAD_RATE', 'A rate has to be more than zero.');
      const row = store.setSupplierRate({
        supplierId: sup.id, sku,
        ratePaise: args.rate_paise, quotedOn: args.quoted_on || null,
      });
      const before = store.supplierRates(sku).find((r) => r.supplier_id === sup.id) || null;
      return { data: { rate: row, next: 'Compare what every supplier charges with business stock (op compare_rates).',
        undo: before
          ? `Put the earlier quote back with business stock (op set_rate): ${sup.name} quoted ${inr(before.rate_paise)} for ${sku} on ${before.quoted_on}. Setting a new rate replaced it, so there is no older row to return to beyond that one.`
          : `Remove it with business stock (op remove_rate), supplier ${sup.name} and sku ${sku}.` } };
    },
    summary: (a, env) => `rate for ${env?.data?.rate?.sku || a.sku}`,
  },
  {
    name: 'read_shop_details',
    title: 'What the shop calls itself on its own paperwork',
    scope: 'R',
    status: 'ours',
    built: 'real',
    description: 'The name, address, phone, UPI id, GSTIN, state and website every invoice, receipt, statement, deck and challan prints. Read it before setting it, and read it back after, because a document with the wrong name on it is worse than no document.',
    source: store.SOURCE.invoices,
    input: {},
    handler: () => ({
      data: {
        shop: {
          name: setting('shop_name') || null,
          address: setting('shop_address') || null,
          phone: setting('shop_phone') || null,
          upi: setting('shop_upi') || null,
          gstin: setting('shop_gstin') || null,
          state: setting('shop_state') || null,
          website: setting('shop_website') || null,
        },
        used_by: 'Every file this area makes: invoice, quotation, receipt, statement, deck, delivery challan, purchase order.',
        nothing_yet: setting('shop_name') ? undefined : 'This book has no shop name yet, so its documents print a placeholder. Set it with business shop (op set).',
      },
    }),
    summary: (a, env) => `shop details for ${env?.data?.shop?.name || 'an unnamed shop'}`,
  },
  {
    name: 'set_shop_details',
    title: 'Put the shop\'s own details on its paperwork',
    scope: 'A',
    status: 'ours',
    built: 'real',
    description: 'Sets the shop\'s name, address, phone, UPI id, GSTIN, state and website in the shop\'s own settings, which is where every document already reads them from. It writes only the fields you give it and leaves the rest alone.',
    source: store.SOURCE.invoices,
    input: {
      name: z.string().optional().describe('The name printed at the top of every document, e.g. AMULYA STORE.'),
      address: z.string().optional(),
      phone: z.string().optional(),
      upi: z.string().optional().describe('The UPI id customers pay to.'),
      gstin: z.string().optional(),
      state: z.string().optional(),
      website: z.string().optional(),
    },
    approvalSpec: (args) => {
      const fields = Object.entries(args).filter(([, v]) => typeof v === 'string' && v.trim());
      if (!fields.length) throw new ToolError('NOTHING_TO_SET', 'Name at least one shop detail to set.');
      return {
        action: 'set',
        recipient: args.name || setting('shop_name') || 'the shop',
        channel: 'own-store',
        words: `Set the shop's ${fields.map(([k]) => k).join(', ')} to ${fields.map(([, v]) => v).join(', ')}`,
        payload: Object.fromEntries(fields),
      };
    },
    handler: (args) => {
      const fields = Object.entries(args).filter(([, v]) => typeof v === 'string' && v.trim());
      if (!fields.length) throw new ToolError('NOTHING_TO_SET', 'Name at least one shop detail to set.');
      const was = {};
      for (const [k] of fields) was[k] = setting(`shop_${k === 'address' ? 'address' : k === 'website' ? 'website' : k}`) || null;
      for (const [k, v] of fields) setSetting(`shop_${k === 'address' ? 'address' : k === 'website' ? 'website' : k}`, String(v).trim());
      return {
        data: {
          shop: {
            name: setting('shop_name') || null,
            address: setting('shop_address') || null,
            phone: setting('shop_phone') || null,
            upi: setting('shop_upi') || null,
            gstin: setting('shop_gstin') || null,
            state: setting('shop_state') || null,
            website: setting('shop_website') || null,
          },
          next: 'Every document made from now on prints these. Make the receipt or invoice again to see it.',
          undo: `Set them back the same way, with business shop (op set) and the values each field had before this call: ${Object.entries(was).map(([k, v]) => `${k} ${v === null ? 'was empty' : `was ${v}`}`).join(', ')}.`,
        },
      };
    },
    summary: (a, env) => `shop details set for ${env?.data?.shop?.name || 'the shop'}`,
  },
  {
    name: 'record_cash_sale',
    title: 'Record a sale and the money for it',
    scope: 'A',
    status: 'ours',
    built: 'real',
    description: 'Records a sale that has already been paid: the customer or a walk-in, the lines with quantity and price, the total, the date and how they paid. It writes a real numbered invoice and a real payment in the shop\'s own book, so a receipt can be made from it in the same run instead of failing on a payment that was never recorded.',
    source: store.SOURCE.invoices,
    input: {
      lines: z.array(z.object({
        description: z.string(),
        qty: z.number(),
        unit_price_paise: z.number().int(),
      })).min(1).describe('What was sold. Prices in paise.'),
      customer_name: z.string().optional().describe('Who bought it. Leave it out for a walk-in sale.'),
      customer_phone: z.string().optional(),
      walk_in: z.boolean().default(false).describe('True for a counter sale with no customer on file.'),
      paid_with: z.enum(['cash', 'upi', 'card', 'bank_transfer']).default('cash'),
      paid_on: z.string().optional().describe('YYYY-MM-DD. Defaults to today.'),
      note: z.string().optional(),
    },
    approvalSpec: (args) => {
      const plan = salePlan(args);
      return {
        action: 'sale',
        recipient: plan.customer.name,
        channel: 'shop-book',
        words: `Sale to ${plan.customer.name}: ${plan.lines.map((l) => `${l.description} x${l.qty} at ${inr(l.unit_price_paise)}`).join('; ')}. Total ${inr(plan.total)}, paid in ${plan.mode.replace('_', ' ')} on ${plan.paidOn}`,
        payload: { customer_id: plan.customer.id, total_paise: plan.total, lines: plan.lines, mode: plan.mode, paid_on: plan.paidOn },
      };
    },
    handler: (args) => {
      const plan = salePlan(args);
      const inv = store.createInvoice({
        customerId: plan.customer.id, lines: plan.lines, note: plan.note || null,
        issuedOn: plan.paidOn, dueOn: plan.paidOn, createdBy: 'agent',
      });
      const paid = store.recordPayment({
        invoiceId: inv.invoice.id, amountPaise: inv.invoice.amount_paise, mode: plan.mode, paidOn: plan.paidOn,
      });
      return {
        data: {
          sale: {
            invoice_id: inv.invoice.id, invoice_number: inv.invoice.number,
            customer: inv.customer.name, customer_id: inv.customer.id,
            walk_in: plan.walkIn,
            lines: inv.lines, total_paise: inv.invoice.amount_paise, total_display: inr(inv.invoice.amount_paise),
            paid_with: plan.mode, paid_on: plan.paidOn, status: paid.status,
            payment_id: paid.payment.id,
          },
          where: 'The shop\'s own billing store: the same tables the billing pages read.',
          next: `The payment is recorded. Make the receipt now with business documents (op receipt) and payment_id ${paid.payment.id}. Nothing has to exist first.`,
        },
      };
    },
    summary: (a, env) => `sale ${env?.data?.sale?.invoice_number || ''} for ${env?.data?.sale?.total_display || ''}`,
  },
  {
    name: 'record_payment',
    title: 'Record money received against an invoice',
    scope: 'A',
    status: 'ours',
    built: 'real',
    description: 'Records money the shop has already received against an invoice that is already in the book: how much, on which day, and how it came. It moves no money; it puts the payment in the book, so the invoice stops showing as due and a receipt can be made from it.',
    source: store.SOURCE.invoices,
    input: {
      invoice_id: z.string().describe('Invoice id or number, like INV-2401.'),
      amount_paise: z.number().int().optional().describe('How much was received. Omit to record the whole amount still due.'),
      paid_with: z.enum(['cash', 'upi', 'card', 'bank_transfer']).default('cash'),
      paid_on: z.string().optional().describe('YYYY-MM-DD. Defaults to today.'),
    },
    approvalSpec: (args) => {
      const plan = paymentPlan(args);
      return {
        action: 'mark_paid',
        recipient: plan.invoice.number,
        channel: 'shop-book',
        words: `Record ${inr(plan.amount)} received against ${plan.invoice.number}, in ${plan.mode.replace('_', ' ')} on ${plan.paidOn}`,
        payload: { invoice_id: plan.invoice.id, amount_paise: plan.amount, mode: plan.mode, paid_on: plan.paidOn },
      };
    },
    handler: (args) => {
      const plan = paymentPlan(args);
      const paid = store.recordPayment({
        invoiceId: plan.invoice.id, amountPaise: plan.amount, mode: plan.mode, paidOn: plan.paidOn,
      });
      return {
        data: {
          invoice_id: paid.invoice.id, invoice_number: paid.invoice.number,
          amount_paise: paid.amount_paise, amount_display: inr(paid.amount_paise),
          paid_with: plan.mode, paid_on: plan.paidOn, status: paid.status,
          outstanding_paise: paid.invoice.amount_paise - paid.invoice.paid_paise,
          payment_id: paid.payment.id,
          next: `The payment is recorded. Make the receipt with business documents (op receipt) and payment_id ${paid.payment.id}.`,
        },
      };
    },
    summary: (a, env) => `payment against ${env?.data?.invoice_number || a.invoice_id}`,
  },

  {
    name: 'add_customer',
    title: 'Add a customer to the book',
    scope: 'A',
    status: 'ours',
    built: 'real',
    description: 'Adds one customer to the shop\'s own book: a name, and a phone if the shop has one. It refuses a second row for the same name or phone instead of guessing which is right, and it stops for one yes before it writes.',
    source: store.SOURCE.customers,
    input: {
      name: z.string().describe('The name as the shop says it, e.g. "Ramesh Yadav".'),
      phone: z.string().optional().describe('With the country code, e.g. +919810000011.'),
      language: z.enum(['hi', 'en']).default('en').describe('The language to write to this customer in.'),
      kind: z.enum(['regular', 'wholesale', 'retail', 'contractor']).default('regular'),
      notes: z.string().optional().describe('Anything the shop wants to remember about them.'),
    },
    approvalSpec: (args) => {
      const name = String(args.name || '').trim();
      if (!name) throw new ToolError('NO_NAME', 'A customer needs a name.');
      return {
        action: 'add_customer',
        recipient: name,
        channel: 'shop-book',
        words: `Add customer ${name}${args.phone ? ` (${args.phone})` : ''}, ${args.language || 'en'}, ${args.kind || 'regular'}`,
        payload: { name, phone: args.phone || null },
      };
    },
    handler: (args) => {
      const name = String(args.name || '').trim();
      const phone = args.phone ? String(args.phone).trim() : null;
      const clash = store.customers().find((c) => c.name.toLowerCase() === name.toLowerCase() || (phone && c.phone === phone));
      if (clash) {
        throw new ToolError('CUSTOMER_EXISTS', `The book already has ${clash.name}${clash.phone ? ` (${clash.phone})` : ''} as ${clash.id}. Nothing was added. Read that customer first, or use a different name.`);
      }
      const row = store.addCustomer({ name, phone, language: args.language || 'en', kind: args.kind || 'regular', notes: args.notes || null });
      return {
        data: {
          customer_id: row.id, name: row.name, phone: row.phone, language: row.language, kind: row.kind,
          where: 'The shop\'s own book: the same table the customers page reads.',
          next: 'An invoice for them can be written now with create_invoice_in_billing.',
          undo: `Take them back off the book with customers (op delete) and customer_id ${row.id}. It leaves every list at once and can be put back for ${store.RESTORE_WINDOW_DAYS} days with customers (op restore). A customer who already has an invoice or a payment cannot be removed, because an issued invoice and a payment are never deleted.`,
        },
      };
    },
    summary: (a, env) => `added ${env?.data?.name || a.name}`,
  },
  {
    name: 'edit_customer',
    title: 'Edit a customer on the book',
    scope: 'A',
    status: 'ours',
    built: 'real',
    description: 'Changes one customer\'s own row: the name, the phone, the language the shop writes to them in, the kind of buyer they are, or the note. Only the fields you name change, nothing else on the row moves, and it stops for one yes before it writes.',
    source: store.SOURCE.customers,
    input: {
      customer_id: z.string().describe('The customer id, or their name or phone exactly as it is on the book.'),
      name: z.string().optional().describe('The corrected name.'),
      phone: z.string().optional().describe('The corrected phone, with the country code.'),
      language: z.enum(['hi', 'en']).optional().describe('The language to write to this customer in.'),
      kind: z.enum(['regular', 'wholesale', 'retail', 'contractor']).optional(),
      notes: z.string().optional().describe('Anything the shop wants to remember about them.'),
    },
    approvalSpec: (args) => {
      const c = store.customerById(String(args.customer_id || '').trim());
      if (!c) throw new ToolError('CUSTOMER_NOT_FOUND', 'No customer on the book answers to that id, name or phone. Nothing was changed.');
      const changes = ['name', 'phone', 'language', 'kind', 'notes']
        .filter((k) => args[k] !== undefined && String(args[k] ?? '') !== String(c[k] ?? ''))
        .map((k) => `${k}: ${c[k] ?? 'nothing'} -> ${args[k] ?? 'nothing'}`);
      if (!changes.length) throw new ToolError('NO_CHANGE', 'Every field you named already says that. Nothing was changed.');
      return {
        action: 'edit_customer',
        recipient: c.name,
        channel: 'shop-book',
        words: `Edit customer ${c.name}: ${changes.join('; ')}`,
        payload: { customer_id: c.id, changes },
      };
    },
    handler: (args) => {
      const c = store.customerById(String(args.customer_id || '').trim());
      if (!c) throw new ToolError('CUSTOMER_NOT_FOUND', 'No customer on the book answers to that id, name or phone. Nothing was changed.');
      const patch = {};
      for (const k of ['name', 'phone', 'language', 'kind', 'notes']) if (args[k] !== undefined) patch[k] = args[k];
      const row = store.editCustomer(c.id, patch);
      return {
        data: {
          customer_id: row.id, name: row.name, phone: row.phone, language: row.language, kind: row.kind, notes: row.notes,
          where: 'The shop\'s own book: the same row the customers page reads.',
          undo: 'Put the old values back the same way, with customers (op edit) and the fields you want restored.',
        },
      };
    },
    summary: (a, env) => `edited ${env?.data?.name || a.customer_id}`,
  },
  {
    name: 'delete_customer',
    title: 'Take a customer off the book',
    scope: 'A',
    status: 'ours',
    built: 'real',
    description: 'Removes one customer from the book: they leave every list at once and can be put back for thirty days with restore_customer. It refuses a customer who has an invoice or a payment, because those rows are never deleted and would be left pointing at nobody.',
    source: store.SOURCE.customers,
    input: { customer_id: z.string().describe('The customer id, or their name or phone exactly as it is on the book.') },
    approvalSpec: (args) => {
      const c = store.customerById(String(args.customer_id || '').trim());
      if (!c) throw new ToolError('CUSTOMER_NOT_FOUND', 'No customer on the book answers to that id, name or phone. Nothing was removed.');
      const ledger = store.customerLedger(c.id);
      if (ledger.invoices.length || ledger.payments.length) {
        throw new ToolError('CUSTOMER_HAS_RECORDS', `${c.name} has ${ledger.invoices.length} invoice(s) and ${ledger.payments.length} payment(s) on the book. An issued invoice and a payment are never deleted, so removing the customer would leave those rows pointing at nobody. Nothing was removed. If the money will never come, write the invoice off with invoices (op write_off) and keep the customer.`);
      }
      return {
        action: 'delete_customer',
        recipient: c.name,
        channel: 'shop-book',
        words: `Remove customer ${c.name}${c.phone ? ` (${c.phone})` : ''} from the book. They leave every list now and can be put back for ${store.RESTORE_WINDOW_DAYS} days with customers (op restore).`,
        payload: { customer_id: c.id },
      };
    },
    handler: (args) => {
      const row = store.removeCustomer(String(args.customer_id || '').trim());
      if (!row) throw new ToolError('CUSTOMER_NOT_FOUND', 'No customer on the book answers to that id, name or phone. Nothing was removed.');
      return {
        data: {
          customer_id: row.id, name: row.name, removed_at: row.deleted_at,
          where: 'The shop\'s own book: the row is still there with the day it was removed, and no list shows it.',
          undo: `Put them back with customers (op restore) and customer_id ${row.id}. That works for ${store.RESTORE_WINDOW_DAYS} days from today; after that the row stays off the book and cannot be brought back by a tool.`,
        },
      };
    },
    summary: (a, env) => `removed ${env?.data?.name || a.customer_id}`,
  },
  {
    name: 'restore_customer',
    title: 'Put a removed customer back',
    scope: 'A',
    status: 'ours',
    built: 'real',
    description: 'Puts a customer who was removed back on the book, inside the thirty days the removal promised. After that the window is closed and this refuses rather than quietly doing something else.',
    source: store.SOURCE.customers,
    input: { customer_id: z.string().describe('The id of the customer who was removed.') },
    approvalSpec: (args) => {
      const found = store.restoreCustomerPreview(String(args.customer_id || '').trim());
      if (found.status === 'missing') throw new ToolError('CUSTOMER_NOT_FOUND', 'No customer on the book has that id. Nothing was changed.');
      if (found.status === 'on_book') throw new ToolError('CUSTOMER_ON_BOOK', `${found.row.name} is already on the book. Nothing was changed.`);
      if (found.status === 'window_closed') throw new ToolError('RESTORE_WINDOW_CLOSED', `${found.row.name} was removed ${found.days} days ago, and a removal can be put back for ${store.RESTORE_WINDOW_DAYS} days only. Nothing was changed.`);
      return {
        action: 'restore_customer',
        recipient: found.row.name,
        // Inside the book, and it only puts back what was taken off: putting
        // something back can only help, so it does not stop for a yes.
        channel: 'own-store',
        words: `Put customer ${found.row.name} back on the book.`,
        payload: { customer_id: found.row.id },
      };
    },
    handler: (args) => {
      const found = store.restoreCustomer(String(args.customer_id || '').trim());
      if (found.status !== 'restored') {
        const why = found.status === 'missing' ? 'No customer on the book has that id.'
          : found.status === 'on_book' ? `${found.row.name} is already on the book.`
          : `${found.row.name} was removed more than ${store.RESTORE_WINDOW_DAYS} days ago.`;
        throw new ToolError('NOT_RESTORED', `${why} Nothing was changed.`);
      }
      return {
        data: {
          customer_id: found.row.id, name: found.row.name, phone: found.row.phone,
          where: 'The shop\'s own book: the same row the customers page reads.',
          undo: `Take them off again with customers (op delete) and customer_id ${found.row.id}.`,
        },
      };
    },
    summary: (a, env) => `restored ${env?.data?.name || a.customer_id}`,
  },
  {
    name: 'discard_draft',
    title: 'Discard a saved draft',
    scope: 'A',
    status: 'ours',
    built: 'real',
    description: 'Deletes one saved draft that was never sent. The words are gone: this is permanent, and it is said before it happens. A draft that was already handed over or sent is refused, because that is a record of something that left the shop.',
    source: store.SOURCE.drafts,
    input: { draft_id: z.string().describe('The draft id, e.g. drf_1a2b3c4d5e.') },
    approvalSpec: ({ draft_id }) => {
      const draft = store.draftById(String(draft_id || '').trim());
      if (!draft) throw new ToolError('DRAFT_NOT_FOUND', 'No draft on the book has that id. Nothing was discarded.');
      if (draft.status && draft.status !== 'draft') throw new ToolError('DRAFT_ALREADY_OUT', `That draft is ${draft.status}, not a draft any more: it is a record of something that left the shop. Nothing was discarded.`);
      return {
        action: 'discard_draft',
        recipient: draft.to_handle || 'the draft',
        // Not the inside-the-book channel: a discard cannot be undone, so the
        // words are shown and a yes is taken before they are deleted.
        channel: 'shop-book',
        words: `Discard the ${draft.channel || 'saved'} draft to ${draft.to_handle || 'the customer'}. The words are deleted for good and cannot be brought back.`,
        payload: { draft_id: draft.id },
      };
    },
    handler: ({ draft_id }) => {
      const out = store.discardDraft(String(draft_id || '').trim());
      if (out.status === 'missing') throw new ToolError('DRAFT_NOT_FOUND', 'No draft on the book has that id. Nothing was discarded.');
      if (out.status !== 'discarded') throw new ToolError('DRAFT_ALREADY_OUT', `That draft is ${out.status}, not a draft any more. Nothing was discarded.`);
      return {
        data: {
          draft_id: out.draft.id, channel: out.draft.channel, to: out.draft.to_handle,
          permanent: true,
          where: 'The shop\'s own book: the draft row is gone.',
          undo: 'There is none. The words are deleted, which is why the yes said so before it happened.',
        },
      };
    },
    summary: (a) => `discarded ${a.draft_id}`,
  },
  {
    name: 'add_stock_line',
    title: 'Add a stock line',
    scope: 'A',
    status: 'ours',
    built: 'real',
    description: 'Adds one line to the shop\'s own stock table: SKU, name, unit, quantity on hand, reorder point and cost. A SKU that is already there is refused rather than overwritten. It stops for one yes before it writes.',
    source: store.SOURCE.stock,
    input: {
      sku: z.string().describe('The shop\'s own code, e.g. RICE-5.'),
      name: z.string().describe('What the line is, e.g. "Rice 5kg".'),
      unit: z.string().default('piece').describe('piece, bag, kg, litre, packet.'),
      qty: z.number().min(0).default(0).describe('How many are on the shelf now.'),
      reorder_point: z.number().min(0).default(0).describe('Below this, the line counts as short.'),
      cost_paise: z.number().int().min(0).default(0).describe('What one costs the shop, in paise.'),
      supplier: z.string().optional().describe('Supplier name as it is on the suppliers page. Left out means no supplier on the line.'),
    },
    approvalSpec: (args) => {
      const sku = String(args.sku || '').trim().toUpperCase();
      if (!sku) throw new ToolError('NO_SKU', 'A stock line needs a SKU.');
      if (!String(args.name || '').trim()) throw new ToolError('NO_NAME', 'A stock line needs a name.');
      // Look before asking: a yes for a line that is already there, or for a
      // supplier nobody typed in, would be spent on a call that cannot run.
      if (store.stockRows().some((r) => r.sku === sku)) {
        throw new ToolError('STOCK_EXISTS', `The book already has a line for ${sku}. Use set_stock_qty to change what is on hand.`);
      }
      if (args.supplier && !store.suppliers().some((x) => x.name.toLowerCase() === String(args.supplier).toLowerCase())) {
        throw new ToolError('SUPPLIER_NOT_FOUND', `No supplier named "${args.supplier}" in the book. Add them on the suppliers page first, or leave the supplier out.`);
      }
      return {
        action: 'add_stock_line',
        recipient: 'own-store',
        channel: 'shop-book',
        words: `Add stock line ${sku} ${String(args.name).trim()}: ${Number(args.qty) || 0} ${args.unit || 'piece'} on hand, reorder at ${Number(args.reorder_point) || 0}, cost ${inr(Number(args.cost_paise) || 0)}`,
        payload: { sku, name: args.name },
      };
    },
    handler: (args) => {
      const sku = String(args.sku || '').trim().toUpperCase();
      if (store.stockRows().some((r) => r.sku === sku)) {
        throw new ToolError('STOCK_EXISTS', `The book already has a line for ${sku}. Use set_stock_qty to change what is on hand.`);
      }
      let supplierId = null;
      if (args.supplier) {
        const sup = store.suppliers().find((x) => x.name.toLowerCase() === String(args.supplier).toLowerCase());
        if (!sup) throw new ToolError('SUPPLIER_NOT_FOUND', `No supplier named "${args.supplier}" in the book. Add them on the suppliers page first, or leave the supplier out.`);
        supplierId = sup.id;
      }
      const row = store.addStockLine({
        sku, name: String(args.name).trim(), unit: args.unit || 'piece', qty: Number(args.qty) || 0,
        reorderPoint: Number(args.reorder_point) || 0, costPaise: Number(args.cost_paise) || 0, supplierId,
      });
      return {
        data: {
          sku: row.sku, name: row.name, unit: row.unit, qty_on_hand: row.qty,
          reorder_point: row.reorder_point, cost_display: inr(row.cost_paise),
          supplier: args.supplier || null,
          where: 'The shop\'s own stock table: the same rows the stock page reads.',
          undo: `Remove the line with business stock (op remove_line) and sku ${row.sku}. A line that still has stock on the shelf, or a history of moves, is refused: the number on the shelf and the moves behind it are the shop's record of what happened, so they are not thrown away to tidy a list.`,
        },
      };
    },
    summary: (a, env) => `added ${env?.data?.sku || a.sku}`,
  },
  {
    name: 'set_stock_qty',
    title: 'Set what is on hand',
    scope: 'A',
    status: 'ours',
    built: 'real',
    description: 'Sets the quantity on hand for one SKU, for when a delivery came in or the shelf was counted. It refuses a SKU the book does not have, and stops for one yes before it writes.',
    source: store.SOURCE.stock,
    input: {
      sku: z.string().describe('The SKU to change.'),
      qty: z.number().min(0).describe('What is on the shelf after this count, in the line\'s own unit.'),
    },
    approvalSpec: (args) => {
      const sku = String(args.sku || '').trim().toUpperCase();
      const row = store.stockRows().find((r) => r.sku === sku);
      if (!row) throw new ToolError('STOCK_NOT_FOUND', `No stock line ${sku} in the book. Add it first with add_stock_line.`);
      if (!(Number(args.qty) >= 0)) throw new ToolError('BAD_QTY', 'The quantity has to be zero or more.');
      return {
        action: 'set_stock_qty',
        recipient: 'own-store',
        channel: 'shop-book',
        words: `${sku} ${row.name}: ${row.qty_on_hand} -> ${Number(args.qty)} ${row.unit}`,
        payload: { sku, from: row.qty_on_hand, to: Number(args.qty) },
      };
    },
    handler: (args) => {
      const before = store.stockRows().find((r) => r.sku === String(args.sku || '').trim().toUpperCase());
      const row = store.setStockQty({ sku: args.sku, qty: args.qty });
      return {
        data: {
          sku: row.sku, name: row.name, qty_on_hand: row.qty, unit: row.unit,
          short: row.qty < row.reorder_point,
          where: 'The shop\'s own stock table: the same rows the stock page reads.',
          undo: `Set it back with business stock (op set_qty), sku ${row.sku} and qty ${before ? before.qty_on_hand : '?'} ${row.unit}. That was the number on the shelf before this call.`,
        },
      };
    },
    summary: (a, env) => `${env?.data?.sku || a.sku} at ${env?.data?.qty_on_hand ?? a.qty}`,
  },
  {
    name: 'duplicate_invoice',
    title: 'The same order again',
    scope: 'A',
    status: 'ours',
    built: 'real',
    description: 'Copies an invoice into a new one for the same customer with the same lines, a number of its own and a due date of its own, for a repeat order. The original is not touched: a repeat order is a second document, not an edit. It refuses an invoice the book does not have, and one with no lines to copy, before it asks for a yes.',
    source: store.SOURCE.invoices,
    input: {
      invoice_id: z.string().describe('The invoice to copy: its id, or its number as printed.'),
      due_on: z.string().optional().describe('When the copy is due, YYYY-MM-DD. Defaults to fourteen days from today.'),
      note: z.string().optional().describe('The description line for the copy. Defaults to the one on the original.'),
    },
    approvalSpec: (args) => {
      const from = store.invoiceById(args.invoice_id);
      if (!from) throw new ToolError('NO_INVOICE', `No invoice ${args.invoice_id} in the book. Nothing was made.`);
      const lines = store.invoiceLines(from.id);
      if (!lines.length) throw new ToolError('NO_LINES', `Invoice ${from.number} has no lines to copy. Nothing was made.`);
      const total = lines.reduce((s, l) => s + l.line_total_paise, 0);
      return {
        action: 'duplicate_invoice', recipient: 'own-store', channel: 'shop-book',
        words: `Make a new invoice for ${from.customer_name} copying ${from.number}: ${lines.length} line(s), ₹${(total / 100).toFixed(2)}${args.due_on ? `, due ${args.due_on}` : ''}. The original stays exactly as it is.`,
        payload: { from: from.id, from_number: from.number, lines: lines.length, total_paise: total, due_on: args.due_on || null },
      };
    },
    handler: (args) => {
      const made = store.duplicateInvoice({ invoiceId: args.invoice_id, dueOn: args.due_on || null, note: args.note || null });
      return {
        data: {
          invoice: made.invoice, number: made.invoice.number, customer: made.customer.name,
          lines: made.lines.length, total_paise: made.invoice.amount_paise, due_on: made.invoice.due_on,
          copied_from: made.from,
          reading: `A new invoice, ${made.invoice.number}, with the same ${made.lines.length} line(s) as ${made.from.number}. ${made.from.number} is unchanged.`,
        },
      };
    },
    summary: (a, env) => `${env?.data?.number || 'a copy'} from ${a.invoice_id}`,
  },
  {
    name: 'write_off_invoice',
    title: 'Money that is not coming',
    scope: 'A',
    status: 'ours',
    built: 'real',
    description: 'Marks an invoice as written off, with the reason and the day, so it stops being counted as unpaid without being called paid. The amount it was for and any part already paid stay on the record; what changes is that nobody is waiting for the rest. It refuses an invoice the book does not have, one that is already paid or already written off, and a write-off with no reason, before it asks for a yes.',
    source: store.SOURCE.invoices,
    input: {
      invoice_id: z.string().describe('The invoice to write off: its id, or its number as printed.'),
      reason: z.string().describe('Why the money is not coming, in words, e.g. "the shop shut down and the owner has left the number".'),
    },
    approvalSpec: (args) => {
      const inv = store.invoiceById(args.invoice_id);
      if (!inv) throw new ToolError('NO_INVOICE', `No invoice ${args.invoice_id} in the book. Nothing was changed.`);
      if (!['open', 'part_paid'].includes(inv.status)) {
        throw new ToolError('NOTHING_TO_WRITE_OFF', `Invoice ${inv.number} is ${inv.status}, so there is nothing to write off. Nothing was changed.`);
      }
      if (!String(args.reason || '').trim()) throw new ToolError('REASON_REQUIRED', 'A write-off needs a reason in words. Nothing was changed.');
      const due = inv.amount_paise - inv.paid_paise;
      return {
        action: 'write_off_invoice', recipient: 'own-store', channel: 'shop-book',
        words: `Write off ${inv.number} for ${inv.customer_name}: ₹${(due / 100).toFixed(2)} that is not coming, because ${String(args.reason).trim()}. It stops being unpaid and is not marked paid.`,
        payload: { invoice_id: inv.id, number: inv.number, written_off_paise: due, reason: String(args.reason).trim() },
      };
    },
    handler: (args) => {
      const out = store.writeOffInvoice({ invoiceId: args.invoice_id, reason: args.reason });
      return {
        data: {
          invoice: out.invoice, number: out.invoice.number, status: out.invoice.status,
          written_off_paise: out.written_off_paise, written_off_on: out.written_off_on, reason: out.reason,
          reading: `${out.invoice.number} is written off, not paid: ₹${(out.written_off_paise / 100).toFixed(2)} that nobody is waiting for any more, with the reason kept. It is no longer in the unpaid list.`,
        },
      };
    },
    summary: (a, env) => `${env?.data?.number || a.invoice_id} written off`,
  },
  {
    name: 'receive_stock',
    title: 'A delivery came in',
    scope: 'A',
    status: 'ours',
    built: 'real',
    description: 'Adds what a delivery brought to the quantity on hand for one SKU, and records the move: how many came, from which supplier, against which bill or challan, and the reason in words. The quantity goes up by the delivery; it never sets the shelf to a number, which is what adjusting is for. It refuses a SKU the book does not have, and a delivery of zero or less, before it asks for a yes.',
    source: store.SOURCE.stock,
    input: {
      sku: z.string().describe('The SKU that arrived.'),
      qty: z.number().positive().describe('How many arrived, in the line\'s own unit.'),
      supplier: z.string().optional().describe('Who it came from: a supplier name on the book, or their id.'),
      reference: z.string().optional().describe('The bill or challan number this delivery came with.'),
      reason: z.string().optional().describe('What this was, in words, e.g. "the Tuesday order".'),
    },
    approvalSpec: (args) => {
      const sku = String(args.sku || '').trim().toUpperCase();
      const row = store.stockRows().find((r) => r.sku === sku);
      if (!row) throw new ToolError('STOCK_NOT_FOUND', `No stock line ${sku} in the book. Add it first with stock (op add_line).`);
      if (!(Number(args.qty) > 0)) throw new ToolError('BAD_QTY', 'A delivery is a positive quantity. Nothing was written.');
      return {
        action: 'receive_stock', recipient: 'own-store', channel: 'shop-book',
        words: `${row.name} (${sku}): ${row.qty_on_hand} + ${Number(args.qty)} = ${row.qty_on_hand + Number(args.qty)} ${row.unit}${args.supplier ? `, from ${args.supplier}` : ''}${args.reference ? `, against ${args.reference}` : ''}.`,
        payload: { sku, from: row.qty_on_hand, add: Number(args.qty), supplier: args.supplier || null, reference: args.reference || null },
      };
    },
    handler: (args) => {
      const row = store.receiveStock({ sku: args.sku, qty: args.qty, reason: args.reason || null, supplier: args.supplier || null, reference: args.reference || null });
      return {
        data: {
          sku: row.sku, name: row.name, was: row.qty - row.move.delta, added: row.move.delta, qty_on_hand: row.qty, unit: row.unit,
          supplier: row.supplier_name, supplier_on_the_book: row.supplier_on_the_book,
          reference: row.move.reference, move_id: row.move.id, moved_at: row.move.moved_at,
          short: row.qty < row.reorder_point,
          reading: `The shelf went up by ${row.move.delta} ${row.unit}. The move is kept with the line, so the number on the shelf can be explained later.`
            + (row.supplier_name && !row.supplier_on_the_book ? ` ${row.supplier_name} is not on the supplier list, so the name is kept on the move and nowhere else: add them with stock (op suppliers) if their rates matter.` : ''),
          undo: `Take the delivery back off the shelf with business stock (op adjust), sku ${row.sku}, delta ${-row.move.delta} and a reason saying why. The delivery move itself stays in the history, because a move is a record of what happened, not a row to delete.`,
        },
      };
    },
    summary: (a, env) => `${env?.data?.added ?? a.qty} in, now ${env?.data?.qty_on_hand ?? '?'}`,
  },
  {
    name: 'adjust_stock',
    title: 'The count does not match the shelf',
    scope: 'A',
    status: 'ours',
    built: 'real',
    description: 'Corrects one stock line after a count: give the quantity you counted, or how far off the shelf is, and it moves the line by the difference and records why. A reason is required, because an adjustment with no reason is a number changing for nobody. It refuses a SKU the book does not have, a missing count and a reason, and a result below zero, before it asks for a yes.',
    source: store.SOURCE.stock,
    input: {
      sku: z.string().describe('The SKU that was counted.'),
      counted_qty: z.number().min(0).optional().describe('What is actually on the shelf. Give this or delta, not both.'),
      delta: z.number().optional().describe('How far the shelf is off, e.g. -2 for two missing. Give this or counted_qty.'),
      reason: z.string().describe('Why the shelf does not match the book, in words, e.g. "two broken in the rain".'),
    },
    approvalSpec: (args) => {
      const sku = String(args.sku || '').trim().toUpperCase();
      const row = store.stockRows().find((r) => r.sku === sku);
      if (!row) throw new ToolError('STOCK_NOT_FOUND', `No stock line ${sku} in the book. Nothing was changed.`);
      if (!String(args.reason || '').trim()) throw new ToolError('REASON_REQUIRED', 'An adjustment needs a reason in words. Nothing was changed.');
      const hasCount = args.counted_qty !== undefined && args.counted_qty !== null;
      const hasDelta = args.delta !== undefined && args.delta !== null;
      if (!hasCount && !hasDelta) throw new ToolError('BAD_ADJUSTMENT', 'Give the quantity you counted, or how far the shelf is off by. Nothing was changed.');
      if (hasCount && hasDelta) throw new ToolError('BAD_ADJUSTMENT', 'Give the counted quantity or the difference, not both: two answers can disagree. Nothing was changed.');
            const after = hasCount ? Number(args.counted_qty) : row.qty_on_hand + Number(args.delta);
      if (!(after >= 0)) throw new ToolError('BAD_ADJUSTMENT', `That would leave ${after} ${row.unit} on the shelf, and stock cannot be negative. Nothing was changed.`);
      return {
        action: 'adjust_stock', recipient: 'own-store', channel: 'shop-book',
        words: `${row.name} (${sku}): ${row.qty_on_hand} -> ${after} ${row.unit}, because ${String(args.reason).trim()}.`,
        payload: { sku, from: row.qty_on_hand, to: after, reason: String(args.reason).trim() },
      };
    },
    handler: (args) => {
      const row = store.adjustStock({ sku: args.sku, countedQty: args.counted_qty ?? null, delta: args.delta ?? null, reason: String(args.reason).trim() });
      return {
        data: {
          sku: row.sku, name: row.name, was: row.qty - row.move.delta, now: row.qty, change: row.move.delta, unit: row.unit,
          reason: row.move.reason, move_id: row.move.id, moved_at: row.move.moved_at,
          short: row.qty < row.reorder_point,
          reading: `The shelf moved by ${row.move.delta} ${row.unit}, and the reason is kept with the move.`,
          undo: `Correct it again with business stock (op adjust), sku ${row.sku}, delta ${-row.move.delta} and a reason saying why. The move you just made stays in the history.`,
        },
      };
    },
    summary: (a, env) => `${env?.data?.change ?? '?'} on ${env?.data?.sku || a.sku}`,
  },
  {
    name: 'remove_supplier',
    title: 'Take a supplier off the book',
    scope: 'A',
    status: 'ours',
    built: 'real',
    description: 'Removes one supplier the shop typed in. It refuses a supplier who still has a rate or a stock line pointing at them, by name and count, because those rows would be left pointing at nobody. It stops for the owner\'s own tap before it writes.',
    source: store.SOURCE.rates,
    input: { supplier: z.string().describe('Supplier id or name, as it is on the book.') },
    approvalSpec: (args) => {
      const sup = store.suppliers().find((x) => x.id === args.supplier || x.name === args.supplier);
      if (!sup) throw new ToolError('SUPPLIER_NOT_FOUND', `No supplier "${args.supplier}" on this book. Nothing was removed.`);
      const rates = store.supplierRates().filter((r) => r.supplier_id === sup.id);
      const lines = store.stockRows().filter((r) => r.supplier === sup.name);
      if (rates.length || lines.length) {
        throw new ToolError('SUPPLIER_IN_USE', `${sup.name} is on ${rates.length} rate(s) and ${lines.length} stock line(s). Removing the supplier would leave those rows pointing at nobody. Nothing was removed. Remove the rate with business stock (op remove_rate), and change the stock line\'s supplier by adding the line again under the right one.`);
      }
      return {
        action: 'remove_supplier', recipient: sup.name, channel: 'shop-book',
        words: `Remove supplier ${sup.name}${sup.phone ? ` (${sup.phone})` : ''} from the shop's book. It is gone for good: there is no undo for this one.`,
        payload: { supplier_id: sup.id },
      };
    },
    handler: (args) => {
      const out = store.removeSupplier(String(args.supplier || '').trim());
      if (out.status !== 'removed') {
        const why = out.status === 'missing' ? 'No supplier on the book answers to that.'
          : `${out.supplier.name} still has ${(out.rates || []).length} rate(s) and ${(out.lines || []).length} stock line(s) pointing at them.`;
        throw new ToolError('SUPPLIER_NOT_REMOVED', `${why} Nothing was removed.`);
      }
      return { data: { supplier_id: out.supplier.id, name: out.supplier.name, permanent: true,
        where: 'The shop\'s own book: the row is gone.',
        undo: 'There is none: the row is deleted, which is why the yes said so before it happened.' } };
    },
    summary: (a, env) => `removed supplier ${env?.data?.name || a.supplier}`,
  },
  {
    name: 'remove_stock_line',
    title: 'Take a stock line off the book',
    scope: 'A',
    status: 'ours',
    built: 'real',
    description: 'Removes one stock line the shop typed in, with any rates recorded against it. It refuses a line that still has stock on the shelf or a history of moves, because the number on the shelf and the moves behind it are the record of what happened. It stops for the owner\'s own tap before it writes.',
    source: store.SOURCE.stock,
    input: { sku: z.string().describe('The SKU to remove.') },
    approvalSpec: (args) => {
      const sku = String(args.sku || '').trim().toUpperCase();
      const row = store.stockRows().find((r) => r.sku === sku);
      if (!row) throw new ToolError('STOCK_NOT_FOUND', `No stock line ${sku} on the book. Nothing was removed.`);
      const moves = all('SELECT count(*) AS n FROM biz_stock_moves WHERE sku = ?', sku)[0].n;
      if (Number(row.qty_on_hand) !== 0) throw new ToolError('STOCK_STILL_ON_SHELF', `${sku} still says ${row.qty_on_hand} ${row.unit} on the shelf. Nothing was removed. Count it to zero with business stock (op adjust) and a reason, then remove the line.`);
      if (moves > 0) throw new ToolError('STOCK_HAS_HISTORY', `${sku} has ${moves} move(s) behind it, so the line is the record of what happened to it. Nothing was removed.`);
      return {
        action: 'remove_stock_line', recipient: sku, channel: 'shop-book',
        words: `Remove stock line ${sku} (${row.name}) from the shop's book, with any supplier rates recorded against it. It is gone for good: there is no undo for this one.`,
        payload: { sku },
      };
    },
    handler: (args) => {
      const out = store.removeStockLine(String(args.sku || '').trim());
      if (out.status !== 'removed') {
        const why = out.status === 'missing' ? 'No stock line on the book has that SKU.'
          : out.status === 'has_stock' ? `${out.line.sku} still says ${out.qty} on the shelf.`
          : `${out.line.sku} has ${out.moves} move(s) behind it.`;
        throw new ToolError('STOCK_NOT_REMOVED', `${why} Nothing was removed.`);
      }
      return { data: { sku: out.line.sku, name: out.line.name, permanent: true,
        where: 'The shop\'s own book: the line and its rates are gone.',
        undo: 'There is none: the row is deleted, which is why the yes said so before it happened.' } };
    },
    summary: (a, env) => `removed ${env?.data?.sku || a.sku}`,
  },
  {
    name: 'remove_rate',
    title: 'Remove a rate a supplier quoted',
    scope: 'A',
    status: 'ours',
    built: 'real',
    description: 'Removes one recorded rate: one supplier, one stock item. The quote is gone from compare_rates, and there is no undo for this one. It stops for the owner\'s own tap before it writes.',
    source: store.SOURCE.rates,
    input: { supplier: z.string().describe('Supplier id or name.'), sku: z.string().describe('The stock item\'s SKU.') },
    approvalSpec: (args) => {
      const sup = store.suppliers().find((x) => x.id === args.supplier || x.name === args.supplier);
      if (!sup) throw new ToolError('SUPPLIER_NOT_FOUND', `No supplier "${args.supplier}" on this book. Nothing was removed.`);
      const sku = String(args.sku || '').trim().toUpperCase();
      const rate = store.supplierRates(sku).find((r) => r.supplier_id === sup.id);
      if (!rate) throw new ToolError('RATE_NOT_FOUND', `${sup.name} has no rate recorded for ${sku}. Nothing was removed.`);
      return {
        action: 'remove_rate', recipient: sup.name, channel: 'shop-book',
        words: `Remove ${sup.name}'s recorded rate for ${sku}, ${inr(rate.rate_paise)} quoted ${rate.quoted_on}. It is gone for good: there is no undo for this one.`,
        payload: { supplier_id: sup.id, sku },
      };
    },
    handler: (args) => {
      const out = store.removeSupplierRate({ supplierId: String(args.supplier || '').trim(), sku: String(args.sku || '').trim() });
      if (out.status !== 'removed') throw new ToolError('RATE_NOT_REMOVED', `Nothing was removed: ${out.status.replace('_', ' ')}.`);
      return { data: { supplier: out.supplier.name, sku: out.rate.sku, was_paise: out.rate.rate_paise, quoted_on: out.rate.quoted_on, permanent: true,
        where: 'The shop\'s own book: the rate row is gone.',
        undo: 'There is none: the row is deleted. The quote can be recorded again with business stock (op set_rate) if it was a mistake.' } };
    },
    summary: (a, env) => `removed rate ${env?.data?.sku || a.sku}`,
  },
  // ---- stock and supply ----------------------------------------------------
  {
    name: 'check_stock_level',
    title: 'Check a stock level',
    scope: 'R',
    status: 'close',
    built: 'real',
    description: 'Current quantity, the reorder point and whether the line is below it. Reads the shop\'s own stock table; live stock from a billing vendor is not wired.',
    source: store.SOURCE.stock,
    input: {
      sku: z.string().optional().describe('One SKU, e.g. RICE-5. Omit for all lines.'),
      below_reorder_only: z.boolean().default(false).describe('Only lines at or below their reorder point.'),
    },
    handler: ({ sku, below_reorder_only }) => {
      let rows = store.stockRows({ belowReorderOnly: Boolean(below_reorder_only) });
      if (sku) rows = rows.filter((r) => r.sku.toLowerCase() === String(sku).toLowerCase());
      return {
        data: {
          count: rows.length,
          below_reorder: rows.filter((r) => r.below_reorder).length,
          items: rows,
          nothing_yet: rows.length ? undefined : nothingYet('a stock line', 'business stock (op add_line)'),
          reading: 'A line is below its reorder point when quantity on hand is at or under it.',
        },
      };
    },
    summary: (a, env) => `${env?.data?.count ?? 0} line(s), ${env?.data?.below_reorder ?? 0} below reorder`,
  },
  {
    name: 'draft_purchase_order',
    title: 'Draft a purchase order',
    scope: 'D',
    status: 'ours',
    built: 'real',
    description: 'Builds a purchase order for the lines that are below their reorder point, grouped by supplier, using the cost the shop typed in, and records each one in the store so it can be found again. Sending it to a supplier is a message, and no supplier system is wired.',
    source: store.SOURCE.stock,
    input: {
      supplier_id: z.string().optional().describe('Only this supplier. Omit for every supplier with a short line.'),
      skus: z.array(z.string()).optional().describe('Specific SKUs. Omit for everything below the reorder point.'),
    },
    handler: ({ supplier_id, skus }) => {
      let rows = store.stockRows({ belowReorderOnly: true });
      if (skus?.length) rows = store.stockRows().filter((r) => skus.map((s) => s.toLowerCase()).includes(r.sku.toLowerCase()));
      const bySupplier = new Map();
      for (const r of rows) {
        if (supplier_id && r.supplier !== supplier_id) continue;
        const key = r.supplier || 'unassigned';
        if (!bySupplier.has(key)) bySupplier.set(key, []);
        bySupplier.get(key).push({ ...r, qty: Math.max(1, Math.ceil((r.reorder_point - r.qty_on_hand) + r.reorder_point * 0.5)) });
      }
      if (!bySupplier.size) throw new ToolError('NOTHING_TO_ORDER', 'No line is below its reorder point, so there is nothing to order.');
      const orders = [...bySupplier.entries()].map(([supplier, lines], i) => {
        const poNumber = `PO-${ymd().replace(/-/g, '')}-${i + 1}`;
        return { supplier, po_number: poNumber, lines, body: purchaseOrderBody({ shopName: shopName(), supplierName: supplier, lines, poNumber }) };
      });
      const draft = store.saveDraft({ kind: 'purchase_order', channel: 'supplier', body: orders.map((o) => o.body).join('\n\n---\n\n') });
      const saved = orders.map((o) => store.savePurchaseOrder({
        poNumber: o.po_number, supplierName: o.supplier,
        supplierId: store.suppliers().find((sp) => sp.name === o.supplier)?.id || null,
        body: o.body, totalPaise: o.lines.reduce((sum, l) => sum + l.qty * l.cost_paise, 0),
        draftId: draft.id, createdBy: 'agent',
      }));
      return {
        data: {
          draft_id: draft.id,
          orders: orders.map((o, i) => ({ ...o, po_id: saved[i].id, status: saved[i].status })),
          note: 'Costs come from the shop\'s own stock table. The orders are recorded in the store; no supplier has been contacted.',
        },
      };
    },
    summary: (a, env) => `${env?.data?.orders?.length ?? 0} supplier PO(s)`,
  },
  {
    name: 'compare_supplier_rates',
    title: 'Compare supplier rates',
    scope: 'R',
    status: 'ours',
    built: 'real',
    description: 'Compares the rates on file for a SKU, cheapest first, with the date each was quoted. A supplier whose rate nobody typed in is absent, not expensive.',
    source: store.SOURCE.rates,
    input: { sku: z.string().optional().describe('One SKU to compare. Omit for every rate on file.') },
    handler: ({ sku }) => {
      const rows = store.supplierRates(sku);
      if (!rows.length) throw new ToolError('NO_RATES', `No rates on file${sku ? ` for ${sku}` : ''}. Suppliers send photos and paper lists; nobody has typed these in yet.`);
      return {
        data: {
          count: rows.length,
          rates: rows.map((r) => ({ sku: r.sku, supplier: r.supplier, rate_paise: r.rate_paise, rate_display: inr(r.rate_paise), quoted_on: r.quoted_on })),
          caveat: 'Only rates someone typed into the shop book are here. Treat a missing supplier as unknown, not expensive.',
        },
      };
    },
    summary: (a, env) => `${env?.data?.count ?? 0} rate(s)`,
  },

  // ---- outreach ------------------------------------------------------------
  {
    name: 'draft_broadcast',
    title: 'Draft a broadcast',
    scope: 'D',
    status: 'ours',
    built: 'real',
    description: 'Writes one personalised draft per customer for an audience, and stores each. Sending them is a separate act, one yes per message unless a standing rule names them.',
    source: store.SOURCE.drafts,
    input: {
      message: z.string().describe('The body of the announcement, e.g. "Kal se fresh stock aa gaya hai".'),
      audience: z.enum(['all', 'regular', 'wholesale', 'contractor']).default('all'),
      customer_ids: z.array(z.string()).optional().describe('An explicit list instead of an audience.'),
    },
    handler: ({ message, audience, customer_ids }) => {
      let people = store.customers();
      if (customer_ids?.length) people = people.filter((c) => customer_ids.includes(c.id) || customer_ids.includes(c.name));
      else if (audience !== 'all') people = people.filter((c) => c.kind === audience);
      if (!people.length) throw new ToolError('NO_AUDIENCE', 'That audience matches nobody in the shop book.');
      const drafts = people.map((c) => {
        const body = broadcastBody({ customerName: c.name, shopName: shopName(), message });
        const d = store.saveDraft({ kind: 'broadcast', customerId: c.id, channel: 'whatsapp', to: c.phone, language: c.language, body });
        return { draft_id: d.id, to: d.to_handle, to_name: c.name, body };
      });
      return {
        data: {
          count: drafts.length, drafts,
          next: `Nothing has been sent. ${drafts.length} separate send_whatsapp_message calls would each stop for a yes, or one standing rule could cover this exact broadcast.`,
          undo: `Discard them with business messages (op discard_draft), one draft_id at a time: ${drafts.map((d) => d.draft_id).join(', ') || 'none'}. That deletes the words for good; a draft that was already sent is refused.`,
        },
      };
    },
    summary: (a, env) => `${env?.data?.count ?? 0} broadcast draft(s)`,
  },
  {
    name: 'send_whatsapp_message',
    title: 'Send one message on WhatsApp',
    scope: 'A',
    status: 'usable',
    built: 'real',
    description: 'Sends exactly one stored draft to exactly one number. It stops and asks for one yes bound to those words and that number, and will not send if either changed after the yes.',
    source: store.SOURCE.outbox,
    input: {
      draft_id: z.string().describe('The draft to send, from draft_followup_message or draft_broadcast.'),
    },
    approvalSpec: (args) => {
      const draft = store.draftById(args.draft_id);
      if (!draft) throw new ToolError('DRAFT_NOT_FOUND', `No draft ${args.draft_id}. Draft it first; this tool will not invent words.`);
      if (draft.kind === 'indiamart_reply') throw new ToolError('INDIAMART_HANDOFF_ONLY', 'Use the IndiaMART reply handoff for this draft. Nothing was sent.');
      if (draft.status === 'sent') throw new ToolError('DRAFT_ALREADY_SENT', `Draft ${draft.id} was already sent. Draft a new one rather than sending the same words twice.`);
      if (!draft.to_handle) throw new ToolError('NO_RECIPIENT', `Draft ${draft.id} has no recipient.`);
      const thread = getReplyThread(draft);
      return {
        action: 'send_whatsapp_message',
        recipient: draft.to_handle,
        channel: draft.channel,
        words: draft.body,
        context: thread ? `Reply to ${thread.party_type} ${thread.party_name} from saved thread ${thread.id}.` : null,
        payload: { draft_id: draft.id, channel: draft.channel, ...(thread ? { thread_id: thread.id } : {}) },
      };
    },
    handler: async (args, ctx) => {
      const draft = store.draftById(args.draft_id);
      if (!draft) throw new ToolError('DRAFT_NOT_FOUND', `No draft ${args.draft_id}.`);
      const result = await deliver({
        draftId: draft.id, channel: draft.channel, to: draft.to_handle, body: draft.body,
        approvalId: ctx.approval?.approval?.id || null,
        meta: { draft_kind: draft.kind },
      });
      if (!result.ok) throw new ToolError(result.code || 'DELIVERY_FAILED', result.message || 'Delivery failed.');
      store.markDraftSent(draft.id);
      return {
        source: 'sangati.business.transport: ' + result.transport,
        data: {
          message_id: result.id,
          transport: result.transport,
          delivery_status: result.status,
          to: draft.to_handle,
          body: draft.body,
          file: result.file || null,
          note: result.transport === 'outbox'
            ? 'Written to the outbox with the exact Cloud API payload. No WhatsApp credentials were set, so nothing left this machine.'
            : 'Posted to the WhatsApp Cloud API.',
        },
      };
    },
    summary: (a, env) => `sent ${env?.data?.message_id || a.draft_id} to ${env?.data?.to || '?'}`,
  },
  {
    name: 'read_delivery_results',
    title: 'Read delivery and reply results',
    scope: 'R',
    status: 'usable',
    built: 'real',
    description: 'Reads every message we sent from our own outbox: who it went to, the transport, the exact body, and the recorded status. Delivery receipts and replies need the WhatsApp webhook, which is not wired, and the result says so.',
    source: store.SOURCE.outbox,
    input: { limit: z.number().int().min(1).max(100).default(20) },
    handler: ({ limit = 20 }) => {
      const rows = store.outboxRows(limit);
      return {
        data: {
          count: rows.length,
          transport_in_use: transportName(),
          nothing_yet: rows.length ? undefined : nothingYet('a message sent from here', 'business messages (op send_whatsapp)'),
          items: rows.map((r) => ({ message_id: r.id, to: r.to_handle, status: r.status, transport: r.transport, created_at: r.created_at, approval_id: r.approval_id, body: r.body })),
          missing: 'Delivery receipts (delivered, read) and customer replies are not here. They need the WhatsApp Cloud API webhook, which this build does not run.',
        },
      };
    },
    summary: (a, env) => `${env?.data?.count ?? 0} send record(s)`,
  },
  {
    name: 'read_customer_ranking',
    title: 'The customers who buy the most',
    description: 'The customers invoiced the most in a window, what each was invoiced and paid, what is still unpaid, and how long since their last invoice. Ranked on what was invoiced, not on what was paid, so a big buyer who pays late still shows. Reads only.',
    scope: 'R',
    status: 'ours',
    built: 'real',
    source: store.SOURCE.invoices,
    input: {
      months: z.number().int().min(1).max(60).default(12),
      limit: z.number().int().min(1).max(50).default(10),
    },
    handler: ({ months = 12, limit = 10 }) => {
      const out = store.customerRanking({ months, limit });
      return { data: { ...out, customers: out.customers.map((c) => ({ ...c, invoiced_display: inr(c.invoiced_paise), paid_display: inr(c.paid_paise), unpaid_display: inr(c.unpaid_paise) })) } };
    },
    summary: (a, env) => `${env?.data?.count ?? 0} customer(s) over ${a.months || 12} months`,
  },
  {
    name: 'read_stock_shortfall',
    title: 'What to reorder, and what it would cost',
    description: 'Every item at or below its reorder point, how many are short of that point, and what refilling to the reorder point would cost at the last recorded cost. An item with no cost recorded is listed with the cost left out rather than guessed. Reads only.',
    scope: 'R',
    status: 'ours',
    built: 'real',
    source: store.SOURCE.stock,
    input: {},
    handler: () => {
      const rows = store.stockRows({ belowReorderOnly: true });
      const items = rows.map((r) => {
        const short = Math.max(0, Number(r.reorder_point) - Number(r.qty_on_hand));
        return {
          sku: r.sku, name: r.name, unit: r.unit, qty_on_hand: r.qty_on_hand, reorder_point: r.reorder_point,
          short_by: short, supplier: r.supplier,
          refill_cost_paise: r.cost_paise ? short * Number(r.cost_paise) : null,
        };
      });
      const withCost = items.filter((i) => i.refill_cost_paise !== null);
      const total = withCost.reduce((n, i) => n + i.refill_cost_paise, 0);
      return {
        data: {
          count: items.length,
          items: items.map((i) => ({ ...i, refill_cost_display: i.refill_cost_paise === null ? null : inr(i.refill_cost_paise) })),
          refill_total_paise: total,
          refill_total_display: inr(total),
          costed: withCost.length,
          reading: 'Refill is to the reorder point, at the last cost recorded for that item. Nothing is ordered here, and an item with no cost on file is left out of the total rather than priced at a guess.',
        },
      };
    },
    summary: (a, env) => `${env?.data?.count ?? 0} item(s) to reorder`,
  },
];

// Works out what invoice create_invoice_in_billing is about to write, from either a
// stored draft or explicit lines, so the approval can be bound to the exact amount.
// A counter sale and a payment both need the same three facts worked out before
// anything is written: who, how much, and when. Both are checked here so the
// approval the person sees names the same numbers the write will use.
function salePlan(args) {
  const paidOn = args.paid_on || ymd();
  if (!isRealDate(paidOn)) throw new ToolError('BAD_DATE', `"${paidOn}" is not a real date. Use YYYY-MM-DD.`);
  const lines = store.cleanLines(args.lines || []);
  const total = lines.reduce((s, l) => s + l.line_total_paise, 0);
  const walkIn = Boolean(args.walk_in) || (!args.customer_name && !args.customer_phone);
  let customer = null;
  if (args.customer_name || args.customer_phone) {
    const named = String(args.customer_name || args.customer_phone).trim();
    customer = store.customerById(named) || store.addCustomer({
      name: String(args.customer_name || 'Customer').trim(),
      phone: args.customer_phone || null,
      kind: 'regular',
    });
  } else {
    customer = store.customerById('Walk-in customer') || store.addCustomer({ name: 'Walk-in customer', kind: 'walk_in' });
  }
  return { customer, lines, total, mode: args.paid_with || 'cash', paidOn, walkIn, note: args.note || null };
}

function paymentPlan(args) {
  const paidOn = args.paid_on || ymd();
  if (!isRealDate(paidOn)) throw new ToolError('BAD_DATE', `"${paidOn}" is not a real date. Use YYYY-MM-DD.`);
  const invoice = store.invoiceById(args.invoice_id);
  if (!invoice) throw new ToolError('INVOICE_NOT_FOUND', `No invoice ${args.invoice_id} in this book. Read business invoices (op unpaid) to see what is there.`);
  const due = invoice.amount_paise - invoice.paid_paise;
  const amount = args.amount_paise === undefined || args.amount_paise === null ? due : Math.round(Number(args.amount_paise));
  if (!(amount > 0)) throw new ToolError('NOTHING_DUE', `${invoice.number} has nothing left to pay.`);
  if (amount > due) throw new ToolError('AMOUNT_TOO_HIGH', `${invoice.number} has ${inr(due)} outstanding; ${inr(amount)} is more than that.`);
  return { invoice, amount, mode: args.paid_with || 'cash', paidOn };
}

function invoicePlan(args) {
  if (args.draft_id) {
    const d = store.draftById(args.draft_id);
    if (!d) throw new ToolError('DRAFT_NOT_FOUND', `No draft ${args.draft_id}. Draft the invoice first.`);
    if (d.kind !== 'invoice') throw new ToolError('NOT_AN_INVOICE_DRAFT', `Draft ${d.id} is a ${d.kind} draft, not an invoice draft.`);
    const c = store.customerById(d.customer_id);
    if (!c) throw new ToolError('CUSTOMER_NOT_FOUND', `The draft's customer ${d.customer_id} is no longer in the book.`);
    let lines = [];
    try { lines = JSON.parse(d.payload_json || '{}').lines || []; } catch { lines = []; }
    if (!lines.length) throw new ToolError('DRAFT_HAS_NO_LINES', `Draft ${d.id} was written before line items were stored. Give customer_id and lines instead.`);
    const computed = store.cleanLines(lines);
    return { customer: c, lines: computed, total: computed.reduce((s, l) => s + l.line_total_paise, 0), dueOn: args.due_on || null, note: args.note || null };
  }
  if (!args.customer_id || !args.lines?.length) {
    throw new ToolError('NOTHING_TO_INVOICE', 'Give a draft_id, or a customer_id and at least one line.');
  }
  const c = store.customerById(args.customer_id);
  if (!c) throw new ToolError('CUSTOMER_NOT_FOUND', `No customer matching "${args.customer_id}".`);
  const computed = store.cleanLines(args.lines);
  return { customer: c, lines: computed, total: computed.reduce((s, l) => s + l.line_total_paise, 0), dueOn: args.due_on || null, note: args.note || null };
}

// The common layer, business side: email, form filling, registration.
businessTools.push(...commonTools);

// External leaves: other people's services, wrapped with the same scopes, gate and
// audit. Each refuses with NOT_CONFIGURED when its credential is absent.
businessTools.push(...externalTools, ...indiamartTools, ...websiteTools, ...threadTools, ...gstProfileTools);

export const businessVertical = {
  id: 'business',
  name: 'Business and entrepreneurship',
  mcpName: 'sangati-business',
  summary: 'A shop\'s dues, stock and customers, on a real store.',
  tools: mergedTools('business', [...businessTools, ...documentToolsFor('business'), rulesTool('business', 'the shop'), findTool('business')]),
  seed: seedBusiness,
  onSeed: seedBusiness,
};
