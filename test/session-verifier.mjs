// The token check itself, with keys of our own.
//
// A Clerk session token is an RS256 JWT. This test mints tokens with a keypair it
// generates here, publishes the matching JWKS from a local server, and asks the
// verifier which ones it accepts. Nothing touches Clerk, and no real token is used.
//
//   node test/session-verifier.mjs
import { createServer } from 'node:http';
import { generateKeyPairSync, createSign } from 'node:crypto';

const { publicKey, privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
const jwk = { ...publicKey.export({ format: 'jwk' }), kid: 'test-key-1', alg: 'RS256', use: 'sig' };

const jwks = createServer((req, res) => {
  res.writeHead(200, { 'content-type': 'application/json' });
  res.end(JSON.stringify({ keys: [jwk] }));
});
await new Promise((r) => jwks.listen(0, '127.0.0.1', r));
const issuer = 'https://issuer.test';
const jwksUrl = `http://127.0.0.1:${jwks.address().port}/jwks.json`;

const { makeSessionVerifier } = await import('../api/_clerk.mjs');
const verify = makeSessionVerifier([{ issuer, jwksUrl }]);

const b64u = (o) => Buffer.from(JSON.stringify(o)).toString('base64url');
function mint(claims, { alg = 'RS256', kid = 'test-key-1', signWith = privateKey } = {}) {
  const head = b64u({ alg, typ: 'JWT', kid });
  const body = b64u(claims);
  const sig = createSign('RSA-SHA256').update(`${head}.${body}`).sign(signWith, 'base64url');
  return `${head}.${body}.${sig}`;
}
const now = Math.floor(Date.now() / 1000);
const base = { iss: issuer, sub: 'user_abc123', exp: now + 600, iat: now };

let pass = 0; let fail = 0;
const ok = (name, cond, extra = '') => { if (cond) { pass += 1; console.log('  ok    ' + name); } else { fail += 1; console.log('  FAIL  ' + name + (extra ? ' :: ' + extra : '')); } };
const refuses = async (name, token, opts, reason) => {
  const r = await verify(token, opts);
  ok(name, r.ok === false && (!reason || r.reason === reason), JSON.stringify(r));
};

const good = await verify(mint(base));
ok('a well-formed token is accepted, and names its user', good.ok === true && good.sub === 'user_abc123', JSON.stringify(good));

await refuses('an expired token is refused', mint({ ...base, exp: now - 1 }), {}, 'the session expired');
await refuses('a token from another issuer is refused', mint({ ...base, iss: 'https://elsewhere.test' }), {}, 'wrong issuer');
await refuses('a token with no user is refused', mint({ ...base, sub: undefined }), {}, 'the session names no user');
await refuses('a token that is not yet valid is refused', mint({ ...base, nbf: now + 3600 }), {}, 'the session is not valid yet');
await refuses('an unsigned token is refused', mint(base, { alg: 'none' }), {}, 'unexpected signing algorithm');

// A payload swapped after signing.
const [h, , s] = mint(base).split('.');
await refuses('a token whose payload was swapped is refused', `${h}.${b64u({ ...base, sub: 'user_someone_else' })}.${s}`, {}, 'the session token does not verify');

// Audience: when the endpoint names one, a token for anything else is refused.
await refuses('a token for another resource is refused when an audience is required', mint({ ...base, aud: 'https://other.test/api' }), { audience: 'https://sangati.test/api/mcp-account' }, 'the token was issued for a different resource');
await refuses('a token with no audience is refused when one is required', mint(base), { audience: 'https://sangati.test/api/mcp-account' }, 'the token was issued for a different resource');
const rightAud = await verify(mint({ ...base, aud: 'https://sangati.test/api/mcp-account' }), { audience: 'https://sangati.test/api/mcp-account' });
ok('a token issued for this resource is accepted', rightAud.ok === true, JSON.stringify(rightAud));
const listAud = await verify(mint({ ...base, aud: ['https://sangati.test/api/mcp-account', 'https://other.test'] }), { audience: 'https://sangati.test/api/mcp-account' });
ok('an audience list that includes this resource is accepted', listAud.ok === true, JSON.stringify(listAud));
const noRequirement = await verify(mint(base));
ok('with no audience required the check is skipped, as before', noRequirement.ok === true);

jwks.close();
console.log(`  ${pass} passed, ${fail} failed`);
if (fail) process.exit(1);
