// POST /api/v1/files/upload — a file comes in from the buyer's agent.
//
// The tool surface runs on this deployment, so a path on the buyer's laptop is
// not a path it can open. The agent sends the bytes here first, with the same
// licence key it uses for every other call, and gets back an id. Every file tool
// accepts that id where it accepts a path: the everyday file jobs, the health
// record and the document filer.
//
// The body is JSON with the file as base64, because that is what a model can send
// through any host:
//
//   {"name": "lease.pdf", "mime": "application/pdf", "data_base64": "JVBERi0..."}
//
// The bytes are kept in the same store the made documents live in, under the
// licence's own account, so a download link works the same way and another
// account's id never resolves. Nothing is filed into the book and nothing is
// read back to anyone but this account: an upload is a place to put a file, not
// an action on the owner's records.

import '../../_env.mjs';
import { cors, guard, keyFrom, ready, limited } from '../../_remote.mjs';
import { verifyToken } from '../../../src/shared/licence-key.mjs';
import { putFile, filesAvailable } from '../../../src/shared/file-store.mjs';
import { fileLink } from '../../../src/shared/signed-link.mjs';

// A body bigger than this is a file that should be split, not an arguments
// object. The argument routes keep their much smaller limit.
export const MAX_UPLOAD_BYTES = 4 * 1024 * 1024;

const BAD = (res, status, code, message) => res.status(status).json({ error: code, message });

export default guard(async (req, res) => {
  cors(res);
  if (req.method === 'OPTIONS') { res.status(204).end(); return; }
  if (await limited(req, res, keyFrom(req))) return;
  if (req.method !== 'POST') {
    res.setHeader('allow', 'POST, OPTIONS');
    BAD(res, 405, 'METHOD_NOT_ALLOWED', 'Send the file with POST and a JSON body: {"name": "lease.pdf", "data_base64": "..."}.');
    return;
  }
  const given = Number(req.headers['content-length'] || 0);
  if (given && given > MAX_UPLOAD_BYTES) {
    BAD(res, 413, 'BODY_TOO_LARGE', `That body is ${given} bytes. An upload can be up to ${MAX_UPLOAD_BYTES}. Nothing was kept.`);
    return;
  }
  const key = keyFrom(req);
  if (!key) {
    BAD(res, 401, 'LICENCE_REQUIRED', 'Send the licence key as "Authorization: Bearer <key>". An upload is kept under the licence that sent it.');
    return;
  }
  const check = verifyToken(key);
  if (!check.ok) {
    BAD(res, 403, 'LICENCE_INVALID', `That licence key is not usable: ${check.reason}. Nothing was kept.`);
    return;
  }
  // The book this upload belongs to has to be the one the area tools will look
  // in, or an upload can never be used: the tools resolved the demo key to the
  // demo book while this file was filed under the licence's own account, and
  // every tool then answered "no uploaded file is in this account".
  const { keyBookAccount } = await import('../../../src/shared/account-payload.mjs');
  const account = keyBookAccount(check.payload);
  if (!filesAvailable()) {
    BAD(res, 503, 'NO_FILE_STORE', 'This deployment has no file store configured, so there is nowhere to keep an uploaded file. Nothing was kept.');
    return;
  }
  const body = req.body && typeof req.body === 'object' ? req.body : null;
  const name = String((body && (body.name || body.filename)) || '').trim();
  const encoded = String((body && (body.data_base64 || body.base64 || body.data)) || '').replace(/^data:[^,]*,/, '').trim();
  if (!name) {
    BAD(res, 400, 'NAME_REQUIRED', 'An upload needs the file\'s name, so the tools can say which file they are working on: {"name": "lease.pdf", "data_base64": "..."}. Nothing was kept.');
    return;
  }
  if (!encoded) {
    BAD(res, 400, 'NO_BYTES', 'An upload needs the file itself as base64 in "data_base64". Nothing was kept.');
    return;
  }
  let bytes;
  try { bytes = Buffer.from(encoded, 'base64'); } catch (err) {
    BAD(res, 400, 'BAD_BASE64', `The file did not decode as base64: ${err.message}. Nothing was kept.`);
    return;
  }
  if (!bytes.length) {
    BAD(res, 400, 'NO_BYTES', 'The file decoded to nothing. Nothing was kept.');
    return;
  }
  if (bytes.length > MAX_UPLOAD_BYTES) {
    BAD(res, 413, 'BODY_TOO_LARGE', `The file is ${bytes.length} bytes. An upload can be up to ${MAX_UPLOAD_BYTES}. Nothing was kept.`);
    return;
  }
  await ready();
  const kept = await putFile({
    account,
    name: name.replace(/[^\w.\- ]+/g, '-').slice(0, 120) || 'file',
    mime: String((body && body.mime) || 'application/octet-stream'),
    bytes,
  });
  res.status(200).json({
    ...kept,
    account,
    ...fileLink({ id: kept.id, account }),
    how_to_use: 'Pass this id wherever a tool takes a path: {"paths": ["' + kept.id + '"]} or {"path": "' + kept.id + '"}.',
  });
});
