#!/usr/bin/env node
// Checks for the people vertical: contacts, the dates that recur, the replies
// owed, the drift among the people who matter, the promise log, the relationship
// memory, the drafts and the gate on sending, the leaves, and the three people
// rules on the runner.
//
//   node test/people.mjs

import { execFileSync } from 'node:child_process';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

const dir = mkdtempSync(join(tmpdir(), 'sangati-ppl-'));
process.env.SANGATI_DB = join(dir, 'test.db');
process.env.SANGATI_OUTBOX = join(dir, 'outbox');
process.env.SANGATI_LOG_DIR = join(dir, 'logs');

const { ensureSeeded, all, get, run } = await import('../src/shared/db.mjs');
const { dispatch } = await import('../src/shared/registry.mjs');
const { VERTICALS_BY_ID } = await import('../src/shared/verticals.mjs');
const { ScopeSet } = await import('../src/shared/scopes.mjs');
const approvals = await import('../src/shared/approval.mjs');
const { createRunner } = await import('../src/runner.mjs');
import { compatTool, compatArgs } from './_compat.mjs';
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

console.log('the contacts and the dates');
await check('the contacts on file are read with the ones who matter marked', async () => {
  const env = await call('read_contacts', {});
  assert(env.status === 'ok', `${env.status} ${env.error?.message || ''}`);
  assert(env.data.contacts.length > 0, 'no contacts');
  assert(env.data.contacts.some((p) => p.important), 'nobody is marked as important');
});

await check('birthdays recur, so the year is not the point', async () => {
  const env = await call('read_birthdays_and_dates', { days_ahead: 365 });
  assert(env.status === 'ok', env.error?.message || env.status);
  const birthday = env.data.items.find((d) => d.kind === 'birthday');
  assert(birthday, 'no birthday on file');
  assert(birthday.in_days >= 0 && birthday.in_days <= 365, `in_days ${birthday.in_days}`);
});

console.log('\nwhat is owed');
await check('replies owed come from the thread log, with the days waited', async () => {
  const env = await call('read_who_you_owe_a_reply', { older_than_days: 3 });
  assert(env.status === 'ok', env.error?.message || env.status);
  assert(env.data.items.length > 0, 'no thread is waiting');
  assert(env.data.items.every((t) => t.waiting_days >= 3), JSON.stringify(env.data.items[0]));
  assert(env.data.items.every((t) => t.person), 'a thread with nobody attached');
});

await check('drift is measured only for the people who matter, and unmeasured is named', async () => {
  const env = await call('read_relationship_drift', { days: 60 });
  assert(env.status === 'ok', env.error?.message || env.status);
  const important = store.people({ limit: 100 }).filter((p) => p.important).map((p) => p.name);
  assert(env.data.items.every((p) => important.includes(p.person)), 'somebody who does not matter is on the drift list');
  const unmeasured = env.data.items.filter((p) => p.days_since === null);
  if (unmeasured.length) assert(/unmeasured/.test(unmeasured[0].note || ''), unmeasured[0].note);
});

console.log('\nthe promise log and what is remembered');
await check('a promise is logged and read back with how long it has stood', async () => {
  const fields = { person: 'Sunil Verma', promise: 'Send the new rate list by Friday', due_on: '2026-12-18' };
  let env = await call('log_a_promise', fields);
  if (env.error?.code === 'APPROVAL_REQUIRED') {
    approvals.decide(env.approval.id, 'approved', { by: 'test-owner' });
    env = await call('log_a_promise', { ...fields, approval_token: env.approval.id });
  }
  assert(env.status === 'ok', `${env.status} ${env.error?.message || ''}`);
  const read = await call('read_promises', { status: 'open' });
  assert(read.status === 'ok', read.error?.message || read.status);
  const p = read.data.items.find((x) => x.promise === 'Send the new rate list by Friday');
  assert(p, 'the promise is not in the log');
  assert(p.person === 'Sunil Verma', p.person);
  assert(typeof p.days_since_made === 'number', `days_since_made ${p.days_since_made}`);
});

await check('a promise to someone not in the contacts is refused by name, not filed against a ghost', async () => {
  const env = await call('log_a_promise', { person: 'The electrician', promise: 'Pay him on Tuesday' }).catch((e) => ({ error: { code: e.code, message: e.message } }));
  assert(env.error?.code === 'PERSON_NOT_FOUND', `${env.error?.code} ${env.error?.message || ''}`);
  assert(/The electrician/.test(env.error.message), env.error.message);
  assert(!store.promises({ status: 'all' }).some((p) => p.person_name === 'The electrician'), 'a promise was filed anyway');
});

await check('something remembered about a person is kept in his words and read back', async () => {
  const env = await call('remember_about_person', { person: 'Anita Gupta', about: 'Her daughter is called Pari. Do not bring up the shop.', kind: 'family' });
  assert(env.status === 'ok', `${env.status} ${env.error?.message || ''}`);
  assert(env.data.memory.about === 'Her daughter is called Pari. Do not bring up the shop.', env.data.memory.about);
  const read = await call('remember_about_person', { op: 'remembered' });
  assert(read.data.items.some((m) => m.person_name === 'Anita Gupta'), 'the memory was not kept');
});

