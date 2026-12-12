#!/usr/bin/env node
// A key that names no account is refused, everywhere.
//
// If such a key were given a default, every key that named none would land in one
// book together: two strangers reading each other's rows. That is the failure this
// file exists to prevent, so it is checked at all three places it could come back:
// the rule itself, the mint, and the routes that read the account off a key.
//
//   node test/account-required.mjs

import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';

const { accountProblem, verifyToken } = await import('../src/shared/licence-key.mjs');
const licence = await import('../src/shared/licence.mjs');

let pass = 0;
let fail = 0;
async function check(name, fn) {
  try { await fn(); pass += 1; console.log(`  ok    ${name}`); }
  catch (err) { fail += 1; console.log(`  FAIL  ${name} -> ${err.message}`); }
}
const assert = (cond, msg) => { if (!cond) throw new Error(msg || 'assertion failed'); };

console.log('\na key has to name its account');

await check('no account, a blank account, or an account that is not a name are all refused', async () => {
  assert(accountProblem({}) === 'the key does not name an account', 'a key with no account passed');
  assert(accountProblem({ account: '' }) === 'the key does not name an account', 'an empty account passed');
  assert(accountProblem({ account: '   ' }) === 'the key does not name an account', 'a blank account passed');
  assert(accountProblem({ account: 42 }) === 'the key does not name an account', 'a number passed as an account');
  assert(accountProblem(null) === 'the key does not name an account', 'nothing at all passed');
  assert(accountProblem({ account: 'preview' }) === null, 'a real account was refused');
});

await check('the mint refuses before it signs anything', async () => {
  let err = null;
  try {
    licence.issue({ account: '   ', area: 'finance' });
  } catch (e) { err = e; }
  assert(err, 'a key was signed with no account on it');
  assert(/account/i.test(err.message), `the refusal does not name the account: ${err.message}`);
  assert(/Nothing was signed/.test(err.message), `the refusal does not say nothing happened: ${err.message}`);
});

await check('a real key from the shop still verifies, and carries its account', async () => {
  const keys = JSON.parse(readFileSync(new URL('../public/demo-keys.json', import.meta.url), 'utf8')).keys;
  const token = keys.finance;
  assert(token, 'no finance key in the preview key file');
  const check = verifyToken(token);
  assert(check.ok, `a real key stopped verifying: ${check.reason}`);
  assert(check.payload.account === 'preview', `account ${check.payload.account}`);
});

await check('no route gives a key without an account a shared default', async () => {
  const roots = ['api', 'src'];
  const hits = [];
  const walk = (dir) => {
    for (const name of readdirSync(dir)) {
      const path = join(dir, name);
      if (statSync(path).isDirectory()) { walk(path); continue; }
      if (!/\.mjs$/.test(name)) continue;
      const text = readFileSync(path, 'utf8');
      // The old default put every unnamed key in one book called "buyer".
      if (/\|\|\s*'buyer'/.test(text) || /\?\?\s*'buyer'/.test(text)) hits.push(path);
    }
  };
  for (const r of roots) walk(r);
  assert(hits.length === 0, `a shared fallback came back in: ${hits.join(', ')}`);
});

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
