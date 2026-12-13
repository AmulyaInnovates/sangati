// Test-stage lifecycle. A trusted caller must verify book ownership before
// invoking this module and pass the verified identity, never request fields.
import { randomUUID } from 'node:crypto';
import { atRestAvailable, isSealedAtRest, openAtRest, sealAtRest } from './at-rest.mjs';
import { currentBook, setting, run, setSetting, tx } from './db.mjs';
import { exchangeCalendarCode, matchesCalendarConsent, newCalendarConsent } from './calendar-consent.mjs';

const ATTEMPT = 'calendar.oauth.pending';
const GRANT = 'calendar.oauth.grant';
const EPOCH = 'calendar.oauth.epoch';
function requirePrivateBook({ account, owner }) {
  if (!owner || !account || ['preview', 'demo', 'buyer-test'].includes(account) || currentBook().key !== account || !atRestAvailable()) {
    throw new Error('Calendar setup needs verified book ownership and encrypted storage.');
  }
}
function forget(key) { run('DELETE FROM settings WHERE key = ?', key); }
function write(key, value, account) {
  const sealed = sealAtRest(Buffer.from(JSON.stringify(value)), account);
  if (!isSealedAtRest(sealed)) throw new Error('Encrypted Calendar storage is unavailable.');
  setSetting(key, sealed.toString('base64'));
}
function read(key, account) {
  const raw = setting(key);
  if (!raw) return null;
  const sealed = Buffer.from(raw, 'base64');
  if (!isSealedAtRest(sealed)) throw new Error('Calendar storage cannot be read safely.');
  return JSON.parse(openAtRest(sealed, account).toString('utf8'));
}

export function startCalendarConnection({ clientId, account, owner, browserBinding, redirectUri, now }) {
  requirePrivateBook({ account, owner });
  if (!browserBinding) throw new Error('Calendar setup needs a browser binding.');
  const { url, attempt } = newCalendarConsent({ clientId, account, owner, redirectUri, now });
  tx(() => {
    const epoch = randomUUID();
    setSetting(EPOCH, epoch);
    write(ATTEMPT, { ...attempt, clientId, browserBinding, epoch }, account);
  });
  return { url };
}

export async function finishCalendarConnection({ clientId, clientSecret, account, owner, browserBinding, state, code, now, fetcher }) {
  requirePrivateBook({ account, owner });
  if (!clientSecret || !code) throw new Error('Calendar authorization is incomplete. No grant was saved.');
  const attempt = tx(() => {
    const pending = read(ATTEMPT, account);
    if (!pending || !browserBinding || pending.browserBinding !== browserBinding || pending.clientId !== clientId
      || !matchesCalendarConsent({ attempt:pending, state, owner, account, now })) {
      throw new Error('This Calendar attempt is no longer valid. No grant was saved.');
    }
    // The trusted caller serializes book access across hosted requests. Consume
    // once in SQLite before the provider call; failures require a fresh start.
    forget(ATTEMPT);
    return pending;
  });
  const { refreshToken } = await exchangeCalendarCode({ clientId, clientSecret, code, verifier:attempt.verifier, redirectUri:attempt.redirectUri, fetcher });
  tx(() => {
    if (setting(EPOCH) !== attempt.epoch) throw new Error('Calendar setup changed before it finished. No grant was saved.');
    write(GRANT, { refreshToken, owner, epoch:attempt.epoch }, account);
  });
  return { authorized: true, calendarSelected: false };
}

export function calendarConnectionStatus({ account, owner }) {
  requirePrivateBook({ account, owner });
  const grant = read(GRANT, account);
  return { authorized: grant?.owner === owner, calendarSelected: false };
}

export function disconnectCalendarLocally({ account, owner }) {
  requirePrivateBook({ account, owner });
  return tx(() => {
    const grant = read(GRANT, account);
    if (grant && grant.owner !== owner) throw new Error('Calendar ownership changed. No grant was removed.');
    setSetting(EPOCH, randomUUID());
    forget(ATTEMPT);
    forget(GRANT);
    return { authorized: false, providerRevoke: 'not attempted' };
  });
}
