import { isPublicPreview, isPreviewSend, previewCanRun, PREVIEW_ONLY } from '../../../src/shared/public-preview.mjs';
// The owner's half of the gate, for the hosted surface.
//
// An A tool stops with APPROVAL_REQUIRED and nothing an agent holds can say yes:
// gate:owner is never granted to a connection. The yes comes from the person,
// signed in to their own dashboard, and this endpoint is where that tap lands.
//
// Two proofs are required, and they are deliberately different things:
//   the licence key   this book is the one being approved (agent side)
//   a Clerk session   a real signed-in person is doing it (owner side)
// The licence key alone is refused, which is what keeps an agent from approving
// its own request.

import '../../_env.mjs';
import { authorise, cors, guard, ready, verticalFor } from '../../_remote.mjs';
import { OWNER_REQUIRED, ownerForLicence } from '../../_owner.mjs';
import { pending, decide, getApproval, recentDecided } from '../../../src/shared/approval.mjs';
import { sentenceFor } from '../../../src/shared/approval-sentence.mjs';

export default guard(async (req, res) => {
  cors(res);
  res.setHeader('access-control-allow-headers', 'authorization, content-type, x-owner-session, mcp-protocol-version, mcp-session-id');
  if (req.method === 'OPTIONS') { res.status(204).end(); return; }
  const area = String(req.query.area || '');
  const auth = await authorise(req, area);
  if (!auth.ok) { res.status(auth.status).json(auth.body); return; }
  await ready();
  const vertical = verticalFor(area);

  // Listing is the agent's side: gate:read is granted to a connection.
  if (req.method === 'GET') {
    // The flag comes from the same function the gate decides with, so a list can
    // never tell an agent it may approve something the gate will refuse.
    const shape = (r) => {
      const said = sentenceFor(r);
      return {
        id: r.id, tool: r.tool, action: r.action, recipient: r.recipient, channel: r.channel,
        preview_can_approve: !isPublicPreview(auth.payload) || previewCanRun(r),
      words: r.words, created_at: r.created_at, expires_at: r.expires_at,
        status: r.status, decided_at: r.decided_at || null, decided_by: r.decided_by || null,
        sentence: said.sentence, why: said.why, why_on_page: said.why_on_page, page_required: said.page_required,
      };
    };
    const rows = pending(vertical.id).map(shape);
    // Just the last answer, so the page reads as one waiting and one done.
    const decided = recentDecided(vertical.id, 1).map(shape);
    res.status(200).json({ area, count: rows.length, approvals: rows, decided });
    return;
  }

  if (req.method !== 'POST') {
    res.setHeader('allow', 'GET, POST, OPTIONS');
    res.status(405).json({ error: 'METHOD_NOT_ALLOWED' });
    return;
  }

  // Deciding is the owner's side.
  const owner = await ownerForLicence(req, auth.payload);
  if (!owner) { res.status(403).json(OWNER_REQUIRED); return; }
  const body = req.body && typeof req.body === 'object' ? req.body : {};
  const id = String(body.approval_id || '');
  const decision = String(body.decision || '');
  if (!id || !['approved', 'denied'].includes(decision)) {
    res.status(400).json({ error: 'BAD_REQUEST', message: 'Send approval_id and decision ("approved" or "denied").' });
    return;
  }
  const row = getApproval(id);
  if (!row || row.vertical !== vertical.id || (row.account && row.account !== auth.account)) {
    res.status(404).json({ error: 'APPROVAL_NOT_FOUND', message: `No such approval in this area.` });
    return;
  }
  if (decision === 'approved' && isPublicPreview(auth.payload) && !previewCanRun(row)) { res.status(403).json(PREVIEW_ONLY); return; }
  const result = decide(id, decision, { by: `owner:${owner.id}`, note: body.note || null });
  if (result.ok && decision === 'approved' && isPreviewSend(row)) {
    const { markUsed } = await import('../../../src/shared/approval.mjs');
    const audit = await import('../../../src/shared/audit.mjs');
    const summary = 'Preview approved. No message was sent.';
    result.approval = markUsed(id, { preview: true, sent: false, summary });
    result.preview = true;
    audit.record({ decision: audit.DECISION.EXECUTED, approval_id: id, vertical: row.vertical, tool: row.tool, caller: 'preview-page', summary });
  }
  res.status(result.ok ? 200 : 409).json({ ...result, decided_by: owner.id, area });
});
