#!/usr/bin/env node
// Checks for the connector layer: the mapping, the dry run, the commit, the
// idempotency, the xlsx reader, the Sheets connector and the Tally path.
//
//   node test/connectors.mjs

import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

const dir = mkdtempSync(join(tmpdir(), 'sangati-conn-'));
process.env.SANGATI_DB = join(dir, 'test.db');
process.env.SANGATI_OUTBOX = join(dir, 'outbox');
process.env.SANGATI_LOG_DIR = join(dir, 'logs');
delete process.env.GOOGLE_SHEETS_ACCESS_TOKEN;

const { ensureSeeded, all, get } = await import('../src/shared/db.mjs');
const { loadMapping, mappingPath, loadRows, mapRows, runImport, syncNote, recentImports } = await import('../src/connectors/importer.mjs');
const { runSheetImport, fetchSheetRows } = await import('../src/connectors/sheets.mjs');
const { parseTallyXml, runTallyXml } = await import('../src/connectors/tally-xml.mjs');
const { dispatch } = await import('../src/shared/registry.mjs');
const { VERTICALS_BY_ID } = await import('../src/shared/verticals.mjs');
const { ScopeSet } = await import('../src/shared/scopes.mjs');

await ensureSeeded();

let pass = 0;
let fail = 0;
async function check(name, fn) {
  try {
    await fn();
    pass += 1;
    console.log(`  ok    ${name}`);
  } catch (err) {
    fail += 1;
    console.log(`  FAIL  ${name} -> ${err.message}`);
  }
}
function assert(cond, msg) { if (!cond) throw new Error(msg); }

const vyapar = loadMapping(mappingPath('vyapar'));
const tally = loadMapping(mappingPath('tally'));
const csv = resolve('demo/data/vyapar-export.csv');
const xlsxFile = resolve('demo/data/vyapar-export.xlsx');
const parties = resolve('demo/data/vyapar-parties.csv');
const invoiceCount = () => all('SELECT count(*) AS n FROM biz_invoices')[0].n;
const customerCount = () => all('SELECT count(*) AS n FROM biz_customers')[0].n;

console.log('the mapping, and what it refuses');
await check('a Vyapar export maps into the normalised invoice fields', async () => {
  const { rows } = loadRows(csv);
  const { records, problems, header } = mapRows(rows, vyapar.entities.invoices, 'invoices');
  assert(header[0] === 'Invoice No', `header ${header[0]}`);
  assert(records.length === 4, `${records.length} records`);
  assert(problems.length === 0, JSON.stringify(problems[0]));
  assert(records[0].amount === 485000, `amount ${records[0].amount}`);
  assert(records[0].issued_on === '2026-10-10', `date ${records[0].issued_on}`);
});

await check('a mapping that names a column the file does not have reads nothing and says so', async () => {
  const { rows } = loadRows(csv);
  const bad = { columns: { ...vyapar.entities.invoices.columns, amount: ['Grand Total INR'] } };
  const out = mapRows(rows, bad, 'invoices');
  assert(out.records.length === 0, 'it read records anyway');
  assert(/cannot be mapped/.test(out.problems[0].reason), out.problems[0].reason);
  assert(/amount/.test(out.problems[0].reason), out.problems[0].reason);
});

await check('a value it cannot read is a problem, never a guess', async () => {
  const rows = [['Invoice No', 'Party Name', 'Total'], ['INV-X', 'Ramesh Yadav', 'about four thousand']];
  const out = mapRows(rows, vyapar.entities.invoices, 'invoices');
  assert(out.records.length === 0, 'it made up an amount');
  assert(/not an amount/.test(out.problems[0].reason), out.problems[0].reason);
});

console.log('\nthe dry run');
let dry = null;
const before = invoiceCount();

await check('a dry run computes the diff and writes nothing to the book', async () => {
  dry = runImport({ sourceKey: 'vyapar', sourceLabel: 'Vyapar export', entity: 'invoices', mapping: vyapar.entities.invoices, file: csv, mode: 'dry' });
  assert(dry.mode === 'dry', dry.mode);
  assert(dry.rows_read === 4, `rows_read ${dry.rows_read}`);
  assert(dry.would.create >= 1, `create ${dry.would.create}`);
  assert(invoiceCount() === before, 'the dry run wrote invoices');
});

