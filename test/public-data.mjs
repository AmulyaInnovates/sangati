#!/usr/bin/env node
// The public lookups: one fixed address each, no key, no account, and a refusal
// rather than a guess.
//
// Every call here is answered by a stub, so this suite needs no network and can
// run on a machine with none. What it holds the leaves to:
//
//   - the address is the service's own, and the caller's value is a parameter on
//     it, never the address itself
//   - input the lookup cannot use is refused before anything is called
//   - a service that is down is reported as down, never as an empty answer
//   - a code that is not in the list is named as not found, not invented
//   - every result carries the source and the timestamp the tree promises
//
//   node test/public-data.mjs

import strict from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const dir = mkdtempSync(join(tmpdir(), 'sangati-public-'));
process.env.SANGATI_DB = join(dir, 'test.db');
process.env.SANGATI_LOG_DIR = join(dir, 'logs');
process.env.SANGATI_OUTBOX = join(dir, 'outbox');
process.env.SANGATI_ROOT = dir;
delete process.env.VERCEL;

const { VERTICALS, VERTICALS_BY_ID } = await import('../src/shared/verticals.mjs');
const { dispatch } = await import('../src/shared/registry.mjs');
const { ScopeSet } = await import('../src/shared/scopes.mjs');
const { ensureSeeded } = await import('../src/shared/db.mjs');

await ensureSeeded();

let pass = 0;
let fail = 0;
async function check(name, fn) {
  try { await fn(); pass += 1; console.log(`  ok    ${name}`); }
  catch (err) { fail += 1; console.log(`  FAIL  ${name} -> ${err.message}`); }
}
function assert(cond, msg) { if (!cond) throw new Error(msg); }

const grants = new ScopeSet(VERTICALS.flatMap((v) => [`${v.id}:R`, `${v.id}:D`, `${v.id}:A`, 'gate:read', 'gate:owner']));
const calls = [];
let answer = async () => Response.json({});

globalThis.fetch = async (url, options = {}) => {
  const u = url instanceof URL ? url : new URL(String(url));
  calls.push({ url: u, options });
  return answer(u, options);
};

async function call(area, op, args = {}) {
  const vertical = VERTICALS_BY_ID[area];
  const tool = vertical.tools.find((t) => t.name === 'connect');
  assert(tool, `${area} has no connect tool`);
  return dispatch({ vertical, tool, args: { op, ...args }, grants, caller: 'test' });
}

async function callTool(area, name, args = {}) {
  const vertical = VERTICALS_BY_ID[area];
  const tool = vertical.tools.find((t) => t.name === name);
  assert(tool, `${area} has no ${name} tool`);
  return dispatch({ vertical, tool, args, grants, caller: 'test' });
}

const reset = () => { calls.length = 0; };

console.log('\nthe public lookups');

await check('each area that carries a lookup actually offers it', () => {
  const wanted = {
    business: ['pincode', 'ifsc', 'currency'],
    finance: ['currency'],
    time: ['weather', 'place'],
    everyday: ['weather', 'place', 'pincode'],
  };
  for (const [area, ops] of Object.entries(wanted)) {
    const tool = VERTICALS_BY_ID[area].tools.find((t) => t.name === 'connect');
    const offered = tool.ops || [];
    for (const op of ops) assert(offered.includes(op), `${area}/connect does not offer ${op}`);
  }
});

await check('a PIN code is looked up at India Post, and the answer is read as it came', async () => {
  reset();
  answer = async (u) => {
    strict.equal(u.origin, 'https://api.postalpincode.in');
    strict.equal(u.pathname, '/pincode/110001');
    return Response.json([{ Status: 'Success', PostOffice: [
      { Name: 'Baroda House', BranchType: 'Sub Post Office', DeliveryStatus: 'Non-Delivery', District: 'Central Delhi', State: 'Delhi', Division: 'New Delhi Central' },
      { Name: 'Bengali Market', BranchType: 'Sub Post Office', DeliveryStatus: 'Non-Delivery', District: 'Central Delhi', State: 'Delhi', Division: 'New Delhi Central' },
    ] }]);
  };
  const env = await call('everyday', 'pincode', { pincode: '110001' });
  strict.equal(env.status, 'ok', JSON.stringify(env));
  strict.equal(env.data.state, 'Delhi');
  strict.equal(env.data.district, 'Central Delhi');
  strict.equal(env.data.area_count, 2);
  strict.equal(env.data.areas[0].name, 'Baroda House');
  strict.equal(calls.length, 1);
  assert(env.source && env.timestamp, 'the result carries no source or timestamp');
});

