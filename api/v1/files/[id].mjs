// GET /api/v1/files/<id> — the document itself.
//
// The link a tool hands back is not a public URL. This endpoint needs the licence
// key, and it serves a file only when that key's account is the account the file
// was made for, so a link pasted into a chat is useless without the key.

import '../../_env.mjs';
import { cors, guard, keyFrom } from '../../_remote.mjs';
import { verifyToken } from '../../../src/shared/licence-key.mjs';
import { getFile } from '../../../src/shared/file-store.mjs';

export default guard(async (req, res) => {
  cors(res);
  if (req.method === 'OPTIONS') { res.status(204).end(); return; }
  const key = keyFrom(req);
  if (!key) { res.status(401).json({ error: 'LICENCE_REQUIRED', message: 'Send the licence key as Authorization: Bearer <key> or ?key=<key>.' }); return; }
  const check = verifyToken(key);
  if (!check.ok) { res.status(403).json({ error: 'LICENCE_INVALID', message: `That licence key is not usable: ${check.reason}.` }); return; }
  const account = check.payload.account || 'buyer';
  const file = await getFile(String(req.query.id || ''), account);
  if (!file) { res.status(404).json({ error: 'DOCUMENT_NOT_FOUND', message: 'No such document on this licence.' }); return; }
  // The default answer is the file itself, so a link downloads. ?format=json gives
  // the same bytes as base64 for anything that would rather not handle a stream.
  if (String(req.query.format || '') === 'json') {
    res.status(200).json({
      id: file.id, name: file.name, mime: file.mime, byte_size: file.byte_size,
      created_at: file.created_at, bytes_base64: file.buffer.toString('base64'),
    });
    return;
  }
  res.setHeader('content-type', file.mime);
  res.setHeader('content-length', String(file.byte_size));
  res.setHeader('content-disposition', `inline; filename="${file.name}"`);
  res.status(200).end(file.buffer);
});
