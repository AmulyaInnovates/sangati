#!/usr/bin/env node
// The deeper half of everyday, called for real: a renewal and a warranty read
// against today, subscriptions added up by the month, a notice with a date, a
// parcel with a return window, the list that comes round, who is coming, and the
// links out to other platforms.
//
//   node test/everyday-deep.mjs

import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const dir = mkdtempSync(join(tmpdir(), 'sangati-evddeep-'));
process.env.SANGATI_DB = join(dir, 'test.db');
process.env.SANGATI_OUTBOX = join(dir, 'outbox');
process.env.SANGATI_LOG_DIR = join(dir, 'logs');

const { ensureSeeded, all } = await import('../src/shared/db.mjs');
const { dispatch } = await import('../src/shared/registry.mjs');
const { VERTICALS_BY_ID } = await import('../src/shared/verticals.mjs');
const { ScopeSet } = await import('../src/shared/scopes.mjs');
import { compatTool, compatArgs } from './_compat.mjs';
const approvals = await import('../src/shared/approval.mjs');

await ensureSeeded();

let pass = 0;
let fail = 0;
async function check(name, fn) {
  try { await fn(); pass += 1; console.log(`  ok    ${name}`); }
  catch (err) { fail += 1; console.log(`  FAIL  ${name} -> ${err.message}`); }
}
function assert(cond, msg) { if (!cond) throw new Error(msg); }

const V = VERTICALS_BY_ID.everyday;
const G = new ScopeSet(['everyday:R', 'everyday:D', 'everyday:A']);
const tool = (n) => compatTool(V, n);
const call = (n, args = {}) => dispatch({ vertical: V, tool: tool(n), args, grants: G, caller: 'test' });
const ymd = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const inDays = (n) => ymd(new Date(Date.now() + n * 86_400_000));

// Tier 1: a row inside the owner's own book is written without a question. The
// contract this helper checks is the one that makes that safe: it ran, it wrote,
// and it left a made row the owner can list and undo.
async function gated(name, args, table) {
  const done = await call(name, args);
  assert(done.status === 'ok', `${name}: ${done.status} ${done.error?.code || ''} ${done.error?.message || ''}`);
  assert(done.made && done.made.id, `${name}: no made row for an act that asked nothing`);
  return done;
}

console.log('renewals and warranties');
await check('a renewal is added behind the gate and read back with its days left', async () => {
  await gated('add_renewal', { what: 'Shop fire insurance', due_on: inDays(20), kind: 'insurance', with_party: 'Bajaj Allianz', amount_paise: 450000 }, 'evd_renewals');
  const env = await call('read_renewals', { days_ahead: 60 });
  assert(env.status === 'ok', `${env.status} ${env.error?.message || ''}`);
  const fire = env.data.due_soon.find((r) => /fire insurance/.test(r.what));
  assert(fire && fire.days_left === 20, JSON.stringify(fire));
  const insurance = env.data.due_soon.find((r) => /Two-wheeler/.test(r.what));
  assert(insurance && insurance.days_left === 12, JSON.stringify(insurance));
  const warranty = env.data.overdue.find((r) => /warranty/.test(r.what));
  assert(warranty && warranty.warranty === true && warranty.days_left === -40, JSON.stringify(warranty));
  assert(/not in this list/.test(env.data.reading), env.data.reading);
});

await check('a renewal with no date is refused, not filed undated', async () => {
  const env = await call('add_renewal', { what: 'Something' });
  assert(env.error?.code === 'BAD_ARGUMENTS', `${env.error?.code}`);
});

console.log('\nsubscriptions');
await check('a yearly charge is divided by twelve and the totals say so', async () => {
  const env = await call('read_subscriptions', {});
  assert(env.status === 'ok', `${env.status} ${env.error?.message || ''}`);
  const zoho = env.data.subscriptions.find((s) => /Zoho/.test(s.service));
  assert(zoho && zoho.cycle === 'yearly', JSON.stringify(zoho));
  assert(/₹749\.17/.test(zoho.monthly_display), zoho.monthly_display);
  assert(/₹8,990\.00/.test(zoho.yearly_display), zoho.yearly_display);
  assert(env.data.next_charge && env.data.next_charge.in_days === 2, JSON.stringify(env.data.next_charge));
  assert(/₹2,567\.17/.test(env.data.monthly_total_display), env.data.monthly_total_display);
});