await check('a PIN code that is not six digits is refused before any call', async () => {
  reset();
  answer = async () => Response.json([]);
  const env = await call('everyday', 'pincode', { pincode: '11' });
  strict.equal(env.error?.code, 'INVALID_PINCODE', JSON.stringify(env));
  strict.equal(calls.length, 0);
});

await check('a PIN code India Post does not have is named as not found, not answered with an empty row', async () => {
  reset();
  answer = async () => Response.json([{ Status: 'Error', PostOffice: null }]);
  const env = await call('everyday', 'pincode', { pincode: '999999' });
  strict.equal(env.error?.code, 'NO_SUCH_PINCODE', JSON.stringify(env));
});

await check('an IFSC is looked up at the public IFSC service and its branch details come back', async () => {
  reset();
  answer = async (u) => {
    strict.equal(u.origin, 'https://ifsc.razorpay.com');
    strict.equal(u.pathname, '/HDFC0000001');
    return Response.json({ BANK: 'HDFC Bank', BRANCH: 'Nariman Point', ADDRESS: 'Mumbai', CITY: 'Mumbai', STATE: 'Maharashtra', IMPS: true, RTGS: true, UPI: true });
  };
  const env = await call('business', 'ifsc', { ifsc: 'hdfc0000001' });
  strict.equal(env.status, 'ok', JSON.stringify(env));
  strict.equal(env.data.bank, 'HDFC Bank');
  strict.equal(env.data.branch, 'Nariman Point');
  strict.equal(env.data.supports.upi, true);
  strict.match(env.data.note, /not an account/);
});

await check('an IFSC the service does not list is named as not found', async () => {
  reset();
  answer = async () => new Response('Not Found', { status: 404 });
  const env = await call('business', 'ifsc', { ifsc: 'HDFC0999999' });
  strict.equal(env.error?.code, 'NO_SUCH_IFSC', JSON.stringify(env));
});

await check('an IFSC that is not eleven characters is refused before any call', async () => {
  reset();
  answer = async () => Response.json({});
  const env = await call('business', 'ifsc', { ifsc: 'HDFC1' });
  strict.equal(env.error?.code, 'INVALID_IFSC');
  strict.equal(calls.length, 0);
});

await check('a currency conversion carries the rate, the date and the amount converted', async () => {
  reset();
  answer = async (u) => {
    strict.equal(u.origin, 'https://api.frankfurter.dev');
    strict.equal(u.pathname, '/v1/latest');
    strict.equal(u.searchParams.get('base'), 'USD');
    strict.equal(u.searchParams.get('symbols'), 'INR');
    return Response.json({ amount: 1, base: 'USD', date: '2026-12-14', rates: { INR: 92.19 } });
  };
  const env = await call('finance', 'currency', { from: 'usd', to: 'inr', amount: 100 });
  strict.equal(env.status, 'ok', JSON.stringify(env));
  strict.equal(env.data.rate, 92.19);
  strict.equal(env.data.converted, 9219);
  strict.equal(env.data.date, '2026-12-14');
  strict.match(env.data.note, /reference/);
});

await check('the same currency on both sides needs no call and says so', async () => {
  reset();
  answer = async () => Response.json({});
  const env = await call('finance', 'currency', { from: 'INR', to: 'INR', amount: 500 });
  strict.equal(env.status, 'ok', JSON.stringify(env));
  strict.equal(env.data.converted, 500);
  strict.equal(env.data.rate, 1);
  strict.equal(calls.length, 0);
});

await check('a currency that is not a three letter code is refused before any call', async () => {
  reset();
  answer = async () => Response.json({});
  const env = await call('finance', 'currency', { from: 'us', to: 'INR' });
  strict.equal(env.error?.code, 'INVALID_CURRENCY');
  strict.equal(calls.length, 0);
});

await check('a pair that is not quoted is named, not converted at an invented rate', async () => {
  reset();
  answer = async () => Response.json({ base: 'USD', date: '2026-12-14', rates: {} });
  const env = await call('finance', 'currency', { from: 'USD', to: 'INR' });
  strict.equal(env.error?.code, 'NO_SUCH_RATE', JSON.stringify(env));
});

