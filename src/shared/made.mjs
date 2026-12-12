// What the agent made on its own.
//
// Since tier 1, a maker inside the owner's own book runs without asking. Not
// asking is only safe if the owner can see afterwards exactly what was made and
// take it back, so every one of those runs leaves a row here, and the undo is a
// real delete of the file, not a flag on a list.

import { all, get, run } from './db.mjs';
import { nowIso } from './time.mjs';
import { deleteFile } from './file-store.mjs';

const newId = () => 'made_' + Math.random().toString(16).slice(2, 12);

export function recordMade({ account = null, vertical, tool, action, document = null, title = null, detail = null, ruleId = null }) {
  const id = newId();
  const doc = document || {};
  run(
    `INSERT INTO made_by_agent (id, account, vertical, tool, action, file_id, name, mime, byte_size, title, detail, made_at, undone_at, rule_id)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, ?)`,
    id, account, vertical, tool, action, doc.id || null, doc.name || null, doc.mime || null,
    doc.byte_size || null, title || doc.name || null, detail, nowIso(), ruleId,
  );
  return id;
}

export function listMade({ vertical = null, limit = 50 } = {}) {
  return vertical
    ? all('SELECT * FROM made_by_agent WHERE vertical = ? ORDER BY made_at DESC LIMIT ?', vertical, limit)
    : all('SELECT * FROM made_by_agent ORDER BY made_at DESC LIMIT ?', limit);
}

export function madeById(id) {
  return get('SELECT * FROM made_by_agent WHERE id = ?', id) || null;
}

export async function undoMade(id, { account = null } = {}) {
  const row = madeById(id);
  if (!row) return { ok: false, code: 'NOT_MADE', message: `No made document ${id} in this book. The list op hands out the real ids.` };
  if (row.undone_at) return { ok: false, code: 'ALREADY_UNDONE', message: `${id} was already undone at ${row.undone_at}. Nothing to do.` };
  // A row that names a stored file is not undone until the file is gone. Reporting
  // success while the file still answers its link is the one thing an undo must
  // never do, so a failed delete stops here and marks nothing.
  let deleted = false;
  if (row.file_id) deleted = await deleteFile(row.file_id, account);
  if (row.file_id && !deleted) {
    return {
      ok: false,
      code: 'FILE_NOT_DELETED',
      id,
      file_id: row.file_id,
      message: `The file ${row.file_id} is still in the store, so ${id} was not marked undone. Nothing changed.`,
    };
  }
  run('UPDATE made_by_agent SET undone_at = ? WHERE id = ?', nowIso(), id);
  return {
    ok: true,
    id,
    file_id: row.file_id,
    deleted,
    note: deleted
      ? 'The file is gone from the store. The audit line stays, marked undone.'
      : 'The row is marked undone. There was no file in the store to delete, which is what a deployment without a file store looks like.',
  };
}
