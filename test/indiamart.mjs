import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
const dir = mkdtempSync(join(tmpdir(), 'sangati-indiamart-'));
Object.assign(process.env, { SANGATI_DB: join(dir, 'test.db'), SANGATI_LOG_DIR: join(dir, 'logs'), SANGATI_OUTBOX: join(dir, 'outbox') });
const { dispatch } = await import('../src/shared/registry.mjs');
const { VERTICALS_BY_ID } = await import('../src/shared/verticals.mjs');
const { ScopeSet } = await import('../src/shared/scopes.mjs');
const { getApproval, decide, chatDecidable } = await import('../src/shared/approval.mjs');
const { sentenceFor } = await import('../src/shared/approval-sentence.mjs');
const { withAccount, all, run } = await import('../src/shared/db.mjs');
const vertical = VERTICALS_BY_ID.business;
const call = (op, args = {}, toolName = 'customers', account = 'fixture-a') => dispatch({ vertical, tool: vertical.tools.find(t => t.name === toolName), args: { op, ...args }, grants: new ScopeSet(['business:R', 'business:D', 'business:A']), account });
const yes = async (op, args = {}) => {
  const env = await call(op, args);
  assert.equal(env.status, 'approval_required', JSON.stringify(env));
  assert.equal(chatDecidable(getApproval(env.approval.id)).ok, false);
  decide(env.approval.id, 'approved');
  return call(op, { ...args, approval_token: env.approval.id });
};
const fixtureKey='synthetic+key';
delete process.env.SANGATI_INDIAMART_PULL_KEY;
let hits = 0;
const responseRows = [
  { UNIQUE_QUERY_ID: 'query-1', SENDER_NAME: 'Fixture buyer', SENDER_MOBILE: '+91 90000 00099', SENDER_EMAIL: 'buyer@example.test', QUERY_TYPE: 'W', QUERY_MESSAGE: 'Two cartons, please.', QUERY_TIME: '2026-12-12 09:34:00' },
  { UNIQUE_QUERY_ID: 'query-2', SENDER_NAME: 'Fixture buyer', SENDER_MOBILE: '+919000000099', SENDER_EMAIL: 'buyer@example.test', QUERY_TYPE: 'WA', SUBJECT: 'A separate query' },
  { SENDER_NAME: 'Missing immutable id' },
];
let providerCode = 200;
globalThis.fetch = async (url, options) => {
  hits++;
  assert.equal(url.origin, 'https://mapi.indiamart.com');
  assert.equal(url.searchParams.get('glusr_crm_key'), fixtureKey);
  assert.equal(options.redirect, 'error');
  assert.match(url.searchParams.get('start_time'), /^\d\d-\d\d-\d{4}\d\d:\d\d:\d\d$/);
  return Response.json({ CODE: providerCode, RESPONSE: responseRows });
};
await withAccount('fixture-a', async () => {
  assert.match((await call('pull_indiamart')).error?.message, /Lead Manager/);
  assert.equal(hits, 0);
  Object.assign(process.env, { SANGATI_INDIAMART_PULL_KEY: fixtureKey, SANGATI_INDIAMART_ACCOUNT: 'fixture-a' });
  assert.equal((await call('pull_indiamart', {}, 'customers', 'fixture-b')).error?.code, 'INDIAMART_NOT_CONFIGURED');
  const end = new Date(Math.floor(Date.now() / 1000) * 1000 - 1000).toISOString().replace('.000Z', 'Z');
  const expired = new Date(Date.now() - 8 * 86_400_000).toISOString().split('.')[0]+'Z';
  assert.equal((await call('pull_indiamart', { start: expired, end })).error?.code, 'INDIAMART_WINDOW');
  assert.equal((await call('pull_indiamart', { start: '2026-02-30T00:00:00Z', end })).error?.code, 'INDIAMART_WINDOW');
  assert.equal(hits, 0);
  const first = await yes('pull_indiamart');
  assert.equal(first.status, 'ok', JSON.stringify(first));
  assert.deepEqual([first.data.added, first.data.duplicate, first.data.skipped], [2, 0, 1]);
  assert.equal(hits, 1);
  const listed = await call('indiamart_leads');
  assert.equal(listed.data.items.length, 2);
  assert.equal(new Set(listed.data.items.map(x => x.customer_id)).size, 1);
  assert.equal(all('SELECT * FROM biz_enquiries WHERE source = ?', 'IndiaMART').length, 2);
  assert.match(all('SELECT notes FROM biz_customers')[0].notes, /Lead from IndiaMART/);
  assert.equal((await yes('pull_indiamart')).error?.code, 'INDIAMART_WAIT');
  assert.equal(hits, 1);
  run('UPDATE biz_indiamart_state SET retry_at = 0');
  const again = await yes('pull_indiamart');
  assert.deepEqual([again.data.added, again.data.duplicate, again.data.skipped], [0, 2, 1]);
  run('UPDATE biz_indiamart_state SET retry_at = 0');
  providerCode = 429;
  assert.equal((await yes('pull_indiamart')).error?.code, 'INDIAMART_WAIT');
  assert.ok(all('SELECT retry_at FROM biz_indiamart_state')[0].retry_at - Date.now() > 14 * 60_000);
  console.log('  ok    IndiaMART key is account-bound; pulls respect the date and rate limits, keep the source, and dedupe overlapping leads');

  for (const reply_channel of ['email', 'whatsapp']) {
    const reply_body = 'Thanks for asking. We can quote two cartons.';
    const reply_subject = reply_channel === 'email' ? 'Re: Cartons' : undefined;
    const drafted = await call('draft_indiamart_reply', { query_id: 'query-1', reply_channel, reply_body, reply_subject });
    assert.equal(drafted.status, 'ok', JSON.stringify(drafted));
    assert.equal(drafted.data.to, reply_channel === 'email' ? 'buyer@example.test' : '+919000000099');
    assert.equal((await call(reply_channel === 'email' ? 'send_email' : 'send_whatsapp', { draft_id: drafted.data.draft_id }, 'messages')).error?.code, 'INDIAMART_HANDOFF_ONLY');
    const args = { draft_id: drafted.data.draft_id };
    const asked = await call('handoff_indiamart_reply', args);
    assert.equal(asked.status, 'approval_required', JSON.stringify(asked));
    assert.equal(asked.approval.page_required, true);
    const detail = sentenceFor(getApproval(asked.approval.id)).detail;
    assert.match(detail, /query-1 for Fixture buyer/);
    assert.ok(detail.includes(reply_body));
    assert.equal((await call('handoff_indiamart_reply', { ...args, approval_token: asked.approval.id })).error?.code, 'APPROVAL_NOT_APPROVED');
    decide(asked.approval.id, 'approved');
    const handed = await call('handoff_indiamart_reply', { ...args, approval_token: asked.approval.id });
    assert.equal(handed.data?.status, 'ready_to_send', JSON.stringify(handed));
    assert.equal(handed.data.query_id, 'query-1');
    assert.equal(handed.data.body, reply_body);
    assert.equal((await call('handoff_indiamart_reply', args)).error?.code, 'DRAFT_ALREADY_HANDED_OFF');
  }
  assert.equal(all('SELECT * FROM biz_outbox').length, 0);
  assert.equal(hits, 3);
  console.log('  ok    a bound owner approval hands off exact email or WhatsApp words for the lead and never sends them');
});
