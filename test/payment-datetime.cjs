'use strict';
const assert=require('node:assert/strict');
const {randomUUID}=require('node:crypto');
const {indiaMinute}=require('../payment-datetime');
const {academicYearForDate}=require('../school-data');
const {Pool}=require('pg');
assert.equal(process.env.RF_DISPOSABLE,'yes');
const base='http://127.0.0.1:'+(process.env.PORT||5091)+'/';
(async()=>{
 const email=randomUUID()+'@example.invalid',pass=randomUUID(),sid=randomUUID();let token='';
 async function api(path,method='GET',body,status){
  const r=await fetch(base+'api/'+path,{method,headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},body:JSON.stringify(body)});
  const d=await r.json();assert(status?r.status===status:r.ok,[path,r.status,d.error].join(' '));return d;
 }
 const instant=indiaMinute(),date=instant.slice(0,10),time=instant.slice(11),future='23:59';
 assert(time<future,'Run away from India midnight to test a future time on today.');
 const year=academicYearForDate(date);
 await api('auth/signup','POST',{email,pass,inviteCode:process.env.SIGNUP_CODE});
 token=(await api('auth/login','POST',{email,pass})).token;
 await api('students','POST',{students:[{id:sid,studentName:'Time QA',classSection:'5TH',address:'North',usesTransport:true}]});
 const pay=(other={})=>({paymentDate:date,paymentTime:time,amount:123,paymentMode:'Cash',requestId:randomUUID(),...other});
 const metadata=[{}, {}, {uniformSize:30,quantity:1},{examTerm:'half-yearly'},{materialCategory:'Books',materialItem:'Time Book',quantity:1}];
 const paths=['fee-ledger','transport-ledger','extra-fees/uniform','extra-fees/exam','extra-fees/material'];
 for(const [i,prefix] of paths.entries()){
  const path=prefix+'/'+sid+'/payments';
  const newPay=pay(metadata[i]);
  await api(path,'POST',{...newPay,paymentTime:future},400);
  assert((await api(path,'POST',newPay)).payment.id);
  assert((await api(path,'POST',newPay)).skipped);
 }
 const futureReceipt=(prefix)=>({...pay({paymentTime:future}),academicYear:year,receiptNo:prefix+randomUUID()});
 const f=await api('fee-ledger/'+sid+'/import','POST',{payments:[futureReceipt('RF-')]},400);assert.equal(f.rejected,1);
 const tr=await api('transport-ledger/'+sid+'/import','POST',{payments:[futureReceipt('TF-')]});assert.equal(tr.rejected,1);
 const manual={id:randomUUID(),direction:'in',name:'Time QA',purpose:'Time receipt',amount:400,date,time,mode:'Cash'};
 await api('money-report','POST',{...manual,time:future},400);
 await api('money-report','POST',manual);
 await api('money-report/'+manual.id,'PUT',{...manual,time:future,version:1},400);
 // Scheduled future salary obligations remain valid -- only actual cash movement is constrained.
 await api('salary','PUT',{name:'Future Wage',salaryType:'datewise',date:'2099-01-01',amount:500});
 const db=new Pool({connectionString:process.env.DATABASE_URL,ssl:false});
 try{
  // Legacy future receipt records remain readable and exact replay idempotent.
  const p=(await api('fee-ledger/'+sid)).payments[0];
  await db.query('UPDATE fee_ledger_payments SET payment_time=$3 WHERE user_email=$1 AND id=$2',[email,p.id,future]);
  const legacy=(await api('fee-ledger/'+sid)).payments[0];
  assert.equal((await api('fee-ledger/'+sid+'/import','POST',{payments:[legacy]})).skipped,1);
  await db.query('UPDATE report_entries SET entry_time=$3 WHERE user_email=$1 AND id=$2',[email,manual.id,future]);
  await api('money-report/'+manual.id,'PUT',{...manual,time:future,version:1,purpose:'Legacy correction'});
  await api('fee-ledger/'+sid+'/convert-report','POST',{reportEntryId:manual.id,version:2},400);
  assert((await api('money-report')).entries.some(r=>r.id===manual.id));
 }finally{await db.end();}
 console.log('PASS all five receipt types, imports, manual create/edit, legacy unchanged correction and replay, convert reject, future salary');
 if(process.env.CHROME){
   const {chromium}=require('playwright-core'),browser=await chromium.launch({executablePath:process.env.CHROME,args:[...(await import('@sparticuz/chromium')).default.args,'--no-sandbox']});
   try{
    const ctx=await browser.newContext({viewport:{width:1280,height:850},timezoneId:'America/Los_Angeles'});await ctx.route('**/*',r=>r.request().url().startsWith(base)?r.continue():r.abort());
    const p=await ctx.newPage();p.setDefaultTimeout(10000);p.on('dialog',d=>d.accept());
    await p.goto(base);await p.fill('#loginEmail',email);await p.fill('#loginPassword',pass);await p.click('#loginForm button[type=submit]');await p.waitForSelector('#newStudent');
    await p.click('#navAccountSectionBtn');await p.click('#navShowReportBtn');await p.click('#reportAdd');
    const d=p.locator('#reportForm [name=date]'),t=p.locator('#reportForm [name=time]');
    assert.equal(await d.inputValue(),date);assert((await t.inputValue())<=indiaMinute().slice(11));
    await t.fill(future);assert(await t.evaluate(el=>el.validity.rangeOverflow));
    await p.click('#reportClose');
    await p.click('#navFeeSectionBtn');await p.click('#navShowUniformBtn');await p.locator('#extraFeeRows [data-extra-student="'+sid+'"] button').click();
    const et=p.locator('#extraFeeForm [name=paymentTime]');
    assert((await et.inputValue())<=indiaMinute().slice(11));
    await et.fill(future);assert(await et.evaluate(el=>el.validity.rangeOverflow));
    console.log('PASS browser India clock and future time limit despite Los Angeles timezone');
   }finally{await browser.close();}
 }
})().catch(e=>{console.error(e);process.exitCode=1;});
