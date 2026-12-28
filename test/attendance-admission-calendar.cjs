'use strict';
const assert=require('node:assert/strict'),{randomUUID}=require('node:crypto'),{chromium}=require('playwright-core');
assert.equal(process.env.RF_DISPOSABLE,'yes');assert.equal(new URL(process.env.DATABASE_URL).hostname,'127.0.0.1');
const base='http://127.0.0.1:'+(process.env.PORT||5162)+'/',today=require('../school-data').todayInIndia(),month=today.slice(0,7);
(async()=>{
 let token='';const email=randomUUID()+'@example.invalid',pass=randomUUID(),sid=randomUUID(),legacy=randomUUID();
 async function call(path,method='GET',body,t=token,status=200){const r=await fetch(base+'api/'+path,{method,headers:{Authorization:'Bearer '+t,'Content-Type':'application/json'},body:body===undefined?undefined:JSON.stringify(body)});const d=await r.json();assert.equal(r.status,status,path+' '+JSON.stringify(d));return d;}
 await call('auth/signup','POST',{email,pass,inviteCode:process.env.SIGNUP_CODE});token=(await call('auth/login','POST',{email,pass})).token;
 await call('students','POST',{students:[{id:sid,studentName:'New Attendance Pupil',fatherName:'Parent',classSection:'5TH',newAdmission:true,admissionDate:today},{id:legacy,studentName:'Unknown Admission Pupil',fatherName:'Other Parent',classSection:'5TH',newAdmission:false}]});
 const credentials=await call('portal-admin/credential','POST',{role:'student',memberId:sid,action:'issue'});
 if(!process.env.CHROME)throw Error('Browser required');
 const browser=await chromium.launch({executablePath:process.env.CHROME,args:[...(await import('@sparticuz/chromium')).default.args,'--no-sandbox']});
 try{
  const ctx=await browser.newContext({viewport:{width:390,height:844},userAgent:'Mozilla/5.0 (Linux; Android 15) AppleWebKit/537.36 Chrome/131.0 Mobile Safari/537.36 ResultForgeAndroid/1.0'});
  await ctx.route('**/*',r=>r.request().url().startsWith(base)?r.continue():r.abort());
  const pg=await ctx.newPage();pg.setDefaultTimeout(10000);await pg.goto(base+'role-portal.html?role=student');
  await pg.fill('#rpLoginForm [name=studentName]','New Attendance Pupil');await pg.fill('#rpLoginForm [name=fatherName]','Parent');await pg.fill('#rpPassword',credentials.password);await pg.click('#rpLoginForm button[type=submit]');await pg.waitForSelector('#rpAppNav');await pg.click('#rpAppNav [data-view=attendance]');
  await pg.waitForSelector('#rpStudentAttendanceCounts .rp-at-count');
  const count=await pg.locator('#rpStudentAttendanceCounts .rp-at-count.unmarked strong').textContent();
  console.log('Admission date',today,'not-marked count',count);assert.equal(count,'1');
  const before=pg.locator('#rpAttendanceCalendar [aria-label*="Before admission"]');assert.equal(await before.count(),Number(today.slice(8))-1);
  assert(await pg.locator('#rpAttendanceBeforeLegend').isVisible());
  // A legacy recorded attendance row is authoritative, even when its date is
  // earlier than the new admission boundary. It must remain visible and counted.
  const previous=new Date(Date.parse(today)-86400000).toISOString().slice(0,10),db=new (require('pg').Pool)({connectionString:process.env.DATABASE_URL});
  try{await db.query("INSERT INTO portal_student_attendance(user_email,student_id,attendance_date,class_key,student_name,staff_id,teacher_name,status) VALUES($1,$2,$3,'5TH','New Attendance Pupil','old-fixture','Historical Teacher','Present')",[email,sid,previous]);}
  finally{await db.end();}
  if(previous.slice(0,7)!==month)await pg.fill('#rpAttendanceMonth',previous.slice(0,7));else await pg.click('#rpAttendanceRefresh');
  await pg.waitForFunction(()=>document.querySelector('#rpStudentAttendanceCounts .present strong')?.textContent==='1');
  assert((await pg.locator('#rpAttendanceHistory').innerText()).includes('Historical Teacher'));
  assert.equal(await pg.locator('#rpStudentAttendanceCounts .unmarked strong').textContent(),previous.slice(0,7)===month?'1':'0');
  const unknown=await call('portal-admin/credential','POST',{role:'student',memberId:legacy,action:'issue'});
  const unknownToken=(await call('portal/login','POST',{role:'student',studentName:'Unknown Admission Pupil',fatherName:'Other Parent',password:unknown.password})).token;
  assert.equal((await call('portal/student-attendance?month='+month,'GET',undefined,unknownToken)).enrollmentStart,null);
  console.log('PASS pre-admission days excluded, preserved historical actual record, unknown admission unchanged.');
 }finally{await browser.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