await check('the weather looks the place up first, then asks for that place\'s forecast', async () => {
  reset();
  answer = async (u) => {
    if (u.hostname === 'geocoding-api.open-meteo.com') {
      strict.equal(u.pathname, '/v1/search');
      strict.equal(u.searchParams.get('name'), 'Faridabad');
      return Response.json({ results: [
        { name: 'Faridabad', latitude: 28.4, longitude: 77.3, timezone: 'Asia/Kolkata', admin1: 'Haryana', country: 'India', population: 1220000 },
        { name: 'Faridabad', latitude: 25.1, longitude: 87.4, timezone: 'Asia/Kolkata', admin1: 'Bihar', country: 'India' },
      ] });
    }
    strict.equal(u.hostname, 'api.open-meteo.com');
    strict.equal(u.searchParams.get('latitude'), '28.4');
    strict.equal(u.searchParams.get('longitude'), '77.3');
    strict.equal(u.searchParams.get('forecast_days'), '2');
    return Response.json({
      current: { time: '2026-12-15T01:45', temperature_2m: 11.5, precipitation: 0, weather_code: 0 },
      daily: { time: ['2026-12-15', '2026-12-16'], weather_code: [0, 61], temperature_2m_max: [19.4, 20.2], temperature_2m_min: [7.1, 8.0], precipitation_probability_max: [0, 60] },
    });
  };
  const env = await call('time', 'weather', { place: 'Faridabad', days: 2 });
  strict.equal(env.status, 'ok', JSON.stringify(env));
  strict.equal(env.data.place.region, 'Haryana, India');
  strict.equal(env.data.other_places.length, 1);
  strict.equal(env.data.now.sky, 'clear');
  strict.equal(env.data.days.length, 2);
  strict.equal(env.data.days[1].sky, 'light rain');
  strict.equal(env.data.days[1].rain_chance_pct, 60);
  strict.equal(calls.length, 2);
});

await check('the day brief carries the sky and the rain chance, and the hour of the first entry that names a place', async () => {
  reset();
  const { ymd } = await import('../src/shared/time.mjs');
  const store = await import('../src/verticals/time/store.mjs');
  const today = ymd(new Date());
  store.addEvent({ summary: 'Site visit', startAt: `${today}T09:00`, endAt: `${today}T10:00`, location: 'Sector 21 market' });
  answer = async (u) => {
    if (u.hostname === 'geocoding-api.open-meteo.com') {
      return Response.json({ results: [{ name: 'Faridabad', latitude: 28.4, longitude: 77.3, timezone: 'Asia/Kolkata', admin1: 'Haryana', country: 'India' }] });
    }
    strict.equal(u.hostname, 'api.open-meteo.com');
    strict.equal(u.searchParams.get('forecast_days'), '1');
    return Response.json({
      current: { time: `${today}T01:45`, temperature_2m: 11.5, precipitation: 0, weather_code: 0 },
      daily: { time: [today], weather_code: [61], temperature_2m_max: [20.2], temperature_2m_min: [8.0], precipitation_probability_max: [60] },
      hourly: { time: [`${today}T08:00`, `${today}T09:00`, `${today}T10:00`], precipitation_probability: [10, 40, 55] },
    });
  };
  const env = await callTool('time', 'week', { op: 'today', place: 'Faridabad' });
  strict.equal(env.status, 'ok', JSON.stringify(env).slice(0, 300));
  strict.equal(env.data.weather.place.name, 'Faridabad');
  strict.equal(env.data.weather.sky, 'light rain');
  strict.equal(env.data.weather.rain_chance_pct, 60);
  strict.equal(env.data.weather.first_block_with_a_place.summary, 'Site visit');
  strict.equal(env.data.weather.first_block_with_a_place.rain_chance_pct, 40);
  strict.match(env.data.weather.note, /Faridabad/);
  strict.equal(calls.length, 2);
});

await check('a day with no town to ask about says so, and asks nothing', async () => {
  reset();
  answer = async () => { throw new Error('nothing should be called'); };
  const env = await callTool('time', 'week', { op: 'today', date: '2031-01-01' });
  strict.equal(env.status, 'ok', JSON.stringify(env).slice(0, 300));
  strict.equal(env.data.weather.place, null);
  strict.match(env.data.weather.note, /Pass place/);
  strict.equal(calls.length, 0);
});

