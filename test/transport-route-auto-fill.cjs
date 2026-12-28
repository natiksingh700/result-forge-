'use strict';
const assert=require('node:assert/strict'),{randomUUID}=require('node:crypto'),{chromium}=require('playwright-core'),academic=require('../academic-session'),school=require('../school-data'),billing=require('../transport-billing');
assert.equal(process.env.RF_DISPOSABLE,'yes');
const base='http://127.0.0.1:'+(process.env.PORT||5091)+'/',year=academic.yearForDate(),ay=academic.yearLabel(year),today=school.todayInIndia(),month=today.slice(0,7),calendar=billing.sessionMonths(year);
async function account(){const email=randomUUID()+'@example.invalid',pass=randomUUID();let token='';
 async function api(path,method='GET',body,status){const r=await fetch(base+'api/'+path,{method,headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},body:JSON.stringify(body)});const j=await r.json();assert(status?r.status===status:r.ok,[path,r.status,j.error].join(' '));return j;}
 await api('auth/signup','POST',{email,pass,inviteCode:process.env.SIGNUP_CODE});token=(await api('auth/login','POST',{email,pass})).token;return {api,email,pass};}
(async()=>{
 const a=await account(),b=await account(),fresh=randomUUID(),paid=randomUUID(),manual=randomUUID(),custom=randomUUID(),zero=randomUUID(),inactive=randomUUID(),other=randomUUID(),admitted=randomUUID();
 const pupil=(id,name,address='Auto Route',usesTransport=true)=>({id,studentName:name,fatherName:'Parent '+name,classSection:'5TH',newAdmission:false,address,usesTransport});
 await a.api('students','POST',{students:[pupil(fresh,'Fresh Pupil'),pupil(paid,'Paid Pupil'),pupil(manual,'Manual Opening'),pupil(custom,'Custom Month'),pupil(zero,'Zero Opening'),pupil(inactive,'No Transport','Auto Route',false),pupil(other,'Other Route','Different Route'),{...pupil(admitted,'Admitted Pupil'),newAdmission:true,admissionDate:today}]});
 const ledger=id=>'transport-ledger/'+id,route=(rate,months)=>a.api('transport-ledger/route-fee','PUT',{routeKey:'Auto Route',year,basis:'annual',rate,...(months===undefined?{}:{months})});
 await a.api(ledger(manual)+'/years/'+ay,'PATCH',{openingBalance:4321,chargeableMonths:11});
 await a.api(ledger(custom)+'/monthly-fee/'+ay+'/04','PUT',{amount:300});
 await a.api(ledger(zero)+'/years/'+ay,'PATCH',{openingBalance:0});
 const receipt=await a.api(ledger(paid)+'/payments','POST',{academicYear:ay,paymentDate:today,paymentTime:'00:00',paymentMode:'Cash',amount:600,requestId:randomUUID()});
 const first=await route(10200);assert.equal(first.initialized,3);assert.equal(first.rate.annual_split_months,12);
 const register=()=>a.api('transport-ledger/register?year='+year),row=async id=>(await register()).students.find(p=>p.id===id),get=async id=>(await a.api(ledger(id))).years.find(y=>y.academic_year===ay);
 assert.equal(Number((await get(fresh)).opening_balance),10200);assert((await row(fresh)).monthly.months.every(x=>x.amount===850));assert.equal((await row(paid)).paid,600);assert.equal((await row(paid)).monthly.months.find(x=>x.month===month).due,250);
 assert.equal(Number((await get(manual)).opening_balance),4321);assert.equal((await row(manual)).monthly.months.reduce((sum,m)=>sum+m.amount,0),4321);
 assert.equal(Number((await get(custom)).opening_balance),0);assert.equal((await row(custom)).monthly.months.find(x=>x.month===calendar[0]).amount,300);
 assert.equal(Number((await get(zero)).opening_balance),0);assert.equal((await get(zero)).opening_balance_source,'manual');
 assert.equal(Number((await get(admitted)).opening_balance),calendar.filter(m=>m>=month).length*850);
 assert((await row(admitted)).monthly.months.filter(m=>m.month<month).every(m=>m.amount===0));
 assert.equal(Number((await get(other)).opening_balance),0);await a.api(ledger(inactive),'GET',undefined,404);
 assert.equal((await b.api('transport-ledger/register')).students.length,0);
 const second=await route(9350,11);assert.equal(second.initialized,0);assert.equal(Number((await get(fresh)).opening_balance),9350);assert.equal((await row(fresh)).monthly.months.filter(x=>x.amount===850).length,11);assert.equal((await row(fresh)).monthly.months.at(-1).amount,0);
 assert.equal(Number((await get(manual)).opening_balance),4321);assert.equal((await row(custom)).monthly.months.find(x=>x.month===calendar[0]).amount,300);assert.equal((await a.api(ledger(paid))).payments[0].receipt_no,receipt.payment.receipt_no);
 const backup=await a.api('school-backup');assert.deepEqual((await a.api('school-restore','POST',backup)).conflicts,[]);
 console.log('PASS scoped route auto fill, annual default 12/selected 11 months, old manual balance/zero/custom split preserved, admissions prorated, receipts unchanged, route/cross-school isolation and backup');
 // Actual browser UI: annual months visible; fresh student receives route default
 // in the Payment History and Android role portal after clicking Save Route Fee.
 if(!process.env.CHROME)return;
 const browser=await chromium.launch({executablePath:process.env.CHROME,args:[...(await import('@sparticuz/chromium')).default.args,'--no-sandbox']});
 try{
  const ui=await account(),sid=randomUUID(),secondSid=randomUUID();
  await ui.api('students','POST',{students:[pupil(sid,'UI Student'),pupil(secondSid,'UI Manual')]});
  await ui.api(ledger(secondSid)+'/years/'+ay,'PATCH',{openingBalance:4444,chargeableMonths:11});
  const ctx=await browser.newContext({viewport:{width:1366,height:900}});await ctx.route('**/*',r=>r.request().url().startsWith(base)?r.continue():r.abort());
  const p=await ctx.newPage();p.setDefaultTimeout(15000);p.on('dialog',d=>d.accept());const errors=[];p.on('pageerror',e=>errors.push(e.message));await p.goto(base);await p.fill('#loginEmail',ui.email);await p.fill('#loginPassword',ui.pass);await p.click('#loginForm button[type=submit]');await p.waitForSelector('#newStudent');await p.click('#navFeeSectionBtn');await p.click('#navShowTransportBtn');await p.click('[data-transport-route="route:auto route"]');
  await p.selectOption('#transportFeeBasis','annual');assert(await p.isVisible('#transportFeeMonths'));assert.equal(await p.locator('#transportFeeMonths').inputValue(),'12');
  await p.fill('#transportFeeAmount','10200');await p.click('#saveTransportRate');await p.waitForFunction(()=>transportRouteStatus.textContent.includes('1 new opening balance(s) initialized'));
  assert((await p.locator('[data-student-id="'+sid+'"]').innerText()).includes('₹850'));
  await p.fill('#transportFeeAmount','9350');await p.selectOption('#transportFeeMonths','11');await p.click('#saveTransportRate');await p.waitForFunction(()=>transportRouteStatus.textContent.includes('0 new opening balance(s) initialized'));
  await p.locator('[data-student-id="'+sid+'"] button').filter({hasText:'Payment History'}).click();
  await p.waitForSelector('[data-year="'+ay+'"]');assert((await p.locator('#feeLedgerView').innerText()).includes('9,350'));
  await p.click('[data-year="'+ay+'"]');assert((await p.locator('[data-month="04"]').innerText()).includes('₹850'));assert((await p.locator('[data-month="03"]').innerText()).includes('₹0'));
  const cred=await ui.api('portal-admin/credential','POST',{role:'student',memberId:sid,action:'issue'});
  const mobile=await browser.newContext({viewport:{width:390,height:844},userAgent:'Mozilla/5.0 (Linux; Android 15) AppleWebKit/537.36 Chrome/131.0 Mobile Safari/537.36 ResultForgeAndroid/1.0.2'});await mobile.route('**/*',r=>r.request().url().startsWith(base)?r.continue():r.abort());
  const q=await mobile.newPage();await q.goto(base+'role-portal.html?role=student');await q.fill('[name=studentName]','UI Student');await q.fill('[name=fatherName]','Parent UI Student');await q.fill('[name=password]',cred.password);await q.click('#rpLoginForm button[type=submit]');await q.waitForSelector('#rpDashboard');await q.click('#rpAppNav [data-view=feeDetails]');await q.click('[data-fee-type=transport]');
  await q.fill('#rpTransportCalendar',calendar[0]);await q.dispatchEvent('#rpTransportCalendar','change');assert((await q.locator('#rpFeeHistory').innerText()).includes('DUE ₹850'));
  assert.deepEqual(errors,[]);console.log('PASS actual admin annual Save Route Fee UI (12 default / 11 selected), opening/April/March history and student Android transport due');
 }finally{await browser.close();}
})().catch(e=>{console.error(e);process.exitCode=1});
