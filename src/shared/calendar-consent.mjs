// Pure OAuth request primitives for the per-book Calendar connection. The
// caller must store the attempt in the owner's book, bind a same-browser
// callback, atomically consume state, and recheck the owner's session.
import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';

export const CALENDAR_APP_SCOPE = 'https://www.googleapis.com/auth/calendar.app.created';
export const CALENDAR_CALLBACK = 'https://sangati.alpha-forge.dev/api/google-calendar/callback';
export const CALENDAR_TEST_CALLBACK = 'http://localhost:7790/api/google-calendar/callback';
const redirects = new Set([CALENDAR_CALLBACK, CALENDAR_TEST_CALLBACK]);
const CONSENT = 'https://accounts.google.com/o/oauth2/v2/auth';
const TOKEN = 'https://oauth2.googleapis.com/token';
const TTL = 5 * 60_000;
const digest = (s) => createHash('sha256').update(s).digest('base64url');

export function newCalendarConsent({ clientId, owner, account, redirectUri = CALENDAR_CALLBACK, now = Date.now() }) {
  if (!redirects.has(redirectUri)) throw new Error('Unregistered Calendar callback.');
  if (!clientId || !owner || !account || account === 'preview') throw new Error('A configured OAuth client and a private, verified book owner are required.');
  const state = randomBytes(32).toString('base64url');
  const verifier = randomBytes(32).toString('base64url');
  const url = new URL(CONSENT);
  url.search = new URLSearchParams({ client_id:clientId, redirect_uri:redirectUri, response_type:'code',
    scope:CALENDAR_APP_SCOPE, access_type:'offline', prompt:'consent', state,
    code_challenge:digest(verifier), code_challenge_method:'S256' });
  return { url:url.href, attempt:{ stateHash:digest(state), verifier, owner, account, redirectUri, expiresAt:now+TTL } };
}

export function matchesCalendarConsent({ attempt, state, owner, account, now = Date.now() }) {
  if (!attempt || !state || !owner || !account || account === 'preview' || attempt.owner !== owner || attempt.account !== account || !(attempt.expiresAt > now)) return false;
  const found = Buffer.from(digest(state));
  const stored = Buffer.from(attempt.stateHash);
  return found.length === stored.length && timingSafeEqual(found, stored);
}

export async function exchangeCalendarCode({ clientId, clientSecret, code, verifier, redirectUri = CALENDAR_CALLBACK, fetcher = fetch }) {
  if (!redirects.has(redirectUri)) throw new Error('Unregistered Calendar callback.');
  if (!clientId || !clientSecret || !code || !verifier) throw new Error('Calendar authorization is incomplete. No grant was saved.');
  let result;
  try {
    result = await fetcher(TOKEN, { method:'POST', redirect:'error', signal:AbortSignal.timeout(10_000),
      body:new URLSearchParams({ client_id:clientId, client_secret:clientSecret, redirect_uri:redirectUri, code,
        code_verifier:verifier, grant_type:'authorization_code' }) });
    if (result.ok) result = await result.json();
    else throw new Error('Grant refused');
  } catch {
    throw new Error('Google did not verify the Calendar grant. No grant was saved.');
  }
  const scopes = String(result.scope || '').split(/\s+/).filter(Boolean);
  if (scopes.length !== 1 || scopes[0] !== CALENDAR_APP_SCOPE || typeof result.refresh_token !== 'string' || !result.refresh_token) {
    throw new Error('Google did not provide the expected calendar-only grant. No grant was saved.');
  }
  return { refreshToken: result.refresh_token };
}
