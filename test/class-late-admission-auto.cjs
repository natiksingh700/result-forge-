'use strict';
const assert=require('node:assert/strict'),{randomUUID}=require('node:crypto'),{chromium}=require('playwright-core'),academic=require('../academic-session'),school=require('../school-data');
assert.equal(process.env.RF_DISPOSABLE,'yes');
const base='http://127.0.0.1:'+(process.env.PORT||5091)+'/',year=academic.yearForDate(),ay=academic.yearLabel(year),today=school.todayInIndia(),month=today.slice(0,7),apr=year+'-04',prior=require('../transport-billing').sessionMonths(year).filter(x=>x<month).at(-1);
async function call(path,method='GET',body,token='',expected){const r=await fetch(base+'api/'+path,{method,headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},body:body===undefined?undefined:JSON.stringify(body)});const j=await r.json();assert(expected?r.status===expected:r.ok,path+' '+r.status+' '+JSON.stringify(j));return j;}
async function account(){const email=randomUUID()+'@example.invalid',pass=randomUUID();await call('auth/signup','POST',{email,pass,inviteCode:process.env.SIGNUP_CODE});const {token}=await call('auth/login','POST',{email,pass});return {email,pass,api:(p,m,b,s)=>call(p,m,b,token,s)};}
(async()=>{
 const a=await account(),b=await account(),existing=randomUUID(),newId=randomUUID(),other=randomUUID(),recent=randomUUID(),manual=randomUUID();
 await a.api('school-records','PUT',{version:0,payload:{classes:['5TH','6TH'],cards:[],templates:{},fees:{'5TH':12000,'6TH':14000},admissionFees:{'5TH':3000,'6TH':2000}}});
 const pupil=(id,name,cls='5TH',isNew=false,date)=>({id,studentName:name,fatherName:'Parent '+name,classSection:cls,newAdmission:isNew,...(date?{admissionDate:date}:{})});
 await a.api('students','POST',{students:[pupil(existing,'Continuing'),pupil(other,'Other Class','6TH'),pupil(manual,'Manual Zero')]});
 await a.api('fee-ledger/'+manual+'/years/'+ay,'PATCH',{openingBalance:0});
 const bstate=await b.api('school-records');await b.api('school-records','PUT',{version:bstate.version,payload:{...bstate.payload,classes:['5TH'],cards:[],templates:{},fees:{'5TH':12000},admissionFees:{'5TH':3000}}});
 const bId=randomUUID();await b.api('students','POST',{students:[pupil(bId,'Other School')]});
 const browser=await chromium.launch({executablePath:process.env.CHROME,args:[...(await import('@sparticuz/chromium')).default.args,'--no-sandbox']});
 try{
 const ctx=await browser.newContext({viewport:{width:1366,height:900}});await ctx.route('**/*',r=>r.request().url().startsWith(base)?r.continue():r.abort());const p=await ctx.newPage();p.on('dialog',d=>d.accept());
 await p.goto(base);await p.fill('#loginEmail',a.email);await p.fill('#loginPassword',a.pass);await p.click('#loginForm button[type=submit]');await p.waitForSelector('#newStudent');await p.click('#navFeeSectionBtn');await p.click('#navShowFeeManagerBtn');await p.locator('#feeClassFolderGrid button').filter({hasText:/5th/i}).click();
 const row=p.locator('#feeTableBody tr[data-student-id="'+existing+'"]');await p.waitForFunction(id=>document.querySelector('tr[data-student-id="'+id+'"] [data-opening-balance]')?.textContent==='₹12,000',existing);
 // Existing class-wide copies from the old month-selector UI must not
 // override the new full-session rate. Preserve the specific November waiver.
 await a.api('fee-ledger/late-fee-rules','PUT',{year,classKey:'5TH',studentIds:[],effectiveMonth:prior,amount:200});
 await a.api('fee-ledger/late-fee-rules','PUT',{year,studentIds:[existing],effectiveMonth:prior,amount:50,monthOnly:true});
 await p.click('#feeClassLateRuleBtn');assert.equal(await p.locator('#rfLateFeeStart').count(),0);await p.fill('#rfLateFeeAmount','100');await p.click('#rfLateFeeForm button[type=submit]');await p.waitForFunction(()=>feeSaveStatus.textContent.includes('Late fee rule saved'));
 const rows=await a.api('students');await a.api('students','POST',{students:[...rows,pupil(newId,'New Admission','5TH',true,apr+'-01'),pupil(recent,'Today Admission','5TH',true,today)]});
 const sum=await a.api('fee-ledger/class-summary?year='+year),find=id=>sum.students.find(r=>r.student_id===id);
 assert.equal(+find(existing).opening_balance_total,12000);assert.equal(+find(newId).opening_balance_total,15000);const overdue=require('../transport-billing').sessionMonths(year).filter(x=>x<month).length;assert.equal(find(newId).late_fee,100*overdue);assert.equal(find(existing).late_fee,100*overdue-50);assert.equal(find(recent).late_fee,0);assert.equal(+find(manual).opening_balance_total,0);assert.equal(find(other).late_fee,undefined);
 assert.equal((await b.api('fee-ledger/class-summary?year='+year)).students.find(r=>r.student_id===bId).late_fee,undefined);
 assert.deepEqual(sum.classLateRules.filter(r=>r.class_key==='5TH').map(r=>[r.effective_month,r.amount]),[[apr,'100.00']]);assert.equal(find(existing).late_fee_months.find(m=>m.month===prior).rate,50);assert.equal(find(existing).late_fee_months.find(m=>m.month===month).rate,100);
 const ledger=await a.api('fee-ledger/'+newId);assert.equal(ledger.years[0].opening_balance,15000);assert.equal(ledger.years[0].admission_fee,3000);assert.equal(ledger.years[0].late_fee_months.length,12);assert(ledger.years[0].late_fee_months.every(m=>m.installment===1250));assert.equal(ledger.payments.length,0);
 const cred=await a.api('portal-admin/credential','POST',{role:'student',memberId:newId,action:'issue'});
 const mobile=await browser.newContext({viewport:{width:390,height:844},userAgent:'Mozilla/5.0 (Linux; Android 15) AppleWebKit/537.36 Chrome/131.0 Mobile Safari/537.36 ResultForgeAndroid/1.0.2'});await mobile.route('**/*',r=>r.request().url().startsWith(base)?r.continue():r.abort());const q=await mobile.newPage();await q.goto(base+'role-portal.html?role=student');await q.fill('[name=studentName]','New Admission');await q.fill('[name=fatherName]','Parent New Admission');await q.fill('[name=password]',cred.password);await q.click('#rpLoginForm button[type=submit]');await q.waitForSelector('#rpDashboard');await q.click('#rpAppNav [data-view=feeDetails]');await q.waitForSelector('[data-fee-type=regular]');await q.fill('#rpRegularCalendar',month);await q.dispatchEvent('#rpRegularCalendar','change');const text=await q.locator('#rpFeeHistory').innerText();assert(!text.includes('Session opening balance')&&!text.includes('Yearly fee')&&text.includes('regular fee: ₹1,250')&&text.includes('DUE ₹1,250'),text);
 const backup=await a.api('school-backup');assert.equal(backup.archive.data.regular_class_late_fee_rules.length,1);assert.deepEqual((await a.api('school-restore','POST',backup)).conflicts,[]);
 console.log('PASS class common late fee UI and inherited rule for future students; new admission opening ₹15,000 and monthly ₹1,250, continuing ₹12,000, recent admission no historical late fee, manual zero protected, mobile, tenant isolation and backup');
 }finally{await browser.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
