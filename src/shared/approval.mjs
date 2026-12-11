// The approval gate.
//
// Rule 03: an act is one approval, bound to those exact words and that exact
// recipient, and it expires. So an approval is not "may I send reminders". It is
// "may I send THIS text to THIS number", hashed, single-use, and dead after TTL.
//
// Rule 04: a standing yes can lift an act into auto only if it names the action,
// the limit and the expiry, and it can be revoked in one tap.

import { createHash } from 'node:crypto';
import { all, get, newId, run } from './db.mjs';
import { nowIso, plusMinutes } from './time.mjs';

export const APPROVAL_TTL_MIN = Number(process.env.SANGATI_APPROVAL_TTL_MIN || 30);

export const APPROVAL_STATUS = {
  PENDING: 'pending',
  APPROVED: 'approved',
  DENIED: 'denied',
  USED: 'used',
  EXPIRED: 'expired',
};

export function canonical(value) {
  if (value === null || typeof value !== 'object') return JSON.stringify(value ?? null);
  if (Array.isArray(value)) return `[${value.map(canonical).join(',')}]`;
  const keys = Object.keys(value).sort();
  return `{${keys.map((k) => `${JSON.stringify(k)}:${canonical(value[k])}`).join(',')}}`;
}

export function hash(value) {
  return createHash('sha256').update(canonical(value)).digest('hex');
}

// What an approval is bound to. Anything that changes here invalidates it:
// a different recipient, a different channel, one word changed in the message,
// a different amount.
export function bindingOf({ vertical, tool, action, recipient, channel, words, payload }) {
  return hash({ vertical, tool, action, recipient: recipient || null, channel: channel || null, words: words || null, payload: payload || null });
}

