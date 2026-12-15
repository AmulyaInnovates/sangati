#!/usr/bin/env node
// Point a signed-in person's records at the book they already live in.
//
// One row, written once: a Clerk subject and the account whose snapshot holds
// their records. It exists because records filed before the session decided the
// book sit under another account name, and the bytes are sealed at rest under
// that name, so a binding is cheaper and safer than decrypting and re-sealing a
// whole book. The read path follows it for a verified session and for nothing
// else: a licence key never looks a binding up.
//
//   node scripts/bind-book.mjs --sub user_... --book preview --note "why"
//   node scripts/bind-book.mjs --sub user_... --book preview --dry-run
//
// Needs the deployment's database URL in the environment, the same one the app
// uses: SANGATI_DB_URL, DATABASE_URL or POSTGRES_URL.

import { withDurable, durableUrl } from '../src/shared/book-store.mjs';
import { bindBook, bookAccountFor, BINDINGS } from '../src/shared/book-binding.mjs';

function arg(name, fallback = null) {
  const i = process.argv.indexOf(`--${name}`);
  return i > -1 && process.argv[i + 1] && !process.argv[i + 1].startsWith('--') ? process.argv[i + 1] : fallback;
}
const sub = arg('sub');
const book = arg('book');
const note = arg('note', null);
const dry = process.argv.includes('--dry-run');

if (!sub || !book) {
  console.error('usage: node scripts/bind-book.mjs --sub <clerk-sub> --book <book account> [--note "why"] [--dry-run]');
  process.exit(2);
}
if (!durableUrl()) {
  console.error('no database URL in the environment (SANGATI_DB_URL, DATABASE_URL or POSTGRES_URL)');
  process.exit(2);
}

const out = await withDurable(async (client) => {
  await client.query(`CREATE TABLE IF NOT EXISTS ${BINDINGS} (sub TEXT PRIMARY KEY, book_account TEXT NOT NULL, bound_at TIMESTAMPTZ NOT NULL DEFAULT now(), note TEXT)`);
  const before = await bookAccountFor(sub, { client });
  if (dry) return { before, after: before, written: false };
  const res = await bindBook({ sub, bookAccount: book, note }, { client });
  const after = await bookAccountFor(sub, { client });
  return { before, after, written: res.created === true, result: res };
});

console.log(JSON.stringify({ dry_run: dry, sub, book, ...out }, null, 2));
process.exit(out.result && out.result.ok === false ? 1 : 0);
