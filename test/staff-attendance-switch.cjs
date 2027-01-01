'use strict';
const assert=require('node:assert/strict'),{randomUUID}=require('node:crypto'),jpeg=require('jpeg-js'),{chromium}=require('playwright-core'),fs=require('node:fs');
assert.equal(process.env.RF_DISPOSABLE,'yes');
const base='http://127.0.0.1:'+(process.env.PORT||5093)+'/',api=base+'api/',model='human-3.3.6-faceres',embedding=Array(1024).fill(.5),wrong=Array(1024).fill(40),face={photo:'data:image/jpeg;base64,'+jpeg.encode({width:100,height:100,data:Buffer.alloc(40000,220)},80).data.toString('base64'),consent:true,embedding,model};
async function call(path,method='GET',body,token='',expected=200){const r=await fetch(api+path,{method,headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},body:body===undefined?undefined:JSON.stringify(body)});const j=await r.json();assert.equal(r.status,expected,path+' '+JSON.stringify(j));return j;}
async function school(name){
 const email=randomUUID()+'@example.invalid',pass=randomUUID();await call('auth/signup','POST',{email,pass,inviteCode:process.env.SIGNUP_CODE});const {token}=await call('auth/login','POST',{email,pass});const req=(p,m,b,s)=>call(p,m,b,token,s);
 await req('settings','POST',{school_name:name});
 const add=async(name,code,role)=>req('staff-attendance/staff','POST',{name,code,role,...face});
 const teacher=await add('QA Teacher','T1','Teacher'),driver=await add('QA Driver','D1','Bus Driver'),peon=await add('QA Peon','P1','Peon'),other=await add('QA Clerk','C1','Clerk');
 const staff=async(p)=>{const c=await req('portal-admin/credential','POST',{role:'staff',memberId:p.id,action:'reveal'});const login=await call('portal/login','POST',{role:'staff',rollNumber:p.roll_number,password:c.password});const personal=p.roll_number;assert.equal(c.password,personal);await call('portal/password','POST',{password:'MyPrivatePass123!'},login.token,403);return {...p,token:login.token,personal,req:(path,m,b,s)=>call('portal/self-attendance'+path,m,b,login.token,s)};};
 return {email,pass,token,req,teacher:await staff(teacher),driver:await staff(driver),peon:await staff(peon),other};
}
const pos=(latitude=27.17,longitude=78.03,accuracy=10,timestamp=Date.now())=>({latitude,longitude,accuracy,timestamp});
const frames=(v=embedding)=>[{embedding:v,real:.9,live:.9},{embedding:v,real:.9,live:.9}];
(async()=>{
 const clock=process.env.RF_STAFF_TEST_CLOCK_FILE;assert(clock);fs.writeFileSync(clock,'2026-12-28T03:30:00Z');
 const a=await school('Switch School A'),b=await school('Switch School B'),t=a.teacher,d=a.peon;
 for(const school of [a,b])await school.req('staff-attendance/location','PUT',{latitude:27.17,longitude:78.03,radius:100});
 assert.equal((await a.req('staff-attendance')).attendanceEnabled,true);
 const entry=await t.req('/challenge','POST',{phase:'entry',location:pos()});
 await t.req('/scan','POST',{phase:'entry',location:pos(),frames:frames(),model,challenge:entry.challenge});
 const old=(await d.req('/challenge','POST',{phase:'entry',location:pos()})).challenge;
 await a.req('staff-attendance/enabled','PUT',{enabled:false});
 assert.equal((await a.req('staff-attendance')).attendanceEnabled,false);
 assert.equal((await b.req('staff-attendance')).attendanceEnabled,true);
 assert.equal((await d.req('')).attendanceEnabled,false);assert.equal((await d.req('')).entryAllowed,false);
 await d.req('/challenge','POST',{phase:'entry',location:pos()},423);
 await d.req('/scan','POST',{phase:'entry',location:pos(),frames:frames(),model,challenge:old},423);
 await a.req('staff-attendance/scan','POST',{staffId:d.id,phase:'entry',frames:frames(),model},423);
 await a.req('staff-attendance/manual','PUT',{staffId:d.id,date:'2026-12-28',status:'Present',note:'QA manual'},423);
 await a.req('staff-attendance/calendar','PUT',{date:'2026-12-28',working:true},423);
 // Staff enrollment and school location configuration are independent.
 await a.req('staff-attendance/location','PUT',{latitude:27.17,longitude:78.03,radius:100});
 fs.writeFileSync(clock,'2026-12-30T03:30:00Z');
 const paused=await a.req('staff-attendance');
 assert.equal(paused.records.length,1);assert.equal(paused.records[0].attendance_date,'2026-12-28');
 assert(!Object.hasOwn(paused.workdays,'2026-12-28')&&!Object.hasOwn(paused.workdays,'2026-12-29'));
 // School B remains able to record attendance and classify its active days.
 assert((await b.req('staff-attendance')).attendanceEnabled);
 await a.req('staff-attendance/enabled','PUT',{enabled:true});
 assert.equal((await d.req('')).entryAllowed,true);
 await d.req('/scan','POST',{phase:'entry',location:pos(),frames:frames(),model,challenge:old},422);
 const fresh=await d.req('/challenge','POST',{phase:'entry',location:pos()});
 await d.req('/scan','POST',{phase:'entry',location:pos(),frames:frames(),model,challenge:fresh.challenge});
 fs.writeFileSync(clock,'2026-12-30T09:05:00Z');
 const resumed=await a.req('staff-attendance');assert(resumed.workdays['2026-12-30']);assert(resumed.records.some(r=>r.attendance_date==='2026-12-30'&&r.status==='Absent'));
 assert(!resumed.records.some(r=>r.attendance_date==='2026-12-29'));assert(!Object.hasOwn(resumed.workdays,'2026-12-29'));
 assert(resumed.records.some(r=>r.attendance_date==='2026-12-28'&&r.staff_id===t.id&&r.status==='Present'));
 const backup=await a.req('school-backup');assert.equal(backup.archive.data.staff_attendance_rules[0].attendance_enabled,true);
 assert.deepEqual((await a.req('school-restore','POST',backup,201)).conflicts,[]);
 console.log('PASS per-school OFF: blocks admin/manual/camera/self, no cutoff backfill, preserved records, ON re-enables, old challenge invalid, independent school and backup.');
 await a.req('staff-attendance/enabled','PUT',{enabled:false});
 fs.writeFileSync(clock,'2026-12-31T09:05:00Z');
 await a.req('staff-attendance/enabled','PUT',{enabled:true});
 const lateResume=await a.req('staff-attendance');
 assert(!Object.hasOwn(lateResume.workdays,'2026-12-31'));assert(!lateResume.records.some(r=>r.attendance_date==='2026-12-31'));
 console.log('PASS re-enabling after cutoff does not retroactively mark a paused day.');
 fs.writeFileSync(clock,'2027-01-01T03:30:00Z');
 if(process.env.CHROME){
  const browser=await chromium.launch({executablePath:process.env.CHROME,args:[...(await import('@sparticuz/chromium')).default.args,'--no-sandbox']});
  try{
   const ac=await browser.newContext({viewport:{width:390,height:844},userAgent:'Mozilla/5.0 (Linux; Android 15) AppleWebKit/537.36 Chrome/131.0 Mobile Safari/537.36 ResultForgeAndroid/1.0.2'});await ac.route('**/*',r=>r.request().url().startsWith(base)?r.continue():r.abort());
   const admin=await ac.newPage();await admin.goto(base);await admin.fill('#loginEmail',a.email);await admin.fill('#loginPassword',a.pass);await admin.click('#loginForm button[type=submit]');await admin.waitForSelector('#rfAppBottom');await admin.click('#rfAppBottom [data-group=staff]');await admin.click('[data-rf-route=navStaffAttendanceBtn]');const sw=admin.locator('#staffAttendanceSwitch');await admin.waitForSelector('#staffAttendanceSwitch:enabled');assert.equal(await sw.getAttribute('aria-checked'),'true');
   await sw.click();await admin.waitForFunction(()=>document.querySelector('#staffAttendanceSwitch').getAttribute('aria-checked')==='false');assert(!await admin.locator('#staffAttendanceWrite').isVisible());
   assert(await admin.locator('#staffExport').isVisible());
   const sc=await browser.newContext({viewport:{width:390,height:844},userAgent:'Mozilla/5.0 (Linux; Android 15) AppleWebKit/537.36 Chrome/131.0 Mobile Safari/537.36 ResultForgeAndroid/1.0.2'});await sc.route('**/*',r=>r.request().url().startsWith(base)?r.continue():r.abort());const staff=await sc.newPage();await staff.goto(base+'role-portal.html?role=staff');await staff.fill('#rpRollNumber',d.roll_number);await staff.fill('#rpPassword',d.personal);await staff.click('#rpLoginForm button[type=submit]');await staff.waitForSelector('#rpAppNav [data-view=selfAttendance]');await staff.click('#rpAppNav [data-view=selfAttendance]');await staff.getByText(/switched OFF by your school administrator/).waitFor();assert(await staff.locator('#rpSelfStart').isDisabled());
   await admin.bringToFront();await sw.click();await admin.waitForFunction(()=>document.querySelector('#staffAttendanceSwitch').getAttribute('aria-checked')==='true');assert(await admin.locator('#staffAttendanceWrite').isVisible());await staff.bringToFront();await staff.click('#rpSelfRefresh');await staff.waitForFunction(()=>!document.getElementById('rpSelfStart').disabled);
   console.log('PASS Android admin slide and live staff portal OFF/ON, history export retained.');
  }finally{await browser.close();}
 }
})().catch(e=>{console.error(e);process.exitCode=1;});
