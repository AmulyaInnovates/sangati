// Run one story against the real server and write out/<domain>/story.json.
//
//   node demo/video/make.mjs              (all six, one process each)
//   node demo/video/make.mjs business     (just one)
//
// Each story runs in its own process: the store is a module-level singleton, so a
// second book in the same process would keep reading the first one's file.
import { execFileSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { ROOT } from './lib.mjs';
import { STORIES } from './stories.mjs';

const TIMING = { title: 3.5, step: 5, yes: 4, close: 4.5 };

async function one(domain) {
  const run = STORIES[domain];
  if (!run) throw new Error(`no story for "${domain}"`);
  const story = await run();
  const dir = resolve(ROOT, 'demo/video/out', domain);
  mkdirSync(dir, { recursive: true });
  writeFileSync(resolve(dir, 'story.json'), `${JSON.stringify(story, null, 2)}\n`);
  const secs = story.scenes.reduce((n, s) => n + (TIMING[s.kind] ?? 4), 0);
  console.log(`${domain}: ${story.scenes.length} scenes, ${secs.toFixed(1)}s → demo/video/out/${domain}/story.json`);
}

const args = process.argv.slice(2);
if (args[0] === '--one') {
  await one(args[1]);
} else {
  const domains = args.length ? args : Object.keys(STORIES);
  for (const domain of domains) {
    execFileSync(process.execPath, ['--disable-warning=ExperimentalWarning', fileURLToPath(import.meta.url), '--one', domain], {
      cwd: ROOT, stdio: ['ignore', 'inherit', 'inherit'],
    });
  }
}
process.exit(0);