await check('remembering something about someone who is not in the contacts is refused, not orphaned', async () => {
  const env = await call('remember_about_person', { person: 'Nobody At All', about: 'x' }).catch((e) => ({ error: { code: e.code, message: e.message } }));
  assert(env.error?.code === 'PERSON_NOT_FOUND', env.error?.code);
});

console.log('\nthe drafts and the gate');
await check('a birthday draft uses the contact and says it is a template', async () => {
  const env = await call('draft_birthday_message', { person: 'Anita Gupta', language: 'hi' });
  assert(env.status === 'ok', `${env.status} ${env.error?.message || ''}`);
  assert(env.data.body.includes('Anita'), env.data.body);
  assert(/Template, not his voice/.test(env.data.caveat), env.data.caveat);
  assert(/Nothing has been sent/.test(env.data.next), env.data.next);
});

await check('a message to one person starts from what is remembered about them', async () => {
  const env = await call('draft_message_to_one_person', { person: 'Anita Gupta', about: 'the Pune trip' });
  assert(env.status === 'ok', `${env.status} ${env.error?.message || ''}`);
  assert(env.data.draft_id, 'no draft');
  const row = store.draftById(env.data.draft_id);
  assert(row.status === 'draft', row.status);
});

await check('sending one draft stops for one yes, and nothing leaves without it', async () => {
  const drafted = await call('draft_birthday_message', { person: 'Sunil Verma', language: 'en' });
  const before = all('SELECT * FROM biz_outbox').length;
  const asked = await call('send_message', { draft_id: drafted.data.draft_id });
  assert(asked.error?.code === 'APPROVAL_REQUIRED', `${asked.error?.code} ${asked.error?.message || ''}`);
  assert(all('SELECT * FROM biz_outbox').length === before, 'something was sent before the yes');
  approvals.decide(asked.approval.id, 'approved', { by: 'test-owner' });
  const sent = await call('send_message', { draft_id: drafted.data.draft_id, approval_token: asked.approval.id });
  assert(sent.status === 'ok', `${sent.status} ${sent.error?.message || ''}`);
  assert(all('SELECT * FROM biz_outbox').length === before + 1, 'nothing reached the outbox');
});

console.log('\nthe leaves');
await check('people carries the Google leaves and the email tools without copying them', async () => {
  for (const n of ['google_read', 'google_write', 'draft_email', 'send_email', 'fetch_page', 'zapier_action']) assert(tool(n), `${n} is missing`);
  assert(/through the people server/.test(tool('google_read').source), tool('google_read').source);
});

await check('a Google read refuses by name when no token is set', async () => {
  const env = await call('google_read', { op: 'gmail_search', query: 'from:anita' }).catch((e) => ({ error: { code: e.code, message: e.message } }));
  assert(env.error?.code === 'NOT_CONFIGURED', env.error?.code);
  assert(/GOOGLE_ACCESS_TOKEN/.test(env.error.message), env.error.message);
});

console.log('\nthe people rules');
await check('the replies rule names who is waiting', async () => {
  const at = new Date();
  at.setHours(8, 0, 0, 0);
  const runner = createRunner({ vertical: 'people', now: () => at, dryRun: false, log: () => {} });
  const out = await runner.tick();
  const fired = out.find((r) => r.rule_id === 'people-replies-3d');
  assert(fired, out.map((o) => o.rule_id).join(','));
  assert(fired.outcome === 'noticed', `${fired.outcome}: ${fired.detail}`);
  assert(/day\(s\)/.test(fired.detail), fired.detail);
});

await check('the birthday rule drafts for a birthday two days away and sends nothing', async () => {
  const inTwo = new Date(Date.now() + 2 * 86_400_000);
  const ymd = `${inTwo.getFullYear()}-${String(inTwo.getMonth() + 1).padStart(2, '0')}-${String(inTwo.getDate()).padStart(2, '0')}`;
  const meena = store.personById('Meena Sharma');
  run('INSERT INTO ppl_dates (id, person_id, kind, on_date, label) VALUES (?,?,?,?,?)', 'date_test_bday', meena.id, 'birthday', ymd, 'birthday');
  const before = all('SELECT * FROM biz_outbox').length;
  // The tick above already recorded this rule as nothing_to_do, and a rule that ran
  // inside its 45-minute window is skipped by design. That dedupe is not what this
  // check is about, so the earlier run is cleared rather than the clock moved: the
  // birthday rule's own schedule only matches at 08:00.
  run("DELETE FROM rule_runs WHERE rule_id = 'people-birthday-3d'");
  const at = new Date();
  at.setHours(8, 0, 0, 0);
  const runner = createRunner({ vertical: 'people', now: () => at, dryRun: false, log: () => {} });
  const out = await runner.tick();
  const fired = out.find((r) => r.rule_id === 'people-birthday-3d');
  assert(fired, out.map((o) => o.rule_id).join(','));
  assert(fired.outcome === 'drafted', `${fired.outcome}: ${fired.detail}`);
  assert(/Meena/.test(fired.detail), fired.detail);
  assert(store.drafts({ limit: 50 }).some((d) => d.kind === 'birthday' && d.person_name === 'Meena Sharma'), 'no draft was written');
  assert(all('SELECT * FROM biz_outbox').length === before, 'the rule sent something');
});