await check('a row whose customer does not exist is a problem, not an invented customer', async () => {
  const p = dry.problems.find((x) => x.field === 'customer');
  assert(p, `no customer problem: ${JSON.stringify(dry.problems)}`);
  assert(/Meena Kumari/.test(p.reason), p.reason);
  assert(!get('SELECT * FROM biz_customers WHERE name = ?', 'Meena Kumari'), 'it created the customer anyway');
});

await check('the dry run is on the record, marked as a dry run', async () => {
  const row = get("SELECT * FROM conn_runs WHERE source_key = 'vyapar' ORDER BY started_at DESC LIMIT 1");
  assert(row && row.mode === 'dry', JSON.stringify(row));
  const aud = get("SELECT * FROM audit_log WHERE caller = 'connector:vyapar' ORDER BY rowid DESC LIMIT 1");
  assert(aud && aud.code === 'DRY_RUN', JSON.stringify(aud));
});

console.log('\nthe commit, and doing it twice');
await check('the commit writes exactly what the dry run said it would', async () => {
  const out = runImport({ sourceKey: 'vyapar', sourceLabel: 'Vyapar export', entity: 'invoices', mapping: vyapar.entities.invoices, file: csv, mode: 'commit' });
  assert(out.committed, 'nothing was committed');
  assert(invoiceCount() === before + dry.would.create, `${invoiceCount() - before} written, preview said ${dry.would.create}`);
  const created = get('SELECT * FROM biz_invoices WHERE number = ?', 'VYP-7002');
  assert(created, 'the new invoice is not there');
  assert(created.amount_paise === 120000, `amount ${created.amount_paise}`);
  assert(created.status === 'open', created.status);
});

await check('a second sync of the same file creates nothing', async () => {
  const n = invoiceCount();
  const again = runImport({ sourceKey: 'vyapar', sourceLabel: 'Vyapar export', entity: 'invoices', mapping: vyapar.entities.invoices, file: csv, mode: 'commit' });
  assert(again.would.create === 0, `${again.would.create} created on the second pass`);
  assert(again.would.update === 0, `${again.would.update} updated on the second pass`);
  assert(invoiceCount() === n, 'the second pass changed the book');
});

await check('the commit left an audit row that says what changed', async () => {
  const aud = get("SELECT * FROM audit_log WHERE caller = 'connector:vyapar' AND code IS NULL ORDER BY rowid DESC LIMIT 1");
  assert(aud, 'no commit audit row');
  assert(/create/.test(aud.summary), aud.summary);
});

await check('the source now carries a sync time that a read can report', async () => {
  const note = syncNote();
  assert(note.last_sync_at, 'no sync time');
  assert(note.sources.some((s) => s.key === 'vyapar' && s.last_sync_at), JSON.stringify(note.sources));
  const v = VERTICALS_BY_ID.business;
  const tool = v.tools.find((t) => t.name === 'invoices');
  const env = await dispatch({ vertical: v, tool, args: { op: 'unpaid' }, grants: new ScopeSet(['business:R']), caller: 'test' });
  assert(env.sync?.last_sync_at, 'the tool result does not carry the sync time');
  assert(/Vyapar/.test(env.sync.note), env.sync.note);
});

await check('importing the customers first turns that problem row into a new invoice', async () => {
  const out = runImport({ sourceKey: 'vyapar-parties', sourceLabel: 'Vyapar party list', entity: 'customers', mapping: vyapar.entities.customers, file: parties, mode: 'commit' });
  assert(out.would.create >= 1, 'no customer created');
  assert(get('SELECT * FROM biz_customers WHERE name = ?', 'Meena Kumari'), 'Meena is not in the book');
  const again = runImport({ sourceKey: 'vyapar', sourceLabel: 'Vyapar export', entity: 'invoices', mapping: vyapar.entities.invoices, file: csv, mode: 'dry' });
  assert(again.problems.length === 0, `still problems: ${JSON.stringify(again.problems)}`);
  assert(again.would.create === 1, `create ${again.would.create}`);
});

