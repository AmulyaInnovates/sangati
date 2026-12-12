// The deeper half of people: promises kept, what was last said, who two people
// could usefully meet, the groups, and the weekly read. Drafts and sends stay
// where they were: nothing here writes a message.

import { z } from 'zod';
import { ToolError } from '../../shared/registry.mjs';
import { daysBetween } from '../../shared/time.mjs';
import * as store from './store.mjs';
import * as extra from './extras.mjs';
import { nothingYet } from '../../shared/nothing-yet.mjs';

function personOrThrow(ref) {
  const p = store.personById(ref);
  if (!p) throw new ToolError('PERSON_NOT_FOUND', `No contact matching "${ref}". Add them first; a record with nobody to hang it on would be lost.`);
  return p;
}

export const peopleExtraTools = [
  {
    name: 'mark_promise_kept',
    title: 'Mark a promise kept',
    scope: 'A',
    status: 'ours',
    built: 'real',
    description: 'Records that a promise was kept, on which day, with a line about how. It stops for one yes because it changes a commitment the owner is being held to, and a promise already marked kept is refused rather than quietly re-dated.',
    source: extra.SOURCE.promises,
    input: {
      promise_id: z.string().describe('From read_promises.'),
      on: z.string().optional().describe('YYYY-MM-DD, the day it was done. Defaults to today.'),
      note: z.string().optional().describe('How it was done, in a few words.'),
    },
    approvalSpec: (args) => {
      const row = extra.promiseById(args.promise_id);
      if (!row) throw new ToolError('PROMISE_NOT_FOUND', `No promise ${args.promise_id}. Read the promises first.`);
      if (row.status === 'kept') throw new ToolError('ALREADY_KEPT', `That promise was already marked kept${row.kept_on ? ` on ${row.kept_on}` : ''}.`);
      return {
        action: 'mark_promise_kept', recipient: row.person_name, channel: 'own-store',
        words: `Promise to ${row.person_name} kept: ${row.promise}${args.on ? ` (${args.on})` : ''}`,
        payload: { promise_id: row.id, person: row.person_name },
      };
    },
    handler: (args) => {
      const row = extra.markKept({ promiseId: args.promise_id, note: args.note || null, on: args.on || null });
      const open = extra.promisesWithState({ status: 'open' });
      return {
        data: {
          promise: { id: row.id, person: row.person_name, promise: row.promise, status: row.status, kept_on: row.kept_on },
          still_open: open.length,
          late_now: open.filter((p) => p.overdue).length,
          note: 'Nothing was sent to anyone. This is the record, not the message.',
        },
      };
    },
    summary: (a, env) => `kept: ${env?.data?.promise?.promise || a.promise_id}`,
  },
  {
    name: 'read_last_exchange',
    title: 'Read the last thing said to each person',
    scope: 'R',
    status: 'ours',
    built: 'real',
    description: 'For one person or everyone: the last message on record, who sent it, when, and separately the last thing the owner said and the last thing they said. It reads the imported thread log only, so a call or a message sent after the last import is not here, and a person with no thread is reported as unmeasured rather than quiet.',
    source: extra.SOURCE.threads,
    input: {
      person: z.string().optional().describe('One person by name, phone or id. Leave it out for everyone.'),
      days: z.number().int().min(1).max(3650).default(365),
      limit: z.number().int().min(1).max(200).default(50),
    },
    handler: ({ person, days = 365, limit = 50 }) => {
      const rows = extra.lastExchanges({ personRef: person || null, days, limit });
      if (person && !rows.length) throw new ToolError('PERSON_NOT_FOUND', `No contact matching "${person}".`);
      return {
        data: {
          count: rows.length,
          people: rows,
          reading: 'From the thread log that was imported. A phone call leaves no row here, so silence in this list is not proof of silence.',
        },
      };
    },
    summary: (a, env) => `${env?.data?.count ?? 0} person(s) read`,
  },
  {
    name: 'suggest_intros',
    title: 'Suggest two people worth introducing',
    scope: 'R',
    status: 'ours',
    built: 'real',
    description: 'Pairs two contacts who are on file with the same recorded words: both looking for a printer, both in hardware, both with a child in the same school. The reason is the shared words themselves, nothing is inferred about whether they would get on, a pair already recorded as introduced is skipped, and two people whose notes name each other are left alone.',
    source: extra.SOURCE.intros,
    input: {
      limit: z.number().int().min(1).max(20).default(5),
      min_shared: z.number().int().min(1).max(10).default(1).describe('How many recorded words two people must share.'),
    },
    handler: ({ limit = 5, min_shared = 1 }) => {
      const pairs = extra.suggestIntros({ limit, minShared: min_shared });
      const memory = store.allMemory({ limit: 500 });
      return {
        data: {
          count: pairs.length,
          pairs,
          based_on: `${memory.length} remembered note(s) against ${store.people({ limit: 500 }).length} contact(s)`,
          reading: pairs.length
            ? 'A shared word is a reason to think about an introduction, not a judgement that they should meet. Read the notes before offering it.'
            : 'No two contacts share a recorded word yet, and no pair is suggested on a guess.',
        },
      };
    },
    summary: (a, env) => `${env?.data?.count ?? 0} pair(s)`,
  },
  {
    name: 'log_intro_made',
    title: 'Record an introduction you made',
    scope: 'A',
    status: 'ours',
    built: 'real',
    description: 'Records that two people were introduced, and why, so the same pair is not suggested again. It stops for one yes because it writes a claim about two other people. It does not message either of them.',
    source: extra.SOURCE.intros,
    input: {
      a: z.string().describe('First person: name, phone or id.'),
      b: z.string().describe('Second person: name, phone or id.'),
      reason: z.string().optional().describe('What they were introduced about.'),
      note: z.string().optional(),
    },
    approvalSpec: (args) => {
      const a = personOrThrow(args.a);
      const b = personOrThrow(args.b);
      if (a.id === b.id) throw new ToolError('SAME_PERSON', 'An introduction needs two different people.');
      return {
        action: 'log_intro_made', recipient: `${a.name} and ${b.name}`, channel: 'own-store',
        words: `Introduced ${a.name} and ${b.name}${args.reason ? ` about ${args.reason}` : ''}`,
        payload: { a: a.id, b: b.id },
      };
    },
    handler: (args) => {
      const a = personOrThrow(args.a);
      const b = personOrThrow(args.b);
      const row = extra.addIntro({ aPersonId: a.id, aName: a.name, bPersonId: b.id, bName: b.name, reason: args.reason || null, note: args.note || null });
      return {
        data: { intro: row, note: 'Recorded here. Neither person was messaged by this tool.' },
      };
    },
    summary: (a, env) => `introduced ${env?.data?.intro?.a_name || a.a} and ${env?.data?.intro?.b_name || a.b}`,
  },
  {
    name: 'create_group',
    title: 'Create a group of people',
    scope: 'A',
    status: 'ours',
    built: 'real',
    description: 'Records a group the owner already has in mind, with the people in it: the school parents, the shopkeepers of the market, the cricket lot. It stops for one yes because it writes who belongs with whom. It does not create a WhatsApp group or message anyone.',
    source: extra.SOURCE.groups,
    input: {
      name: z.string(),
      kind: z.enum(['family', 'work', 'school', 'market', 'friends', 'other']).default('other'),
      members: z.array(z.string()).min(1).describe('Names, phones or ids of the people in it.'),
      notes: z.string().optional(),
    },
    approvalSpec: (args) => {
      const people = args.members.map(personOrThrow);
      return {
        action: 'create_group', recipient: args.name, channel: 'own-store',
        words: `Group "${args.name}" with ${people.map((p) => p.name).join(', ')}`,
        payload: { name: args.name, members: people.map((p) => p.id) },
      };
    },
    handler: (args) => {
      const people = args.members.map(personOrThrow);
      const group = extra.createGroup({ name: args.name, kind: args.kind || 'other', notes: args.notes || null, members: people });
      return { data: { group, note: 'Recorded here. No chat group was created and nobody was messaged.' } };
    },
    summary: (a, env) => `group ${env?.data?.group?.name || a.name}`,
  },
  {
    name: 'read_groups',
    title: 'Read the groups and who is in them',
    scope: 'R',
    status: 'ours',
    built: 'real',
    description: 'Every group recorded here, with the people in it and how many. A person can be in several groups; nothing is inferred from one group to another.',
    source: extra.SOURCE.groups,
    input: { name: z.string().optional().describe('One group by name. Leave it out for all of them.') },
    handler: ({ name }) => {
      const rows = extra.groups();
      const found = name ? rows.filter((g) => g.name.toLowerCase().includes(String(name).toLowerCase())) : rows;
      return {
        data: {
          count: found.length,
          nothing_yet: found.length ? undefined : nothingYet('a group', 'people groups (op create)'),
          groups: found,
          reading: 'Only groups written down here. A WhatsApp group that was never recorded is not in this list.',
        },
      };
    },
    summary: (a, env) => `${env?.data?.count ?? 0} group(s)`,
  },
  {
    name: 'weekly_attention_read',
    title: 'Read who needs attention this week',
    scope: 'R',
    status: 'ours',
    built: 'real',
    description: 'One page for the week: promises that are late and promises due soon, replies owed, dates in the next fortnight, important people who have gone quiet, the people whose silence cannot be measured, and a couple of introductions worth making. Every line comes from a row in the store, and an empty section says it is empty.',
    source: extra.SOURCE.promises,
    input: { days: z.number().int().min(1).max(60).default(14) },
    handler: ({ days = 14 }) => {
      const out = extra.weeklyAttention({ days });
      return {
        data: {
          ...out,
          reading: 'Built from the promises, threads and dates on file. A person who is only in the contact list, with no thread, is listed as never measured rather than as gone quiet.',
          caveat: 'Nothing was sent, and nothing here decides who matters. It is the list, not the judgement.',
        },
      };
    },
    summary: (a, env) => `${(env?.data?.promises_late?.length || 0) + (env?.data?.replies_owed?.length || 0)} thing(s) waiting`,
  },
  {
    name: 'read_overdue_promises',
    title: 'Promises whose day has passed',
    description: 'Promises still open with a day already passed, oldest first, and how many days late each one is. A promise with no day on it is not late; it is open, and read_promises already shows it. Reads only, and it sends nothing to anyone.',
    scope: 'R',
    status: 'ours',
    built: 'real',
    source: store.SOURCE.promises,
    input: { as_of: z.string().optional().describe('YYYY-MM-DD to count from. Defaults to today.') },
    handler: ({ as_of }) => {
      const rows = store.overduePromises({ asOf: as_of || null });
      return {
        data: {
          count: rows.length,
          promises: rows.map((r) => ({ id: r.id, person: r.person_name, promise: r.promise, due_on: r.due_on, days_late: r.days_late, note: r.note })),
          reading: 'Counted from the promises on file. Nothing here messages the person, and nothing marks a promise kept: that is a separate act.',
        },
      };
    },
    summary: (a, env) => `${env?.data?.count ?? 0} promise(s) late`,
  },
  {
    name: 'read_contact_gaps',
    title: 'Which contacts are missing a field',
    description: 'Each contact that is missing a phone, an email, a relation or a birthday, and how many contacts are missing each field. A birthday nobody entered reads as missing; nothing is looked up elsewhere and nothing is filled in. Reads only.',
    scope: 'R',
    status: 'ours',
    built: 'real',
    source: store.SOURCE.contacts,
    input: { limit: z.number().int().min(1).max(200).default(50) },
    handler: ({ limit = 50 }) => {
      const out = store.contactGaps({ limit });
      return { data: { ...out, nothing_yet: out.count ? undefined : nothingYet('a contact', 'people contacts (op add)') } };
    },
    summary: (a, env) => `${env?.data?.count ?? 0} contact(s) with a gap`,
  },
];
