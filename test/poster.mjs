#!/usr/bin/env node
// The poster maker: a sentence in, a real PDF at the exact canvas size and an SVG
// of the same layout out. Both are opened, and both have to carry the headline,
// the kicker, the subline and the footer, at the size that was asked for.
//
//   node test/poster.mjs

import { mkdtempSync, readFileSync, readdirSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const dir = mkdtempSync(join(tmpdir(), 'sangati-poster-'));
process.env.SANGATI_DB = join(dir, 'test.db');
process.env.SANGATI_OUTBOX = join(dir, 'outbox');
process.env.SANGATI_LOG_DIR = join(dir, 'logs');
process.env.SANGATI_DOC_DIR = join(dir, 'documents');
process.env.SANGATI_ROOT = dir;

const { VERTICALS_BY_ID } = await import('../src/shared/verticals.mjs');
const { dispatch } = await import('../src/shared/registry.mjs');
const { ScopeSet } = await import('../src/shared/scopes.mjs');
const { docDir } = await import('../src/shared/doc-dir.mjs');

let pass = 0;
let fail = 0;
async function check(name, fn) {
  try { await fn(); pass += 1; console.log(`  ok    ${name}`); }
  catch (err) { fail += 1; console.log(`  FAIL  ${name} -> ${err.message}`); }
}
const assert = (cond, msg) => { if (!cond) throw new Error(msg || 'assertion failed'); };

const E = VERTICALS_BY_ID.everyday;
const poster = E.tools.find((t) => t.name === 'poster');
const grants = new ScopeSet(['everyday:R', 'everyday:D', 'everyday:A']);
const call = (args) => dispatch({ vertical: E, tool: poster, args, grants, caller: 'test' });
// The scratch copy is kept with a timestamp in front of the name, so the file is
// found by the name the tool handed back.
const kept = (name) => {
  const hit = readdirSync(docDir()).find((f) => f.endsWith(name));
  if (!hit) throw new Error(`no kept file ending ${name}`);
  return join(docDir(), hit);
};

console.log('\nthe poster maker');

await check('a square poster comes back as a PDF and an SVG, both at 1080 square', async () => {
  const env = await call({
    op: 'make',
    headline: 'Build it on a Saturday',
    kicker: 'Alpha Forge · workshop',
    subline: 'One room, twelve people, and a thing that works by evening.',
    footer: '@alphaforge',
  });
  assert(env.status === 'ok', `${env.status} ${env.error?.code || ''} ${env.error?.message || ''}`);
  assert(env.data.width === 1080 && env.data.height === 1080, `${env.data.width}x${env.data.height}`);
  assert(env.data.document && env.data.document.name.endsWith('.pdf'), 'no PDF came back');
  assert(env.data.image && env.data.image.name.endsWith('.svg'), 'no SVG came back');
});

await check('the PDF opens, is the size asked for, and carries every line', async () => {
  const env = await call({ op: 'make', headline: 'Build it on a Saturday', kicker: 'Alpha Forge · workshop', subline: 'One room, twelve people, and a thing that works by evening.', footer: '@alphaforge' });
  const path = kept(env.data.document.name);
  const info = execFileSync('pdfinfo', [path], { encoding: 'utf8' });
  const size = /Page size:\s+([\d.]+) x ([\d.]+) pts/.exec(info);
  assert(size, `no page size in: ${info.slice(0, 200)}`);
  assert(Math.round(Number(size[1])) === 1080 && Math.round(Number(size[2])) === 1080, `page is ${size[1]}x${size[2]}`);
  const text = execFileSync('pdftotext', [path, '-'], { encoding: 'utf8' });
  // The headline is set in lines that fit the width, so it is checked line by line.
  for (const line of ['Build it on', 'a Saturday', 'ALPHA FORGE', 'One room, twelve people', '@alphaforge', 'sangati']) {
    assert(text.includes(line), `"${line}" is missing from the PDF`);
  }
});

await check('the SVG is the same layout: same size, same words, and it parses', async () => {
  const env = await call({ op: 'make', headline: 'Build it on a Saturday', kicker: 'Alpha Forge · workshop', subline: 'One room, twelve people, and a thing that works by evening.', footer: '@alphaforge' });
  const svg = readFileSync(kept(env.data.image.name), 'utf8');
  assert(/<svg[^>]*width="1080"[^>]*height="1080"/.test(svg), 'the SVG is not 1080x1080');
  for (const line of ['Build it on', 'a Saturday', 'ALPHA FORGE', 'One room, twelve people', '@alphaforge', 'sangati']) {
    assert(svg.includes(line), `"${line}" is missing from the SVG`);
  }
  assert((svg.match(/<text /g) || []).length >= 4, 'the SVG has fewer than four lines of type');
});

await check('a story is 1080 by 1920, and a thumbnail 1280 by 720', async () => {
  const story = await call({ op: 'make', headline: 'Tomorrow, 6pm', size: 'story' });
  assert(story.status === 'ok', `${story.error?.code || ''}`);
  assert(story.data.width === 1080 && story.data.height === 1920, `${story.data.width}x${story.data.height}`);
  const info = execFileSync('pdfinfo', [kept(story.data.document.name)], { encoding: 'utf8' });
  assert(/Page size:\s+1080 x 1920 pts/.test(info), 'the story PDF is not 1080x1920');
  const thumb = await call({ op: 'make', headline: 'How I built it in a day', size: 'thumbnail' });
  assert(thumb.data.width === 1280 && thumb.data.height === 720, `${thumb.data.width}x${thumb.data.height}`);
});

await check('a headline that will not fit is refused, and nothing is made', async () => {
  const long = 'A headline that goes on and on about every single thing that happened at the workshop on Saturday and never stops at all because it keeps adding words';
  const env = await call({ op: 'make', headline: long });
  assert(env.error?.code === 'HEADLINE_TOO_LONG', `${env.status} ${env.error?.code || ''}`);
  assert(!env.data, 'a poster came back for a headline that cannot fit');
});

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
