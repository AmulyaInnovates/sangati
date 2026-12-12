// Encryption at rest, per buyer.
//
// The book snapshot and every file in the file store are sealed under a key derived
// for that account from one deployment master key. A stolen database dump is then
// unreadable without the master, and one buyer's data cannot be opened with another
// buyer's key even if the master is in hand.
//
// The master is one secret in the deployment's environment (SANGATI_MASTER_KEY),
// never in the repo. A per-account key is derived from it with HKDF-SHA256, so
// there is no second secret to lose and no key table to leak; rotating the master
// re-seals everything at the next write.
//
// What this is not: it does not protect against someone who has the master key, and
// it does not stop the running process from reading what it is asked to read. It
// protects the data at rest: a stolen dump, a leaked backup, a snapshot copied out
// of the database.
//
// The magic bytes are the version marker. A value that does not start with them is
// read as it is, which is how rows written before this existed keep working while
// they are migrated.

import { createCipheriv, createDecipheriv, hkdfSync, randomBytes } from 'node:crypto';

const MAGIC = Buffer.from('SGL2');
const SALT = Buffer.from('sangati-at-rest-v1');

export function masterKey() {
  const k = process.env.SANGATI_MASTER_KEY;
  return k && String(k).trim() ? String(k).trim() : null;
}

export function atRestAvailable() { return Boolean(masterKey()); }

export function isSealedAtRest(buf) {
  return Boolean(buf && buf.length > 4 && buf.subarray(0, 4).equals(MAGIC));
}

function keyFor(account) {
  const master = masterKey();
  if (!master) return null;
  const derived = hkdfSync('sha256', Buffer.from(master, 'utf8'), SALT, Buffer.from(String(account || ''), 'utf8'), 32);
  return Buffer.from(derived);
}

export function sealAtRest(bytes, account) {
  const buf = Buffer.isBuffer(bytes) ? bytes : Buffer.from(bytes);
  const key = keyFor(account);
  if (!key) return buf;
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', key, iv);
  const body = Buffer.concat([cipher.update(buf), cipher.final()]);
  return Buffer.concat([MAGIC, iv, cipher.getAuthTag(), body]);
}

// Returns the bytes as they were sealed. A value that is not sealed comes back
// unchanged, so a half-migrated store reads correctly.
export function openAtRest(bytes, account) {
  const buf = Buffer.isBuffer(bytes) ? bytes : Buffer.from(bytes);
  if (!isSealedAtRest(buf)) return buf;
  const key = keyFor(account);
  if (!key) {
    const err = new Error('This data is encrypted at rest and SANGATI_MASTER_KEY is not set on this deployment, so it cannot be opened.');
    err.code = 'AT_REST_NO_KEY';
    throw err;
  }
  const iv = buf.subarray(4, 16);
  const tag = buf.subarray(16, 32);
  const body = buf.subarray(32);
  const decipher = createDecipheriv('aes-256-gcm', key, iv);
  decipher.setAuthTag(tag);
  try {
    return Buffer.concat([decipher.update(body), decipher.final()]);
  } catch {
    const err = new Error('This data could not be opened with this account\'s key. It was sealed for a different account, or it has been changed.');
    err.code = 'AT_REST_WRONG_KEY';
    throw err;
  }
}
