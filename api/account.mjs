// The deployed account endpoint. One job: turn a licence key into what the page
// shows. No database, no session, no secret: the key is verified with the public
// half only, so this function cannot mint or extend a licence.
//
// Local use goes through the same builder in src/shared/account-payload.mjs.

import { accountPayload } from '../src/shared/account-payload.mjs';

export default function handler(req, res) {
  if (req.method !== 'GET') { res.status(405).json({ error: 'method not allowed' }); return; }
  const url = new URL(req.url, 'https://' + (req.headers.host || 'localhost'));
  const key = url.searchParams.get('key') || '';
  res.setHeader('cache-control', 'no-store');
  res.status(200).json(accountPayload(key));
}
