'use strict';
const assert=require('node:assert/strict'),{randomUUID}=require('node:crypto'),jpeg=require('jpeg-js'),{chromium}=require('playwright-core');
assert.equal(process.env.RF_DISPOSABLE,'yes');
const base='http://127.0.0.1:'+(process.env.PORT||5091)+'/',apiBase=base+'api/';
const photo='data:image/jpeg;base64,'+jpeg.encode({width:100,height:100,data:Buffer.alloc(40000,220)},80).data.toString('base64');
const qrA='data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/kz8AAAAASUVORK5CYII=';
async function call(path,method='GET',body,token='',expected=200){const r=await fetch(apiBase+path,{method,headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},body:body===undefined?undefined:JSON.stringify(body)});const j=await r.json();assert.equal(r.status,expected,path+' '+JSON.stringify(j));return j;}
async function makeSchool(label){
 const email=randomUUID()+'@example.invalid',pass=randomUUID();await call('auth/signup','POST',{email,pass,inviteCode:process.env.SIGNUP_CODE});const {token}=await call('auth/login','POST',{email,pass});const req=(path,m,b,s)=>call(path,m,b,token,s);
 await req('settings','POST',{school_name:label});const state=await req('school-records');await req('school-records','PUT',{version:state.version,payload:{...state.payload,classes:[],cards:[],templates:{},fees:{},subjects:label==='School A'?{'5TH':['English','Math','Computer','Art'],'6TH':['Hindi','Science','EVS']}:{'5TH':['English','History']}}});
 const pupil=randomUUID(),other=randomUUID();await req('students','POST',{students:[{id:pupil,studentName:'Same Student',fatherName:'Same Father',motherName:'Mother '+label,mobileNumber:'0123456789',classSection:'5TH'},{id:other,studentName:'Other Student',fatherName:'Other Father',classSection:'6TH'}]});
 const staff=await req('staff-attendance/staff','POST',{name:'Same Teacher',code:'01',role:'Teacher',photo,consent:true,embedding:Array(1024).fill(.5),model:'human-3.3.6-faceres'});assert.match(staff.roll_number,/^\d{12}$/);
 return {req,email,pass,token,pupil,other,staff:staff.id,roll:staff.roll_number};
}
async function teacherFor(s,staff=s.staff,roll=s.roll,password='PrivateAttendance2026!'){
 const initial=await s.req('portal-admin/credential','POST',{role:'staff',memberId:staff,action:'reveal'}),login=await call('portal/login','POST',{role:'staff',rollNumber:roll,password:initial.password});
 const teacher=(p,m,b,expected)=>call('portal'+p,m,b,login.token,expected);assert.equal(initial.password,roll);await teacher('/password','POST',{password},403);return teacher;
}
(async()=>{
 const a=await makeSchool('School A'),b=await makeSchool('School B'),teacher=await teacherFor(a),otherTeacher=await teacherFor(b);
 const today=require('../school-data').todayInIndia(),month=today.slice(0,7),date=today;
 const past=new Date(Date.parse(date+'T00:00:00Z')-2*86400000).toISOString().slice(0,10),future=new Date(Date.parse(date+'T00:00:00Z')+86400000).toISOString().slice(0,10);
 const blankDate=new Date(Date.parse(date+'T00:00:00Z')-86400000).toISOString().slice(0,10);
 const studentPass=await a.req('portal-admin/credential','POST',{role:'student',memberId:a.pupil,action:'issue'}),secondPass=await a.req('portal-admin/credential','POST',{role:'student',memberId:a.other,action:'issue'});
 const student=(await call('portal/login','POST',{role:'student',studentName:'Same Student',fatherName:'Same Father',password:studentPass.password})).token;
 const second=(await call('portal/login','POST',{role:'student',studentName:'Other Student',fatherName:'Other Father',password:secondPass.password})).token;
 assert.deepEqual((await teacher('/dashboard')).classTeacherClasses,[]);
 await teacher('/class-attendance?classKey=5TH','GET',undefined,403);
 await a.req('portal-admin/class-teacher','POST',{classKey:'5TH',staffId:b.staff},400);
 await a.req('portal-admin/class-teacher','POST',{classKey:'5TH',staffId:a.staff});
 assert.deepEqual((await teacher('/dashboard')).classTeacherClasses,['5TH']);
 const list=await teacher('/class-attendance?classKey=5TH');assert.equal(list.students.length,1);assert.equal(list.students[0].id,a.pupil);assert.equal(list.students[0].status,null);
 assert.equal((await call('portal/dashboard','GET',undefined,student)).todayAttendance,null);
 await teacher('/class-attendance','POST',{classKey:'5TH',date,entries:[{studentId:a.other,status:'Present'}]},403);
 await teacher('/class-attendance','POST',{classKey:'5TH',date,entries:[{studentId:b.pupil,status:'Present'}]},403);
 await otherTeacher('/class-attendance','POST',{classKey:'5TH',date,entries:[{studentId:a.pupil,status:'Present'}]},403);
 await call('portal/class-attendance','POST',{classKey:'5TH',date,entries:[{studentId:a.pupil,status:'Present'}]},student,403);
 await teacher('/class-attendance','POST',{classKey:'5TH',date,entries:[{studentId:a.pupil,status:'Absent'}]});
 assert.equal((await call('portal/dashboard','GET',undefined,student)).todayAttendance.status,'Absent');
 const history=await call('portal/student-attendance?month='+month,'GET',undefined,student);
 assert.equal(history.records.length,1);assert.equal(history.records[0].status,'Absent');assert.equal(history.records[0].teacher_name,'Same Teacher');
 assert.equal((await call('portal/student-attendance?month='+month,'GET',undefined,second)).records.length,0);
 const admin=await a.req('portal-admin/student-attendance?classKey=5TH&date='+date);assert.equal(admin.students[0].status,'Absent');assert.equal(admin.students[0].teacher_name,'Same Teacher');
 const bAdmin=await b.req('portal-admin/student-attendance?classKey=5TH&date='+date);assert.equal(bAdmin.students[0].status,null);
 await teacher('/class-attendance','POST',{classKey:'5TH',date,entries:[{studentId:a.pupil,status:'Present'}]});
 assert.equal((await call('portal/student-attendance?month='+month,'GET',undefined,student)).records[0].status,'Present');
 assert.equal((await a.req('portal-admin/student-attendance?classKey=5TH&date='+date)).students[0].status,'Present');
 const backup=await a.req('school-backup');assert.equal(backup.archive.data.portal_class_teachers.length,1);assert.equal(backup.archive.data.portal_student_attendance.length,1);
 await a.req('portal-admin/class-teacher?classKey=5TH','DELETE');await teacher('/class-attendance?classKey=5TH','GET',undefined,403);
 assert.equal((await call('portal/student-attendance?month='+month,'GET',undefined,student)).records[0].teacher_name,'Same Teacher');
 assert.equal((await a.req('portal-admin/student-attendance?classKey=5TH&date='+date)).students[0].status,'Present');
 await a.req('portal-admin/class-teacher','POST',{classKey:'5TH',staffId:a.staff});
 // Simulate an actual earlier saved roster without modifying the current day.
 const db=new (require('pg').Client)({connectionString:process.env.DATABASE_URL});await db.connect();
 try{await db.query(`INSERT INTO portal_student_attendance(user_email,student_id,attendance_date,class_key,student_name,staff_id,teacher_name,status)
 SELECT user_email,student_id,$1,class_key,student_name,staff_id,teacher_name,status FROM portal_student_attendance WHERE user_email=$2 AND attendance_date=$3`,[past,a.email,date]);}finally{await db.end();}
 assert.equal((await teacher('/class-attendance?classKey=5TH&date='+past)).students[0].status,'Present');
 await teacher('/class-attendance?classKey=5TH&date='+future,'GET',undefined,400);
 await teacher('/class-attendance','POST',{classKey:'5TH',date:past,entries:[{studentId:a.pupil,status:'Absent'}]},403);
 await teacher('/class-attendance','POST',{classKey:'5TH',date:past,editPast:true,entries:[{studentId:a.other,status:'Absent'}]},403);
 await otherTeacher('/class-attendance','POST',{classKey:'5TH',date:past,editPast:true,entries:[{studentId:a.pupil,status:'Absent'}]},403);
 await teacher('/class-attendance','POST',{classKey:'5TH',date:past,editPast:true,entries:[{studentId:a.pupil,status:'Not marked'}]});
 assert.equal((await a.req('portal-admin/student-attendance?classKey=5TH&date='+past)).students[0].status,'Not marked');
 assert.equal((await call('portal/student-attendance?month='+past.slice(0,7),'GET',undefined,student)).records.find(r=>r.attendance_date===past).status,'Not marked');
 assert.equal((await teacher('/class-attendance?classKey=5TH&date='+date)).students[0].status,'Present');
 const blank=await teacher('/class-attendance?classKey=5TH&date='+blankDate);
 assert.equal(blank.students.length,1);assert.equal(blank.students[0].status,null);
 await teacher('/class-attendance','POST',{classKey:'5TH',date:blankDate,entries:[{studentId:a.pupil,status:'Present'}]},403);
 await teacher('/class-attendance','POST',{classKey:'5TH',date:blankDate,editPast:true,entries:[{studentId:b.pupil,status:'Present'}]},403);
 // No write on the blank date until the mobile toggle is used.
 assert.equal((await a.req('portal-admin/student-attendance?classKey=5TH&date='+blankDate)).students[0].status,null);
 console.log('PASS historical date validation, opt-in and cross-school guard, explicit Not marked, current date unaffected');
 console.log('PASS unassigned/assigned class permission, wrong class/school denied, no unmarked absence, student-only date history, single-save three-way sync, correction, backup and removal preserves history');
 if(process.env.CHROME){
 const browser=await chromium.launch({executablePath:process.env.CHROME,args:[...(await import('@sparticuz/chromium')).default.args,'--no-sandbox']});
 const android='Mozilla/5.0 (Linux; Android 15) AppleWebKit/537.36 Chrome/131.0 Mobile Safari/537.36 ResultForgeAndroid/1.0.2';
 const open=async(options)=>{const ctx=await browser.newContext(options);await ctx.route('**/*',r=>r.request().url().startsWith(base)?r.continue():r.abort());return ctx.newPage();};
 try{
  const ad=await open({viewport:{width:1440,height:900}});await ad.goto(base);await ad.fill('#loginEmail',a.email);await ad.fill('#loginPassword',a.pass);await ad.click('#loginForm button[type=submit]');await ad.waitForSelector('#newStudent');
  await ad.click('#userProfileWidget');await ad.click('#rfPortalAdmin summary');assert.equal(await ad.locator('#rfPortalAdmin #rfPortalAssignmentForm').count(),0);await ad.click('#navStaffSectionBtn');await ad.click('#navStaffDatabaseBtn');await ad.waitForFunction(()=>rfPortalAssignments.textContent.includes('Same Teacher'));
  await ad.selectOption('#rfPortalAssignmentForm [name=classKey]','6TH');await ad.selectOption('#rfPortalAssignmentForm [name=staffId]',a.staff);await ad.click('#rfPortalAssignmentForm button[type=submit]');await ad.waitForFunction(()=>rfClassTeacherStatus.textContent.includes('Class teacher assigned'));
  assert.deepEqual((await teacher('/dashboard')).classTeacherClasses,['5TH','6TH']);
  if(!await ad.isVisible('#navStudentAttendanceBtn'))await ad.click('#navStudentSectionBtn');await ad.click('#navStudentAttendanceBtn');await ad.waitForSelector('#rfStudentAttendanceContent',{state:'visible'});await ad.selectOption('#rfStudentAttendanceClass','5TH');await ad.waitForFunction(()=>rfStudentAttendanceRows.textContent.includes('Same Student')&&rfStudentAttendanceRows.textContent.includes('Present'));
  const st=await open({viewport:{width:390,height:844},userAgent:android});await st.goto(base+'role-portal.html?role=student');await st.fill('[name=studentName]','Same Student');await st.fill('[name=fatherName]','Same Father');await st.fill('#rpPassword',studentPass.password);await st.click('#rpLoginForm button[type=submit]');await st.waitForSelector('#rpAppNav');
  await st.click('#rpAppNav [data-view=attendance]');await st.waitForFunction(()=>rpAttendanceHistory.textContent.includes('Present'));await st.setViewportSize({width:320,height:844});assert(await st.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+2));
  const t=await open({viewport:{width:390,height:844},userAgent:android});await t.goto(base+'role-portal.html?role=staff');await t.fill('[name=rollNumber]',a.roll);await t.fill('#rpPassword',a.roll);await t.click('#rpLoginForm button[type=submit]');await t.waitForSelector('#rpAppNav');await t.click('#rpAppNav [data-view=attendance]');await t.selectOption('#rpAttendanceClass','5TH');await t.getByRole('checkbox',{name:'Present — Same Student'}).uncheck();await t.click('#rpSaveAttendance');await t.waitForFunction(()=>rpClassAttendanceStatus.textContent.includes('Attendance saved'));
  await ad.waitForFunction(()=>rfStudentAttendanceRows.textContent.includes('Absent')&&rfStudentAttendanceRows.textContent.includes('Same Teacher'),{},{timeout:30000});
  await st.waitForFunction(()=>rpAttendanceHistory.textContent.includes('Absent'),{},{timeout:35000});
  assert((await st.locator('#rpTodayAttendance').innerText()).includes('Absent'));
  await t.fill('#rpAttendanceDate',past);await t.waitForFunction(()=>rpClassAttendanceRows.textContent.includes('Same Student'));
  await t.waitForFunction(()=>rpClassAttendanceStatus.textContent.includes('read-only'));assert.equal(await t.locator('#rpPastAttendanceEdit').isChecked(),false);
  assert.equal(await t.getByRole('checkbox',{name:'Present — Same Student'}).isDisabled(),true);
  await t.check('#rpPastAttendanceEdit');await t.getByRole('checkbox',{name:'Present — Same Student'}).check();await t.click('#rpSaveAttendance');await t.waitForFunction(()=>rpClassAttendanceStatus.textContent.includes('Attendance saved'));
  assert.equal((await a.req('portal-admin/student-attendance?classKey=5TH&date='+past)).students[0].status,'Present');
  await t.getByRole('button',{name:'Not marked — Same Student'}).click();await t.click('#rpSaveAttendance');await t.waitForFunction(()=>rpClassAttendanceStatus.textContent.includes('Attendance saved'));
  assert.equal((await a.req('portal-admin/student-attendance?classKey=5TH&date='+past)).students[0].status,'Not marked');
  assert.equal((await call('portal/student-attendance?month='+past.slice(0,7),'GET',undefined,student)).records.find(r=>r.attendance_date===past).status,'Not marked');
  await t.fill('#rpAttendanceDate',blankDate);await t.waitForFunction(()=>rpClassAttendanceStatus.textContent.includes('read-only'));
  assert.equal(await t.locator('#rpPastAttendanceEdit').isChecked(),false);
  assert.equal(await t.getByRole('checkbox',{name:'Present — Same Student'}).isDisabled(),true);
  await t.check('#rpPastAttendanceEdit');await t.getByRole('checkbox',{name:'Present — Same Student'}).check();await t.click('#rpSaveAttendance');await t.waitForFunction(()=>rpClassAttendanceStatus.textContent.includes('Attendance saved'));
  assert.equal((await a.req('portal-admin/student-attendance?classKey=5TH&date='+blankDate)).students[0].status,'Present');
  assert.equal((await call('portal/student-attendance?month='+blankDate.slice(0,7),'GET',undefined,student)).records.find(r=>r.attendance_date===blankDate).status,'Present');
  console.log('PASS blank past date can be marked only with toggle ON, admin and student see new record');
  await t.fill('#rpAttendanceDate',date);await t.waitForFunction(()=>rpClassAttendanceRows.textContent.includes('Absent'));assert.equal(await t.locator('#rpPastAttendanceEdit').isChecked(),false);
  await t.setViewportSize({width:320,height:844});assert(await t.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+2));
  console.log('PASS Android calendar, default OFF, ON historical changes, explicit Not marked, reset switch and date isolation');
  await t.selectOption('#rpAttendanceClass','6TH');await t.getByRole('checkbox',{name:'Present — Other Student'}).check();await t.click('#rpSaveAttendance');await t.waitForFunction(()=>rpClassAttendanceStatus.textContent.includes('Attendance saved'));
  assert.equal((await a.req('portal-admin/student-attendance?classKey=6TH&date='+date)).students[0].status,'Present');
  await ad.fill('#rfStudentAttendanceDate',new Date(Date.parse(date+'T00:00:00Z')-86400000).toISOString().slice(0,10));await ad.waitForFunction(()=>rfStudentAttendanceContent.hidden===false&&rfStudentAttendanceTotal.textContent==='1'&&rfStudentAttendanceRows.textContent.includes('Present'));
  console.log('PASS browser admin assignment via Account Settings, two class attendance, Android student calendar and live three-way synchronization, past calendar, narrow screens');
  const app=await open({viewport:{width:390,height:844},userAgent:android});await app.goto(base);await app.fill('#loginEmail',a.email);await app.fill('#loginPassword',a.pass);await app.click('#loginForm button[type=submit]');await app.waitForSelector('#rfAppBottom');await app.locator('#rfAppBottom [data-group=students]').click();await app.locator('[data-rf-route=navStudentAttendanceBtn]').click();await app.waitForSelector('#rfStudentAttendanceContent',{state:'visible'});await app.selectOption('#rfStudentAttendanceClass','5TH');await app.waitForFunction(()=>rfStudentAttendanceRows.textContent.includes('Absent'));assert(await app.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+2));console.log('PASS Android admin Student Attendance workspace');
 }finally{await browser.close();}
 // Actual admission date prevents historical marking before enrollment.
 const db2=new (require('pg').Client)({connectionString:process.env.DATABASE_URL});await db2.connect();
 try{await db2.query('UPDATE student_session_profiles SET admission_date=$1 WHERE user_email=$2 AND student_id=$3',[date,a.email,a.other]);}finally{await db2.end();}
 assert.equal((await teacher('/class-attendance?classKey=6TH&date='+blankDate)).students.length,0);
 await teacher('/class-attendance','POST',{classKey:'6TH',date:blankDate,editPast:true,entries:[{studentId:a.other,status:'Present'}]},403);
 console.log('PASS prior-to-admission roster excluded');
 }
})().catch(e=>{console.error(e);process.exitCode=1;});
