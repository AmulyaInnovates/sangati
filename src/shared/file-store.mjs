// Where a generated document lives, so a tool can hand back a link instead of a
// blob in a chat window.
//
// Files go straight to Postgres, next to the book, keyed by the account the
// licence names. The download endpoint checks that account before it serves a
// byte, so a link is not a public URL: it is a handle plus the licence.

import pg from 'pg';
import { durableUrl } from './book-store.mjs';
import { openAtRest, sealAtRest } from './at-rest.mjs';
import { ToolError } from './tool-error.mjs';

let pool = null;
function poolFor(url) {
  if (!pool) {
    pool = new pg.Pool({ connectionString: url, max: 2, ssl: { rejectUnauthorized: false }, connectionTimeoutMillis: 8000 });
    pool.on('error', (e) => process.stderr.write(`[sangati-files] pool: ${e.message}\n`));
  }
  return pool;
}

let table = null;
async function ensureTable(client) {
  if (table) { await table; return; }
  table = client.query(`CREATE TABLE IF NOT EXISTS book_files (
    id text PRIMARY KEY,
    account text NOT NULL,
    name text NOT NULL,
    mime text NOT NULL,
    bytes text NOT NULL,
    byte_size integer NOT NULL,
    created_at timestamptz NOT NULL DEFAULT now())`);
  try { await table; } catch (e) { table = null; throw e; }
}

export function filesAvailable() { return !!durableUrl(); }

export async function putFile({ account, name, mime, bytes }) {
  const url = durableUrl();
  if (!url) throw new ToolError('NO_FILE_STORE', 'No file store is configured on this deployment: there is nowhere to keep a made file, so no download link can be handed back.');
  const id = 'f_' + Math.random().toString(16).slice(2, 12);
  const client = await poolFor(url).connect();
  try {
    await ensureTable(client);
    await client.query(
      'INSERT INTO book_files (id, account, name, mime, bytes, byte_size) VALUES ($1,$2,$3,$4,$5,$6)',
      // The bytes are sealed at rest under this account's key; byte_size is the
      // size of what was handed in, which is what the owner is told.
      [id, account, name, mime, sealAtRest(bytes, account).toString('base64'), bytes.length],
    );
    return { id, name, mime, byte_size: bytes.length };
  } finally { client.release(); }
}

export async function getFile(id, account) {
  const url = durableUrl();
  if (!url) return null;
  const client = await poolFor(url).connect();
  try {
    await ensureTable(client);
    const { rows } = await client.query('SELECT id, account, name, mime, bytes, byte_size, created_at FROM book_files WHERE id = $1', [id]);
    const row = rows[0];
    if (!row || row.account !== account) return null;
    return { ...row, buffer: openAtRest(Buffer.from(row.bytes, 'base64'), account) };
  } finally { client.release(); }
}

export async function listFiles(account, limit = 20) {
  const url = durableUrl();
  if (!url) return [];
  const client = await poolFor(url).connect();
  try {
    await ensureTable(client);
    const { rows } = await client.query(
      'SELECT id, name, mime, byte_size, created_at FROM book_files WHERE account = $1 ORDER BY created_at DESC LIMIT $2',
      [account, limit],
    );
    return rows;
  } finally { client.release(); }
}

// How many files this account has, which is not the same as how many the page
// shows: the list is capped, and a count taken from a capped list stops moving the
// moment the cap is reached.
export async function countFiles(account) {
  const url = durableUrl();
  if (!url) return 0;
  const client = await poolFor(url).connect();
  try {
    await ensureTable(client);
    const { rows } = await client.query('SELECT count(*)::int AS n FROM book_files WHERE account = $1', [account]);
    return Number(rows[0] && rows[0].n) || 0;
  } finally { client.release(); }
}

// Undo for a file the agent made on its own. It is a real delete: the bytes go,
// and the caller that asks afterwards gets the same "not here" a missing file
// gets, so an undo cannot be mistaken for a soft hide.
export async function deleteFile(id, account) {
  const url = durableUrl();
  if (!url) return false;
  const client = await poolFor(url).connect();
  try {
    await ensureTable(client);
    const { rowCount } = await client.query('DELETE FROM book_files WHERE id = $1 AND account = $2', [id, account]);
    return rowCount > 0;
  } finally { client.release(); }
}
