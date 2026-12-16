#!/usr/bin/env node
// The page and the catalogue say the same thing.
//
// The page is hand-written HTML; the API and the catalogue generator read
// CATALOGUE. Those two drifted once, and a page that quotes a number the product
// does not have is a lie in the shop window. This test reads the page's own markup
// and holds it to the catalogue, row by row.
//
//   node test/counts.mjs

import { readFileSync } from 'node:fs';
import { CATALOGUE, TOTAL_TOOLS, TOTAL_ACTIONS } from '../src/shared/catalogue.mjs';

let pass = 0;
let fail = 0;
async function check(name, fn) {
  try { await fn(); pass += 1; console.log(`  ok    ${name}`); }
  catch (err) { fail += 1; console.log(`  FAIL  ${name} -> ${err.message}`); }
}
function assert(cond, msg) { if (!cond) throw new Error(msg); }

const page = readFileSync(new URL('../public/index.html', import.meta.url), 'utf8');

console.log('the page against the catalogue');

await check('the proof strip carries the real totals', () => {
  const m = /<p class="v" id="live-tools">(\d+)<\/p><p class="k">tools · <span id="live-actions">(\d+)<\/span> actions<\/p>/.exec(page);
  assert(m, 'the proof strip was not found');
  assert(Number(m[1]) === TOTAL_TOOLS, `page says ${m[1]} tools, catalogue has ${TOTAL_TOOLS}`);
  assert(Number(m[2]) === TOTAL_ACTIONS, `page says ${m[2]} actions, catalogue has ${TOTAL_ACTIONS}`);
});

await check('the proof strip counts the areas it actually has', () => {
  const m = /<p class="v">(\d+)<\/p><p class="k">areas<\/p>/.exec(page);
  assert(m, 'the areas cell was not found');
  assert(Number(m[1]) === CATALOGUE.length, `page says ${m[1]} areas, catalogue has ${CATALOGUE.length}`);
});

await check('every area row carries that area\'s real counts', () => {
  const rows = [...page.matchAll(/<span class="name">([^<]+)<\/span><span class="docs">[^<]*<\/span><span class="count"><span class="c1">(\d+) tools<\/span><span class="c2">(\d+) actions<\/span><\/span>/g)]
    .map((m) => ({ name: m[1].toLowerCase(), tools: Number(m[2]), actions: Number(m[3]) }));
  assert(rows.length === CATALOGUE.length, `page lists ${rows.length} areas, catalogue has ${CATALOGUE.length}`);
  for (const area of CATALOGUE) {
    const row = rows.find((r) => r.name === area.id);
    assert(row, `the page has no row for ${area.id}`);
    assert(row.tools === area.tools, `${area.id}: page says ${row.tools} tools, catalogue has ${area.tools}`);
    assert(row.actions === area.actions, `${area.id}: page says ${row.actions} actions, catalogue has ${area.actions}`);
  }
});

