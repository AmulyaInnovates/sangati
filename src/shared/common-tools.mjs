// The common layer: the three things the plan puts under every vertical rather
// than inside one. Written once here; each server takes the tools it needs.
//
//   auto emailing      draft the words, then send them through the same gate the
//                      WhatsApp path uses. Resend when RESEND_API_KEY is set, the
//                      outbox when it is not, so it runs here today.
//   auto form filling  take a form definition and the answers, fill it, and show
//                      the filled result before anything is submitted. A missing
//                      or unusable answer is named, never guessed.
//   auto registration  put a person on an event, course or list from a form's
//                      answers, with their consent recorded, stopping at the gate
//                      before it creates anything.
//
// All four tools are R/D/A scoped like everything else, carry a source and a
// timestamp, and leave an audit row because the registry writes one for every call.

import { z } from 'zod';
import { ToolError } from './registry.mjs';
import { nowIso } from './time.mjs';
import { dbLabel, setting } from './db.mjs';
import { inr } from './format.mjs';
import * as store from '../verticals/business/store.mjs';
import { getReplyThread } from '../verticals/business/threads.mjs';
import { shop } from '../verticals/business/seed.mjs';
import { deliverEmail, emailTransportName } from './transports.mjs';

const EMAIL = z.string().trim().toLowerCase().email();

function looksLikeEmail(v) { return EMAIL.safeParse(String(v ?? '')).success; }

function formAnswerText({ form, answers, fields }) {
  const lines = [`${form.name}`, ''];
  for (const f of fields) {
    const value = answers[f.key];
    lines.push(`${f.label}: ${value === undefined || value === '' ? '(not given)' : value}`);
  }
  return lines.join('\n');
}

