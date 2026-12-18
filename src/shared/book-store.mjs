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
import { createHash } from 'node:crypto';
import { openAtRest, sealAtRest } from './at-rest.mjs';
import { gzipSync, gunzipSync } from 'node:zlib';

// How long a second request for the same book waits for the first to finish.
// A tool call takes a second or two, so this covers real contention: two calls at
// once from one person's AI both answer instead of the second one failing.
// The number is in the code, not only in a setting: a production value Vercel
// reports as Hidden cannot be read by anyone, so the default has to be the real
// number and the variable may only raise or lower it to something readable.
const LOCK_WAIT_MS = (() => {
  const raw = process.env.SANGATI_LOCK_WAIT_MS;
  const n = Number(raw);
  return Number.isFinite(n) && n > 0 ? n : 30000;
})();
// Longer than any request should live, short enough that a dead holder is not a wedge.
// The holder refreshes it while it works, so a function killed mid-write frees the
// book within this many seconds instead of wedging it.
const LEASE_SECONDS = 20;
// Refresh half as often as the lease runs out, so one missed beat still holds.
const HEARTBEAT_MS = 6000;
// A burst of calls at one book is served in one pass: the first call takes the
// lease, and calls that arrive while it is open are run inside that same session,
// so the book is downloaded, opened, sealed and uploaded once instead of once per
// call. The queue is keyed on the book's account and every queued call runs under
// that same account, so a call can never be served inside another book's session:
// isolation is by construction, not by care.
//
// Bounded on purpose: a fixed depth and a fixed total wait. Past either, a call is
// refused with the busy message instead of queueing, so a burst cannot hold the
// lease open and starve everyone else.
const QUEUE_DEPTH = 8;
const QUEUE_TOTAL_WAIT_MS = LOCK_WAIT_MS;
// One row per account, so two buyers never share a book. The old single-row
// table (id = 1) is migrated to the demo account on first use.
const TABLE = 'book_snapshot';
const LOCKS = 'book_lock';
const DEMO_ACCOUNT = 'buyer-test';

// The lock is a lease in a row, not a Postgres advisory lock. An advisory lock
// lives as long as its session, and a serverless function that is killed mid-write
// leaves its session open, holding the lock and silencing the whole API until
// someone terminates it by hand. That happened twice while building this. A lease
// with an expiry cannot do that: if the holder dies, the lease runs out and the
// next request takes it.
export class BookBusy extends Error {
  constructor(waited) {
    super(`This book is busy with another request that has not finished yet, so this one waited ${waited}ms and stopped. Nothing ran and nothing was lost. Ask again in a few seconds.`);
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
    await client.query(`CREATE TABLE IF NOT EXISTS book_snapshot (
      id integer PRIMARY KEY,
      version bigint NOT NULL DEFAULT 0,
      bytes text,
      updated_at timestamptz NOT NULL DEFAULT now())`);
    await client.query(`CREATE TABLE IF NOT EXISTS book_lock (
      id integer PRIMARY KEY, holder text, expires_at timestamptz)`);
    // Per-account tables, and the old single row moved to the demo account.
    await client.query(`CREATE TABLE IF NOT EXISTS book_snapshots (
      account text PRIMARY KEY,
      version bigint NOT NULL DEFAULT 0,
      bytes text,
      updated_at timestamptz NOT NULL DEFAULT now())`);
    await client.query(`CREATE TABLE IF NOT EXISTS book_locks (
      account text PRIMARY KEY, holder text, expires_at timestamptz)`);
    await client.query(`INSERT INTO book_snapshots (account, version, bytes, updated_at)
      SELECT $1, version, bytes, updated_at FROM book_snapshot WHERE id = 1
      ON CONFLICT (account) DO NOTHING`, [DEMO_ACCOUNT]);
    await client.query(`INSERT INTO book_locks (account, holder, expires_at) VALUES ($1, NULL, NULL)
      ON CONFLICT (account) DO NOTHING`, [DEMO_ACCOUNT]);
  })();
  try { await ready; } catch (e) { ready = null; throw e; }
}

