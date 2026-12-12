#!/usr/bin/env node
// Re-seal every health file already on the deployment.
//
// SANGATI_HEALTH_KEY was never set on the hosted site, so every report filed
// before it existed sits in the clear in the file store. This walks each account's
// book, seals each health file that is not already sealed, stores the sealed bytes
// and points the row at them. It prints counts and ids, never content.
//
// It is safe to run twice: a file that already starts with the sealed marker is
// left exactly as it is.
//
//   node scripts/reseal-health.mjs            # reports what it would do
//   node scripts/reseal-health.mjs --write    # does it

import { readFileSync } from 'node:fs';
import { sealBytes, healthKey } from '../src/shared/sealed.mjs';

const WRITE = process.argv.includes('--write');

const url = process.env.DATABASE_URL || (/^\s*DATABASE_URL\s*=\s*['"]?([^'"\n]+)/m.exec(readFileSync(new URL('../.env.neon', import.meta.url), 'utf8')) || [])[1];
if (!url) {
  console.error('no DATABASE_URL: set it, or keep .env.neon beside the repo');
  process.exit(2);
}
process.env.DATABASE_URL = String(url).trim();

if (!healthKey()) {
  console.error('SANGATI_HEALTH_KEY is not set in this shell. Re-sealing without it would write files nobody can open. Nothing was done.');
  process.exit(2);
}

const pg = (await import('pg')).default;
const { all, run } = await import('../src/shared/db.mjs');
const { withBook } = await import('../src/shared/book-store.mjs');
const { getFile, putFile } = await import('../src/shared/file-store.mjs');

const client = new pg.Client({ connectionString: process.env.DATABASE_URL, ssl: { rejectUnauthorized: false } });
await client.connect();
const { rows: accounts } = await client.query('SELECT DISTINCT account FROM book_snapshots ORDER BY account');
await client.end();

console.log(`${WRITE ? 're-sealing' : 'checking'} ${accounts.length} account(s)`);
let sealed = 0;
let already = 0;
let missing = 0;

for (const { account } of accounts) {
  await withBook(async () => {
    const rows = all("SELECT id, title, file_id, file_path FROM hlt_records WHERE file_id IS NOT NULL OR file_path IS NOT NULL");
    for (const row of rows) {
      if (!row.file_id) {
        // A path from before the file store existed: there is nothing in the store
        // to seal, and on a hosted function that path is long gone.
        missing += 1;
        console.log(`  ${account} ${row.id}: no stored file (a path only), left as it is`);
        continue;
      }
      const kept = await getFile(row.file_id, account);
      if (!kept) {
        missing += 1;
        console.log(`  ${account} ${row.id}: the stored file ${row.file_id} is not in the store`);
        continue;
      }
      if (kept.buffer.subarray(0, 4).toString('latin1') === 'SGL1') {
        already += 1;
        continue;
      }
      const sealedBytes = sealBytes(kept.buffer);
      if (!WRITE) {
        console.log(`  ${account} ${row.id}: would seal ${kept.byte_size} bytes`);
        sealed += 1;
        continue;
      }
      const fresh = await putFile({ account, name: `${kept.name}.sealed`, mime: 'application/octet-stream', bytes: sealedBytes });
      run('UPDATE hlt_records SET file_id = ?, file_path = NULL WHERE id = ?', fresh.id, row.id);
      sealed += 1;
      console.log(`  ${account} ${row.id}: sealed, ${kept.byte_size} bytes to ${fresh.byte_size}`);
    }
  }, { account });
}

console.log(`\n${WRITE ? 'sealed' : 'would seal'} ${sealed}, already sealed ${already}, no stored file ${missing}`);
