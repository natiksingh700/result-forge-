'use strict';
const assert=require('node:assert/strict'),{randomUUID,createHash,createHmac}=require('node:crypto'),bcrypt=require('bcrypt'),{Pool}=require('pg'),jpeg=require('jpeg-js');
assert.equal(process.env.RF_DISPOSABLE,'yes');
const base='http://127.0.0.1:'+(process.env.PORT||5091)+'/api/';
async function call(path,method='GET',body,token='',status=200){const response=await fetch(base+path,{method,headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},body:body===undefined?undefined:JSON.stringify(body)});const result=await response.json();assert.equal(response.status,status,path+' '+JSON.stringify(result));return result;}
async function makeSchool(){
 const email=randomUUID()+'@example.invalid',pass=randomUUID(),id=randomUUID();
 await call('auth/signup','POST',{email,pass,inviteCode:process.env.SIGNUP_CODE});
 const {token}=await call('auth/login','POST',{email,pass}),api=(path,method,body,status)=>call(path,method,body,token,status);
 await api('students','POST',{students:[{id,studentName:'Same Student',fatherName:'Same Father',classSection:'5TH'}]});
 const roll=(await api('portal-admin')).students.find(x=>x.id===id).roll_number;
 return {email,id,roll,api};
}
(async()=>{
 const a=await makeSchool(),b=await makeSchool();assert.match(a.roll,/^[0-9]{12}$/);assert.notEqual(a.roll,b.roll);
 const cred=(school,action)=>school.api('portal-admin/credential','POST',{role:'student',memberId:school.id,action});
 const login=(password,expected=200)=>call('portal/login','POST',{role:'student',studentName:'same student',fatherName:'same father',password},'',expected);
 for(const school of [a,b]){const issued=await cred(school,'issue');assert.equal(issued.password,school.roll);assert.equal(issued.passwordIsRollNumber,true);const logged=await login(school.roll);const profile=await call('portal/dashboard','GET',undefined,logged.token);assert.equal(profile.member.id,school.id);}
 await a.api('portal-admin/credential','POST',{role:'student',memberId:b.id,action:'reset'},404);
 const db=new Pool({connectionString:process.env.DATABASE_URL,ssl:{rejectUnauthorized:false}});try{
  const legacy='LegacyRandomPassword123!',hash=await bcrypt.hash(legacy,10),key=createHash('sha256').update('rf-portal-v1:'+process.env.AUTH_TOKEN_SECRET).digest(),finger=createHmac('sha256',key).update('student:'+legacy).digest('hex');
  await db.query("UPDATE portal_credentials SET password_hash=$1,student_lookup=$2,temporary_password=null WHERE user_email=$3 AND role='student' AND member_id=$4",[hash,finger,a.email,a.id]);
  const old=await login(legacy);await login(a.roll,401);
  const reset=await cred(a,'reset');assert.equal(reset.password,a.roll);await login(legacy,401);await call('portal/dashboard','GET',undefined,old.token,401);assert.equal((await call('portal/dashboard','GET',undefined,(await login(a.roll)).token)).member.id,a.id);
  const photo='data:image/jpeg;base64,'+jpeg.encode({width:100,height:100,data:Buffer.alloc(40000,220)},80).data.toString('base64');
  const staff=await a.api('staff-attendance/staff','POST',{name:'Test Teacher',code:'01',role:'Teacher',photo,consent:true,embedding:Array(1024).fill(.5),model:'human-3.3.6-faceres'});
  const sc=await a.api('portal-admin/credential','POST',{role:'staff',memberId:staff.id,action:'reveal'});assert.equal(sc.password,staff.roll_number);assert.equal(sc.passwordIsRollNumber,true);
  const staffLogin=(password,status=200)=>call('portal/login','POST',{role:'staff',rollNumber:staff.roll_number,password},'',status);
  const firstStaff=await staffLogin(sc.password);assert.equal(firstStaff.mustChange,false);await call('portal/dashboard','GET',undefined,firstStaff.token);await call('portal/password','POST',{password:'PrivateStaffPassword123!'},firstStaff.token,403);await staffLogin('PrivateStaffPassword123!',401);
  assert.equal((await a.api('portal-admin/credential','POST',{role:'staff',memberId:staff.id,action:'reveal'})).password,staff.roll_number);await call('portal/dashboard','GET',undefined,firstStaff.token);
  const staffReset=await a.api('portal-admin/credential','POST',{role:'staff',memberId:staff.id,action:'reset'});assert.equal(staffReset.password,staff.roll_number);await staffLogin('PrivateStaffPassword123!',401);await call('portal/dashboard','GET',undefined,firstStaff.token,401);assert.equal((await staffLogin(staff.roll_number)).mustChange,false);
 }finally{await db.end();}
 console.log('PASS student passwords equal their roll numbers on issue/reset; same-name school isolation, legacy login until reset, session revocation and permanent staff roll-number issue/reset, password change refused and session revocation');
})().catch(e=>{console.error(e);process.exitCode=1;});
