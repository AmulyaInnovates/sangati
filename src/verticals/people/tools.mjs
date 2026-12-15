// People and relationships: 8 tools, all on our own store.
//
// The judgment half of this vertical (who matters, who is drifting, what was
// promised) lives in a store the owner fills from a contacts CSV and a thread log.
// Google's People API is still the better source for raw contacts, and that path
// needs the owner's OAuth token; it is not wired here and the tool says so.

import { z } from 'zod';
import { findTool } from '../../shared/search.mjs';
import { mergedTools } from '../../shared/merge.mjs';
import { leavesFor } from '../../shared/leaves.mjs';
import { commonFor } from '../../shared/common-tools.mjs';
import { ToolError } from '../../shared/registry.mjs';
import * as store from './store.mjs';
import { familyTools } from './family.mjs';
import { contactImportTools } from './import-contacts.mjs';
import { peopleExtraTools } from './tools-extra.mjs';
import { birthdayMessage, followupMessage } from './messages.mjs';
import { deliver } from '../../shared/transports.mjs';
import { shop } from '../business/seed.mjs';
import { daysBetween, ymd, isRealDate } from '../../shared/time.mjs';
import { nothingYet } from '../../shared/nothing-yet.mjs';
import { rulesTool } from '../../shared/rules-tool.mjs';

