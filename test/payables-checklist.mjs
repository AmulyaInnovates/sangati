import assert from 'node:assert/strict';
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
