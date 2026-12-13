import assert from 'node:assert/strict';
import {mkdtempSync} from 'node:fs';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
process.env.SANGATI_DB=join(mkdtempSync(join(tmpdir(),'calendar-fixture-')),'test.db');
process.env.SANGATI_MASTER_KEY='test-only encryption fixture';
const {withAccount,setting}=await import('../src/shared/db.mjs');
const {CALENDAR_APP_SCOPE,CALENDAR_TEST_CALLBACK}=await import('../src/shared/calendar-consent.mjs');
const {startCalendarConnection,finishCalendarConnection,calendarConnectionStatus,disconnectCalendarLocally,disconnectCalendarConnection}=await import('../src/shared/calendar-connection.mjs');
const ctx={account:'synthetic-education-calendar',owner:'fixture-owner',clientId:'fixture-client',clientSecret:'fixture-secret',browserBinding:'fixture-browser',redirectUri:CALENDAR_TEST_CALLBACK,now:1000};
let exchanges=0;
const fetcher=async (_url,opts)=>{
 exchanges++;
 assert.equal(opts.body.get('redirect_uri'),CALENDAR_TEST_CALLBACK);
 return Response.json({scope:CALENDAR_APP_SCOPE, refresh_token:'fixture-refresh'});
};
await withAccount(ctx.account,async()=>{
 const start=()=>new URL(startCalendarConnection(ctx).url).searchParams.get('state');
 const state=start();
 const args={...ctx,state,code:'fixture-code',fetcher};
 assert.equal(setting('calendar.oauth.pending').includes(state),false);
 await assert.rejects(()=>finishCalendarConnection({...args,browserBinding:'another browser'}),/no longer valid/);
 await assert.rejects(()=>finishCalendarConnection({...args,now:301000}),/no longer valid/);
 await assert.rejects(()=>finishCalendarConnection({...args,owner:'another owner'}),/no longer valid/);
 await withAccount('different-book',async()=>{await assert.rejects(()=>finishCalendarConnection(args),/verified book ownership/);});
 assert.equal(exchanges,0);
 assert.deepEqual(await finishCalendarConnection(args),{authorized:true,calendarSelected:false});
 assert.equal(setting('calendar.oauth.grant').includes('fixture-refresh'),false);
 await assert.rejects(()=>finishCalendarConnection(args),/no longer valid/);
 assert.equal(exchanges,1);
 assert.equal(calendarConnectionStatus(ctx).authorized,true);
 assert.deepEqual(await disconnectCalendarConnection({...ctx, fetcher:async(url,opts)=>{
  assert.equal(url,'https://oauth2.googleapis.com/revoke');
  assert.equal(opts.body.get('token'),'fixture-refresh');
  return new Response(null,{status:200});
 }}),{authorized:false,providerRevoke:'confirmed'});
 assert.equal(setting('calendar.oauth.grant'),null);
 assert.equal(calendarConnectionStatus(ctx).authorized,false);
 const interrupted={...args,state:start(),fetcher:async (...request)=>{
  disconnectCalendarLocally(ctx);
  return fetcher(...request);
 }};
 await assert.rejects(()=>finishCalendarConnection(interrupted),/setup changed/);
 assert.equal(calendarConnectionStatus(ctx).authorized,false);
});
console.log('  ok    synthetic Calendar lifecycle binds owner and browser, consumes a grant once, seals it, and cannot restore it after disconnect');