export function createApproval({ account = null, vertical, tool, action, recipient, channel, words, payload, binding, ttlMin = APPROVAL_TTL_MIN, caller = 'mcp-client' }) {
  const id = newId('apr');
  const createdAt = new Date();
  const expiresAt = plusMinutes(ttlMin, createdAt);
  run(
    `INSERT INTO gate_approvals (id, account, vertical, tool, action, recipient, channel, words, payload_json, binding, created_at, expires_at, status)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    id, account || null, vertical, tool, action, recipient || null, channel || null, words || null,
    payload ? JSON.stringify(payload) : null, binding, nowIso(createdAt), nowIso(expiresAt),
    APPROVAL_STATUS.PENDING,
  );
  return getApproval(id);
}

export function getApproval(id) {
  const row = get('SELECT * FROM gate_approvals WHERE id = ?', id);
  if (!row) return null;
  return { ...row, expired: isExpired(row) };
}

export function isExpired(row) {
  return Date.parse(row.expires_at) <= Date.now();
}

// Every approval this account owns, whatever key raised it. Rows written before
// an approval carried its account are matched by the areas the caller's licence
// names, so an older pending row is not lost.
export function pendingForAccount(account, areas = []) {
  const rows = all(`SELECT * FROM gate_approvals WHERE status = 'pending' AND (account = ? OR (account IS NULL AND vertical IN (${areas.map(() => '?').join(',') || "''"}))) ORDER BY created_at DESC`, account || '', ...areas);
  return rows.filter((r) => !isExpired(r)).map((r) => ({ ...r, expired: false }));
}

export function pending(vertical = null) {
  const sql = vertical
    ? `SELECT * FROM gate_approvals WHERE status = 'pending' AND vertical = ? ORDER BY created_at DESC`
    : `SELECT * FROM gate_approvals WHERE status = 'pending' ORDER BY created_at DESC`;
  return (vertical ? all(sql, vertical) : all(sql)).filter((r) => !isExpired(r)).map((r) => ({ ...r, expired: false }));
}

// Recently decided rows, so the owner's page can show what it already answered
// next to what is still waiting, instead of the answered one vanishing.
export function recentDecided(vertical = null, limit = 5) {
  const rows = vertical
    ? all(`SELECT * FROM gate_approvals WHERE vertical = ? AND status IN ('approved','denied','used') ORDER BY decided_at DESC LIMIT ?`, vertical, limit)
    : all(`SELECT * FROM gate_approvals WHERE status IN ('approved','denied','used') ORDER BY decided_at DESC LIMIT ?`, limit);
  return rows;
}

// Which approvals may be decided from a chat. Everyday actions yes; anything
// that sends a message to another person or moves money no. That line is the
// whole reason a chat yes is allowed at all: the cost of a wrong yes has to be
// something the person can shrug off.
const MESSAGING_CHANNELS = new Set(['whatsapp', 'email', 'sms', 'outbox']);
// Only what moves money. Recording that a payment already happened, or making a
// link for someone else to pay, moves nothing, so those can be decided in a chat
// like any other small task.
const MONEY = /(^|_)(pay|pay_emi|transfer|refund|withdraw|checkout|upi|request_payment)(_|$)/i;

export function chatDecidable(row) {
  if (!row) return { ok: false, code: 'APPROVAL_NOT_FOUND', message: 'No such approval.' };
  if (MESSAGING_CHANNELS.has(String(row.channel || '').toLowerCase())) {
    return { ok: false, code: 'PAGE_REQUIRED', message: `That one sends a message on ${row.channel}, so the yes has to come from the signed-in page, not from a chat.` };
  }
  if (MONEY.test(String(row.action || '')) || MONEY.test(String(row.tool || ''))) {
    return { ok: false, code: 'PAGE_REQUIRED', message: `That one moves money (${row.action}), so the yes has to come from the signed-in page, not from a chat.` };
  }
  return { ok: true };
}

export function decide(id, decision, { by = 'owner', note = null, via = 'page', words = null, claimedBy = null } = {}) {
  const row = getApproval(id);
  if (!row) return { ok: false, code: 'APPROVAL_NOT_FOUND', message: `No approval ${id}.` };
  if (isExpired(row)) {
    run(`UPDATE gate_approvals SET status = 'expired' WHERE id = ?`, id);
    return { ok: false, code: 'APPROVAL_EXPIRED', message: `Approval ${id} expired at ${row.expires_at}. Ask for a fresh one.` };
  }
  if (row.status === APPROVAL_STATUS.USED) return { ok: false, code: 'APPROVAL_ALREADY_USED', message: `Approval ${id} was already used at ${row.used_at}.` };
  if (row.status !== APPROVAL_STATUS.PENDING) return { ok: false, code: 'APPROVAL_NOT_PENDING', message: `Approval ${id} is ${row.status}.` };
  if (!['approved', 'denied'].includes(decision)) return { ok: false, code: 'BAD_DECISION', message: 'decision must be approved or denied.' };
  run(
    `UPDATE gate_approvals SET status = ?, decided_at = ?, decided_by = ?, decided_note = ?, decided_via = ?, decided_words = ?, claimed_by = ? WHERE id = ?`,
    decision, nowIso(), by, note, via, words, claimedBy, id,
  );
  return { ok: true, approval: getApproval(id) };
}

// Called by an act tool when it is handed a token. Returns the approval row or a
// refusal with a code the caller can act on.
export function checkForUse(id, expectedBinding) {
  const row = getApproval(id);
  if (!row) return { ok: false, code: 'APPROVAL_NOT_FOUND', message: `No approval ${id}.` };
  if (isExpired(row)) {
    run(`UPDATE gate_approvals SET status = 'expired' WHERE id = ?`, id);
    return { ok: false, code: 'APPROVAL_EXPIRED', message: `Approval ${id} expired at ${row.expires_at}. Nothing was sent.` };
  }
  if (row.status === APPROVAL_STATUS.USED) {
    return { ok: false, code: 'APPROVAL_ALREADY_USED', message: `Approval ${id} was already used at ${row.used_at}. One approval, one act.` };
  }
  if (row.status === APPROVAL_STATUS.DENIED) {
    return { ok: false, code: 'APPROVAL_DENIED', message: `The owner said no to ${id} at ${row.decided_at}.` };
  }
  if (row.status !== APPROVAL_STATUS.APPROVED) {
    return { ok: false, code: 'APPROVAL_NOT_APPROVED', message: `Approval ${id} is still ${row.status}. The owner has not said yes yet.` };
  }
  if (row.binding !== expectedBinding) {
    return {
      ok: false,
      code: 'APPROVAL_MISMATCH',
      message: 'The action no longer matches what was approved: the words, the recipient, the channel or the amount changed. Nothing was sent. Ask for a fresh approval.',
    };
  }
  return { ok: true, approval: row };
}

export function markUsed(id, result) {
  run(`UPDATE gate_approvals SET status = 'used', used_at = ?, result_json = ? WHERE id = ?`, nowIso(), JSON.stringify(result ?? null), id);
  return getApproval(id);
}

// ---- standing rules (rule 04) ---------------------------------------------

export function createStandingRule({ vertical, action, recipient = null, channel = null, limitPaise = null, expiresAt, note = null, by = 'owner' }) {
  if (!expiresAt) throw new Error('A standing rule must name an expiry. Without one it is a blank cheque.');
  const id = newId('rule');
  run(
    `INSERT INTO gate_standing_rules (id, vertical, action, recipient, channel, limit_paise, expires_at, created_at, created_by, note)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    id, vertical, action, recipient, channel, limitPaise, expiresAt, nowIso(), by, note,
  );
  return get('SELECT * FROM gate_standing_rules WHERE id = ?', id);
}

export function revokeStandingRule(id) {
  run(`UPDATE gate_standing_rules SET revoked_at = ? WHERE id = ? AND revoked_at IS NULL`, nowIso(), id);
  return get('SELECT * FROM gate_standing_rules WHERE id = ?', id);
}

export function listStandingRules() {
  return all('SELECT * FROM gate_standing_rules ORDER BY created_at DESC');
}

// A standing rule only covers the exact action it names, for the recipient it
// names, under its limit, before its expiry.
export function matchStandingRule({ vertical, action, recipient, channel, amountPaise = 0 }) {
  const rows = all(`SELECT * FROM gate_standing_rules WHERE vertical = ? AND action = ? AND revoked_at IS NULL`, vertical, action);
  for (const r of rows) {
    if (Date.parse(r.expires_at) <= Date.now()) continue;
    if (r.recipient && recipient && r.recipient !== recipient) continue;
    if (r.channel && channel && r.channel !== channel) continue;
    if (r.limit_paise !== null && r.limit_paise !== undefined && amountPaise > r.limit_paise) continue;
    return r;
  }
  return null;
}
