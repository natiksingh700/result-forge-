'use strict';
const assert=require('node:assert/strict'),{randomUUID}=require('node:crypto');
assert.equal(process.env.RF_DISPOSABLE,'yes');
const base='http://127.0.0.1:'+(process.env.PORT||5091)+'/',email=randomUUID()+'@example.invalid',pass=randomUUID(),id=randomUUID();let token='';
async function api(path,method='GET',body,version,expected){
 const r=await fetch(base+'api/'+path,{method,headers:{Authorization:'Bearer '+token,'Content-Type':'application/json',...(version?{'X-Roster-Version':version}:{})},body:JSON.stringify(body)});
 const j=await r.json();assert(expected?r.status===expected:r.ok,path+' '+r.status+' '+JSON.stringify(j));return {data:j,version:r.headers.get('X-Roster-Version')||j.rosterVersion};
}
(async()=>{
 await api('auth/signup','POST',{email,pass,inviteCode:process.env.SIGNUP_CODE});
 token=(await api('auth/login','POST',{email,pass})).data.token;
 const existing={id,studentName:'Existing QA Pupil',classSection:'5TH',address:'North',usesTransport:true,newAdmission:false,fatherName:'QA Father',motherName:'QA Mother',dob:'2015-01-01',admitCardNo:'RFQA1'};
 await api('students','POST',{students:[existing]});
 const initial=await api('students');assert.match(initial.version,/^[a-f0-9]{64}$/);
 const latest=await api('students/'+id,'PATCH',{...existing,address:'South'},initial.version);
 assert.notEqual(latest.version,initial.version);
 for(const [path,method,body] of [['students','POST',{students:initial.data}],['students','POST',{students:[],replaceRoster:true}],['students/'+id,'PATCH',{...existing,address:'East'}],['students/'+id,'DELETE',undefined]]){
  const refused=await api(path,method,body,initial.version,409);assert(refused.data.rosterConflict);assert.match(refused.data.error,/Refresh/);
 }
 const appended=await api('students','POST',{appendOnly:true,students:[{id:randomUUID(),studentName:'API append QA',admitCardNo:'RFQA2',classSection:'4TH',newAdmission:false}]},initial.version);
 assert.equal(appended.data.students.find(x=>x.id===id).address,'South');
 assert.equal(appended.data.students.length,2);
 await api('students','POST',{appendOnly:true,students:[existing]},initial.version,409);
 assert.equal((await api('school-backup')).data.archive.data.transport_route_changes.filter(r=>r.student_id===id).length,1);
 console.log('PASS stale full save, replace, edit/delete rejected; append independent new pupil preserves latest address and transport history');
 if(process.env.CHROME){
  const {chromium}=require('playwright-core'),browser=await chromium.launch({executablePath:process.env.CHROME,args:[...(await import('@sparticuz/chromium')).default.args,'--no-sandbox']});
  try{
   async function login(){
    const context=await browser.newContext({viewport:{width:1366,height:900}});await context.route('**/*',r=>r.request().url().startsWith(base)?r.continue():r.abort());
    const p=await context.newPage();p.setDefaultTimeout(15000);p.on('dialog',d=>d.accept().catch(()=>{}));
    await p.goto(base);await p.fill('#loginEmail',email);await p.fill('#loginPassword',pass);await p.click('#loginForm [type=submit]');await p.locator('.edit-student-btn[data-id="'+id+'"]').waitFor();return p;
   }
   const first=await login(),second=await login();
   await first.locator('.edit-student-btn[data-id="'+id+'"]').click();await first.fill('#dbAddress','West');await first.click('#addStudentForm [type=submit]');await first.waitForSelector('#studentDialog',{state:'hidden'});
   assert.equal((await api('students')).data.find(p=>p.id===id).address,'West');
   await second.click('#newStudent');await second.selectOption('#dbClass','5TH');await second.selectOption('#dbAdmissionStatus','continuing');await second.fill('#dbStudentName','Browser append QA');await second.fill('#dbFatherName','Another Father');await second.fill('#dbMotherName','Another Mother');await second.fill('#dbDob','01-01-2015');await second.click('#addStudentForm [type=submit]');await second.waitForSelector('#studentDialog',{state:'hidden'});
   const after=(await api('students')).data;assert.equal(after.find(p=>p.id===id).address,'West');assert(after.some(x=>x.studentName==='Browser append QA'));
   // First browser still has its pre-append roster, so refresh before opening
   // both edit forms against the same authoritative version.
   await first.reload();await first.locator('.edit-student-btn[data-id="'+id+'"]').waitFor();
   await first.locator('.edit-student-btn[data-id="'+id+'"]').click();
   await second.locator('.edit-student-btn[data-id="'+id+'"]').click();
   await first.fill('#dbAddress','North');await first.click('#addStudentForm [type=submit]');await first.waitForSelector('#studentDialog',{state:'hidden'});
   await second.fill('#dbAddress','East');const warning=second.waitForEvent('dialog');await second.click('#addStudentForm [type=submit]');assert.match((await warning).message(),/changed in another browser/);
   assert.equal(await second.locator('#studentDialog').evaluate(el=>el.open),true);
   assert.equal((await api('students')).data.find(p=>p.id===id).address,'North');
   const changes=(await api('school-backup')).data.archive.data.transport_route_changes.filter(r=>r.student_id===id);assert.equal(changes.length,3);
   console.log('PASS two browsers: stale append succeeds without reverting address, same-student stale edit rejected, no false route event');
  }finally{await browser.close();}
 }
})().catch(err=>{console.error(err);process.exitCode=1;});
