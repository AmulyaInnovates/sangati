// The rate limit, in one place, with two stores behind it.
//
// A counter in a serverless instance's memory is not a limit: every cold start
// forgets it and every instance keeps its own, so a loop that fans out across
// instances never sees it. Where the deployment has the same Postgres the book
// is snapshotted to, the counters live there, one row per bucket, updated in one
// statement, so the limit is the limit for the whole deployment. Where there is
// no database (a clone on a laptop, `npm test`) it falls back to memory, says so
// in the response header, and the caller knows what it is getting.
//
// A bucket id never contains a licence key: the key's bucket is a hash of it, so
// nothing that can be replayed is written down.

import { createHash } from 'node:crypto';
import pg from 'pg';
import { durableUrl } from './book-store.mjs';

export const WINDOW_MS = 60_000;
export const PER_KEY = 600;   // ten a second sustained, which no conversation needs
export const PER_IP = 240;    // a client with no key at all gets less room

export const keyBucket = (key) => `key:${createHash('sha256').update(String(key)).digest('base64url').slice(0, 22)}`;

// ---- memory ---------------------------------------------------------------

export function memoryStore() {
  const buckets = new Map();
  return {
    mode: 'memory',
    async bump(id, limit, now = Date.now()) {
      const b = buckets.get(id);
      if (!b || now - b.start >= WINDOW_MS) {
        buckets.set(id, { start: now, count: 1 });
        if (buckets.size > 5000) for (const [k, v] of buckets) if (now - v.start >= WINDOW_MS) buckets.delete(k);
        return { ok: true, left: limit - 1, retry: 0 };
      }
      b.count += 1;
      if (b.count > limit) return { ok: false, left: 0, retry: Math.ceil((WINDOW_MS - (now - b.start)) / 1000) };
      return { ok: true, left: limit - b.count, retry: 0 };
    },
  };
}

// ---- Postgres -------------------------------------------------------------

const CREATE = `CREATE TABLE IF NOT EXISTS rate_counter (
  id text primary key,
  window_start timestamptz not null,
  count integer not null
)`;

// One statement: roll the window if it is old, otherwise add one. The row is
// locked by the upsert, so two instances bumping at once cannot both read 1.
const BUMP = `INSERT INTO rate_counter (id, window_start, count) VALUES ($1, now(), 1)
ON CONFLICT (id) DO UPDATE SET
  count = CASE WHEN rate_counter.window_start <= now() - make_interval(secs => $2::int) THEN 1 ELSE rate_counter.count + 1 END,
  window_start = CASE WHEN rate_counter.window_start <= now() - make_interval(secs => $2::int) THEN now() ELSE rate_counter.window_start END
RETURNING count, extract(epoch from window_start)::float8 AS start_epoch`;

export function durableStore(url) {
  let pool = null;
  let ready = null;
  let calls = 0;
  const getPool = () => {
    if (!pool) {
      pool = new pg.Pool({ connectionString: url, max: 2, ssl: { rejectUnauthorized: false }, connectionTimeoutMillis: 8000 });
      pool.on('error', (e) => process.stderr.write(`[sangati-rate] pool: ${e.message}\n`));
    }
    return pool;
  };
  return {
    mode: 'durable',
    async bump(id, limit) {
      const client = await getPool().connect();
      try {
        if (!ready) ready = client.query(CREATE);
        await ready;
        const { rows } = await client.query(BUMP, [id, Math.round(WINDOW_MS / 1000)]);
        const count = Number(rows[0].count);
        const startedAt = Number(rows[0].start_epoch) * 1000;
        calls += 1;
        if (calls % 500 === 0) {
          // Housekeeping, so a bucket nobody comes back to is not kept forever.
          client.query("DELETE FROM rate_counter WHERE window_start < now() - interval '1 hour'").catch(() => {});
        }
        if (count > limit) {
          return { ok: false, left: 0, retry: Math.max(1, Math.ceil((WINDOW_MS - (Date.now() - startedAt)) / 1000)) };
        }
        return { ok: true, left: limit - count, retry: 0 };
      } finally {
        client.release();
      }
    },
  };
}

// ---- which one ------------------------------------------------------------

let chosen = null;

export function storeFor(env = process.env) {
  if (chosen) return chosen;
  const url = durableUrl(env);
  chosen = url ? durableStore(url) : memoryStore();
  return chosen;
}

// Only a test calls this.
export function __setStore(store) {
  chosen = store;
}

// One request, two buckets: the address and the key. Either one being over the
// line refuses the call, and nothing runs.
export async function limitedBy(id, limit, { store = null } = {}) {
  const s = store || storeFor();
  try {
    return { ...(await s.bump(id, limit)), mode: s.mode };
  } catch (err) {
    // The counter is not worth failing a request over: a database that is down
    // is already refusing the ones that need it, and this one is a guard.
    process.stderr.write(`[sangati-rate] counter unavailable: ${err && err.message}\n`);
    return { ok: true, left: limit, retry: 0, mode: 'unavailable' };
  }
}
