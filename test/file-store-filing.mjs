#!/usr/bin/env node
// Filing a report or a document where the deployment can actually keep it.
//
// A hosted function's own directory is read-only, so a filing that copies the
// bytes into data/ works on a laptop and fails for every buyer. The row now
// records the durable store's id, and reading it back goes through that id. This
// checks the two halves that do not need Postgres: the row keeps the id and stops
// pretending a local copy exists, and the read path takes the bytes from the store
// when it is handed them.
//
//   node test/file-store-filing.mjs

import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const dir = mkdtempSync(join(tmpdir(), 'sangati-filing-'));
process.env.SANGATI_DB = join(dir, 'test.db');
process.env.SANGATI_OUTBOX = join(dir, 'outbox');
process.env.SANGATI_LOG_DIR = join(dir, 'logs');
process.env.SANGATI_ROOT = dir;
delete process.env.SANGATI_HEALTH_KEY;

const { ensureSeeded } = await import('../src/shared/db.mjs');
await ensureSeeded();
const health = await import('../src/verticals/health/store.mjs');
const everyday = await import('../src/verticals/everyday/store.mjs');

let pass = 0;
let fail = 0;
async function check(name, fn) {
  try { await fn(); pass += 1; console.log(`  ok    ${name}`); }
  catch (err) { fail += 1; console.log(`  FAIL  ${name} -> ${err.message}`); }
}
const assert = (cond, msg) => { if (!cond) throw new Error(msg || 'assertion failed'); };

const report = join(dir, 'lab-report.txt');
writeFileSync(report, 'haemoglobin 13.4 g/dL\nfasting glucose 92 mg/dL\n');
const warranty = join(dir, 'warranty.txt');
writeFileSync(warranty, 'Warranty on the water purifier, five years, installer Gupta Services.\n');

console.log('\nfiling where the deployment can keep it');

await check('a health report filed into the store keeps the id, and the row stops claiming a local copy', async () => {
  const out = health.fileRecord({
    kind: 'lab_report', title: 'Uploaded lab report', fromPath: report, fileId: 'f_aaaabbbbcc',
  });
  assert(out.record.file_id === 'f_aaaabbbbcc', `file_id ${out.record.file_id}`);
  assert(!out.record.file_path, `the row still points at a local copy: ${out.record.file_path}`);
  assert(/^[0-9a-f]{64}$/.test(out.record.sha256 || ''), 'no hash of what was filed');
});

await check('reading that report back goes through the bytes the store hands over', async () => {
  const row = health.records({ kind: 'lab_report', limit: 5 }).find((r) => r.title === 'Uploaded lab report');
  assert(row, 'the record is not in the store');
  const out = health.recordText({ recordId: row.id, bytes: Buffer.from('haemoglobin 13.4 g/dL\n') });
  assert(out.text === 'haemoglobin 13.4 g/dL\n', `text ${JSON.stringify(out.text)}`);
  assert(out.sealed === false, 'an unsealed file came back marked sealed');
});

await check('a record whose bytes are only in the store says so, instead of reading the disk', async () => {
  const row = health.records({ kind: 'lab_report', limit: 5 }).find((r) => r.title === 'Uploaded lab report');
  const out = health.recordText({ recordId: row.id });
  assert(out.text === null, `read text from somewhere: ${out.text}`);
  assert(/file store/.test(out.note || ''), `note does not name the store: ${out.note}`);
});

await check('a document filed into the store keeps the id too', async () => {
  const doc = everyday.fileDocument({
    title: 'Water purifier warranty', kind: 'warranty', fromPath: warranty, expiresOn: '2031-01-31', fileId: 'f_ddddeeeeff',
  });
  assert(doc.file_id === 'f_ddddeeeeff', `file_id ${doc.file_id}`);
  assert(!doc.file_path, `the row still points at a local copy: ${doc.file_path}`);
});

await check('that document is indexed from the bytes, not from a path', async () => {
  const doc = everyday.documents({ query: "water purifier" })[0]
    ;
  assert(doc, 'the document is not in the store');
  const out = everyday.indexDocument({ documentId: doc.id, bytes: Buffer.from('Warranty on the water purifier, five years, installer Gupta Services.\n') });
  assert(out.indexed === true, `not indexed: ${out.reason}`);
  assert(out.chars > 20, `${out.chars} characters`);
  assert(/purifier/.test(out.keywords || ''), `keywords ${out.keywords}`);
});

await check('a store-backed document with no bytes handed over is reported, not silently skipped', async () => {
  const doc = everyday.documents({ query: "water purifier" })[0];
  const out = await everyday.indexStoredDocument({ documentId: doc.id, account: null });
  assert(out.indexed === false, 'indexed a document it could not read');
  assert(/no file is stored/.test(out.reason), `reason ${out.reason}`);
});

await check('resealing reports what it cannot reach instead of throwing', async () => {
  const out = await health.resealRecords({ account: 'acct' });
  assert(out.sealed === 0, `${out.sealed} sealed with no store behind it`);
  assert(out.no_stored_file >= 1, `no record was counted as unreachable: ${JSON.stringify(out)}`);
  assert(/AES-256-GCM|stored as it is/.test(out.encryption.how), 'the answer does not say how files are kept');
});

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
