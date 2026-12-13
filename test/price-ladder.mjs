// The launch ladder, checked where a buyer can see it: the page, the licence
// module, the catalogue and the preview keys all have to say the same number for
// every count of areas. A price that disagrees in one place is a price a buyer can
// hold us to.
//
//   node test/price-ladder.mjs
import { readFileSync } from 'node:fs';

const APPROVED = [0, 9900, 18900, 26900, 34900, 41900, 48900, 55900]; // paise, 0..7 areas
const { PAISE: fromLicence, AREAS } = await import('../src/shared/licence.mjs');
const { PAISE: fromCatalogue } = await import('../src/shared/catalogue.mjs');
const { verifyToken } = await import('../src/shared/licence-key.mjs');

const page = readFileSync(new URL('../public/index.html', import.meta.url), 'utf8');
const account = readFileSync(new URL('../public/account.html', import.meta.url), 'utf8');
const keys = JSON.parse(readFileSync(new URL('../public/demo-keys.json', import.meta.url), 'utf8')).keys;
// Long lines are embedded fonts; a price never lives in one.
const shortLines = (text) => text.split('\n').filter((l) => l.length < 300).join('\n');

let pass = 0; let fail = 0;
const ok = (name, cond, extra = '') => { if (cond) { pass += 1; console.log('  ok    ' + name); } else { fail += 1; console.log('  FAIL  ' + name + (extra ? ' :: ' + extra : '')); } };

ok('the licence module carries the approved ladder', fromLicence.join(',') === APPROVED.join(','), fromLicence.join(','));
ok('the catalogue carries the same ladder', fromCatalogue.join(',') === APPROVED.join(','), fromCatalogue.join(','));
ok('there is one price for each count of areas', fromLicence.length === AREAS.length + 1, `${fromLicence.length - 1} prices, ${AREAS.length} areas`);

const pageLadder = /const LADDER = \[([^\]]+)\]/.exec(page);
const onPage = pageLadder ? pageLadder[1].split(',').map((n) => Math.round(Number(n.trim()) * 100)) : [];
ok('the page picker charges the approved ladder', onPage.join(',') === APPROVED.join(','), onPage.join(','));

// The three choices the page points at.
for (const [label, paise] of [['one area', 9900], ['three areas', 26900], ['all seven', 55900]]) {
  const shown = new RegExp(`${label} · ₹${paise / 100}(?!\\d)`).test(page);
  ok(`the page points at ${label} at ₹${paise / 100}`, shown);
}
ok('all seven choices are still offered', /id="ledger"/.test(page) && (page.match(/data-id="/g) || []).length >= 7);

// The existing preview keys are left exactly as they were signed: changing the
// ladder must not re-issue a key or move its expiry. What a preview buyer is shown
// comes from the ladder instead, so the page and the account agree.
const threeArea = keys['business+finance+time'];
const signed = verifyToken(threeArea);
ok('the preview keys are untouched: every one still verifies', Object.values(keys).every((t) => verifyToken(t).ok));
ok('a key signed at an older price still carries that older price', signed.ok && signed.payload.price_paise === 27500, String(signed.ok && signed.payload.price_paise));
const { accountPayload } = await import('../src/shared/account-payload.mjs');
const shown = accountPayload(threeArea);
ok('a preview buyer is shown the ladder price, not the old signed price', shown.summary && shown.summary.price_paise === APPROVED[3], String(shown.summary && shown.summary.price_paise));

// Payment stays off: the buy control is the preview one, and no provider is wired in.
const text = shortLines(page);
ok('the buy control is the preview one', /pay · preview/.test(text) && /Preview payment/.test(text));
ok('no payment provider is wired into the page', !/stripe|razorpay|paypal|checkout\.|js\.checkout/i.test(text));

// The account page reads the ladder from the server rather than carrying its own.
ok('the account page takes the ladder from the account payload', /DATA\.price_paise/.test(shortLines(account)));
const stale = [275, 355, 429, 499].filter((n) => new RegExp(`₹\\s?${n}(?!\\d)`).test(shortLines(account) + text));
ok('no old ladder price is left in a buyer-facing page', stale.length === 0, stale.join(','));

console.log(`  ${pass} passed, ${fail} failed`);
if (fail) process.exit(1);
