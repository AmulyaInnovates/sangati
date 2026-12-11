// Signs the preview keys the site hands out when someone walks the demo
// purchase. Run it at build time, on the machine that holds the private key;
// the private key itself never goes near the deployment.
//
//   node tools/sign-demo-keys.mjs      (writes public/demo-keys.json)
//
// One key per non-empty combination of the six areas, 63 in all, each carrying
// the real price for that combination from the one price ladder. They are real
// signed keys, so the account page verifies them exactly like a bought one. What
// makes them a preview is the `demo` flag and the fact that no money moved: the
// site says so on the button, on the confirmation and on the dashboard.
//
// Saying the uncomfortable part: because these keys verify on their own, anyone
// who reads this file can use them until they expire. That is acceptable for a
// preview and would not be for a paid key, which is why paid keys are signed one
// at a time after a payment and are not published.

import { createPrivateKey } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { CATALOGUE } from '../src/shared/catalogue.mjs';
import { signPayload } from '../src/shared/licence-key.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const KEY_PATH = process.env.SANGATI_LICENCE_KEY || '/downloads/sangati-keys/licence-private.pem';

// The one price ladder, read from the licence module's own source so the two
// cannot drift apart silently.
const LADDER = [0, 9900, 19800, 29700, 39600, 49500, 49900];
const src = readFileSync(resolve(ROOT, 'src/shared/licence.mjs'), 'utf8');
const found = /export const PAISE = \[([^\]]+)\]/.exec(src);
const inSource = found ? found[1].split(',').map((n) => Number(n.trim())) : [];
if (inSource.join(',') !== LADDER.join(',')) {
  console.error('the ladder in src/shared/licence.mjs changed; update this script to match');
  process.exit(1);
}

const AREAS = CATALOGUE.map((a) => a.id);
if (AREAS.length !== 6) {
  console.error(`expected six areas, found ${AREAS.length}`);
  process.exit(1);
}

const privateKey = createPrivateKey(readFileSync(KEY_PATH));
const now = new Date();
const exp = new Date(now.getTime() + 365 * 86_400_000);
const keys = {};

for (let mask = 1; mask < 1 << AREAS.length; mask += 1) {
  const areas = AREAS.filter((_, i) => mask & (1 << i));
  const payload = {
    v: 2,
    account: 'preview',
    areas,
    status: 'active',
    price_paise: LADDER[areas.length],
    issued_at: now.toISOString(),
    exp: exp.toISOString(),
    demo: true,
  };
  keys[areas.join('+')] = signPayload(payload, privateKey);
}

const out = resolve(ROOT, 'public/demo-keys.json');
writeFileSync(out, JSON.stringify({
  issued_at: now.toISOString(),
  expires_at: exp.toISOString(),
  note: 'Preview keys, signed in advance so the demo purchase lands on a real dashboard. No money moved.',
  keys,
}, null, 0) + '\n');

console.log(`wrote ${out} with ${Object.keys(keys).length} preview keys, expiring ${exp.toISOString().slice(0, 10)}`);