await check('a subscription is added behind the gate and moves the monthly total', async () => {
  const before = (await call('read_subscriptions', {})).data.monthly_total_display;
  const env = await gated('add_subscription', { service: 'Spotify', amount_paise: 11900, cycle: 'monthly', next_on: inDays(9) }, 'evd_subscriptions');
  assert(env.data.subscription.amount_display === '₹119.00', env.data.subscription.amount_display);
  assert(env.data.monthly_total_display !== before, 'the monthly total did not move');
  const all = await call('read_subscriptions', { status: 'all' });
  assert(all.data.count === 5, `${all.data.count} subscription(s)`);
});

console.log('\nnotices');
await check('a notice is filed with the date it asks something by, and the late one is named', async () => {
  await gated('file_notice', { source: 'school', title: 'Fee instalment due', action_by: inDays(6), action: 'Pay the second instalment' }, 'evd_notices');
  const env = await call('read_notices', { days_ahead: 30 });
  assert(env.status === 'ok', env.status);
  const fee = env.data.notices.find((n) => /Fee instalment/.test(n.title));
  assert(fee && fee.days_to_act === 6, JSON.stringify(fee));
  const late = env.data.overdue.find((n) => /Maintenance/.test(n.title));
  assert(late && late.overdue === true, JSON.stringify(env.data.overdue));
  assert(/never photographed is invisible/.test(env.data.reading), env.data.reading);
});

console.log('\nparcels');
await check('a parcel is tracked with its expected day and the return window closing', async () => {
  await gated('add_delivery', { item: 'Mixer grinder', vendor: 'Croma', expected_on: inDays(4), return_by: inDays(2) }, 'evd_deliveries');
  const env = await call('read_deliveries', {});
  assert(env.status === 'ok', env.status);
  const mixer = env.data.parcels.find((p) => /Mixer/.test(p.item));
  assert(mixer && mixer.days_to_expected === 4, JSON.stringify(mixer));
  assert(env.data.returns_closing.some((p) => /Mixer/.test(p.item)), JSON.stringify(env.data.returns_closing.map((p) => p.item)));
  const shoes = env.data.late.find((p) => /shoes/.test(p.item));
  assert(shoes && shoes.return_days_left === 2, JSON.stringify(shoes));
  assert(/courier that reschedules does not update this row/.test(env.data.reading), env.data.reading);
});

console.log('\nthe list that comes round');
await check('a repeating item stays on the list and rolls to its next date when bought', async () => {
  const before = await call('read_household_list', {});
  const milk = before.data.due_now.find((i) => /Milk/.test(i.item));
  assert(milk && milk.cadence === 'weekly', JSON.stringify(milk));
  const env = await gated('mark_list_item_bought', { item: 'Milk' }, 'evd_list');
  assert(env.data.rolled_to === inDays(7), String(env.data.rolled_to));
  const after = await call('read_household_list', {});
  const milkAgain = after.data.items.find((i) => /Milk/.test(i.item));
  assert(milkAgain && milkAgain.last_bought_on === ymd(new Date()), JSON.stringify(milkAgain));
  assert(!after.data.due_now.some((i) => /Milk/.test(i.item)), 'milk is still due now after being bought');
});

await check('a one-off item is closed when bought, not rolled', async () => {
  const env = await gated('mark_list_item_bought', { item: 'LED bulbs' }, 'evd_list');
  assert(env.data.rolled_to === null, String(env.data.rolled_to));
  assert(env.data.item.status === 'bought', env.data.item.status);
  const list = await call('read_household_list', {});
  assert(!list.data.items.some((i) => /LED/.test(i.item)), 'a bought one-off is still on the list');
});

await check('marking an item that is not on the list is refused before the yes', async () => {
  const env = await call('mark_list_item_bought', { item: 'Dragon fruit' });
  assert(env.error?.code === 'ITEM_NOT_FOUND', env.error?.code);
});

console.log('\nwho is coming');
await check('the agreed visit and the silent vendor are both read', async () => {
  const env = await call('read_visits_upcoming', { days_ahead: 30 });
  assert(env.status === 'ok', env.status);
  const visit = env.data.visits.find((v) => /Shakil/.test(v.vendor_name));
  assert(visit && visit.days_away === 2, JSON.stringify(env.data.visits));
  assert(env.data.waiting_on_a_reply.length >= 1, JSON.stringify(env.data.waiting_on_a_reply));
  assert(/Recorded visits only/.test(env.data.reading), env.data.reading);
});

console.log('\nthe links out');
await check('the Uber link carries the documented parameters and the destination coordinates', async () => {
  const env = await call('ride_link', { to: 'Connaught Place', to_lat: 28.6315, to_lon: 77.2167 });
  assert(env.status === 'ok', `${env.status} ${env.error?.message || ''}`);
  const u = env.data.universal_link;
  assert(u.startsWith('https://m.uber.com/ul/?action=setPickup'), u);
  assert(u.includes('dropoff%5Blatitude%5D=28.6315'), u);
  assert(u.includes('dropoff%5Blongitude%5D=77.2167'), u);
  assert(u.includes('dropoff%5Bnickname%5D=Connaught+Place'), u);
  assert(u.includes('pickup=my_location'), u);
  assert(env.data.app_link.startsWith('uber://?action=setPickup'), env.data.app_link);
  assert(env.data.destination_pinned === true, 'a pinned destination was reported as unpinned');
  assert(/Nothing was booked/.test(env.data.next), env.data.next);
});

