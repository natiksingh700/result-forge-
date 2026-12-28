'use strict';
const assert=require('node:assert/strict'),{randomUUID}=require('node:crypto'),{Pool}=require('pg'),calendar=require('../school-calendar'),school=require('../school-data');
assert.equal(process.env.RF_DISPOSABLE,'yes');
const base='http://127.0.0.1:'+(process.env.PORT||5095)+'/api/',today=school.todayInIndia(),startMonth=10,year=calendar.startYear(today,startMonth),months=calendar.months(year,startMonth),ay=year+'-'+(year+1);
async function account(){const email=randomUUID()+'@example.invalid',pass=randomUUID();let token;
 async function api(path,method='GET',body,status,auth=token){const r=await fetch(base+path,{method,headers:{Authorization:'Bearer '+auth,'Content-Type':'application/json'},body:body===undefined?undefined:JSON.stringify(body)});const j=await r.json();assert(status?r.status===status:r.ok,path+' '+r.status+' '+JSON.stringify(j));return j;}
 await api('auth/signup','POST',{email,pass,inviteCode:process.env.SIGNUP_CODE});token=(await api('auth/login','POST',{email,pass})).token;return{api,email,pass};}
(async()=>{
 const a=await account(),b=await account(),db=new Pool({connectionString:process.env.DATABASE_URL,ssl:false}),id=randomUUID();
 try{
 assert.equal((await a.api('school-calendar')).startMonth,4);
 assert.equal((await a.api('school-calendar','PUT',{startMonth})).startMonth,startMonth);
 assert.equal((await b.api('school-calendar')).startMonth,4);
 // A January session must keep March in the same academic year, not the old April-based year.
 const byear=calendar.startYear(today,1),bid=randomUUID();
 await b.api('school-calendar','PUT',{startMonth:1});
 await b.api('school-records','PUT',{version:0,payload:{classes:['LKG'],cards:[],templates:{},fees:{LKG:12000}}});
 await b.api('students','POST',{students:[{id:bid,studentName:'January Pupil',classSection:'LKG',fatherName:'Parent',newAdmission:false,feeAmount:12000}]});
 await b.api('fee-ledger/'+bid+'/payments','POST',{requestId:randomUUID(),amount:1000,paymentDate:byear+'-03-01',paymentTime:'12:00',paymentMode:'Cash'});
 const bm=await b.api('money-report?feeMonth='+byear+'-03');assert(bm.entries.length>0,'January calendar March report');
 assert.equal((await b.api('students'))[0].academicYearStart,byear);
 
 assert.equal((await a.api('settings')).academic_start_month,startMonth);
 await a.api('school-records','PUT',{version:0,payload:{classes:['LKG','UKG'],cards:[],templates:{},fees:{LKG:12000,UKG:18000}}});
 await a.api('students','POST',{students:[{id,studentName:'Calendar Pupil',classSection:'LKG',fatherName:'Parent',newAdmission:false,usesTransport:true,address:'North',feeAmount:12000}]});
 if(process.env.CHROME){
  const {chromium}=require('playwright-core');const browser=await chromium.launch({executablePath:process.env.CHROME,args:['--no-sandbox','--disable-gpu','--single-process']});
  try{const p=await browser.newPage({viewport:{width:1280,height:900}});await p.route('**/*',r=>r.request().url().startsWith(base.replace('/api/','/'))?r.continue():r.abort());p.on('dialog',d=>d.accept());const errors=[];p.on('pageerror',e=>errors.push(e.message));
   await p.goto(base.replace('/api/','/'));await p.fill('#loginEmail',a.email);await p.fill('#loginPassword',a.pass);await p.click('#loginForm [type=submit]');await p.waitForSelector('#newStudent');assert.equal(await p.evaluate(()=>window.rfCalendar.month),startMonth);
   await p.evaluate(()=>window.openAccountSettings());await p.waitForFunction(()=>document.getElementById('rfAcademicCalendarStatus').textContent.includes('locked'));
   assert.equal(await p.locator('#rfAcademicCalendarForm select').inputValue(),String(startMonth));assert(await p.locator('#rfAcademicCalendarForm select').isDisabled());assert.deepEqual(errors,[]);
   console.log('PASS browser loads October calendar and shows locked historical school settings without errors');
  }finally{await browser.close();}
 }
 const roster=await a.api('students');assert.equal(roster[0].academicYearStart,year);
 await db.query('UPDATE student_session_profiles SET admission_year=$2 WHERE user_email=$1',[a.email,year]);
 await a.api('school-calendar','PUT',{startMonth:5},409);
 await a.api('transport-ledger/route-fee','PUT',{routeKey:'North',year,basis:'monthly',rate:1000,months:12});
 for(const path of ['fee-ledger','transport-ledger']){
  await a.api(path+'/'+id+'/payments','POST',{requestId:randomUUID(),amount:2000,paymentDate:today,paymentTime:'12:00',paymentMode:'UPI'});
  const d=await a.api(path+'/'+id+'?compact=1'),y=d.years.find(v=>v.academic_year===ay);
  assert(y,path+' has current session');
  const plan=path==='fee-ledger'?y.late_fee_months:y.monthly_balances.months;assert.deepEqual(plan.map(m=>m.month),months);
  assert.equal(d.monthly_receipts.reduce((n,x)=>n+Number(x.amount),0),2000);
 }
 const cred=await a.api('portal-admin/credential','POST',{role:'student',memberId:id,action:'issue'});
 const login=await a.api('portal/login','POST',{role:'student',studentName:'Calendar Pupil',fatherName:'Parent',password:cred.password},undefined,'');
 const dash=await a.api('portal/dashboard','GET',undefined,undefined,login.token);assert.equal(dash.year,ay);assert.equal(dash.academicStartMonth,startMonth);
 const attend=await a.api('portal/student-attendance?month='+today.slice(0,7),'GET',undefined,undefined,login.token);assert.equal(attend.month,today.slice(0,7));assert.equal(attend.enrollmentStart,months[0]+'-01');
 const fees=await a.api('portal/fees','GET',undefined,undefined,login.token);assert(fees.transportMonths.some(y=>y.academic_year===ay));
 const report=await a.api('money-report?feeMonth='+months[0]);assert(report.entries.length>0);
 const backup=await a.api('school-backup');assert.equal(backup.archive.data.user_settings[0].academic_start_month,startMonth);
 await a.api('school-restore','POST',backup);
 // Force only the disposable pupil into previous session and verify one rollover.
 await db.query('UPDATE student_session_profiles SET start_year=$2 WHERE user_email=$1',[a.email,year-1]);
 let promoted=await a.api('students');assert.equal(promoted[0].classSection,'UKG');assert.equal(promoted[0].academicYearStart,year);
 promoted=await a.api('students');assert.equal(promoted[0].classSection,'UKG');
 console.log('PASS October calendar configuration, default school isolation, locked existing records, regular/transport month and receipts, student session and fees, report, backup, once-only promotion');
 }finally{await db.end();}
})().catch(e=>{console.error(e);process.exitCode=1;});
