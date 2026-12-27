'use strict';
const assert=require('node:assert/strict'),{randomUUID}=require('node:crypto'),{Client}=require('pg'),jpeg=require('jpeg-js');
assert.equal(process.env.RF_DISPOSABLE,'yes');
const base='http://127.0.0.1:'+(process.env.PORT||5091)+'/',owner=process.env.RF_PLATFORM_OWNER_EMAIL,password='OwnerTest-password-very-secure!',code=process.env.RF_TEST_SETUP_CODE;
let cookie='';
async function call(path,method='GET',body,token='',expected=200,useOwner=false){
 const r=await fetch(base+'api/'+path,{method,headers:{Authorization:'Bearer '+token,'Content-Type':'application/json',...(useOwner&&cookie?{Cookie:cookie}:{})},body:body===undefined?undefined:JSON.stringify(body)});
 const j=await r.json();assert.equal(r.status,expected,path+' '+JSON.stringify(j));if(useOwner&&r.headers.get('set-cookie'))cookie=r.headers.get('set-cookie').split(';')[0];return j;
}
const control=(p,m='GET',b,s=200)=>call('platform-control/'+p,m,b,'',s,true);
// Synthetic image/vector only, never real school staff biometrics.
const enrollment={photo:'data:image/jpeg;base64,'+jpeg.encode({data:Buffer.alloc(100*100*4,200),width:100,height:100},85).data.toString('base64'),embedding:Array(1024).fill(0.5),consent:true,model:'human-3.3.6-faceres'};
const staff=(code)=>({name:'QA Staff '+code,code,role:'Teacher',...enrollment});
async function makeSchool(label){const email=randomUUID()+'@example.invalid',pass=randomUUID();await call('auth/signup','POST',{email,pass,inviteCode:process.env.SIGNUP_CODE});const {token}=await call('auth/login','POST',{email,pass});const req=(p,m='GET',b,s=200)=>call(p,m,b,token,s);await req('settings','POST',{school_name:label});return {email,pass,token,req};}
const add=(s,staffCode,status=200)=>s.req('staff-attendance/staff','POST',staff(staffCode),status);
(async()=>{
 const a=await makeSchool('Staff Quota A'),b=await makeSchool('Staff Quota B'),c=await makeSchool('Staff Quota C');
 if((await control('status')).setupRequired)await control('setup','POST',{email:owner,password,code});else await control('login','POST',{email:owner,password});
 const list=await control('schools'),id=s=>list.schools.find(x=>x.email===s.email).id;
 const aid=id(a),bid=id(b),cid=id(c);
 assert.equal(list.schools.find(x=>x.id===aid).staff_limit,null);
 const set=(s,schoolId,staffLimit,status=200)=>control('staff-limit','PUT',{email:s.email,schoolId,staffLimit},status);
 const usage=async(s,used,staff_limit)=>assert.deepEqual((await s.req('feature-access')).staffQuota,{used,staff_limit});
 await usage(a,0,null);await set(a,aid,-1,400);await set(a,aid,1.5,400);await set(a,aid,1000001,400);await set(a,bid,2,409);
 await call('platform-control/staff-limit','PUT',{email:a.email,schoolId:aid,staffLimit:10},a.token,401);
 const first=await add(a,'A1');await set(a,aid,2);await usage(a,1,2);
 const second=await add(a,'A2');await usage(a,2,2);
 const blocked=await add(a,'A3',409);assert.match(blocked.error,/Staff limit reached/);
 await add(b,'B1');await add(b,'B2');await add(b,'B3');await usage(b,3,null);
 await set(a,aid,1);await usage(a,2,1);
 // Existing face replacement, audit and edits remain possible above a lowered cap.
 await a.req('staff-attendance/staff/'+first.id+'/face','PUT',enrollment);
 await a.req('staff-attendance/staff/'+second.id,'PATCH',{archived:true});await usage(a,1,1);
 const db=new Client({connectionString:process.env.DATABASE_URL});await db.connect();
 try{
  await assert.rejects(db.query('UPDATE staff_attendance_people SET archived=false WHERE user_email=$1 AND id=$2',[a.email,second.id]),e=>e.code==='RF002');
  // Existing active records and archived rows remain editable; archived restore
  // inserts use zero seats, even when the school is at or above its cap.
  await db.query('UPDATE staff_attendance_people SET name=$3 WHERE user_email=$1 AND id=$2',[a.email,first.id,'QA Staff Edited']);
  const archived=randomUUID();await db.query('INSERT INTO staff_attendance_people(user_email,id,name,staff_code,archived) VALUES($1,$2,$3,$4,true)',[a.email,archived,'Historical staff','H-1']);await usage(a,1,1);
  await db.query("INSERT INTO staff_attendance_people(user_email,id,name,staff_code) VALUES($1,$2,$3,$4) ON CONFLICT(user_email,id) DO NOTHING",[a.email,first.id,'Existing staff','A1']);
  await assert.rejects(db.query('INSERT INTO staff_attendance_people(user_email,id,name,staff_code) VALUES($1,$2,$3,$4)',[a.email,randomUUID(),'Blocked direct insert','DIR']),e=>e.code==='RF002');
  let count=(await a.req('staff-attendance')).staff.find(p=>p.id===first.id).attendance_count;
  await a.req('staff-attendance/staff/'+first.id,'DELETE',{confirmCode:'A1',expectedRecordCount:count});await usage(a,0,1);
  await assert.rejects(db.query("INSERT INTO staff_attendance_people(user_email,id,name,staff_code) VALUES($1,$2,'Batch A','BA'),($1,$3,'Batch B','BB')",[a.email,randomUUID(),randomUUID()]),e=>e.code==='RF002');
  await usage(a,0,1); // Whole batch rolls back, not just the row that exceeded the cap.
  await db.query('UPDATE staff_attendance_people SET archived=false WHERE user_email=$1 AND id=$2',[a.email,second.id]);await usage(a,1,1);
  const backup=await a.req('school-backup');count=(await a.req('staff-attendance')).staff.find(p=>p.id===second.id).attendance_count;
  await a.req('staff-attendance/staff/'+second.id,'DELETE',{confirmCode:'A2',expectedRecordCount:count});await usage(a,0,1);
  await add(a,'A4');await usage(a,1,1);
  const restored=await a.req('school-restore','POST',{archive:backup.archive,signature:backup.signature},409);assert.match(restored.error,/Staff limit reached/);
  assert.equal((await a.req('staff-attendance')).staff.some(p=>p.id===second.id),false);await usage(a,1,1);
  const history=(await db.query('SELECT previous_limit,staff_limit FROM rf_school_staff_limit_history WHERE user_email=$1 ORDER BY id',[a.email])).rows;
  assert(history.some(x=>x.previous_limit===null&&x.staff_limit===2));assert(history.some(x=>x.previous_limit===2&&x.staff_limit===1));
 }finally{await db.end();}
 await set(c,cid,1);
 const race=await Promise.all(['C1','C2'].map(x=>fetch(base+'api/staff-attendance/staff',{method:'POST',headers:{Authorization:'Bearer '+c.token,'Content-Type':'application/json'},body:JSON.stringify(staff(x))})));
 assert.deepEqual(race.map(x=>x.status).sort(),[200,409]);await usage(c,1,1);
 await set(c,cid,0);await usage(c,1,0);await add(c,'C3',409);
 await set(c,cid,null);await add(c,'C4');await usage(c,2,null);
 console.log('PASS staff quotas: owner authorization and validation, tenant isolation, atomic enrollment, cap lowering, archive/delete seat release, unarchive guard, direct insert/replay, signed restore rollback, concurrent seat allocation and unlimited reset');
})().catch(e=>{console.error(e);process.exitCode=1;});
