'use strict';
const assert=require('node:assert/strict'),{randomUUID}=require('node:crypto'),jpeg=require('jpeg-js'),{Pool}=require('pg');
assert.equal(process.env.RF_DISPOSABLE,'yes');assert.equal(new URL(process.env.DATABASE_URL).hostname,'127.0.0.1');
const base='http://127.0.0.1:'+(process.env.PORT||5134)+'/',photo='data:image/jpeg;base64,'+jpeg.encode({width:100,height:100,data:Buffer.alloc(40000,220)},80).data.toString('base64');
(async()=>{
 let token='';const email=randomUUID()+'@example.invalid',pass=randomUUID(),a=randomUUID(),b=randomUUID(),c=randomUUID();
 async function call(path,method='GET',body,t=token,status=200){const r=await fetch(base+'api/'+path,{method,headers:{Authorization:'Bearer '+t,'Content-Type':'application/json'},body:body===undefined?undefined:JSON.stringify(body)});const d=await r.json();assert.equal(r.status,status,path+' '+JSON.stringify(d));return d;}
 await call('auth/signup','POST',{email,pass,inviteCode:process.env.SIGNUP_CODE});token=(await call('auth/login','POST',{email,pass})).token;
 const pupils=[{id:a,studentName:'Marked Pupil',fatherName:'Parent A',classSection:'5TH'},{id:b,studentName:'Transfer Pupil',fatherName:'Parent B',classSection:'5TH'},{id:c,studentName:'Early Transfer Pupil',fatherName:'Parent C',classSection:'5TH'}];
 await call('students','POST',{students:pupils});
 async function teacher(label,cls){
  const p=await call('staff-attendance/staff','POST',{name:label,code:label,photo,role:'Teacher',embedding:Array(1024).fill(.5),consent:true,model:'human-3.3.6-faceres'});
  const credentials=await call('portal-admin/credential','POST',{role:'staff',memberId:p.id,action:'reveal'});
  const u=(await call('portal/login','POST',{role:'staff',rollNumber:p.roll_number,password:credentials.password})).token;assert.equal(credentials.password,p.roll_number);await call('portal/password','POST',{password:'AttendanceTransfer2026!'},u,403);

  await call('portal-admin/class-teacher','POST',{staffId:p.id,classKey:cls});return u;
 }
 const oldTeacher=await teacher('OLD','5TH'),newTeacher=await teacher('NEW','6TH');
 const date=require('../school-data').todayInIndia();
 const get=(t,cls)=>call('portal/class-attendance?date='+date+'&classKey='+cls,'GET',undefined,t);
 const post=(t,cls,entries,status=200)=>call('portal/class-attendance','POST',{date,classKey:cls,entries},t,status);
 await call('students/'+c,'PATCH',{...pupils[2],classSection:'6TH'});
 assert((await get(newTeacher,'6TH')).students.some(x=>x.id===c));
 assert(!(await get(oldTeacher,'5TH')).students.some(x=>x.id===c));
 await post(oldTeacher,'5TH',[{studentId:a,status:'Present'}]);
 assert.equal((await get(oldTeacher,'5TH')).students.find(x=>x.id===b).status,'Not marked');
 await call('students/'+b,'PATCH',{...pupils[1],classSection:'6TH'});
 const old=(await get(oldTeacher,'5TH')).students,newRows=(await get(newTeacher,'6TH')).students;
 console.log('After mid-day transfer, old class sees saved pupil?',old.some(x=>x.id===b),'new class sees saved pupil?',newRows.some(x=>x.id===b));
 assert(old.some(x=>x.id===b));
 assert(!newRows.some(x=>x.id===b));
 await post(oldTeacher,'5TH',[{studentId:b,status:'Absent'}]);
 await post(newTeacher,'6TH',[{studentId:b,status:'Present'}],403);
 await post(newTeacher,'6TH',[{studentId:c,status:'Present'}]);
 const admin=await call('portal-admin/student-attendance?classKey=5TH&date='+date);
 assert.equal(admin.students.find(x=>x.id===b).status,'Absent');
 const db=new Pool({connectionString:process.env.DATABASE_URL});try{
  const record=await db.query('SELECT class_key,status FROM portal_student_attendance WHERE user_email=$1 AND student_id=$2 AND attendance_date=$3',[email,b,date]);assert.deepEqual(record.rows,[{class_key:'5TH',status:'Absent'}]);
 }finally{await db.end();}
 console.log('PASS same-day snapshot follows marking class after transfer, authorized old class teacher correction, new class cannot duplicate, transfer before marking follows new class.');
})().catch(e=>{console.error(e);process.exitCode=1;});
