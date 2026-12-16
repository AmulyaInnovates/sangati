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
  // The shared demo book is frozen while preview keys get a book of their own:
  // anything written into it is read by the next visitor, so nothing new may
  // land in it. A read still answers, and the refusal names the reason.
  const write = await call('business', 'customers', { op: 'add', name: 'Preview test customer' });
  assert.equal(write.error?.code, 'PREVIEW_FROZEN', JSON.stringify(write).slice(0, 200));
  assert.match(write.error.message, /frozen/);
  const read = await call('business', 'invoices', { op: 'unpaid' });
  assert.equal(read.status, 'ok', JSON.stringify(read).slice(0, 200));
  console.log('  ok    the shared demo book refuses new writes and still answers reads');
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
  // The demo send card used to be the one write the preview allowed. With the
  // shared book frozen it refuses like every other write, and the card comes back
  // when a preview key has a book of its own. What is held here is the part that
  // matters most: nothing reaches delivery and nothing enters the outbox.
  const send = { op: 'send_whatsapp', draft_id: draft.id };
  const demo = await call('business', 'messages', send);
  assert.equal(demo.error?.code, 'PREVIEW_FROZEN', JSON.stringify(demo).slice(0, 200));
  assert.equal(all('SELECT * FROM biz_outbox').length, 0);
  assert.equal(network, 0);
  console.log('  ok    a preview send is refused by the freeze, and nothing enters delivery or the outbox');
});