export const peopleTools = [
  {
    name: 'add_contact',
    title: 'Add one person to the list',
    scope: 'A',
    status: 'ours',
    built: 'real',
    description: 'Adds one person to the owner\'s own contact list: name, phone or email, how they are known, the language they are written to in, whether they are one of the important few, and a birthday if it is given. Everything else in this area needs a person to already exist, so this is the way a list gets started from a conversation. It stops for one yes.',
    source: store.SOURCE.contacts,
    input: {
      name: z.string().describe('Their name, as the owner would say it.'),
      phone: z.string().optional().describe('Phone number with the country code, e.g. +919560661100. Give this or email.'),
      email: z.string().optional().describe('Email address. Give this or phone.'),
      relation: z.string().optional().describe('How they are known: "cousin", "client", "landlord".'),
      language: z.string().optional().describe('The language to write to them in: en, hi, ta.'),
      important: z.boolean().optional().describe('One of the few the owner does not want to lose touch with.'),
      birthday: z.string().optional().describe('YYYY-MM-DD, if it is known.'),
      notes: z.string().optional().describe('Anything worth remembering, in one line.'),
    },
    approvalSpec: (args) => {
      // Look before asking: a name already on the list, or a contact with no way
      // to reach them, refuses here rather than after the owner said yes.
      const name = String(args.name || '').trim();
      if (!name) throw new ToolError('NO_NAME', 'A contact needs a name. Nothing was added.');
      if (!String(args.phone || '').trim() && !String(args.email || '').trim()) {
        throw new ToolError('NO_WAY_TO_REACH', 'A contact needs a phone number or an email address. Nothing was added.');
      }
      if (args.birthday && !isRealDate(args.birthday)) {
        throw new ToolError('BAD_DATE', 'A birthday has to be YYYY-MM-DD. Nothing was added.');
      }
      if (store.contactByName(name)) {
        throw new ToolError('CONTACT_EXISTS', `${name} is already on the list. Nothing was added.`);
      }
      return {
        action: 'add_contact',
        recipient: 'your contacts',
        channel: 'own-store',
        words: `Add ${name}${args.relation ? ` (${args.relation})` : ''} to your contacts${args.phone ? `, on ${args.phone}` : ''}${args.email ? `, at ${args.email}` : ''}.`,
        payload: { name, phone: args.phone || null, email: args.email || null },
      };
    },
    handler: (args) => {
      const row = store.addContact({
        name: args.name, phone: args.phone || null, email: args.email || null,
        relation: args.relation || null, language: args.language || 'en',
        important: Boolean(args.important), notes: args.notes || null, birthday: args.birthday || null,
      });
      return {
        data: {
          contact: { id: row.id, name: row.name, phone: row.phone, email: row.email, relation: row.relation, important: Boolean(row.important), language: row.language },
          next: 'messages, promises, intros and groups can all use this person now. Nothing was sent to them.',
        },
      };
    },
    summary: (a) => `${a.name} added to contacts`,
  },
  {
    name: 'read_contacts',
    title: 'Read contacts',
    scope: 'R',
    status: 'usable',
    built: 'real',
    description: 'Reads the owner\'s own contact list from our store, with phone, email, relation and who is marked important. It does not read Google Contacts; that needs the owner\'s OAuth token and is not wired.',
    source: store.SOURCE.contacts,
    input: {
      query: z.string().optional().describe('Search name, phone, email, relation or notes.'),
      limit: z.number().int().min(1).max(500).default(50),
    },
    handler: ({ query, limit }) => {
      const rows = store.people({ query: query || null, limit });
      return {
        data: {
          count: rows.length,
          nothing_yet: rows.length ? undefined : nothingYet('a contact', 'people contacts (op add)'),
          contacts: rows.map((p) => ({ id: p.id, name: p.name, phone: p.phone, email: p.email, relation: p.relation, important: Boolean(p.important), language: p.language, dates: store.datesFor(p.id).map((d) => ({ kind: d.kind, on: d.on_date })) })),
          source_note: 'Our own list. Google Contacts is a separate source and is not connected in this build.',
        },
      };
    },
    summary: (a, env) => `${env?.data?.count ?? 0} contact(s)`,
  },
  {
    name: 'read_birthdays_and_dates',
    title: 'Read birthdays and dates',
    scope: 'R',
    status: 'usable',
    built: 'real',
    description: 'Birthdays and anniversaries in the next N days, from the dates recorded against each contact. Recurring: the day and month are what count, not the year.',
    source: store.SOURCE.contacts,
    input: { days_ahead: z.number().int().min(1).max(365).default(30) },
    handler: ({ days_ahead = 30 }) => {
      const rows = store.datesAhead({ days: days_ahead });
      return {
        data: {
          days_ahead,
          count: rows.length,
          items: rows,
          reading: 'Only dates someone recorded against a contact. A contact with no birthday on file is absent, not forgotten by the tool.',
        },
      };
    },
    summary: (a, env) => `${env?.data?.count ?? 0} date(s) in ${a.days_ahead || 30} days`,
  },
  {
    name: 'draft_birthday_message',
    title: 'Draft a birthday message',
    scope: 'D',
    status: 'ours',
    built: 'real',
    description: 'Writes a short birthday message for one person in Hindi or English and stores it as a draft. It is a template filled from the contact and from what is remembered about them, not a learned copy of the owner\'s voice: that needs his sent messages, which this build does not have, and the result says so.',
    source: store.SOURCE.drafts,
    input: {
      person: z.string().describe('Contact id, phone or exact name.'),
      language: z.enum(['hi', 'en']).optional(),
      channel: z.enum(['whatsapp', 'sms']).default('whatsapp'),
    },
    handler: ({ person, language, channel }) => {
      const p = store.personById(person);
      if (!p) throw new ToolError('PERSON_NOT_FOUND', `No contact matching "${person}".`);
      if (!p.phone) throw new ToolError('NO_PHONE', `${p.name} has no phone number on file.`);
      const lang = language || p.language || 'en';
      const body = birthdayMessage({ name: p.name.split(' ')[0], language: lang, relation: p.relation, shopName: shop().name });
      const draft = store.saveDraft({ personId: p.id, personName: p.name, kind: 'birthday', channel, to: p.phone, language: lang, body });
      return {
        data: {
          draft_id: draft.id, to: draft.to_handle, to_name: p.name, language: lang, body,
          caveat: 'Template, not his voice.',
          next: 'Nothing has been sent. send_message sends one draft, and stops for one yes.',
        },
      };
    },
    summary: (a, env) => `birthday draft for ${env?.data?.to_name || a.person}`,
  },
  {
    name: 'read_who_you_owe_a_reply',
    title: 'Read who you owe a reply to',
    scope: 'R',
    status: 'ours',
    built: 'real',
    description: 'Threads where the last word is theirs and it has been waiting longer than N days, from the thread log the owner imported. It does not read WhatsApp or Gmail itself: those need their own access, and this build does not have it.',
    source: store.SOURCE.threads,
    input: { older_than_days: z.number().int().min(0).max(90).default(3) },
    handler: ({ older_than_days = 3 }) => {
      const rows = store.threadsAwaitingReply({ olderThanDays: older_than_days });
      return {
        data: {
          older_than_days,
          count: rows.length,
          items: rows,
          reading: 'A thread counts only if the last message came from them. Everything else is answered or waiting on them.',
          gap: 'The thread log is imported, not live. A message that arrived after the last import is not here yet.',
        },
      };
    },
    summary: (a, env) => `${env?.data?.count ?? 0} reply owed`,
  },
  {
    name: 'read_relationship_drift',
    title: 'Read who matters and how far it has drifted',
    scope: 'R',
    status: 'ours',
    built: 'real',
    description: 'For the contacts marked important, the last contact on record and how long it has been. A person with no thread on record is reported as unmeasured, not as drifted.',
    source: store.SOURCE.threads,
    input: { days: z.number().int().min(30).max(730).default(180) },
    handler: ({ days = 180 }) => {
      const rows = store.drift({ days });
      return {
        data: {
          threshold_days: days,
          count: rows.length,
          drifted: rows.filter((r) => r.drifted && r.last_contact).length,
          unmeasured: rows.filter((r) => !r.last_contact).length,
          items: rows,
          reading: 'Drift is measured from the thread log only. A phone call leaves no record here, so a quiet thread is not proof of silence.',
        },
      };
    },
    summary: (a, env) => `${env?.data?.count ?? 0} important contact(s)`,
  },
  {
    name: 'draft_message_to_one_person',
    title: 'Draft a message to one person',
    scope: 'D',
    status: 'ours',
    built: 'real',
    description: "Writes a short message to one person about one thing and stores it as a draft. It uses what is on file about them, the relation, the last thread and what is remembered, and it names the facts it used. A template, not his voice, for the same reason as the birthday draft.",
    source: store.SOURCE.drafts,
    input: {
      person: z.string(),
      about: z.string().optional().describe('What the message is about, in a few words.'),
      language: z.enum(['hi', 'en']).optional(),
      channel: z.enum(['whatsapp', 'sms']).default('whatsapp'),
    },
    handler: ({ person, about, language, channel }) => {
      const p = store.personById(person);
      if (!p) throw new ToolError('PERSON_NOT_FOUND', `No contact matching "${person}".`);
      if (!p.phone) throw new ToolError('NO_PHONE', `${p.name} has no phone number on file.`);
      const lang = language || p.language || 'en';
      const body = followupMessage({ name: p.name.split(' ')[0], language: lang, about: about || null, shopName: shop().name });
      const draft = store.saveDraft({ personId: p.id, personName: p.name, kind: 'message', channel, to: p.phone, language: lang, body });
      return {
        data: {
          draft_id: draft.id, to: draft.to_handle, to_name: p.name, language: lang, body,
          caveat: 'Template, not his voice.',
          next: 'Nothing has been sent. send_message sends one draft, and stops for one yes.',
        },
      };
    },
    summary: (a, env) => `draft for ${env?.data?.to_name || a.person}`,
  },
  {
    name: 'send_message',
    title: 'Send it',
    scope: 'A',
    status: 'ours',
    built: 'real',
    description: 'Sends exactly one stored draft to exactly one person. It stops for one yes bound to those words and that number, and refuses if either changed. Delivery goes to the outbox unless WhatsApp credentials are set.',
    source: store.SOURCE.drafts,
    input: { draft_id: z.string().describe('A draft from draft_birthday_message or draft_message_to_one_person.') },
    approvalSpec: (args) => {
      const draft = store.draftById(args.draft_id);
      if (!draft) throw new ToolError('DRAFT_NOT_FOUND', `No draft ${args.draft_id}. Draft it first; this tool will not invent words.`);
      if (draft.status === 'sent') throw new ToolError('DRAFT_ALREADY_SENT', `Draft ${draft.id} was already sent.`);
      if (!draft.to_handle) throw new ToolError('NO_RECIPIENT', `Draft ${draft.id} has no recipient.`);
      return {
        action: 'send_message', recipient: draft.to_handle, channel: draft.channel,
        words: draft.body, payload: { draft_id: draft.id, person: draft.person_name },
      };
    },
    handler: async (args, ctx) => {
      const draft = store.draftById(args.draft_id);
      if (!draft) throw new ToolError('DRAFT_NOT_FOUND', `No draft ${args.draft_id}.`);
      const result = await deliver({
        draftId: draft.id, channel: draft.channel, to: draft.to_handle, body: draft.body,
        approvalId: ctx.approval?.approval?.id || null, meta: { kind: draft.kind, person: draft.person_name },
      });
      if (!result.ok) throw new ToolError(result.code || 'DELIVERY_FAILED', result.message || 'Delivery failed.');
      store.markDraftSent(draft.id);
      return {
        source: `sangati.people.transport: ${result.transport}`,
        data: {
          message_id: result.id, transport: result.transport, status: result.status,
          to: draft.to_handle, to_name: draft.person_name, body: draft.body,
          note: result.transport === 'outbox'
            ? 'Written to the outbox with the exact Cloud API payload. A personal WhatsApp account has no official send API, so this build does not post it anywhere.'
            : 'Posted to the WhatsApp Cloud API.',
        },
      };
    },
    summary: (a, env) => `sent to ${env?.data?.to_name || '?'}`,
  },
  {
    name: 'log_a_promise',
    title: 'Log a promise you made',
    scope: 'A',
    status: 'ours',
    built: 'real',
    description: 'Records what was promised to whom and by when, in our own store, so it can surface later. It stops for one yes because it writes a commitment the owner will be held to.',
    source: store.SOURCE.promises,
    input: {
      person: z.string().describe('Contact id, phone or exact name.'),
      promise: z.string().describe('What was promised, in plain words.'),
      due_on: z.string().optional().describe('YYYY-MM-DD, if there is a date.'),
      note: z.string().optional(),
    },
    approvalSpec: (args) => {
      // Refuse before asking: never stop for a yes on a promise that cannot be
      // filed because there is nobody to file it against.
      const p = store.personById(args.person);
      if (!p) throw new ToolError('PERSON_NOT_FOUND', `No contact matching "${args.person}". Add them first, or name the contact exactly as they are in the list.`);
      return {
        action: 'log_a_promise',
        recipient: p.name,
        channel: 'own-store',
        words: `Promise to ${p.name}: ${args.promise}${args.due_on ? ` (by ${args.due_on})` : ''}`,
        payload: { person: p.name, person_id: p.id, promise: args.promise, due_on: args.due_on || null },
      };
    },
    handler: (args) => {
      const p = store.personById(args.person);
      if (!p) throw new ToolError('PERSON_NOT_FOUND', `No contact matching "${args.person}".`);
      const row = store.addPromise({ personName: p.name, personId: p.id, promise: args.promise, dueOn: args.due_on || null, note: args.note || null });
      return {
        data: {
          promise_id: row.id, person: row.person_name, promise: row.promise, made_on: row.made_on, due_on: row.due_on,
          open_promises: store.promises({ status: 'open' }).length,
        },
      };
    },
    summary: (a, env) => `promise to ${env?.data?.person || a.person}`,
  },
  {
    name: 'remember_about_person',
    title: 'Remember something about a person',
    scope: 'R\u00b7D',
    status: 'ours',
    built: 'real',
    description: "Keeps one thing the owner said about someone: a name they use, a child's name, what they are going through, what not to bring up. It is stored in the owner's own words against the person, never summarised and never inferred from a thread, and a draft can start from it.",
    source: store.SOURCE.contacts,
    input: {
      op: z.enum(['remember', 'read']).default('remember'),
      person: z.string().optional().describe('remember: contact id, phone or exact name.'),
      about: z.string().optional().describe("remember: the thing to keep, in the owner's words."),
      kind: z.enum(['note', 'preference', 'family', 'work', 'health', 'caution']).default('note'),
    },
    handler: ({ op = 'remember', person, about, kind = 'note' }) => {
      if (op === 'read') {
        const rows = store.allMemory({ limit: 50 });
        return { data: { count: rows.length, items: rows, reading: 'Only what someone wrote down. An empty list means nothing is remembered here, not that nothing is known.' } };
      }
      if (!person) throw new ToolError('NO_PERSON', 'remember needs the person it is about.');
      if (!about) throw new ToolError('NOTHING_TO_REMEMBER', 'remember needs the thing to keep, in the owner\'s words.');
      const p = store.personById(person);
      if (!p) throw new ToolError('PERSON_NOT_FOUND', `No contact matching "${person}". Add them first; a memory with no person to hang it on would be lost.`);
      const mem = store.rememberAbout({ personId: p.id, personName: p.name, about, kind });
      return { data: { memory: mem, person: p.name, next: 'Kept. Nothing was sent to anyone.' } };
    },
    summary: (a, env) => (a.op === 'read' ? `${env?.data?.count ?? 0} remembered` : `remembered something about ${env?.data?.person || a.person}`),
  },
  {
    name: 'read_promises',
    title: 'Read the promises made',
    scope: 'R',
    status: 'ours',
    built: 'real',
    description: 'The promises the owner made to people: who, what, when it was made, whether it is late. Nothing is drafted or sent from here.',
    source: store.SOURCE.promises,
    input: { status: z.enum(['open', 'kept', 'all']).default('open') },
    handler: ({ status = 'open' }) => {
      const rows = store.promises({ status });
      return {
        data: {
          count: rows.length, status,
          nothing_yet: rows.length ? undefined : nothingYet('a promise', 'people promises (op log)'),
          items: rows.map((p) => ({ id: p.id, person: p.person_name, promise: p.promise, made_on: p.made_on, due_on: p.due_on, days_since_made: p.days_since_made, overdue: p.overdue })),
          reading: 'Only promises that were written down. One made in a conversation nobody logged is not here.',
        },
      };
    },
    summary: (a, env) => `${env?.data?.count ?? 0} promise(s) ${a.status || 'open'}`,
  },

];

export const peopleVertical = {
  id: 'people',
  name: 'People and relationships',
  mcpName: 'sangati-people',
  summary: 'Contacts, dates, replies owed, promises and drafts on our own store, plus the leaves people needs. Sending always needs a yes.',
  tools: mergedTools('people', [
    ...peopleTools,
    ...peopleExtraTools,
    ...familyTools,
    ...commonFor('people', ['draft_email', 'send_email']),
    ...contactImportTools,
    rulesTool('people', 'your people'),
    findTool('people'),
    ...leavesFor('people', ['zapier_action', 'google_read', 'google_write', 'fetch_page']),
  ]),
};
