// Everyday automation: a form filled from the book, and a letter merged to a list.
//
// Both are the same promise the rest of this area keeps: the tool does the
// mechanical part and says what it could not do. A form fill lists every field it
// could not fill rather than inventing a value. A merge writes one draft per
// person and sends none of them: sending is a separate act, one yes per message,
// and there is deliberately no way to send a batch on one approval.

import { z } from 'zod';
import { ToolError } from '../../shared/registry.mjs';
import { ymd } from '../../shared/time.mjs';
import { all, setting } from '../../shared/db.mjs';
import * as people from '../people/store.mjs';
import { makeAndFile } from '../../documents/make.mjs';
import { canKeepDocuments } from '../../shared/doc-dir.mjs';

const words = (s) => String(s || '').trim();

// What this book already knows about the owner and the house. A form that asks
// for one of these is filled without anybody typing it again.
function bookFacts() {
  const shop = (k) => setting(k) || null;
  const owner = all('SELECT name, phone, email FROM ppl_people WHERE important = 1 ORDER BY created_at ASC LIMIT 1')[0] || null;
  return {
    'name': owner ? owner.name : shop('owner_name'),
    'full name': owner ? owner.name : shop('owner_name'),
    'phone': owner ? owner.phone : shop('shop_phone'),
    'mobile': owner ? owner.phone : shop('shop_phone'),
    'email': owner ? owner.email : null,
    'address': shop('shop_address'),
    'shop name': shop('shop_name'),
    'gstin': shop('shop_gstin'),
    'state': shop('shop_state'),
    'date': ymd(),
    'today': ymd(),
  };
}

const looksLike = (label, fact) => {
  const l = String(label || '').toLowerCase();
  if (!l) return false;
  if (fact === 'date' || fact === 'today') return /\bdate\b|today/.test(l);
  return l.includes(fact);
};

