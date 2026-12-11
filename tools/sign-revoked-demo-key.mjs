// Signs one demo key on purpose, then revokes it, so the revocation list can be
// tested by anyone: the key verifies on its own and the list is what stops it.
//
//   node tools/sign-revoked-demo-key.mjs     (writes public/revoked-demo-key.json)
//
// It prints the key and its id. Add the id to REVOKED in src/shared/revocations.mjs
// with a not_after in the past, so the key is dead from the moment it is published.
// The private key stays on this machine; only the signed token is published.

import { readFileSync, writeFileSync } from 'node:fs';
import { createPrivateKey } from 'node:crypto';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { signPayload, verifyToken } from '../src/shared/licence-key.mjs';
import { keyIdOf, REVOKED } from '../src/shared/revocations.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const KEY_PATH = process.env.SANGATI_LICENCE_KEY || '/downloads/sangati-keys/licence-private.pem';
const privateKey = createPrivateKey(readFileSync(KEY_PATH));

const payload = {
  v: 2,
  account: 'revoked-demo',
  areas: ['business'],
  status: 'active',
  price_paise: 9900,
  // Fixed, so the token and its id are the same every time this runs: the entry in
  // the revocation list has to name a key that does not change under it.
  issued_at: '2026-12-11T00:00:00Z',
  exp: '2027-12-11T00:00:00Z',
};
const token = signPayload(payload, privateKey);
const payloadB64u = token.split('.')[1];
const keyId = keyIdOf(payloadB64u);

const entry = REVOKED.find((r) => r && r.kid === keyId) || null;
const out = {
  key: token,
  key_id: keyId,
  account: payload.account,
  areas: payload.areas,
  exp: payload.exp,
  revoked: entry ? { not_after: entry.not_after, reason: entry.reason } : null,
  note: 'A real signed key that has been called back. It verifies on its own; the revocation list is what refuses it. Use it to test that the gate and the CLI both say the key was called back.',
};
writeFileSync(resolve(ROOT, 'public/revoked-demo-key.json'), `${JSON.stringify(out, null, 2)}\n`);
console.log(JSON.stringify({ key: token, key_id: keyId, listed: Boolean(entry) }, null, 2));
const check = verifyToken(token);
console.log('verifyToken says:', check.ok ? 'OK (not revoked yet)' : check.reason);
