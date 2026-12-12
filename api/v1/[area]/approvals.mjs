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
import { verifySession } from '../../_clerk.mjs';
import { pending, decide, getApproval, recentDecided } from '../../../src/shared/approval.mjs';
import { sentenceFor } from '../../../src/shared/approval-sentence.mjs';

async function ownerFrom(req) {
  const raw = String(req.headers['x-owner-session'] || '');
  const token = raw.trim();
  if (!token) return { ok: false, message: 'The owner has to be signed in: send the Clerk session token as x-owner-session.' };
  try {
    const who = await verifySession(token);
    if (!who || !who.ok || !who.sub) return { ok: false, message: `That session did not verify: ${who && who.reason}` };
    return { ok: true, owner: { id: who.sub, email: (who.claims && who.claims.email) || null } };
  } catch (err) {
    return { ok: false, message: `That session did not verify: ${err.message}` };
  }
}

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
  const owner = await ownerFrom(req);
  if (!owner.ok) { res.status(403).json({ error: 'OWNER_SESSION_REQUIRED', message: owner.message }); return; }
  const body = req.body && typeof req.body === 'object' ? req.body : {};
  const id = String(body.approval_id || '');
  const decision = String(body.decision || '');
  if (!id || !['approved', 'denied'].includes(decision)) {
    res.status(400).json({ error: 'BAD_REQUEST', message: 'Send approval_id and decision ("approved" or "denied").' });
    return;
  }
  const row = getApproval(id);
  if (!row || row.vertical !== vertical.id) {
    res.status(404).json({ error: 'APPROVAL_NOT_FOUND', message: `No approval ${id} in ${area}.` });
    return;
  }
  const result = decide(id, decision, { by: `owner:${owner.owner.email || owner.owner.id}`, note: body.note || null });
  res.status(result.ok ? 200 : 409).json({ ...result, decided_by: owner.owner.email || owner.owner.id, area });
});