await check('the silence rule notices someone who matters going quiet', async () => {
  const anita = store.personById('Anita Gupta');
  run('UPDATE ppl_threads SET last_at = ? WHERE person_id = ?', '2026-06-01T10:00:00+05:30', anita.id);
  const monday = new Date();
  monday.setHours(9, 0, 0, 0);
  monday.setDate(monday.getDate() + ((1 - monday.getDay() + 7) % 7));
  const runner = createRunner({ vertical: 'people', now: () => monday, dryRun: false, log: () => {} });
  const out = await runner.tick();
  const fired = out.find((r) => r.rule_id === 'people-60d-silence');
  assert(fired, out.map((o) => o.rule_id).join(','));
  assert(fired.outcome === 'noticed', `${fired.outcome}: ${fired.detail}`);
  assert(/Anita/.test(fired.detail), fired.detail);
});

console.log('\nthe door for a real address book');
await check('a contacts CSV comes in through the CLI, and the people tools read it back', async () => {
  const csv = join(dir, 'contacts.csv');
  writeFileSync(csv, 'name,phone,email,relation,language,important,birthday\nBhavna Sethi,+919810000123,bhavna@example.com,college friend,hi,yes,14/03/1999\n');
  const out = execFileSync(process.execPath, ['--disable-warning=ExperimentalWarning', resolve('bin/sangati.mjs'), 'import', 'contacts', '--file', csv, '--json'], {
    env: { ...process.env, SANGATI_DB: process.env.SANGATI_DB, SANGATI_OUTBOX: process.env.SANGATI_OUTBOX, SANGATI_LOG_DIR: process.env.SANGATI_LOG_DIR },
    encoding: 'utf8',
  });
  const res = JSON.parse(out);
  assert(res.added === 1, JSON.stringify(res));
  const read = await call('read_contacts', { query: 'Bhavna' });
  assert(read.status === 'ok', `${read.status} ${read.error?.message || ''}`);
  assert(read.data.contacts.length === 1, `${read.data.contacts.length} match(es)`);
  const p = read.data.contacts[0];
  assert(p.name === 'Bhavna Sethi' && p.important, JSON.stringify(p));
  const dates = await call('read_birthdays_and_dates', { days_ahead: 365 });
  assert(dates.data.items.some((d) => d.person === 'Bhavna Sethi' && d.kind === 'birthday'), 'the birthday in the CSV did not become a date');
});

await check('a thread log comes in the same way, and shows up as a reply owed', async () => {
  const csv = join(dir, 'threads.csv');
  writeFileSync(csv, 'person,channel,last_from,last_at,last_text\nBhavna Sethi,whatsapp,them,2026-12-01,Are you coming to the reunion?\n');
  const out = execFileSync(process.execPath, ['--disable-warning=ExperimentalWarning', resolve('bin/sangati.mjs'), 'import', 'threads', '--file', csv, '--json'], {
    env: { ...process.env, SANGATI_DB: process.env.SANGATI_DB, SANGATI_OUTBOX: process.env.SANGATI_OUTBOX, SANGATI_LOG_DIR: process.env.SANGATI_LOG_DIR },
    encoding: 'utf8',
  });
  assert(JSON.parse(out).added === 1, out);
  const owed = await call('read_who_you_owe_a_reply', { older_than_days: 1 });
  assert(owed.status === 'ok', owed.status);
  assert(owed.data.items.some((t) => t.person === 'Bhavna Sethi'), JSON.stringify(owed.data.items.slice(0, 3)));
});

console.log('\nthe guardrails');
await check('nothing in the people tree is a stub or partial', async () => {
  const bad = V.tools.filter((t) => t.built !== 'real').map((t) => `${t.name}:${t.built}`);
  assert(bad.length === 0, bad.join(', '));
});

await check('every acting tool in people stops at the gate', async () => {
  for (const t of V.tools.filter((x) => String(x.scope).includes('A'))) {
    assert(typeof t.approvalSpec === 'function', `${t.name} can act with no approval step`);
  }
});

await check('every people result carries a source and a timestamp', async () => {
  const env = await call('read_contacts', {});
  assert(env.source && env.timestamp, JSON.stringify({ s: env.source, t: env.timestamp }));
});

console.log(`\n${pass} passed, ${fail} failed\n`);
process.exit(fail ? 1 : 0);
