'use strict';
const assert=require('node:assert/strict'),{randomUUID}=require('node:crypto'),{Pool}=require('pg'),academic=require('../academic-session');
assert.equal(process.env.RF_DISPOSABLE,'yes');assert.equal(new URL(process.env.DATABASE_URL).hostname,'127.0.0.1');
const base='http://127.0.0.1:'+(process.env.PORT||5145)+'/';
(async()=>{
 let token='';const email=randomUUID()+'@example.invalid',pass=randomUUID(),id=randomUUID();
 async function api(path,method='GET',body,status=200){const r=await fetch(base+'api/'+path,{method,headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},body:body===undefined?undefined:JSON.stringify(body)});const d=await r.json();assert.equal(r.status,status,path+' '+JSON.stringify(d));return d;}
 await api('auth/signup','POST',{email,pass,inviteCode:process.env.SIGNUP_CODE});token=(await api('auth/login','POST',{email,pass})).token;
 const year=academic.yearForDate(),prior=year-1,date=prior+'-10-01';
 const student={id,studentName:'Former Custom Class Pupil',fatherName:'Parent',classSection:'SPECIAL GROUP',newAdmission:false};
 await api('students','POST',{students:[student]});
 // Simulate a completed prior session with a genuine historical class roster.
 const db=new Pool({connectionString:process.env.DATABASE_URL});
 try{await db.query('UPDATE student_session_profiles SET start_year=$3 WHERE user_email=$1 AND student_id=$2',[email,id,prior]);}finally{await db.end();}
 await api('students');
 await api('students/'+id,'PATCH',{...student,classSection:'5TH'});
 const list=await api('portal-admin/student-attendance?date='+date);
 console.log('Historical unmarked custom-class available?',list.classes.includes('SPECIAL GROUP'));
 assert(list.classes.includes('SPECIAL GROUP'));
 const past=await api('portal-admin/student-attendance?date='+date+'&classKey='+encodeURIComponent('SPECIAL GROUP'));
 assert.equal(past.students.find(s=>s.id===id).status,null);
 const now=await api('portal-admin/student-attendance');
 assert(!now.classes.includes('SPECIAL GROUP'));
 console.log('PASS historical custom classes remain discoverable/readable even after no current pupils, and current class list unchanged.');
})().catch(e=>{console.error(e);process.exitCode=1;});
