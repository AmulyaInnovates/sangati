// The four HTTP answers that make Sangati its own authorization server:
// the metadata document, registration, the consent page, and the token exchange.
// Each is a plain function of (request, response, deps) so a test can drive it
// without a server and without a real client.

import { randomUUID } from 'node:crypto';
import {
  MAX_CLIENTS, SCOPE, makeStore, s256, validAuthorize, validClientMetadata,
} from '../shared/oauth-server.mjs';

const asBase = (resource) => String(resource || '').replace(/\/api\/mcp-account\/?$/, '').replace(/\/$/, '');

export function authorizationServerDocument(resource) {
  const base = asBase(resource);
  return {
    issuer: base,
    authorization_endpoint: `${base}/oauth/authorize`,
    token_endpoint: `${base}/oauth/token`,
    registration_endpoint: `${base}/oauth/register`,
    response_types_supported: ['code'],
    grant_types_supported: ['authorization_code', 'refresh_token'],
    code_challenge_methods_supported: ['S256'],
    token_endpoint_auth_methods_supported: ['none'],
    scopes_supported: [SCOPE],
  };
}

function body(req) {
  const b = req.body;
  if (b && typeof b === 'object') return b;
  if (typeof b === 'string' && b.length) {
    try { return JSON.parse(b); } catch { return Object.fromEntries(new URLSearchParams(b)); }
  }
  return {};
}

const query = (req) => {
  const url = new URL(req.url || '/', 'https://placeholder.invalid');
  return Object.fromEntries(url.searchParams);
};

// Where a refusal goes when the redirect itself is not trusted: nowhere but this
// page. A redirect_uri that failed validation must never receive a redirect,
// because that is how an open redirector is built.
function refusePage(res, message) {
  res.setHeader('content-type', 'text/html; charset=utf-8');
  res.status(400).send(`<!DOCTYPE html><html><head><meta charset="UTF-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Sign-in could not start</title></head><body style="font-family:system-ui;background:#F2EDE3;color:#141210;padding:2rem;max-width:34rem;margin:0 auto"><h1 style="font-size:1.4rem">Sign-in could not start</h1><p>${String(message).replace(/[<>&"]/g, '')}</p><p>Nothing was granted. You can close this window.</p></body></html>`);
}

