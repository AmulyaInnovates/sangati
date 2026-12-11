// The deployed account endpoint. Two jobs, in this order: work out who is
// asking, then turn a licence key into what the page shows.
//
// Who is asking comes only from the Authorization header, and only after the
// Clerk session token in it verifies against Clerk's published keys. A user id
// written in the query string, the body or the page is ignored completely.
//
// The licence key is checked with the public half only, so this function cannot
// mint or extend a licence. No database, no session store, no secret key.

import { accountPayload } from '../src/shared/account-payload.mjs';
import { verifySession } from './_clerk.mjs';

export default async function handler(req, res) {
  if (req.method !== 'GET') { res.status(405).json({ error: 'method not allowed' }); return; }
  const url = new URL(req.url, 'https://' + (req.headers.host || 'localhost'));
  const key = url.searchParams.get('key') || '';

  let user = null;
  const header = req.headers.authorization || req.headers.Authorization || '';
  const token = /^Bearer\s+(.+)$/i.exec(String(header));
  if (token) {
    const session = await verifySession(token[1]);
    if (session.ok) user = { id: session.sub, email: null };
  }

  res.setHeader('cache-control', 'no-store');
  res.status(200).json(accountPayload(key, { user }));
}
