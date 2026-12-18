// A key a person already holds has to reach the connector, not just the page.
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const dir = mkdtempSync(join(tmpdir(), 'sangati-bind-'));
process.env.SANGATI_DB = join(dir, 'test.db');
delete process.env.DATABASE_URL; delete process.env.POSTGRES_URL; delete process.env.SANGATI_DB_URL;

const { all, run } = await import('../src/shared/db.mjs');
const { bindKeyAreas, boundFor } = await import('../src/shared/key-binding.mjs');
const { entitledAreas } = await import('../src/shared/entitlements.mjs');
const { accountPayload } = await import('../src/shared/account-payload.mjs');
const { readFileSync } = await import('node:fs');

let pass = 0; const fails = [];
const ok = (name, cond, detail = '') => { if (cond) pass += 1; else fails.push(name + (detail ? ' :: ' + detail : '')); };

const demoKey = JSON.parse(readFileSync(new URL('../public/demo-keys.json', import.meta.url), 'utf8')).keys.business;
const payload = accountPayload(demoKey, { user: { id: 'user-demo-1', email: 'demo@example.com' } });
const SUB = 'user-demo-1';

ok('the key verifies and names one area', payload.signed_in === true && payload.areas.length === 1 && payload.areas[0].id === 'business', JSON.stringify(payload.areas?.map((a) => a.id)));

{
  const out = bindKeyAreas({ sub: SUB, payload });
  ok('a key pasted by a signed-in person files its areas under that person', out.ok && out.bound.join() === 'business', JSON.stringify(out));
  ok('the connector now sees the area for that person', entitledAreas(SUB).join() === 'business', entitledAreas(SUB).join());
  ok('the binding is written down for later reads', !!boundFor(SUB) && boundFor(SUB).areas.join() === 'business', JSON.stringify(boundFor(SUB)));
}
{
  const before = all('SELECT id FROM licence_rows WHERE account = ?', SUB).length;
  const out = bindKeyAreas({ sub: SUB, payload });
  const after = all('SELECT id FROM licence_rows WHERE account = ?', SUB).length;
  ok('binding the same key twice adds no second row', before === after && out.bound.length === 0, before + '->' + after);
}
{
  const out = bindKeyAreas({ sub: SUB, payload: { ...payload, signed_in: false } });
  ok('an unverified key binds nothing', !out.ok && out.bound.length === 0, JSON.stringify(out));
}
{
  const lapsed = { ...payload, areas: payload.areas.map((a) => ({ ...a, renews_at: '2020-01-01' })) };
  const out = bindKeyAreas({ sub: 'user-demo-2', payload: lapsed });
  ok('an expired key binds nothing, so a lapsed licence cannot open a connector', out.ok && out.bound.length === 0, JSON.stringify(out));
  ok('and that person has no areas afterwards', entitledAreas('user-demo-2').length === 0, entitledAreas('user-demo-2').join());
}
{
  const unknown = { ...payload, areas: [{ ...payload.areas[0], id: 'not-an-area' }] };
  const out = bindKeyAreas({ sub: 'user-demo-3', payload: unknown });
  ok('a key naming an area this build does not have binds nothing', !out.ok || out.bound.length === 0, JSON.stringify(out));
}
{
  run('INSERT INTO licence_rows (id, account, area, status, price_paise, started_at, renews_at, token) VALUES (?,?,?,?,?,?,?,?)',
    'lic_other', 'someone-else', 'business', 'active', 0, '2026-01-01T00:00:00Z', '2030-01-01', null);
  bindKeyAreas({ sub: 'user-demo-4', payload });
  const theirs = all('SELECT account, area FROM licence_rows WHERE account = ?', 'someone-else');
  ok('binding never touches another account\'s rows', theirs.length === 1 && theirs[0].area === 'business', JSON.stringify(theirs));
}
{
  // A row already there is left alone, so a longer entitlement is never shortened.
  run('UPDATE licence_rows SET renews_at = ? WHERE account = ? AND area = ?', '2031-01-01', SUB, 'business');
  bindKeyAreas({ sub: SUB, payload });
  const row = all('SELECT renews_at FROM licence_rows WHERE account = ? AND area = ?', SUB, 'business')[0];
  ok('an existing longer row is not overwritten', row.renews_at === '2031-01-01', row.renews_at);
}

{
  // A demo key is served publicly at /demo-keys.json, so while payments are closed
  // it grants only what every early account already gets. Once payments open it
  // would hand areas for a year to anyone who reads that file, so it must stop.
  ok('a demo key is marked as one in the payload', payload.demo === true, String(payload.demo));
  process.env.SANGATI_PAYMENTS_OPEN = '1';
  const out = bindKeyAreas({ sub: 'user-demo-5', payload });
  ok('with payments open a demo key binds nothing to a person', !out.ok && out.bound.length === 0, JSON.stringify(out));
  ok('and that person has no areas afterwards', entitledAreas('user-demo-5').length === 0, entitledAreas('user-demo-5').join());
  delete process.env.SANGATI_PAYMENTS_OPEN;
  const again = bindKeyAreas({ sub: 'user-demo-6', payload });
  ok('with payments closed the same key still binds, so the preview keeps walking', again.ok && again.bound.join() === 'business', JSON.stringify(again));
}

console.log(`${pass} ok, ${fails.length} failed`);
for (const f of fails) console.log('FAIL ' + f);
process.exit(fails.length ? 1 : 0);
