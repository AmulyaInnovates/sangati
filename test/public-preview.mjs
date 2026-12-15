import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
const dir = mkdtempSync(join(tmpdir(), 'sangati-public-preview-'));
Object.assign(process.env, { SANGATI_DB: join(dir, 'test.db'), SANGATI_LOG_DIR: join(dir, 'logs'), SANGATI_OUTBOX: join(dir, 'outbox') });
const { withAccount, all } = await import('../src/shared/db.mjs');
const { dispatch } = await import('../src/shared/registry.mjs');
const { VERTICALS_BY_ID } = await import('../src/shared/verticals.mjs');
const { ScopeSet } = await import('../src/shared/scopes.mjs');
const { decide, chatDecidable, getApproval } = await import('../src/shared/approval.mjs');
const { previewCanRun, previewEffect, PUBLIC_PREVIEW_ACCOUNT } = await import('../src/shared/public-preview.mjs');
const { saveDraft } = await import('../src/verticals/business/store.mjs');
const call = (area, name, args) => {
  const vertical = VERTICALS_BY_ID[area];
  const tool = vertical.tools.find((t) => t.name === name);
  return dispatch({ vertical, tool, args, grants: new ScopeSet(['R', 'D', 'A'].map((s) => `${area}:${s}`)), account: PUBLIC_PREVIEW_ACCOUNT });
};
await withAccount(PUBLIC_PREVIEW_ACCOUNT, async () => {
  const args = { op: 'add', name: 'Preview test customer' };
  const pending = await call('business', 'customers', args);
  assert.equal(pending.status, 'approval_required');
  assert.equal(decide(pending.approval.id, 'approved').ok, true);
  assert.equal((await call('business', 'customers', { ...args, approval_token: pending.approval.id })).status, 'ok');
  console.log('  ok    a preview approval can write to the preview book');
  Object.assign(process.env, { SANGATI_TRANSPORT: 'whatsapp_cloud', WHATSAPP_TOKEN: 'fixture', WHATSAPP_PHONE_NUMBER_ID: 'fixture', RAZORPAY_KEY_ID: 'fixture', RAZORPAY_KEY_SECRET: 'fixture', SANGATI_GOOGLE_ACCESS_TOKEN: 'fixture' });
  let network = 0;
  globalThis.fetch = async () => { ++network; throw new Error('preview reached the network'); };
  const draft = saveDraft({ kind: 'test', channel: 'shop-book', to: '+919000000099', body: 'Fixture only' });
  const checks = [
    ['business', 'invoices', { op: 'payment_link', invoice_id: 'fixture' }],
    ['time', 'calendar', { op: 'move', summary: 'Fixture', start: '2026-12-12T15:00:00+05:30', end: '2026-12-12T16:00:00+05:30' }],
    ['time', 'tasks', { op: 'add', title: 'Fixture' }],
  ];
  for (const [a, n, body] of checks) {
    const out = await call(a, n, body);
    assert.equal(out.error?.code, 'PREVIEW_LOCAL_ONLY', `${a}/${n}: ${JSON.stringify(out)}`);
  }
  assert.equal(network, 0);
  // The day brief carries a weather line for a real book, but the weather leaves
  // the book, so on the shared preview the line says it was not fetched and the
  // preview still reaches nothing.
  const timeStore = await import('../src/verticals/time/store.mjs');
  const { ymd } = await import('../src/shared/time.mjs');
  const today = ymd(new Date());
  timeStore.addEvent({ summary: 'Site visit', startAt: `${today}T09:00`, endAt: `${today}T10:00`, location: 'Sector 21 market' });
  const brief = await call('time', 'week', { op: 'today' });
  assert.equal(brief.status, 'ok', JSON.stringify(brief).slice(0, 300));
  assert.equal(brief.data.weather.place, 'Sector 21 market');
  assert.equal(brief.data.weather.sky, null);
  assert.match(brief.data.weather.note, /shared preview/);
  assert.equal(network, 0);
  assert.equal(previewCanRun({ vertical: 'business', tool: 'messages', action: 'send_whatsapp_message', channel: 'shop-book' }), false);
  // The refusal follows the effect, not the channel: a write inside the book
  // runs, a message to a person does not, and an action that would do both is
  // refused as a whole.
  assert.equal(previewCanRun({ vertical: 'finance', tool: 'bills', action: 'mark_paid', channel: 'own-store' }), true);
  assert.equal(previewCanRun({ vertical: 'finance', tool: 'loans', action: 'pay_emi', channel: 'own-store' }), true);
  assert.equal(previewCanRun({ vertical: 'education', tool: 'papers', action: 'make_question_paper', channel: 'file' }), true);
  assert.equal(previewCanRun({ vertical: 'finance', tool: 'bills', action: 'request_payment', channel: 'own-store' }), false);
  assert.equal(previewCanRun({ vertical: 'business', tool: 'messages', action: 'send_email', channel: 'email' }), false);
  assert.equal(previewEffect({ vertical: 'finance', tool: 'bills', action: 'request_payment', channel: 'own-store' }), 'messages a person');
  console.log('  ok    payment links and upstream writes are refused before any network call, even with credentials set');
  const send = { op: 'send_whatsapp', draft_id: draft.id };
  const demo = await call('business', 'messages', send);
  assert.equal(demo.status, 'approval_required');
  assert.equal(demo.approval.page_required, true);
  assert.equal(demo.approval.recipient, 'Sample customer (preview only)');
  assert.equal(chatDecidable(getApproval(demo.approval.id)).ok, false);
  assert.equal((await call('business', 'messages', { ...send, approval_token: demo.approval.id })).error?.code, 'APPROVAL_NOT_APPROVED');
  decide(demo.approval.id, 'approved');
  const done = await call('business', 'messages', { ...send, approval_token: demo.approval.id });
  assert.deepEqual(done.data, { preview: true, sent: false, note: 'Preview approved. No message was sent.' });
  assert.equal(all('SELECT * FROM biz_outbox').length, 0);
  assert.equal(network, 0);
  assert.equal(all('SELECT summary FROM audit_log WHERE approval_id = ? ORDER BY id DESC', demo.approval.id)[0].summary, 'Preview approved. No message was sent.');
  console.log('  ok    a preview send raises a real page card and logs the approval, but never enters delivery or the outbox');
});
