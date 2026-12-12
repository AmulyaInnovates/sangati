#!/usr/bin/env node
// Seal what is already in the database, once, after SANGATI_MASTER_KEY is set.
//
// Every book snapshot and every stored file written before this existed is in the
// clear. This walks both tables, seals anything that is not sealed yet, and leaves
// anything that is. It prints counts and accounts, never content.
//
// Safe to run twice. Run it with the master key in the environment:
//   DATABASE_URL=… SANGATI_MASTER_KEY=… node scripts/seal-at-rest.mjs --write

import { readFileSync } from 'node:fs';
import { isSealedAtRest, sealAtRest, atRestAvailable } from '../src/shared/at-rest.mjs';

const WRITE = process.argv.includes('--write');
const url = process.env.DATABASE_URL || (/^\s*DATABASE_URL\s*=\s*['"]?([^'"\n]+)/m.exec(readFileSync(new URL('../.env.neon', import.meta.url), 'utf8')) || [])[1];
if (!url) { console.error('no DATABASE_URL'); process.exit(2); }
if (!atRestAvailable()) { console.error('SANGATI_MASTER_KEY is not set. Nothing was done.'); process.exit(2); }

const pg = (await import('pg')).default;
const client = new pg.Client({ connectionString: String(url).trim(), ssl: { rejectUnauthorized: false } });
await client.connect();

const { rows: snaps } = await client.query('SELECT account, version, bytes FROM book_snapshots ORDER BY account');
let sealedSnaps = 0;
for (const row of snaps) {
  const stored = Buffer.from(row.bytes, 'base64');
  if (isSealedAtRest(stored)) { console.log(`  ${row.account}: snapshot already sealed`); continue; }
  if (!WRITE) { console.log(`  ${row.account}: would seal ${stored.length} bytes of snapshot`); sealedSnaps += 1; continue; }
  // The version goes up by one so any instance holding the old copy reloads it.
  await client.query('UPDATE book_snapshots SET bytes = $2, version = version + 1, updated_at = now() WHERE account = $1',
    [row.account, sealAtRest(stored, row.account).toString('base64')]);
  sealedSnaps += 1;
  console.log(`  ${row.account}: snapshot sealed, ${stored.length} bytes`);
}

const { rows: files } = await client.query('SELECT id, account, bytes FROM book_files ORDER BY created_at');
let sealedFiles = 0;
for (const row of files) {
  const stored = Buffer.from(row.bytes, 'base64');
  if (isSealedAtRest(stored)) continue;
  if (!WRITE) { sealedFiles += 1; continue; }
  await client.query('UPDATE book_files SET bytes = $2 WHERE id = $1', [row.id, sealAtRest(stored, row.account).toString('base64')]);
  sealedFiles += 1;
}

console.log(`\n${WRITE ? 'sealed' : 'would seal'} ${sealedSnaps} snapshot(s) and ${sealedFiles} file(s) of ${files.length}`);
await client.end();
