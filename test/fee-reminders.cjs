'use strict';
const assert=require('node:assert/strict'),{randomUUID}=require('node:crypto'),academic=require('../academic-session'),school=require('../school-data'),{Client}=require('pg');
assert.equal(process.env.RF_DISPOSABLE,'yes');assert.equal(new URL(process.env.DATABASE_URL).hostname,'127.0.0.1');
const base='http://127.0.0.1:'+(process.env.PORT||5091)+'/',year=academic.yearForDate(),ay=academic.yearLabel(year),today=school.todayInIndia(),testDay=process.env.RF_TEST_REMINDER_DAY;
assert(testDay&&testDay.slice(0,7)===today.slice(0,7));const slot=require('../fee-reminders-api').slotFor(testDay,2);assert(slot);
async function call(path,method='GET',body,token='',expected){const r=await fetch(base+'api/'+path,{method,headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},body:body===undefined?undefined:JSON.stringify(body)});const j=await r.json();assert(expected?r.status===expected:r.ok,path+' '+r.status+' '+JSON.stringify(j));return j;}
async function account(label){const email=randomUUID()+'@example.invalid',pass=randomUUID();await call('auth/signup','POST',{email,pass,inviteCode:process.env.SIGNUP_CODE});const {token}=await call('auth/login','POST',{email,pass});const api=(p,m,b,s)=>call(p,m,b,token,s);await api('settings','POST',{school_name:label});return {email,pass,api};}
const student=(name,feeAmount,phone='9876543210',usesTransport=false)=>({id:randomUUID(),studentName:name,fatherName:'Test Parent',classSection:'5TH',newAdmission:false,feeAmount,mobileNumber:phone,usesTransport,address:usesTransport?'North':''});
const settings={enabled:false,endOffset:2,templateName:'school_fee_reminder',language:'en',examHalfDue:year+'-04-01',examYearDue:(year+1)+'-03-01',confirmActivation:true};
const consent=(s,optedIn=true,uniformAmount=null,uniformDue=null)=>({studentId:s.id,optedIn,phoneEnding:s.mobileNumber.slice(-4),confirmConsent:optedIn,uniformAmount,uniformDue});
const worker=(token,p,b,s)=>call('fee-reminders/worker/'+p,'POST',b||{},token,s);
const pay=(amount,extra={})=>({academicYear:ay,paymentDate:today,paymentTime:'00:00',paymentMode:'Cash',amount,requestId:randomUUID(),...extra});
(async()=>{
 const a=await account('QA School A'),b=await account('QA School B'),due=student('Due Child',12000,'9876543210',true),paid=student('Paid Child',12000),unconsented=student('Unconsented Child',12000),changed=student('Changed Number',12000),other=student('Another school',12000);
 await a.api('students','POST',{students:[due,paid,unconsented,changed]});await b.api('students','POST',{students:[other]});
 assert.equal((await a.api('fee-reminders/settings')).settings.enabled,false);
 await a.api('fee-reminders/settings','PUT',{...settings,enabled:true},400);
 const ta=(await a.api('fee-reminders/rotate-token','POST',{})).token,tb=(await b.api('fee-reminders/rotate-token','POST',{})).token;
 assert.deepEqual((await worker(ta,'candidates')).studentIds,[]);
 await a.api('fee-reminders/consent','PUT',{...consent(due),confirmConsent:false},400);
 await a.api('fee-reminders/consent','PUT',consent(other),404);await b.api('fee-reminders/consent','PUT',consent(other));
 await a.api('fee-reminders/consent','PUT',consent(due,true,600,year+'-04-01'));await a.api('fee-reminders/consent','PUT',consent(paid));await a.api('fee-reminders/consent','PUT',consent(changed));
 await a.api('fee-ledger/'+paid.id+'/payments','POST',pay(12000));await a.api('fee-ledger/'+due.id+'/payments','POST',pay(2000));
 await a.api('transport-ledger/route-fee','PUT',{routeKey:'North',year,basis:'monthly',rate:500,months:12});await a.api('transport-ledger/'+due.id+'/payments','POST',pay(400));
 const uniformReceipt=await a.api('extra-fees/uniform/'+due.id+'/payments','POST',pay(250,{uniformSize:30,quantity:2}));
 await a.api('extra-fees/material/'+due.id+'/balance','PUT',{academicYear:ay,amount:500});await a.api('extra-fees/material/'+due.id+'/payments','POST',pay(190,{materialCategory:'Books',materialItem:'Math book',quantity:1}));
 await a.api('extra-fees/exam/'+due.id+'/amounts','PUT',{academicYear:ay,amounts:[{examTerm:'half-yearly',amount:400},{examTerm:'yearly',amount:500}]});
 await a.api('extra-fees/exam/'+due.id+'/payments','POST',pay(100,{examTerm:'half-yearly'}));
 await a.api('fee-reminders/settings','PUT',{...settings,enabled:true});await b.api('fee-reminders/settings','PUT',{...settings,enabled:true});
 const current=await a.api('fee-reminders/settings');assert(!JSON.stringify(current).includes(ta));assert(!JSON.stringify(current).includes('9876543210'));
 const db=new Client({connectionString:process.env.DATABASE_URL});await db.connect();try{
  // Same consent is invalidated when the registered number changes.
  await db.query(`UPDATE students SET "resultData"=(("resultData")::jsonb || '{"mobileNumber":"9123456789"}'::jsonb)::text WHERE id=$1 AND user_email=$2`,[changed.id,a.email]);
 }finally{await db.end();}
 const d=await a.api('fee-reminders/preview/'+due.id);console.log('preview',d);
 assert.equal(d.amounts['Uniform fee'],350);assert.equal(d.amounts['Material fee'],310);assert.equal(d.amounts['Half-yearly exam fee'],300);assert.equal(d.amounts['Yearly exam fee'],undefined);
 const months=require('../transport-billing').sessionMonths(year).filter(m=>m<=testDay.slice(0,7)).length;
 assert.equal(d.amounts['Regular fee'],months*1000-2000);assert.equal(d.amounts['Transport fee'],months*500-400);
 const ids=await worker(ta,'candidates');assert.deepEqual(new Set(ids.studentIds),new Set([due.id,paid.id]));const args={month:ids.month,slot:ids.slot};
 assert.equal((await worker(ta,'claim',{studentId:other.id,...args})).send,false);
 assert.equal((await worker(tb,'claim',{studentId:due.id,...args})).send,false);
 assert.equal((await worker(ta,'claim',{studentId:paid.id,...args})).reason,'paid');
 assert.equal((await worker(ta,'claim',{studentId:due.id,...args,month:'2026-11'})).reason,'not_due');
 const results=await Promise.all([worker(ta,'claim',{studentId:due.id,...args}),worker(ta,'claim',{studentId:due.id,...args})]);assert.equal(results.filter(x=>x.send).length,1);
 const claim=results.find(x=>x.send);assert.equal(claim.to,'919876543210');assert.equal(claim.parameters[0],'QA School A');assert(claim.parameters[3].includes('Uniform fee ₹350.00'));
 await worker(tb,'report',{id:claim.id,status:'accepted',providerId:'mock-1'},409);
 await worker(ta,'report',{id:claim.id,status:'accepted',providerId:'mock-1'});await worker(ta,'report',{id:claim.id,status:'accepted',providerId:'mock-1'});await worker(ta,'report',{id:claim.id,status:'failed'},409);
 assert.equal((await worker(ta,'claim',{studentId:due.id,...args})).reason,'already_claimed');
 const backup=await a.api('school-backup');assert(!Object.keys(backup.archive.data).some(k=>k.startsWith('rf_fee_reminder_')));
 await a.api('extra-fees/uniform/'+due.id+'/payments/'+uniformReceipt.payment.id,'DELETE');const restored=await a.api('school-restore','POST',backup);assert(restored.added>0);assert.equal((await a.api('fee-reminders/settings')).settings.enabled,false);
 const newToken=(await a.api('fee-reminders/rotate-token','POST',{})).token;await worker(ta,'candidates',{},401);assert.deepEqual((await worker(newToken,'candidates')).studentIds,[]);
 if(process.env.CHROME){const {chromium}=require('playwright-core'),browser=await chromium.launch({executablePath:process.env.CHROME,args:[...(await import('@sparticuz/chromium')).default.args,'--no-sandbox']});try{
  const ctx=await browser.newContext({viewport:{width:1366,height:900}});await ctx.route('**/*',r=>r.request().url().startsWith(base)?r.continue():r.abort());const p=await ctx.newPage();p.on('dialog',d=>d.accept());p.on('pageerror',e=>console.log('PAGE ERROR',e.message));await p.goto(base);await p.fill('#loginEmail',a.email);await p.fill('#loginPassword',a.pass);await p.click('#loginForm button[type=submit]');await p.waitForSelector('#newStudent');await p.click('#userProfileWidget');await p.click('#rfFeeReminders summary');await p.waitForFunction(()=>document.getElementById('rfRemindStatus').textContent.includes('Disabled'));
  await p.selectOption('#rfRemindStudentForm [name=studentId]',due.id);await p.click('#rfRemindPreview');await p.waitForFunction(()=>document.getElementById('rfRemindDue').textContent.includes('Uniform fee'));assert((await p.locator('#rfRemindDue').innerText()).includes('350.00'));assert(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1));await ctx.close();
 }finally{await browser.close();}}
 console.log('PASS opted-in fresh monthly fee calculation and category deadlines, two-school isolation, changed phone invalidates, paid skip, concurrent claims idempotent, report, rotating pauses, backup excludes secrets, browser preview. No Meta calls.');
})().catch(e=>{console.error(e);process.exitCode=1;});
