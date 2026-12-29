'use strict';
const assert=require('node:assert/strict'),{randomUUID}=require('node:crypto'),jpeg=require('jpeg-js'),{chromium}=require('playwright-core');
assert.equal(process.env.RF_DISPOSABLE,'yes');assert.equal(new URL(process.env.DATABASE_URL).hostname,'127.0.0.1');
const base='http://127.0.0.1:'+(process.env.PORT||5098)+'/',apiBase=base+'api/';
const photo='data:image/jpeg;base64,'+jpeg.encode({width:100,height:100,data:Buffer.alloc(40000,220)},80).data.toString('base64');
async function call(path,method='GET',body,token='',expected=200){const r=await fetch(apiBase+path,{method,headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},body:body===undefined?undefined:JSON.stringify(body)});const j=await r.json();assert.equal(r.status,expected,path+' '+JSON.stringify(j));return j;}
async function makeSchool(label){
 const email=randomUUID()+'@example.invalid',pass=randomUUID();await call('auth/signup','POST',{email,pass,inviteCode:process.env.SIGNUP_CODE});const {token}=await call('auth/login','POST',{email,pass});const req=(path,m,b,s)=>call(path,m,b,token,s);
 await req('settings','POST',{school_name:label});const state=await req('school-records');await req('school-records','PUT',{version:state.version,payload:{...state.payload,classes:['5TH','6TH'],cards:[],templates:{},fees:{}}});
 const pupil=randomUUID(),other=randomUUID();await req('students','POST',{students:[{id:pupil,studentName:'Pupil One',fatherName:'First Parent',motherName:'Mother '+label,classSection:'5TH',newAdmission:false},{id:other,studentName:'Pupil Two',fatherName:'Second Parent',classSection:'6TH',newAdmission:false}]});
 const staff=await req('staff-attendance/staff','POST',{name:'Teacher One',code:'01',role:'Teacher',photo,consent:true,embedding:Array(1024).fill(.5),model:'human-3.3.6-faceres'});
 return {req,email,pass,token,pupil,other,staff:staff.id,roll:staff.roll_number};
}
async function teacherFor(s){
 const initial=await s.req('portal-admin/credential','POST',{role:'staff',memberId:s.staff,action:'reveal'}),login=await call('portal/login','POST',{role:'staff',rollNumber:s.roll,password:initial.password});
 const teacher=(p,m,b,expected)=>call('portal'+p,m,b,login.token,expected);await teacher('/password','POST',{password:'PrivateAttendance2026!'});return teacher;
}
(async()=>{
 const a=await makeSchool('A'),b=await makeSchool('B'),teacher=await teacherFor(a),today=require('../school-data').todayInIndia(),past=new Date(Date.parse(today+'T00:00:00Z')-2*86400000).toISOString().slice(0,10),future=new Date(Date.parse(today+'T00:00:00Z')+86400000).toISOString().slice(0,10);
 const studentPass=await a.req('portal-admin/credential','POST',{role:'student',memberId:a.pupil,action:'issue'});
 const login=await call('portal/login','POST',{role:'student',studentName:'Pupil One',fatherName:'First Parent',password:studentPass.password});
 const path='portal-admin/student-attendance',read=(date=today,classKey='5TH')=>a.req(path+'?date='+date+'&classKey='+classKey);
 const save=(row,status,date=today,overrides={},expected=200)=>a.req(path,'POST',{date,classKey:'5TH',studentId:row.id,status,expectedStatus:row.status,expectedUpdatedAt:row.updated_at,editPast:date!==today,...overrides},expected);
 let row=(await read()).students[0];assert.equal(row.status,null);
 // Admin can mark a class even before a teacher is assigned.
 await save(row,'Present');let current=(await read()).students[0];assert.equal(current.status,'Present');assert.equal(current.teacher_name,'School Admin');
 assert.equal((await save(row,'Present')).saved,0);
 assert.equal((await call('portal/dashboard','GET',undefined,login.token)).todayAttendance.status,'Present');
 assert.equal((await b.req(path+'?date='+today+'&classKey=5TH')).students[0].status,null);
 await save(row,'Absent',today,{studentId:b.pupil},403);
 await save(row,'Absent',today,{studentId:a.other},403);
 await save(row,'Absent',future,{},400);
 await call(path,'POST',{date:today,classKey:'5TH',studentId:a.pupil,status:'Absent',expectedStatus:'Present',expectedUpdatedAt:current.updated_at},login.token,401);
 await save(row,'Absent',today,{},409);
 await a.req('portal-admin/class-teacher','POST',{classKey:'5TH',staffId:a.staff});
 assert.equal((await teacher('/class-attendance?classKey=5TH')).students[0].status,'Present');
 let pastRow=(await read(past)).students[0];assert.equal(pastRow.status,null);
 await save(pastRow,'Absent',past,{editPast:false},403);
 await save(pastRow,'Absent',past);assert.equal((await read(past)).students[0].status,'Absent');
 await teacher('/class-attendance','POST',{classKey:'5TH',date:past,entries:[{studentId:a.pupil,status:'Present'}]},403);
 await teacher('/class-attendance','POST',{classKey:'5TH',date:today,entries:[{studentId:a.pupil,status:'Absent'}]});
 assert.equal((await read()).students[0].status,'Absent');
 await save(current,'Not marked',today,{},409);
 let fresh=(await read()).students[0];await save(fresh,'Not marked');
 assert.equal((await teacher('/class-attendance?classKey=5TH')).students[0].status,'Not marked');
 const history=await call('portal/student-attendance?month='+today.slice(0,7),'GET',undefined,login.token);
 assert.equal(history.records.find(r=>r.attendance_date===today).status,'Not marked');
 const backup=await a.req('school-backup');assert.equal(backup.archive.data.portal_student_attendance.length,2);
 const audit=await a.req('audit-events?limit=1000');const changes=audit.events.filter(e=>e.entity_type==='student_attendance');assert.equal(changes.length,3);assert(changes.every(e=>e.student_id===a.pupil&&e.actor_email===a.email));assert(changes.some(e=>e.after_data.status==='Not marked'&&e.before_data.status==='Absent'));
 console.log('PASS admin mark without teacher, same canonical rows and dates, staff/student sync, audit, no duplicate, past explicit, wrong school/class/future denied, stale edit guard');
 // An admin cannot circumvent the school owner feature lock.
 const db=new(require('pg').Client)({connectionString:process.env.DATABASE_URL});await db.connect();try{
  await db.query("INSERT INTO rf_school_feature_locks(user_email,feature) VALUES($1,'student_attendance')",[a.email]);
  await save((await b.req(path+'?date='+today+'&classKey=5TH')).students[0],'Present',today,{},423);
  await db.query("DELETE FROM rf_school_feature_locks WHERE user_email=$1 AND feature='student_attendance'",[a.email]);
 }finally{await db.end();}
 if(process.env.CHROME){
 const browser=await chromium.launch({executablePath:process.env.CHROME,args:[...(await import('@sparticuz/chromium')).default.args,'--no-sandbox']});
 const android='Mozilla/5.0 (Linux; Android 15) AppleWebKit/537.36 Chrome/131.0 Mobile Safari/537.36 ResultForgeAndroid/1.0.2';
 const open=async(options)=>{const ctx=await browser.newContext(options);await ctx.route('**/*',r=>r.request().url().startsWith(base)?r.continue():r.abort());return ctx.newPage();};
 try{
  const ad=await open({viewport:{width:1440,height:900}});await ad.goto(base);await ad.fill('#loginEmail',a.email);await ad.fill('#loginPassword',a.pass);await ad.click('#loginForm button[type=submit]');await ad.waitForSelector('#newStudent');
  if(!await ad.isVisible('#navStudentAttendanceBtn'))await ad.click('#navStudentSectionBtn');await ad.click('#navStudentAttendanceBtn');await ad.waitForSelector('#rfStudentAttendanceContent',{state:'visible'});await ad.selectOption('#rfStudentAttendanceClass','5TH');await ad.waitForFunction(()=>rfStudentAttendanceRows.textContent.includes('Pupil One'));
  await ad.getByRole('button',{name:'Edit attendance — Pupil One'}).click();await ad.selectOption('#rfStudentAttendanceEditor','Present');assert(await ad.locator('#rfStudentAttendanceDate').isDisabled());
  await ad.click('#rfStudentAttendanceSave');await ad.waitForFunction(()=>rfStudentAttendanceStatus.textContent.includes('Attendance saved'));
  assert.equal((await read()).students[0].status,'Present');
  const st=await open({viewport:{width:390,height:844},userAgent:android});await st.goto(base+'role-portal.html?role=student');await st.fill('[name=studentName]','Pupil One');await st.fill('[name=fatherName]','First Parent');await st.fill('#rpPassword',studentPass.password);await st.click('#rpLoginForm button[type=submit]');await st.waitForSelector('#rpAppNav');await st.click('#rpAppNav [data-view=attendance]');await st.waitForFunction(()=>rpAttendanceHistory.textContent.includes('Present'));
  await ad.getByRole('button',{name:'Edit attendance — Pupil One'}).click();await ad.selectOption('#rfStudentAttendanceEditor','Absent');await ad.click('#rfStudentAttendanceSave');await ad.waitForFunction(()=>rfStudentAttendanceStatus.textContent.includes('Attendance saved'));
  await st.waitForFunction(()=>rpAttendanceHistory.textContent.includes('Absent'),{},{timeout:35000});
  const app=await open({viewport:{width:320,height:844},userAgent:android});await app.goto(base);await app.fill('#loginEmail',a.email);await app.fill('#loginPassword',a.pass);await app.click('#loginForm button[type=submit]');await app.waitForSelector('#rfAppBottom');await app.locator('#rfAppBottom [data-group=students]').click();await app.locator('[data-rf-route=navStudentAttendanceBtn]').click();await app.waitForSelector('#rfStudentAttendanceContent',{state:'visible'});await app.selectOption('#rfStudentAttendanceClass','5TH');await app.fill('#rfStudentAttendanceDate',past);await app.waitForFunction(()=>rfStudentAttendanceCaption.textContent.includes(document.getElementById('rfStudentAttendanceDate').value)&&rfStudentAttendanceRows.textContent.includes('Pupil One'));
  await app.getByRole('button',{name:'Edit attendance — Pupil One'}).click();await app.selectOption('#rfStudentAttendanceEditor','Not marked');
  assert(await app.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+2));await app.click('#rfStudentAttendanceSave');await app.waitForFunction(()=>rfStudentAttendanceStatus.textContent.includes('Attendance saved'));
  assert.equal((await read(past)).students[0].status,'Not marked');assert.equal((await read()).students[0].status,'Absent');
  await app.getByRole('button',{name:'Edit attendance — Pupil One'}).click();await app.selectOption('#rfStudentAttendanceEditor','Present');await app.click('#rfStudentAttendanceCancel');assert.equal((await read(past)).students[0].status,'Not marked');
  console.log('PASS actual desktop and Android Admin attendance edit, 320px no overflow, past date isolation, cancel, Student portal live refresh');
 }finally{await browser.close();}
 }
})().catch(e=>{console.error(e);process.exitCode=1;});
