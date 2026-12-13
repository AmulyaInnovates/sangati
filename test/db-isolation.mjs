// A named book database is the only one used. This is what keeps a QA or staging
// copy from reading or writing the live book: the name wins, a blank name is
// refused, and an unreachable name is an error rather than a quiet fallback.
import { durableUrl, withBook } from '../src/shared/book-store.mjs';
import { filesAvailable } from '../src/shared/file-store.mjs';

let pass = 0; let fail = 0;
const ok = (name, cond, extra = '') => { if (cond) { pass += 1; console.log('  ok    ' + name); } else { fail += 1; console.log('  FAIL  ' + name + (extra ? ' :: ' + extra : '')); } };

const QA = 'postgres://qa:qa@127.0.0.1:1/qa_book';
const PROD = 'postgres://live:live@db.example.test/live_book';

const saved = { SANGATI_DB_URL: process.env.SANGATI_DB_URL, DATABASE_URL: process.env.DATABASE_URL, POSTGRES_URL: process.env.POSTGRES_URL };
const restore = () => {
  for (const k of Object.keys(saved)) {
    if (saved[k] === undefined) delete process.env[k]; else process.env[k] = saved[k];
  }
};

// A named store wins, even when a live-looking one is present.
ok('the named book wins over DATABASE_URL', durableUrl({ SANGATI_DB_URL: QA, DATABASE_URL: PROD }) === QA);
ok('the named book wins over POSTGRES_URL', durableUrl({ SANGATI_DB_URL: QA, POSTGRES_URL: PROD }) === QA);
ok('it wins over both at once', durableUrl({ SANGATI_DB_URL: QA, DATABASE_URL: PROD, POSTGRES_URL: PROD }) === QA);
ok('surrounding space is trimmed', durableUrl({ SANGATI_DB_URL: '  ' + QA + '  ' }) === QA);

// A blank name is refused instead of falling through to another database.
let blank = null;
try { durableUrl({ SANGATI_DB_URL: '   ', DATABASE_URL: PROD }); } catch (e) { blank = e; }
ok('a blank name refuses rather than falling back', !!blank && /refusing to fall back/.test(blank.message), blank && blank.message);

// No name means the inherited variables are used as before.
ok('without a name, DATABASE_URL is used', durableUrl({ DATABASE_URL: PROD }) === PROD);
ok('without a name, POSTGRES_URL is used', durableUrl({ POSTGRES_URL: PROD }) === PROD);
ok('with nothing at all there is no durable store', durableUrl({}) === null);

// The file check agrees with the book: it cannot promise a store the book refuses.
delete process.env.SANGATI_DB_URL; delete process.env.DATABASE_URL; delete process.env.POSTGRES_URL;
ok('no store means no files claim', filesAvailable() === false);
process.env.DATABASE_URL = PROD;
ok('an inherited store counts', filesAvailable() === true);
process.env.SANGATI_DB_URL = '   ';
ok('a blank name claims nothing', filesAvailable() === false);
process.env.SANGATI_DB_URL = QA;
ok('the named store counts', filesAvailable() === true);

// An unreachable named store is an error, not a silent write to the local file.
process.env.SANGATI_DB_URL = QA;
process.env.DATABASE_URL = PROD;
let refused = null;
try { await withBook(async () => ({ wrote: true })); } catch (e) { refused = e; }
ok('an unreachable named book is an error', !!refused, refused && refused.message);
ok('the error is not a quiet success', refused instanceof Error);

// The rate limiter picks from the same one function, so it cannot end up on a
// different database from the book.
const rate = await import('../src/shared/rate-limit.mjs');
rate.__setStore(null);
process.env.SANGATI_DB_URL = QA; process.env.DATABASE_URL = PROD;
ok('the rate limiter follows the named store', rate.storeFor().mode === 'durable');
rate.__setStore(null);
process.env.SANGATI_DB_URL = '   ';
let rateBlank = null;
try { rate.storeFor(); } catch (e) { rateBlank = e; }
ok('the rate limiter refuses a blank name instead of going in-memory', !!rateBlank);
rate.__setStore(null);
delete process.env.SANGATI_DB_URL; delete process.env.DATABASE_URL;
ok('with no store the limiter is in-memory, as before', rate.storeFor().mode === 'memory');
rate.__setStore(null);

restore();

if (fail) { console.log('  ' + fail + ' failed'); process.exit(1); }
console.log('  ' + pass + ' passed, 0 failed');
