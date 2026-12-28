'use strict';
const assert=require('node:assert/strict'),{randomUUID}=require('node:crypto'),{chromium}=require('playwright-core'),school=require('../school-data'),academic=require('../academic-session');
assert.equal(process.env.RF_DISPOSABLE,'yes');assert.equal(new URL(process.env.DATABASE_URL).hostname,'127.0.0.1');
const base='http://127.0.0.1:'+(process.env.PORT||5091)+'/',year=academic.yearForDate(),ay=academic.yearLabel(year),today=school.todayInIndia(),oct=year+'-10',nov=year+'-11',dec=year+'-12';
assert(today.startsWith(dec));
let token='';
async function call(path,method='GET',body,auth=token,status){const r=await fetch(base+'api/'+path,{method,headers:{Authorization:'Bearer '+auth,'Content-Type':'application/json'},body:body===undefined?undefined:JSON.stringify(body)});const j=await r.json();assert(status?r.status===status:r.ok,path+' '+r.status+' '+JSON.stringify(j));return j;}
(async()=>{
 const email=randomUUID()+'@example.invalid',pass=randomUUID(),sid=randomUUID(),other=randomUUID(),newId=randomUUID();
 await call('auth/signup','POST',{email,pass,inviteCode:process.env.SIGNUP_CODE});token=(await call('auth/login','POST',{email,pass})).token;
 await call('school-records','PUT',{version:0,payload:{classes:['LKG'],cards:[],templates:{},fees:{LKG:12000}}});
 await call('students','POST',{students:[[sid,'Month Late QA',null],[other,'Other QA',null],[newId,'New QA',dec+'-01']].map(([id,studentName,admissionDate])=>({id,studentName,fatherName:'Parent',classSection:'LKG',newAdmission:!!admissionDate,...(admissionDate?{admissionDate}:{})}))});
 const common={year,effectiveMonth:oct,amount:100,classKey:'LKG',studentIds:[]};
 await call('fee-ledger/late-fee-rules','PUT',common);
 await call('fee-ledger/late-fee-rules','PUT',{studentIds:[newId],year,effectiveMonth:nov,amount:100,monthOnly:true},token,400);
 const path='fee-ledger/'+sid,get=async(id=sid)=>(await call('fee-ledger/'+id+'?compact=1')).years[0];
 const browser=await chromium.launch({executablePath:process.env.CHROME,args:[...(await import('@sparticuz/chromium')).default.args,'--no-sandbox']});
 try{
  const ctx=await browser.newContext({viewport:{width:1366,height:900}});await ctx.route('**/*',r=>r.request().url().startsWith(base)?r.continue():r.abort());const p=await ctx.newPage();p.setDefaultTimeout(20000);p.on('dialog',d=>d.accept());const errors=[];p.on('pageerror',e=>errors.push(e.message));
  await p.goto(base);await p.fill('#loginEmail',email);await p.fill('#loginPassword',pass);await p.click('#loginForm [type=submit]');await p.waitForSelector('#newStudent');await p.click('#navFeeSectionBtn');await p.click('#navShowFeeManagerBtn');await p.locator('#feeClassFolderGrid button').first().click();
  const tr=p.locator('#feeTableBody tr[data-student-id="'+sid+'"]');assert.equal(await tr.locator('[data-edit-late-fee]').count(),0);assert.equal(await tr.locator('[data-late-fee]').innerText(),'₹200');
  await tr.getByRole('button',{name:'Payment History'}).click();await p.click('[data-year="'+ay+'"]');await p.click('[data-month="11"]');await p.waitForSelector('#ledgerLateFeeForm');assert((await p.locator('[data-month-late-card]').innerText()).includes('Late fee added'));
  await p.fill('#ledgerLateRate','150');assert.equal(await p.inputValue('#ledgerLateScope'),'month');
  const saved=p.waitForResponse(r=>r.request().method()==='PUT'&&r.url().endsWith('/late-fee-rules'));await p.click('#ledgerLateFeeForm button[type=submit]');assert((await saved).ok());
  await p.waitForFunction(()=>document.querySelector('[data-month-late-card]').textContent.includes('Late fee ₹150'));
  const metric=(scope,key)=>p.locator(scope+' [data-ledger-metric="'+key+'"] strong').innerText();
  const assertNov=async scope=>{assert.equal(await metric(scope,'fee'),'₹1,000');assert.equal(await metric(scope,'due'),'DUE ₹1,000');assert.equal(await metric(scope,'late-fee'),'₹150');assert.equal(await metric(scope,'late-paid'),'₹0');assert.equal(await metric(scope,'late-due'),'₹150');assert.equal(await metric(scope,'total-due'),'DUE ₹1,150');};
  await assertNov('#feeLedgerView [data-ledger-balance-summary]');
  await p.click('#ledgerBackMonths');await assertNov('[data-month="11"]');
  assert.equal(await metric('[data-month="12"]','late-fee'),'₹0');assert.equal(await metric('[data-month="12"]','total-due'),'DUE ₹1,000');
  await p.click('[data-month="11"]');

  const y=await get();assert.equal(y.late_fee,250);assert.equal(y.late_fee_months.find(x=>x.month===dec).rate,100);assert.equal((await get(other)).late_fee,200);assert.equal((await get(newId)).late_fee,0);
  await p.click('#ledgerBackMonths');await p.click('[data-month="12"]');const text=await p.locator('[data-month-late-card]').innerText();assert(text.includes('Pending late fee from earlier months: ₹250'));assert(text.includes('October')&&text.includes('November'));
  const pay={academicYear:ay,paymentDate:today,paymentTime:'00:00',paymentMode:'Cash',amount:150,paymentComponent:'late_fee',requestId:randomUUID()};
  const standalone=await call(path+'/payments','POST',pay);const doc=await call('receipt-document?type=school&id='+standalone.payment.id);assert.deepEqual(doc.versions[0].batch.lateMonths,[{month:oct,amount:100},{month:nov,amount:50}]);
  const bulk=await call(path+'/payments','POST',{...pay,amount:1200,paymentComponent:'regular',billingMonth:'auto',requestId:randomUUID()});assert.equal(bulk.batch.lateFee,100);assert.deepEqual(bulk.batch.lateMonths,[{month:nov,amount:100}]);
  assert.equal((await get()).late_fee_due,0);
  await p.evaluate(id=>window.refreshOpenLedger(id),sid);await p.click('#ledgerBackMonths');
  assert.equal(await metric('[data-month="11"]','late-paid'),'₹150');assert.equal(await metric('[data-month="11"]','late-due'),'₹0');assert.equal(await metric('[data-month="11"]','total-due'),'DUE ₹1,000');
  await p.click('#ledgerBackYears');await p.click('#ledgerBackClass');
  await p.locator('#feeTableBody tr[data-student-id="'+newId+'"]').getByRole('button',{name:'Payment History'}).click();await p.click('[data-year="'+ay+'"]');
  assert.equal(await metric('[data-month="11"]','late-fee'),'—');assert.equal(await metric('[data-month="11"]','total-due'),'Not set');assert.equal(await metric('[data-month="12"]','late-fee'),'₹0');

  const backup=await call('school-backup');assert(backup.archive.data.regular_late_fee_rules.some(r=>r.student_id===sid&&r.effective_month===nov&&Number(r.month_override)===150));assert.deepEqual((await call('school-restore','POST',backup)).conflicts,[]);
  assert.deepEqual(errors,[]);console.log('PASS monthly late fee control, one-month override, future rate unchanged, no prior admission penalty, prior dues listed, direct and bulk receipt exact month breakdown, backup, student isolation.');
 }finally{await browser.close();}
})().catch(e=>{console.error(e);process.exitCode=1});
