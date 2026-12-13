import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { CALENDAR_APP_SCOPE,CALENDAR_CALLBACK,newCalendarConsent,matchesCalendarConsent,exchangeCalendarCode } from '../src/shared/calendar-consent.mjs';
const context={clientId:'fixture-client',owner:'clerk-a',account:'book-a',now:100};
const a=newCalendarConsent(context);
const url=new URL(a.url);
const state=url.searchParams.get('state');
assert.equal(url.origin,'https://accounts.google.com');
assert.equal(url.searchParams.get('redirect_uri'),CALENDAR_CALLBACK);
assert.equal(url.searchParams.get('scope'),CALENDAR_APP_SCOPE);
assert.equal(url.searchParams.get('code_challenge'),createHash('sha256').update(a.attempt.verifier).digest('base64url'));
assert.ok(matchesCalendarConsent({...context,state,attempt:a.attempt}));
for (const changed of [{state:'different'},{owner:'clerk-b'},{account:'book-b'},{now:300_100}]) assert.equal(matchesCalendarConsent({...context,state,attempt:a.attempt,...changed}),false);
assert.throws(()=>newCalendarConsent({...context,account:'preview'}));
const args={clientId:context.clientId,clientSecret:'fixture',code:'fixture-code',verifier:a.attempt.verifier};
assert.deepEqual(await exchangeCalendarCode({...args,fetcher:async(u,o)=>{
 assert.equal(u,'https://oauth2.googleapis.com/token');
 assert.equal(o.body.get('code_verifier'),a.attempt.verifier);
 return Response.json({scope:CALENDAR_APP_SCOPE,refresh_token:'fixture-refresh'});
}}),{refreshToken:'fixture-refresh'});
for (const result of [{scope:'openid',refresh_token:'fixture'},{scope:CALENDAR_APP_SCOPE},{scope:CALENDAR_APP_SCOPE+' openid',refresh_token:'fixture'}]) {
 await assert.rejects(exchangeCalendarCode({...args,fetcher:async()=>Response.json(result)}),/expected calendar-only grant/);
}
console.log('  ok    Calendar consent primitives bind the callback to the verified book and reject expired or broader grants with fixtures only');