// Run fn with the book in the state the durable store says it is in, then
// persist it if fn wrote anything.
export async function withBook(fn, { account = null } = {}) {
  const url = durableUrl();
  const db = await import('./db.mjs');
  // One book per account, and the account is chosen before anything reads or
  // writes, so every helper below is already looking at the right book.
  const who = String(account || '').trim() || DEMO_ACCOUNT;
  if (!url) return db.withAccount(who, () => fn({ durable: false }));

  return enqueue(who, fn);
}

// One queue per book, keyed on the book's account. Nothing is shared between two
// keys, and a batch always runs under the key it was queued on.
const queues = new Map();

function enqueue(who, fn) {
  let q = queues.get(who);
  if (!q) { q = { items: [], draining: false }; queues.set(who, q); }
  if (q.items.length >= QUEUE_DEPTH) {
    // Refuse fast rather than let the queue grow: the caller is told to ask again.
    return Promise.reject(new BookBusy(0));
  }
  return new Promise((resolve, reject) => {
    q.items.push({ fn, resolve, reject, queuedAt: Date.now() });
    if (!q.draining) { q.draining = true; void drain(q, who); }
  });
}

async function drain(q, who) {
  try {
    while (q.items.length) {
      const batch = q.items.splice(0, q.items.length);
      const live = [];
      for (const it of batch) {
        if (Date.now() - it.queuedAt > QUEUE_TOTAL_WAIT_MS) it.reject(new BookBusy(QUEUE_TOTAL_WAIT_MS));
        else live.push(it);
      }
      if (!live.length) continue;
      try {
        // The whole batch runs inside one account context for this book, exactly as
        // a single call used to: the account comes from the queue key, never from
        // whichever call happens to be first.
        const db = await import('./db.mjs');
        const outs = await db.withAccount(who, () => withDurableBatch(live.map((it) => it.fn), who));
        live.forEach((it, i) => it.resolve(outs[i]));
      } catch (e) {
        live.forEach((it) => it.reject(e));
      }
    }
  } finally {
    q.draining = false;
    if (q.items.length) { q.draining = true; void drain(q, who); }
    else if (queues.get(who) === q) queues.delete(who);
  }
}

// A read that never contends with the writer.
//
// The same snapshot, the same account, but no lease: the row is read with a plain
// SELECT and the bytes are opened in a throwaway copy for this request only. A
// person opening a file is never told the book is busy, because a read does not
// take the thing a write holds.
export async function withBookRead(fn, { account = null } = {}) {
  const url = durableUrl();
  const db = await import('./db.mjs');
  const who = String(account || '').trim() || DEMO_ACCOUNT;
  if (!url) return db.withAccount(who, () => fn({ durable: false }));
  const client = await poolFor(url).connect();
  try {
    await client.query('SET statement_timeout = 9000');
    await ensureTable(client);
    const { rows } = await client.query('SELECT version, bytes FROM book_snapshots WHERE account = $1', [who]);
    const remote = rows[0] || null;
    if (!remote || !remote.bytes) return db.withAccount(who, () => fn({ durable: false }));
    const stored = Buffer.from(remote.bytes, 'base64');
    const opened = openAtRest(stored, who);
    const bytes = opened[0] === 0x1f && opened[1] === 0x8b ? gunzipSync(opened) : opened;
    return await db.withSnapshotBook(bytes, who, () => fn({ durable: true, version: Number(remote.version) }));
  } finally { client.release(); }
}