await check('a place that is not found is named, and no forecast is asked for', async () => {
  reset();
  answer = async () => Response.json({ results: [] });
  const env = await call('time', 'weather', { place: 'Xyzzy' });
  strict.equal(env.error?.code, 'NO_SUCH_PLACE', JSON.stringify(env));
  strict.equal(calls.length, 1);
});

await check('a service that is down is reported as down, never as an empty answer', async () => {
  reset();
  answer = async () => new Response('upstream blew up', { status: 502 });
  const env = await call('time', 'place', { query: 'Delhi' });
  strict.equal(env.error?.code, 'UPSTREAM_ERROR', JSON.stringify(env));
  strict.match(env.error.message, /502/);
});

await check('a place lookup returns every match and picks none of them', async () => {
  reset();
  answer = async () => Response.json({ results: [
    { name: 'Delhi', latitude: 28.6, longitude: 77.2, timezone: 'Asia/Kolkata', admin1: 'Delhi', country: 'India' },
    { name: 'Delhi', latitude: 42.3, longitude: -74.9, timezone: 'America/New_York', admin1: 'New York', country: 'United States' },
  ] });
  const env = await call('everyday', 'place', { query: 'Delhi' });
  strict.equal(env.status, 'ok', JSON.stringify(env));
  strict.equal(env.data.count, 2);
  strict.equal(env.data.matches[1].region, 'New York, United States');
  strict.match(env.data.note, /picked by region/);
});

await check('a lookup with a one letter place is refused before any call', async () => {
  reset();
  answer = async () => Response.json({ results: [] });
  const env = await call('time', 'place', { query: 'x' });
  strict.equal(env.error?.code, 'INVALID_PLACE');
  strict.equal(calls.length, 0);
});

await check('the registry still counts seven areas and no stub', () => {
  strict.equal(VERTICALS.length, 7);
  const stubs = VERTICALS.flatMap((v) => v.tools.filter((t) => t.built === 'stub').map((t) => `${v.id}/${t.name}`));
  strict.equal(stubs.length, 0, `stubs: ${stubs.join(', ')}`);
});

await check('a book over its public budget is refused, with the limit and the reset named', async () => {
  const RATE = await import('../src/shared/rate-limit.mjs');
  reset();
  answer = async () => Response.json([]);
  const ids = [];
  RATE.__setStore({ mode: 'stub', async bump(id, limit) { ids.push({ id, limit }); return { ok: false, left: 0, retry: 37 }; } });
  const env = await call('everyday', 'pincode', { pincode: '110001' });
  RATE.__setStore(RATE.memoryStore());
  strict.equal(env.error?.code, 'RATE_LIMITED', JSON.stringify(env));
  strict.match(env.error.message, /60 public lookups/);
  strict.match(env.error.message, /37 seconds/);
  strict.equal(calls.length, 0, 'the service was called anyway');
  strict.equal(ids.length, 1);
  strict.equal(ids[0].limit, 60);
  strict.ok(ids[0].id.startsWith('key:'), 'the bucket is not a hashed key');
});

await check('input that cannot be used is refused before it costs any budget', async () => {
  const RATE = await import('../src/shared/rate-limit.mjs');
  reset();
  let bumped = 0;
  RATE.__setStore({ mode: 'stub', async bump() { bumped += 1; return { ok: true, left: 59, retry: 0 }; } });
  const env = await call('business', 'ifsc', { ifsc: 'nope' });
  RATE.__setStore(RATE.memoryStore());
  strict.equal(env.error?.code, 'INVALID_IFSC');
  strict.equal(bumped, 0);
});

await check('the budget is one bucket per book, and two books do not share one', async () => {
  const RATE = await import('../src/shared/rate-limit.mjs');
  const { withAccount } = await import('../src/shared/db.mjs');
  reset();
  answer = async () => Response.json([{ Status: 'Success', PostOffice: [{ Name: 'X', District: 'D', State: 'S' }] }]);
  const ids = [];
  RATE.__setStore({ mode: 'stub', async bump(id) { ids.push(id); return { ok: true, left: 59, retry: 0 }; } });
  await withAccount('fixture-a', () => call('everyday', 'pincode', { pincode: '110001' }));
  await withAccount('fixture-b', () => call('everyday', 'pincode', { pincode: '110001' }));
  RATE.__setStore(RATE.memoryStore());
  strict.equal(ids.length, 2);
  strict.notEqual(ids[0], ids[1]);
});

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
