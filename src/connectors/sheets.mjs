// Google Sheets as a connector, on the same contract as a file.
//
// Why Sheets: Vyapar and Khatabook can both push a daily summary into a sheet,
// and a shop that already does that needs no export at all. This reads the sheet
// and hands the rows to the importer, so a sheet import and a CSV import produce
import { outbound, routeBudget } from '../shared/net.mjs';
// the same diff, the same audit row and the same idempotency.
//
// It is read-only. Nothing here writes to the sheet. The credential is a Google
// access token with the spreadsheets.readonly scope; without it the connector
// says what is missing and reads nothing. That path is written and has not been
// run against a live Google account in this build.

import { runImport } from './importer.mjs';

export const SHEETS_SCOPES = ['https://www.googleapis.com/auth/spreadsheets.readonly'];
export const SHEETS_ENV = 'GOOGLE_SHEETS_ACCESS_TOKEN';

// A fetcher is injected by the tests. In production it is the real Sheets API.
export async function fetchSheetRows({ spreadsheetId, range = 'A1:Z2000', token = process.env[SHEETS_ENV], fetcher = null, env = process.env }) {
  if (fetcher) return { ok: true, rows: await fetcher({ spreadsheetId, range }), source: 'injected fetcher' };
  if (!token) {
    return {
      ok: false,
      code: 'SYNC_NOT_CONFIGURED',
      message: `Google Sheets sync needs ${SHEETS_ENV} with the ${SHEETS_SCOPES[0]} scope. Nothing was read, and no row was invented.`,
    };
  }
  const url = `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(spreadsheetId)}/values/${encodeURIComponent(range)}?majorDimension=ROWS`;
  const budget = routeBudget(15000);
  const res = await outbound(url, { headers: { Authorization: `Bearer ${token}` }, timeoutMs: budget });
  const text = await res.text();
  if (!res.ok) {
    return { ok: false, code: 'SHEETS_ERROR', message: `Sheets answered ${res.status}: ${text.slice(0, 300)}`, http_status: res.status };
  }
  let body;
  try { body = JSON.parse(text); } catch { return { ok: false, code: 'SHEETS_ERROR', message: 'Sheets answered with something that is not JSON.' }; }
  const rows = Array.isArray(body.values) ? body.values : [];
  if (!rows.length) return { ok: false, code: 'SHEET_EMPTY', message: `The range ${range} is empty. Nothing was imported.` };
  return { ok: true, rows, source: 'sheets.googleapis.com v4 values.get' };
}

export async function runSheetImport({
  spreadsheetId, range = 'A1:Z2000', entity = 'invoices', mapping, mode = 'dry',
  sourceKey = null, fetcher = null, env = process.env,
}) {
  const fetched = await fetchSheetRows({ spreadsheetId, range, fetcher, env });
  if (!fetched.ok) return { ok: false, ...fetched, mode, entity };
  const out = runImport({
    sourceKey: sourceKey || `sheets:${spreadsheetId}`,
    sourceLabel: `Google Sheet ${spreadsheetId}`,
    kind: 'sheet',
    entity,
    mapping,
    rows: fetched.rows,
    mode,
  });
  return { ...out, sheet: { spreadsheet_id: spreadsheetId, range, read_via: fetched.source } };
}
