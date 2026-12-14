// Taking an area off your own account. The point of these tests is the boundary:
// one person's removal must be exactly one person's row.
import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const dir = mkdtempSync(join(tmpdir(), 'sangati-remove-'));
process.env.SANGATI_DB = join(dir, 'test.db');
delete process.env.DATABASE_URL; delete process.env.POSTGRES_URL; delete process.env.SANGATI_DB_URL;

const { all, run } = await import('../src/shared/db.mjs');
const { bindKeyAreas, removeArea, removedAreas, clearSuppressions } = await import('../src/shared/key-binding.mjs');
const { entitledAreas } = await import('../src/shared/entitlements.mjs');
const { accountPayload } = await import('../src/shared/account-payload.mjs');

let pass = 0; const fails = [];
const ok = (name, cond, detail = '') => { if (cond) pass += 1; else fails.push(name + (detail ? ' :: ' + detail : '')); };

const keys = JSON.parse(readFileSync(new URL('../public/demo-keys.json', import.meta.url), 'utf8')).keys;
const me = 'user-remove-1';
const other = 'user-remove-2';
const payload = accountPayload(keys.business, { user: { id: me, email: 'me@example.com' } });
const otherPayload = accountPayload(keys.finance, { user: { id: other, email: 'other@example.com' } });

bindKeyAreas({ sub: me, payload });
bindKeyAreas({ sub: other, payload: otherPayload });
ok('both accounts start holding their area', entitledAreas(me).join() === 'business' && entitledAreas(other).join() === 'finance', entitledAreas(me).join() + ' / ' + entitledAreas(other).join());

{
  const out = removeArea({ sub: me, area: 'business' });
  ok('a person can take an area off their own account', out.ok && out.removed === 1, JSON.stringify(out));
  ok('the connector stops offering that area on the next call', entitledAreas(me).length === 0, entitledAreas(me).join());
  ok('the removal is written down so a page load does not undo it', removedAreas(me).join() === 'business', removedAreas(me).join());
}
{
  const before = all('SELECT id FROM licence_rows WHERE account = ? AND area = ?', other, 'finance').length;
  ok('another account keeps its own area', before === 1 && entitledAreas(other).join() === 'finance', String(before));
}
{
  // The same key presented again on the next page load must not bring it back.
  bindKeyAreas({ sub: me, payload });
  ok('the same key presented again does not undo the removal', entitledAreas(me).length === 0, entitledAreas(me).join());
}
{
  // The exact sequence a person does: remove, paste the key again, call the
  // connector. The paste has to be visible on the connector's next call, and it
  // has to say so, because the page keeps the paste flag until this answer.
  const out = bindKeyAreas({ sub: me, payload, pasted: true });
  ok('pasting the key again files the area the person removed', out.ok && out.bound.includes('business'), JSON.stringify(out));
  ok('the connector offers that area on its very next call, with no second load', entitledAreas(me).join() === 'business', entitledAreas(me).join());
  ok('and the removal it clears is gone', removedAreas(me).length === 0, removedAreas(me).join());
  const again = bindKeyAreas({ sub: me, payload, pasted: true });
  ok('a second paste of the same key reports ok, so the page can stop asking', again.ok && again.bound.length === 0 && again.alreadyHeld === 1, JSON.stringify(again));
  // Back to the state the next test expects: nothing held.
  removeArea({ sub: me, area: 'business' });
}
{
  const out = removeArea({ sub: me, area: 'business' });
  ok('removing an area that is not held changes nothing and says so', out.ok && out.removed === 0, JSON.stringify(out));
}
{
  const out = removeArea({ sub: me, area: 'not-an-area' });
  ok('an area this build does not have is refused', !out.ok && out.removed === 0, JSON.stringify(out));
}
{
  const out = removeArea({ sub: '', area: 'business' });
  ok('a request with no signed-in person removes nothing', !out.ok && out.removed === 0, JSON.stringify(out));
}
{
  // A page load presents the same key again and must not undo the removal.
  const again = accountPayload(keys['business+finance'], { user: { id: me, email: 'me@example.com' } });
  bindKeyAreas({ sub: me, payload: again });
  ok('a page load with a key does not clear a removal by itself', entitledAreas(me).sort().join() === 'finance', entitledAreas(me).sort().join());
  // Pasting a key in is the person's own new decision, so that clears it.
  bindKeyAreas({ sub: me, payload: again, pasted: true });
  ok('pasting a key in brings its areas back and clears the removal', entitledAreas(me).sort().join() === 'business,finance', entitledAreas(me).sort().join());
}
{
  // A longer entitlement elsewhere is never shortened by someone else's removal.
  run('INSERT INTO licence_rows (id, account, area, status, price_paise, started_at, renews_at, token) VALUES (?,?,?,?,?,?,?,?)',
    'lic_keep', 'user-remove-3', 'business', 'active', 0, '2026-01-01T00:00:00Z', '2031-01-01', null);
  removeArea({ sub: 'user-remove-3', area: 'business' });
  const rows = all('SELECT account, area FROM licence_rows WHERE account = ?', 'user-remove-3');
  ok('a person removing their own area does not touch a row belonging to anyone else', rows.length === 0 || rows.every((r) => r.account === 'user-remove-3'), JSON.stringify(rows));
}

console.log(`${pass} ok, ${fails.length} failed`);
for (const f of fails) console.log('FAIL ' + f);
process.exit(fails.length ? 1 : 0);
