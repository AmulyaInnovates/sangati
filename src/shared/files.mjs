// Files that become part of the record: a lab report, an insurance policy, a
// photographed bill. We copy the bytes into our own folder and store the hash, so
// the record can be checked later instead of trusted.

import { createHash } from 'node:crypto';
import { copyFileSync, existsSync, mkdirSync, readFileSync, statSync } from 'node:fs';
import { basename, extname, resolve } from 'node:path';
import { ROOT } from './db.mjs';
import { ToolError } from './tool-error.mjs';

export function sha256File(path) {
  return createHash('sha256').update(readFileSync(path)).digest('hex');
}

export function fileInfo(path) {
  const abs = resolve(path);
  if (!existsSync(abs)) throw new ToolError('NO_FILE', `No file at ${abs}. Nothing was filed.`);
  const st = statSync(abs);
  if (!st.isFile()) throw new ToolError('NOT_A_FILE', `${abs} is not a file. Nothing was filed.`);
  return { path: abs, bytes: st.size, sha256: sha256File(abs), name: basename(abs), ext: extname(abs).toLowerCase() };
}