await check('a destination with no coordinates is named but said to be unpinned', async () => {
  const env = await call('ride_link', { to: 'Sector 15 market' });
  assert(env.data.destination_pinned === false, 'an unpinned destination was reported as pinned');
  assert(/will ask the rider to pick the exact place/.test(env.data.how), env.data.how);
});

await check('half a coordinate is refused rather than putting a pin in the wrong place', async () => {
  const env = await call('ride_link', { to: 'Somewhere', to_lat: 28.6 });
  assert(env.error?.code === 'HALF_A_PIN', env.error?.code);
});

await check('the platform search links are the exact shapes that were verified', async () => {
  const env = await call('open_platform_search', { query: 'biryani', kind: 'food' });
  assert(env.status === 'ok', env.status);
  assert(env.data.links.length === 1, JSON.stringify(env.data.links));
  assert(env.data.links[0].url === 'https://www.swiggy.com/search?query=biryani', env.data.links[0].url);
  const groc = await call('open_platform_search', { query: 'milk', kind: 'groceries' });
  const urls = groc.data.links.map((l) => l.url);
  assert(urls.includes('https://blinkit.com/s/?q=milk'), urls.join(','));
  assert(urls.includes('https://www.bigbasket.com/ps/?q=milk'), urls.join(','));
  const shop = await call('open_platform_search', { query: 'ceiling fan', kind: 'shopping' });
  assert(shop.data.links[0].url === 'https://www.flipkart.com/search?q=ceiling%20fan', shop.data.links[0].url);
  assert(env.data.not_offered.length >= 5, JSON.stringify(env.data.not_offered));
  assert(env.data.not_offered.every((d) => d.why && d.why.length > 20), JSON.stringify(env.data.not_offered));
});

await check('the link catalogue says what was checked and what was dropped', async () => {
  const env = await call('read_platform_links', {});
  assert(env.status === 'ok', env.status);
  assert(env.data.wired.length === 4, `${env.data.wired.length} wired`);
  for (const w of env.data.wired) {
    assert(w.verified && /2026-12-11/.test(w.verified), JSON.stringify(w));
    assert(w.shape.includes('<term>'), w.shape);
  }
  const names = env.data.dropped.map((d) => d.platform || d.name);
  for (const n of ['Amazon.in', 'Zomato', 'Zepto', 'IRCTC', 'MakeMyTrip', 'Practo', 'Urban Company']) {
    assert(names.includes(n), `${n} is not named as dropped`);
  }
  assert(/nothing here reads as working when it is not/.test(env.data.reading), env.data.reading);
});

console.log('\nthe guardrails');
await check('every new everyday tool is real, and every A tool stops for a yes', async () => {
  const names = ['add_renewal', 'read_renewals', 'add_subscription', 'read_subscriptions', 'file_notice', 'read_notices', 'add_delivery', 'read_deliveries', 'add_list_item', 'read_household_list', 'mark_list_item_bought', 'read_visits_upcoming', 'ride_link', 'open_platform_search', 'read_platform_links', 'pdf_merge', 'pdf_split', 'images_to_pdf', 'qr_code', 'word_count', 'tidy_list', 'convert_units', 'resize_image', 'convert_image', 'compress_pdf', 'rules'];
  for (const n of names) {
    const t = tool(n);
    assert(t, `${n} is not on the everyday server`);
    assert(t.built === 'real', `${n} is ${t.built}`);
    if (String(t.scope).includes('A')) assert(typeof t.approvalSpec === 'function', `${n} can act with no approval step`);
  }
  assert(V.tools.length === 17, `${V.tools.length} tools on the area`);
});

await check('no link tool spends money or books anything', async () => {
  for (const n of ['ride_link', 'open_platform_search', 'read_platform_links']) {
    const t = tool(n);
    // Scope and the yes are per action now: these three are reads on a tool that
    // also carries a write, and reading must never raise an approval.
    assert(t.scopeFor({}) === 'R', `${n} is ${t.scopeFor({})}`);
    assert(t.requiresApproval({}) === false, `${n} has an approval step, so it does something`);
  }
});

console.log(`\n${pass} passed, ${fail} failed\n`);
process.exit(fail ? 1 : 0);
