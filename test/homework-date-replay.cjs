'use strict';
const assert=require('node:assert/strict'),crypto=require('node:crypto'),jpeg=require('jpeg-js'),{Pool}=require('pg'),school=require('../school-data'),academic=require('../academic-session');
assert.equal(process.env.RF_DISPOSABLE,'yes');assert.equal(new URL(process.env.DATABASE_URL).hostname,'127.0.0.1');
const base='http://127.0.0.1:'+(process.env.PORT||5135)+'/',photo='data:image/jpeg;base64,'+jpeg.encode({width:100,height:100,data:Buffer.alloc(40000,220)},80).data.toString('base64');
(async()=>{
 let token='';const email=crypto.randomUUID()+'@example.invalid',pass=crypto.randomUUID(),sid=crypto.randomUUID();
 async function call(path,method='GET',body,t=token,status=200){const r=await fetch(base+'api/'+path,{method,headers:{Authorization:'Bearer '+t,'Content-Type':'application/json'},body:body===undefined?undefined:JSON.stringify(body)});const d=await r.json();assert.equal(r.status,status,path+' '+JSON.stringify(d));return d;}
 await call('auth/signup','POST',{email,pass,inviteCode:process.env.SIGNUP_CODE});token=(await call('auth/login','POST',{email,pass})).token;
 await call('students','POST',{students:[{id:sid,studentName:'Homework Student',fatherName:'Parent',classSection:'5TH'}]});
 const p=await call('staff-attendance/staff','POST',{name:'Homework Teacher',code:'HW',role:'Teacher',photo,consent:true,embedding:Array(1024).fill(.5),model:'human-3.3.6-faceres'});
 const credentials=await call('portal-admin/credential','POST',{role:'staff',memberId:p.id,action:'reveal'}),staff=(await call('portal/login','POST',{role:'staff',rollNumber:p.roll_number,password:credentials.password})).token;assert.equal(credentials.password,p.roll_number);await call('portal/password','POST',{password:'AuditPassword2026!'},staff,403);

 const assigned=await call('portal-admin/assignment','POST',{staffId:p.id,classKey:'5TH',subject:'English'});
 const assignment=(await call('portal-admin')).assignments.find(x=>x.staff_id===p.id);
 const year=academic.yearForDate(),today=school.todayInIndia(),nextSession=(year+1)+'-04-01';
 const errors=[];
 try{await call('portal/homework','POST',{assignmentId:assignment.id,title:'Wrong session',details:'No',dueDate:nextSession},staff,400);}catch(e){errors.push(e.message);console.log('Legacy route accepts post-session due date:',e.message);}
 // Represent a successful request from a previous day with a lost response.
 // Use the existing exact prior hash and row schema; no production or clock change.
 const yesterday=new Date(Date.parse(today)-86400000).toISOString().slice(0,10),lastYear=Number(school.academicYearForDate(yesterday).slice(0,4)),reqId=crypto.randomUUID(),classKey='5TH';
 const entries=[{subject:'English',details:'Review lesson',dueDate:yesterday}],normalized=[{subject:'English',key:'ENGLISH',title:'English homework',details:'Review lesson',due:yesterday}];
 const hash=crypto.createHash('sha256').update(JSON.stringify({classKey,yr:lastYear,entries:normalized})).digest('hex');
 const db=new Pool({connectionString:process.env.DATABASE_URL});
 try{
  await db.query('INSERT INTO portal_homework_batches(user_email,staff_id,request_id,payload_hash,entry_count) VALUES($1,$2,$3,$4,1)',[email,p.id,reqId,hash]);
  await db.query('INSERT INTO portal_homework(user_email,id,staff_id,session_year,class_key,subject_key,subject_name,teacher_name,title,details,due_date) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)',[email,crypto.randomUUID(),p.id,lastYear,classKey,'ENGLISH','English','Homework Teacher','English homework','Review lesson',yesterday]);
 }finally{await db.end();}
 try{const retry=await call('portal/homework/batch','POST',{classKey,requestId:reqId,entries},staff);assert(retry.already&&retry.saved===1);}
 catch(e){errors.push(e.message);console.log('Existing expired-due request cannot be safely retried:',e.message);}
 if(errors.length)assert.fail(errors.join('\n'));
 await call('portal/homework/batch','POST',{classKey,requestId:crypto.randomUUID(),entries},staff,400);
 await call('portal/homework/batch','POST',{classKey,requestId:reqId,entries:[{...entries[0],details:'Changed'}]},staff,409);
 // Test the same compatibility when the published batch belongs to last school year.
 const oldDue=year+'-03-31',oldReq=crypto.randomUUID(),oldEntries=[{...entries[0],dueDate:oldDue}],oldNormalized=[{...normalized[0],due:oldDue}],oldHash=crypto.createHash('sha256').update(JSON.stringify({classKey,yr:year-1,entries:oldNormalized})).digest('hex');
 const db2=new Pool({connectionString:process.env.DATABASE_URL});
 try{await db2.query('INSERT INTO portal_homework_batches(user_email,staff_id,request_id,payload_hash,entry_count) VALUES($1,$2,$3,$4,1)',[email,p.id,oldReq,oldHash]);}
 finally{await db2.end();}
 const priorYearRetry=await call('portal/homework/batch','POST',{classKey,requestId:oldReq,entries:oldEntries},staff);assert(priorYearRetry.already);
 await call('portal/homework/batch','POST',{classKey,requestId:crypto.randomUUID(),entries:oldEntries},staff,400);
 console.log('PASS legacy route session end enforced and already-saved previous-day batch remains exactly replayable, new past dates and changed replay rejected.');
})().catch(e=>{console.error(e);process.exitCode=1;});
