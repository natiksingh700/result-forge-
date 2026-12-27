'use strict';
const assert=require('node:assert/strict'),{randomUUID}=require('node:crypto'),academic=require('../academic-session');
assert.equal(process.env.RF_DISPOSABLE,'yes');
const base='http://127.0.0.1:'+(process.env.PORT||5091)+'/',year=academic.yearForDate(),ay=academic.yearLabel(year),date=year+'-04-01';
async function account(){const email=randomUUID()+'@example.invalid',pass=randomUUID();let token='';
 async function api(path,method='GET',body,status){const r=await fetch(base+'api/'+path,{method,headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},body:JSON.stringify(body)});const j=await r.json();assert(status?r.status===status:r.ok,[method,path,r.status,j.error].join(' '));return j;}
 await api('auth/signup','POST',{email,pass,inviteCode:process.env.SIGNUP_CODE});token=(await api('auth/login','POST',{email,pass})).token;return{api,email,pass};}
(async()=>{
 const a=await account(),b=await account(),id=randomUUID(),active=randomUUID();
 await a.api('students','POST',{students:[{id,studentName:'Archived QA',classSection:'5TH',admitCardNo:'ARCH-1',address:'Archive Route',usesTransport:true,newAdmission:true},{id:active,studentName:'Active QA',classSection:'5TH',address:'Archive Route',usesTransport:true,newAdmission:true}]});
 await a.api('transport-ledger/route-fee','PUT',{routeKey:'Archive Route',year,basis:'annual',rate:1000,months:1});
 const paths=['fee-ledger','transport-ledger','extra-fees/uniform','extra-fees/exam','extra-fees/material'].map(x=>x+'/'+id);
 const metadata=[{}, {}, {uniformSize:28,quantity:1},{examTerm:'half-yearly'},{materialCategory:'Books',materialItem:'Test Book',quantity:1}];
 const receipts=[];
 for(let i=0;i<paths.length;i++){const pay={paymentDate:date,paymentTime:'12:00',amount:100+i,paymentMode:'Cash',requestId:randomUUID(),voucherData:'data:image/png;base64,AAAA',...metadata[i]};receipts.push((await a.api(paths[i]+'/payments','POST',pay)).payment);}
 await a.api('students/'+id,'DELETE');
 assert.equal((await a.api('students')).length,1);
 assert(!(await a.api('fee-ledger/student-picker')).students.some(x=>x.id===id));
 const school=(await a.api('fee-ledger/class-summary?year='+year)).archived.find(x=>x.student_id===id);
 assert(school);assert.equal(school.name,'Archived QA');assert.equal(+school.payments_total,100);
 const transport=(await a.api('transport-ledger/register?year='+year)).students.find(x=>x.id===id);
 assert(transport.archived&&transport.historyOnly);assert.equal(transport.paid,101);
 for(const type of ['uniform','exam','material'])assert((await a.api('extra-fees/'+type+'/register?year='+year)).students.find(x=>x.id===id)?.archived);
 for(let i=0;i<paths.length;i++){
  const x=paths[i],p=receipts[i],mode=x.startsWith('extra-fees')?x+'/payments/'+p.id:x+'/payments/'+p.id+'/mode';
  const history=await a.api(x);assert(history.archived);assert.equal(history.payments.length,1);assert.equal(history.payments[0].receipt_no,p.receipt_no);
  await a.api(mode,'PUT',{paymentMode:'UPI'});
  assert.equal((await a.api(x)).payments[0].payment_mode,'UPI');
  await b.api(x,'GET',undefined,404);await b.api(mode,'PUT',{paymentMode:'Card'},404);
  await a.api(x+'/payments','POST',{paymentDate:date,paymentTime:'12:00',amount:200,paymentMode:'Cash',requestId:randomUUID(),...metadata[i]},404);
  await a.api(x+'/payments/'+p.id,'DELETE',undefined,404);
 }
 const cash=(await a.api('money-report')).entries;assert.equal(cash.length,5);assert(cash.every(p=>p.mode==='UPI'));assert.equal(cash.reduce((n,p)=>n+Number(p.amount),0),510);
 const backup=await a.api('school-backup');assert.deepEqual((await a.api('school-restore','POST',backup)).conflicts,[]);
 assert.equal((await b.api('fee-ledger/class-summary?year='+year)).archived.length,0);
 console.log('PASS all deleted-student ledgers readable; no new payments/deletion; exact receipt mode corrections, tenant isolation, cashbook and backup preserved');
 if(!process.env.CHROME)return;
 const {chromium}=require('playwright-core'),browser=await chromium.launch({executablePath:process.env.CHROME,args:[...(await import('@sparticuz/chromium')).default.args,'--no-sandbox']});
 try{
  const ctx=await browser.newContext({viewport:{width:1366,height:900}});await ctx.route('**/*',r=>r.request().url().startsWith(base)?r.continue():r.abort());
  const p=await ctx.newPage();p.setDefaultTimeout(12000);p.on('dialog',d=>d.accept());
  await p.goto(base);await p.fill('#loginEmail',a.email);await p.fill('#loginPassword',a.pass);await p.click('#loginForm button[type=submit]');await p.waitForSelector('#newStudent');
  await p.click('#navFeeSectionBtn');await p.click('#navShowFeeManagerBtn');await p.click('#archivedSchoolFeeFolder');await p.locator('#feeTableBody tr[data-student-id="'+id+'"] button').click();
  await p.waitForSelector('#feeLedgerView [data-year]');assert(!(await p.isVisible('#createLedgerYear')));
  await p.click('#feeLedgerView [data-year="'+ay+'"]');await p.click('#feeLedgerView [data-month="04"]');
  assert(!(await p.isVisible('#ledgerPaymentForm')));assert(await p.locator('#ledgerDiscountForm button').isDisabled());assert(await p.locator('#feeLedgerView [data-delete-payment]').isDisabled());
  await p.locator('#feeLedgerView [data-payment-mode-id]').selectOption('Card');await p.waitForFunction(()=>document.querySelector('#feeLedgerView [data-payment-mode-id]')?.value==='Card');
  await p.click('#navShowTransportBtn');
  const group=p.locator('#transportRouteGrid button').filter({hasText:'Archive Route'});
  await group.first().click();
  // Archive/current pupils may share a folder in the merged route display.
  if(!(await p.locator('#transportTableBody tr[data-student-id="'+id+'"]').count())){
   await p.click('#backTransportRoutes');await group.last().click();
  }
  await p.locator('#transportTableBody tr[data-student-id="'+id+'"]').getByRole('button',{name:'Payment History'}).click();await p.waitForSelector('#feeLedgerView [data-year]');
  assert(!(await p.isVisible('#createLedgerYear')));await p.click('#feeLedgerView [data-year="'+ay+'"]');await p.click('#feeLedgerView [data-month="04"]');assert(!(await p.isVisible('#ledgerPaymentForm')));
  for(const nav of ['#navShowUniformBtn','#navShowExamBtn','#navShowMaterialBtn']){
   await p.click(nav);if(nav==='#navShowMaterialBtn')await p.click('[data-material-class="5TH"]');await p.locator('#extraFeeRows [data-extra-student="'+id+'"] button').click();await p.waitForSelector('#extraFeeHistory [data-extra-receipt]');assert(!(await p.isVisible('#extraFeeForm')));assert(await p.locator('#extraFeeHistory button').filter({hasText:'Delete'}).isDisabled());await p.locator('#extraFeeHistory select').selectOption('Card');
  }
  console.log('PASS archive school/transport/extra ledger navigation, read-only payment form and mode correction');
 }finally{await browser.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
