// Where a made document's bytes are kept on this machine.
//
// A deployed function runs from a read-only root: writing next to the code throws
// ENOENT, and the caller learns nothing except a path it should never see. So the
// scratch copy goes somewhere writable and disposable, and the durable copy is the
// file store (Postgres). A local install keeps its copy under the repo only when
// the repo is writable.
//
// SANGATI_DOC_DIR overrides it, which is how the suite stands in for the deployed
// filesystem: point it at a path that cannot be written and every builder has to
// refuse cleanly rather than fail after the owner's yes.

import { mkdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { ROOT } from './db.mjs';

export function docDir() {
  if (process.env.SANGATI_DOC_DIR) return resolve(process.env.SANGATI_DOC_DIR);
  return join(tmpdir(), 'sangati-documents');
}

// Is there anywhere to put the bytes? True when the file store is configured (the
// bytes live in Postgres and the local copy is only a convenience), or when the
// scratch directory can actually be written.
export function canKeepDocuments() {
  const { filesAvailable } = requireFileStore();
  if (filesAvailable()) return true;
  try {
    const dir = docDir();
    mkdirSync(dir, { recursive: true });
    const probe = join(dir, `.probe-${process.pid}`);
    writeFileSync(probe, 'ok');
    return true;
  } catch {
    return false;
  }
}

// Keep a scratch copy and return its path, or null when it cannot be written. It
// never throws: a document that was made is worth handing back even if the copy
// on this machine could not be kept.
export function keepScratch(name, bytes) {
  try {
    const dir = docDir();
    mkdirSync(dir, { recursive: true });
    const safe = String(name || 'document.pdf').replace(/[^A-Za-z0-9._-]+/g, '-');
    const path = join(dir, `${Date.now()}-${safe}`);
    writeFileSync(path, bytes);
    return path;
  } catch (err) {
    process.stderr.write(`[sangati-docs] no scratch copy: ${err && err.code ? err.code : 'failed'}\n`);
    return null;
  }
}

// A path a caller may see: never the machine's own root. The store id is the
// handle; a filesystem path is for the operator's log, not the buyer's answer.
export function publicPath(path) {
  if (!path) return null;
  const root = String(ROOT);
  if (path.startsWith(root)) return path.slice(root.length + 1);
  if (/^\/(var|home|Users|private|tmp)\//.test(path)) return path.split('/').pop();
  return path;
}

function requireFileStore() {
  // Imported lazily: file-store pulls in the pg pool, which the CLI does not need.
  const mod = globalThis.__sangatiFileStore;
  if (mod) return mod;
  // The same rule as book-store's durableUrl: a named store is the only one
  // used, so this check cannot claim a store the book itself would refuse.
  return {
    filesAvailable: () => {
      const named = process.env.SANGATI_DB_URL;
      if (named !== undefined) return Boolean(String(named).trim());
      return Boolean(process.env.DATABASE_URL || process.env.POSTGRES_URL);
    },
  };
}