await check('the numbers the page shows are refreshed from browse.json, not typed once', () => {
  const browse = JSON.parse(readFileSync(new URL('../public/browse.json', import.meta.url), 'utf8'));
  for (const id of ['live-tools', 'live-actions', 'live-all-actions', 'live-hint-tools', 'live-hint-actions']) {
    assert(page.includes('id="' + id + '"'), `the page has no ${id} to fill from browse.json`);
  }
  assert(/fetch\('\/browse\.json'/.test(page), 'the page never reads browse.json for its counts');
  // The markup keeps a number as a fallback for a failed fetch. It has to be the
  // right one today, or the fallback is a lie the moment the fetch fails.
  const fallbackTools = /id="live-tools">(\d+)</.exec(page);
  const fallbackActions = /id="live-actions">(\d+)</.exec(page);
  assert(fallbackTools && Number(fallbackTools[1]) === browse.total_tools, `the fallback says ${fallbackTools && fallbackTools[1]} tools, the catalogue ${browse.total_tools}`);
  assert(fallbackActions && Number(fallbackActions[1]) === browse.total_actions, `the fallback says ${fallbackActions && fallbackActions[1]} actions, the catalogue ${browse.total_actions}`);
});

await check('the picker works from the same counts and the same ladder', () => {
  const tools = /const TOOLS = \{([^}]+)\}/.exec(page);
  assert(tools, 'the picker has no TOOLS map');
  for (const area of CATALOGUE) {
    const m = new RegExp(`${area.id}: (\\d+)`).exec(tools[1]);
    assert(m, `the picker has no entry for ${area.id}`);
    assert(Number(m[1]) === area.actions, `picker ${area.id}: ${m[1]} actions, catalogue has ${area.actions}`);
  }
  const ladder = /const LADDER = \[([^\]]+)\]/.exec(page);
  assert(ladder, 'the page has no ladder');
  const onPage = ladder[1].split(',').map((n) => Number(n.trim()));
  return import('../src/shared/licence.mjs').then(({ PAISE }) => {
    const inPaise = onPage.map((n) => Math.round(n * 100));
    assert(inPaise.join(',') === PAISE.join(','), `page ladder ${onPage.join(',')} vs licence ${PAISE.join(',')}`);
  });
});


await check('the catalogue and the licence module carry one ladder, and one set of counts', async () => {
  const { PAISE: fromLicence, AREAS } = await import('../src/shared/licence.mjs');
  const { PAISE: fromCatalogue } = await import('../src/shared/catalogue.mjs');
  const { VERTICALS } = await import('../src/shared/verticals.mjs');
  assert(fromCatalogue.join(',') === fromLicence.join(','), `catalogue ${fromCatalogue.join(',')} vs licence ${fromLicence.join(',')}`);
  assert(fromLicence.length === VERTICALS.length + 1, `${fromLicence.length - 1} prices for ${VERTICALS.length} areas`);
  assert(AREAS.length === VERTICALS.length, `${AREAS.length} areas in the licence module, ${VERTICALS.length} in the tree`);
  for (const area of CATALOGUE) {
    const v = VERTICALS.find((x) => x.id === area.id);
    assert(v, `the catalogue lists ${area.id}, the tree does not`);
    assert(v.tools.length === area.tools, `${area.id}: catalogue ${area.tools} tools, tree ${v.tools.length}`);
    const ops = v.tools.reduce((n, t) => n + (t.ops ? t.ops.length : 1), 0);
    assert(ops === area.actions, `${area.id}: catalogue ${area.actions} actions, tree ${ops}`);
  }
});

await check('every catalogue entry is a real tool with real ops, and nothing is a phantom', async () => {
  const { VERTICALS } = await import('../src/shared/verticals.mjs');
  const listed = new Set();
  for (const area of CATALOGUE) {
    const v = VERTICALS.find((x) => x.id === area.id);
    for (const t of v.tools) {
      listed.add(`${area.id}/${t.name}`);
      assert(Array.isArray(t.ops) && t.ops.length, `${area.id}/${t.name} has no ops`);
      assert(typeof t.scopeFor === 'function', `${area.id}/${t.name} has no scopeFor`);
      assert(typeof t.requiresApproval === 'function', `${area.id}/${t.name} has no approval check`);
    }
  }
  // And the other way: nothing in the tree that the catalogue does not count.
  const counted = CATALOGUE.reduce((n, a) => n + a.tools, 0);
  assert(counted === listed.size, `catalogue counts ${counted} tools, the tree has ${listed.size}`);
});


