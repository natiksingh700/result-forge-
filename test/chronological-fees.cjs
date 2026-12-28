'use strict';
const assert=require('node:assert/strict'),{randomUUID}=require('node:crypto'),{chromium}=require('playwright-core'),school=require('../school-data'),{sessionMonths}=require('../transport-billing');
assert.equal(process.env.RF_DISPOSABLE,'yes');
const base='http://127.0.0.1:'+(process.env.PORT||5091)+'/',ay=school.currentAcademicYear(),year=+ay.slice(0,4),months=sessionMonths(year),dec=months[8],date=dec+'-15';
assert(school.todayInIndia()>=date);
let token='';
async function call(path,method='GET',body,auth=token,status){const r=await fetch(base+'api/'+path,{method,headers:{Authorization:'Bearer '+auth,'Content-Type':'application/json'},body:body===undefined?undefined:JSON.stringify(body)});const j=await r.json();assert(status?r.status===status:r.ok,path+' '+r.status+' '+JSON.stringify(j));return j;}
(async()=>{
 const email=randomUUID()+'@example.invalid',pass=randomUUID(),sid=randomUUID(),auto=randomUUID(),specific=randomUUID(),partial=randomUUID(),browserStudent=randomUUID();
 await call('auth/signup','POST',{email,pass,inviteCode:process.env.SIGNUP_CODE});token=(await call('auth/login','POST',{email,pass})).token;
 await call('students','POST',{students:[[sid,'Chronological Legacy'],[auto,'Chronological Auto'],[specific,'Chronological Specific'],[partial,'Chronological Partial'],[browserStudent,'Chronological Browser']].map(([id,studentName])=>({id,studentName,fatherName:'Parent',classSection:'LKG',newAdmission:false,address:'North',usesTransport:true,feeAmount:12000}))});
 await call('transport-ledger/route-fee','PUT',{routeKey:'North',year,basis:'monthly',rate:1000,months:12});
 const pay=(amount,extra)=>({academicYear:ay,paymentDate:date,paymentTime:'00:00',amount,paymentMode:'UPI',requestId:randomUUID(),...extra});
 for(const ledger of ['fee-ledger','transport-ledger']){
  const path=ledger+'/'+sid,one=await call(path+'/payments','POST',pay(7000));assert.equal(Number(one.payment.amount),7000);assert.equal(one.payment.billing_month,null);
  const d=await call(path+'?compact=1'),plan=ledger==='fee-ledger'?d.years[0].late_fee_months:d.years[0].monthly_balances.months;
  assert.deepEqual(plan.map(m=>ledger==='fee-ledger'?m.regular_paid:m.paid),[1000,1000,1000,1000,1000,1000,1000,0,0,0,0,0]);
  assert.deepEqual(d.monthly_receipts.map(m=>[m.billing_month,m.amount]),months.slice(0,7).map(m=>[m,1000]));assert.equal(d.payments.length,1);assert(d.monthly_receipts.every(r=>r.payment_date===date&&r.original_amount===7000));
  const payload=pay(7000,{billingMonth:'auto'}),created=await call(ledger+'/'+auto+'/payments','POST',payload);assert.deepEqual(created.payments.map(m=>[m.billing_month,Number(m.amount)]),months.slice(0,7).map(m=>[m,1000]));assert.equal((await call(ledger+'/'+auto+'/payments','POST',payload)).skipped,true);
  const selected=await call(ledger+'/'+specific+'/payments','POST',pay(2000,{billingMonth:dec}));assert.deepEqual(selected.payments.map(m=>m.billing_month),[dec,months[9]]);
  await call(ledger+'/'+specific+'/payments','POST',pay(7000,{billingMonth:dec}),token,400);
  const small=await call(ledger+'/'+partial+'/payments','POST',pay(300,{billingMonth:'auto'}));assert.equal(small.payments.length,1);assert.equal(small.payment.billing_month,dec);
 }
 const reg=await call('transport-ledger/register?year='+year);assert.deepEqual(reg.students.find(s=>s.id===sid).monthly.months.map(m=>m.paid),[1000,1000,1000,1000,1000,1000,1000,0,0,0,0,0]);
 const cred=await call('portal-admin/credential','POST',{role:'student',memberId:sid,action:'issue'}),login=await call('portal/login','POST',{role:'student',studentName:'Chronological Legacy',fatherName:'Parent',password:cred.password},'');
 const f=await call('portal/fees','GET',undefined,login.token);assert.deepEqual(f.regularFees[0].late_fee_months.map(m=>m.regular_paid),[1000,1000,1000,1000,1000,1000,1000,0,0,0,0,0]);assert.deepEqual(f.transportMonths[0].months.map(m=>m.paid),[1000,1000,1000,1000,1000,1000,1000,0,0,0,0,0]);
 const oct=await call('money-report?feeMonth='+months[6]),nov=await call('money-report?feeMonth='+months[7]);assert.equal(oct.entries.filter(r=>r.student_id===sid).length,2);assert.equal(nov.entries.filter(r=>r.student_id===sid).length,0);
 const cash=await call('money-report?from='+date+'&to='+date);assert.equal(cash.entries.filter(r=>r.studentId===sid).reduce((n,r)=>n+Number(r.amount),0),14000);
 console.log('PASS legacy ₹7,000 in December fills April–October exactly in both ledgers, student, transport register, month report; actual receipts unchanged. Auto makes seven canonical receipts, explicit Dec stays Dec/Jan, excessive specific selection rejected, small payment stays Dec.');
 if(!process.env.CHROME)return;
 const browser=await chromium.launch({executablePath:process.env.CHROME,args:[...(await import('@sparticuz/chromium')).default.args,'--no-sandbox']});
 try{
 const c=await browser.newContext({viewport:{width:1366,height:900}});await c.route('**/*',r=>r.request().url().startsWith(base)?r.continue():r.abort());await c.addInitScript(()=>{window.print=()=>{}});const p=await c.newPage();p.setDefaultTimeout(15000);p.on('dialog',d=>d.accept());await p.goto(base);await p.fill('#loginEmail',email);await p.fill('#loginPassword',pass);await p.click('#loginForm [type=submit]');await p.waitForSelector('#newStudent');
 await p.click('#navFeeSectionBtn');await p.click('#navShowFeeManagerBtn');await p.click('#feeClassFolderGrid button');await p.locator('#feeTableBody tr[data-student-id="'+sid+'"]').getByRole('button',{name:'Payment History'}).click();await p.click('[data-year="'+ay+'"]');
 for(const m of months.slice(0,7))assert((await p.locator('[data-month="'+m.slice(5)+'"]').innerText()).includes('₹1,000'));
 await p.click('[data-month="10"]');assert((await p.locator('#feeLedgerView').innerText()).includes('Part of ₹7,000 receipt'));assert.equal(await p.locator('[data-receipt]').count(),1);await p.click('#ledgerBackMonths');await p.click('[data-month="11"]');assert.equal(await p.locator('[data-receipt]').count(),0);
 await p.click('#navAccountSectionBtn');await p.click('#navShowReportBtn');await p.click('#reportAdd');await p.selectOption('#reportPartyType','student');await p.waitForFunction(()=>reportStudent.options.length>1);await p.selectOption('#reportStudent',browserStudent);await p.fill('#reportForm [name=date]',date);await p.fill('#reportForm [name=time]','00:00');assert.equal(await p.inputValue('#reportForm [name=billingMonth]'),'auto');await p.fill('#reportForm [name=amount]','7000');
 const popup=p.waitForEvent('popup');await p.click('#reportForm button[type=submit]');const w=await popup;await w.waitForSelector('.receipt');assert.equal(await w.locator('.receipt').count(),7);await w.close();await p.bringToFront();await p.waitForSelector('#reportDialog',{state:'hidden'});
 const saved=await call('fee-ledger/'+browserStudent);assert.deepEqual(saved.payments.map(v=>v.billing_month).sort(),months.slice(0,7));
 console.log('PASS actual Admin October history, November no receipt, View Report Auto selection makes seven printable month receipts.');
 }finally{await browser.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
