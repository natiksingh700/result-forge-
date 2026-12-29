'use strict';
const assert=require('node:assert/strict'),{randomUUID}=require('node:crypto'),school=require('../school-data');
const {chromium}=require('playwright-core');
assert.equal(process.env.RF_DISPOSABLE,'yes');
const origin='http://127.0.0.1:'+(process.env.PORT||5091)+'/',ay=school.currentAcademicYear(),year=+ay.slice(0,4),today=school.todayInIndia();
const months=require('../transport-billing').sessionMonths(year),selected=months[7],next=months[8],admission=selected+'-20',cashDate=selected+'-06';
assert(today>=admission,'This dated integration fixture requires November or later.');
let token='';
async function call(path,method='GET',body,auth=token,status){const r=await fetch(origin+'api/'+path,{method,headers:{Authorization:'Bearer '+auth,'Content-Type':'application/json'},body:body===undefined?undefined:JSON.stringify(body)});const j=await r.json();assert(status?r.status===status:r.ok,path+' '+r.status+' '+JSON.stringify(j));return j;}
(async()=>{
 const email=randomUUID()+'@example.invalid',pass=randomUUID(),sid=randomUUID();
 await call('auth/signup','POST',{email,pass,inviteCode:process.env.SIGNUP_CODE});token=(await call('auth/login','POST',{email,pass})).token;
 await call('students','POST',{students:[{id:sid,studentName:'Monthly Receipt QA',fatherName:'Parent',classSection:'5TH',newAdmission:true,admissionDate:admission,address:'North',usesTransport:true,feeAmount:7800}]});
 await call('transport-ledger/route-fee','PUT',{routeKey:'North',year,basis:'monthly',rate:650,months:12});
 for(const type of ['fee-ledger','transport-ledger']){
  const url=type+'/'+sid,pay={academicYear:ay,paymentDate:cashDate,paymentTime:'00:00',billingMonth:selected,amount:1300,paymentMode:'UPI',transactionId:'NOV-DEC-QA',requestId:randomUUID()};
  const bad={...pay,paymentDate:months[6]+'-20',requestId:randomUUID()};await call(url+'/payments','POST',bad,token,400);
  const response=await call(url+'/payments?compact=1','POST',pay);
  assert.deepEqual(response.payments.map(p=>[p.billing_month,Number(p.amount)]),[[selected,650],[next,650]],JSON.stringify(response));
  assert(response.payments.every(p=>String(p.payment_date).slice(0,10)===cashDate));
  assert.equal(new Set(response.payments.map(p=>p.receipt_no)).size,2);
  assert.equal((await call(url+'/payments','POST',pay)).skipped,true);
  await call(url+'/payments','POST',{...pay,amount:1301},token,400);
  const data=await call(url);assert.equal(data.payments.length,2);
  const y=data.years.find(y=>y.academic_year===ay),detail=type==='fee-ledger'?y.late_fee_months:y.monthly_balances.months;
  for(const m of [selected,next]){const v=detail.find(r=>r.month===m);assert.equal(type==='fee-ledger'?v.regular_paid:v.paid,650);assert.equal(type==='fee-ledger'?v.regular_due:v.due,0);}
  const replay=await call(url+'/import','POST',{payments:data.payments});assert.equal(replay.skipped,2);
 }
 const report=await call('money-report?from='+cashDate+'&to='+cashDate);
 assert.equal(report.entries.filter(x=>x.studentId===sid).reduce((sum,x)=>sum+Number(x.amount),0),2600);
 assert.equal(report.entries.filter(x=>x.studentId===sid).length,2);
 for(const x of report.entries.filter(x=>x.studentId===sid)){assert.equal(Number(x.amount),1300);assert.equal(x.receiptNumbers.length,2);assert.deepEqual(x.allocations.map(a=>[a.month,a.amount]).sort(),[[selected,650],[next,650]]);}
 const novReport=await call('money-report?feeMonth='+selected),decReport=await call('money-report?feeMonth='+next);assert.equal(novReport.entries.reduce((n,r)=>n+Number(r.amount),0),1300);assert.equal(decReport.entries.reduce((n,r)=>n+Number(r.amount),0),1300);assert(decReport.entries.every(r=>r.date===cashDate));
 const cred=await call('portal-admin/credential','POST',{role:'student',memberId:sid,action:'issue'}),pupil=await call('portal/login','POST',{role:'student',studentName:'Monthly Receipt QA',fatherName:'Parent',password:cred.password},'');
 const fees=await call('portal/fees','GET',undefined,pupil.token);assert.equal(fees.payments.filter(p=>p.billing_month===next).length,2);
 assert.equal(fees.regularFees[0].late_fee_months.find(m=>m.month===next).regular_paid,650);assert.equal(fees.transportMonths[0].months.find(m=>m.month===next).paid,650);
 const backup=await call('school-backup');assert.equal((await call('school-restore','POST',backup)).conflicts.length,0);
 console.log('PASS two receipts for each fee, 6 Nov before 20 Nov admission allowed, previous month rejected; exact actual cash date, report month labels/cash total, student sync, retries, import and backup');
 if(!process.env.CHROME)return;
 const browser=await chromium.launch({executablePath:process.env.CHROME,args:[...(await import('@sparticuz/chromium')).default.args,'--no-sandbox']});
 try{
 const ctx=await browser.newContext({viewport:{width:1366,height:900}});await ctx.addInitScript(()=>{window.print=()=>{}});await ctx.route('**/*',r=>r.request().url().startsWith(origin)?r.continue():r.abort());const page=await ctx.newPage();page.setDefaultTimeout(15000);page.on('dialog',d=>d.accept());
 await page.goto(origin);await page.fill('#loginEmail',email);await page.fill('#loginPassword',pass);await page.click('#loginForm button[type=submit]');await page.waitForSelector('#newStudent');
 if(!process.env.RF_REPORT_ONLY){
 await page.click('#navFeeSectionBtn');await page.click('#navShowTransportBtn');await page.waitForSelector('#transportRouteGrid [data-transport-route="route:north"]');await page.click('[data-transport-route="route:north"]');
 await page.locator('#transportTableBody tr[data-student-id="'+sid+'"]').getByRole('button',{name:'Payment History'}).click();await page.waitForSelector('[data-year="'+ay+'"]');await page.click('[data-year="'+ay+'"]');
 await page.click('[data-month="'+next.slice(5)+'"]');assert((await page.locator('#feeLedgerView').innerText()).includes('₹650'));assert.equal(await page.locator('[data-receipt]').count(),1);
 const popupPromise=page.waitForEvent('popup');await page.locator('[data-receipt]').click();const popup=await popupPromise;await popup.waitForSelector('.receipt');assert((await popup.locator('.receipt').innerText()).includes('December 2026'));await popup.close();
 // Another new payment from the January folder, actual same November date.
 await page.click('#ledgerBackMonths');await page.click('[data-month="01"]');
 await page.fill('#ledgerPaymentForm [name=paymentDate]',cashDate);await page.fill('#ledgerPaymentForm [name=paymentTime]','00:00');await page.fill('#ledgerPaymentForm [name=amount]','1300');const multiPromise=page.waitForEvent('popup');await page.click('#ledgerPaymentForm button[type=submit]');const multi=await multiPromise;await multi.waitForSelector('.receipt');assert.equal(await multi.locator('.receipt').count(),2);assert((await multi.locator('body').innerText()).includes('January 2027'));assert((await multi.locator('body').innerText()).includes('February 2027'));await multi.close();await page.bringToFront();
 console.log('PASS Admin actual month folder receipt and multi-page immediate print from advance payment');
 const studentCtx=await browser.newContext({viewport:{width:390,height:844},userAgent:'Mozilla/5.0 (Linux; Android 15) AppleWebKit/537.36 Chrome/131.0 Mobile Safari/537.36 ResultForgeAndroid/1.0.2'});await studentCtx.route('**/*',r=>r.request().url().startsWith(origin)?r.continue():r.abort());const sp=await studentCtx.newPage();await sp.goto(origin+'role-portal.html?role=student');await sp.fill('[name=studentName]','Monthly Receipt QA');await sp.fill('[name=fatherName]','Parent');await sp.fill('[name=password]',cred.password);await sp.click('#rpLoginForm button[type=submit]');await sp.waitForSelector('#rpDashboard');await sp.click('#rpAppNav [data-view=feeDetails]');await sp.waitForSelector('[data-fee-type=transport]');await sp.click('[data-fee-type=transport]');await sp.selectOption('#rpTransportMonth',next);await sp.waitForSelector('[data-fee-receipt]');assert((await sp.locator('#rpFeeHistory').innerText()).includes('Fee month: December 2026'));
 console.log('PASS Student Android month history shows advance receipt with actual original date');
 }
 await page.click('#navAccountSectionBtn');await page.click('#navShowReportBtn');await page.waitForSelector('#reportBillingDetails summary');await page.click('#reportBillingDetails summary');await page.fill('#reportBillingMonth',next);await page.dispatchEvent('#reportBillingMonth','change');await page.waitForFunction(()=>reportBillingStatus.textContent.includes('2 payment(s)')&&reportBillingStatus.textContent.includes('1,300'));assert((await page.locator('#reportBillingRows').innerText()).includes('Monthly Receipt QA'));assert.equal(await page.locator('#reportBillingRows .mr-in').allTextContents().then(xs=>xs.filter(x=>x.includes('1,300')).length),2);
 await page.click('#reportAdd');await page.selectOption('#reportPartyType','student');await page.waitForFunction(()=>reportStudent.options.length>1);await page.selectOption('#reportStudent',sid);await page.fill('#reportForm [name=date]',cashDate);await page.fill('#reportForm [name=time]','00:00');await page.selectOption('#reportForm [name=billingMonth]',months[9]);await page.fill('#reportForm [name=amount]','1300');const reportPopup=page.waitForEvent('popup');await page.click('#reportForm button[type=submit]');const rw=await reportPopup;await rw.waitForSelector('.receipt');assert.equal(await rw.locator('.receipt').count(),2);await rw.close();await page.bringToFront();await page.waitForSelector('#reportDialog',{state:'hidden'});
 const updated=await call('fee-ledger/'+sid);assert.equal(updated.payments.filter(p=>p.billing_month===months[9]||p.billing_month===months[10]).length,2);assert.equal(updated.payments.reduce((sum,p)=>sum+Number(p.amount),0),2600);
 console.log('PASS View Report fee month report and actual month-select form save split receipts to the canonical ledger');

 }finally{await browser.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
