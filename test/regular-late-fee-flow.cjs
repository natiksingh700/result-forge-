'use strict';
const assert=require('node:assert/strict'),{randomUUID}=require('node:crypto'),{chromium}=require('playwright-core'),school=require('../school-data'),academic=require('../academic-session');
assert.equal(process.env.RF_DISPOSABLE,'yes');
const base='http://127.0.0.1:'+(process.env.PORT||5091)+'/',year=academic.yearForDate(),ay=academic.yearLabel(year),today=school.todayInIndia(),month=today.slice(0,7),m=month.slice(5),apr=year+'-04';
async function call(path,method='GET',body,token='',expected){const r=await fetch(base+'api/'+path,{method,headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},body:body===undefined?undefined:JSON.stringify(body)});const j=await r.json();assert(expected?r.status===expected:r.ok,path+' '+r.status+' '+JSON.stringify(j));return j;}
async function account(){const email=randomUUID()+'@example.invalid',pass=randomUUID();await call('auth/signup','POST',{email,pass,inviteCode:process.env.SIGNUP_CODE});const {token}=await call('auth/login','POST',{email,pass});return {email,pass,api:(p,m,b,s)=>call(p,m,b,token,s)};}
(async()=>{
 const a=await account(),b=await account(),sid=randomUUID(),other=randomUUID();
 await a.api('students','POST',{students:[{id:sid,studentName:'Late Student',fatherName:'Parent',classSection:'5TH',newAdmission:false,feeAmount:12000},{id:other,studentName:'Other Student',fatherName:'Other',classSection:'5TH',newAdmission:false,feeAmount:12000}]});
 const rule={studentIds:[sid],year,effectiveMonth:month,dueDay:1,amount:100};
 await b.api('fee-ledger/late-fee-rules','PUT',rule,404);
 const browser=await chromium.launch({executablePath:process.env.CHROME,args:[...(await import('@sparticuz/chromium')).default.args,'--no-sandbox']});
 try{
 const ctx=await browser.newContext({viewport:{width:1366,height:900}});await ctx.route('**/*',r=>r.request().url().startsWith(base)?r.continue():r.abort());const p=await ctx.newPage();p.on('dialog',d=>d.accept());p.on('pageerror',e=>console.log('PAGE ERROR',e.message));
 await p.goto(base);await p.fill('#loginEmail',a.email);await p.fill('#loginPassword',a.pass);await p.click('#loginForm button[type=submit]');await p.waitForSelector('#newStudent');await p.click('#navFeeSectionBtn');await p.click('#navShowFeeManagerBtn');
 await p.locator('#feeClassFolderGrid button').filter({hasText:/5th/i}).click();const tr=p.locator('#feeTableBody tr[data-student-id="'+sid+'"]');
 await tr.locator('[data-edit-late-fee]').click();await p.fill('#rfLateFeeAmount','100');await p.fill('#rfLateFeeDay','1');await p.click('#rfLateFeeForm button[type=submit]');await p.waitForFunction(()=>document.getElementById('feeSaveStatus').textContent.includes('Late fee rule saved'));
 const row=async()=>(await a.api('fee-ledger/class-summary?year='+year)).students.find(x=>x.student_id===sid);
 assert.equal((await row()).late_fee,100);assert.equal(await tr.locator('[data-total-fee]').innerText(),'₹12,100');
 assert.equal((await a.api('fee-ledger/class-summary?year='+year)).students.find(x=>x.student_id===other).late_fee,undefined);
 await tr.getByRole('button',{name:'Payment History'}).click();await p.click('[data-year="'+ay+'"]');await p.click('[data-month="'+m+'"]');assert((await p.locator('#feeLedgerView').innerText()).includes('Late fee added'));assert((await p.locator('#feeLedgerView').innerText()).includes('₹100'));
 const cred=await a.api('portal-admin/credential','POST',{role:'student',memberId:sid,action:'issue'});
 const mobile=await browser.newContext({viewport:{width:390,height:844},userAgent:'Mozilla/5.0 (Linux; Android 15) AppleWebKit/537.36 Chrome/131.0 Mobile Safari/537.36 ResultForgeAndroid/1.0'});await mobile.route('**/*',r=>r.request().url().startsWith(base)?r.continue():r.abort());const q=await mobile.newPage();await q.goto(base+'role-portal.html?role=student');await q.fill('[name=studentName]','Late Student');await q.fill('[name=fatherName]','Parent');await q.fill('[name=password]',cred.password);await q.click('#rpLoginForm button[type=submit]');await q.waitForSelector('#rpDashboard');await q.click('#rpAppNav [data-view=feeDetails]');await q.waitForSelector('[data-fee-type=regular]');
 assert((await q.locator('#rpFeeHistory').innerText()).includes('Yearly fee: ₹12,100'));assert((await q.locator('#rpFeeHistory').innerText()).includes('Late fee included: ₹100'));
 await q.fill('#rpRegularCalendar',month);await q.dispatchEvent('#rpRegularCalendar','change');assert((await q.locator('#rpFeeHistory').innerText()).includes('late fee: ₹100'));
 const beforeCutoff=await a.api('fee-ledger/'+sid+'/payments','POST',{academicYear:ay,paymentDate:apr+'-01',paymentTime:'00:00',paymentMode:'Cash',amount:12000,requestId:randomUUID()});
 await q.click('#rpFeeRefresh');await q.waitForFunction(()=>rpFeeHistory.textContent.includes('Yearly fee: ₹12,000')&&rpFeeHistory.textContent.includes('Paid: ₹12,000'));assert.equal((await row()).late_fee,0);
 await a.api('fee-ledger/'+sid+'/payments/'+beforeCutoff.payment.id,'DELETE');assert.equal((await row()).late_fee,100);
 await q.click('#rpFeeRefresh');await q.waitForFunction(()=>rpFeeHistory.textContent.includes('Yearly fee: ₹12,100'));
 const backup=await a.api('school-backup');assert.equal(backup.archive.data.regular_late_fee_rules.length,1);assert.deepEqual((await a.api('school-restore','POST',backup)).conflicts,[]);
 console.log('PASS regular fee late rule UI, expiry ₹12,100, actual history/student Android sync, timely payment and deletion recalculate, tenant isolation, backup');
 }finally{await browser.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
