// The owner's own key controls: see what this account holds, call a key back,
// and make a replacement credential.
//
// Who is asking comes only from a Clerk session token in the Authorization
// header, verified against Clerk's published keys. The subject is the account.
// A key id or an account name in the body is never trusted: it is checked
// against this account's own rows before anything is revoked.
//
// Two different things live here and the page keeps them apart:
//   - a licence key, which apps paste in. Revoking one stops it on the next call.
//   - a signed-in MCP connection, which is a session in ChatGPT or Claude.
//     Nothing here can end that session; it ends in that app, or when the
//     account's entitlement lapses.
import './_env.mjs';
import { cors, limited, ready, tooBig } from './_remote.mjs';
import { verifySession } from './_clerk.mjs';
import { withBook } from '../src/shared/book-store.mjs';
import { all } from '../src/shared/db.mjs';
import { keyIdOf, revokeKey, revocationsInBook } from '../src/shared/revocations.mjs';
import { issueCredentialFor, revokeCredentialEverywhere, listCredentials } from '../src/shared/api-credentials.mjs';

const kidOfToken = (token) => {
  const parts = String(token || '').split('.');
  return parts.length === 3 && parts[0] === 'sgl1' ? keyIdOf(parts[1]) : null;
};

function bearer(req) {
  const m = /^Bearer\s+([^\s]+)$/i.exec(String(req.headers.authorization || ''));
  return m ? m[1] : null;
}

export function makeKeysHandler({ verify = verifySession } = {}) {
  return async function keysHandler(req, res) {
    cors(res);
    if (req.method === 'OPTIONS') { res.status(204).end(); return; }
    if (tooBig(req, res)) return;
    if (req.method !== 'POST') {
      res.setHeader('allow', 'POST, OPTIONS');
      res.status(405).json({ error: 'METHOD_NOT_ALLOWED', message: 'This endpoint answers POST.' });
      return;
    }
    const token = bearer(req);
    const check = token ? await verify(token) : { ok: false, reason: 'no token' };
    if (!check || !check.ok || !check.sub) {
      res.setHeader('www-authenticate', 'Bearer');
      res.status(401).json({ error: 'AUTH_REQUIRED', message: 'Sign in to Sangati to manage keys. Nothing changed.' });
      return;
    }
    const account = String(check.sub);
    if (await limited(req, res, account)) return;

    const body = req.body && typeof req.body === 'object' ? req.body : {};
    const action = String(body.action || 'status');

    try {
      await ready();

      if (action === 'status') {
        const out = await withBook(() => ({
          keys: all('SELECT area, status, renews_at, token FROM licence_rows WHERE account = ? ORDER BY area', account)
            .map((r) => ({ area: r.area, status: r.status, renews_at: r.renews_at || null, kid: kidOfToken(r.token) })),
          credentials: listCredentials({ account }),
          revoked: revocationsInBook(),
        }), { account });
        res.status(200).json(out);
        return;
      }

      // Which keys are this account's, by the id of the key itself. A kid that is
      // not in these rows is refused by name, so one account cannot call back
      // another account's key.
      const ownedKids = async () => withBook(
        () => all('SELECT token FROM licence_rows WHERE account = ?', account).map((r) => kidOfToken(r.token)).filter(Boolean),
        { account },
      );

      if (action === 'revoke') {
        const kid = String(body.kid || '').trim();
        if (!kid) { res.status(400).json({ error: 'BAD_REQUEST', message: 'Send the key id (kid) to revoke. Nothing changed.' }); return; }
        if (!(await ownedKids()).includes(kid)) {
          res.status(403).json({ error: 'NOT_YOUR_KEY', message: 'That key is not on this account, so nothing was revoked.' });
          return;
        }
        const rec = await revokeKey({ kid, account, reason: 'revoked from the dashboard' });
        res.status(200).json({
          ok: true, revoked: rec.kid, revoked_at: rec.revoked_at, registry: rec.registry || 'ok',
          note: 'Any app still using this key is refused on its next call. A ChatGPT or Claude connection that is already signed in is ended in that app, not here.',
        });
        return;
      }

      if (action === 'rotate') {
        // Rotate is revoke-then-issue, in that order: the old key stops first, so a
        // failure after the revoke leaves the account safer, not less safe.
        const kid = String(body.kid || '').trim();
        let revoked = null;
      let registry = 'ok';
        if (kid) {
          if (!(await ownedKids()).includes(kid)) {
            res.status(403).json({ error: 'NOT_YOUR_KEY', message: 'That key is not on this account, so nothing was rotated.' });
            return;
          }
          const rec = await revokeKey({ kid, account, reason: 'replaced from the dashboard' });
          revoked = rec.kid;
        }
        const label = body.label ? String(body.label).slice(0, 60) : 'made on the dashboard';
        const made = await issueCredentialFor({ account, label });
        // The token is handed back once and never written down or logged.
        res.status(200).json({
          ok: true, revoked,
          credential: { id: made.id, token: made.token, label: made.label, created_at: made.created_at },
          note: 'This is shown once. Paste it where the app asks for a key. It carries only the areas this account already has, and it can be revoked here at any time.',
        });
        return;
      }

      if (action === 'revoke-credential') {
        const id = String(body.id || '').trim();
        if (!id) { res.status(400).json({ error: 'BAD_REQUEST', message: 'Send the credential id to revoke. Nothing changed.' }); return; }
        const out = await revokeCredentialEverywhere({ id, account });
        if (!out.ok) { res.status(403).json({ error: 'NOT_YOUR_CREDENTIAL', message: out.reason || 'That credential is not on this account.' }); return; }
        res.status(200).json({ ok: true, revoked: out.id, revoked_at: out.revoked_at });
        return;
      }

      res.status(400).json({ error: 'UNKNOWN_ACTION', message: `No action "${action}". Try status, revoke, rotate or revoke-credential.` });
    } catch (err) {
      if (!res.headersSent) res.status(500).json({ error: 'KEYS_FAILED', message: String((err && err.message) || err).slice(0, 200) });
    }
  };
}

export default makeKeysHandler();
