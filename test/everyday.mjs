#!/usr/bin/env node
// Checks for the everyday vertical: the documents and their expiry dates, the
// index of the words inside the files, the vendor register, a bill read from a
// file, a request that is only drafted, a visit, the payment link behind the gate,
// the leaves that refuse without a key, and the everyday rules on the runner.
//
//   node test/everyday.mjs

import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const dir = mkdtempSync(join(tmpdir(), 'sangati-evd-'));
process.env.SANGATI_DB = join(dir, 'test.db');
process.env.SANGATI_OUTBOX = join(dir, 'outbox');
process.env.SANGATI_LOG_DIR = join(dir, 'logs');
process.env.SANGATI_ROOT = dir;

const { ensureSeeded, all, get } = await import('../src/shared/db.mjs');
const { dispatch } = await import('../src/shared/registry.mjs');
const { VERTICALS_BY_ID } = await import('../src/shared/verticals.mjs');
const { ScopeSet } = await import('../src/shared/scopes.mjs');
const approvals = await import('../src/shared/approval.mjs');
const { createRunner } = await import('../src/runner.mjs');
import { compatTool, compatArgs } from './_compat.mjs';
const store = await import('../src/verticals/everyday/store.mjs');

await ensureSeeded();

let pass = 0;
let fail = 0;
async function check(name, fn) {
  try { await fn(); pass += 1; console.log(`  ok    ${name}`); }
  catch (err) { fail += 1; console.log(`  FAIL  ${name} -> ${err.message}`); }
}
function assert(cond, msg) { if (!cond) throw new Error(msg); }

const V = VERTICALS_BY_ID.everyday;
const G = new ScopeSet(['everyday:R', 'everyday:D', 'everyday:A']);
const tool = (n) => compatTool(V, n);
const call = (n, args = {}) => dispatch({ vertical: V, tool: tool(n), args, grants: G, caller: 'test' });

console.log('the documents');
await check('what expires next is listed with the days left', async () => {
  const env = await call('read_what_expires_next', { days_ahead: 30 });
  assert(env.status === 'ok', `${env.status} ${env.error?.message || ''}`);
  assert(env.data.items.length > 0, 'nothing expiring');
  assert(env.data.items.every((d) => d.expires_on), 'a document with no expiry on the list');
  assert(env.data.items[0].days_left <= env.data.items.at(-1).days_left, 'not in order of urgency');
});

await check('a document filed with a real file is copied in and its words read', async () => {
  const file = join(dir, 'rent-agreement.txt');
  writeFileSync(file, 'Shop rent agreement\nLandlord: Sharma\nMonthly rent 18000\nRenewal clause: eleven months, renewed by mutual consent.\n');
  const fields = { file_path: file, title: 'Shop rent agreement 2027', kind: 'agreement', expires_on: '2027-11-30', tags: 'rent, shop' };
  let env = await call('file_document', fields);
  if (env.error?.code === 'APPROVAL_REQUIRED') {
    approvals.decide(env.approval.id, 'approved', { by: 'test-owner' });
    env = await call('file_document', { ...fields, approval_token: env.approval.id });
  }
  assert(env.status === 'ok', `${env.status} ${env.error?.message || ''}`);
  const doc = get('SELECT * FROM evd_documents WHERE id = ?', env.data.document.id);
  assert(doc.file_path && doc.sha256, 'the file was not stored with a hash');
  const indexed = store.indexDocument({ documentId: doc.id });
  assert(indexed.indexed === true, indexed.reason || 'not indexed');
  assert(indexed.chars > 20, `${indexed.chars} characters`);
});

await check('a search finds a word inside the file, not only in its title', async () => {
  const env = await call('index_documents', { op: 'index_search', query: 'renewal clause' });
  assert(env.status === 'ok', env.error?.message || env.status);
  assert(env.data.count >= 1, 'the clause inside the file was not found');
  assert(env.data.matches[0].excerpt.includes('Renewal clause'), env.data.matches[0].excerpt);
});

await check('indexing every document names the ones with no file rather than skipping them', async () => {
  const env = await call('index_documents', { op: 'index' });
  assert(env.status === 'ok', env.error?.message || env.status);
  assert(env.data.indexed >= 1, 'nothing indexed');
  assert(env.data.no_file >= 1, 'the seeded records with no file were not named');
  assert(env.data.without_a_file.every((d) => d.title), JSON.stringify(env.data.without_a_file[0]));
});

