'use strict';
const assert=require('node:assert/strict'),{randomUUID}=require('node:crypto'),{chromium}=require('playwright-core'),school=require('../school-data'),academic=require('../academic-session');
assert.equal(process.env.RF_DISPOSABLE,'yes');
const base='http://127.0.0.1:'+(process.env.PORT||5091)+'/',year=academic.yearForDate(),ay=academic.yearLabel(year),today=school.todayInIndia(),month=today.slice(0,7),m=month.slice(5);
async function call(path,method='GET',body,token='',expected){const r=await fetch(base+'api/'+path,{method,headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},body:body===undefined?undefined:JSON.stringify(body)});const j=await r.json();assert(expected?r.status===expected:r.ok,path+' '+r.status+' '+JSON.stringify(j));return j;}
async function account(){const email=randomUUID()+'@example.invalid',pass=randomUUID();await call('auth/signup','POST',{email,pass,inviteCode:process.env.SIGNUP_CODE});const {token}=await call('auth/login','POST',{email,pass});return {email,pass,api:(p,m,b,s)=>call(p,m,b,token,s)};}
(async()=>{
 const a=await account(),b=await account(),sid=randomUUID(),other=randomUUID();
 await a.api('students','POST',{students:[{id:sid,studentName:'Split Student',fatherName:'Parent',classSection:'5TH',newAdmission:false,usesTransport:true,address:'Parkham'},{id:other,studentName:'Other Student',fatherName:'Other',classSection:'5TH',newAdmission:false,usesTransport:true,address:'Parkham'}]});
 await a.api('transport-ledger/route-fee','PUT',{routeKey:'Parkham',year,basis:'annual',rate:9350,months:1});
 const otherBefore=(await a.api('transport-ledger/register?year='+year)).students.find(x=>x.id===other).monthly;
 const pay=await a.api('transport-ledger/'+sid+'/payments','POST',{academicYear:ay,paymentDate:today,paymentTime:'00:00',paymentMode:'Cash',amount:600,requestId:randomUUID()});
 const paidMonth=pay.payment.billing_month||month,paidMonthNumber=paidMonth.slice(5);
 await b.api('transport-ledger/'+sid+'/years/'+ay,'PATCH',{openingBalance:9350,chargeableMonths:11},404);
 const browser=await chromium.launch({executablePath:process.env.CHROME,args:[...(await import('@sparticuz/chromium')).default.args,'--no-sandbox']});
 try{
 const ctx=await browser.newContext({viewport:{width:1366,height:900}});await ctx.route('**/*',r=>r.request().url().startsWith(base)?r.continue():r.abort());const p=await ctx.newPage();p.on('dialog',d=>d.type()==='prompt'?d.accept('QA cancellation'):d.accept());await p.goto(base);await p.fill('#loginEmail',a.email);await p.fill('#loginPassword',a.pass);await p.click('#loginForm button[type=submit]');await p.waitForSelector('#newStudent');await p.click('#navFeeSectionBtn');await p.click('#navShowTransportBtn');await p.click('[data-transport-route="route:parkham"]');
 await a.api('transport-ledger/'+sid+'/years/'+ay,'PATCH',{openingBalance:9350,chargeableMonths:11});
 await p.locator('#transportTableBody tr[data-student-id="'+sid+'"] button').filter({hasText:'Payment History'}).click();await p.waitForSelector('[data-year-fee-note="'+ay+'"]');assert.equal(await p.locator('[data-edit-opening]').count(),0);assert((await p.locator('[data-year-fee-note="'+ay+'"]').innerText()).includes('manual session fee'));
 const row=async()=>(await a.api('transport-ledger/register?year='+year)).students.find(x=>x.id===sid);
 const r=await row();assert.equal(r.feeAmount,9350);assert.equal(r.paid,600);assert.equal(r.monthly.months.filter(x=>x.amount===850).length,11);assert.equal(r.monthly.months.reduce((s,x)=>s+x.amount,0),9350);
 assert.deepEqual((await a.api('transport-ledger/register?year='+year)).students.find(x=>x.id===other).monthly,otherBefore);
 await p.click('[data-year="'+ay+'"]');await p.click('[data-month="'+paidMonthNumber+'"]');await p.waitForFunction(()=>document.querySelector('#feeLedgerView [data-ledger-metric=due] strong')?.textContent.includes('DUE ₹250'));
 await p.click('[data-delete-payment="'+pay.payment.id+'"]');await p.waitForFunction(()=>{const t=document.getElementById('feeLedgerView').textContent;return document.querySelector('#feeLedgerView [data-ledger-metric=adjusted] strong')?.textContent==='₹0'&&document.querySelector('#feeLedgerView [data-ledger-metric=due] strong')?.textContent.includes('DUE ₹850');});
 assert.equal((await row()).paid,0);assert.equal((await row()).monthly.months.find(x=>x.month===paidMonth).due,850);
 const backup=await a.api('school-backup');assert.equal(backup.archive.data.transport_ledger_month_charges.length,12);assert.deepEqual((await a.api('school-restore','POST',backup)).conflicts,[]);
 const cred=await a.api('portal-admin/credential','POST',{role:'student',memberId:sid,action:'issue'});
 const mobile=await browser.newContext({viewport:{width:390,height:844},userAgent:'Mozilla/5.0 (Linux; Android 15) AppleWebKit/537.36 Chrome/131.0 Mobile Safari/537.36 ResultForgeAndroid/1.0.2'});await mobile.route('**/*',r=>r.request().url().startsWith(base)?r.continue():r.abort());const q=await mobile.newPage();await q.goto(base+'role-portal.html?role=student');await q.fill('[name=studentName]','Split Student');await q.fill('[name=fatherName]','Parent');await q.fill('[name=password]',cred.password);await q.click('#rpLoginForm button[type=submit]');await q.waitForSelector('#rpDashboard');await q.click('#rpAppNav [data-view=feeDetails]');await q.click('[data-fee-type=transport]');await q.selectOption('#rpTransportMonth',paidMonth);assert((await q.locator('#rpFeeHistory').innerText()).includes('DUE ₹850'));assert((await q.locator('#rpFeeHistory').innerText()).includes('Paid toward month: ₹0'));
 console.log('PASS opening balance 9350 auto-splits 850 x 11, receipt deletion instantly shows paid 0 and due 850, other student unaffected, backup and Android balance');
 }finally{await browser.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
