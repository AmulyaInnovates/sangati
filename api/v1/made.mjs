// GET/POST /api/v1/made — what the agent did without asking, and the undo.
//
// Tier 1 asks nothing, so this list is the whole of the owner's control over it.
// Listing needs only the licence key; the undo needs the signed-in owner as well,
// because it deletes a file.
//
// A row that names a stored file is not marked undone unless the file is really
// gone. A failed delete comes back as a failure and changes nothing.

import '../_env.mjs';
import { cors, guard, keyFrom, ready, limited } from '../_remote.mjs';
import { verifyToken, areasOf } from '../../src/shared/licence-key.mjs';
import { refreshRevocations } from '../../src/shared/revocations.mjs';
import { listFor } from '../../src/shared/licence.mjs';
import { OWNER_REQUIRED, ownerForLicence } from '../_owner.mjs';
import { listMade, madeById, undoMade } from '../../src/shared/made.mjs';
import { fileLink } from '../../src/shared/signed-link.mjs';

const areaName = (id) => String(id || '').replace(/^./, (c) => c.toUpperCase());

// What it made, in the owner's words. The tool and op names stay for the agent;
// this line is for the person reading the list.
const NOUN = {
  make_statement: 'A statement of what is outstanding',
  make_receipt: 'A receipt',
  make_invoice: 'An invoice',
  make_quote: 'A quotation',
  make_deck: 'A review deck',
  make_challan: 'A delivery challan',
  make_visit_summary: 'A visit summary',
  make_prescription_sheet: 'A medicine sheet',
  make_claim_pack: 'A claim pack',
  make_week_plan: 'A week plan',
  make_week_review: 'A week review',
  make_notice_sheet: 'A notice sheet',
  make_warranty_sheet: 'A warranty sheet',
  make_question_paper: 'A question paper',
  make_answer_key: 'An answer key',
  make_marksheet: 'A marksheet',
  make_revision_sheet: 'A revision sheet',
  make_gst_summary: 'A GST summary sheet',
  make_ageing_sheet: 'An ageing sheet',
  make_document: 'A document',
};
function said(row) {
  const named = NOUN[row.action];
  if (named) return `${named}, made and filed`;
  const what = row.title || row.name || 'a document';
  return `Made ${what}`;
}

export default guard(async (req, res) => {
  cors(res);
  res.setHeader('access-control-allow-headers', 'authorization, content-type, x-owner-session');
  if (req.method === 'OPTIONS') { res.status(204).end(); return; }
  if (await limited(req, res, keyFrom(req))) return;

  const key = keyFrom(req);
  if (!key) { res.status(401).json({ error: 'LICENCE_REQUIRED', message: 'Send the licence key as "Authorization: Bearer <key>".' }); return; }
  await refreshRevocations();
  const check = verifyToken(key);
  if (!check.ok) { res.status(403).json({ error: 'LICENCE_INVALID', message: `That licence key is not usable: ${check.reason}.` }); return; }
  await ready();
  const account = check.payload.account;
  const areas = [...new Set([...areasOf(check.payload), ...listFor(account).filter((r) => r.status === 'active').map((r) => r.area)])];

  if (req.method === 'GET') {
    const rows = areas
      .flatMap((area) => listMade({ vertical: area, limit: 100 }))
      .sort((a, b) => String(b.made_at).localeCompare(String(a.made_at)))
      .slice(0, 100)
      .map((r) => ({
        id: r.id, area: r.vertical, area_name: areaName(r.vertical), tool: r.tool, action: r.action,
        name: r.name, title: r.title, detail: r.detail || null, made_at: r.made_at, undone_at: r.undone_at,
        file_id: r.file_id || null, mime: r.mime || null, byte_size: r.byte_size || null,
        link: r.file_id && !r.undone_at ? fileLink({ id: r.file_id, account }).link : null,
        said: said(r),
      }));
    res.status(200).json({ account, areas, count: rows.length, made: rows });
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
  const id = String(body.made_id || '');
  if (!id) { res.status(400).json({ error: 'BAD_REQUEST', message: 'Send made_id.' }); return; }
  const row = madeById(id);
  if (!row || !areas.includes(row.vertical) || (row.account && row.account !== account)) {
    res.status(404).json({ error: 'MADE_NOT_FOUND', message: `No made document ${id} in this account.` });
    return;
  }
  const out = await undoMade(id, { account });
  res.status(out.ok ? 200 : 409).json({ ...out, undone_by: owner.id });
});