async function withDurableBatch(fns, who) {
  const url = durableUrl();
  const db = await import('./db.mjs');
  const client = await poolFor(url).connect();
  let locked = null;
  try {
    // A zombie session (function killed mid-write) must not be able to hold the
    // book forever, so every client carries its own limits.
    await client.query("SET statement_timeout = 9000");
    await client.query("SET idle_in_transaction_session_timeout = 9000");
    await ensureTable(client);
    // A new account has no lock row yet; without this the update below would
    // match nothing and the request would wait for a lease nobody holds.
    await client.query('INSERT INTO book_locks (account, holder, expires_at) VALUES ($1, NULL, NULL) ON CONFLICT (account) DO NOTHING', [who]);
    const holder = `${process.pid}-${Math.random().toString(16).slice(2, 10)}`;
    const deadline = Date.now() + LOCK_WAIT_MS;
    for (;;) {
      const got = await client.query(
        `UPDATE book_locks SET holder = $1, expires_at = now() + ($2 || ' seconds')::interval
          WHERE account = $3 AND (holder IS NULL OR expires_at IS NULL OR expires_at < now())
          RETURNING holder`, [holder, String(LEASE_SECONDS), who]);
      if (got.rowCount === 1) { locked = holder; break; }
      if (Date.now() > deadline) throw new BookBusy(LOCK_WAIT_MS);
      await new Promise((r) => setTimeout(r, 120));
    }
    const { rows } = await client.query(`SELECT version, bytes FROM book_snapshots WHERE account = $1`, [who]);
    const remote = rows[0] || null;
    if (remote && remote.bytes && Number(remote.version) !== db.version()) {
      // Snapshots written before compression are stored raw; the gzip magic tells
      // the two apart, so an older row still loads.
      const stored = Buffer.from(remote.bytes, 'base64');
      // The row is sealed at rest under this account's key, then gzipped. A row
      // written before that existed is still plain, and opens as it always did.
      const opened = openAtRest(stored, who);
      db.reloadFrom(opened[0] === 0x1f && opened[1] === 0x8b ? gunzipSync(opened) : opened);
      db.setVersion(remote.version);
    } else if (!remote) {
      db.setVersion(0);
    }

    // While this request works, it keeps its lease alive. Without this the lease
    // had to be long enough for the slowest request, so a request that died still
    // held the book for that whole time and everyone else was told the book was
    // busy. A killed function stops beating, and the lease runs out in seconds.
    const beat = setInterval(() => {
      client.query(
        `UPDATE book_locks SET expires_at = now() + ($2 || ' seconds')::interval
          WHERE account = $3 AND holder = $1`, [holder, String(LEASE_SECONDS), who],
      ).catch(() => { /* the lease will expire on its own */ });
    }, HEARTBEAT_MS);
    if (typeof beat.unref === 'function') beat.unref();
    // What the book looks like after it was loaded and before the call runs. A call
    // that only reads leaves the file byte for byte as it was, and then there is
    // nothing to write: no version bump, no seal, no upload. That is the difference
    // between a read costing a full download and rewrite and it costing nothing.
    // Taken after the reload, not before, because a round trip through SQLite can
    // re-serialise the same contents differently once; this baseline absorbs that.
    const baseline = db.snapshot();
    const baselineHash = baseline ? createHash('sha256').update(baseline).digest('hex') : null;

    // Every call in the batch runs in turn inside this one open session, under the
    // same account, each with its own closure and its own approval context.
    const outs = [];
    try {
      for (const fn of fns) outs.push(await fn({ durable: true }));
    } finally {
      clearInterval(beat);
    }

    const bytes = db.snapshot();
    const afterHash = bytes ? createHash('sha256').update(bytes).digest('hex') : null;
    if (bytes && baselineHash && afterHash === baselineHash) {
      // Nothing changed across the whole batch. Leave the row as it is, version
      // included, even if it was six calls rather than one.
      return outs;
    }
    if (bytes) {
      const next = (remote ? Number(remote.version) : 0) + 1;
      await client.query(
        `INSERT INTO book_snapshots (account, version, bytes, updated_at) VALUES ($1, $2, $3, now())
         ON CONFLICT (account) DO UPDATE SET version = excluded.version, bytes = excluded.bytes, updated_at = now()`,
        [who, next, sealAtRest(gzipSync(bytes, { level: 6 }), who).toString('base64')],
      );
      db.setVersion(next);
    }
    return outs;
  } finally {
    if (locked) {
      try { await client.query('UPDATE book_locks SET holder = NULL, expires_at = NULL WHERE account = $2 AND holder = $1', [locked, who]); } catch { /* lease will expire */ }
    }
    client.release();
  }
}

// A Postgres client for callers that need the durable store itself rather than a
// book in it, such as the binding table. No durable store configured means the
// callback is given nothing and decides what that means for it.
export async function withDurable(fn) {
  const url = durableUrl();
  if (!url) return fn(null);
  const client = await poolFor(url).connect();
  try {
    await client.query('SET statement_timeout = 9000');
    await ensureTable(client);
    return await fn(client);
  } finally {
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
    const { rows } = await client.query(`SELECT account, version, length(bytes) AS bytes, updated_at FROM book_snapshots ORDER BY updated_at DESC LIMIT 20`);
    return { durable: true, snapshot: rows[0] || null };
  } finally { client.release(); }
}
