// Delivery. The default transport writes the message to outbox/ and records it:
// a real, audited delivery record that never leaves the machine. Setting the two
// WhatsApp Cloud API variables switches it to Meta's endpoint; that path is
// written but has not been run against a live account in this build.

import { mkdirSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { run, newId, ROOT } from './db.mjs';
import { nowIso } from './time.mjs';

const OUTBOX = resolve(process.env.SANGATI_OUTBOX || resolve(ROOT, 'outbox'));
mkdirSync(OUTBOX, { recursive: true });

export function transportName() {
  if ((process.env.SANGATI_TRANSPORT || '').toLowerCase() === 'whatsapp_cloud') return 'whatsapp_cloud';
  return 'outbox';
}

export function cloudApiPayload({ to, body }) {
  return {
    messaging_product: 'whatsapp',
    recipient_type: 'individual',
    to: String(to).replace(/[^\d]/g, ''),
    type: 'text',
    text: { preview_url: false, body },
  };
}

export async function deliver({ draftId, channel = 'whatsapp', to, body, approvalId = null, meta = {} }) {
  const transport = transportName();
  const id = newId('out');
  const payload = cloudApiPayload({ to, body });
  const stamp = nowIso();

  if (transport === 'whatsapp_cloud') {
    const token = process.env.WHATSAPP_TOKEN;
    const phoneId = process.env.WHATSAPP_PHONE_NUMBER_ID;
    if (!token || !phoneId) {
      return { ok: false, code: 'TRANSPORT_NOT_CONFIGURED', message: 'SANGATI_TRANSPORT=whatsapp_cloud but WHATSAPP_TOKEN or WHATSAPP_PHONE_NUMBER_ID is missing. Nothing was sent.' };
    }
    const res = await fetch(`https://graph.facebook.com/v21.0/${phoneId}/messages`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    const text = await res.text();
    const status = res.ok ? 'sent' : 'failed';
    run('INSERT INTO biz_outbox (id, draft_id, channel, to_handle, body, payload_json, transport, status, created_at, delivered_at, approval_id) VALUES (?,?,?,?,?,?,?,?,?,?,?)',
      id, draftId || null, channel, to, body, JSON.stringify(payload), transport, status, stamp, nowIso(), approvalId);
    return { ok: res.ok, id, transport, status, http_status: res.status, response: text.slice(0, 500), payload };
  }

  const file = resolve(OUTBOX, `${stamp.replace(/[:+]/g, '-')}-${id}.json`);
  const record = {
    id, transport: 'outbox', channel, to, body, approval_id: approvalId,
    created_at: stamp, note: 'Written to the outbox. No WhatsApp credentials were set, so nothing left this machine.',
    would_post: { url: 'POST https://graph.facebook.com/v21.0/{WHATSAPP_PHONE_NUMBER_ID}/messages', body: payload },
    ...meta,
  };
  writeFileSync(file, JSON.stringify(record, null, 2) + '\n');
  run('INSERT INTO biz_outbox (id, draft_id, channel, to_handle, body, payload_json, transport, status, created_at, delivered_at, approval_id) VALUES (?,?,?,?,?,?,?,?,?,?,?)',
    id, draftId || null, channel, to, body, JSON.stringify(payload), transport, 'in_outbox', stamp, null, approvalId);
  return { ok: true, id, transport, status: 'in_outbox', file, payload };
}


// Email, the same shape as the WhatsApp path: the outbox when there is no key,
// Resend when RESEND_API_KEY is set. Nothing is invented either way: the outbox
// record holds the exact request that would have been posted.
export function emailTransportName() {
  return process.env.RESEND_API_KEY ? 'resend' : 'outbox';
}

export async function deliverEmail({ draftId, to, subject, body, approvalId = null, meta = {} }) {
  const transport = emailTransportName();
  const id = newId('out');
  const stamp = nowIso();
  const from = process.env.SANGATI_EMAIL_FROM || 'Sangati <onboarding@resend.dev>';
  const payload = { from, to: [to], subject, text: body };

  if (transport === 'resend') {
    const res = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: { Authorization: `Bearer ${process.env.RESEND_API_KEY}`, 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    const text = await res.text();
    const status = res.ok ? 'sent' : 'failed';
    run('INSERT INTO biz_outbox (id, draft_id, channel, to_handle, body, payload_json, transport, status, created_at, delivered_at, approval_id) VALUES (?,?,?,?,?,?,?,?,?,?,?)',
      id, draftId || null, 'email', to, body, JSON.stringify(payload), 'resend', status, stamp, nowIso(), approvalId);
    return { ok: res.ok, id, transport, status, http_status: res.status, response: text.slice(0, 500), payload };
  }

  const file = resolve(OUTBOX, `${stamp.replace(/[:+]/g, '-')}-${id}.json`);
  const record = {
    id, transport: 'outbox', channel: 'email', to, subject, body, approval_id: approvalId,
    created_at: stamp, note: 'Written to the outbox. No RESEND_API_KEY was set, so nothing left this machine.',
    would_post: { url: 'POST https://api.resend.com/emails', body: payload },
    ...meta,
  };
  writeFileSync(file, JSON.stringify(record, null, 2) + '\n');
  run('INSERT INTO biz_outbox (id, draft_id, channel, to_handle, body, payload_json, transport, status, created_at, delivered_at, approval_id) VALUES (?,?,?,?,?,?,?,?,?,?,?)',
    id, draftId || null, 'email', to, body, JSON.stringify(payload), 'outbox', 'in_outbox', stamp, null, approvalId);
  return { ok: true, id, transport, status: 'in_outbox', file, payload };
}
