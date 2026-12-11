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

const LOCK_KEY = 91_357_100;
const LOCK_WAIT_MS = 6000;
const TABLE = 'book_snapshot';

// The lock is taken with try_*, never with a blocking lock. A blocking lock plus a
// function that dies holding it is how the whole API goes quiet: the dead session
// keeps the lock and every later request waits forever. With try_*, a held lock
// answers "busy, ask again" in a few seconds instead.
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
  let locked = false;
  try {
    // A zombie session (function killed mid-write) must not be able to hold the
    // book forever, so every client carries its own limits.
    await client.query("SET statement_timeout = 9000");
    await client.query("SET idle_in_transaction_session_timeout = 9000");
    const deadline = Date.now() + LOCK_WAIT_MS;
    for (;;) {
      const got = await client.query('SELECT pg_try_advisory_lock($1) AS got', [LOCK_KEY]);
      if (got.rows[0].got) { locked = true; break; }
      if (Date.now() > deadline) throw new BookBusy(LOCK_WAIT_MS);
      await new Promise((r) => setTimeout(r, 120));
    }
    await ensureTable(client);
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
    if (locked) { try { await client.query('SELECT pg_advisory_unlock($1)', [LOCK_KEY]); } catch { /* gone */ } }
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
