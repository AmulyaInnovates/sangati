#!/usr/bin/env node
// The deeper half of people, called for real: a promise marked kept, the last
// thing said to each person, two people worth introducing and the introduction
// recorded, a group with people in it, and the weekly read.
//
//   node test/people-deep.mjs

import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const dir = mkdtempSync(join(tmpdir(), 'sangati-ppldeep-'));
process.env.SANGATI_DB = join(dir, 'test.db');
process.env.SANGATI_OUTBOX = join(dir, 'outbox');
process.env.SANGATI_LOG_DIR = join(dir, 'logs');

const { ensureSeeded, all } = await import('../src/shared/db.mjs');
const { dispatch } = await import('../src/shared/registry.mjs');
const { VERTICALS_BY_ID } = await import('../src/shared/verticals.mjs');
const { ScopeSet } = await import('../src/shared/scopes.mjs');
import { compatTool, compatArgs } from './_compat.mjs';
const approvals = await import('../src/shared/approval.mjs');
const store = await import('../src/verticals/people/store.mjs');

await ensureSeeded();

let pass = 0;
let fail = 0;
async function check(name, fn) {
  try { await fn(); pass += 1; console.log(`  ok    ${name}`); }
  catch (err) { fail += 1; console.log(`  FAIL  ${name} -> ${err.message}`); }
}
function assert(cond, msg) { if (!cond) throw new Error(msg); }

const V = VERTICALS_BY_ID.people;
const G = new ScopeSet(['people:R', 'people:D', 'people:A']);
const tool = (n) => compatTool(V, n);
const call = (n, args = {}) => dispatch({ vertical: V, tool: tool(n), args, grants: G, caller: 'test' });

async function gated(name, args, table) {
  const before = all(`SELECT count(*) AS n FROM ${table}`)[0].n;
  const asked = await call(name, args);
  assert(asked.error?.code === 'APPROVAL_REQUIRED', `${name}: ${asked.error?.code} ${asked.error?.message || ''}`);
  assert(all(`SELECT count(*) AS n FROM ${table}`)[0].n === before, `${name} wrote before the yes`);
  approvals.decide(asked.approval.id, 'approved', { by: 'test-owner' });
  const done = await call(name, { ...args, approval_token: asked.approval.id });
  assert(done.status === 'ok', `${name}: ${done.status} ${done.error?.message || ''}`);
  return done;
}

console.log('promises');
await check('a promise is marked kept behind the gate, and the count moves', async () => {
  const open = await call('read_promises', {});
  assert(open.status === 'ok', open.status);
  const first = open.data.items[0];
  const env = await gated('mark_promise_kept', { promise_id: first.id, note: 'Sent on WhatsApp.' }, 'ppl_promises');
  assert(env.data.promise.status === 'kept', env.data.promise.status);
  assert(env.data.promise.kept_on, 'no date on the kept promise');
  assert(env.data.still_open === open.data.count - 1, `${env.data.still_open} open, was ${open.data.count}`);
});

await check('marking the same promise kept twice is refused before the yes', async () => {
  const kept = all("SELECT * FROM ppl_promises WHERE status = 'kept'")[0];
  const env = await call('mark_promise_kept', { promise_id: kept.id });
  assert(env.error?.code === 'ALREADY_KEPT', `${env.error?.code} ${env.error?.message || ''}`);
});

console.log('\nwhat was last said');
await check('the last thing said to each person is read from the thread log, both directions', async () => {
  const env = await call('read_last_exchange', {});
  assert(env.status === 'ok', `${env.status} ${env.error?.message || ''}`);
  const anita = env.data.people.find((p) => p.person === 'Anita Gupta');
  assert(anita && anita.measured, JSON.stringify(anita));
  assert(anita.last_they_said && /Pune/.test(anita.last_they_said.text), JSON.stringify(anita.last_they_said));
  assert(anita.last_you_said === null, 'a person we never replied to has a last message from us');
  const papa = env.data.people.find((p) => /Mahesh/.test(p.person));
  assert(papa.last_you_said && /Sunday/.test(papa.last_you_said.text), JSON.stringify(papa.last_you_said));
  assert(/not proof of silence/.test(env.data.reading), env.data.reading);
});

await check('one person can be asked for by name, and a stranger is an error', async () => {
  const env = await call('read_last_exchange', { person: 'Imran' });
  assert(env.data.count === 1 && /Imran/.test(env.data.people[0].person), JSON.stringify(env.data.people));
  const missing = await call('read_last_exchange', { person: 'Nobody At All' });
  assert(missing.error?.code === 'PERSON_NOT_FOUND', missing.error?.code);
});

console.log('\nintroductions');
await check('two people are paired on the words actually recorded about them', async () => {
  const env = await call('suggest_intros', { limit: 5 });
  assert(env.status === 'ok', `${env.status} ${env.error?.message || ''}`);
  assert(env.data.count >= 1, 'no pair suggested from the seeded memories');
  const printer = env.data.pairs.find((p) => p.shared_words.includes('printer'));
  assert(printer, JSON.stringify(env.data.pairs));
  assert([printer.a.name, printer.b.name].sort().join('|') === ['Anita Gupta', 'Vikram Singh'].join('|'), JSON.stringify(printer));
  assert(/not a judgement/.test(env.data.reading), env.data.reading);
});

await check('a pair already introduced is not suggested again', async () => {
  const env = await gated('log_intro_made', { a: 'Anita Gupta', b: 'Vikram Singh', reason: 'printing for the posters and the bill books' }, 'ppl_intros');
  assert(env.data.intro.status === 'made', env.data.intro.status);
  const again = await call('suggest_intros', { limit: 10 });
  assert(!again.data.pairs.some((p) => p.shared_words.includes('printer')), JSON.stringify(again.data.pairs));
});

