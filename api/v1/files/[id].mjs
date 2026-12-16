// GET /api/v1/files/<id> — the document itself. Two ways in, on purpose.
//
// ?t=<token> is the link a tool hands back: it names the file, the account
// and the minute it stops working, and it is signed with a secret only this
// deployment holds. That is the link a person can tap in a chat, because it needs
// nothing from them.
//
// Everything else is the gated link: it needs the licence key, and it serves a
// file only when that key's account is the account the file was made for. The page
// uses this one, so the page keeps its own key.
//
// A token that is expired, tampered with or for another file is answered with 410
// and one plain sentence: it is not the person's mistake to decode.

import '../../_env.mjs';
import { cors, guardRead, keyFrom } from '../../_remote.mjs';
import { verifyToken } from '../../../src/shared/licence-key.mjs';
import { getFile } from '../../../src/shared/file-store.mjs';
import { get } from '../../../src/shared/db.mjs';
import { isHealthEnvelope, openHealthDownload } from '../../../src/shared/health-download.mjs';
import { OWNER_REQUIRED, ownerForLicence } from '../../_owner.mjs';
import { verifyFileToken } from '../../../src/shared/signed-link.mjs';

// A person tapping a dead link in a browser should read a sentence, not JSON.
function wantsHtml(req) {
  return String(req.headers.accept || '').includes('text/html');
}

function sayPlain(res, req, status, sentence, extra = {}) {
  if (wantsHtml(req)) {
    res.setHeader('content-type', 'text/html; charset=utf-8');
    res.status(status).end(`<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Sangati</title><body style="margin:0;display:grid;place-items:center;min-height:100vh;background:#f6f3ea;color:#141414;font:16px/1.5 ui-sans-serif,system-ui,sans-serif"><p style="max-width:34rem;padding:2rem">${sentence}</p></body>`);
    return;
  }
  res.status(status).json({ error: extra.error || 'LINK_EXPIRED', message: sentence, ...(extra.reason ? { reason: extra.reason } : {}) });
}

const filedAsHealth = (id) => Boolean(get('SELECT 1 FROM hlt_records WHERE file_id = ? LIMIT 1', id));

function serve(res, file, asJson) {
  if (asJson) {
    res.status(200).json({
      id: file.id, name: file.name, mime: file.mime, byte_size: file.byte_size,
      created_at: file.created_at, bytes_base64: file.buffer.toString('base64'),
    });
    return;
  }
  res.setHeader('content-type', file.mime);
  res.setHeader('content-length', String(file.byte_size));
  res.setHeader('x-content-type-options', 'nosniff');
  const name = String(file.name).replace(/[^a-zA-Z0-9_. -]/g, '_') || 'document';
  res.setHeader('content-disposition', `${file.private_health ? 'attachment' : 'inline'}; filename="${name}"`);
  res.status(200).end(file.buffer);
}

// A read, so it never takes the write lease: a person clicking a file must not be
// told the book is busy.
export default guardRead(async (req, res) => {
  cors(res);
  res.setHeader('access-control-allow-headers', 'authorization, x-owner-session');
  if (req.method === 'OPTIONS') { res.status(204).end(); return; }
  const id = String(req.query.id || '');
  const asJson = String(req.query.format || '') === 'json';
  const token = String(req.query.t || '');

  // The keyless way: a signed, short-lived token for this one file.
  if (token) {
    const check = verifyFileToken(token, id);
    if (!check.ok) {
      sayPlain(res, req, 410, 'This link has expired or is not one we made. Ask for the document again and a fresh link comes back with it.', { reason: check.reason });
      return;
    }
    const file = await getFile(id, check.account);
    if (!file) { sayPlain(res, req, 404, 'That document is no longer here. Ask for it again and a fresh one will be made.', { error: 'DOCUMENT_NOT_FOUND' }); return; }
    const health = isHealthEnvelope(file) || filedAsHealth(id);
    if (health) { sayPlain(res, req, 403, OWNER_REQUIRED.message, OWNER_REQUIRED); return; }
    serve(res, file, asJson);
    return;
  }

  const key = keyFrom(req);
  if (!key) { res.status(401).json({ error: 'LICENCE_REQUIRED', message: 'Send the licence key as Authorization: Bearer <key> or ?key=<key>, or open the link a tool gave you.' }); return; }
  const check = verifyToken(key);
  if (!check.ok) { res.status(403).json({ error: 'LICENCE_INVALID', message: `That licence key is not usable: ${check.reason}.` }); return; }
  const account = check.payload.account;
  const file = await getFile(id, account);
  if (!file) { res.status(404).json({ error: 'DOCUMENT_NOT_FOUND', message: 'No such document on this licence.' }); return; }
  const health = isHealthEnvelope(file) || filedAsHealth(id);
  if (health) {
    const owner = !check.payload.demo && await ownerForLicence(req, check.payload);
    if (!owner) { sayPlain(res, req, 403, OWNER_REQUIRED.message, OWNER_REQUIRED); return; }
    try { serve(res, { ...openHealthDownload(file), private_health: true }, asJson); }
    catch { sayPlain(res, req, 503, 'The health file could not be opened. Nothing was downloaded.', { error: 'HEALTH_FILE_UNAVAILABLE' }); }
    return;
  }
  serve(res, file, asJson);
}, { accountForRequest: (req) => {
  const check = verifyFileToken(req.query.t, req.query.id);
  return check.ok ? check.account : null;
} });
