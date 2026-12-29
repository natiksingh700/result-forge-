'use strict';
const assert=require('node:assert/strict'),{randomUUID}=require('node:crypto'),{chromium}=require('playwright-core'),school=require('../school-data'),academic=require('../academic-session');
assert.equal(process.env.RF_DISPOSABLE,'yes');
assert.equal(new URL(process.env.DATABASE_URL).hostname,'127.0.0.1');
const base='http://127.0.0.1:'+(process.env.PORT||5091)+'/',year=academic.yearForDate(),ay=academic.yearLabel(year),today=school.todayInIndia(),dec=year+'-12';
assert(today>year+'-11-30'&&today<=year+'-12-31','test needs December date');
let token='';
async function call(path,method='GET',body,auth=token,status){const r=await fetch(base+'api/'+path,{method,headers:{Authorization:'Bearer '+auth,'Content-Type':'application/json'},body:body===undefined?undefined:JSON.stringify(body)});const j=await r.json();assert(status?r.status===status:r.ok,path+' '+r.status+' '+JSON.stringify(j));return j;}
(async()=>{
 const email=randomUUID()+'@example.invalid',pass=randomUUID(),apiId=randomUUID(),uiId=randomUUID(),smallId=randomUUID(),staffId=randomUUID(),reportId=randomUUID();
 await call('auth/signup','POST',{email,pass,inviteCode:process.env.SIGNUP_CODE});token=(await call('auth/login','POST',{email,pass})).token;
 await call('school-records','PUT',{version:0,payload:{classes:['LKG'],cards:[],templates:{},fees:{LKG:12000}}});
 await call('students','POST',{students:[[apiId,'Bulk API'],[uiId,'Bulk Browser'],[smallId,'Partial Penalty'],[staffId,'Staff Bulk'],[reportId,'Report Bulk']].map(([id,studentName])=>({id,studentName,fatherName:'Parent',classSection:'LKG',newAdmission:false,feeAmount:12000}))});
 await call('fee-ledger/late-fee-rules','PUT',{year,effectiveMonth:year+'-10',amount:100,classKey:'LKG',studentIds:[]});
 const req=(amount,extra={})=>({academicYear:ay,paymentDate:today,paymentTime:'00:00',paymentMode:'UPI',amount,requestId:randomUUID(),paymentComponent:'regular',billingMonth:'auto',...extra});
 const getLedger=id=>call('fee-ledger/'+id+'?compact=1');
 const arr=r=>r.payments.map(p=>[p.payment_component,p.billing_month,Number(p.amount)]);
 const expected=[['late_fee',null,200],['regular',year+'-04',1000],['regular',year+'-05',1000],['regular',year+'-06',1000]];
 const payload=req(3200),r=await call('fee-ledger/'+apiId+'/payments','POST',payload);
 assert.deepEqual(arr(r),expected);assert.equal(r.batch.total,3200);assert.deepEqual(r.batch.lateMonths.map(p=>[p.month,p.amount]),[[year+'-10',100],[year+'-11',100]]);
 const retry=await call('fee-ledger/'+apiId+'/payments','POST',payload);assert(retry.skipped);assert.deepEqual(arr(retry),expected);
 const ledger=await getLedger(apiId);assert.equal(ledger.payments.length,4);assert.equal(ledger.payments.reduce((n,p)=>n+Number(p.amount),0),3200);assert.equal(ledger.years[0].late_fee_due,0);
 for(const p of r.payments){
  const doc=await call('receipt-document?type=school&id='+p.id);
  assert.equal(doc.versions[0].batch.total,3200);assert.equal(doc.versions[0].batch.lateFee,200);
 }
 const receipts=await call('money-report?from='+today+'&to='+today);assert.equal(receipts.entries.filter(x=>x.studentId===apiId).reduce((n,x)=>n+Number(x.amount),0),3200);
 const cred=await call('portal-admin/credential','POST',{role:'student',memberId:apiId,action:'issue'}),member=await call('portal/login','POST',{role:'student',studentName:'Bulk API',fatherName:'Parent',password:cred.password},'');
 const fees=await call('portal/fees','GET',undefined,member.token);assert.equal(fees.payments.filter(x=>x.category==='regular').reduce((n,x)=>n+Number(x.amount),0),3200);
 assert.equal((await call('receipt-document?type=school&id='+r.payments[0].id,'GET',undefined,token)).versions[0].batch.lateFee,200);
 // Partial tender goes exclusively into penalty and does not overpay it.
 const partial=await call('fee-ledger/'+smallId+'/payments','POST',req(50));assert.deepEqual(arr(partial),[['late_fee',null,50]]);assert.equal((await getLedger(smallId)).years[0].late_fee_due,150);
 const more=await call('fee-ledger/'+smallId+'/payments','POST',req(1150));assert.deepEqual(arr(more),[['late_fee',null,150],['regular',year+'-04',1000]]);
 // A retry after one allocation was reversed cannot resurrect its cash.
 await call('fee-ledger/'+apiId+'/payments/'+r.payments[1].id,'DELETE',{reason:'QA reversal'});
 await call('fee-ledger/'+apiId+'/payments','POST',payload,token,400);
 assert.equal((await getLedger(apiId)).payments.reduce((n,p)=>n+Number(p.amount),0),2200);
 // Accountant staff uses the same engine and preserves its role/retry scope.
 const photo='data:image/jpeg;base64,'+require('jpeg-js').encode({width:100,height:100,data:Buffer.alloc(40000,220)},80).data.toString('base64');
 const staff=await call('staff-attendance/staff','POST',{name:'Fee Worker',code:'11',role:'Teacher',photo,consent:true,embedding:Array(1024).fill(.5),model:'human-3.3.6-faceres'});
 const sc=await call('portal-admin/credential','POST',{role:'staff',memberId:staff.id,action:'reveal'}),session=await call('portal/login','POST',{role:'staff',rollNumber:staff.roll_number,password:sc.password},'');
 await call('portal/password','POST',{password:'TestPrivate2026!'},session.token,403);await call('portal-admin/fee-staff','PUT',{id:staff.id,role:'Fee Collector',rights:['receive','history']});
 const staffReq={action:'receive',id:staffId,amount:3200,mode:'Cash',key:randomUUID(),component:'regular'};
 const sr=await call('portal/fee-office','POST',staffReq,session.token);assert.equal(Number(sr.amount),3200);assert.equal(sr.receipts.length,4);
 const sr2=await call('portal/fee-office','POST',staffReq,session.token);assert.deepEqual(sr2.receipts,sr.receipts);
 const staffDoc=await call('portal/fee-office/receipt?type=school&receipt='+encodeURIComponent(sr.receipt),'GET',undefined,session.token);assert.equal(staffDoc.versions[0].batch.total,3200);
 console.log('PASS API bulk ₹3200: late ₹200, April/May/June ₹1000 each, immutable original receipt batch, reports/student cash ₹3200, partial penalty, idempotence and cancelled retry safety, staff bulk.');
 if(process.env.CHROME){
 const browser=await chromium.launch({executablePath:process.env.CHROME,args:[...(await import('@sparticuz/chromium')).default.args,'--no-sandbox']});
 try{
  const context=await browser.newContext({viewport:{width:1366,height:900}});await context.route('**/*',r=>r.request().url().startsWith(base)?r.continue():r.abort());const p=await context.newPage();p.setDefaultTimeout(20000);let errors=[];p.on('pageerror',e=>errors.push(e.message));p.on('dialog',d=>d.accept());
  await p.goto(base);await p.fill('#loginEmail',email);await p.fill('#loginPassword',pass);await p.click('#loginForm [type=submit]');await p.waitForSelector('#newStudent');await p.click('#navFeeSectionBtn');await p.click('#navShowFeeManagerBtn');await p.locator('#feeClassFolderGrid button').first().click();await p.locator('#feeTableBody tr[data-student-id="'+uiId+'"]').getByRole('button',{name:'Payment History'}).click();await p.click('[data-year="'+ay+'"]');await p.click('[data-month="12"]');
  const f=p.locator('#ledgerPaymentForm');assert.equal(await f.locator('[name=paymentComponent]').inputValue(),'regular');await f.locator('[name=amount]').fill('3200');const popup=p.waitForEvent('popup');await f.locator('button[type=submit]').click();const w=await popup;await w.waitForSelector('.batch-summary');const summary=await w.locator('.batch-summary').first().innerText();assert(summary.includes('3,200'));assert(summary.includes('Late fee deducted'));assert(summary.includes('200'));assert(summary.includes('April'));assert(summary.includes('May'));assert(summary.includes('June'));assert.equal(await w.locator('.receipt').count(),4);await w.close();assert.deepEqual(errors,[]);
  const saved=await getLedger(uiId);assert.deepEqual(arr({payments:[...saved.payments].sort((a,b)=>Number(a.id)-Number(b.id))}),expected);console.log('PASS actual December folder bulk payment auto-splits oldest months, print popup shows one incoming total, late deduction, all regular month allocations.');
  await p.bringToFront();await p.click('#navAccountSectionBtn');await p.click('#navShowReportBtn');await p.click('#reportAdd');await p.selectOption('#reportPartyType','student');await p.waitForFunction(()=>reportStudent.options.length>1);await p.selectOption('#reportStudent',reportId);await p.fill('#reportForm [name=date]',today);await p.fill('#reportForm [name=time]','00:00');assert.equal(await p.inputValue('#reportForm [name=billingMonth]'),'auto');await p.fill('#reportForm [name=amount]','3200');
  const reportPopup=p.waitForEvent('popup');await p.click('#reportForm button[type=submit]');const reportReceipt=await reportPopup;await reportReceipt.waitForSelector('.batch-summary');assert((await reportReceipt.locator('.batch-summary').first().innerText()).includes('3,200'));assert.equal(await reportReceipt.locator('.receipt').count(),4);await reportReceipt.close();
  const reportSaved=await getLedger(reportId);assert.deepEqual(arr({payments:[...reportSaved.payments].sort((a,b)=>Number(a.id)-Number(b.id))}),expected);assert.deepEqual(errors,[]);console.log('PASS actual View Report Auto with late fee deduction and identical receipt breakdown.');
 }finally{await browser.close();}
 }
})().catch(e=>{console.error(e);process.exitCode=1;});
