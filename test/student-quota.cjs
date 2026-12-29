'use strict';
const assert=require('node:assert/strict'),{randomUUID}=require('node:crypto'),{chromium}=require('playwright-core'),{Client}=require('pg');
assert.equal(process.env.RF_DISPOSABLE,'yes');
const base='http://127.0.0.1:'+(process.env.PORT||5091)+'/',owner=process.env.RF_PLATFORM_OWNER_EMAIL,password='OwnerTest-password-very-secure!',code=process.env.RF_TEST_SETUP_CODE;
let cookie='';
async function call(path,method='GET',body,token='',expected=200,useOwner=false){
 const r=await fetch(base+'api/'+path,{method,headers:{Authorization:'Bearer '+token,'Content-Type':'application/json',...(useOwner&&cookie?{Cookie:cookie}:{})},body:body===undefined?undefined:JSON.stringify(body)});
 const j=await r.json();assert.equal(r.status,expected,path+' '+JSON.stringify(j));if(useOwner&&r.headers.get('set-cookie'))cookie=r.headers.get('set-cookie').split(';')[0];return j;
}
const control=(p,m='GET',b,s=200)=>call('platform-control/'+p,m,b,'',s,true);
const pupil=name=>({id:randomUUID(),studentName:name,fatherName:'Parent '+name,classSection:'5TH',newAdmission:false});
async function makeSchool(label){const email=randomUUID()+'@example.invalid',pass=randomUUID();await call('auth/signup','POST',{email,pass,inviteCode:process.env.SIGNUP_CODE});const {token}=await call('auth/login','POST',{email,pass});const req=(p,m='GET',b,s=200)=>call(p,m,b,token,s);await req('settings','POST',{school_name:label});return {email,pass,token,req};}
const add=(s,students,status=200)=>s.req('students','POST',{students,appendOnly:true},status);
(async()=>{
 const a=await makeSchool('Quota School A'),b=await makeSchool('Quota School B'),c=await makeSchool('Quota School C');
 if((await control('status')).setupRequired)await control('setup','POST',{email:owner,password,code});else await control('login','POST',{email:owner,password});
 const list=await control('schools');
 const aid=list.schools.find(x=>x.email===a.email).id,bid=list.schools.find(x=>x.email===b.email).id,cid=list.schools.find(x=>x.email===c.email).id;
 assert.equal(list.schools.find(x=>x.id===aid).student_limit,null);
 const set=(s,id,studentLimit,status=200)=>control('student-limit','PUT',{email:s.email,schoolId:id,studentLimit},status);
 await call('platform-control/student-limit','PUT',{email:a.email,schoolId:aid,studentLimit:100},a.token,401);
 await set(a,aid,-1,400);await set(a,aid,1.5,400);await set(a,bid,3,409);
 const p1=pupil('First'),p2=pupil('Second'),p3=pupil('Third');await add(a,[p1]);await set(a,aid,2);
 assert.deepEqual((await a.req('feature-access')).quota,{used:1,student_limit:2});
 // A batch larger than remaining seats is atomic, including roll numbers.
 await add(a,[p2,p3],409);assert.equal((await a.req('students')).length,1);
 await add(a,[p2]);await add(a,[p3],409);assert.equal((await a.req('students')).length,2);
 await add(b,[pupil('B1'),pupil('B2'),pupil('B3')]);assert.equal((await b.req('students')).length,3);
 assert.deepEqual((await b.req('feature-access')).quota,{used:3,student_limit:null});
 const backup=await a.req('school-backup');await set(a,aid,1);
 // Lowering limit never removes existing records or blocks their edit.
 const roster=await a.req('students');await a.req('students','POST',{students:roster.map(s=>s.id===p1.id?{...s,studentName:'Edited First'}:s)});
 assert.equal((await a.req('students')).length,2);
 await add(a,[p3],409);await a.req('students/'+p2.id,'DELETE');
 await a.req('school-restore','POST',{archive:backup.archive,signature:backup.signature},409);
 assert.equal((await a.req('students')).length,1);
 await a.req('migrate','POST',{students:[p3]},409);
 // Completed students retain history, but no longer use an active seat.
 const db=new Client({connectionString:process.env.DATABASE_URL});await db.connect();
 try{
  await db.query('UPDATE student_session_profiles SET completed=true WHERE user_email=$1 AND student_id=$2',[a.email,p1.id]);
  assert.deepEqual((await a.req('feature-access')).quota,{used:0,student_limit:1});
  await add(a,[p3]);assert.deepEqual((await a.req('feature-access')).quota,{used:1,student_limit:1});
  await assert.rejects(db.query('UPDATE student_session_profiles SET completed=false WHERE user_email=$1 AND student_id=$2',[a.email,p1.id]),/Student limit reached/);
  // Repeated academic.ensure seed inserts on existing completed rows must not fail.
  assert.equal((await a.req('students')).length,2);
 }finally{await db.end();}
 await set(c,cid,1);const x=pupil('Race A'),y=pupil('Race B');
 const concurrent=await Promise.all([x,y].map(student=>fetch(base+'api/students',{method:'POST',headers:{Authorization:'Bearer '+c.token,'Content-Type':'application/json'},body:JSON.stringify({students:[student],appendOnly:true})})));
 assert.deepEqual(concurrent.map(r=>r.status).sort(),[200,409]);assert.equal((await c.req('students')).length,1);
 await set(c,cid,0);assert.equal((await c.req('students')).length,1);await add(c,[pupil('Blocked')],409);
 const changed=(await control('history')).limitHistory;assert(changed.some(r=>r.user_email===a.email&&r.student_limit===1));
 console.log('PASS isolated configurable quotas, over-limit bulk rollback, regular add, edit existing, deletion frees seat, legacy migration and signed backup blocked, completed excludes, concurrent adds serialized, zero limit, history');
 if(process.env.CHROME){
  const browser=await chromium.launch({executablePath:process.env.CHROME,args:[...(await import('@sparticuz/chromium')).default.args,'--no-sandbox']});
  async function open(options){const ctx=await browser.newContext(options);await ctx.route('**/*',r=>r.request().url().startsWith(base)?r.continue():r.abort());return ctx.newPage();}
  try{
   const p=await open({viewport:{width:390,height:844}});await p.goto(base+'platform-control');await p.fill('#form [name=email]',owner);await p.fill('#form [name=password]',password);await p.click('#submit');await p.waitForSelector('#overviewStats .owner-stat');await p.click('[data-section=schools]');await p.waitForSelector('#schools button');await p.fill('#search',a.email);await p.locator('#schools button').click();await p.click('[data-detail=limits]');await p.waitForFunction(()=>quotaUsage.textContent.includes('1 / 1'));assert((await p.locator('#quotaUsage').innerText()).includes('Limit reached'));
   await p.fill('#studentLimit','3');p.once('dialog',d=>d.accept());await p.click('#saveStudentLimit');await p.waitForFunction(()=>quotaUsage.textContent.includes('1 / 3'));await p.locator('#ownerSaveFeedback[data-state=success] #ownerSaveDone').click();assert.equal((await a.req('feature-access')).quota.student_limit,3);
   const school=await open({viewport:{width:390,height:844},userAgent:'Mozilla/5.0 (Linux; Android 15) AppleWebKit/537.36 Chrome/131.0 Mobile Safari/537.36 ResultForgeAndroid/1.0.2'});await school.goto(base);await school.fill('#loginEmail',a.email);await school.fill('#loginPassword',a.pass);await school.click('#loginForm button[type=submit]');await school.waitForFunction(()=>document.querySelector('#rfStudentQuota')?.textContent.includes('1 / 3'));
   await p.fill('#studentLimit','1');p.once('dialog',d=>d.accept());await p.click('#saveStudentLimit');await p.waitForFunction(()=>quotaUsage.textContent.includes('1 / 1'));await p.locator('#ownerSaveFeedback[data-state=success] #ownerSaveDone').click();await school.waitForFunction(()=>rfStudentQuota.textContent.includes('Limit reached'),{},{timeout:25000});
   p.once('dialog',d=>d.accept());await p.click('#unlimitedStudents');await p.waitForFunction(()=>quotaUsage.textContent.includes('Unlimited'));await p.locator('#ownerSaveFeedback[data-state=success] #ownerSaveDone').click();await school.waitForFunction(()=>rfStudentQuota.hidden,{},{timeout:25000});assert(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+2));
   console.log('PASS owner phone layout, editable cap/unlimited, school Android live used/limit indication');
  }finally{await browser.close();}
 }else await set(a,aid,null);
 await add(a,[pupil('After upgrade')]);assert.equal((await a.req('feature-access')).quota.used,2);
})().catch(e=>{console.error(e);process.exitCode=1;});
