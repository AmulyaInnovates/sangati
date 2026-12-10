// Business and entrepreneurship: 12 tools, straight from the plan's list.
// Seven of them actually run against the shop's own store; one is a stub because
// it needs a billing vendor's API; four are partial and say exactly what is
// missing. Nothing here is dressed up as more than it is.

import { z } from 'zod';
import { ToolError } from '../../shared/registry.mjs';
import { inr } from '../../shared/format.mjs';
import { nowIso, ymd } from '../../shared/time.mjs';
import * as store from './store.mjs';
import { shop, seedBusiness } from './seed.mjs';
import { broadcastBody, enquiryReply, purchaseOrderBody, reminderBody } from './messages.mjs';
import { deliver, transportName } from '../../shared/transports.mjs';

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
    built: 'partial',
    description: 'One customer\'s invoices, payments and messages we have sent. The WhatsApp thread with them is NOT included: a shop WhatsApp account has no export, so that half of the history is missing.',
    source: store.SOURCE.customers,
    input: {
      customer_id: z.string().describe('Customer id, phone number, or exact name.'),
    },
    handler: ({ customer_id }) => {
      const c = store.customerById(customer_id);
      if (!c) throw new ToolError('CUSTOMER_NOT_FOUND', `No customer matching "${customer_id}".`);
      const ledger = store.customerLedger(c.id);
      const outstanding = ledger.invoices.reduce((s, i) => s + (i.amount_paise - i.paid_paise), 0);
      return {
        data: {
          customer: { id: c.id, name: c.name, phone: c.phone, language: c.language, kind: c.kind, notes: c.notes },
          outstanding_paise: outstanding,
          invoices: ledger.invoices.map((i) => ({ number: i.number, due_on: i.due_on, total_paise: i.amount_paise, paid_paise: i.paid_paise, status: i.status })),
          payments: ledger.payments.map((p) => ({ paid_on: p.paid_on, amount_paise: p.amount_paise, mode: p.mode })),
          messages_sent: ledger.drafts.map((d) => ({ draft_id: d.id, kind: d.kind, status: d.status, created_at: d.created_at })),
          missing: 'The WhatsApp conversation thread with this customer is not in this history. It has no export from a shop WhatsApp account, so anything said there is invisible to this tool.',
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
        `${shopName()} — invoice draft`,
        `Customer: ${c.name} (${c.phone})`,
        `Date: ${ymd()}`,
        '',
        ...computed.map((l) => `  ${l.description} — ${l.qty} x ${inr(l.unit_price_paise)} = ${inr(l.line_total_paise)}`),
        '',
        `Total: ${inr(total)}`,
        note ? `Note: ${note}` : '',
      ].join('\n');
      const draft = store.saveDraft({ kind: 'invoice', customerId: c.id, channel: 'shop-book', to: c.phone, language: c.language, body });
      return {
        data: {
          draft_id: draft.id, customer: c.name, lines: computed, total_paise: total, total_display: inr(total), body,
          next: 'To put this in a billing system, that is create_invoice_in_billing, which is not built.',
        },
      };
    },
    summary: (a, env) => `invoice draft for ${env?.data?.customer || a.customer_id}`,
  },
  {
    name: 'create_invoice_in_billing',
    title: 'Create the invoice in the billing system',
    scope: 'A',
    status: 'ours',
    built: 'stub',
    blockedOn: 'No billing vendor API. Tally exposes a local interface; Vyapar and Marg have no verified public API for a shop this size.',
    plannedSource: 'the shop\'s billing system (Tally local interface, or Vyapar / Marg if access is granted)',
    wouldDo: 'Push a reviewed invoice draft into the shop\'s billing software so the books and the shop\'s own numbering stay in one place.',
    description: 'Push an invoice into the shop\'s billing software. Not built: there is no vendor API to call.',
    source: 'none yet (stub)',
    input: { draft_id: z.string().describe('Invoice draft id from draft_invoice.') },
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
    built: 'partial',
    description: 'Builds a purchase order text for the lines that are below their reorder point, grouped by supplier, using the cost the shop typed in. There is no supplier system to send it to.',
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
      return { data: { draft_id: draft.id, orders, note: 'Costs come from the shop\'s own stock table. No supplier has been contacted.' } };
    },
    summary: (a, env) => `${env?.data?.orders?.length ?? 0} supplier PO(s)`,
  },
  {
    name: 'compare_supplier_rates',
    title: 'Compare supplier rates',
    scope: 'R',
    status: 'ours',
    built: 'partial',
    description: 'Compares the rates the shop has typed in for a SKU, cheapest first. It does NOT read suppliers\' photos or paper lists, so a supplier with no typed rate is simply absent.',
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
      if (draft.status === 'sent') throw new ToolError('DRAFT_ALREADY_SENT', `Draft ${draft.id} was already sent. Draft a new one rather than sending the same words twice.`);
      if (!draft.to_handle) throw new ToolError('NO_RECIPIENT', `Draft ${draft.id} has no recipient.`);
      return {
        action: 'send_whatsapp_message',
        recipient: draft.to_handle,
        channel: draft.channel,
        words: draft.body,
        payload: { draft_id: draft.id, channel: draft.channel },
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
    built: 'partial',
    description: 'Reads what we sent and its recorded status. Real delivery receipts and customer replies come from the WhatsApp webhook, which is not wired here.',
    source: store.SOURCE.outbox,
    input: { limit: z.number().int().min(1).max(100).default(20) },
    handler: ({ limit = 20 }) => {
      const rows = store.outboxRows(limit);
      return {
        data: {
          count: rows.length,
          transport_in_use: transportName(),
          items: rows.map((r) => ({ message_id: r.id, to: r.to_handle, status: r.status, transport: r.transport, created_at: r.created_at, approval_id: r.approval_id, body: r.body })),
          missing: 'Delivery receipts (delivered, read) and customer replies are not here. They need the WhatsApp Cloud API webhook, which this build does not run.',
        },
      };
    },
    summary: (a, env) => `${env?.data?.count ?? 0} send record(s)`,
  },
];

export const businessVertical = {
  id: 'business',
  name: 'Business and entrepreneurship',
  mcpName: 'sangati-business',
  summary: 'A shop\'s dues, stock and customers, on a real store.',
  tools: businessTools,
  seed: seedBusiness,
  onSeed: seedBusiness,
};
