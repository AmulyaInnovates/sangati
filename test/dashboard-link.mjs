// The signed-in header offers the dashboard next to Sign out.
//
// Amulya's request: after signing in, a person should have a direct way into the
// dashboard instead of having to know the address. This reads the shipped page
// and checks the header it paints in each state, so a later edit that drops the
// link or turns it into a redirect fails here.
//
//   node test/dashboard-link.mjs
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const html = readFileSync(join(root, 'public/index.html'), 'utf8');

let pass = 0, fail = 0;
const ok = (name, cond, detail = '') => {
  if (cond) { pass += 1; console.log(`  ok    ${name}`); }
  else { fail += 1; console.log(`  FAIL  ${name}${detail ? ` — ${detail}` : ''}`); }
};

const signedIn = html.slice(html.indexOf('function paintAuth()'), html.indexOf('async function tokenIfAny()'));

ok('a signed-in header shows a Dashboard link to the account page',
  /<a class="authbtn pri" id="dash" href="\/account">Dashboard<\/a>/.test(signedIn));
ok('and it sits before Sign out, so the useful action comes first',
  signedIn.indexOf('id="dash"') < signedIn.indexOf('id="signout"') && signedIn.indexOf('id="dash"') > -1);
ok('the dashboard link is a link, not a redirect: signing in does not move anyone',
  !/location\.(replace|href)\s*=\s*['"]\/account/.test(signedIn));
ok('Sign out is unchanged and still clears this browser\'s book for the account',
  /localStorage\.removeItem\('sangati_book_' \+ uid\)/.test(signedIn) && /location\.replace\('\/'\)/.test(signedIn));
ok('a signed-out header still offers Sign in and nothing else',
  /<div class="auth" id="auth"><a class="authbtn" href="\/account">Sign in<\/a><\/div>/.test(html) &&
  /box\.innerHTML = '<button class="authbtn" id="signin" type="button">Sign in<\/button>'/.test(html));

console.log(`  ${pass} passed, ${fail} failed`);
if (fail) process.exit(1);
