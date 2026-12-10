// Files that become part of the record: a lab report, an insurance policy, a
// photographed bill. We copy the bytes into our own folder and store the hash, so
// the record can be checked later instead of trusted.

import { createHash } from 'node:crypto';
import { copyFileSync, existsSync, mkdirSync, readFileSync, statSync } from 'node:fs';
import { basename, extname, resolve } from 'node:path';
import { ROOT } from './db.mjs';

export function sha256File(path) {
  return createHash('sha256').update(readFileSync(path)).digest('hex');
}

export function fileInfo(path) {
  const abs = resolve(path);
  if (!existsSync(abs)) throw new Error(`No file at ${abs}.`);
  const st = statSync(abs);
  if (!st.isFile()) throw new Error(`${abs} is not a file.`);
  return { path: abs, bytes: st.size, sha256: sha256File(abs), name: basename(abs), ext: extname(abs).toLowerCase() };
}

// Copies into <repo>/<folder>/<sha8>-<name>. Same bytes twice, one copy.
export function storeFile({ from, folder }) {
  const info = fileInfo(from);
  const dir = resolve(ROOT, folder);
  mkdirSync(dir, { recursive: true });
  const target = resolve(dir, `${info.sha256.slice(0, 8)}-${info.name}`);
  if (!existsSync(target)) copyFileSync(info.path, target);
  return { ...info, stored_path: target, stored_relative: `${folder}/${info.sha256.slice(0, 8)}-${info.name}` };
}
