'use strict';
const assert=require('node:assert/strict'),{randomUUID}=require('node:crypto'),{Client}=require('pg'),school=require('../school-data');
assert.equal(process.env.RF_DISPOSABLE,'yes');assert.equal(new URL(process.env.DATABASE_URL).hostname,'127.0.0.1');
const origin='http://127.0.0.1:'+(process.env.PORT||5091)+'/',email=randomUUID()+'@example.invalid',pass=randomUUID(),id=randomUUID(),blank=randomUUID(),today=school.todayInIndia();let token='';
async function api(path,method='GET',body,status,auth=token){const r=await fetch(origin+'api/'+path,{method,headers:{Authorization:'Bearer '+auth,'Content-Type':'application/json'},body:JSON.stringify(body)});const data=await r.json();assert(status?r.status===status:r.ok,path+' '+r.status+' '+JSON.stringify(data));return data;}
(async()=>{
 await api('auth/signup','POST',{email,pass,inviteCode:process.env.SIGNUP_CODE});token=(await api('auth/login','POST',{email,pass})).token;
 const base={id,studentName:'Birth QA',classSection:'5TH',newAdmission:true,admissionDate:today,fatherName:'Parent QA',motherName:'Mother QA',admitCardNo:'DOB-1'};
 await api('students','POST',{students:[{...base,dob:'2099-01-01'}]},400);
 await api('students','POST',{students:[{...base,dob:today}]},400);
 await api('migrate','POST',{students:[{...base,dob:today}]},400);
 const noDob={...base,id:blank,studentName:'No DOB QA',admitCardNo:'DOB-2',fatherName:'Father Other',motherName:'Mother Other'};
 await api('students','POST',{students:[{...base,dob:'01-01-2015'},noDob]});
 await api('students/'+id,'PATCH',{...base,dob:'2099-01-01'},400);
 await api('students/'+id,'PATCH',{...base,dob:today},400);
 await api('students/'+id,'PATCH',{...base,admissionDate:'2014-01-01',newAdmission:false,dob:'01-01-2015'},400);
 const roster=await api('students');await api('students','POST',{students:roster.map(s=>s.id===id?{...s,dob:today}:s)},400);
 const db=new Client({connectionString:process.env.DATABASE_URL});await db.connect();try{
  // Simulate an existing pre-fix invalid date; unrelated edits must remain possible.
  await db.query('UPDATE students SET dob=$3 WHERE user_email=$1 AND id=$2',[email,id,'2099-01-01']);
  const legacy=await api('students');
  await api('students','POST',{students:legacy.map(s=>s.id===blank?{...s,studentName:'No DOB QA Edited'}:s)});
  await api('students/'+id,'PATCH',{...base,studentName:'Birth QA Edited',dob:'2099-01-01'});
  assert.equal((await api('students')).find(s=>s.id===id).dob,'2099-01-01');
  await api('students/'+id,'PATCH',{...base,dob:'2015-01-01'});
 }finally{await db.end();}
 const credentials=await api('portal-admin/credential','POST',{role:'student',memberId:blank,action:'issue'});
 const member=await api('portal/login','POST',{role:'student',studentName:'No DOB QA Edited',fatherName:noDob.fatherName,password:credentials.password},undefined,'');
 await api('portal/profile','PATCH',{dob:today},400,member.token);
 await api('portal/profile','PATCH',{dob:'2015-02-15'},undefined,member.token);
 assert.equal((await api('students')).find(s=>s.id===blank).dob,'2015-02-15');
 console.log('PASS admin add/edit/import/migrate cannot accept future DOB or birth at/after admission; legacy-invalid unrelated edits and correction; member profile timeline guard');
})().catch(e=>{console.error(e);process.exitCode=1;});
