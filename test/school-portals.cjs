'use strict';
const assert=require('node:assert/strict'),{randomUUID}=require('node:crypto'),jpeg=require('jpeg-js'),{chromium}=require('playwright-core');
assert.equal(process.env.RF_DISPOSABLE,'yes');
const base='http://127.0.0.1:'+(process.env.PORT||5091)+'/',apiBase=base+'api/';
const photo='data:image/jpeg;base64,'+jpeg.encode({width:100,height:100,data:Buffer.alloc(40000,220)},80).data.toString('base64');
const qrA='data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/kz8AAAAASUVORK5CYII=';
async function call(path,method='GET',body,token='',expected=200){const r=await fetch(apiBase+path,{method,headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},body:body===undefined?undefined:JSON.stringify(body)});const j=await r.json();assert.equal(r.status,expected,path+' '+JSON.stringify(j));return j;}
async function makeSchool(label){
 const email=randomUUID()+'@example.invalid',pass=randomUUID();await call('auth/signup','POST',{email,pass,inviteCode:process.env.SIGNUP_CODE});const {token}=await call('auth/login','POST',{email,pass});const req=(path,m,b,s)=>call(path,m,b,token,s);
 await req('settings','POST',{school_name:label});
 const pupil=randomUUID(),other=randomUUID();await req('students','POST',{students:[{id:pupil,studentName:'Same Student',fatherName:'Same Father',motherName:'Mother '+label,mobileNumber:'0123456789',classSection:'5TH'},{id:other,studentName:'Other Student',fatherName:'Other Father',classSection:'6TH'}]});
 const staff=await req('staff-attendance/staff','POST',{name:'Same Teacher',code:'01',role:'Teacher',photo,consent:true,embedding:Array(1024).fill(.5),model:'human-3.3.6-faceres'});assert.match(staff.roll_number,/^\d{12}$/);
 return {req,email,pass,token,pupil,other,staff:staff.id,roll:staff.roll_number};
}
(async()=>{
 const a=await makeSchool('School A'),b=await makeSchool('School B');assert.notEqual(a.roll,b.roll);
 const A=await a.req('portal-admin'),B=await b.req('portal-admin');assert.equal(A.staff.length,1);assert.equal(B.staff.length,1);assert(!JSON.stringify(A).includes(b.staff));assert.equal(A.students.length,2);assert.notEqual(A.students[0].roll_number,B.students[0].roll_number);assert(!JSON.stringify(A).includes('password_hash'));
 const staffA=await a.req('portal-admin/credential','POST',{role:'staff',memberId:a.staff,action:'reveal'});await a.req('portal-admin/credential','POST',{role:'staff',memberId:a.staff,action:'reveal'},409);
 await b.req('portal-admin/credential','POST',{role:'staff',memberId:a.staff,action:'reset'},404);
 const passA=await a.req('portal-admin/credential','POST',{role:'student',memberId:a.pupil,action:'issue'}),passB=await b.req('portal-admin/credential','POST',{role:'student',memberId:b.pupil,action:'issue'}),other=await a.req('portal-admin/credential','POST',{role:'student',memberId:a.other,action:'issue'});assert.notEqual(passA.password,passB.password);
 const staffLogin=await call('portal/login','POST',{role:'staff',rollNumber:a.roll,password:staffA.password});assert(staffLogin.mustChange);
 const teacher=(p,m,b,s)=>call('portal'+p,m,b,staffLogin.token,s);await teacher('/dashboard','GET',undefined,403);await teacher('/password','POST',{password:'BetterPrivate2026!'});await call('portal/login','POST',{role:'staff',rollNumber:a.roll,password:staffA.password},'',401);
 const roster=await a.req('staff-attendance');assert.equal(roster.staff[0].roll_number,a.roll);assert.equal(roster.staff[0].initial_available,false);
 await a.req('portal-admin/assignment','POST',{staffId:a.staff,classKey:'5TH',subject:'English'});await a.req('portal-admin/assignment','POST',{staffId:a.staff,classKey:'5TH',subject:'Math'});await b.req('portal-admin/assignment','POST',{staffId:b.staff,classKey:'5TH',subject:'English'});
 const assign=await a.req('portal-admin'),otherAssign=await b.req('portal-admin');const d=await teacher('/dashboard');assert.equal(d.member.name,'Same Teacher');assert.equal(d.member.roll_number,a.roll);assert.match(d.photo,/^data:image\/jpeg/);assert(!JSON.stringify(d).includes('embedding'));
 const due=require('../school-data').todayInIndia();for(const x of assign.assignments)await teacher('/homework','POST',{assignmentId:x.id,title:'Do '+x.subject_name,details:'Exercise 1',dueDate:due});
 await teacher('/homework','POST',{assignmentId:otherAssign.assignments[0].id,title:'Wrong school',details:'No',dueDate:due},403);
 await a.req('portal-admin/qr','PUT',{qr:qrA});const auth=async(p,name='Same Student',father='Same Father')=>call('portal/login','POST',{role:'student',studentName:name,fatherName:father,password:p.password});
 const sa=await auth(passA),sb=await auth(passB),so=await auth(other,'Other Student','Other Father');
 const studentA=await call('portal/dashboard','GET',undefined,sa.token),studentB=await call('portal/dashboard','GET',undefined,sb.token),studentOther=await call('portal/dashboard','GET',undefined,so.token);
 assert.equal(studentA.profile.school_name,'School A');assert.equal(studentA.member.phone,'0123456789');assert.equal(studentA.member.mother,'Mother School A');assert.equal(studentA.homework.length,2);assert.equal(studentA.qr,qrA);assert.equal(studentB.homework.length,0);assert.equal(studentB.qr,null);assert.equal(studentOther.homework.length,0);
 await call('portal/homework','POST',{assignmentId:assign.assignments[0].id,title:'Student cannot post',details:'x',dueDate:due},sa.token,403);
 await call('students','GET',undefined,sa.token,401);await call('portal-admin','GET',undefined,staffLogin.token,401);await b.req('portal-admin/staff-view/'+a.staff,'GET',undefined,404);assert.equal((await a.req('portal-admin/staff-view/'+a.staff)).homework.length,2);
 const backup=await a.req('school-backup');assert.equal(backup.archive.data.portal_homework.length,2);assert(!Object.hasOwn(backup.archive.data,'portal_credentials'));assert(!Object.hasOwn(backup.archive.data,'portal_sessions'));assert.deepEqual((await a.req('school-restore','POST',backup,201)).conflicts,[]);
 console.log('PASS global rolls, role login, first-change password, name collisions, tenant/class/subject isolation, QR, staff photo, admin view, backup, privilege denial');
 if(process.env.CHROME){
 const browser=await chromium.launch({executablePath:process.env.CHROME,args:[...(await import('@sparticuz/chromium')).default.args,'--no-sandbox']});
 try{const ctx=await browser.newContext({viewport:{width:390,height:844}});await ctx.route('**/*',r=>r.request().url().startsWith(base)?r.continue():r.abort());const p=await ctx.newPage();await p.goto(base);await p.getByRole('link',{name:'Student Login',exact:true}).click();await p.fill('[name=studentName]','Same Student');await p.fill('[name=fatherName]','Same Father');await p.fill('[name=password]',passA.password);await p.click('#rpLoginForm button');await p.waitForSelector('#rpDashboard');assert((await p.locator('#rpHomework').innerText()).includes('English'));assert(await p.locator('#rpQrImage').isVisible());assert(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1));await p.click('#rpLogout');await p.getByRole('link',{name:'Staff Login',exact:true}).click();await p.fill('[name=rollNumber]',a.roll);await p.fill('[name=password]','BetterPrivate2026!');await p.click('#rpLoginForm button');await p.waitForSelector('#rpDashboard');assert(await p.locator('#rpPhoto').isVisible());assert((await p.locator('#rpDetails').innerText()).includes(a.roll));assert(await p.locator('#rpHomeworkForm').isVisible());
 await p.click('#rpLogout');await p.getByRole('link',{name:'Admin Login',exact:true}).click();await p.fill('#loginEmail',a.email);await p.fill('#loginPassword',a.pass);await p.click('#loginForm button[type=submit]');await p.waitForSelector('#newStudent');await p.click('#openNav');await p.click('#navStaffSectionBtn');await p.click('#navStaffDatabaseBtn');await p.waitForSelector('[data-portal-view]');assert((await p.locator('#staffDirectory').innerText()).includes(a.roll));await p.click('[data-portal-view]');await p.waitForFunction(()=>rfPortalDialogBody.textContent.includes('Read-only school admin view'));assert((await p.locator('#rfPortalDialogBody').innerText()).includes('English'));await p.click('#rfPortalDialogClose');console.log('PASS mobile role login and staff row View Portal');
 }finally{await browser.close();}
 }
 await a.req('portal-admin/credential','POST',{role:'staff',memberId:a.staff,action:'disable'});assert.equal((await a.req('portal-admin')).staff[0].enabled,false);await teacher('/dashboard','GET',undefined,401);
 console.log('PASS disabled portal never silently re-enabled');
})().catch(e=>{console.error(e);process.exitCode=1;});
