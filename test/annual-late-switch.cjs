'use strict';
const assert=require('node:assert/strict'),{randomUUID}=require('node:crypto'),{chromium}=require('playwright-core'),school=require('../school-data'),cal=require('../school-calendar');
assert.equal(process.env.RF_DISPOSABLE,'yes');assert.equal(new URL(process.env.DATABASE_URL).hostname,'127.0.0.1');
const base='http://127.0.0.1:'+(process.env.PORT||5091)+'/',date=school.todayInIndia(),owner=process.env.RF_PLATFORM_OWNER_EMAIL,password='OwnerTest-password-very-secure!',startMonth=(Number(date.slice(5,7))+8)%12+1,start=cal.startYear(date,startMonth),ay=start+'-'+(start+1),firstMonth=cal.months(start,startMonth)[0],oldDate=firstMonth+'-01';let cookie='',token='';
async function call(path,method='GET',body,auth=token,status,asOwner=false){const r=await fetch(base+'api/'+path,{method,headers:{Authorization:'Bearer '+auth,'Content-Type':'application/json',...(asOwner&&cookie?{Cookie:cookie}:{})},body:body===undefined?undefined:JSON.stringify(body)});const j=await r.json();if(asOwner&&r.headers.get('set-cookie'))cookie=r.headers.get('set-cookie').split(';')[0];assert(status?r.status===status:r.ok,path+' '+r.status+' '+JSON.stringify(j));return j;}
const control=(p,m='GET',b,s)=>call('platform-control/'+p,m,b,'',s,true);
(async()=>{
 const email=randomUUID()+'@example.invalid',pass=randomUUID(),sid=randomUUID(),path='fee-ledger/'+sid;
 await call('auth/signup','POST',{email,pass,inviteCode:process.env.SIGNUP_CODE});token=(await call('auth/login','POST',{email,pass})).token;
 await call('school-calendar','PUT',{startMonth});await call('students','POST',{students:[{id:sid,studentName:'Switch QA',fatherName:'Parent QA',classSection:'5TH',feeAmount:12000,newAdmission:false}]});
 const ownerState=await control('status');await control(ownerState.setupRequired?'setup':'login','POST',{email:owner,password,...(ownerState.setupRequired?{code:process.env.RF_TEST_SETUP_CODE}:{})});
 const id=Number((await control('schools')).schools.find(s=>s.email===email).id);
 const oldRequest={academicYear:ay,paymentDate:oldDate,paymentTime:'00:00',amount:5000,paymentMode:'Cash',billingMonth:'auto',autoBulk:true,requestId:randomUUID()};
 const prior=await call(path+'/payments','POST',oldRequest);assert(prior.payments.length>1);
 const before=await call(path+'?compact=1'),originalDoc=await call('receipt-document?type=school&id='+prior.payments[0].id);
 assert.equal(originalDoc.feeMode,'monthly');
 const backup=await call('school-backup');
 await control('fee-mode','PUT',{email,schoolId:id,mode:'annual',effective:'current'});
 let d=await call(path+'?compact=1'),y=d.years.find(y=>y.academic_year===ay);
 assert.deepEqual(d.payments,before.payments);assert.equal(y.fee_mode,'annual');assert.equal(y.annual_balance.due,7000);assert.equal(d.cash_groups.length,1);assert.equal(d.cash_groups[0].amount,5000);assert.deepEqual(d.cash_groups[0].allocations,[]);assert.deepEqual(await call('receipt-document?type=school&id='+prior.payments[0].id),originalDoc);
 assert.deepEqual((await call('school-restore','POST',backup)).conflicts,[]);
 await call('fee-ledger/late-fee-rules','PUT',{year:start,studentIds:[sid],classKey:'5TH',fullSession:true,amount:100});
 d=await call(path);y=d.years[0];assert.equal(y.late_fee,200);assert.equal(y.late_fee_due,200);assert.equal(y.annual_balance.total_due,7200);assert.equal(y.late_fee_months[0].late_fee,0);
 const nowRequest={academicYear:ay,paymentDate:date,paymentTime:'00:00',amount:1000,paymentMode:'UPI',requestId:randomUUID()};
 const incoming=await call(path+'/payments','POST',nowRequest);assert.equal(incoming.payments.length,2);assert.equal(+incoming.payments.find(p=>p.payment_component==='late_fee').amount,200);assert.equal(+incoming.payments.find(p=>p.payment_component==='regular').amount,800);assert(incoming.payments.every(p=>p.billing_month===null));assert((await call(path+'/payments','POST',nowRequest)).skipped);
 d=await call(path);y=d.years[0];assert.equal(y.annual_balance.paid,5800);assert.equal(y.annual_balance.total_due,6200);assert.equal(y.late_fee_due,0);
 const group=d.cash_groups.find(g=>g.amount===1000);assert(group);assert.deepEqual(group.allocations,[]);
 const rp=await call('money-report?from='+date+'&to='+date);assert.equal(rp.entries.length,1);assert.equal(+rp.entries[0].amount,1000);assert.deepEqual(rp.entries[0].annualBreakdown,{regular:800,late:200});
 const annualReceipt=await call('receipt-document?type=school&id='+incoming.payments[1].id);assert.equal(annualReceipt.feeMode,'annual');
 const cred=await call('portal-admin/credential','POST',{role:'student',memberId:sid,action:'issue'});
 const pupil=(await call('portal/login','POST',{role:'student',studentName:'Switch QA',fatherName:'Parent QA',password:cred.password},'')).token;
 const parent=await call('portal/fees','GET',undefined,pupil);assert.equal(parent.regularFees[0].due,6200);assert.equal(parent.annualCashGroups.length,2);assert.equal(parent.annualCashGroups.find(g=>g.amount===1000).late,200);
 await control('fee-mode','PUT',{email,schoolId:id,mode:'monthly',effective:'current'});assert.equal((await call(path)).years[0].fee_mode,'monthly');assert.deepEqual(await call('receipt-document?type=school&id='+incoming.payments[1].id),annualReceipt);
 await control('fee-mode','PUT',{email,schoolId:id,mode:'annual',effective:'current'});assert.equal((await call(path)).years[0].annual_balance.total_due,6200);
 console.log('PASS existing monthly receipts switch to Annual and back intact, original receipt basis unchanged, signed historical backup replays, any payment in actual month prevents charge, two missing months add ₹200, late deduction and grouped report/student balance');
 const browser=await chromium.launch({executablePath:process.env.CHROME,args:[...(await import('@sparticuz/chromium')).default.args,'--no-sandbox']});
 try{
  const open=async opts=>{const ctx=await browser.newContext(opts);await ctx.route('**/*',r=>r.request().url().startsWith(base)?r.continue():r.abort());return ctx.newPage();};
  const q=await open({viewport:{width:390,height:844},userAgent:'Mozilla/5.0 (Linux; Android 15) AppleWebKit/537.36 Chrome/131.0 Mobile Safari/537.36 ResultForgeAndroid/1.0.2'});await q.goto(base+'role-portal.html?role=student');await q.fill('[name=studentName]','Switch QA');await q.fill('[name=fatherName]','Parent QA');await q.fill('[name=password]',cred.password);await q.click('#rpLoginForm button[type=submit]');await q.waitForSelector('#rpDashboard');await q.click('#rpAppNav [data-view=feeDetails]');await q.waitForSelector('[data-fee-type=regular]');await q.click('[data-fee-type=regular]');assert.match(await q.locator('[data-annual-fee]').innerText(),/6,200/);assert.equal(await q.locator('[data-annual-payment]').count(),2);assert.match(await q.locator('[data-annual-payment]').first().innerText(),/Late fee.*200/);
  const p=await open({viewport:{width:390,height:844},isMobile:true,hasTouch:true,userAgent:'Mozilla/5.0 (Linux; Android 15) AppleWebKit/537.36 Chrome/131.0 Mobile Safari/537.36 ResultForgeAndroid/1.0.2'});const errors=[];p.on('pageerror',e=>errors.push(e.message));p.on('dialog',x=>x.accept());await p.goto(base);await p.fill('#loginEmail',email);await p.fill('#loginPassword',pass);await p.click('#loginForm button[type=submit]');await p.waitForSelector('#rfAppHub');await p.getByText('Got it',{exact:true}).click({timeout:2000}).catch(()=>{});
  await p.locator('#rfAppBottom [data-group=fees]').click();await p.locator('[data-rf-route=navShowFeeManagerBtn]').click();await p.locator('#feeClassFolderGrid button').first().click();await p.locator('#feeClassSettings .rf-app-settings-toggle').click();await p.locator('#feeClassLateRuleBtn').waitFor({state:'visible'});await p.locator('#feeTableBody tr[data-student-id="'+sid+'"]').getByRole('button',{name:'Payment History'}).click();await p.waitForSelector('#ledgerPaymentForm');
  assert.match(await p.locator('[data-annual-balance]').innerText(),/6,200/);assert.equal(await p.locator('.ledger-month-card').count(),0);assert.equal(await p.locator('.ledger-original-payment').count(),2);assert.match(await p.locator('.ledger-original-payment').filter({hasText:'₹1,000'}).innerText(),/1,000/);await p.locator('[data-annual-late-panel] summary').click();assert(await p.locator('#ledgerLateFeeForm').isVisible());assert.equal(await p.locator('[data-move-allocation]').count(),0);await p.locator('[data-annual-late-panel] summary').click();
  await p.locator('[data-delete-cash-payment="'+group.id+'"]').click();await p.waitForFunction(()=>document.querySelector('[data-annual-balance]')?.textContent.includes('7,200'));assert.equal((await call(path)).years[0].annual_balance.total_due,7200);assert.equal((await call('money-report?from='+date+'&to='+date)).entries.length,0);assert.equal(await p.locator('.ledger-original-payment').count(),1);assert.equal(await p.locator('.ledger-month-card').count(),0);assert.deepEqual(errors,[]);
  console.log('PASS real mobile parent original grouped receipts and fine due, admin late charge edit, one group delete restores charge and due without changing previous payment');
 }finally{await browser.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