await check('the preview key file covers every area and every combination', async () => {
  const { readFileSync } = await import('node:fs');
  const file = JSON.parse(readFileSync(new URL('../public/demo-keys.json', import.meta.url), 'utf8'));
  const keys = file.keys || {};
  const areas = CATALOGUE.map((a) => a.id);
  const want = (1 << areas.length) - 1;
  assert(Object.keys(keys).length === want, `${Object.keys(keys).length} keys, ${want} combinations`);
  for (const id of areas) assert(keys[id], `no key for ${id} alone`);
  for (let mask = 1; mask < (1 << areas.length); mask += 1) {
    const combo = areas.filter((_, i) => mask & (1 << i)).join('+');
    assert(keys[combo], `no key for ${combo}`);
  }
  // And the page can name them: its AREA_ORDER must hold every area.
  const order = /let AREA_ORDER = \[([^\]]+)\]/.exec(page);
  assert(order, 'the page has no AREA_ORDER');
  for (const id of areas) assert(order[1].includes(`'${id}'`), `the page's AREA_ORDER has no ${id}`);
});

// The changelog is the first thing a reader opens, and it quoted 403 assertions
// while the suite was at 504. Its table is generated from the catalogue when it is
// written, and this holds it to the catalogue so it cannot drift again.
await check('the changelog names the counts the catalogue really has', () => {
  const log = readFileSync(new URL('../CHANGELOG.md', import.meta.url), 'utf8');
  const total = /\| \*\*All seven\*\* \| \*\*(\d+)\*\* \| \*\*(\d+)\*\* \|/.exec(log);
  assert(total, 'the changelog has no totals row');
  assert(Number(total[1]) === TOTAL_TOOLS, `changelog says ${total[1]} tools, catalogue has ${TOTAL_TOOLS}`);
  assert(Number(total[2]) === TOTAL_ACTIONS, `changelog says ${total[2]} actions, catalogue has ${TOTAL_ACTIONS}`);
  for (const area of CATALOGUE) {
    const row = new RegExp(`\\| ${area.name} \\| (\\d+) \\| (\\d+) \\|`).exec(log);
    assert(row, `the changelog has no row for ${area.name}`);
    assert(Number(row[1]) === area.tools, `${area.name}: changelog says ${row[1]} tools, catalogue has ${area.tools}`);
    assert(Number(row[2]) === area.actions, `${area.name}: changelog says ${row[2]} actions, catalogue has ${area.actions}`);
  }
});

// The browse panel reads public/browse.json, and the page promises a number in its
// button. Both are held to the catalogue, so the panel cannot show a tool the build
// does not have or a count the page disagrees with.
await check('the browse panel data is the catalogue, tool for tool', () => {
  const browse = JSON.parse(readFileSync(new URL('../public/browse.json', import.meta.url), 'utf8'));
  assert(browse.total_tools === TOTAL_TOOLS, `browse.json says ${browse.total_tools} tools, catalogue has ${TOTAL_TOOLS}`);
  assert(browse.total_actions === TOTAL_ACTIONS, `browse.json says ${browse.total_actions} actions, catalogue has ${TOTAL_ACTIONS}`);
  assert(browse.areas.length === CATALOGUE.length, `${browse.areas.length} areas, catalogue has ${CATALOGUE.length}`);
  for (const area of CATALOGUE) {
    const row = browse.areas.find((a) => a.id === area.id);
    assert(row, `browse.json has no ${area.id}`);
    assert(row.tools === area.tools, `${area.id}: browse.json says ${row.tools} tools, catalogue has ${area.tools}`);
    assert(row.actions === area.actions, `${area.id}: browse.json says ${row.actions} actions, catalogue has ${area.actions}`);
    assert(row.list.length === area.tools, `${area.id}: browse.json lists ${row.list.length} tools`);
    for (const t of row.list) {
      assert(t.name && t.title && Array.isArray(t.actions) && t.actions.length, `${area.id}: a tool with no name, title or actions`);
      assert(t.about && t.about.length > 10, `${area.id}.${t.name}: no line to show`);
    }
  }
});

await check('the browse button on the page promises the number it can actually show', () => {
  const m = /browse all (\d+) tools/.exec(page);
  assert(m, 'the page has no browse button');
  assert(Number(m[1]) === TOTAL_TOOLS, `the button says ${m[1]} tools, catalogue has ${TOTAL_TOOLS}`);
});

console.log(`\n${pass} passed, ${fail} failed\n`);
process.exit(fail ? 1 : 0);
