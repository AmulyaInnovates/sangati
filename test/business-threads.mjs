import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
const dir = mkdtempSync(join(tmpdir(), 'sangati-threads-'));
Object.assign(process.env, { SANGATI_DB: join(dir, 'test.db'), SANGATI_LOG_DIR: join(dir, 'logs'), SANGATI_OUTBOX: join(dir, 'outbox'), SANGATI_TRANSPORT: 'outbox' });
delete process.env.RESEND_API_KEY;
const { ensureSeeded, run } = await import('../src/shared/db.mjs');
const { dispatch } = await import('../src/shared/registry.mjs');
const { VERTICALS_BY_ID } = await import('../src/shared/verticals.mjs');
const { ScopeSet } = await import('../src/shared/scopes.mjs');
const { createStandingRule, decide, getApproval } = await import('../src/shared/approval.mjs');
const { sentenceFor } = await import('../src/shared/approval-sentence.mjs');
await ensureSeeded();
const vertical = VERTICALS_BY_ID.business;
const tool = vertical.tools.find(t=>t.name==='messages');
const call = (op, args = {}) => dispatch({ vertical, tool, args: { op, ...args }, grants: new ScopeSet(['business:R', 'business:D', 'business:A']) });
for (const [party_type, party_id, thread_channel, sender, thread_subject, send] of [
  ['supplier','s1','email','supply@example.test','Purchase order','send_email'],
  ['customer','c1','whatsapp','+919000000011',undefined,'send_whatsapp'],
]) {
  const party = { party_type, party_id };
  const stored = await call('save_thread', { ...party, thread_channel, sender, thread_subject, incoming_body:'Original message supplied here.' });
  assert.equal(stored.status, 'ok', JSON.stringify(stored));
  const thread_id=stored.data.thread_id;
  const draft = await call('draft_reply', { thread_id, reply_body:'Thank you. Please confirm the quantity.' });
  assert.equal(draft.data.to, sender);
  assert.equal(draft.data.subject, thread_subject ? `Re: ${thread_subject}` : null);
  const args = { draft_id:draft.data.draft_id };
  createStandingRule({ vertical:'business', action: thread_channel==='email'?'send_email':'send_whatsapp_message', recipient:sender, channel:thread_channel, expiresAt:new Date(Date.now()+3600000).toISOString() });
  const pending = await call(send, args);
  assert.equal(pending.approval?.page_required, true);
  const detail = sentenceFor(getApproval(pending.approval.id)).detail;
  assert.ok(detail.includes(stored.data.party) && detail.includes(draft.data.body));
  assert.equal((await call(send, {...args,approval_token:pending.approval.id})).error.code,'APPROVAL_NOT_APPROVED');
  decide(pending.approval.id,'approved');
  run('UPDATE biz_drafts SET body = ? WHERE id = ?', 'Unapproved wording', args.draft_id);
  assert.equal((await call(send, {...args,approval_token:pending.approval.id})).error.code,'APPROVAL_MISMATCH');
  run('UPDATE biz_drafts SET body = ? WHERE id = ?', draft.data.body, args.draft_id);
  const delivered = await call(send, {...args,approval_token:pending.approval.id});
  assert.equal(delivered.data?.delivery_status,'in_outbox');
  assert.equal((await call('threads',party)).data.items[0].replies[0].delivery_status,'in_outbox');
}
assert.equal((await call('threads',{party_type:'supplier',party_id:'s2'})).data.items.length,0);
console.log('  ok    supplier/customer threads bind exact words and address to a page yes; the resulting outbox record links back');
