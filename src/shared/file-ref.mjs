// Where a file comes from, when a tool needs one.
//
// A buyer's agent cannot hand this deployment a path on the buyer's own laptop:
// the file has to come in over HTTP first. The upload endpoint keeps those bytes
// in the file store and hands back an id, and every file tool accepts that id in
// the place of a path. A path is still accepted, for a clone on a laptop and for
// the owner's own machine.
//
// One helper, so an id cannot mean one thing in the file jobs and another in the
// health record or the document filer.

import { mkdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, extname, join } from 'node:path';
import { ToolError } from './tool-error.mjs';
import { getFile } from './file-store.mjs';

const ID = /^f_[a-z0-9]{6,}$/i;

export const isFileId = (ref) => ID.test(String(ref == null ? '' : ref).trim());

const MIME = {
  pdf: 'application/pdf', png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg',
  bmp: 'image/bmp', txt: 'text/plain', md: 'text/plain', csv: 'text/csv', json: 'application/json',
};

export function mimeOf(name) {
  const ext = extname(String(name || '')).replace(/^\./, '').toLowerCase();
  return MIME[ext] || 'application/octet-stream';
}

// The bytes behind a reference, as a path this process can read.
//
// An id is fetched from the store under the licence's own account, so one buyer's
// id is never another buyer's file, and it is written to a scratch path for the
// length of the call. A path is handed back as given: whether it exists is the
// job of the tool that opens it, which says so in its own words.
export async function refPath(ref, { account = null, what = 'file' } = {}) {
  const s = String(ref == null ? '' : ref).trim();
  if (!s) {
    throw new ToolError('NO_FILE', `No ${what} was named. Give a path on this machine, or a file id from POST /api/v1/files/upload. Nothing was made.`);
  }
  if (!isFileId(s)) {
    return { path: s, name: basename(s), from: 'path', mime: mimeOf(s), id: null };
  }
  if (!account) {
    throw new ToolError('FILE_ID_NEEDS_KEY', `"${s}" is a file id, and a file id is looked up in the files of the licence that sent it. This call came without one. Nothing was made.`);
  }
  const file = await getFile(s, account);
  if (!file) {
    throw new ToolError('NO_FILE', `No uploaded file "${s}" is in this account. Upload it again with POST /api/v1/files/upload and use the id it returns, or give a path. Nothing was made.`);
  }
  const dir = join(tmpdir(), 'sangati-refs');
  mkdirSync(dir, { recursive: true });
  const safe = String(file.name || 'file').replace(/[^a-z0-9._-]+/gi, '-').slice(0, 60) || 'file';
  const path = join(dir, `${file.id}-${safe}`);
  writeFileSync(path, file.buffer);
  return { path, name: file.name || safe, from: 'id', mime: file.mime || mimeOf(safe), id: file.id };
}

// The same reference, for a tool that only needs the words: the name to put in
// front of the owner, without reading the bytes twice.
export async function refName(ref, { account = null, what = 'file' } = {}) {
  if (!isFileId(ref)) {
    const s = String(ref == null ? '' : ref).trim();
    if (!s) throw new ToolError('NO_FILE', `No ${what} was named. Nothing was made.`);
    return basename(s);
  }
  const got = await refPath(ref, { account, what });
  return got.name;
}
