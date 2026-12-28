'use strict';
const assert=require('node:assert/strict');
const {randomUUID}=require('node:crypto');
const {academicYearForDate,todayInIndia}=require('../school-data');
const {Pool}=require('pg');
assert.equal(process.env.RF_DISPOSABLE,'yes');
const base='http://127.0.0.1:5091/api/';
const date=todayInIndia(),future=new Date(Date.parse(date)+86400000).toISOString().slice(0,10),year=academicYearForDate(date),priorStart=Number(year.slice(0,4))-1,past=priorStart+'-12-15',pastYear=academicYearForDate(past);
(async()=>{
 const email=randomUUID()+'@example.invalid',pass=randomUUID(),fresh=randomUUID(),continuing=randomUUID();let token='';
 async function api(path,method='GET',body,status){
  const r=await fetch(base+path,{method,headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},body:JSON.stringify(body)});
  const d=await r.json();assert(status?r.status===status:r.ok,[path,r.status,d.error].join(' '));return d;
 }
 await api('auth/signup','POST',{email,pass,inviteCode:process.env.SIGNUP_CODE});
 token=(await api('auth/login','POST',{email,pass})).token;
 await api('students','POST',{students:[
  {id:fresh,studentName:'New QA',classSection:'5TH',fatherName:'Father New',motherName:'Mother New',admitCardNo:'NEWQA',address:'North',usesTransport:true,newAdmission:true},
  {id:continuing,studentName:'Continuing QA',classSection:'5TH',fatherName:'Father Continuing',motherName:'Mother Continuing',admitCardNo:'CONTQA',address:'North',usesTransport:true,newAdmission:false}
 ]});
 const ledgers=[['fee-ledger/',{}],['transport-ledger/',{}],['extra-fees/uniform/',{uniformSize:30,quantity:1}],['extra-fees/exam/',{examTerm:'half-yearly'}],['extra-fees/material/',{materialCategory:'Books',materialItem:'History',quantity:1}]];
 const pay=(d,meta={})=>({paymentDate:d,paymentTime:'00:00',amount:123,paymentMode:'Cash',requestId:randomUUID(),...meta});
 for(const [path,meta] of ledgers){
  const freshPath=path+fresh+'/payments',continuingPath=path+continuing+'/payments';
  await api(freshPath,'POST',pay(future,meta),400);
  const rejection=await api(freshPath,'POST',pay(past,meta),400);
  assert.match(rejection.error,/before.*admitted/i);
  const current=pay(date,meta);
  const receipt=await api(freshPath,'POST',current);
  assert(receipt.payment.id);
  assert((await api(freshPath,'POST',current)).skipped);
  assert((await api(continuingPath,'POST',pay(past,meta))).payment.id);
  assert.equal((await api(path+fresh)).payments.length,1);
  assert.equal((await api(path+continuing)).payments.length,1);
 }
 // Same rules hold for both fee importers without erasing an existing history.
 const invalidReceipt=(d,prefix)=>({...pay(d),academicYear:academicYearForDate(d),receiptNo:prefix+randomUUID()});
 const schoolImport=await api('fee-ledger/'+fresh+'/import','POST',{payments:[invalidReceipt(future,'RF-'),invalidReceipt(past,'RF-')]},400);
 assert.equal(schoolImport.rejected,2);
 const trImport=await api('transport-ledger/'+fresh+'/import','POST',{payments:[invalidReceipt(future,'TF-'),invalidReceipt(past,'TF-')]});
 assert.equal(trImport.rejected,2);assert.equal(trImport.added,0);
 const ongoing=(await api('fee-ledger/'+continuing)).payments[0],repeat=await api('fee-ledger/'+continuing+'/import','POST',{payments:[ongoing]});
 assert.equal(repeat.skipped,1);
 const manual={id:randomUUID(),direction:'in',name:'Fee for QA',purpose:'Older fee',amount:500,date:past,time:'09:00',mode:'Cash'};
 await api('money-report','POST',{...manual,id:randomUUID(),date:future},400);
 await api('money-report','POST',manual);
 await api('money-report/'+manual.id,'PUT',{...manual,date:future,version:1},400);
 await api('fee-ledger/'+fresh+'/convert-report','POST',{reportEntryId:manual.id,version:1},400);
 assert((await api('money-report')).entries.some(r=>r.id===manual.id&&r.date===past));
 await api('fee-ledger/'+continuing+'/convert-report','POST',{reportEntryId:manual.id,version:1});
 assert(!(await api('money-report')).entries.some(r=>r.id===manual.id));
 // Future salary scheduling is still valid; today's payment can target a future period.
 const futureMonth=future.slice(0,7);
 await api('salary','PUT',{name:'Future Wages',salaryType:'datewise',date:future,amount:500});
 await api('money-report','POST',{id:randomUUID(),name:'Future Wages',purpose:'Prepaid wages',direction:'out',amount:100,date,time:'00:00',mode:'Cash',payKind:'advance',period:future});
 // A legacy receipt invalid under the new guard is not deleted or blocked from identical replay and signed restore.
 const db=new Pool({connectionString:process.env.DATABASE_URL,ssl:false});
 try{
  const p=(await api('fee-ledger/'+fresh)).payments[0];
  await db.query('UPDATE fee_ledger_payments SET academic_year=$3,payment_date=$4 WHERE user_email=$1 AND id=$2',[email,p.id,pastYear,past]);
  const legacy=(await api('fee-ledger/'+fresh)).payments[0];
  assert.equal((await api('fee-ledger/'+fresh+'/import','POST',{payments:[legacy]})).skipped,1);
  const archive=await api('school-backup');
  await require('./simulate-missing-receipt.cjs')(email,'fee_ledger_payments',p.id);
  assert.equal((await api('school-restore','POST',archive)).conflicts.length,0);
  assert((await api('fee-ledger/'+fresh)).payments.some(r=>r.receipt_no===legacy.receipt_no&&r.payment_date===past));
 }finally{await db.end();}
 console.log('PASS all five fee types: today and valid continuing history, future/pre-admission rejection, retry, import/convert protection, manual edit guard, future salary scheduling and legacy signed restore');
 if(process.env.CHROME){
  const {chromium}=require('playwright-core'),browser=await chromium.launch({executablePath:process.env.CHROME,args:[...(await import('@sparticuz/chromium')).default.args,'--no-sandbox']});
  try{
   const ctx=await browser.newContext({viewport:{width:1280,height:850}});await ctx.route('**/*',r=>r.request().url().startsWith('http://127.0.0.1:5091/')?r.continue():r.abort());
   const p=await ctx.newPage();p.setDefaultTimeout(10000);p.on('dialog',d=>d.accept());
   await p.goto('http://127.0.0.1:5091/');await p.fill('#loginEmail',email);await p.fill('#loginPassword',pass);await p.click('#loginForm button[type=submit]');await p.waitForSelector('#newStudent');
   await p.click('#navAccountSectionBtn');await p.click('#navShowReportBtn');await p.click('#reportAdd');
   assert.equal(await p.locator('#reportForm [name=date]').getAttribute('max'),date);
   await p.fill('#reportForm [name=date]',future);assert.equal(await p.locator('#reportForm [name=date]').evaluate(el=>el.validity.rangeOverflow),true);
   await p.click('#reportClose');
   await p.click('#navFeeSectionBtn');await p.click('#navShowUniformBtn');await p.locator('#extraFeeRows [data-extra-student="'+fresh+'"] button').click();
   assert.equal(await p.locator('#extraFeeForm [name=paymentDate]').getAttribute('max'),date);
   await p.fill('#extraFeeForm [name=paymentDate]',future);assert.equal(await p.locator('#extraFeeForm [name=paymentDate]').evaluate(el=>el.validity.rangeOverflow),true);
   console.log('PASS browser report and extra-fee date controls reflect India calendar guard');
  }finally{await browser.close();}
 }
})().catch(e=>{console.error(e);process.exitCode=1;});
