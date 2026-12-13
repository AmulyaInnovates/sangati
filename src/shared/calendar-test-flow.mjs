// Staging-only browser-to-server flow. The caller must return a verified
// private book identity and a browser binding from its signed-in session.
import { withBook } from './book-store.mjs';
import { CALENDAR_TEST_CALLBACK } from './calendar-consent.mjs';
import { startCalendarConnection, finishCalendarConnection, calendarConnectionStatus, disconnectCalendarConnection } from './calendar-connection.mjs';

export function calendarTestFlow({ clientId, clientSecret, authenticate, fetcher, useBook = withBook }) {
  if (!clientId || !clientSecret || typeof authenticate !== 'function') throw new Error('Calendar test setup is not configured.');
  return async ({ method, action, request, body }) => {
    const allowed = { start:'POST', finish:'POST', status:'GET', disconnect:'POST' };
    if (!Object.hasOwn(allowed, action) || allowed[action] !== method) return { status:405, body:{ error:'METHOD_NOT_ALLOWED' } };
    const identity = await authenticate(request);
    if (!identity?.owner || !identity?.account || !identity?.browserBinding) return { status:403, body:{ error:'OWNER_REQUIRED' } };
    const { account, owner, browserBinding } = identity;
    const ctx = { account, owner, browserBinding, clientId, clientSecret };
    try {
      return await useBook(async () => {
        if (action === 'start') return { status:200, body:startCalendarConnection({...ctx,redirectUri:CALENDAR_TEST_CALLBACK}) };
        if (action === 'status') return { status:200, body:calendarConnectionStatus(ctx) };
        if (action === 'disconnect') return { status:200, body:await disconnectCalendarConnection({...ctx,fetcher}) };
        if (typeof body?.state !== 'string' || typeof body?.code !== 'string' || body.state.length > 100 || body.code.length > 4096) {
          return { status:400, body:{ error:'INVALID_CALLBACK', message:'No grant was saved. Start again if you want to connect.' } };
        }
        // A failed exchange still consumes the attempt: return an ordinary
        // failure result from inside the book so that change is persisted.
        try { return { status:200, body:await finishCalendarConnection({...ctx,state:body.state,code:body.code,fetcher}) }; }
        catch { return { status:400, body:{ error:'CALENDAR_GRANT_REFUSED', message:'No grant was saved. Start again if you want to connect.' } }; }
      }, { account });
    } catch {
      return { status:503, body:{ error:'CALENDAR_TEMPORARILY_UNAVAILABLE', message:'Calendar setup could not finish. Check its status before trying again.' } };
    }
  };
}
