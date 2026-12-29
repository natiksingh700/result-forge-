'use strict';
const assert=require('node:assert/strict'),{randomUUID}=require('node:crypto'),jpeg=require('jpeg-js');
assert.equal(process.env.RF_DISPOSABLE,'yes');assert.equal(new URL(process.env.DATABASE_URL).hostname,'127.0.0.1');
const base='http://127.0.0.1:'+(process.env.PORT||5152)+'/',photo='data:image/jpeg;base64,'+jpeg.encode({width:100,height:100,data:Buffer.alloc(40000,220)},80).data.toString('base64');
(async()=>{
 let token='';const email=randomUUID()+'@example.invalid',pass=randomUUID(),sid=randomUUID();
 async function call(path,method='GET',body,t=token,status=200){const r=await fetch(base+'api/'+path,{method,headers:{Authorization:'Bearer '+t,'Content-Type':'application/json'},body:body===undefined?undefined:JSON.stringify(body)});const d=await r.json();assert.equal(r.status,status,path+' '+JSON.stringify(d));return d;}
 await call('auth/signup','POST',{email,pass,inviteCode:process.env.SIGNUP_CODE});token=(await call('auth/login','POST',{email,pass})).token;
 let state=await call('school-records');
 await call('school-records','PUT',{version:state.version,payload:{...state.payload,cards:[],templates:{},fees:{},classes:[],subjects:{'5TH':['Art','Math']}}});
 await call('students','POST',{students:[{id:sid,studentName:'Homework QA Pupil',fatherName:'Parent',classSection:'5TH'}]});
 const staff=await call('staff-attendance/staff','POST',{name:'Homework QA',code:'HWQA',photo,role:'Teacher',embedding:Array(1024).fill(.5),consent:true,model:'human-3.3.6-faceres'});
 const pw=await call('portal-admin/credential','POST',{role:'staff',memberId:staff.id,action:'reveal'}),teacher=(await call('portal/login','POST',{role:'staff',rollNumber:staff.roll_number,password:pw.password})).token;

 await call('portal/password','POST',{password:'ValidHomework2026!'},teacher,403);const studentPw=await call('portal-admin/credential','POST',{role:'student',memberId:sid,action:'issue'}),student=(await call('portal/login','POST',{role:'student',studentName:'Homework QA Pupil',fatherName:'Parent',password:studentPw.password})).token;
 await call('portal-admin/assignment','POST',{staffId:staff.id,classKey:'5TH',subject:'Art'});
 await call('portal-admin/assignment','POST',{staffId:staff.id,classKey:'5TH',subject:'Math'});
 const assignments=(await call('portal-admin')).assignments,art=assignments.find(x=>x.subject_name==='Art'),math=assignments.find(x=>x.subject_name==='Math'),due=require('../school-data').todayInIndia();
 await call('portal/homework','POST',{assignmentId:art.id,title:'Existing art',details:'Saved before retirement',dueDate:due},teacher);
 state=await call('school-records');
 await call('school-records','PUT',{version:state.version,payload:{...state.payload,subjects:{'5TH':['Math']}}});
 // Old preset remains but must not let a retired subject be published through legacy API.
 await call('portal/homework','POST',{assignmentId:art.id,title:'Invalid new art',details:'Retired subject',dueDate:due},teacher,400);
 await call('portal-admin/assignment','POST',{staffId:staff.id,classKey:'5TH',subject:'Fake subject'},token,400);
 await call('portal/homework','POST',{assignmentId:math.id,title:'Valid math',details:'Still configured',dueDate:due},teacher);
 const dashboard=await call('portal/dashboard','GET',undefined,student);assert.deepEqual(dashboard.homework.map(x=>x.title).sort(),['Existing art','Valid math']);
 console.log('PASS legacy homework enforces current class subject; valid old presets still usable and historical homework retained.');
})().catch(e=>{console.error(e);process.exitCode=1;});