console.log('\nthe Excel export');
await check('an .xlsx export is read by the same importer', async () => {
  const { rows, kind } = loadRows(xlsxFile);
  assert(kind === 'xlsx', kind);
  assert(rows[0][0] === 'Invoice No', `header ${rows[0][0]}`);
  const out = runImport({ sourceKey: 'vyapar-xlsx', sourceLabel: 'Vyapar Excel export', entity: 'invoices', mapping: vyapar.entities.invoices, file: xlsxFile, mode: 'dry' });
  assert(out.rows_read === 2, `rows_read ${out.rows_read}`);
  assert(out.would.create + out.would.update + out.would.unchanged === 2, JSON.stringify(out.would));
});

console.log('\nthe Sheets connector');
await check('a sheet import runs the same contract, and records where it came from', async () => {
  const rows = [
    ['Invoice No', 'Party Name', 'Total', 'Received', 'Invoice Date'],
    ['SHT-5001', 'Sunita Devi', '999.00', '0', '25/11/2026'],
  ];
  const out = await runSheetImport({
    spreadsheetId: 'sheet-demo-1', entity: 'invoices', mapping: vyapar.entities.invoices, mode: 'commit',
    fetcher: async () => rows,
  });
  assert(out.ok, JSON.stringify(out.problems || out.message));
  assert(out.sheet.read_via === 'injected fetcher', out.sheet.read_via);
  assert(get('SELECT * FROM biz_invoices WHERE number = ?', 'SHT-5001'), 'the sheet row is not in the book');
  const src = get('SELECT * FROM conn_sources WHERE key = ?', 'sheets:sheet-demo-1');
  assert(src && src.last_sync_at, 'no sync time for the sheet');
  assert(src.kind === 'sheet', src.kind);
});

await check('with no credential it reads nothing and names the variable it needs', async () => {
  const out = await fetchSheetRows({ spreadsheetId: 'x', token: null, env: {} });
  assert(out.ok === false, 'it claims to have read a sheet');
  assert(out.code === 'SYNC_NOT_CONFIGURED', out.code);
  assert(/GOOGLE_SHEETS_ACCESS_TOKEN/.test(out.message), out.message);
});

console.log('\nTally');
await check('the Tally XML parser reads a sales voucher into the normalised shape', async () => {
  const xml = `<ENVELOPE><BODY><DATA><TALLYMESSAGE><VOUCHER VCHTYPE="Sales">
    <DATE>20261101</DATE><VOUCHERTYPENAME>Sales</VOUCHERTYPENAME><VOUCHERNUMBER>TAL-77</VOUCHERNUMBER>
    <NARRATION>Counter sale</NARRATION>
    <ALLLEDGERENTRIES.LIST><LEDGERNAME>Ramesh Yadav</LEDGERNAME><ISDEEMEDPOSITIVE>Yes</ISDEEMEDPOSITIVE><AMOUNT>1500.00</AMOUNT></ALLLEDGERENTRIES.LIST>
  </VOUCHER></TALLYMESSAGE></DATA></BODY></ENVELOPE>`;
  const { vouchers, problems } = parseTallyXml(xml);
  assert(vouchers.length === 1, `${vouchers.length} vouchers, problems ${JSON.stringify(problems)}`);
  assert(vouchers[0].number === 'TAL-77', vouchers[0].number);
  assert(vouchers[0].customer === 'Ramesh Yadav', vouchers[0].customer);
  assert(vouchers[0].issued_on === '2026-11-01', vouchers[0].issued_on);
});

await check('the live Tally pull refuses and says what it needs', async () => {
  const out = runTallyXml({ mode: 'dry' });
  assert(out.ok === false && out.code === 'TALLY_LOCAL_ONLY', JSON.stringify(out).slice(0, 200));
  assert(/Tally installed/.test(out.message), out.message);
});

console.log('\nthe ledger of imports');
await check('every run is listed newest first, with its counts and problems', async () => {
  const runs = recentImports(10);
  assert(runs.length >= 5, `${runs.length} runs`);
  assert(runs[0].started_at >= runs[runs.length - 1].started_at, 'not newest first');
  assert(runs.every((r) => ['dry', 'commit'].includes(r.mode)), 'a run has no mode');
});

console.log(`\n${pass} passed, ${fail} failed\n`);
process.exit(fail ? 1 : 0);
