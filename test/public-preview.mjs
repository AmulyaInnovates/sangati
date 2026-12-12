import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
const dir = mkdtempSync(join(tmpdir(), 'sangati-public-preview-'));
Object.assign(process.env, { SANGATI_DB: join(dir, 'test.db'), SANGATI_LOG_DIR: join(dir, 'logs'), SANGATI_OUTBOX: join(dir, 'outbox') });
const { withAccount } = await import('../src/shared/db.mjs');
const { dispatch } = await import('../src/shared/registry.mjs');
const { VERTICALS_BY_ID } = await import('../src/shared/verticals.mjs');
const { ScopeSet } = await import('../src/shared/scopes.mjs');
const { decide } = await import('../src/shared/approval.mjs');
const { previewCanRun } = await import('../src/shared/public-preview.mjs');
const { saveDraft } = await import('../src/verticals/business/store.mjs');
const call = (area, name, args) => {
  const vertical = VERTICALS_BY_ID[area];
  const tool = vertical.tools.find((t) => t.name === name);
  return dispatch({ vertical, tool, args, grants: new ScopeSet(['R', 'D', 'A'].map((s) => `${area}:${s}`)), account: 'preview' });
};
await withAccount('preview', async () => {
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
    ['business', 'messages', { op: 'send_whatsapp', draft_id: draft.id }],
    ['business', 'invoices', { op: 'payment_link', invoice_id: 'fixture' }],
    ['time', 'calendar', { op: 'move', summary: 'Fixture', start: '2026-12-12T15:00:00+05:30', end: '2026-12-12T16:00:00+05:30' }],
    ['time', 'tasks', { op: 'add', title: 'Fixture' }],
  ];
  for (const [a, n, body] of checks) {
    const out = await call(a, n, body);
    assert.equal(out.error?.code, 'PREVIEW_LOCAL_ONLY', `${a}/${n}: ${JSON.stringify(out)}`);
  }
  assert.equal(network, 0);
  assert.equal(previewCanRun({ vertical: 'business', tool: 'messages', action: 'send_whatsapp_message', channel: 'shop-book' }), false);
  console.log('  ok    delivery, payment links and upstream writes are refused before any network call, even with credentials set');
});