export const everydayAutomationTools = [
  {
    name: 'fill_form_from_book',
    title: 'Fill a form from what the book already knows',
    description: 'Takes the fields a form asks for and fills the ones this book can answer from what is already recorded: the owner\'s name, phone and email, the shop\'s name, address, GSTIN and state, today\'s date, plus any answers the caller supplies. It sets the result as a real PDF with one row per field, marks every field it could not fill as still to fill, and never guesses a value. Writes a file, so it stops for one yes.',
    scope: 'A',
    status: 'ours',
    built: 'real',
    source: 'sangati.everyday.forms: the settings and contacts in this book, and the document store',
    input: {
      form_title: z.string().describe('What the form is called: "Bank account opening", "School admission".'),
      fields: z.array(z.string()).min(1).describe('The labels the form asks for, in its own words.'),
      answers: z.record(z.string(), z.string()).optional().describe('Answers the caller knows, keyed by the label exactly as it is in fields.'),
      notes: z.string().optional().describe('A line for the bottom of the page.'),
    },
    approvalSpec: (args) => {
      if (!canKeepDocuments()) throw new ToolError('NO_FILE_STORE', 'This deployment has no file store and no writable scratch space, so a filled form could not be kept or handed back. Nothing was made.');
      if (!Array.isArray(args.fields) || !args.fields.filter(words).length) {
        throw new ToolError('NO_FIELDS', 'A form needs the fields it asks for. Nothing was made.');
      }
      const known = bookFacts();
      const answers = args.answers || {};
      const filled = args.fields.filter((f) => words(answers[f]) || Object.entries(known).some(([fact, v]) => v && looksLike(f, fact)));
      const missing = args.fields.filter((f) => !filled.includes(f));
      return {
        action: 'fill_form', recipient: 'your documents', channel: 'own-store',
        words: `Fill the ${args.form_title} form: ${filled.length} of ${args.fields.length} field(s) from the book${missing.length ? `, ${missing.length} still to fill` : ''}.`,
        payload: { form_title: args.form_title, fields: args.fields.length, filled: filled.length },
      };
    },
    handler: async (args, ctx) => {
      const known = bookFacts();
      const answers = args.answers || {};
      const rows = [];
      const couldNotFill = [];
      for (const label of args.fields) {
        const given = words(answers[label]);
        if (given) { rows.push([label, given, 'given']); continue; }
        let value = null;
        let from = null;
        for (const [fact, v] of Object.entries(known)) {
          if (v && looksLike(label, fact)) { value = v; from = fact; break; }
        }
        if (value) rows.push([label, value, `from the book (${from})`]);
        else { rows.push([label, '—', 'still to fill']); couldNotFill.push(label); }
      }
      const made = await makeAndFile(ctx, {
        title: `${args.form_title} · filled`,
        subtitle: `${rows.length - couldNotFill.length} of ${rows.length} field(s) filled from the book on ${ymd()}`,
        meta: ['A value is only ever copied from the book or given by the caller. Nothing was guessed.'],
        blocks: [
          { type: 'table', columns: [{ header: 'Field', width: 210 }, { header: 'Value', width: 210 }, { header: 'Where it came from', width: 90 }], rows },
          ...(args.notes ? [{ type: 'paragraph', text: words(args.notes) }] : []),
        ],
        kind: 'filled_form',
        footerNote: 'Set by Sangati from the book. Fields marked still to fill were left empty on purpose.',
      });
      return {
        data: {
          ...made,
          form: { title: args.form_title, fields: rows.length, filled: rows.length - couldNotFill.length },
          could_not_fill: couldNotFill,
        },
      };
    },
    summary: (a) => `${a.form_title} form filled`,
  },
  {
    name: 'merge_letter',
    title: 'Merge one letter to a list of people, as drafts',
    description: 'Takes one letter and a list of people, and writes one personalised draft per person into the messages page, using the person\'s name and anything remembered about them. Nothing is sent: each draft is a separate message, and sending it is a separate act that stops for one yes per person. There is deliberately no way to send the batch on one approval.',
    scope: 'A',
    status: 'ours',
    built: 'real',
    source: 'sangati.everyday.letters: the contact list and the drafts store',
    input: {
      template: z.string().describe('The letter. {name} is replaced with the person\'s name, {relation} with how they are known, {shop} with the shop\'s name.'),
      audience: z.enum(['all', 'important', 'relation']).default('all').describe('Who it goes to.'),
      relation: z.string().optional().describe('audience relation: only people whose relation contains this word.'),
      channel: z.enum(['email', 'whatsapp']).default('email').describe('Which channel the draft is written for. A person with no address for it is skipped and listed.'),
      limit: z.number().int().min(1).max(200).default(50),
    },
    approvalSpec: (args) => {
      if (!words(args.template)) throw new ToolError('NO_LETTER', 'A merge needs the letter itself. Nothing was drafted.');
      const who = audienceOf(args);
      if (!who.length) throw new ToolError('NO_AUDIENCE', 'Nobody in the contact list matches that audience. Nothing was drafted.');
      return {
        action: 'merge_letter', recipient: `${who.length} draft(s)`, channel: 'own-store',
        words: `Write ${who.length} draft(s) of the letter "${words(args.template).slice(0, 40)}${words(args.template).length > 40 ? '…' : ''}" to ${who.length} person(s). Nothing is sent.`,
        payload: { audience: args.audience, channel: args.channel, people: who.length },
      };
    },
    handler: (args) => {
      const who = audienceOf(args);
      if (!who.length) throw new ToolError('NO_AUDIENCE', 'Nobody in the contact list matches that audience. Nothing was drafted.');
      const shopName = setting('shop_name') || 'The shop';
      const drafted = [];
      const skipped = [];
      for (const person of who) {
        const to = args.channel === 'email' ? person.email : person.phone;
        if (!to) { skipped.push({ name: person.name, why: `no ${args.channel === 'email' ? 'email address' : 'phone number'} on file` }); continue; }
        const body = String(args.template)
          .replaceAll('{name}', person.name)
          .replaceAll('{relation}', person.relation || 'friend')
          .replaceAll('{shop}', shopName);
        const draft = people.saveDraft({
          personId: person.id, personName: person.name, kind: 'letter',
          channel: args.channel, to, language: person.language || 'en', body, createdBy: 'agent',
        });
        drafted.push({ draft_id: draft.id, to: person.name, at: to });
      }
      return {
        data: {
          drafted: drafted.length,
          skipped,
          drafts: drafted,
          next: 'Each draft is sent by a separate act: messages op send, one yes per person. There is no batch send, on purpose.',
          nothing_sent: true,
        },
      };
    },
    summary: (a, env) => `${env?.data?.drafted ?? 0} letter draft(s)`,
  },
];

// Who the letter goes to, from the owner's own contact list.
function audienceOf(args) {
  const limit = args.limit || 50;
  const rows = people.people({ query: null, limit: 500 });
  let who = rows;
  if (args.audience === 'important') who = rows.filter((p) => p.important);
  if (args.audience === 'relation' && words(args.relation)) {
    const needle = words(args.relation).toLowerCase();
    who = rows.filter((p) => String(p.relation || '').toLowerCase().includes(needle));
  }
  return who.slice(0, limit);
}