await check('introducing a person to themselves is refused', async () => {
  const env = await call('log_intro_made', { a: 'Anita Gupta', b: 'Anita Gupta' });
  assert(env.error?.code === 'SAME_PERSON', env.error?.code);
});

console.log('\ngroups');
await check('a group is created behind the gate with its people in it, and read back', async () => {
  const env = await gated('create_group', { name: 'School parents', kind: 'school', members: ['Meena Sharma', 'Rekha Devi'] }, 'ppl_groups');
  assert(env.data.group.member_count === 2, String(env.data.group.member_count));
  const list = await call('read_groups', {});
  assert(list.data.count === 2, `${list.data.count} group(s)`);
  const market = list.data.groups.find((g) => /market/.test(g.name));
  assert(market && market.member_count === 3, JSON.stringify(market));
  const one = await call('read_groups', { name: 'School' });
  assert(one.data.count === 1 && one.data.groups[0].name === 'School parents', JSON.stringify(one.data.groups));
});

await check('a group with nobody in it is refused', async () => {
  const env = await call('create_group', { name: 'Nobody', members: [] });
  assert(['BAD_INPUT', 'BAD_ARGUMENTS'].includes(env.error?.code), `${env.error?.code} ${env.error?.message}`);
});

console.log('\nthe week');
await check('the weekly read pulls every section from real rows', async () => {
  const env = await call('weekly_attention_read', { days: 14 });
  assert(env.status === 'ok', `${env.status} ${env.error?.message || ''}`);
  const d = env.data;
  assert(Array.isArray(d.promises_late) && Array.isArray(d.replies_owed), JSON.stringify(Object.keys(d)));
  assert(d.promises_open_total >= 1, String(d.promises_open_total));
  assert(d.replies_owed.length >= 1, 'no reply owed from the seeded threads');
  assert(d.dates_coming.length >= 1, 'no date in the next fortnight');
  assert(Array.isArray(d.gone_quiet) && Array.isArray(d.never_measured), 'the quiet list is missing');
  assert(/never measured rather than as gone quiet/.test(d.reading), d.reading);
  assert(/Nothing was sent/.test(d.caveat), d.caveat);
});

console.log('\nthe newer reads');
await check('a promise whose day has passed is late, and one with no day is not', async () => {
  const late = new Date(Date.now() - 5 * 86_400_000).toISOString().slice(0, 10);
  store.addPromise({ personName: 'VERIFY Person', promise: 'VERIFY send the file', dueOn: late });
  store.addPromise({ personName: 'VERIFY Person', promise: 'VERIFY someday thing' });
  const env = await call('read_overdue_promises', {});
  assert(env.status === 'ok', `${env.status} ${env.error?.message || ''}`);
  const row = env.data.promises.find((x) => /VERIFY send the file/.test(x.promise));
  assert(row, JSON.stringify(env.data.promises.map((x) => x.promise)));
  assert(row.days_late >= 5, String(row.days_late));
  assert(!env.data.promises.some((x) => /someday thing/.test(x.promise)), 'a promise with no day was called late');
  assert(/nothing marks a promise kept/.test(env.data.reading), env.data.reading);
});

await check('a contact missing a field is listed with that field, and nothing is filled in', async () => {
  store.addContact({ name: 'VERIFY Gap Person', email: 'verify.gap@example.invalid' });
  const env = await call('read_contact_gaps', { limit: 200 });
  assert(env.status === 'ok', `${env.status} ${env.error?.message || ''}`);
  const row = env.data.contacts.find((c) => c.name === 'VERIFY Gap Person');
  assert(row, 'the new contact with nothing filled in is not listed');
  for (const field of ['phone', 'relation', 'birthday']) assert(row.missing.includes(field), `${field} not reported missing: ${JSON.stringify(row.missing)}`);
  assert(env.data.missing_by_field.phone >= 1, JSON.stringify(env.data.missing_by_field));
  assert(/not as one this tool could look up/.test(env.data.reading), env.data.reading);
});

console.log('\nthe guardrails');
await check('every new people tool is real, and every A tool stops for a yes', async () => {
  const names = ['mark_promise_kept', 'read_last_exchange', 'suggest_intros', 'log_intro_made', 'create_group', 'read_groups', 'weekly_attention_read', 'read_overdue_promises', 'read_contact_gaps'];
  for (const n of names) {
    const t = tool(n);
    assert(t, `${n} is not on the people server`);
    assert(t.built === 'real', `${n} is ${t.built}`);
    if (String(t.scope).includes('A')) assert(typeof t.approvalSpec === 'function', `${n} can act with no approval step`);
  }
  assert(V.tools.length === 7, `${V.tools.length} tools on the area`);
});

await check('nothing new here sends a message', async () => {
  const names = ['mark_promise_kept', 'read_last_exchange', 'suggest_intros', 'log_intro_made', 'create_group', 'read_groups', 'weekly_attention_read', 'read_overdue_promises', 'read_contact_gaps'];
  for (const n of names) assert(!/send|message/i.test(n), n);
  const draftsBefore = store.drafts({ limit: 100 }).length;
  await call('weekly_attention_read', {});
  await call('suggest_intros', {});
  assert(store.drafts({ limit: 100 }).length === draftsBefore, 'a read wrote a draft');
});

console.log(`\n${pass} passed, ${fail} failed\n`);
process.exit(fail ? 1 : 0);