console.log('\nthe vendors');
await check('a vendor is registered and can be found by trade', async () => {
  const env = await call('register_vendor', { name: 'Suresh the welder', trade: 'welder', phone: '+919000000055', area: 'Sector 21', rate_note: '500 per gate' });
  assert(env.status === 'ok', `${env.status} ${env.error?.message || ''}`);
  assert(env.data.vendor.name === 'Suresh the welder', JSON.stringify(env.data.vendor));
  const found = await call('find_vendor', { trade: 'welder' });
  assert(found.data.vendors.some((v) => v.name === 'Suresh the welder'), 'the register did not find him');
});

await check('a request is drafted and nothing is sent', async () => {
  const before = all('SELECT * FROM biz_outbox').length;
  const env = await call('draft_request_with_photos', { vendor: 'Cool Air Services', problem: 'Cooler paani leak kar raha hai', language: 'hi' });
  assert(env.status === 'ok', `${env.status} ${env.error?.message || ''}`);
  assert(env.data.body && env.data.body.length > 10, 'no words were drafted');
  assert(all('SELECT * FROM biz_outbox').length === before, 'drafting sent something');
});

await check('a visit is recorded against the vendor', async () => {
  const env = await call('book_visit', { vendor: 'Cool Air Services', when: '2026-12-12 11:00', note: 'Leak fix' });
  if (env.error?.code === 'APPROVAL_REQUIRED') {
    approvals.decide(env.approval.id, 'approved', { by: 'test-owner' });
    const again = await call('book_visit', { vendor: 'Cool Air Services', when: '2026-12-12 11:00', note: 'Leak fix', approval_token: env.approval.id });
    assert(again.status === 'ok', `${again.status} ${again.error?.message || ''}`);
  } else {
    assert(env.status === 'ok', `${env.status} ${env.error?.message || ''}`);
  }
  assert(store.visits().some((v) => v.vendor_name === 'Cool Air Services'), 'no visit on the record');
});

console.log('\nthe bills');
await check('a bill is read from a text file, with its amount and due date', async () => {
  const file = join(dir, 'bses-bill.txt');
  writeFileSync(file, 'From: BSES Rajdhani\nBill date: 2026-12-01\nDue date: 2026-12-18\nUnits: 210\nTotal: Rs. 2,140.00\n');
  const env = await call('read_bill', { source: 'file', path: file });
  assert(env.status === 'ok', `${env.status} ${env.error?.message || ''}`);
  assert(env.data.vendor === 'BSES Rajdhani', env.data.vendor);
  assert(env.data.amount_paise === 214000, `amount ${env.data.amount_paise}`);
  assert(env.data.due_on === '2026-12-18', `due ${env.data.due_on}`);
});

await check('a bill with no readable total reports no amount instead of guessing one', async () => {
  const file = join(dir, 'odd-bill.txt');
  writeFileSync(file, 'From: Local shop\nThanks for your custom.\n');
  const env = await call('read_bill', { source: 'file', path: file });
  assert(env.status === 'ok', env.error?.message || env.status);
  assert(env.data.amount_paise === null, `it invented ${env.data.amount_paise}`);
  assert(/will not guess/.test(env.data.reading), env.data.reading);
});

await check('an email or a photograph refuses by name rather than pretending', async () => {
  const email = await call('read_bill', { source: 'email', path: 'x' }).catch((e) => ({ error: { code: e.code, message: e.message } }));
  assert(email.error?.code === 'NOT_CONFIGURED', email.error?.code);
  assert(/GOOGLE_ACCESS_TOKEN/.test(email.error.message), email.error.message);
  // A photograph now takes the fields read off it, and says so when it is handed
  // none, rather than pretending it read the picture.
  const photo = await call('read_bill', { source: 'photo', path: 'x' }).catch((e) => ({ error: { code: e.code, message: e.message } }));
  assert(photo.error?.code === 'NO_FIELDS', photo.error?.code);
});

await check('paying a bill stops for one yes, and the link is a link a person taps', async () => {
  const bill = (await import('../src/verticals/finance/store.mjs')).addBill({ vendor: 'BSES Rajdhani', amountPaise: 214000, dueOn: '2026-12-18' });
  // Building the link is not an act: it comes back straight away.
  const plain = await call('pay_bill', { bill_id: bill.id });
  assert(plain.status === 'ok', `${plain.status} ${plain.error?.message || ''}`);
  assert(String(plain.data.link).startsWith('upi://pay'), String(plain.data.link));
  assert(/2140\.00/.test(plain.data.link), plain.data.link);
  // Sending it to a person is an act, so it stops for one yes.
  const asked = await call('pay_bill', { bill_id: bill.id, send_to: '+919000000011' });
  assert(asked.error?.code === 'APPROVAL_REQUIRED', `${asked.error?.code} ${asked.error?.message || ''}`);
  approvals.decide(asked.approval.id, 'approved', { by: 'test-owner' });
  const sent = await call('pay_bill', { bill_id: bill.id, send_to: '+919000000011', approval_token: asked.approval.id });
  assert(sent.status === 'ok', `${sent.status} ${sent.error?.message || ''}`);
  assert(/Nobody has paid/.test(sent.data.note), sent.data.note);
});

