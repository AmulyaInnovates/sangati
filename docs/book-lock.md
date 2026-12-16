# Every read waits for the write lock

Found on 16 Dec 2026 when a signed file link from a PDF answered, in a browser:

    {"error":"BOOK_BUSY","message":"The book is being written by another request; gave up after 6000ms. Ask again."}

Nothing is changed yet. This is the record, written while the product is frozen.

## What happens

`api/_remote.mjs` wraps every hosted request in `guard()`, and `guard()` calls
`withBook()` (api/_remote.mjs:253). `withBook()` takes a per-account lease in
`book_locks` before it does anything at all (src/shared/book-store.mjs:105-119),
loads the snapshot, runs the handler, and releases the lease in its `finally`.

So a GET is serialised behind any write in flight, on the same book, in the same
way a write is. A person tapping a file link, opening the account page, or asking
for a list is queued behind whatever else is writing, and after 6000ms
(`LOCK_WAIT_MS`, book-store.mjs:22) they are refused with `BookBusy`
(book-store.mjs:38-43), which `_remote.mjs:261-275` maps to HTTP 503 `BOOK_BUSY`.

The write-back is not the problem: `db.snapshot()` returns null when the book is
not dirty (db.mjs:628-631), so a read-only request persists nothing. The lease is
the problem: a read takes the same exclusive lease a write does, and holds it for
its whole life.

Two smaller faults sit on top of it:

- the wait is 6 seconds, which is not long for a real write, and the retry is a
  100ms poll with no backoff;
- the sentence is written for a developer. "Ask again" is not something a person
  can act on a download link, and the link must stay usable.

## The shape of the fix

Reads get a path that never contends with the writer:

1. read the snapshot row for the account with a plain `SELECT` — no lease;
2. open those bytes in a separate SQLite connection for that request only, so a
   read never touches the connection a writer is using in the same process;
3. run the handler there and write nothing back.

Writes keep the lease, because the lease is what stops two instances losing each
other's work.

Where a read genuinely has to wait for a write, it waits far longer with backoff,
and if it truly cannot be served the page says something a person can understand
and leaves the link usable.

## Surfaces to check, not only the file route

- `GET /api/v1/files/<id>` — the link a tool hands back, the one he hit
- `GET /api/account` — the account page read
- the approvals list
- history and dashboard reads
- MCP tool calls that only read (`op` values marked R)

A tool call cannot be split by the route alone, so the read/write split for MCP
belongs where the tool declares its scope, not in `guard()`.

## Note on the version churn

Some read-looking requests still write a mark (the connector's `mcp_last_call`,
an owner email), which is why book versions move on page loads. Those need the
write path; they are not the reason a download waits, and they must not be moved
onto the read path to make the numbers look calm.
