import assert from 'node:assert/strict';
import { mock } from 'node:test';
import { execFileSync } from 'node:child_process';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
const dir=mkdtempSync(join(tmpdir(),'sangati-payables-list-'));
Object.assign(process.env,{SANGATI_DB:join(dir,'db'),SANGATI_DOC_DIR:join(dir,'docs'),SANGATI_LOG_DIR:join(dir,'logs')});
const { withAccount }=await import('../src/shared/db.mjs');
const { dispatch }=await import('../src/shared/registry.mjs');
const { VERTICALS_BY_ID }=await import('../src/shared/verticals.mjs');
const { ScopeSet }=await import('../src/shared/scopes.mjs');
const { addBill, markBillPaid, billById }=await import('../src/verticals/finance/store.mjs');
const vertical=VERTICALS_BY_ID.finance;
const tool=vertical.tools.find(t=>t.name==='documents');
await withAccount('preview',async()=>{
 const a=addBill({vendor:'Fixture Electricity',amountPaise:75000,dueOn:'2027-01-10'});
 const b=addBill({vendor:'Fixture Paid',amountPaise:40000,dueOn:'2027-01-12'});
 markBillPaid({billId:b.id});
 const out=await dispatch({vertical,tool,args:{op:'payables_checklist'},grants:new ScopeSet(['finance:A']),account:'preview'});
 assert.ok(out.made?.id,JSON.stringify(out));
 assert.equal(out.data.total_paise,75000);
 const text=execFileSync('pdftotext',[join(dir,'docs',out.data.filed.file),'-'],{encoding:'utf8'});
 assert.match(text,/Fixture Electricity/);
 assert.match(text,/2027-01-10/);
 assert.doesNotMatch(text,/Fixture Paid/);
 assert.equal(billById(a.id).status,'due');
});
console.log('  ok    the preview account makes a readable checklist containing only due bills and leaves their status unchanged');
await withAccount('preview',async()=>{
 const reviews=()=>dispatch({vertical,tool,args:{op:'recurring_charge_review'},grants:new ScopeSet(['finance:A']),account:'preview'});
 assert.equal((await reviews()).error.code,'NO_RECURRING_CHARGES');
 const { run }=await import('../src/shared/db.mjs');
 for(const [id,on,merchant,paise] of [['fin_test_1','2026-09-10','Fixture Phone Plan',40000],['fin_test_2','2026-10-10','Fixture Phone Plan',43000],['fin_test_3','2026-10-16','Fixture Single Charge',90000]]) {
  run('INSERT INTO fin_transactions (id,posted_on,description,counterparty,amount_paise,direction,created_at) VALUES (?,?,?,?,?,?,?)',id,on,merchant,merchant,paise,'out',on);
 }
 const out=await reviews();
 assert.ok(out.made?.id,JSON.stringify(out));
 const text=execFileSync('pdftotext',[join(dir,'docs',out.data.filed.file),'-'],{encoding:'utf8'});
 assert.match(text,/Fixture Phone Plan/);
 assert.match(text,/2026-10-10/);
 assert.match(text,/Rs 430\.00/);
 assert.match(text,/do not confirm a subscription/);
 assert.doesNotMatch(text,/Fixture Single Charge/);
});
console.log('  ok    the public preview opens a recurring-charge PDF without inventing renewal dates or including one-offs');
await withAccount('preview',async()=>{
 const { all }=await import('../src/shared/db.mjs');
 const v=VERTICALS_BY_ID.time;
 const request={ vertical:v,tool:v.tools.find(t=>t.name==='documents'),grants:new ScopeSet(['time:A']),account:'preview' };
 const topics=[{topic:'Review the fixture',minutes:10},{topic:'Choose a next step',minutes:5}];
 const out=await dispatch({...request,args:{op:'agenda_file',agenda_title:'Fixture planning agenda',agenda_topics:topics}});
 assert.ok(out.made?.id,JSON.stringify(out));
 assert.equal(out.data.planned_minutes,15);
 const text=execFileSync('pdftotext',[join(dir,'docs',out.data.filed.file),'-'],{encoding:'utf8'});
 for(const part of ['Fixture planning agenda','15 minutes','Decisions and next steps','Choose a next step']) assert.ok(text.includes(part),text);
 assert.equal(all('SELECT * FROM tim_events').length,0);
 const untimed=await dispatch({...request,args:{op:'agenda_file',agenda_title:'No durations supplied',agenda_topics:[{topic:'Discuss scope'}]}});
 assert.equal(untimed.data.planned_minutes,null);
});
console.log('  ok    the preview agenda opens, shows only supplied time and creates no events');
await withAccount('preview',async()=>{
 const biz=await import('../src/verticals/business/store.mjs');
 const v=VERTICALS_BY_ID.business;
 const request={ vertical:v,tool:v.tools.find(t=>t.name==='documents'),grants:new ScopeSet(['business:A']),account:'preview' };
 const call=(args)=>dispatch({...request,args});
 if(!biz.purchaseOrders(5).length){
  const empty=await call({op:'purchase_order'});
  assert.equal(empty.status,'error',JSON.stringify(empty));
  assert.equal(empty.error.code,'PURCHASE_ORDER_NOT_FOUND');
 }
 biz.savePurchaseOrder({poNumber:'PO-20261212-1',supplierName:'Fixture Traders',
  body:'Purchase order PO-20261212-1\nFrom: Fixture Shop\nTo: Fixture Traders\n\n  Fixture Bolt (FIX-1): 12 piece @ \u20b940.00\n\nEstimated total: \u20b9480.00\nDelivery to the shop.',
  totalPaise:48000});
 const out=await call({op:'purchase_order'});
 assert.ok(out.made?.id,JSON.stringify(out));
 assert.equal(out.data.po_number,'PO-20261212-1');
 assert.equal(out.data.total_paise,48000);
 const text=execFileSync('pdftotext',[join(dir,'docs',out.data.filed.file),'-'],{encoding:'utf8'});
 for(const part of ['PO-20261212-1','Fixture Traders','Fixture Bolt','Rs 40.00','Rs 480.00','Authorised by','Nothing was sent to the supplier']) assert.ok(text.includes(part),text);
 assert.ok(!/[\u20b9\u00b9]/.test(text),'a rupee sign or its missing-glyph mark reached the page');
 assert.equal(biz.purchaseOrders(1)[0].status,'draft');
});
console.log('  ok    the recorded purchase order prints as recorded, with its total and a signature line, and stays a draft');
await withAccount('preview',async()=>{
 const { run }=await import('../src/shared/db.mjs');
 const ppl=await import('../src/verticals/people/store.mjs');
 const v=VERTICALS_BY_ID.time;
 const request={ vertical:v,tool:v.tools.find(t=>t.name==='documents'),grants:new ScopeSet(['time:A']),account:'preview' };
 const call=(args)=>dispatch({...request,args});
 const missing=await call({op:'brief_file',person:'Nobody At All'});
 assert.equal(missing.status,'error',JSON.stringify(missing));
 assert.equal(missing.error.code,'PERSON_NOT_FOUND');
 const p=ppl.addContact({name:'Fixture Meera',phone:'9999900001',relation:'colleague'});
 run('INSERT INTO ppl_threads (id, person_id, channel, last_from, last_at, last_text, awaiting_reply) VALUES (?,?,?,?,?,?,?)','th_fixture_meera',p.id,'whatsapp','Fixture Meera','2026-12-09','fixture last line about the venue',1);
 ppl.rememberAbout({personId:p.id,personName:'Fixture Meera',about:'prefers mornings'});
 ppl.addPromise({personName:'Fixture Meera',personId:p.id,promise:'send the fixture slides',dueOn:'2026-12-20'});
 const out=await call({op:'brief_file',person:'Fixture Meera',on:'2026-12-12'});
 assert.ok(out.made?.id,JSON.stringify(out));
 assert.equal(out.data.person,'Fixture Meera');
 const text=execFileSync('pdftotext',[join(dir,'docs',out.data.filed.file),'-'],{encoding:'utf8'});
 for(const part of ['Meeting with Fixture Meera','fixture last line about the venue','send the fixture slides','prefers mornings','Nothing on record','No meeting with them is on the calendar']) assert.ok(text.includes(part),text);
});
console.log('  ok    the meeting briefing page carries the last exchange, the open promise and what is remembered, and a stranger is an error');
// Keep the exact overdue-days assertion independent of when the suite runs.
mock.timers.enable({ apis: ['Date'], now: new Date('2026-12-12T12:00:00Z') });
try {
  await withAccount('preview',async()=>{
   const extra=await import('../src/verticals/health/extras.mjs');
   const v=VERTICALS_BY_ID.health;
   const request={ vertical:v,tool:v.tools.find(t=>t.name==='documents'),grants:new ScopeSet(['health:A']),account:'preview' };
   const call=(args)=>dispatch({...request,args});
   const before=extra.vaccines({});
   if(!before.length){
    const empty=await call({op:'vaccine_card'});
    assert.equal(empty.status,'error',JSON.stringify(empty));
    assert.equal(empty.error.code,'NOTHING_TO_MAKE');
   }
   extra.addVaccine({vaccine:'Fixture Tetanus',doseNo:2,dueOn:'2026-11-01'});
   extra.addVaccine({vaccine:'Fixture Hepatitis B',doseNo:1,givenOn:'2026-10-01',place:'Fixture Clinic'});
   const out=await call({op:'vaccine_card'});
   assert.ok(out.made?.id,JSON.stringify(out));
   assert.equal(out.data.overdue,1);
   assert.ok(out.data.given>=1,JSON.stringify(out.data));
   const text=execFileSync('pdftotext',[join(dir,'docs',out.data.filed.file),'-'],{encoding:'utf8'});
   for(const part of ['Vaccine card','Due or overdue','Fixture Tetanus','41 day(s) overdue','Recorded as given','Fixture Hepatitis B','Fixture Clinic','no national immunisation schedule']) assert.ok(text.includes(part),text);
   assert.ok(!/-\d+ day/.test(text),'a negative count of days reached the page');
  });
} finally {
  mock.timers.reset();
}
console.log('  ok    the vaccine card opens with the overdue dose and the given dose, and refuses when nothing is recorded');
await withAccount('owner',async()=>{
 const study=await import('../src/verticals/education/store.mjs');
 const v=VERTICALS_BY_ID.education;
 const tool=v.tools.find(t=>t.name==='reports');
 const request={ vertical:v,tool,account:'owner',grants:new ScopeSet(['education:R','education:D','education:A']) };
 const call=(args,extra={})=>dispatch({...request,args,...extra});
 study.addSyllabus({subject:'Fixture Physics',className:'10',body:'Unit 1: motion. Unit 2: optics.',topics:['Fixture motion','Fixture optics','Fixture waves']});
 study.addPaper({subject:'Fixture Physics',className:'10',year:2024,title:'Fixture paper 2024',body:'Questions on fixture motion and fixture optics.',topics:['Fixture motion']});
 // This file action works in the owner book but is not enabled in the shared preview.
 const preview=await call({op:'coverage_sheet',subject:'Fixture Physics'},{account:'preview'});
 assert.equal(preview.status,'denied',JSON.stringify(preview));
 assert.equal(preview.error.code,'PREVIEW_LOCAL_ONLY');
 study.addPaper({subject:'Fixture Physics',className:'11',year:2025,title:'Another class',body:'Fixture waves'});
 const otherClass=await call({op:'coverage_sheet',subject:'Fixture Physics',class_name:'11'});
 assert.equal(otherClass.error?.code,'NO_SUBJECT');
 const out=await call({op:'coverage_sheet',subject:'Fixture Physics'});
 assert.ok(out.made?.id,JSON.stringify(out));
 assert.equal(out.data.topics,3);
 assert.equal(out.data.uncovered,1);
 const text=execFileSync('pdftotext',[join(dir,'docs',out.data.filed.file),'-'],{encoding:'utf8'});
 for(const part of ['Fixture Physics coverage','Fixture motion','Fixture optics','Fixture waves','no paper','2024','never taught']) assert.ok(text.includes(part),text);
});
console.log('  ok    the coverage sheet marks the topic no paper mentions and leaves the others covered');