console.log('\nthe leaves');
await check('the everyday server carries the email and form tools without copying them', async () => {
  for (const n of ['draft_email', 'send_email', 'fill_form']) assert(tool(n), `${n} is missing`);
  assert(/through the everyday server/.test(tool('draft_email').source), tool('draft_email').source);
});

await check('an email drafted and sent from this server goes through the gate into the outbox', async () => {
  const drafted = await call('draft_email', { to: 'ramesh@example.com', subject: 'Cooler repair', body: 'Namaste Ramesh, kal shaam aa sakte hain?' });
  assert(drafted.status === 'ok', `${drafted.status} ${drafted.error?.message || ''}`);
  const id = drafted.data.draft_id;
  const before = all("SELECT * FROM biz_outbox WHERE channel = 'email'").length;
  const asked = await call('send_email', { draft_id: id });
  assert(asked.error?.code === 'APPROVAL_REQUIRED', `${asked.error?.code} ${asked.error?.message || ''}`);
  approvals.decide(asked.approval.id, 'approved', { by: 'test-owner' });
  const sent = await call('send_email', { draft_id: id, approval_token: asked.approval.id });
  assert(sent.status === 'ok', `${sent.status} ${sent.error?.message || ''}`);
  assert(all("SELECT * FROM biz_outbox WHERE channel = 'email'").length === before + 1, 'nothing reached the outbox');
});

await check('zapier refuses by name here too', async () => {
  const env = await call('zapier_action', { action: 'x' }).catch((e) => ({ error: { code: e.code, message: e.message } }));
  assert(env.error?.code === 'NOT_CONFIGURED', env.error?.code);
  assert(/ZAPIER_MCP_URL/.test(env.error.message), env.error.message);
});

console.log('\nthe everyday rules');
let tick = null;
await check('the expiry and vendor rules fire on the runner', async () => {
  const at = new Date();
  at.setHours(9, 0, 0, 0);
  const runner = createRunner({ vertical: 'everyday', now: () => at, dryRun: false, log: () => {} });
  tick = await runner.tick();
  const ids = tick.map((r) => r.rule_id).sort();
  assert(ids.includes('everyday-expiry-30d'), ids.join(','));
  assert(ids.includes('everyday-vendor-silent'), ids.join(','));
  const expiry = tick.find((r) => r.rule_id === 'everyday-expiry-30d');
  assert(expiry.outcome === 'noticed', `${expiry.outcome}: ${expiry.detail}`);
  assert(/expires/.test(expiry.detail), expiry.detail);
});

await check('the missing-bills rule runs on the 1st and says what it checked', async () => {
  const at = new Date();
  const first = new Date(at.getFullYear(), at.getMonth(), 1, 9, 0, 0);
  const runner = createRunner({ vertical: 'everyday', now: () => first, dryRun: false, log: () => {} });
  const out = await runner.tick();
  const fired = out.find((r) => r.rule_id === 'everyday-missing-bills');
  assert(fired, out.map((o) => o.rule_id).join(','));
  assert(['noticed', 'nothing_to_do'].includes(fired.outcome), fired.outcome);
  assert(fired.detail, 'it said nothing');
});

console.log('\nthe guardrails');
await check('nothing in the everyday tree is a stub or partial', async () => {
  const bad = V.tools.filter((t) => t.built !== 'real').map((t) => `${t.name}:${t.built}`);
  assert(bad.length === 0, bad.join(', '));
});

await check('every everyday result carries a source and a timestamp', async () => {
  const env = await call('read_what_expires_next', { days_ahead: 60 });
  assert(env.source && env.timestamp, JSON.stringify({ s: env.source, t: env.timestamp }));
});

await check('no everyday tool can move money, and every acting tool stops at the gate', async () => {
  const names = V.tools.map((t) => t.name).join(' ');
  assert(!/charge|pay_out|transfer|debit/i.test(names), names);
  for (const t of V.tools.filter((x) => String(x.scope).includes('A'))) {
    assert(typeof t.approvalSpec === 'function', `${t.name} can act with no approval step`);
  }
});

console.log(`\n${pass} passed, ${fail} failed\n`);
process.exit(fail ? 1 : 0);
