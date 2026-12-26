'use strict';
const assert=require('node:assert/strict'),{randomUUID}=require('node:crypto'),academic=require('../academic-session'),school=require('../school-data'),{Pool}=require('pg');
assert.equal(process.env.RF_DISPOSABLE,'yes');assert.equal(new URL(process.env.DATABASE_URL).hostname,'127.0.0.1');
const base='http://127.0.0.1:'+(process.env.PORT||5091)+'/',now=academic.yearForDate(),prior=now-1,oldYear=academic.yearLabel(prior),today=school.todayInIndia();
async function account(){let token='';const email=randomUUID()+'@example.invalid',pass=randomUUID();async function api(path,method='GET',body,status){const r=await fetch(base+'api/'+path,{method,headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},body:JSON.stringify(body)});const j=await r.json();assert(status?r.status===status:r.ok,[path,r.status,j.error].join(' '));return j;}await api('auth/signup','POST',{email,pass,inviteCode:process.env.SIGNUP_CODE});token=(await api('auth/login','POST',{email,pass})).token;return{api,email,pass};}
(async()=>{
 const a=await account(),id=randomUUID(),known=randomUUID(),st={id,studentName:'Aarav "Avi", QA',classSection:'5TH',newAdmission:false,usesTransport:true,address:'North',admitCardNo:'Q-A'},k={id:known,studentName:'Known Class',classSection:'6TH',newAdmission:false,usesTransport:true,address:'North'};
 await a.api('students','POST',{students:[st,k]});
 const db=new Pool({connectionString:process.env.DATABASE_URL});try{await db.query('INSERT INTO student_session_history(user_email,student_id,start_year,class_section,base_fee,admission_fee) VALUES($1,$2,$3,$4,1000,0)',[a.email,known,prior,'4TH']);}finally{await db.end();}
 const kinds=[['school','fee-ledger',{}],['transport','transport-ledger',{}],['exam','extra-fees/exam',{examTerm:'half-yearly'}]],pay=(meta,year=oldYear)=>({academicYear:year,paymentDate:today,paymentTime:'00:00',amount:100,paymentMode:'Cash',requestId:randomUUID(),...meta});
 const rows=[];
 for(const [type,path,meta] of kinds){
   const p=(await a.api(path+'/'+id+'/payments','POST',pay(meta))).payment;assert.equal(p.student_snapshot.class,null,type);
   const hist=(await a.api(path+'/'+known+'/payments','POST',pay(meta))).payment;assert.equal(hist.student_snapshot.class,'4TH',type);
   const current=(await a.api(path+'/'+id+'/payments','POST',pay(meta,academic.yearLabel(now)))).payment;assert.equal(current.student_snapshot.class,'5TH',type);
   rows.push({type,path,p,current});
 }
 const money=await a.api('money-report');assert.equal(money.entries.filter(e=>e.studentId===id&&e.year===oldYear&&e.className==='Unknown historical class').length,3);
 assert.equal(money.entries.filter(e=>e.studentId===known&&e.year===oldYear&&e.className==='4TH').length,3);
 let audit=(await a.api('audit-events?limit=200')).events.filter(e=>e.student_id===id&&e.category==='fee'&&e.after_data?.academic_year===oldYear);
 assert(audit.length>=3);assert(audit.every(e=>e.class_section===null));
 assert.equal((await a.api('fee-ledger/class-summary?year='+prior)).students.find(s=>s.student_id===id).historical_class,null);
 assert.equal((await a.api('transport-ledger/register?year='+prior)).students.find(s=>s.id===id).classSection,null);
 assert.equal((await a.api('extra-fees/exam/register?year='+prior)).students.find(s=>s.id===id).class,null);
 await a.api('students/'+id,'PATCH',{...st,studentName:'Renamed QA',admitCardNo:'Q-B'});
 for(const {type,path,p,current} of rows){
  const ep=path+'/'+id+'/payments/'+p.id;
  await a.api(ep+(type==='exam'?'':'/mode'),'PUT',{paymentMode:'UPI'});
  // Restore current receipt with original name/admission/known class after edit.
  const currentPath=path+'/'+id+'/payments/'+current.id;
  await a.api(currentPath,'DELETE');
  const r=await a.api(path+'/'+id+'/import','POST',{payments:[current]});
  assert.equal(r.added,1,JSON.stringify(r));
  const restored=(await a.api(path+'/'+id)).payments.find(x=>x.receipt_no===current.receipt_no);
  assert.deepEqual(restored.student_snapshot,current.student_snapshot,type);
  const mismatch=await a.api(path+'/'+id+'/import','POST',{payments:[{...current,student_id:known}]},type==='school'?400:201);if(type!=='school')assert.equal(mismatch.rejected,1);
 }
 await a.api('students/'+id,'DELETE');
 const archived=await a.api('money-report');assert.equal(archived.entries.filter(e=>e.studentId===id&&e.year===oldYear&&e.className==='Unknown historical class').length,3);
 audit=(await a.api('audit-events?limit=200')).events.filter(e=>e.student_id===id&&e.category==='fee'&&[e.after_data?.academic_year,e.before_data?.academic_year].includes(oldYear));assert(audit.every(e=>e.class_section===null));
 if(process.env.CHROME){
  const {chromium}=require('playwright-core'),browser=await chromium.launch({executablePath:process.env.CHROME,args:[...(await import('@sparticuz/chromium')).default.args,'--no-sandbox']});
  try{
   const p=await browser.newPage({viewport:{width:1300,height:900}});await p.route('**/*',r=>r.request().url().startsWith(base)?r.continue():r.abort());p.setDefaultTimeout(15000);p.on('dialog',d=>d.accept());
   await p.goto(base);await p.fill('#loginEmail',a.email);await p.fill('#loginPassword',a.pass);await p.click('#loginForm [type=submit]');await p.waitForSelector('#newStudent');
   await p.click('#navAccountSectionBtn');await p.click('#navShowReportBtn');await p.selectOption('#reportPeriod','all');await p.click('#reportFilterToggle');
   await p.locator('#reportClass option[value="Unknown historical class"]').waitFor({state:'attached'});
   await p.selectOption('#reportClass','Unknown historical class');await p.waitForFunction(()=>document.querySelectorAll('#reportRows .mr-entry').length===3);
   assert.match(await p.locator('#reportRows').innerText(),/Unknown historical class/);assert(!(await p.locator('#reportRows').innerText()).includes('Known Class'));
   await p.selectOption('#reportClass','4TH');await p.waitForFunction(()=>document.querySelectorAll('#reportRows .mr-entry').length===3);assert.match(await p.locator('#reportRows').innerText(),/Known Class/);
   console.log('PASS browser report unknown-historical and known-class filters');
  }finally{await browser.close();}
 }
 const later=new Pool({connectionString:process.env.DATABASE_URL});
 try{await later.query('INSERT INTO student_session_history(user_email,student_id,start_year,class_section,base_fee,admission_fee) VALUES($1,$2,$3,$4,1000,0)',[a.email,id,prior,'3RD']);}finally{await later.end();}
 const revised=await a.api('money-report');assert.equal(revised.entries.filter(e=>e.studentId===id&&e.year===oldYear&&e.className==='3RD').length,3);
 for(const {path,p} of rows){const old=(await a.api(path+'/'+id)).payments.find(x=>x.id===p.id);assert.equal(old.student_snapshot.class,null);}
 console.log('PASS class resolution current/known/unknown, School Transport Exam report/audit, archived and immutable original reimport snapshots');
})().catch(e=>{console.error(e);process.exitCode=1;});
