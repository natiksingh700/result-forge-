'use strict';
const assert=require('node:assert/strict'),{randomUUID}=require('node:crypto'),{Pool}=require('pg'),academic=require('../academic-session'),{todayInIndia}=require('../school-data');
assert.equal(process.env.RF_DISPOSABLE,'yes');
const base='http://127.0.0.1:'+(process.env.RF_TEST_PORT||5091)+'/',year=academic.yearForDate(),ay=year+'-'+(year+1);
async function account(){const email=randomUUID()+'@example.invalid',pass=randomUUID();let token='';
 async function api(path,method='GET',body,status){const r=await fetch(base+'api/'+path,{method,headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},body:JSON.stringify(body)});const j=await r.json();assert(status?r.status===status:r.ok,[path,r.status,j.error].join(' '));return j;}
 await api('auth/signup','POST',{email,pass,inviteCode:process.env.SIGNUP_CODE});token=(await api('auth/login','POST',{email,pass})).token;return{api,email,pass};}
(async()=>{
 const a=await account(),b=await account(),sid=randomUUID(),other=randomUUID();
 const student={id:sid,studentName:'Receipt Case QA',classSection:'5TH',address:'North',usesTransport:true};
 await a.api('students','POST',{students:[student]});await b.api('students','POST',{students:[{...student,id:other}]});
 const paths={school:'fee-ledger',transport:'transport-ledger',uniform:'extra-fees/uniform',exam:'extra-fees/exam',material:'extra-fees/material'};
 const meta={school:{},transport:{},uniform:{uniformSize:30,quantity:1},exam:{examTerm:'yearly'},material:{materialCategory:'Books',materialItem:'Test Reader',quantity:1}};
 const pay={paymentDate:todayInIndia(),paymentTime:'00:00',amount:200,paymentMode:'Cash',academicYear:ay};
 const receipts={};
 const list=async(type,id=sid,acct=a)=>{const path=paths[type]+'/'+id;return (await acct.api(path+(path.startsWith('extra-fees/')?'/export':''))).payments;};
 async function imp(type,row,expect='ok',id=sid,acct=a){return acct.api(paths[type]+'/'+id+'/import','POST',{payments:[row]},expect==='reject'&&type==='school'?400:undefined);}
 for(const type of Object.keys(paths)){
  const path=paths[type]+'/'+sid;
  for(let i=0;i<2;i++)await a.api(path+'/payments','POST',{...pay,...meta[type],requestId:randomUUID()});
  let rows=await list(type);assert.equal(rows.length,2);
  receipts[type]=rows[0];
  const same={...rows[0],receiptNo:rows[0].receipt_no.toLowerCase()};
  assert.equal((await imp(type,same)).skipped,1);
  const altered=await imp(type,{...same,amount:201},'reject');assert.equal(altered.rejected,1);
  assert.equal((await imp(type,{...same,feeType:type,fee_type:'wrong'},'reject')).rejected,1);
  rows=await list(type);assert.equal(rows.length,2);assert(rows.some(p=>p.receipt_no===receipts[type].receipt_no));
  // A first-time imported lower-case receipt retains its display ID.
  const newId=receipts[type].receipt_no.slice(0,3).toLowerCase()+randomUUID();
  const newRow={...pay,...meta[type],receiptNo:newId};
  assert.equal((await imp(type,newRow)).added,1);
  assert.equal((await imp(type,{...newRow,receiptNo:newId.toUpperCase()})).skipped,1);
  assert((await list(type)).some(p=>p.receipt_no===newId));
  // Identical IDs are allowed in another school's account.
  assert.equal((await imp(type,newRow,'ok',other,b)).added,1);
  console.log('PASS '+type+': two genuine payments, replay casing, conflicts, original display and school isolation');
 }
 // Foreign prefixes cannot be disguised by case or aliases; file metadata cannot override type.
 for(const dest of Object.keys(paths)){
  const src=dest==='school'?'uniform':'school';
  const foreign={...pay,...meta[dest],receiptNo:receipts[src].receipt_no.toLowerCase()};
  assert.equal((await imp(dest,foreign,'reject')).rejected,1);
  await a.api(paths[dest]+'/'+sid+'/import','POST',{fee_type:src,payments:[foreign]},400);
 }
 // Unknown old IDs are still one account-wide identity, never another ledger.
 const old={...pay,receiptNo:'Old-Manual-123'};
 assert.equal((await imp('school',old)).added,1);
 assert.equal((await imp('uniform',{...old,...meta.uniform,receiptNo:old.receiptNo.toUpperCase()},'reject')).rejected,1);
 // Signed backups preserve ordinary original receipt display and identical replay.
 const backup=await a.api('school-backup');
 assert.deepEqual((await a.api('school-restore','POST',backup)).conflicts,[]);
 // A historical collision must remain untouched and fail import conspicuously.
 const db=new Pool({connectionString:process.env.DATABASE_URL,ssl:false});
 try{
  const original=receipts.school,other=(await list('school')).find(p=>p.receipt_no!==original.receipt_no);
  await db.query('UPDATE fee_ledger_payments SET receipt_no=$3 WHERE user_email=$1 AND id=$2',[a.email,other.id,original.receipt_no.toLowerCase()]);
  const result=await imp('school',original,'reject');
  assert.match(result.errors.join(' '),/multiple existing receipts.*review/i);
  assert.equal((await list('school')).length,4);
 }finally{await db.end();}
 console.log('PASS cross-type prefixes, explicit type metadata, global legacy identities, backup replay and ambiguous receipt review');
 if(process.env.CHROME){
  const {chromium}=require('playwright-core'),browser=await chromium.launch({executablePath:process.env.CHROME,args:[...(await import('@sparticuz/chromium')).default.args,'--no-sandbox']});
  try{
   const ctx=await browser.newContext({viewport:{width:1280,height:900}});
   await ctx.route('**/*',r=>r.request().url().startsWith(base)?r.continue():r.abort());
   const p=await ctx.newPage();p.setDefaultTimeout(15000);let messages=[];p.on('dialog',d=>{messages.push(d.message());return d.accept();});
   await p.goto(base);await p.fill('#loginEmail',a.email);await p.fill('#loginPassword',a.pass);await p.click('#loginForm button[type=submit]');await p.waitForSelector('#newStudent');await p.click('#navFeeSectionBtn');await p.click('#navShowUniformBtn');
   await p.waitForSelector('[data-extra-student="'+sid+'"]');await p.locator('[data-extra-student="'+sid+'"] button').click();await p.click('#extraFeeStudentTransfer');
   await p.waitForFunction(id=>rfTransferStudent.value===id&&!rfTransferExport.disabled,sid);
   const payload={type:'result-forge-extra-fee-ledger',version:1,feeType:'uniform',student:{id:sid},payments:[{...receipts.uniform,receipt_no:receipts.uniform.receipt_no.toLowerCase()}],amounts:[],catalog:[]};
   await p.setInputFiles('#rfTransferFile',{name:'ledger.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify(payload))});
   await p.click('#rfTransferImport');await require('./transfer-review.cjs').confirmTransferReview(p,'uniform');await p.waitForSelector('#rfTransferModal',{state:'hidden'});
   assert.match(messages.at(-1),/Receipts added 0, skipped 1, rejected 0/);
   assert.equal((await list('uniform')).length,3);
   console.log('PASS browser JSON import case variant skips existing receipt');
  }finally{await browser.close();}
 }
})().catch(e=>{console.error(e);process.exitCode=1});
