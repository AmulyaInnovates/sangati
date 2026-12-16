import { isPublicPreview, isPreviewSend, previewCanRun, PREVIEW_ONLY } from '../../src/shared/public-preview.mjs';
// GET/POST /api/v1/approvals — every approval the key's account owns, whatever
// area it came from.
//
// The per-area endpoint only knows the areas written on one key. A person who
// buys health later, or holds a separate key per area, was getting a dashboard
// that silently dropped the approvals from every area that key did not name. The
// account is what owns the approvals, so this lists by account: the areas come
// from the licence rows, and each row says which area it belongs to.
//
// Listing needs only the licence key (the agent's side). Deciding needs the
// signed-in owner as well, exactly as the per-area endpoint does.
//
// A signed-in person's list is their own book's list, and only that. The page
// used to ask this route with the licence key it had in the browser, so a
// signed-in visitor was shown the approvals of whatever book that key named —
// with a preview key, the shared demo book, which is how one visitor came to
// read another's approvals off the dashboard. A session now decides the book,
// and a key cannot add a row to it.

import '../_env.mjs';
import { cors, guard, keyFrom, ready, limited } from '../_remote.mjs';
import { withDurable } from '../../src/shared/book-store.mjs';
import { verifySession } from '../_clerk.mjs';
import { bookAccountFor } from '../../src/shared/book-binding.mjs';
import { verifyToken, areasOf } from '../../src/shared/licence-key.mjs';
import { listFor, AREAS } from '../../src/shared/licence.mjs';
import { OWNER_REQUIRED, ownerForLicence } from '../_owner.mjs';
import { pending, pendingForAccount, decide, getApproval, recentDecided } from '../../src/shared/approval.mjs';
import { sentenceFor, outcomeFor } from '../../src/shared/approval-sentence.mjs';

const INCLUDED_ALWAYS = [];

function areasOfAccount(account, keyAreas) {
  const fromRows = listFor(account).filter((r) => r.status === 'active').map((r) => r.area);
  return [...new Set([...(keyAreas || []), ...fromRows, ...INCLUDED_ALWAYS])];
}

// A Clerk session token, verified, and the book it owns. Null when the caller
// presented a licence key or nothing that verifies as a session.
async function sessionBook(req) {
  const token = keyFrom(req);
  if (!token || token.startsWith('sgl1.')) return null;
  const session = await verifySession(token).catch(() => null);
  if (!session || !session.ok || !session.sub) return null;
  const book = await withDurable((client) => bookAccountFor(session.sub, { client })).catch(() => null);
  return { sub: String(session.sub), book: book || String(session.sub) };
}

export default guard(async (req, res) => {
  cors(res);
  res.setHeader('access-control-allow-headers', 'authorization, content-type, x-owner-session, mcp-protocol-version, mcp-session-id');
  if (req.method === 'OPTIONS') { res.status(204).end(); return; }
  if (await limited(req, res, keyFrom(req))) return;

  // Who is asking decides which book is read. A verified session is a person and
  // reads that person's book; a key is a device and reads the book the key names.
  const session = await sessionBook(req);
  if (!session) {
    const key = keyFrom(req);
    if (!key) { res.status(401).json({ error: 'LICENCE_REQUIRED', message: 'Send the licence key as "Authorization: Bearer <key>" or as ?key=<key>, or sign in.' }); return; }
    const check = verifyToken(key);
    if (!check.ok) { res.status(403).json({ error: 'LICENCE_INVALID', message: `That licence key is not usable: ${check.reason}.` }); return; }
  }
  await ready();
  const key = keyFrom(req);
  const check = session ? { ok: true, payload: { demo: false, account: session.book } } : verifyToken(key);
  const account = session ? session.book : check.payload.account;
  // A session's own book is asked for every area: the book is that person's, so
  // nothing in it belongs to anybody else. A key still names its own areas.
  const areas = areasOfAccount(account, session ? AREAS : areasOf(check.payload));

  // The record plus the two things a person reads: a sentence and why it
  // stopped. Both are derived from this row only; nothing is added to it.
  const shape = (r) => {
    const said = sentenceFor(r);
    return {
      id: r.id, area: r.vertical, tool: r.tool, action: r.action, recipient: r.recipient, channel: r.channel,
      preview_can_approve: !isPublicPreview(check.payload) || previewCanRun(r),
      words: r.words, created_at: r.created_at, expires_at: r.expires_at,
      status: r.status, decided_at: r.decided_at || null, decided_by: r.decided_by || null,
      decided_via: r.decided_via || null, decided_words: r.decided_words || null, claimed_by: r.claimed_by || null,
      sentence: said.sentence, why: said.why, why_on_page: said.why_on_page, detail: said.detail || null, expired: said.expired, page_required: said.page_required,
      outcome: outcomeFor(r),
    };
  };

  if (req.method === 'GET') {
    // Every approval this account owns, whatever key raised it. A key that names
    // one area still lists the others: the owner is one person, not one key.
    const rows = pendingForAccount(account, areas).map(shape);
    const decided = areas.flatMap((area) => recentDecided(area, 1).map(shape))
      .sort((a, b) => String(b.decided_at || '').localeCompare(String(a.decided_at || '')))
      .slice(0, 3);
    res.status(200).json({ account, areas, count: rows.length, approvals: rows, decided });
    return;
  }

  if (req.method !== 'POST') {
    res.setHeader('allow', 'GET, POST, OPTIONS');
    res.status(405).json({ error: 'METHOD_NOT_ALLOWED' });
    return;
  }

  const owner = await ownerForLicence(req, check.payload);
  if (!owner) { res.status(403).json(OWNER_REQUIRED); return; }
  const body = req.body && typeof req.body === 'object' ? req.body : {};
  const id = String(body.approval_id || '');
  const decision = String(body.decision || '');
  if (!id || !['approved', 'denied'].includes(decision)) {
    res.status(400).json({ error: 'BAD_REQUEST', message: 'Send approval_id and decision ("approved" or "denied").' });
    return;
  }
  const row = getApproval(id);
  const mine = row && (row.account ? row.account === account : areas.includes(row.vertical));
  if (!row || !mine) {
    res.status(404).json({ error: 'APPROVAL_NOT_FOUND', message: `No such approval in this account.` });
    return;
  }
  if (decision === 'approved' && isPublicPreview(check.payload) && !previewCanRun(row)) { res.status(403).json(PREVIEW_ONLY); return; }
  const result = decide(id, decision, { by: `owner:${owner.id}`, note: body.note || null });
  if (result.ok && decision === 'approved' && isPreviewSend(row)) {
    const { markUsed } = await import('../../src/shared/approval.mjs');
    const audit = await import('../../src/shared/audit.mjs');
    const summary = 'Preview approved. No message was sent.';
    result.approval = markUsed(id, { preview: true, sent: false, summary });
    result.preview = true;
    audit.record({ decision: audit.DECISION.EXECUTED, approval_id: id, vertical: row.vertical, tool: row.tool, caller: 'preview-page', summary });
  }
  res.status(result.ok ? 200 : 409).json({ ...result, decided_by: owner.id, area: row.vertical });
}, {
  // The book this route opens. A verified session names it; a licence key falls
  // through to the guard's own rule. Without this the route opened whatever book
  // the key in the browser named, even for a signed-in person.
  accountForRequest: async (req) => (await sessionBook(req))?.book || null,
});
