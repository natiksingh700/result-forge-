'use strict';
const assert=require('node:assert/strict'),{randomUUID}=require('node:crypto'),school=require('../school-data'),{chromium}=require('playwright-core');
assert.equal(process.env.RF_DISPOSABLE,'yes');
const base='http://127.0.0.1:'+(process.env.PORT||5091)+'/',ay=school.currentAcademicYear(),year=Number(ay.slice(0,4)),nov=year+'-11',dec=year+'-12',cash=nov+'-21';
let token='';
async function api(path,m='GET',body,auth=token){const r=await fetch(base+'api/'+path,{method:m,headers:{Authorization:'Bearer '+auth,'Content-Type':'application/json'},body:body===undefined?undefined:JSON.stringify(body)});const j=await r.json();assert(r.ok,path+' '+r.status+' '+JSON.stringify(j));return j;}
(async()=>{
 const email=randomUUID()+'@example.invalid',pass=randomUUID(),sid=randomUUID();
 await api('auth/signup','POST',{email,pass,inviteCode:process.env.SIGNUP_CODE});token=(await api('auth/login','POST',{email,pass})).token;
 await api('students','POST',{students:[{id:sid,studentName:'Legacy Allocation QA',fatherName:'Parent',classSection:'5TH',newAdmission:true,admissionDate:nov+'-20',address:'North',usesTransport:true,feeAmount:7800}]});
 await api('transport-ledger/route-fee','PUT',{routeKey:'North',year,basis:'monthly',rate:650,months:12});
 for(const ledger of ['fee-ledger','transport-ledger']){
  const path=ledger+'/'+sid,pay={academicYear:ay,paymentDate:cash,paymentTime:'00:00',amount:1000,paymentMode:'UPI',requestId:randomUUID()};
  const old=(await api(path+'/payments','POST',pay)).payment;
  let d=await api(path+'?compact=1');assert.equal(d.payments.length,1);
  assert.deepEqual(d.monthly_receipts.map(x=>[x.billing_month,x.amount]),[[nov,650],[dec,350]]);
  assert(d.monthly_receipts.every(x=>x.original_receipt_no===old.receipt_no&&x.original_amount===1000));
  const fresh=await api(path+'/payments','POST',{...pay,requestId:randomUUID(),billingMonth:dec,amount:200});
  assert.equal(fresh.payments.length,1);assert.equal(fresh.payment.billing_month,dec);assert.equal(Number(fresh.payment.amount),200);
  d=await api(path);assert.equal(d.payments.length,2);assert.equal(d.monthly_receipts.filter(x=>x.billing_month===dec).reduce((n,x)=>n+x.amount,0),550);
 }
 const r=await api('money-report?feeMonth='+dec);assert.equal(r.entries.reduce((n,x)=>n+Number(x.amount),0),1100);assert(r.entries.some(x=>x.allocation_view&&x.original_amount===1000));assert.deepEqual(r.cashEntries.map(x=>Number(x.amount)).sort((a,b)=>a-b),[200,200,1000,1000]);assert(r.cashEntries.filter(x=>Number(x.amount)===1000).every(x=>x.allocations.some(a=>a.month===nov&&a.amount===650)&&x.allocations.some(a=>a.month===dec&&a.amount===350)));
 assert.equal((await api('money-report?from='+cash+'&to='+cash)).entries.reduce((n,x)=>n+Number(x.amount),0),2400);
 const cred=await api('portal-admin/credential','POST',{role:'student',memberId:sid,action:'issue'}),s=await api('portal/login','POST',{role:'student',studentName:'Legacy Allocation QA',fatherName:'Parent',password:cred.password},'');
 let fees=await api('portal/fees','GET',undefined,s.token);assert.equal(fees.monthlyReceipts.filter(x=>x.billing_month===dec).reduce((n,x)=>n+x.amount,0),1100);
 console.log('PASS legacy ₹1000 traced to November ₹650 + December ₹350, new ₹200 fits December as one receipt, all balances and reports reconcile, no duplicated cash.');
 if(!process.env.CHROME)return;
 const browser=await chromium.launch({executablePath:process.env.CHROME,args:[...(await import('@sparticuz/chromium')).default.args,'--no-sandbox']});
 try{
 const c=await browser.newContext({viewport:{width:1366,height:900}});await c.route('**/*',r=>r.request().url().startsWith(base)?r.continue():r.abort());await c.addInitScript(()=>{window.print=()=>{}});
 const p=await c.newPage();p.setDefaultTimeout(15000);p.on('dialog',d=>d.accept());await p.goto(base);await p.fill('#loginEmail',email);await p.fill('#loginPassword',pass);await p.click('#loginForm [type=submit]');await p.waitForSelector('#newStudent');
 await p.click('#navFeeSectionBtn');await p.click('#navShowFeeManagerBtn');await p.click('#feeClassFolderGrid button');await p.locator('#feeTableBody tr[data-student-id="'+sid+'"]').getByRole('button',{name:'Payment History'}).click();await p.click('[data-year="'+ay+'"]');await p.click('[data-month="12"]');
 assert((await p.locator('#feeLedgerView').innerText()).includes('Part of ₹1,000 receipt'));assert((await p.locator('#feeLedgerView').innerText()).includes('₹350'));assert((await p.locator('#feeLedgerView').innerText()).includes('₹550'));assert.equal(await p.locator('[data-receipt]').count(),2);
 const popupPromise=p.waitForEvent('popup');await p.locator('[data-receipt]').first().click();const w=await popupPromise;await w.waitForSelector('.receipt');assert((await w.locator('body').innerText()).includes('Original cash receipt'));assert((await w.locator('body').innerText()).includes('December'));await w.close();
 const sc=await browser.newContext({viewport:{width:390,height:844},userAgent:'Mozilla/5.0 (Linux; Android 15) AppleWebKit/537.36 Chrome/131.0 Mobile Safari/537.36 ResultForgeAndroid/1.0.2'});await sc.route('**/*',r=>r.request().url().startsWith(base)?r.continue():r.abort());const sp=await sc.newPage();await sp.goto(base+'role-portal.html?role=student');await sp.fill('[name=studentName]','Legacy Allocation QA');await sp.fill('[name=fatherName]','Parent');await sp.fill('[name=password]',cred.password);await sp.click('#rpLoginForm button[type=submit]');await sp.waitForSelector('#rpDashboard');await sp.click('#rpAppNav [data-view=feeDetails]');await sp.waitForSelector('[data-fee-type=regular]');await sp.fill('#rpRegularCalendar',dec);await sp.dispatchEvent('#rpRegularCalendar','change');await sp.waitForFunction(()=>rpFeeHistory.textContent.includes('From ₹1,000')&&rpFeeHistory.textContent.includes('350'));
 console.log('PASS real Admin December historical allocation receipt and Android student history.');
 // Independent page avoids popup-related navigation timing.
 const q=await c.newPage();await q.goto(base);await q.waitForSelector('#newStudent');await q.click('#navAccountSectionBtn');await q.click('#navShowReportBtn');await q.click('#reportBillingDetails summary');await q.fill('#reportBillingMonth',dec);await q.dispatchEvent('#reportBillingMonth','change');await q.waitForFunction(()=>reportBillingStatus.textContent.includes('1,100')&&reportBillingRows.textContent.includes('₹1,000'));
 console.log('PASS real View Report month breakdown and student label.');
 }finally{await browser.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
