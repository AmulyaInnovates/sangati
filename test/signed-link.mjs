// A document link a person can tap. The token is the whole thing: it says which
// file, which account and when it stops, and the signature covers all of it, so a
// tampered or expired link is refused rather than served.
import { signFileToken, openLink, verifyFileToken } from '../src/shared/signed-link.mjs';

let pass = 0; let fail = 0;
const ok = (name, cond, extra = '') => { if (cond) { pass += 1; console.log('  ok    ' + name); } else { fail += 1; console.log('  FAIL  ' + name + (extra ? ' :: ' + extra : '')); } };

const real = process.env.SANGATI_DOWNLOAD_SECRET;
delete process.env.SANGATI_DOWNLOAD_SECRET;

ok('no secret, no token', signFileToken({ id: 'f_1', account: 'buyer-test' }) === null);
ok('no secret, no open link', openLink({ id: 'f_1', account: 'buyer-test' }) === null);
ok('no secret, a token is refused', verifyFileToken('a.b', 'f_1').reason === 'NO_SECRET');

process.env.SANGATI_DOWNLOAD_SECRET = 'test-secret-not-the-deployment-one';
process.env.SANGATI_PUBLIC_URL = 'https://example.test/';

const token = signFileToken({ id: 'f_abc', account: 'buyer-test' });
ok('a token comes back', typeof token === 'string' && token.includes('.'));
const good = verifyFileToken(token, 'f_abc');
ok('the token verifies', good.ok === true, JSON.stringify(good));
ok('it names the account', good.account === 'buyer-test');
ok('it expires in fifteen minutes', Math.abs(good.exp - Math.floor(Date.now() / 1000) - 900) < 5, String(good.exp));

const link = openLink({ id: 'f_abc', account: 'buyer-test' });
ok('the open link is absolute', link.startsWith('https://example.test/api/v1/files/f_abc?t='), link);
// The link is signed at the moment it is made, so its token is a second token for
// the same file and the same account, not the same string: the expiry is stamped
// to the millisecond and the clock moves between the two calls. What matters is
// that the token in the link verifies for this file and this account.
//
// Three of the four checks below are positive, and the last one is the control
// that stops them passing vacuously: a verifier that answered yes to everything
// would satisfy the first three, so the last one proves it can still say no.
const carried = link.split('?t=')[1];
ok('the link carries its token in a query parameter, not a bare address', typeof carried === 'string' && carried.length > 20, String(carried));
ok('the open link carries a token for this file and this account',
  verifyFileToken(carried, 'f_abc').ok === true && verifyFileToken(carried, 'f_abc').account === 'buyer-test',
  carried);
ok('the token in the link names this file and no other', verifyFileToken(carried, 'f_other').ok === false);
ok('and that check refuses a token this build did not sign', verifyFileToken('not.a.token', 'f_abc').ok === false);

const later = Date.now() + 16 * 60 * 1000;
ok('an expired token says so', verifyFileToken(token, 'f_abc', later).reason === 'EXPIRED');
ok('a token for another file is refused', verifyFileToken(token, 'f_other').reason === 'WRONG_FILE');

const [payload, sig] = token.split('.');
const flipped = sig.slice(0, -1) + (sig.slice(-1) === 'A' ? 'B' : 'A');
ok('a changed signature is refused', verifyFileToken(`${payload}.${flipped}`, 'f_abc').reason === 'BAD_SIGNATURE');
const widened = Buffer.from(JSON.stringify({ id: 'f_abc', account: 'someone-else', exp: 9e9 })).toString('base64')
  .replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
ok('a rewritten payload is refused', verifyFileToken(`${widened}.${sig}`, 'f_abc').reason === 'BAD_SIGNATURE');
ok('junk is refused', verifyFileToken('not-a-token', 'f_abc').reason === 'MALFORMED');
ok('an empty token is refused', verifyFileToken('', 'f_abc').reason === 'MALFORMED');

// The secret is the deployment's own: a second secret must not verify the first.
process.env.SANGATI_DOWNLOAD_SECRET = 'a-different-secret';
ok('a token from another secret is refused', verifyFileToken(token, 'f_abc').reason === 'BAD_SIGNATURE');

if (real === undefined) delete process.env.SANGATI_DOWNLOAD_SECRET;
else process.env.SANGATI_DOWNLOAD_SECRET = real;

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
