// Operator-only cleanup for an approved, separately named QA book. It cannot
// target a buyer's book. Do not run while the test licence is still valid.
import pg from 'pg';

const [book, expiry, mode = '--check'] = process.argv.slice(2);
if (!/^qa-education-health-[a-f0-9]{24}$/.test(book || '') || !['--check', '--apply'].includes(mode)) {
  throw new Error('Specify the exact Education/Health QA book ID and licence expiry.');
}
const at = Date.parse(expiry);
if (!Number.isFinite(at) || (mode === '--apply' && at > Date.now())) throw new Error('Wait for the test licence to expire before cleanup.');
const url = process.env.SANGATI_DB_URL || process.env.DATABASE_URL;
if (!url) throw new Error('The approved test database connection is required.');
const client = new pg.Client({ connectionString: url, connectionTimeoutMillis: 8000 });
await client.connect();
try {
  await client.query('BEGIN');
  await client.query("SET LOCAL statement_timeout = '8s'");
  const lease = await client.query('SELECT holder, expires_at FROM book_locks WHERE account=$1 FOR UPDATE',[book]);
  if (lease.rows.some(r => r.holder && Date.parse(r.expires_at) > Date.now())) throw new Error('The QA book still has an active request.');
  const results = {};
  // All three identifiers are fixed here; only the exact QA book is a parameter.
  for (const table of ['book_files','book_snapshots','book_locks']) {
    if (mode === '--apply') await client.query(`DELETE FROM ${table} WHERE account=$1`, [book]);
    const { rows } = await client.query(`SELECT COUNT(*)::int AS count FROM ${table} WHERE account=$1`, [book]);
    results[table] = rows[0].count;
  }
  if (mode === '--apply' && Object.values(results).some(Boolean)) throw new Error('The isolated QA book was not clean after deletion.');
  await client.query(mode === '--apply' ? 'COMMIT' : 'ROLLBACK');
  console.log(JSON.stringify({ mode, remaining:results }));
} catch (err) {
  await client.query('ROLLBACK');
  throw err;
} finally { await client.end(); }
