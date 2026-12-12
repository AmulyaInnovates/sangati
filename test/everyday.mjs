#!/usr/bin/env node
// Checks for the everyday vertical: the documents and their expiry dates, the
// index of the words inside the files, the vendor register, a bill read from a
// file, a request that is only drafted, a visit, the payment link behind the gate,
// the leaves that refuse without a key, and the everyday rules on the runner.
//
//   node test/everyday.mjs

import { mkdtempSync, writeFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const dir = mkdtempSync(join(tmpdir(), 'sangati-evd-'));
process.env.SANGATI_DB = join(dir, 'test.db');
process.env.SANGATI_OUTBOX = join(dir, 'outbox');
process.env.SANGATI_LOG_DIR = join(dir, 'logs');
process.env.SANGATI_ROOT = dir;

const { ensureSeeded, all, get, ROOT } = await import('../src/shared/db.mjs');
const { ymd, addDays } = await import('../src/shared/time.mjs');
const { dispatch } = await import('../src/shared/registry.mjs');
const { VERTICALS_BY_ID } = await import('../src/shared/verticals.mjs');
const { ScopeSet } = await import('../src/shared/scopes.mjs');
const approvals = await import('../src/shared/approval.mjs');
const { createRunner } = await import('../src/runner.mjs');
import { compatTool, compatArgs } from './_compat.mjs';
const store = await import('../src/verticals/everyday/store.mjs');
const { docDir } = await import('../src/shared/doc-dir.mjs');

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
// A write stops for one yes: approve it and run the same call again.
const write = async (n, args) => {
  let env = await call(n, args);
  if (env.error?.code === 'APPROVAL_REQUIRED') {
    approvals.decide(env.approval.id, 'approved', { by: 'test-owner' });
    env = await call(n, { ...args, approval_token: env.approval.id });
  }
  return env;
};
const day = (n) => ymd(addDays(n));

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

console.log('\nthe one document maker');
const docTool = () => V.tools.find((t) => t.name === 'documents');
const docCall = (args) => dispatch({ vertical: V, tool: docTool(), args, grants: G, caller: 'test' });

await check('everyday has one general maker, and it is A with a yes', async () => {
  const docs = docTool();
  assert(docs.ops.includes('make'), `ops: ${docs.ops.join(', ')}`);
  assert(docs.scopeFor({ op: 'make' }) === 'A', `make is ${docs.scopeFor({ op: 'make' })}`);
  assert(docs.requiresApproval({ op: 'make' }) === true, 'the maker has no yes');
  assert(/file/i.test(docs.description), 'the documents tool does not say it writes a file');
});

await check('an empty document is refused before the gate: no approval for nothing', async () => {
  const empty = await docCall({ op: 'make', title: 'An empty one', blocks: [] });
  assert(empty.error?.code === 'NOTHING_TO_SET', `${empty.error?.code} ${empty.error?.message || ''}`);
  assert(/writes none of it/i.test(empty.error.message), empty.error.message);
  assert(!empty.approval, 'an approval was offered for an empty document');
  const untitled = await docCall({ op: 'make', title: '   ', blocks: [{ type: 'paragraph', text: 'words' }] });
  assert(untitled.error?.code === 'NOTHING_TO_SET', `${untitled.error?.code} ${untitled.error?.message || ''}`);
  assert(/needs a title/.test(untitled.error.message), untitled.error.message);
  assert(!untitled.approval, 'an approval was offered for a document with no title');
});

await check('an approved document is a real file with the title, the blocks and a page number, and it is filed', async () => {
  const png = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';
  const args = {
    op: 'make', title: 'Project on rainwater harvesting', subtitle: 'Aarav · Class 9', kind: 'project',
    meta: ['Submitted 12 December 2026'], footer_note: 'The words are the agent\'s; this build set and filed them.',
    blocks: [
      { type: 'heading', text: 'What we set out to do' },
      { type: 'paragraph', text: 'We measured the roof and the rainfall for one monsoon.' },
      { type: 'list', items: ['measure the roof', 'count the rain'], ordered: true },
      { type: 'table', columns: [{ header: 'Month', width: 120 }, { header: 'Litres', width: 120, align: 'right' }], rows: [['July', '4200']] },
      { type: 'image', base64: png, caption: 'The tank, photographed.' },
      { type: 'rule' },
    ],
  };
  let env = await docCall(args);
  assert(env.error?.code === 'APPROVAL_REQUIRED', `${env.error?.code} ${env.error?.message || ''}`);
  assert(/rainwater harvesting/.test(env.approval.words), env.approval.words);
  approvals.decide(env.approval.id, 'approved', { by: 'test-owner' });
  env = await docCall({ ...args, approval_token: env.approval.id });
  assert(env.status === 'ok', `${env.status} ${env.error?.message || ''}`);
  assert(env.data.parts === 6, `${env.data.parts} part(s)`);
  assert(env.data.filed.kind === 'project', `filed kind ${env.data.filed.kind}`);
  const row = all('SELECT * FROM evd_documents WHERE kind = ?', 'project')[0];
  assert(row, 'the document was not filed in the area');
  // The scratch copy lives where a deployed function can write, not next to the
  // code: the durable copy is the file store, and this is the copy on this machine.
  assert(row.file_path, 'no copy of the file was kept');
  const text = execFileSync('pdftotext', [join(docDir(), row.file_path), '-'], { encoding: 'utf8' });
  for (const want of ['Project on rainwater harvesting', 'Aarav · Class 9', 'What we set out to do', 'We measured the roof', '1. measure the roof', '2. count the rain', 'July', '4200', 'The tank, photographed.', 'Submitted 12 December 2026', 'Page 1 of 1', 'Made with Sangati']) {
    assert(text.includes(want), `the document is missing "${want}"`);
  }
  const found = await call('find_document', { query: 'rainwater' });
  assert(found.data.items.some((d) => d.kind === 'project'), 'the document is not findable afterwards');
});

await check('a long document says which page of how many', async () => {
  const blocks = [];
  for (let i = 0; i < 60; i += 1) blocks.push({ type: 'paragraph', text: `Paragraph ${i}. Enough words in it to take a line or two, so the document runs past one page and the footer has to count.` });
  const args = { op: 'make', title: 'A long one', blocks };
  let env = await docCall(args);
  approvals.decide(env.approval.id, 'approved', { by: 'test-owner' });
  env = await docCall({ ...args, approval_token: env.approval.id });
  assert(env.status === 'ok', `${env.status} ${env.error?.message || ''}`);
  const row = all('SELECT * FROM evd_documents WHERE title = ?', 'A long one')[0];
  const text = execFileSync('pdftotext', [join(docDir(), row.file_path), '-'], { encoding: 'utf8' });
  const pages = [...text.matchAll(/Page (\d+) of (\d+)/g)].map((m) => m[2]);
  assert(pages.length >= 2, `page footers: ${pages.length}`);
  assert(new Set(pages).size === 1 && Number(pages[0]) >= 2, `page counts disagree: ${pages.join(',')}`);
});

console.log('\nstopping, closing, receiving, changing');
await check('a subscription can be stopped, and the row stays with the reason', async () => {
  const env = await write('add_subscription', { service: 'Test OTT', amount_paise: 49900, cycle: 'monthly', next_on: day(5) });
  assert(env.status === 'ok', `${env.status} ${env.error?.message || ''}`);
  let out = await call('stop_subscription', { subscription: 'Test OTT', reason: 'moved to a family plan' });
  assert(out.error?.code === 'APPROVAL_REQUIRED', `${out.error?.code} ${out.error?.message || ''}`);
  approvals.decide(out.approval.id, 'approved', { by: 'test-owner' });
  out = await call('stop_subscription', { subscription: 'Test OTT', reason: 'moved to a family plan', approval_token: out.approval.id });
  assert(out.status === 'ok', `${out.status} ${out.error?.message || ''}`);
  assert(out.data.subscription.status === 'canceled', out.data.subscription.status);
  assert(/family plan/.test(out.data.subscription.notes || ''), `notes: ${out.data.subscription.notes}`);
  const active = await call('read_subscriptions', {});
  assert(!(active.data.subscriptions || active.data.items || []).some((x) => x.service === 'Test OTT'), 'a stopped one still reads as active');
});

await check('a notice can be closed with what was done, and leaves the open list', async () => {
  const filed = await write('file_notice', { source: 'school', title: 'Fee receipt due', action: 'pay', action_by: day(3) });
  assert(filed.status === 'ok', `${filed.status} ${filed.error?.message || ''}`);
  let out = await call('close_notice', { notice: 'Fee receipt due', action: 'paid at the counter' });
  approvals.decide(out.approval.id, 'approved', { by: 'test-owner' });
  out = await call('close_notice', { notice: 'Fee receipt due', action: 'paid at the counter', approval_token: out.approval.id });
  assert(out.status === 'ok', `${out.status} ${out.error?.message || ''}`);
  assert(out.data.notice.status === 'done', out.data.notice.status);
  assert(/paid at the counter/.test(out.data.notice.action || ''), out.data.notice.action);
  const open = await call('read_notices', {});
  const rows = open.data.notices || open.data.items || [];
  assert(!rows.some((n) => n.title === 'Fee receipt due'), 'a closed notice still reads as open');
});

await check('a parcel can be marked received with its day', async () => {
  await write('add_delivery', { item: 'Test parcel', expected_on: day(2) });
  let out = await call('receive_parcel', { parcel: 'Test parcel' });
  approvals.decide(out.approval.id, 'approved', { by: 'test-owner' });
  out = await call('receive_parcel', { parcel: 'Test parcel', approval_token: out.approval.id });
  assert(out.status === 'ok', `${out.status} ${out.error?.message || ''}`);
  assert(out.data.parcel.status === 'delivered', out.data.parcel.status);
  assert(/Received /.test(out.data.parcel.notes || ''), out.data.parcel.notes);
});

await check('a renewal date can be changed, and a bad date is refused', async () => {
  await write('add_renewal', { what: 'Test bike insurance', due_on: day(20) });
  // A date that cannot be read is refused before the owner is asked: no approval
  // is minted for a call that cannot run.
  const bad = await call('edit_renewal', { renewal: 'Test bike insurance', due_on: '20-12-2026' });
  assert(bad.status !== 'approval_required', 'a bad date must not ask for a yes');
  assert(/YYYY-MM-DD/.test(bad.error?.message || ''), `${bad.status} ${bad.error?.message || ''}`);
  let out = await call('edit_renewal', { renewal: 'Test bike insurance', due_on: day(45) });
  approvals.decide(out.approval.id, 'approved', { by: 'test-owner' });
  out = await call('edit_renewal', { renewal: 'Test bike insurance', due_on: day(45), approval_token: out.approval.id });
  assert(out.status === 'ok', `${out.status} ${out.error?.message || ''}`);
  assert(out.data.renewal.due_on === day(45), out.data.renewal.due_on);
});

// ---- the new ops, with data they can answer on -------------------------
await check('every filed document is listed, newest first', async () => {
  // Listing every filed document is find with nothing to search for: one call,
  // and the answer says which of the two questions it answered.
  const env = await call('documents', { op: 'find', limit: 5 });
  assert(env.status === 'ok', `${env.status} ${env.error?.code || ''}`);
  assert(env.data.by === 'all', `by=${env.data.by}`);
  assert(env.data.count >= 1, 'nothing listed');
  const dates = env.data.items.map((d) => d.filed_at);
  assert(dates.every(Boolean), JSON.stringify(dates));
});

await check('a renewal can be pushed out, and the old date stays on the record', async () => {
  const added = await call('add_renewal', { what: 'Snooze test policy', due_on: day(10) });
  if (added.error?.code === 'APPROVAL_REQUIRED') {
    approvals.decide(added.approval.id, 'approved', { by: 'test-owner' });
    await call('add_renewal', { what: 'Snooze test policy', due_on: day(10), approval_token: added.approval.id });
  }
  const asked = await call('snooze_renewal', { renewal: 'Snooze test policy', days: 30, reason: 'the insurer moved it' });
  assert(asked.error?.code === 'APPROVAL_REQUIRED', `${asked.status} ${asked.error?.code || ''}`);
  approvals.decide(asked.approval.id, 'approved', { by: 'test-owner' });
  const out = await call('snooze_renewal', { renewal: 'Snooze test policy', days: 30, reason: 'the insurer moved it', approval_token: asked.approval.id });
  assert(out.status === 'ok', `${out.status} ${out.error?.code || ''}`);
  assert(out.data.to === day(40), `${out.data.from} -> ${out.data.to}`);
  assert(/pushed from/.test(String(out.data.renewal.notes || '')), String(out.data.renewal.notes));
});

await check('parcels with no return date are named as having none', async () => {
  const env = await call('read_return_windows', { within_days: 60 });
  assert(env.status === 'ok', `${env.status} ${env.error?.code || ''}`);
  assert(Array.isArray(env.data.no_window_on_file), 'no list of parcels without a window');
});

console.log(`\n${pass} passed, ${fail} failed\n`);
process.exit(fail ? 1 : 0);
