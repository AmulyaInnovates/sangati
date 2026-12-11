// Durable book.
//
// The book is one SQLite file. A serverless host gives it /tmp, which survives
// nothing, so the file is snapshotted to Postgres after any request that wrote,
// and put back before a request that reads. Every request holds one Postgres
// advisory lock for its whole life, so a write from one instance cannot be lost
// under another instance's stale copy: the readers and writers take turns.
//
// What this is and is not, plainly:
//   it is durable        a write survives a cold start, a new instance and a
//                        redeploy, because it is a row in Postgres
//   it is not a port     the SQL is still SQLite's, run in process, so not one
//                        number changes shape or type on the way to a buyer
//   it is serialised     one book, one lock: fine for one person's book, and the
//                        thing to replace with per-row Postgres tables when more
//                        than a handful of buyers write at the same moment

import pg from 'pg';
import { gzipSync, gunzipSync } from 'node:zlib';

const LOCK_WAIT_MS = 6000;
// Longer than any request should live, short enough that a dead holder is not a wedge.
const LEASE_SECONDS = 45;
const TABLE = 'book_snapshot';

// The lock is a lease in a row, not a Postgres advisory lock. An advisory lock
// lives as long as its session, and a serverless function that is killed mid-write
// leaves its session open, holding the lock and silencing the whole API until
// someone terminates it by hand. That happened twice while building this. A lease
// with an expiry cannot do that: if the holder dies, the lease runs out and the
// next request takes it.
export class BookBusy extends Error {
  constructor(waited) {
    super(`The book is being written by another request; gave up after ${waited}ms. Ask again.`);
    this.code = 'BOOK_BUSY';
  }
}

export function durableUrl(env = process.env) {
  return env.SANGATI_DB_URL || env.DATABASE_URL || env.POSTGRES_URL || null;
}

let pool = null;
function poolFor(url) {
  if (!pool) {
    pool = new pg.Pool({ connectionString: url, max: 2, ssl: { rejectUnauthorized: false }, connectionTimeoutMillis: 8000 });
    pool.on('error', (e) => process.stderr.write(`[sangati-book] pool: ${e.message}\n`));
  }
  return pool;
}

let ready = null;
async function ensureTable(client) {
  if (ready) { await ready; return; }
  ready = (async () => {
    await client.query(`CREATE TABLE IF NOT EXISTS ${TABLE} (
      id integer PRIMARY KEY,
      version bigint NOT NULL DEFAULT 0,
      bytes text,
      updated_at timestamptz NOT NULL DEFAULT now())`);
    await client.query(`CREATE TABLE IF NOT EXISTS book_lock (
      id integer PRIMARY KEY, holder text, expires_at timestamptz)`);
    await client.query('INSERT INTO book_lock (id, holder, expires_at) VALUES (1, NULL, NULL) ON CONFLICT (id) DO NOTHING');
  })();
  try { await ready; } catch (e) { ready = null; throw e; }
}

// Run fn with the book in the state the durable store says it is in, then
// persist it if fn wrote anything.
export async function withBook(fn) {
  const url = durableUrl();
  if (!url) return fn({ durable: false });

  const db = await import('./db.mjs');
  const client = await poolFor(url).connect();
  let locked = null;
  try {
    // A zombie session (function killed mid-write) must not be able to hold the
    // book forever, so every client carries its own limits.
    await client.query("SET statement_timeout = 9000");
    await client.query("SET idle_in_transaction_session_timeout = 9000");
    await ensureTable(client);
    const holder = `${process.pid}-${Math.random().toString(16).slice(2, 10)}`;
    const deadline = Date.now() + LOCK_WAIT_MS;
    for (;;) {
      const got = await client.query(
        `UPDATE book_lock SET holder = $1, expires_at = now() + ($2 || ' seconds')::interval
          WHERE id = 1 AND (holder IS NULL OR expires_at IS NULL OR expires_at < now())
          RETURNING holder`, [holder, String(LEASE_SECONDS)]);
      if (got.rowCount === 1) { locked = holder; break; }
      if (Date.now() > deadline) throw new BookBusy(LOCK_WAIT_MS);
      await new Promise((r) => setTimeout(r, 120));
    }
    const { rows } = await client.query(`SELECT version, bytes FROM ${TABLE} WHERE id = 1`);
    const remote = rows[0] || null;
    if (remote && remote.bytes && Number(remote.version) !== db.version()) {
      // Snapshots written before compression are stored raw; the gzip magic tells
      // the two apart, so an older row still loads.
      const stored = Buffer.from(remote.bytes, 'base64');
      db.reloadFrom(stored[0] === 0x1f && stored[1] === 0x8b ? gunzipSync(stored) : stored);
      db.setVersion(remote.version);
    } else if (!remote) {
      db.setVersion(0);
    }

    const out = await fn({ durable: true });

    const bytes = db.snapshot();
    if (bytes) {
      const next = (remote ? Number(remote.version) : 0) + 1;
      await client.query(
        `INSERT INTO ${TABLE} (id, version, bytes, updated_at) VALUES (1, $1, $2, now())
         ON CONFLICT (id) DO UPDATE SET version = excluded.version, bytes = excluded.bytes, updated_at = now()`,
        [next, gzipSync(bytes, { level: 6 }).toString('base64')],
      );
      db.setVersion(next);
    }
    return out;
  } finally {
    if (locked) {
      try { await client.query('UPDATE book_lock SET holder = NULL, expires_at = NULL WHERE id = 1 AND holder = $1', [locked]); } catch { /* lease will expire */ }
    }
    client.release();
  }
}

// For a health endpoint or a test: what the durable store currently holds.
export async function bookState() {
  const url = durableUrl();
  if (!url) return { durable: false };
  const client = await poolFor(url).connect();
  try {
    await ensureTable(client);
    const { rows } = await client.query(`SELECT version, length(bytes) AS bytes, updated_at FROM ${TABLE} WHERE id = 1`);
    return { durable: true, snapshot: rows[0] || null };
  } finally { client.release(); }
}
