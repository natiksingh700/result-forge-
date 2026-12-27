'use strict';
const assert=require('node:assert/strict'),{randomUUID}=require('node:crypto'),{Pool}=require('pg'),{chromium}=require('playwright-core'),school=require('../school-data'),academic=require('../academic-session');
assert.equal(process.env.RF_DISPOSABLE,'yes');
const origin='http://127.0.0.1:'+(process.env.PORT||5091)+'/',start=academic.yearForDate(),year=academic.yearLabel(start),old=academic.yearLabel(start-1),today=school.todayInIndia();
async function call(path,method='GET',body,token='',expected){const r=await fetch(origin+'api/'+path,{method,headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},body:body===undefined?undefined:JSON.stringify(body)});const j=await r.json();assert(expected?r.status===expected:r.ok,path+' '+r.status+' '+JSON.stringify(j));return j;}
async function account(){const email=randomUUID()+'@example.invalid',pass=randomUUID();await call('auth/signup','POST',{email,pass,inviteCode:process.env.SIGNUP_CODE});const {token}=await call('auth/login','POST',{email,pass});return {email,pass,token,api:(p,m,b,s)=>call(p,m,b,token,s)};}
const pay=(amount,extra={})=>({academicYear:year,paymentDate:today,paymentTime:'00:00',paymentMode:'Cash',requestId:randomUUID(),amount,...extra});
(async()=>{
 const a=await account(),b=await account(),one=randomUUID(),two=randomUUID(),newId=randomUUID(),other=randomUUID();
 await a.api('students','POST',{students:[{id:one,studentName:'Opening QA One',fatherName:'Parent',classSection:'5TH',newAdmission:false},{id:two,studentName:'Opening QA Two',fatherName:'Parent Two',classSection:'5TH',newAdmission:false},{id:newId,studentName:'New Admission QA',fatherName:'New Parent',classSection:'5TH',newAdmission:true,admissionDate:today}]});
 await b.api('students','POST',{students:[{id:other,studentName:'Other School',fatherName:'Other',classSection:'5TH'}]});
 const db=new Pool({connectionString:process.env.DATABASE_URL,ssl:false});try{
  await db.query('INSERT INTO student_session_history(user_email,student_id,start_year,class_section,base_fee) VALUES($1,$2,$3,$4,$5)',[a.email,one,start-1,'4TH',10000]);
 }finally{await db.end();}
 assert((await a.api('fee-ledger/'+one)).years.some(y=>y.academic_year===old&&y.automatic));
 await a.api('fee-ledger/'+one+'/years/'+old,'PATCH',{openingBalance:3500.25});assert.equal(+(await a.api('fee-ledger/'+one)).years.find(y=>y.academic_year===old).opening_balance,3500.25);
 await a.api('fee-ledger/'+two+'/years/'+start+'-'+String(start+1).slice(-2),'PATCH',{openingBalance:1000});await a.api('fee-ledger/'+two+'/years/'+year,'PATCH',{openingBalance:1250});
 assert.equal((await a.api('fee-ledger/'+two)).years.filter(y=>y.academic_year.startsWith(String(start))).length,1);
 await a.api('fee-ledger/'+newId+'/years/'+old,'PATCH',{openingBalance:2},400);await b.api('fee-ledger/'+one+'/years/'+year,'PATCH',{openingBalance:99},404);
 await a.api('fee-ledger/'+one+'/years/'+year,'PATCH',{openingBalance:null},400);
 await a.api('fee-ledger/'+one+'/payments','POST',pay(300));
 const exam=(id,y,amounts,status)=>a.api('extra-fees/exam/'+id+'/amounts','PUT',{academicYear:y,amounts},status);
 await exam(one,year,[{examTerm:'half-yearly',amount:1000},{examTerm:'yearly',amount:2000}]);await exam(one,year,[{examTerm:'half-yearly',amount:900},{examTerm:'yearly',amount:'bad'}],400);
 const register=async y=>(await a.api('extra-fees/exam/register?year='+y)).students;
 assert.equal((await register(start)).find(x=>x.id===one).terms['half-yearly'].amount,1000);
 assert((await register(start-1)).some(x=>x.id===two));assert(!(await register(start-1)).some(x=>x.id===newId));await exam(newId,old,[{examTerm:'yearly',amount:1}],400);
 await a.api('extra-fees/exam/'+one+'/payments','POST',pay(400,{examTerm:'half-yearly'}));await a.api('extra-fees/exam/'+one+'/payments','POST',pay(2000,{examTerm:'yearly'}));
 const cred=await a.api('portal-admin/credential','POST',{role:'student',memberId:one,action:'issue'});
 const pupil=await call('portal/login','POST',{role:'student',studentName:'Opening QA One',fatherName:'Parent',password:cred.password});
 const fees=async()=>call('portal/fees','GET',undefined,pupil.token);
 assert.equal(+(await fees()).examFees.find(x=>x.exam_term==='half-yearly').due,600);assert.equal(+(await fees()).examFees.find(x=>x.exam_term==='yearly').due,0);
 assert.deepEqual((await b.api('extra-fees/exam/register?year='+start)).students.find(x=>x.id===other).terms['half-yearly'],{paid:0,amount:null});
 console.log('PASS automatic historical and short/full current opening years, admission and school ownership, atomic exam terms and exact pupil due');
 const browser=await chromium.launch({executablePath:process.env.CHROME,args:[...(await import('@sparticuz/chromium')).default.args,'--no-sandbox']});
 try{
 const ctx=await browser.newContext({viewport:{width:1366,height:900}});await ctx.route('**/*',r=>r.request().url().startsWith(origin)?r.continue():r.abort());const p=await ctx.newPage();p.setDefaultTimeout(15000);const errors=[];p.on('pageerror',e=>errors.push(e.message));await p.goto(origin);await p.fill('#loginEmail',a.email);await p.fill('#loginPassword',a.pass);await p.click('#loginForm button[type=submit]');await p.waitForSelector('#newStudent');
 await p.click('#navFeeSectionBtn');await p.click('#navShowFeeManagerBtn');await p.locator('#feeClassFolderGrid .fee-folder-card').filter({hasText:'Class: 5TH'}).click();await p.waitForSelector('[data-edit-class-opening]');
 async function edit(id,value){await p.locator('[data-edit-class-opening="'+id+'"]').click();await p.fill('#rfOpeningBalanceInput',value);await p.click('#rfOpeningBalanceForm button[type=submit]');await p.waitForSelector('#rfOpeningBalanceDialog',{state:'detached'});}
 await edit(one,'12,000');await edit(two,'4,500.25');
 await p.waitForFunction(([a,b])=>document.querySelector('tr[data-student-id="'+a+'"] [data-opening-balance]').textContent.includes('12,000')&&document.querySelector('tr[data-student-id="'+b+'"] [data-opening-balance]').textContent.includes('4,500.25'),[one,two]);
 const totals=(await a.api('fee-ledger/class-summary?year='+start)).students;assert.equal(+totals.find(s=>s.student_id===one).opening_balance_total,12000);assert.equal(+totals.find(s=>s.student_id===one).payments_total,300);
 await p.locator('tr[data-student-id="'+one+'"] button').filter({hasText:'Payment History'}).click();await p.waitForSelector('[data-edit-opening="'+old+'"]');await p.click('[data-edit-opening="'+old+'"]');await p.fill('#rfOpeningBalanceInput','3800');await p.click('#rfOpeningBalanceForm button[type=submit]');await p.waitForFunction(()=>feeLedgerView.textContent.includes('Opening balance saved'));assert.equal(+(await a.api('fee-ledger/'+one)).years.find(y=>y.academic_year===old).opening_balance,3800);
 await p.click('#ledgerBackClass');await p.click('#navShowExamBtn');await p.waitForSelector('[data-extra-student="'+one+'"]');assert((await p.locator('[data-extra-student="'+one+'"] .rf-fee-due-pulse').innerText()).includes('600'));
 await p.selectOption('#extraFeeYear',old);await p.waitForSelector('[data-extra-student="'+two+'"]');await p.locator('[data-extra-student="'+two+'"] button').click();await p.fill('#extraHalfAmount','1,250');await p.fill('#extraYearAmount','2,500');await p.click('#extraSaveAmounts');await p.waitForFunction(()=>extraFeeDetailStatus.textContent.includes('Term fees saved'));assert.equal((await register(start-1)).find(x=>x.id===two).terms.yearly.amount,2500);
 await p.selectOption('#extraFeeYear',year);await p.waitForSelector('[data-extra-student="'+one+'"]');await p.locator('[data-extra-student="'+one+'"] button').click();assert((await p.locator('#extraExamStudentDue').innerText()).includes('DUE ₹600'));
 const parent=await browser.newContext({viewport:{width:390,height:844},userAgent:'Mozilla/5.0 (Linux; Android 15) AppleWebKit/537.36 Chrome/131.0 Mobile Safari/537.36 ResultForgeAndroid/1.0'});await parent.route('**/*',r=>r.request().url().startsWith(origin)?r.continue():r.abort());const q=await parent.newPage();await q.goto(origin+'role-portal.html?role=student');await q.fill('[name=studentName]','Opening QA One');await q.fill('[name=fatherName]','Parent');await q.fill('[name=password]',cred.password);await q.click('#rpLoginForm button[type=submit]');await q.waitForSelector('#rpDashboard');await q.click('#rpAppNav [data-view=feeDetails]');await q.waitForSelector('[data-fee-type=exam]');await q.click('[data-fee-type=exam]');assert((await q.locator('#rpFeeHistory .rf-fee-due-pulse').innerText()).includes('600'));
 await a.api('extra-fees/exam/'+one+'/payments','POST',pay(600,{examTerm:'half-yearly'}));await q.click('#rpFeeRefresh');await q.waitForFunction(()=>rpFeeHistory.querySelectorAll('.rf-fee-due-pulse').length===0);await p.evaluate(()=>window.refreshExtraFeeRegister('exam'));await p.waitForFunction(()=>extraExamStudentDue.querySelectorAll('.rf-fee-due-pulse').length===0);
 assert.deepEqual(errors,[]);console.log('PASS desktop save for multiple students and historical ledger, exam session and comma amounts, Admin and Android parent due clears when paid in full');
 }finally{await browser.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
