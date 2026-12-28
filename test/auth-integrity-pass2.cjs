'use strict';
// Overnight QA, always isolated.
const assert=require('node:assert/strict'),{randomUUID}=require('node:crypto'),{Pool}=require('pg');
assert.equal(process.env.RF_DISPOSABLE,'yes');assert.equal(new URL(process.env.DATABASE_URL).hostname,'127.0.0.1');
const base='http://127.0.0.1:'+process.env.PORT,db=new Pool({connectionString:process.env.DATABASE_URL,ssl:false});
let ownerCookie='';
async function req(p,m='GET',b,t='',cookie=''){
 const r=await fetch(base+p,{method:m,headers:{'Content-Type':'application/json',...(t?{Authorization:'Bearer '+t}:{}),...(cookie?{Cookie:cookie}:{})},body:b===undefined?undefined:JSON.stringify(b)});
 const text=await r.text();let data;try{data=JSON.parse(text)}catch{data=text}
 return {status:r.status,data,cookie:r.headers.get('set-cookie')?.split(';')[0]||''};
}
const owner=(p,m,b)=>req('/api/platform-control/'+p,m,b,'',ownerCookie);
const pass='OrdinaryTest12345!';
async function school(label){
 const email=randomUUID()+'@example.invalid';assert.equal((await req('/api/auth/signup','POST',{email,pass,inviteCode:process.env.SIGNUP_CODE})).status,200);
 const login=await req('/api/auth/login','POST',{email,pass});assert.equal(login.status,200);
 const id=randomUUID();assert.equal((await req('/api/students','POST',{students:[{id,studentName:label,fatherName:label+' Father',classSection:'5TH'}]},login.data.token)).status,200);
 const cred=await req('/api/portal-admin/credential','POST',{role:'student',memberId:id,action:'issue'},login.data.token);assert.equal(cred.status,200);
 const ml=await req('/api/portal/login','POST',{role:'student',studentName:label,fatherName:label+' Father',password:cred.data.password});assert.equal(ml.status,200);
 return {email,id,admin:login.data.token,adminCookie:login.cookie,member:ml.data.token,memberCookie:ml.cookie,studentName:label,fatherName:label+' Father',password:cred.data.password};
}
(async()=>{
 const ownerLogin=await req('/api/platform-control/setup','POST',{email:process.env.RF_PLATFORM_OWNER_EMAIL,password:'OwnerTest-password-very-secure!',code:process.env.RF_TEST_SETUP_CODE});
 ownerCookie=ownerLogin.cookie;assert.equal(ownerLogin.status,200);
 const a=await school('Alpha Test'),b=await school('Beta Test');
 const schools=(await owner('schools')).data.schools;
 for(const [s,slug] of [[a,'qa-alpha'],[b,'qa-beta']]){
  assert.equal((await owner('branding','PUT',{email:s.email,schoolId:schools.find(x=>x.email===s.email).id,enabled:true,slug,displayName:slug,primaryColor:'#123456',accentColor:'#345678'})).status,200);
 }
 // A token for Beta may not perform a write through Alpha's branded endpoint,
 // including revoking sessions. Manually present a valid token and verify.
 const betaPath='/school/qa-beta',alphaPath='/school/qa-alpha';
 const bl=await req(betaPath+'/api/portal/login','POST',{role:'student',studentName:b.studentName,fatherName:b.fatherName,password:b.password});
 const wrong=await req(alphaPath+'/api/portal/logout','POST',{role:'student'},bl.data.token);
 const after=await req(betaPath+'/api/portal/dashboard','GET',undefined,bl.data.token);
 assert.equal(wrong.status,401);assert.equal(after.status,200,'wrong school logout must not revoke the other school session');
 const stale=await req('/api/portal/logout','POST',{role:'student'},a.member,b.memberCookie);assert.equal(stale.status,200);assert.equal(stale.cookie,'');assert.equal((await req('/api/portal/dashboard','GET',undefined,b.member)).status,200);assert.equal((await req('/api/portal/dashboard','GET',undefined,a.member)).status,401);
 // Generate a valid backup (not modified) and then queue restore on the
 // account lock while suspension is being committed by the owner.
 const backup=await req('/api/school-backup','GET',undefined,a.admin);assert.equal(backup.status,200);
 assert.equal((await req('/api/students/'+a.id,'DELETE',undefined,a.admin)).status,200);
 const c=await db.connect();
 try{
  await c.query('BEGIN');
  await c.query('SELECT pg_advisory_xact_lock(hashtext($1))',[a.email]);
  await c.query('INSERT INTO rf_school_access_policy(user_email,suspended) VALUES($1,true) ON CONFLICT(user_email) DO UPDATE SET suspended=true',[a.email]);
  const restoring=req('/api/school-restore','POST',backup.data,a.admin);
  // Wait until the HTTP request has passed authorization against committed
  // state and blocked waiting for the account transaction lock.
  for(let i=0;i<100;i++){
   const found=(await c.query("SELECT count(*)::int AS n FROM pg_locks WHERE locktype='advisory' AND NOT granted")).rows[0].n;
   if(found)break;
   if(i===99)throw Error('Restore did not reach the waiting account lock');
   await new Promise(r=>setTimeout(r,20));
  }
  await c.query('COMMIT');
  const restore=await restoring;
  const present=(await db.query('SELECT count(*)::int AS n FROM students WHERE user_email=$1 AND id=$2',[a.email,a.id])).rows[0].n;
  assert.equal(restore.status,423);assert.equal(restore.data.code,'SCHOOL_ACCESS_BLOCKED');assert.equal(present,0,'suspended account must not restore a deleted record after waiting for the lock');
 }finally{try{await c.query('ROLLBACK')}catch{}c.release();}
 console.log('PASS wrong-brand member logout denied, stale bearer cannot delete independent member cookie, queued valid backup restore denied after suspension with no record resurrected');
})().catch(e=>{console.error(e);process.exitCode=1;}).finally(()=>db.end());
