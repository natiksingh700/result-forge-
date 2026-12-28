'use strict';
const assert=require('node:assert/strict'),{randomUUID}=require('node:crypto'),fs=require('node:fs'),academic=require('../academic-session');
assert.equal(process.env.RF_DISPOSABLE,'yes');
const base='http://127.0.0.1:'+(process.env.RF_TEST_PORT||5091)+'/',year=academic.yearForDate(),ay=year+'-'+(year+1);
const date=year+'-04-01';
const voucher='data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/lF8AAAAASUVORK5CYII=';
async function account(){const email=randomUUID()+'@example.invalid',pass=randomUUID();let token='';
 async function api(path,method='GET',body,status){const r=await fetch(base+'api/'+path,{method,headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},body:JSON.stringify(body)});const j=await r.json();assert(status?r.status===status:r.ok,[path,r.status,j.error].join(' '));return j;}
 await api('auth/signup','POST',{email,pass,inviteCode:process.env.SIGNUP_CODE});token=(await api('auth/login','POST',{email,pass})).token;return{api,email,pass};}
(async()=>{
 const a=await account(),b=await account(),sid=randomUUID(),other=randomUUID(),arch=randomUUID();
 const student={id:sid,studentName:'Transfer Student',classSection:'5TH',admitCardNo:'X25'};
 await a.api('students','POST',{students:[student,{id:other,studentName:'Other Student',classSection:'5TH'},{id:arch,studentName:'Archived Student',classSection:'4TH'}]});
 const pay={paymentDate:date,paymentTime:'00:00',paymentMode:'UPI',amount:650.25,transactionId:'ABC-001',remarks:'Transfer notes',voucherData:voucher};
 const kinds={uniform:{uniformItem:'Shirt',uniformSize:28,quantity:2},exam:{examTerm:'half-yearly'},material:{materialCategory:'Stationery',materialItem:'Pen',quantity:3}};
 for(const [type,details] of Object.entries(kinds)){
  const path='extra-fees/'+type+'/'+sid;
  if(type==='exam')await a.api(path+'/amount','PUT',{academicYear:ay,examTerm:'half-yearly',amount:1500});
  if(type==='material')await a.api('extra-fees/material/catalog','POST',{category:'Empty Category',item:''});
  for(let i=0;i<2;i++)await a.api(path+'/payments','POST',{...pay,...details,requestId:randomUUID()});
  const exported=await a.api(path+'/export');assert.equal(exported.payments.length,2);assert(exported.payments.every(p=>p.voucher_data===voucher&&!p.user_email));
  assert.notEqual(exported.payments[0].receipt_no,exported.payments[1].receipt_no);
  await b.api(path+'/export','GET',undefined,404);
  await a.api('extra-fees/'+type+'/'+other+'/import','POST',exported,400);
  const original=exported.payments[0];await a.api(path+'/payments/'+original.id,'DELETE');
  const imported=await a.api(path+'/import','POST',exported);
  assert.equal(imported.added,1,JSON.stringify(imported));assert.equal(imported.rejected,0,JSON.stringify(imported));assert(imported.skipped>=1);
  const replay=await a.api(path+'/import','POST',exported);assert.equal(replay.added,0);assert(replay.skipped>=2,JSON.stringify(replay));
  const restored=(await a.api(path+'/export')).payments.find(p=>p.receipt_no===original.receipt_no);for(const k of ['student_snapshot','voucher_data','amount','uniform_item','uniform_size','quantity','exam_term','material_category','material_item','payment_mode','payment_date','payment_time','transaction_id','remarks'])assert.deepEqual(restored[k],original[k]);
  const conflicts=await a.api(path+'/import','POST',{feeType:type,payments:[{...restored,amount:9999},{...pay,...details,academicYear:ay,receiptNo:'RF-wrong-type'}]});assert.equal(conflicts.rejected,2);
  if(type==='exam'){const c=await a.api(path+'/import','POST',{amounts:[{academicYear:ay,examTerm:'half-yearly',amount:9999}]});assert.equal(c.rejected,1);assert.equal((await a.api(path+'/export')).amounts[0].amount,'1500.00');}
  if(type==='material'){assert((await a.api(path+'/export')).catalog.some(c=>c.name==='Empty Category'));}
  const legacy={...pay,...details,academicYear:ay};
  const batch={payments:[legacy,legacy]};const first=await a.api(path+'/import','POST',batch);assert.equal(first.added,2,JSON.stringify(first));assert.equal((await a.api(path+'/import','POST',batch)).skipped,2);
  console.log('PASS '+type+' lossless receipt replay, stable legacy row identity, conflicts, repeated identical payments, school and student scope');
 }
 assert.equal((await a.api('money-report')).entries.length,12);
 const archived='extra-fees/uniform/'+arch;await a.api(archived+'/payments','POST',{...pay,...kinds.uniform,requestId:randomUUID()});await a.api('students/'+arch,'DELETE');
 assert((await a.api('extra-fees/uniform/transfer-students')).students.some(s=>s.id===arch&&s.archived));
 assert.equal((await a.api(archived+'/export')).payments.length,1);await a.api(archived+'/import','POST',{payments:[]},404);
 console.log('PASS archived picker and export-only, canonical income counted once');
 if(!process.env.CHROME)return;
 const {chromium}=require('playwright-core'),browser=await chromium.launch({executablePath:process.env.CHROME,args:[...(await import('@sparticuz/chromium')).default.args,'--no-sandbox']});
 try{const ctx=await browser.newContext({viewport:{width:1280,height:900}});
 await ctx.route('**/*',r=>r.request().url().startsWith(base)?r.continue():r.request().url().includes('xlsx.full')?r.fulfill({path:process.env.SHEETJS,contentType:'application/javascript'}):r.abort());
 const p=await ctx.newPage();p.setDefaultTimeout(15000);const messages=[];p.on('dialog',d=>{messages.push(d.message());return d.accept();});const errors=[];p.on('pageerror',e=>errors.push(e.message));
 await p.goto(base);await p.fill('#loginEmail',a.email);await p.fill('#loginPassword',a.pass);await p.click('#loginForm button[type=submit]');await p.waitForSelector('#newStudent');await p.click('#navFeeSectionBtn');
 for(const [type,nav] of [['uniform','Uniform'],['exam','Exam'],['material','Material']]){
  await p.click('#navShow'+nav+'Btn');if(type==='material')await p.click('[data-material-class="5TH"]');await p.waitForSelector('[data-extra-student="'+sid+'"]');await p.locator('[data-extra-student="'+sid+'"] button').click();await p.click('#extraFeeStudentTransfer');
  await p.waitForFunction(id=>rfTransferStudent.value===id&&!rfTransferExport.disabled,sid);assert.equal(await p.locator('#rfTransferScope').inputValue(),type);
  for(const format of ['json','csv','xlsx']){
   await p.selectOption('#rfTransferFormat',format);await p.waitForFunction(id=>rfTransferStudent.value===id&&!rfTransferExport.disabled,sid);
   const d=p.waitForEvent('download');await p.click('#rfTransferExport');const file=await (await d).path();
   assert(fs.statSync(file).size>100);
   const path='extra-fees/'+type+'/'+sid,original=(await a.api(path+'/export')).payments[0];
   await a.api(path+'/payments/'+original.id,'DELETE');
   await p.setInputFiles('#rfTransferFile',{name:'ledger.'+format,mimeType:'application/octet-stream',buffer:fs.readFileSync(file)});
   await p.click('#rfTransferImport');await require('./transfer-review.cjs').confirmTransferReview(p,'uniform');await p.waitForSelector('#rfTransferModal',{state:'hidden'});
   assert(messages.at(-1).includes('Receipts added 1, skipped ')&&messages.at(-1).includes('rejected 0.'),messages.at(-1));
   const restored=(await a.api(path+'/export')).payments;assert.equal(restored.length,4);
   const record=restored.find(p=>p.receipt_no===original.receipt_no);
   for(const k of ['student_snapshot','voucher_data','amount','uniform_item','uniform_size','quantity','exam_term','material_category','material_item','payment_mode','payment_date','payment_time','transaction_id','remarks'])assert.deepEqual(record[k],original[k]);
   await p.click('#extraFeeStudentTransfer');await p.waitForFunction(id=>rfTransferStudent.value===id&&!rfTransferExport.disabled,sid);
  }
  await p.click('#rfTransferClose');console.log('PASS '+type+' browser JSON/CSV/XLSX roundtrip');
 }
 await p.click('#navShowUniformBtn');await p.click('#extraFeeTransfer');await p.waitForFunction(id=>Array.from(rfTransferStudent.options).some(o=>o.value===id),arch);await p.selectOption('#rfTransferStudent',arch);
 assert(await p.locator('#rfTransferImport').isDisabled());assert(await p.locator('#rfTransferExport').isEnabled());assert.deepEqual(errors,[]);console.log('PASS browser archived export restriction');
 }finally{await browser.close();}
})().catch(e=>{console.error(e);process.exitCode=1});
