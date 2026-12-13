#!/usr/bin/env node
// Checks for the common layer (email, form filling, registration) and the
// external leaves (they must refuse cleanly without a credential, and the two
// that need nothing must actually work).
//
//   node test/common.mjs

import { mkdtempSync, existsSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const dir = mkdtempSync(join(tmpdir(), 'sangati-common-'));
process.env.SANGATI_DB = join(dir, 'test.db');
process.env.SANGATI_OUTBOX = join(dir, 'outbox');
process.env.SANGATI_LOG_DIR = join(dir, 'logs');
for (const k of ['RESEND_API_KEY', 'GOOGLE_ACCESS_TOKEN', 'ZAPIER_MCP_URL', 'NOTION_TOKEN', 'AIRTABLE_TOKEN', 'RAZORPAY_KEY_ID']) delete process.env[k];

const { ensureSeeded, all, get } = await import('../src/shared/db.mjs');
const { dispatch } = await import('../src/shared/registry.mjs');
const { VERTICALS_BY_ID } = await import('../src/shared/verticals.mjs');
const { ScopeSet } = await import('../src/shared/scopes.mjs');
const approvals = await import('../src/shared/approval.mjs');
const store = await import('../src/verticals/business/store.mjs');

await ensureSeeded();

let pass = 0;
let fail = 0;
async function check(name, fn) {
  try { await fn(); pass += 1; console.log(`  ok    ${name}`); }
  catch (err) { fail += 1; console.log(`  FAIL  ${name} -> ${err.message}`); }
}
function assert(cond, msg) { if (!cond) throw new Error(msg); }

// The .env loader: the file reaches process.env, and the environment wins.
const { loadDotEnv } = await import('../src/shared/env.mjs');
import { compatTool, compatArgs } from './_compat.mjs';
await check('a .env file is read, and a variable already set beats the file', () => {
  const file = join(dir, 'test.env');
  writeFileSync(file, 'SANGATI_FROM_DOTENV=file\nSANGATI_ALREADY_SET=file\n');
  process.env.SANGATI_ALREADY_SET = 'env';
  const res = loadDotEnv(file);
  assert(res.loaded, 'loadDotEnv said it did not load the file');
  assert(process.env.SANGATI_FROM_DOTENV === 'file', 'the file value did not reach process.env');
  assert(process.env.SANGATI_ALREADY_SET === 'env', 'the file overrode a variable that was already set');
});

const V = VERTICALS_BY_ID.business;
const G = new ScopeSet(['business:R', 'business:D', 'business:A']);
const tool = (n) => compatTool(V, n);
const call = (n, args = {}) => dispatch({ vertical: V, tool: tool(n), args, grants: G, caller: 'test' });

async function approved(n, args) {
  const asked = await call(n, args);
  assert(asked.status === 'approval_required', `${n}: ${asked.status} ${asked.error?.code || ''}`);
  approvals.decide(asked.approval.id, 'approved', { by: 'test-owner' });
  return call(n, { ...args, approval_token: asked.approval.id });
}

console.log('auto emailing');
let emailDraft = null;
await check('draft_email writes the subject and the words and sends nothing', async () => {
  const inv = store.unpaidInvoices({ minDaysOverdue: 15 })[0];
  const invNo = inv.invoice_number || inv.number;
  const env = await call('draft_email', { to: 'ramesh@example.com', purpose: 'dues_reminder', invoice_id: invNo });
  assert(env.status === 'ok', `${env.status} ${env.error?.message || ''}`);
  assert(env.data.subject.includes(invNo), env.data.subject);
  assert(env.data.body.includes(invNo), 'the body does not name the invoice');
  assert(!/undefined|null|NaN/.test(env.data.body + env.data.subject), 'a hole in the words');
  assert(env.data.transport === 'outbox', env.data.transport);
  emailDraft = env.data.draft_id;
  assert(all('SELECT * FROM biz_outbox').length === 0, 'something was sent while drafting');
});

await check('send_email refuses a WhatsApp draft rather than emailing it', async () => {
  const wa = store.saveDraft({ kind: 'dues_reminder', customerId: 'c1', channel: 'whatsapp', to: '+919000000011', body: 'hi', createdBy: 'test' });
  const env = await call('send_email', { draft_id: wa.id });
  assert(env.error?.code === 'NOT_AN_EMAIL', `${env.error?.code} ${env.error?.message || ''}`);
});

await check('send_email stops for a yes bound to the address and the words', async () => {
  const asked = await call('send_email', { draft_id: emailDraft });
  assert(asked.error?.code === 'APPROVAL_REQUIRED', `${asked.error?.code} ${asked.error?.message || ''}`);
  assert(asked.approval.recipient === 'ramesh@example.com', asked.approval.recipient);
  assert(asked.approval.words.includes('Subject:'), asked.approval.words);
});

await check('after the yes it writes the outbox and marks the draft sent', async () => {
  const sent = await approved('send_email', { draft_id: emailDraft });
  assert(sent.status === 'ok', `${sent.status} ${sent.error?.message || ''}`);
  assert(sent.data.transport === 'outbox', sent.data.transport);
  assert(existsSync(sent.data.file), `no outbox file at ${sent.data.file}`);
  const row = get("SELECT * FROM biz_outbox WHERE channel = 'email' ORDER BY created_at DESC LIMIT 1");
  assert(row && row.transport === 'outbox', JSON.stringify(row));
  assert(store.draftById(emailDraft).status === 'sent', 'the draft is still open');
});

console.log('\nauto form filling');
let fill = null;
await check('fill_form fills what it can and names what it cannot', async () => {
  const env = await call('fill_form', {
    form_name: 'Diwali workshop sign-up',
    fields: [
      { key: 'full_name', label: 'Full name', type: 'text', required: true },
      { key: 'email', label: 'Email', type: 'email', required: true },
      { key: 'phone', label: 'Phone', type: 'phone', required: true },
      { key: 'batch', label: 'Batch', type: 'choice', required: true, choices: ['morning', 'evening'] },
    ],
    answers: { full_name: 'Meena Kumari', email: 'not-an-email', batch: 'evening' },
  });
  assert(env.status === 'ok', `${env.status} ${env.error?.message || ''}`);
  fill = env.data;
  assert(fill.filled.full_name === 'Meena Kumari', JSON.stringify(fill.filled));
  assert(fill.refused.some((r) => r.key === 'email'), 'the bad email was accepted');
  assert(fill.missing.some((m) => m.key === 'phone'), 'the missing phone was not named');
  assert(fill.complete === false, 'it claims the form is complete');
  assert(fill.text_to_submit.includes('Phone: (not given)'), fill.text_to_submit);
});

await check('the fill is on the record, and nothing was submitted', async () => {
  const row = get('SELECT * FROM biz_form_fills WHERE id = ?', fill.fill_id);
  assert(row, 'no fill row');
  assert(JSON.parse(row.missing_json).length === 1, row.missing_json);
  assert(/not submitted/i.test(fill.note), fill.note);
});

console.log('\nauto registration');
await check('a registration without consent is refused before anyone is asked', async () => {
  const env = await call('register_person', { event: 'Diwali workshop', person_name: 'Meena Kumari', phone: '+919000000099', consent: false });
  assert(env.error?.code === 'NO_CONSENT', `${env.error?.code} ${env.error?.message || ''}`);
  assert(all('SELECT * FROM biz_registrations').length === 0, 'a registration was created anyway');
});

await check('with consent it stops for a yes naming the person, the event and the consent', async () => {
  const asked = await call('register_person', { event: 'Diwali workshop', person_name: 'Meena Kumari', phone: '+919000000099', consent: true, form_name: 'Diwali workshop sign-up', answers: { batch: 'evening' } });
  assert(asked.error?.code === 'APPROVAL_REQUIRED', `${asked.error?.code}`);
  assert(/Meena Kumari/.test(asked.approval.words) && /Diwali workshop/.test(asked.approval.words), asked.approval.words);
  assert(/Consent/.test(asked.approval.words), asked.approval.words);
});

await check('after the yes the registration exists with the consent it recorded', async () => {
  const reg = await approved('register_person', { event: 'Diwali workshop', person_name: 'Meena Kumari', phone: '+919000000099', consent: true });
  assert(reg.status === 'ok', `${reg.status} ${reg.error?.message || ''}`);
  assert(reg.data.consent_recorded === true, 'consent was not recorded');
  const row = get('SELECT * FROM biz_registrations WHERE id = ?', reg.data.registration_id);
  assert(row.consent === 1 && row.consent_text, JSON.stringify(row));
});

console.log('\nthe external leaves');
await check('google_read refuses with NOT_CONFIGURED and names the token', async () => {
  const env = await call('google_read', { op: 'gmail_search', query: 'invoice' });
  assert(env.error?.code === 'NOT_CONFIGURED', `${env.error?.code}`);
  assert(/GOOGLE_ACCESS_TOKEN/.test(env.error.message), env.error.message);
});

await check('google_write refuses before asking for a yes it could not honour', async () => {
  const env = await call('google_write', { op: 'gmail_send', to: 'a@b.com', subject: 's', body: 'b' });
  assert(env.error?.code === 'NOT_CONFIGURED', `${env.error?.code} ${env.error?.message || ''}`);
  assert(!env.approval, 'it asked for a yes anyway');
});

await check('zapier refuses the same way, and asks nothing', async () => {
  const env = await call('zapier_action', { action: 'gmail_send_email', args: {} });
  assert(env.error?.code === 'NOT_CONFIGURED', `${env.error?.code} ${env.error?.message || ''}`);
  assert(/ZAPIER_MCP_URL/.test(env.error.message), env.error.message);
});

await check('the list store refuses and names both ways to configure it', async () => {
  const env = await call('list_store_read', {});
  assert(env.error?.code === 'NOT_CONFIGURED', `${env.error?.code}`);
  assert(/NOTION_TOKEN/.test(env.error.message) && /AIRTABLE_TOKEN/.test(env.error.message), env.error.message);
});

await check('payment_link builds the shop\'s own UPI link for the exact amount', async () => {
  const inv = store.unpaidInvoices({ minDaysOverdue: 15 })[0];
  const env = await call('payment_link', { invoice_id: inv.invoice_number || inv.number });
  assert(env.status === 'ok', `${env.status} ${env.error?.message || ''}`);
  assert(env.data.url.startsWith('upi://pay'), env.data.url);
  const duePaise = inv.amount_due_paise ?? (inv.amount_paise - inv.paid_paise);
  const amt = /am=([0-9.]+)/.exec(env.data.url)?.[1];
  assert(amt && Math.round(Number(amt) * 100) === duePaise, `link says ${amt}, invoice says ${duePaise} paise`);
  assert(/never charges/.test(env.data.note) || /does not move money/.test(env.data.note), env.data.note);
});

await check('payment_link refuses an invoice with nothing left to pay', async () => {
  const paid = store.allInvoices({ status: 'paid' })[0] || store.allInvoices({ status: 'all' }).find((i) => i.amount_paise - i.paid_paise <= 0);
  if (!paid) return; // nothing paid in this seed; the check is skipped, not faked
  const env = await call('payment_link', { invoice_id: paid.number });
  assert(env.error?.code === 'NOTHING_DUE', `${env.error?.code}`);
});

await check('fetch_page reads a page with no credential at all', async () => {
  // A data: URL keeps this off the network. The tool only admits one under the
  // test flag, because a real deployment reads http and https and nothing else.
  process.env.SANGATI_ALLOW_PRIVATE_FETCH = '1';
  const env = await call('fetch_page', { url: 'data:text/html,<title>T</title><h1>Hello there</h1><script>x()</script>', max_chars: 500 });
  delete process.env.SANGATI_ALLOW_PRIVATE_FETCH;
  assert(env.status === 'ok', `${env.status} ${env.error?.message || ''}`);
  assert(env.data.text.includes('Hello there'), env.data.text);
  assert(!env.data.text.includes('x()'), 'the script tag came through');
});

console.log('\nthe honesty invariants');
await check('every new tool declares a scope, a source and a built state', async () => {
  const names = ['draft_email', 'send_email', 'fill_form', 'register_person', 'zapier_action', 'google_read', 'google_write', 'payment_link', 'list_store_read', 'list_store_append', 'fetch_page'];
  for (const n of names) {
    const t = tool(n);
    assert(t, `${n} is missing`);
    assert(['R', 'D', 'A'].includes(String(t.scope)) || String(t.scope).includes('·'), `${n} scope ${t.scope}`);
    assert(t.source, `${n} has no source`);
    assert(t.built !== 'stub', `${n} is a stub`);
  }
});

await check('the sends left audit rows that name the tool and the caller', async () => {
  const rows = all("SELECT * FROM audit_log WHERE tool IN ('messages','forms') ORDER BY rowid DESC LIMIT 4");
  assert(rows.length >= 2, `${rows.length} rows`);
  assert(rows.every((r) => r.caller === 'test'), 'the caller is not on the row');
});

console.log(`\n${pass} passed, ${fail} failed\n`);
process.exit(fail ? 1 : 0);
