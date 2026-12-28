'use strict';
const assert=require('node:assert/strict'),{randomUUID}=require('node:crypto'),{Pool}=require('pg'),school=require('../school-data'),academic=require('../academic-session');
assert.equal(process.env.RF_DISPOSABLE,'yes');
assert.match(process.env.DATABASE_URL,/127\.0\.0\.1/);
const base='http://127.0.0.1:'+(process.env.PORT||5103)+'/api/',today=school.todayInIndia(),year=academic.yearForDate(),ay=academic.yearLabel(year);
async function account(){const email=randomUUID()+'@example.invalid',pass=randomUUID();let token;
 async function api(path,method='GET',body,status,auth=token){const r=await fetch(base+path,{method,headers:{Authorization:'Bearer '+auth,'Content-Type':'application/json'},body:body===undefined?undefined:JSON.stringify(body)});const j=await r.json();assert(status?r.status===status:r.ok,path+' '+r.status+' '+JSON.stringify(j));return j;}
 await api('auth/signup','POST',{email,pass,inviteCode:process.env.SIGNUP_CODE});token=(await api('auth/login','POST',{email,pass})).token;return{api,email,pass};}
(async()=>{
 const a=await account(),b=await account(),db=new Pool({connectionString:process.env.DATABASE_URL,ssl:false});
 const a1=randomUUID(),a2=randomUUID(),a3=randomUUID(),b1=randomUUID();
 try{
 // Synthetic fixtures simulate pre-existing duplicate records, not new data in a real school.
 for(const [email,id,name,mother,admission] of [[a.email,a1,'Test Pupil','Test Mother','D1'],[a.email,a2,' TEST  PUPIL ','Test Mother','D2'],[a.email,a3,'Test Pupil','Different Mother','D3'],[b.email,b1,'Test Pupil','Test Mother','B1']]){
  await db.query('INSERT INTO students(id,user_email,"studentName","classSection","fatherName","motherName",subjects,"resultData") VALUES($1,$2,$3,$4,$5,$6,$7,$8)',[id,email,name,'LKG','Test Parent',mother,'[]',JSON.stringify({admitCardNo:admission})]);
  await db.query('INSERT INTO student_session_profiles(user_email,student_id,start_year) VALUES($1,$2,$3)',[email,id,year]);
 }
 await db.query('INSERT INTO fee_ledger_years(user_email,student_id,academic_year,opening_balance) VALUES($1,$2,$3,1000),($1,$4,$3,2000)',[a.email,a1,ay,a2]);
 await a.api('fee-ledger/'+a2+'/payments','POST',{requestId:randomUUID(),amount:500,paymentDate:today,paymentTime:'12:00',paymentMode:'Cash'});
 const before=await db.query('SELECT id,student_id,amount,receipt_no FROM fee_ledger_payments WHERE user_email=$1 ORDER BY id',[a.email]);
 const groups=(await a.api('students/duplicates')).groups;assert.equal(groups.length,1);assert.deepEqual(groups[0].map(r=>r.id).sort(),[a1,a2].sort());
 assert.equal((await b.api('students/duplicates')).groups.length,0);
 const p=await a.api('students/duplicates/preview','POST',{targetId:a1,sourceId:a2});assert(p.conflicts.some(c=>c.includes('School opening balance conflict')));assert.equal(p.counts.fee_ledger_payments,1);assert.equal(p.totals.fee_ledger_payments.duplicate,500);
 await a.api('students/duplicates/preview','POST',{targetId:a1,sourceId:a3},409);await a.api('students/duplicates/preview','POST',{targetId:a1,sourceId:b1},404);await a.api('students/duplicates','GET',undefined,401,'');
 assert.deepEqual((await db.query('SELECT id,student_id,amount,receipt_no FROM fee_ledger_payments WHERE user_email=$1 ORDER BY id',[a.email])).rows,before.rows);
 assert.equal((await db.query('SELECT count(*)::int AS n FROM students WHERE user_email=$1',[a.email])).rows[0].n,3);
 await a.api('students/duplicates/merge','POST',{targetId:a1,sourceId:a2,confirmation:p.confirmation,confirm:true},409);
 // Change only disposable fixture configuration to a nonconflicting opening.
 await db.query('UPDATE fee_ledger_years SET opening_balance=1000 WHERE user_email=$1 AND student_id=$2',[a.email,a2]);
 await a.api('students/duplicates/merge','POST',{targetId:a1,sourceId:a2,confirmation:p.confirmation,confirm:true},409);
 let review=await a.api('students/duplicates/preview','POST',{targetId:a1,sourceId:a2});assert.deepEqual(review.conflicts,[]);
 await a.api('students/duplicates/merge','POST',{targetId:a1,sourceId:a2,confirmation:review.confirmation,confirm:false},409);
 const preMerge=await a.api('school-backup');
 const original=(await db.query('SELECT id,student_id,amount,receipt_no,voucher_data,student_snapshot FROM fee_ledger_payments WHERE user_email=$1',[a.email])).rows[0];
 const auditCount=(await db.query('SELECT count(*)::int AS n FROM audit_events WHERE user_email=$1 AND student_id=$2',[a.email,a2])).rows[0].n;

 if(process.env.CHROME){const {chromium}=require('playwright-core');const browser=await chromium.launch({executablePath:process.env.CHROME,args:['--no-sandbox','--disable-gpu','--single-process']});
 try{const page=await browser.newPage({viewport:{width:1280,height:900}});await page.route('**/*',r=>r.request().url().startsWith(base.replace('/api/','/'))?r.continue():r.abort());
 page.on('pageerror',e=>console.log('PAGE ERROR:',e.message));page.on('response',r=>{if(r.url().includes('duplicate')||r.url().includes('student-merge'))console.log('NET',r.status(),r.url());});
 await page.goto(base.replace('/api/','/'));await page.fill('#loginEmail',a.email);await page.fill('#loginPassword',a.pass);await page.click('#loginForm [type=submit]');await page.waitForSelector('#newStudent');
 await page.click('#rfReviewDuplicates');await page.waitForSelector('#rfDuplicateDialog select',{timeout:8000}).catch(async e=>{console.log('DEBUG',await page.evaluate(()=>({dialog:document.getElementById('rfDuplicateDialog')?.textContent,button:document.getElementById('rfReviewDuplicates')?.outerHTML,script:[...document.scripts].map(s=>s.src).filter(s=>s.includes('student-merge')),token:!!sessionStorage.getItem('authToken')})));throw e;});
 await page.locator('#rfDuplicateDialog select').nth(0).selectOption(a1);await page.locator('#rfDuplicateDialog select').nth(1).selectOption(a2);await page.locator('#rfDuplicateContent .btn-primary').first().click();
 await page.waitForFunction(()=>document.getElementById('rfDuplicateContent')?.textContent.includes('No student data'));
 await page.getByRole('button',{name:'Confirm merge'}).waitFor();
 console.log('PASS desktop duplicate review dialog, linked counts, confirmation control');
 page.on('dialog',d=>d.accept());await page.getByRole('button',{name:'Confirm merge'}).click();await page.waitForFunction(()=>document.getElementById('rfDuplicateContent')?.textContent.includes('merged')||document.getElementById('rfDuplicateContent')?.textContent.includes('merge completed'));
 }finally{await browser.close();}
 }else{const r=await a.api('students/duplicates/merge','POST',{targetId:a1,sourceId:a2,confirmation:review.confirmation,confirm:true});assert(r.merged);}
 const after=(await db.query('SELECT id,student_id,amount,receipt_no,voucher_data,student_snapshot FROM fee_ledger_payments WHERE user_email=$1',[a.email])).rows[0];
 assert.deepEqual(after,{...original,student_id:a1});
 assert.equal((await db.query('SELECT count(*)::int AS n FROM students WHERE user_email=$1',[a.email])).rows[0].n,2);
 assert.equal((await db.query('SELECT count(*)::int AS n FROM audit_events WHERE user_email=$1 AND student_id=$2',[a.email,a2])).rows[0].n,auditCount);
 assert((await a.api('audit-events?studentId='+a1)).events.some(r=>r.original_student_id===a2&&r.student_id===a1));
 assert.equal((await db.query('SELECT count(*)::int AS n FROM rf_student_merges WHERE user_email=$1 AND source_id=$2 AND target_id=$3',[a.email,a2,a1])).rows[0].n,1);
 assert.equal((await a.api('students/duplicates')).groups.length,0);
 await a.api('school-restore','POST',preMerge,400);const postMerge=await a.api('school-backup');await a.api('school-restore','POST',postMerge);
 console.log('PASS explicit merge, stale-review rejection, conflicting-opening rejection, preserved receipt snapshot/id/amount, audit alias, source archive and old backup safe block');
 console.log('PASS duplicate grouping, father/mother and school isolation, fee conflict and read-only preview');
 }finally{await db.end();}
})().catch(e=>{console.error(e);process.exitCode=1;});
