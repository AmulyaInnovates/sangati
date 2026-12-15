// Which book a signed-in person's records live in.
//
// One person's records can sit in a book whose account name is not their Clerk
// subject. That happened once: before the session decided the book, records were
// filed under the account a licence key named, and one person's work went into
// the shared demo book. Their bytes are sealed at rest under that book's own
// account name, so moving them is not a copy of a row; it is a decrypt and a
// re-seal under the new name. A binding avoids that: it records, once, that this
// subject's records are in that book, and the read path follows it.
//
// The rules that keep it from becoming a hole:
//   - only a verified session subject is ever looked up here. A licence key is
//     never consulted, so a key cannot become a read path again.
//   - a binding is written once and never changed. A second attempt to point the
//     same subject somewhere else is refused, not applied.
//   - no binding means the person's own account, which is the default and the
//     state every other account is in.

export const BINDINGS = 'book_bindings';

export async function ensureBindings(client) {
  await client.query(`CREATE TABLE IF NOT EXISTS ${BINDINGS} (
    sub TEXT PRIMARY KEY,
    book_account TEXT NOT NULL,
    bound_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    note TEXT
  )`);
}

// The decision, with no database in it: a binding wins, and without one the
// subject's own account is the book.
export function resolvedBook(sub, row) {
  const who = String(sub || '').trim();
  if (!who) return null;
  const bound = row && row.book_account ? String(row.book_account).trim() : '';
  return bound || who;
}

// The book for a verified subject. A lookup that fails throws to the caller,
// which must fall back to the subject's own account rather than to anything else.
export async function bookAccountFor(sub, { client }) {
  const who = String(sub || '').trim();
  if (!who) return null;
  await ensureBindings(client);
  const { rows } = await client.query(`SELECT book_account FROM ${BINDINGS} WHERE sub = $1`, [who]);
  return resolvedBook(who, rows[0] || null);
}

// Is this book somebody's records? A book that is bound to a person is not a
// book a licence key may open, however the key was signed.
export async function isBoundAccount(bookAccount, { client }) {
  const book = String(bookAccount || '').trim();
  if (!book) return false;
  await ensureBindings(client);
  const { rows } = await client.query(`SELECT 1 FROM ${BINDINGS} WHERE book_account = $1 LIMIT 1`, [book]);
  return rows.length > 0;
}

// Write a binding once. An existing row for the same subject is left exactly as
// it is: a different book is refused, not overwritten.
export async function bindBook({ sub, bookAccount, note = null }, { client }) {
  const who = String(sub || '').trim();
  const book = String(bookAccount || '').trim();
  if (!who || !book) return { ok: false, reason: 'a binding needs a subject and a book' };
  await ensureBindings(client);
  const { rowCount } = await client.query(
    `INSERT INTO ${BINDINGS} (sub, book_account, note) VALUES ($1, $2, $3)
     ON CONFLICT (sub) DO NOTHING`, [who, book, note]);
  const { rows } = await client.query(`SELECT sub, book_account, bound_at FROM ${BINDINGS} WHERE sub = $1`, [who]);
  const row = rows[0] || null;
  if (!row) return { ok: false, reason: 'the binding was not written' };
  if (row.book_account !== book) {
    return { ok: false, reason: `already bound to ${row.book_account}`, book_account: row.book_account, created: false };
  }
  return { ok: true, created: rowCount === 1, book_account: row.book_account, bound_at: row.bound_at };
}
