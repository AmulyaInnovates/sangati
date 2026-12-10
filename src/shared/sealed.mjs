// Optional encryption for health files.
//
// A health record should not sit on a disk in the clear. If SANGATI_HEALTH_KEY is
// set, every file this vertical stores is sealed with AES-256-GCM under a key
// derived from that passphrase, and the record keeps the hash of the plaintext so
// it can still be checked. If the key is not set, files are stored as they are and
// every tool that touches one says so, because a quiet claim of encryption would be
// worse than no encryption.

import { createCipheriv, createDecipheriv, randomBytes, scryptSync, timingSafeEqual } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';

const MAGIC = Buffer.from('SGL1');

export function healthKey() {
  const k = process.env.SANGATI_HEALTH_KEY;
  return k && k.trim() ? k : null;
}

export function encryptionState() {
  return healthKey()
    ? { encrypted: true, how: 'AES-256-GCM under SANGATI_HEALTH_KEY' }
    : { encrypted: false, how: 'not encrypted: SANGATI_HEALTH_KEY is not set, so files are stored as they are' };
}

export function sealBytes(buf, passphrase = healthKey()) {
  const salt = randomBytes(16);
  const iv = randomBytes(12);
  const key = scryptSync(passphrase, salt, 32);
  const cipher = createCipheriv('aes-256-gcm', key, iv);
  const body = Buffer.concat([cipher.update(buf), cipher.final()]);
  return Buffer.concat([MAGIC, salt, iv, cipher.getAuthTag(), body]);
}

export function openBytes(buf, passphrase = healthKey()) {
  if (!buf.subarray(0, 4).equals(MAGIC)) return buf;
  if (!passphrase) throw new Error('This file is sealed and SANGATI_HEALTH_KEY is not set.');
  const salt = buf.subarray(4, 20);
  const iv = buf.subarray(20, 32);
  const tag = buf.subarray(32, 48);
  const body = buf.subarray(48);
  const key = scryptSync(passphrase, salt, 32);
  const decipher = createDecipheriv('aes-256-gcm', key, iv);
  decipher.setAuthTag(tag);
  return Buffer.concat([decipher.update(body), decipher.final()]);
}

export function sealFile({ from, to }) {
  const raw = readFileSync(from);
  if (healthKey()) {
    writeFileSync(to, sealBytes(raw));
    return { sealed: true };
  }
  writeFileSync(to, raw);
  return { sealed: false };
}

export { timingSafeEqual };
