'use strict';
const assert=require('node:assert/strict'),{randomUUID}=require('node:crypto'),{chromium}=require('playwright-core'),school=require('../school-data'),academic=require('../academic-session');
assert.equal(process.env.RF_DISPOSABLE,'yes');
const base='http://127.0.0.1:'+(process.env.PORT||5091)+'/',year=academic.yearForDate(),ay=academic.yearLabel(year),today=school.todayInIndia(),month=today.slice(0,7),m=month.slice(5),apr=year+'-04',priorMonth=require('../transport-billing').sessionMonths(year).filter(x=>x<month).at(-1),pm=priorMonth.slice(5);
async function call(path,method='GET',body,token='',expected){const r=await fetch(base+'api/'+path,{method,headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},body:body===undefined?undefined:JSON.stringify(body)});const j=await r.json();assert(expected?r.status===expected:r.ok,path+' '+r.status+' '+JSON.stringify(j));return j;}
async function account(){const email=randomUUID()+'@example.invalid',pass=randomUUID();await call('auth/signup','POST',{email,pass,inviteCode:process.env.SIGNUP_CODE});const {token}=await call('auth/login','POST',{email,pass});return {email,pass,api:(p,m,b,s)=>call(p,m,b,token,s)};}
(async()=>{
 const a=await account(),b=await account(),sid=randomUUID(),other=randomUUID();
 await a.api('students','POST',{students:[{id:sid,studentName:'Late Student',fatherName:'Parent',classSection:'5TH',newAdmission:false,feeAmount:12000},{id:other,studentName:'Other Student',fatherName:'Other',classSection:'5TH',newAdmission:false,feeAmount:12000}]});
 const rule={studentIds:[sid],year,effectiveMonth:priorMonth,dueDay:31,amount:100};
 await b.api('fee-ledger/late-fee-rules','PUT',rule,404);
 const browser=await chromium.launch({executablePath:process.env.CHROME,args:[...(await import('@sparticuz/chromium')).default.args,'--no-sandbox']});
 try{
 const ctx=await browser.newContext({viewport:{width:1366,height:900}});await ctx.route('**/*',r=>r.request().url().startsWith(base)?r.continue():r.abort());const p=await ctx.newPage();p.on('dialog',d=>d.accept());p.on('pageerror',e=>console.log('PAGE ERROR',e.message));
 await p.goto(base);await p.fill('#loginEmail',a.email);await p.fill('#loginPassword',a.pass);await p.click('#loginForm button[type=submit]');await p.waitForSelector('#newStudent');await p.click('#navFeeSectionBtn');await p.click('#navShowFeeManagerBtn');
 await p.locator('#feeClassFolderGrid button').filter({hasText:/5th/i}).click();const tr=p.locator('#feeTableBody tr[data-student-id="'+sid+'"]');
 assert.equal(await tr.locator('[data-edit-late-fee]').count(),0);await tr.getByRole('button',{name:'Payment History'}).click();await p.click('[data-year="'+ay+'"]');await p.click('[data-month="'+pm+'"]');await p.fill('#ledgerLateRate','100');await p.selectOption('#ledgerLateScope','forward');await p.click('#ledgerLateFeeForm button[type=submit]');await p.waitForFunction(()=>document.querySelector('[data-month-late-card]').textContent.includes('Late fee ₹100'));await p.click('#ledgerBackMonths');await p.click('#ledgerBackYears');await p.click('#ledgerBackClass');
 const row=async()=>(await a.api('fee-ledger/class-summary?year='+year)).students.find(x=>x.student_id===sid);
 assert.equal((await row()).late_fee,100);assert.equal(await tr.locator('[data-total-fee]').innerText(),'₹12,100');
 assert.equal((await a.api('fee-ledger/class-summary?year='+year)).students.find(x=>x.student_id===other).late_fee,undefined);
 await tr.getByRole('button',{name:'Payment History'}).click();await p.click('[data-year="'+ay+'"]');await p.click('[data-month="'+pm+'"]');assert((await p.locator('#feeLedgerView').innerText()).includes('Late fee added'));assert((await p.locator('#feeLedgerView').innerText()).includes('₹100'));
 const cred=await a.api('portal-admin/credential','POST',{role:'student',memberId:sid,action:'issue'});
 const mobile=await browser.newContext({viewport:{width:390,height:844},userAgent:'Mozilla/5.0 (Linux; Android 15) AppleWebKit/537.36 Chrome/131.0 Mobile Safari/537.36 ResultForgeAndroid/1.0'});await mobile.route('**/*',r=>r.request().url().startsWith(base)?r.continue():r.abort());const q=await mobile.newPage();await q.goto(base+'role-portal.html?role=student');await q.fill('[name=studentName]','Late Student');await q.fill('[name=fatherName]','Parent');await q.fill('[name=password]',cred.password);await q.click('#rpLoginForm button[type=submit]');await q.waitForSelector('#rpDashboard');await q.click('#rpAppNav [data-view=feeDetails]');await q.waitForSelector('[data-fee-type=regular]');
 assert((await q.locator('#rpFeeHistory').innerText()).includes('Monthly regular fee: ₹1,000'));assert(!(await q.locator('#rpFeeHistory').innerText()).includes('₹12,100'));
 await q.fill('#rpRegularCalendar',priorMonth);await q.dispatchEvent('#rpRegularCalendar','change');assert((await q.locator('#rpFeeHistory').innerText()).includes('late fee: ₹100'));
 const pay=(amount,paymentComponent='regular',paymentDate=today)=>({academicYear:ay,paymentDate,paymentTime:'00:00',paymentMode:'Cash',amount,paymentComponent,requestId:randomUUID()});
 await a.api('fee-ledger/'+sid+'/payments','POST',pay(1000),400);
 const part=await a.api('fee-ledger/'+sid+'/payments','POST',pay(50,'late_fee'));
 await a.api('fee-ledger/'+sid+'/payments','POST',pay(1000),400);
 const remainder=await a.api('fee-ledger/'+sid+'/payments','POST',pay(50,'late_fee'));
 const main=await a.api('fee-ledger/'+sid+'/payments','POST',pay(1000));
 assert.equal(main.payment.payment_component,'regular');
 const after=await row();assert.equal(+after.payments_total,1000);assert.equal(+after.late_payment_total,100);assert.equal(after.late_fee_due,0);assert.equal(after.late_fee,100);
 await q.click('#rpFeeRefresh');await q.waitForFunction(()=>rpFeeHistory.textContent.includes('Late paid: ₹100')&&rpFeeHistory.textContent.includes('DUE ₹1,000'));await q.fill('#rpRegularCalendar',month);await q.dispatchEvent('#rpRegularCalendar','change');assert((await q.locator('#rpFeeHistory').innerText()).includes('Regular paid: ₹1,000'));await q.fill('#rpRegularCalendar',priorMonth);await q.dispatchEvent('#rpRegularCalendar','change');
 const report=await a.api('money-report');assert.equal(report.entries.filter(x=>x.purpose==='Late fee').reduce((n,x)=>n+Number(x.amount),0),100);
 await a.api('fee-ledger/'+sid+'/payments/'+part.payment.id,'DELETE');
 assert.equal((await row()).late_fee_due,50);
 await a.api('fee-ledger/'+sid+'/payments','POST',pay(1000),400);
 for(const receipt of [remainder,main])await a.api('fee-ledger/'+sid+'/payments/'+receipt.payment.id,'DELETE');
 const beforeCutoff=await a.api('fee-ledger/'+sid+'/payments','POST',pay(12000,'regular',apr+'-01'));
 await q.click('#rpFeeRefresh');await q.waitForFunction(()=>rpFeeHistory.textContent.includes('Monthly late fee: ₹0')&&rpFeeHistory.textContent.includes('Regular paid: ₹1,000'));assert.equal((await row()).late_fee,0);
 await a.api('fee-ledger/'+sid+'/payments/'+beforeCutoff.payment.id,'DELETE');assert.equal((await row()).late_fee,100);
 await q.click('#rpFeeRefresh');await q.waitForFunction(()=>rpFeeHistory.textContent.includes('DUE ₹1,100'));
 const backup=await a.api('school-backup');assert.equal(backup.archive.data.regular_late_fee_rules.length,1);assert.deepEqual((await a.api('school-restore','POST',backup)).conflicts,[]);
 console.log('PASS month-end late fee UI, regular submission blocked till separate late receipts fully paid, regular paid stays ₹1000, late paid ₹100, deletion re-locks, timely historical payment and student Android sync, report and backup');
 }finally{await browser.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
