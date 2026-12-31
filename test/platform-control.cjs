'use strict';
const assert=require('node:assert/strict'),{randomUUID}=require('node:crypto'),{chromium}=require('playwright-core'),jpeg=require('jpeg-js');assert.equal(process.env.RF_DISPOSABLE,'yes');
const base='http://127.0.0.1:'+(process.env.PORT||5091)+'/',owner=process.env.RF_PLATFORM_OWNER_EMAIL,password='OwnerTest-password-very-secure!',setup=process.env.RF_TEST_SETUP_CODE;
let cookie='';
async function call(path,method='GET',body,token='',expected=200,useOwner=false){
 const r=await fetch(base+'api/'+path,{method,headers:{Authorization:'Bearer '+token,'Content-Type':'application/json',...(useOwner&&cookie?{Cookie:cookie}:{})},body:body===undefined?undefined:JSON.stringify(body)});
 const j=await r.json();assert.equal(r.status,expected,path+' '+JSON.stringify(j));if(useOwner&&r.headers.get('set-cookie'))cookie=r.headers.get('set-cookie').split(';')[0];return j;
}
async function makeSchool(label){const email=randomUUID()+'@example.invalid',pass=randomUUID();await call('auth/signup','POST',{email,pass,inviteCode:process.env.SIGNUP_CODE});const {token}=await call('auth/login','POST',{email,pass});const req=(path,m='GET',b,s=200)=>call(path,m,b,token,s);await req('settings','POST',{school_name:label});
 const id=randomUUID();await req('students','POST',{students:[{id,studentName:'Learner',fatherName:'Parent',classSection:'5TH'}]});const studentPass=await req('portal-admin/credential','POST',{role:'student',memberId:id,action:'issue'});const student=(await call('portal/login','POST',{role:'student',studentName:'Learner',fatherName:'Parent',password:studentPass.password})).token;
 const photo='data:image/jpeg;base64,'+jpeg.encode({width:100,height:100,data:Buffer.alloc(40000,220)},80).data.toString('base64');const staff=await req('staff-attendance/staff','POST',{name:'Teacher',code:'T1',role:'Teacher',photo,consent:true,embedding:Array(1024).fill(.5),model:'human-3.3.6-faceres'});
 const initial=await req('portal-admin/credential','POST',{role:'staff',memberId:staff.id,action:'reveal'}),staffLogin=(await call('portal/login','POST',{role:'staff',rollNumber:staff.roll_number,password:initial.password})).token;await call('portal/password','POST',{password:'TeacherTestPassword123!'},staffLogin,403);await req('portal-admin/class-teacher','POST',{classKey:'5TH',staffId:staff.id});
 return {id,email,pass,token,req,student,studentPassword:studentPass.password,staff:staffLogin,roll:staff.roll_number};
}
const control=(p,m='GET',b,s=200)=>call('platform-control/'+p,m,b,'',s,true);
(async()=>{
 const a=await makeSchool('Lock School A'),b=await makeSchool('Lock School B');
 assert.equal((await control('status')).setupRequired,true);await call('platform-control/schools','GET',undefined,a.token,401);await call('platform-control/lock','PUT',{email:a.email,feature:'homework',locked:true},a.token,401);
 await control('setup','POST',{email:owner,password,code:'a'.repeat(43)},401);
 await control('setup','POST',{email:owner,password,code:setup});
 assert.equal((await control('status')).setupRequired,false);
 await control('setup','POST',{email:owner,password,code:setup},409);
 const list=await control('schools');assert(list.schools.some(x=>x.email===a.email)&&list.schools.some(x=>x.email===b.email));assert(!list.schools.some(x=>x.email==='demo@school.com'));
 assert.equal(Object.keys(list.features).length,22);
 await control('lock','PUT',{email:a.email,feature:'unknown',locked:true},400);
 await control('lock','PUT',{email:'bad@example.invalid',feature:'homework',locked:true},404);
 const set=(feature,locked,email=a.email)=>control('lock','PUT',{email,feature,locked});
 await set('student_attendance',true);await a.req('portal-admin/student-attendance?classKey=5TH','GET',undefined,423);
 await call('portal/class-attendance?classKey=5TH','GET',undefined,a.staff,423);await call('portal/student-attendance','GET',undefined,a.student,423);
 assert.equal((await call('portal/dashboard','GET',undefined,a.staff)).classTeacherClasses.length,0);
 assert.equal((await b.req('portal-admin/student-attendance?classKey=5TH')).students.length,1);
 await set('homework',true);await call('portal/homework/batch','POST',{},a.staff,423);assert.equal((await call('portal/dashboard','GET',undefined,a.student)).homework.length,0);
 await set('staff_reports',true);await call('portal/daily-reports','GET',undefined,a.staff,423);await a.req('portal-admin/daily-reports','GET',undefined,423);
 await set('student_portal',true);await call('portal/dashboard','GET',undefined,a.student,423);await call('portal/login','POST',{role:'student',studentName:'Learner',fatherName:'Parent',password:a.studentPassword},'',423);
 await set('student_portal',false);assert.equal((await call('portal/dashboard','GET',undefined,a.student)).member.name,'Learner');
 await set('staff_portal',true);await call('portal/dashboard','GET',undefined,a.staff,423);await set('staff_portal',false);
 const routes={regular_fee:'fee-ledger/class-summary',transport_fee:'transport-ledger/register',uniform_fee:'extra-fees/uniform/register',exam_fee:'extra-fees/exam/register',material_fee:'extra-fees/material/register',accounting:'money-report',profit_loss:'profit-loss',staff_management:'staff-attendance',transfer_certificates:'transfer-certificates',activity_history:'audit-events'};
 for(const [f,p] of Object.entries(routes)){await set(f,true);await a.req(p,'GET',undefined,423);await set(f,false);}
 await set('regular_fee',true);await set('transport_fee',true);const fee=await call('portal/fees','GET',undefined,a.student);assert.equal(fee.regularFees.length,0);assert.equal(fee.transportMonths.length,0);
 const state=await a.req('school-records');const payload={...state.payload,classes:[],cards:[],templates:{},fees:{'5TH':1000}};await a.req('school-records','PUT',{version:state.version,payload},423);const roster=await a.req('students');await a.req('students','POST',{students:roster.map(x=>({...x,feeAmount:9999}))},423);await set('regular_fee',false);await set('transport_fee',false);
 await set('academics',true);await a.req('students','POST',{students:[]},423);assert.equal((await a.req('students')).length,1);await set('academics',false);
 await set('admit_cards',true);await a.req('school-records','PUT',{version:state.version,payload:{...payload,cards:[{id:'new'}]}},423);await set('admit_cards',false);
 await set('fee_qr',true);await a.req('portal-admin/qr','PUT',{qr:null},423);await set('fee_qr',false);
 await a.req('school-restore','POST',{},423);
 await control('logout','POST',{});await control('schools','GET',undefined,401);await control('login','POST',{email:owner,password});await set('homework',false);await set('staff_reports',false);assert.equal((await control('history')).history.length>20,true);
 console.log('PASS private one-time setup and separate owner login, regular school token denied, all feature guards, role revocation, fee filtering, shared writes/restore blocked, tenant isolation and persistent lock history');
 if(process.env.CHROME){
  const browser=await chromium.launch({executablePath:process.env.CHROME,args:[...(await import('@sparticuz/chromium')).default.args,'--no-sandbox']});
  const open=async(options)=>{const ctx=await browser.newContext(options);await ctx.route('**/*',r=>r.request().url().startsWith(base)?r.continue():r.abort());return ctx.newPage();};
  try{
   const p=await open({viewport:{width:1100,height:800}});await p.goto(base+'platform-control');await p.fill('[name=email]',owner);await p.fill('[name=password]',password);await p.click('#submit');await p.waitForSelector('#overviewStats .owner-stat');await p.click('[data-section=schools]');await p.waitForSelector('#schools button');
   await p.fill('#search',a.email);await p.locator('#schools button').click();await p.click('[data-detail=features]');await p.getByRole('button',{name:'Unlock Student attendance'}).waitFor();p.once('dialog',d=>d.accept());await p.getByRole('button',{name:'Unlock Student attendance'}).click();await p.getByRole('button',{name:'Lock Student attendance'}).waitFor();
   const school=await open({viewport:{width:1400,height:850}});await school.goto(base);assert(!(await school.locator('a').evaluateAll(xs=>xs.some(x=>x.href.includes('platform-control')))));await school.fill('#loginEmail',a.email);await school.fill('#loginPassword',a.pass);await school.click('#loginForm button[type=submit]');await school.waitForSelector('#newStudent');
   p.once('dialog',d=>d.accept());await p.getByRole('button',{name:'Lock Student attendance'}).click();await p.getByRole('button',{name:'Unlock Student attendance'}).waitFor();
   await school.waitForFunction(()=>document.querySelector('#navStudentAttendanceBtn')?.dataset.featureLocked==='true',{},{timeout:25000});
   if(!(await school.locator('#navStudentAttendanceBtn').isVisible()))await school.click('#navStudentSectionBtn');school.once('dialog',d=>d.accept());await school.click('#navStudentAttendanceBtn',{force:true});assert(await school.locator('#studentAttendanceView').evaluate(e=>e.classList.contains('hidden')));
   const st=await open({viewport:{width:390,height:844},userAgent:'Mozilla/5.0 (Linux; Android 15) AppleWebKit/537.36 Chrome/131.0 Mobile Safari/537.36 ResultForgeAndroid/1.0.2'});await st.goto(base+'role-portal.html?role=student');await st.fill('[name=studentName]','Learner');await st.fill('[name=fatherName]','Parent');await st.fill('#rpPassword',a.studentPassword);await st.click('#rpLoginForm button[type=submit]');await st.waitForSelector('#rpAppNav');assert.equal(await st.locator('#rpAppNav [data-view=attendance]').count(),0);
   p.once('dialog',d=>d.accept());await p.getByRole('button',{name:'Unlock Student attendance'}).click();await p.getByRole('button',{name:'Lock Student attendance'}).waitFor();await school.waitForFunction(()=>document.querySelector('#navStudentAttendanceBtn')?.dataset.featureLocked==='false',{},{timeout:25000});await st.waitForSelector('#rpAppNav [data-view=attendance]',{timeout:26000});
   await p.setViewportSize({width:320,height:800});assert(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+2));
   console.log('PASS owner browser lock/unlock, owner page not linked, school navigation and Android student live access, narrow owner layout');
  }finally{await browser.close();}
 }
})().catch(e=>{console.error(e);process.exitCode=1;});
