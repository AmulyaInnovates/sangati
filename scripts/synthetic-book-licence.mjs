// Operator-only issuer for the approved Education/Health synthetic smoke.
// Writes the bearer key only to a new owner-readable local file; never stdout.
import { randomBytes, createPrivateKey } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { signPayload, verifyToken } from '../src/shared/licence-key.mjs';

const [owner, output] = process.argv.slice(2);
if (!/^user_[A-Za-z0-9]{10,80}$/.test(owner || '') || !output?.startsWith('/tmp/qa-sangati-')) {
  throw new Error('A verified synthetic Sangati owner and a private QA output path are required.');
}
const signer = process.env.SANGATI_LICENCE_KEY;
if (!signer) throw new Error('Use the existing Sangati issuer; never create or replace it for this test.');
const account = 'qa-education-health-' + randomBytes(12).toString('hex');
const issued = new Date();
const payload = { v:1, account, uid:owner, areas:['education','health'], status:'active', price_paise:0,
  issued_at:issued.toISOString(), exp:new Date(issued.getTime()+15*60_000).toISOString() };
const token = signPayload(payload, createPrivateKey(readFileSync(signer)));
if (!verifyToken(token).ok) throw new Error('The existing issuer does not match the deployed verification key. Nothing kept.');
writeFileSync(output, token, { mode:0o600, flag:'wx' });
console.log(JSON.stringify({ account, expires:payload.exp }));
