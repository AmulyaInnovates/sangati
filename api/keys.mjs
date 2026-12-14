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
import { verifyToken } from '../src/shared/licence-key.mjs';
import { claimOwner } from '../src/shared/key-owner.mjs';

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
        // The licence rows live under the signed-in person once their key is bound,
        // and under the licence account before that. Read both, so a key made in
        // either state is still in the list.
        const presentedKey = String(body.key || '').trim();
        let licenceAccount = null;
        if (presentedKey) { const v = verifyToken(presentedKey); if (v.ok) licenceAccount = v.payload.account; }
        const out = await withBook(() => {
          const keys = all('SELECT area, status, renews_at, token FROM licence_rows WHERE account = ? ORDER BY area', account)
            .map((r) => ({ area: r.area, status: r.status, renews_at: r.renews_at || null, kid: kidOfToken(r.token) }));
          const mine = listCredentials({ account });
          const theirs = licenceAccount && licenceAccount !== account ? listCredentials({ account: licenceAccount }) : [];
          const seen = new Set();
          const credentials = [...mine, ...theirs].filter((c) => (seen.has(c.id) ? false : (seen.add(c.id), true)))
            .sort((a, b) => String(b.created_at).localeCompare(String(a.created_at)));
          return { keys, credentials, revoked: revocationsInBook() };
        }, { account });
        res.status(200).json(out);
        return;
      }

      // The authority for a key action comes from the key the person is looking at,
      // not from a guess about how their session maps to a licence account: those
      // are different namespaces, and assuming they were the same is exactly what
      // made both buttons refuse a key that was plainly on the page. The key proves
      // its account by its signature, the session proves the person, and the pair is
      // bound the first time. After that only that person can act on it.
      let keyAccount = null;
      let kid = null;
      if (action === 'revoke' || action === 'rotate') {
        const presented = String(body.key || '').trim();
        if (!presented) {
          res.status(400).json({ error: 'KEY_REQUIRED', message: 'Send the key shown on the page. Nothing changed.' });
          return;
        }
        const verified = verifyToken(presented);
        if (!verified.ok) {
          res.status(403).json({ error: 'KEY_NOT_USABLE', message: `That key is not usable: ${verified.reason}. Nothing changed.` });
          return;
        }
        keyAccount = verified.payload.account;
        kid = verified.key_id;
        const claim = await withBook(() => claimOwner({ account: keyAccount, sub: account }), { account: keyAccount });
        if (!claim.ok) {
          res.status(403).json({ error: 'OWNER_MISMATCH', message: 'This key belongs to an account that is already bound to a different signed-in person, so nothing changed.' });
          return;
        }
      }

      // Making a key for this account, from the dashboard, by the person signed in.
      // The areas it carries are the rows this account already holds, so a new key
      // can never widen anything. The token is returned once and not written down.
      if (action === 'create') {
        // File it under the account that holds the rows: the signed-in person once
        // their key is bound, and the licence account only before that. The key on
        // the page is not consulted at all when the person's own book already holds
        // the areas, because a key that is bound to someone else must not be able to
        // block a person from making a credential for their own account.
        const presented = String(body.key || '').trim();
        let who = account;
        const held = await withBook(() => all('SELECT area FROM licence_rows WHERE account = ?', who), { account: who });
        if (!held.length && presented) {
          const verified = verifyToken(presented);
          if (verified.ok) {
            const claim = await withBook(() => claimOwner({ account: verified.payload.account, sub: account }), { account: verified.payload.account });
            if (!claim.ok) { res.status(403).json({ error: 'OWNER_MISMATCH', message: 'This key belongs to an account that is already bound to a different signed-in person, so nothing changed.' }); return; }
            who = verified.payload.account;
          }
        }
        const label = body.label ? String(body.label).slice(0, 60) : 'made on the dashboard';
        const made = await issueCredentialFor({ account: who, label });
        res.status(200).json({
          ok: true,
          credential: { id: made.id, token: made.token, prefix: made.prefix, label: made.label, created_at: made.created_at },
          note: 'This is shown once. Paste it where the app asks for a key. It carries only the areas this account already has, and it can be revoked here at any time.',
        });
        return;
      }

      if (action === 'revoke') {
        const rec = await revokeKey({ kid, account: keyAccount, reason: 'revoked from the dashboard' });
        res.status(200).json({
          ok: true, revoked: rec.kid, revoked_at: rec.revoked_at, registry: rec.registry || 'ok',
          note: 'Any app still using this key is refused on its next call. A ChatGPT or Claude connection that is already signed in is ended in that app, not here.',
        });
        return;
      }

      if (action === 'rotate') {
        // Rotate is revoke-then-issue, in that order: the old key stops first, so a
        // failure after the revoke leaves the account safer, not less safe.
        let revoked = null;
        let registry = 'ok';
        {
          const rec = await revokeKey({ kid, account: keyAccount, reason: 'replaced from the dashboard' });
          revoked = rec.kid;
          registry = rec.registry || 'ok';
        }
        const label = body.label ? String(body.label).slice(0, 60) : 'made on the dashboard';
        const made = await issueCredentialFor({ account: keyAccount, label });
        // The token is handed back once and never written down or logged.
        res.status(200).json({
          ok: true, revoked, registry,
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
