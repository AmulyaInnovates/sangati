// Imported first by every hosted handler, before anything that opens the book.
//
// Vercel's filesystem is read only except /tmp, so the demo book is created
// there. This has to happen before src/shared/db.mjs is loaded, because that
// module resolves its path once, at import time.
if (!process.env.SANGATI_DB) process.env.SANGATI_DB = '/tmp/sangati.db';