export const COMMON = [
  // ---- auto emailing -------------------------------------------------------
  {
    name: 'draft_email',
    title: 'Draft an email',
    scope: 'D',
    status: 'ours',
    built: 'real',
    description: 'Composes an email to one address from the shop\'s own facts and stores it as a draft: a dues reminder from an invoice, or a plain note. Drafting sends nothing. The subject and the words are returned so the owner can read them before any send.',
    source: store.SOURCE.drafts,
    input: {
      to: EMAIL.describe('The address it would go to.'),
      purpose: z.enum(['dues_reminder', 'followup']).default('followup').describe('dues_reminder needs invoice_id.'),
      invoice_id: z.string().optional().describe('Invoice id or number, e.g. INV-2411.'),
      customer_id: z.string().optional().describe('Customer id, phone or name.'),
      subject: z.string().optional().describe('Override the subject line.'),
      note: z.string().optional().describe('A line to add to the body.'),
    },
    handler: (args) => {
      const shopName = shop().name;
      let customer = null;
      let invoice = null;
      if (args.invoice_id) {
        invoice = store.invoiceById(args.invoice_id);
        if (!invoice) throw new ToolError('INVOICE_NOT_FOUND', `No invoice ${args.invoice_id} in the shop's books.`);
        customer = store.customerById(invoice.customer_id);
      } else if (args.customer_id) {
        customer = store.customerById(args.customer_id);
        if (!customer) throw new ToolError('CUSTOMER_NOT_FOUND', `No customer matching "${args.customer_id}".`);
      }
      if (args.purpose === 'dues_reminder' && !invoice) {
        throw new ToolError('INVOICE_REQUIRED', 'A dues reminder has to name the invoice it is about. Pass invoice_id.');
      }

      const name = customer ? customer.name : 'there';
      const due = invoice ? invoice.amount_paise - invoice.paid_paise : 0;
      const subject = args.subject || (invoice
        ? `Invoice ${invoice.number}: ${inr(due)} due on ${invoice.due_on}`
        : `A note from ${shopName}`);
      const body = [
        `Hello ${name},`,
        '',
        invoice
          ? `This is a reminder from ${shopName} about invoice ${invoice.number} for ${inr(invoice.amount_paise)}, due on ${invoice.due_on}. ${inr(due)} is still open.`
          : `A note from ${shopName}.`,
        args.note ? `\n${args.note}` : '',
        '',
        'You can pay by UPI or at the shop.',
        '',
        `Thank you,`,
        shopName,
        ...(setting('shop_website') ? [setting('shop_website')] : []),
      ].filter((l) => l !== '').join('\n');

      const draft = store.saveDraft({
        kind: args.purpose, customerId: customer?.id || null, invoiceId: invoice?.id || null,
        channel: 'email', to: args.to, body, createdBy: 'agent',
        payload: { subject, to: args.to },
      });
      return {
        source: store.SOURCE.drafts,
        data: {
          draft_id: draft.id,
          to: args.to,
          subject,
          body,
          customer: customer?.name || null,
          invoice: invoice?.number || null,
          transport: emailTransportName(),
          note: 'Nothing has been sent. send_email needs one yes bound to these exact words and this address.',
        },
      };
    },
    summary: (a) => `drafted an email to ${a.to}`,
  },
  {
    name: 'send_email',
    title: 'Send one email',
    scope: 'A',
    status: 'ours',
    built: 'real',
    description: 'Sends exactly one stored email draft to exactly one address. It stops for one yes bound to those words and that address, and will not send if either changed after the yes. With RESEND_API_KEY set it posts to Resend; without it, it writes the exact request to the outbox and nothing leaves the machine.',
    source: store.SOURCE.outbox,
    input: { draft_id: z.string().describe('The email draft to send, from draft_email.') },
    approvalSpec: (args) => {
      const draft = store.draftById(args.draft_id);
      if (!draft) throw new ToolError('DRAFT_NOT_FOUND', `No draft ${args.draft_id}. Draft it first; this tool will not invent words.`);
      if (draft.channel !== 'email') throw new ToolError('NOT_AN_EMAIL', `Draft ${draft.id} is a ${draft.channel} draft. Use send_whatsapp_message for those.`);
      if (draft.kind === 'indiamart_reply') throw new ToolError('INDIAMART_HANDOFF_ONLY', 'Use the IndiaMART reply handoff for this draft. Nothing was sent.');
      if (draft.status === 'sent') throw new ToolError('DRAFT_ALREADY_SENT', `Draft ${draft.id} was already sent.`);
      if (!looksLikeEmail(draft.to_handle)) throw new ToolError('NO_RECIPIENT', `Draft ${draft.id} has no usable email address (${draft.to_handle || 'none'}).`);
      let subject = 'A note from the shop';
      try { subject = JSON.parse(draft.payload_json || '{}').subject || subject; } catch { /* the default stands */ }
      const thread = getReplyThread(draft);
      return {
        action: 'send_email',
        recipient: draft.to_handle,
        channel: 'email',
        words: `Subject: ${subject}\n\n${draft.body}`,
        context: thread ? `Reply to ${thread.party_type} ${thread.party_name} from saved thread ${thread.id}.` : null,
        payload: { draft_id: draft.id, to: draft.to_handle, subject, ...(thread ? { thread_id: thread.id } : {}) },
      };
    },
    handler: async (args, ctx) => {
      const draft = store.draftById(args.draft_id);
      if (!draft) throw new ToolError('DRAFT_NOT_FOUND', `No draft ${args.draft_id}.`);
      let subject = 'A note from the shop';
      try { subject = JSON.parse(draft.payload_json || '{}').subject || subject; } catch { /* default */ }
      const result = await deliverEmail({
        draftId: draft.id, to: draft.to_handle, subject, body: draft.body,
        approvalId: ctx.approval?.approval?.id || null,
        meta: { draft_kind: draft.kind },
      });
      if (!result.ok) throw new ToolError(result.code || 'DELIVERY_FAILED', result.message || 'Delivery failed.');
      store.markDraftSent(draft.id);
      return {
        source: `sangati.common.transport: ${result.transport}`,
        data: {
          message_id: result.id,
          transport: result.transport,
          delivery_status: result.status,
          to: draft.to_handle,
          subject,
          file: result.file || null,
          note: result.transport === 'outbox'
            ? 'Written to the outbox with the exact Resend request. No RESEND_API_KEY was set, so nothing left this machine.'
            : 'Posted to Resend.',
        },
      };
    },
    summary: (a, env) => `sent email ${env?.data?.message_id || a.draft_id}`,
  },

  // ---- auto form filling ---------------------------------------------------
  {
    name: 'fill_form',
    title: 'Fill a form from the answers',
    scope: 'D',
    status: 'ours',
    built: 'real',
    description: 'Takes a form definition and the answers on hand, fills every field it can, and returns the filled form with the exact text that would be submitted. A field with no answer is named as missing; an answer that does not fit its field is named as refused. Nothing is submitted and nothing is invented.',
    source: `sangati.common.forms: biz_form_fills (SQLite, ${dbLabel})`,
    input: {
      form_name: z.string().describe('What this form is, e.g. "Diwali offer sign-up".'),
      fields: z.array(z.object({
        key: z.string().describe('The answer key, e.g. full_name'),
        label: z.string().describe('What the form calls it, e.g. Full name'),
        type: z.enum(['text', 'email', 'phone', 'number', 'date', 'choice']).default('text'),
        required: z.boolean().default(true),
        choices: z.array(z.string()).optional().describe('For type choice: the allowed values.'),
      })).min(1).describe('The form, as a list of fields.'),
      answers: z.record(z.string(), z.string()).describe('What we know, keyed by field key.'),
    },
    handler: (args) => {
      const filled = {};
      const missing = [];
      const refused = [];
      for (const f of args.fields) {
        const raw = args.answers[f.key];
        if (raw === undefined || String(raw).trim() === '') {
          if (f.required) missing.push({ key: f.key, label: f.label, reason: 'no answer on hand' });
          continue;
        }
        const value = String(raw).trim();
        if (f.type === 'email' && !looksLikeEmail(value)) { refused.push({ key: f.key, value, reason: 'not an email address' }); continue; }
        if (f.type === 'phone' && !/^\+?\d{8,15}$/.test(value.replace(/[\s-]/g, ''))) { refused.push({ key: f.key, value, reason: 'not a phone number this shop would dial' }); continue; }
        if (f.type === 'number' && !Number.isFinite(Number(value))) { refused.push({ key: f.key, value, reason: 'not a number' }); continue; }
        if (f.type === 'date' && !/^\d{4}-\d{2}-\d{2}$/.test(value)) { refused.push({ key: f.key, value, reason: 'dates are YYYY-MM-DD here' }); continue; }
        if (f.type === 'choice' && f.choices && !f.choices.includes(value)) { refused.push({ key: f.key, value, reason: `must be one of ${f.choices.join(', ')}` }); continue; }
        filled[f.key] = value;
      }
      const extra = Object.keys(args.answers).filter((k) => !args.fields.some((f) => f.key === k));
      const text = formAnswerText({ form: { name: args.form_name }, answers: filled, fields: args.fields });
      const id = store.saveFormFill({
        formName: args.form_name, answers: filled, missing, refused, text,
        fields: args.fields, createdBy: 'agent',
      });
      return {
        data: {
          fill_id: id,
          form: args.form_name,
          filled,
          missing,
          refused,
          answers_with_nowhere_to_go: extra,
          complete: missing.length === 0 && refused.length === 0,
          text_to_submit: text,
          note: 'Filled, not submitted. A form that is submitted is an act and goes through the gate.',
        },
      };
    },
    summary: (a, env) => `filled ${Object.keys(env?.data?.filled || {}).length}/${a.fields.length} fields of ${a.form_name}`,
  },

  // ---- auto registration ---------------------------------------------------
  {
    name: 'register_person',
    title: 'Register a person onto an event, course or list',
    scope: 'A',
    status: 'ours',
    built: 'real',
    description: 'Adds one person to one event, course or list from a form\'s answers, recording the consent they gave and the exact words they consented to. It stops for one yes bound to that person, that event and that consent before it creates anything.',
    source: `sangati.common.registrations: biz_registrations (SQLite, ${dbLabel})`,
    input: {
      event: z.string().describe('The event, course or list, e.g. "Diwali workshop".'),
      person_name: z.string().describe('Who is being registered.'),
      phone: z.string().optional(),
      email: z.string().optional(),
      form_name: z.string().optional().describe('The form the answers came from.'),
      answers: z.record(z.string(), z.string()).optional().describe('The filled answers, as fill_form returned them.'),
      consent: z.boolean().describe('Whether the person said yes to being registered and contacted.'),
      consent_text: z.string().optional().describe('The words they said yes to, if they differ from the default.'),
    },
    approvalSpec: (args) => {
      if (!args.consent) throw new ToolError('NO_CONSENT', 'This person has not said yes to being registered, so nothing will be created.');
      if (!args.person_name?.trim()) throw new ToolError('NO_NAME', 'A registration needs a person.');
      if (!args.phone && !args.email) throw new ToolError('NO_CONTACT', 'A registration needs a phone number or an email so the person can be reached.');
      const consentText = args.consent_text || `I agree to be registered for "${args.event}" and to be contacted about it.`;
      return {
        action: 'register_person',
        recipient: args.phone || args.email,
        channel: 'registration',
        words: `${args.person_name} -> ${args.event}. Consent: "${consentText}"`,
        payload: { event: args.event, person_name: args.person_name, phone: args.phone || null, email: args.email || null, consent_text: consentText },
      };
    },
    handler: (args, ctx) => {
      const consentText = ctx?.approval?.approval?.words || args.consent_text || `I agree to be registered for "${args.event}" and to be contacted about it.`;
      const row = store.saveRegistration({
        event: args.event, personName: args.person_name, phone: args.phone || null, email: args.email || null,
        consent: true, consentText, formName: args.form_name || null, answers: args.answers || {},
        createdBy: 'agent',
      });
      return {
        data: {
          registration_id: row.id,
          event: row.event,
          person: row.person_name,
          contact: row.phone || row.email,
          consent_recorded: Boolean(row.consent),
          consent_text: row.consent_text,
          created_at: row.created_at,
          note: 'Written to the shop\'s own list. Nothing was emailed or messaged.',
        },
      };
    },
    summary: (a) => `registered ${a.person_name} for ${a.event}`,
  },
];

// The tools each server takes, tagged with the server that reached through them.
export function commonFor(domain, names) {
  const unknown = names.filter((n) => !COMMON.some((t) => t.name === n));
  if (unknown.length) throw new Error(`No common tool called ${unknown.join(', ')}.`);
  return COMMON.filter((t) => names.includes(t.name)).map((t) => ({ ...t, source: `${t.source} · through the ${domain} server` }));
}