export function makeOAuthRoutes({ resource, store, verifySession, now = () => Date.now() }) {
  const ready = () => store || null;

  return {
    async metadata(req, res) {
      const doc = authorizationServerDocument(resource());
      res.setHeader('cache-control', 'public, max-age=300');
      res.setHeader('content-type', 'application/json');
      res.status(200).json(doc);
    },

    async register(req, res) {
      if (req.method !== 'POST') { res.status(405).json({ error: 'method_not_allowed' }); return; }
      const meta = validClientMetadata(body(req));
      if (!meta.ok) { res.status(400).json({ error: 'invalid_client_metadata', error_description: meta.reason }); return; }
      const s = ready();
      if (s.countClients() >= MAX_CLIENTS) {
        res.status(429).json({ error: 'registration_closed', error_description: 'this server has reached its client cap' });
        return;
      }
      const clientId = randomUUID();
      s.addClient({ clientId, clientName: meta.clientName, redirectUris: meta.redirectUris });
      res.status(201).json({
        client_id: clientId,
        client_name: meta.clientName,
        redirect_uris: meta.redirectUris,
        grant_types: ['authorization_code', 'refresh_token'],
        response_types: ['code'],
        token_endpoint_auth_method: 'none',
        scope: SCOPE,
      });
    },

    // GET renders the consent page; POST is the person pressing Allow. The page
    // carries the request in hidden fields and adds a Clerk session token, which
    // is verified here before any code is made.
    async authorize(req, res) {
      const q = { ...query(req), ...(req.method === 'POST' ? body(req) : {}) };
      const shape = validAuthorize(q);
      if (!shape.ok) { refusePage(res, shape.reason); return; }
      const s = ready();
      const client = s.findClient(q.client_id);
      if (!client) { refusePage(res, 'that client is not registered here'); return; }
      if (!client.redirectUris.includes(String(q.redirect_uri))) { refusePage(res, 'that redirect address is not one this client registered'); return; }

      if (req.method === 'POST') {
        if (String(q.approve || '') !== '1') {
          const back = new URL(String(q.redirect_uri));
          back.searchParams.set('error', 'access_denied');
          if (q.state) back.searchParams.set('state', String(q.state));
          res.setHeader('cache-control', 'no-store');
          res.redirect(303, back.toString());
          return;
        }
        const session = await verifySession(String(q.clerk_token || ''));
        if (!session || !session.ok || !session.sub) {
          refusePage(res, 'that sign-in could not be verified, so no access was granted');
          return;
        }
        const code = 'sg_oc_' + randomUUID().replace(/-/g, '');
        s.addCode({ code, clientId: client.clientId, userId: session.sub, redirectUri: String(q.redirect_uri), challenge: shape.challenge });
        const back = new URL(String(q.redirect_uri));
        back.searchParams.set('code', code);
        if (q.state) back.searchParams.set('state', String(q.state));
        res.setHeader('cache-control', 'no-store');
        res.redirect(303, back.toString());
        return;
      }

      const hidden = ['client_id', 'redirect_uri', 'response_type', 'code_challenge', 'code_challenge_method', 'state', 'resource']
        .filter((k) => q[k] !== undefined && q[k] !== '')
        .map((k) => `<input type="hidden" name="${k}" value="${String(q[k]).replace(/[<>&"]/g, '')}">`).join('');
      res.setHeader('cache-control', 'no-store');
      res.setHeader('content-type', 'text/html; charset=utf-8');
      res.status(200).send(`<!DOCTYPE html><html lang="en"><head><meta charset="UTF-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>Connect ${client.clientName.replace(/[<>&"]/g, '')} to Sangati</title>
<style>body{margin:0;background:#F2EDE3;color:#141210;font-family:system-ui,-apple-system,"Segoe UI",sans-serif}
main{max-width:32rem;margin:0 auto;padding:2.5rem 1.25rem}
h1{font-size:1.5rem;letter-spacing:-.02em;margin:0 0 .5rem}
p{color:#6E665C;line-height:1.55;margin:0 0 1rem}
ul{color:#6E665C;line-height:1.6;margin:0 0 1.5rem;padding-left:1.1rem}
button{min-height:44px;padding:.7rem 1.1rem;border-radius:.5rem;font:inherit;cursor:pointer}
.allow{background:#141210;color:#F2EDE3;border:1px solid #141210}
.refuse{background:transparent;color:#141210;border:1px solid rgba(20,18,16,.42);margin-left:.6rem}
.who{font-size:.85rem;color:#6E665C;margin-top:1.5rem}
[hidden]{display:none}</style></head><body><main>
<h1>Connect ${client.clientName.replace(/[<>&"]/g, '')} to Sangati?</h1>
<p>It will be able to read and write the areas in force on your account, and it will ask you again before anything leaves your book or moves money.</p>
<ul><li>Your areas and the tools inside them</li><li>Documents and files you have stored</li></ul>
<form method="POST" action="/oauth/authorize">
${hidden}
<input type="hidden" name="approve" value="1">
<input type="hidden" name="clerk_token" id="clerk_token" value="">
<button class="allow" id="allow" type="submit" disabled>Allow</button>
<button class="refuse" id="refuse" type="button">Refuse</button>
</form>
<p class="who" id="who">Checking whether you are signed in…</p>
</main>
<script src="/vendor/clerk.bundle.js" async></script>
<script>
(function () {
  var PK_PROD = 'pk_live_Y2xlcmsuYWxwaGEtZm9yZ2UuZGV2JA';
  var PK_DEV = 'pk_test_YW11c2luZy13YXNwLTI5NDguY2xlcmsuYWNjb3VudHMuZGV2JA';
  var key = /(^|\\.)alpha-forge\\.dev$/i.test(location.hostname) ? PK_PROD : PK_DEV;
  var who = document.getElementById('who');
  var allow = document.getElementById('allow');
  var tok = document.getElementById('clerk_token');
  document.getElementById('refuse').addEventListener('click', function () {
    var f = document.createElement('form');
    f.method = 'POST'; f.action = '/oauth/authorize';
    var fields = { approve: '0', client_id: ${JSON.stringify(String(q.client_id))}, redirect_uri: ${JSON.stringify(String(q.redirect_uri))}, response_type: 'code', code_challenge: ${JSON.stringify(String(q.code_challenge))}, code_challenge_method: 'S256', state: ${JSON.stringify(String(q.state || ''))} };
    for (var k in fields) { var i = document.createElement('input'); i.type = 'hidden'; i.name = k; i.value = fields[k]; f.appendChild(i); }
    document.body.appendChild(f); f.submit();
  });
  function load() {
    if (!window.SangatiClerk) { setTimeout(load, 120); return; }
    window.SangatiClerk(key).then(function (clerk) {
      if (!clerk || !clerk.user) {
        who.innerHTML = 'You are not signed in. <a href="/account">Sign in to Sangati first</a>, then come back to this link.';
        return;
      }
      var mail = (clerk.user.primaryEmailAddress && clerk.user.primaryEmailAddress.emailAddress) || clerk.user.id;
      who.textContent = 'Signed in as ' + mail;
      clerk.session.getToken().then(function (t) { tok.value = t || ''; allow.disabled = !t; });
    }).catch(function () { who.textContent = 'Sign-in could not load. Nothing has been granted.'; });
  }
  load();
})();
</script></body></html>`);
    },

    async token(req, res) {
      if (req.method !== 'POST') { res.status(405).json({ error: 'method_not_allowed' }); return; }
      res.setHeader('cache-control', 'no-store');
      const b = body(req);
      const s = ready();
      const clientId = String(b.client_id || '');
      if (!clientId) { res.status(400).json({ error: 'invalid_request', error_description: 'client_id is required' }); return; }

      if (b.grant_type === 'authorization_code') {
        const checked = s.checkCode(String(b.code || ''));
        if (!checked.ok) { res.status(400).json({ error: 'invalid_grant', error_description: checked.reason }); return; }
        const row = checked.row;
        if (row.client_id !== clientId) { res.status(400).json({ error: 'invalid_grant', error_description: 'code belongs to another client' }); return; }
        // Exact match against the value recorded at authorize: a different string
        // is a different destination, however similar it looks.
        if (row.redirect_uri !== String(b.redirect_uri || '')) { res.status(400).json({ error: 'invalid_grant', error_description: 'redirect_uri does not match the one used at authorize' }); return; }
        if (s256(String(b.code_verifier || '')) !== row.code_challenge) { res.status(400).json({ error: 'invalid_grant', error_description: 'PKCE verification failed' }); return; }
        // Everything checks out, so spend it. A code that two requests race on
        // only produces one token, because the spend is a conditional write.
        if (!s.spendCode(String(b.code || ''))) { res.status(400).json({ error: 'invalid_grant', error_description: 'code already used' }); return; }
        const issued = s.issue({ userId: row.user_id, clientId });
        res.status(200).json({ access_token: issued.access, token_type: 'Bearer', expires_in: issued.expiresIn, refresh_token: issued.refresh, scope: SCOPE });
        return;
      }

      if (b.grant_type === 'refresh_token') {
        const out = s.rotateRefresh(String(b.refresh_token || ''), clientId);
        if (!out.ok) { res.status(400).json({ error: 'invalid_grant', error_description: out.reason }); return; }
        res.status(200).json({ access_token: out.access, token_type: 'Bearer', expires_in: out.expiresIn, refresh_token: out.refresh, scope: SCOPE });
        return;
      }

      res.status(400).json({ error: 'unsupported_grant_type' });
    },
  };
}

export function makeDefaultStore(db) {
  return makeStore({ all: db.all, get: db.get, run: db.run });
}
