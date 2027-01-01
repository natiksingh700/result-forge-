'use strict';
const assert=require('node:assert/strict'),{randomUUID,createHmac}=require('node:crypto'),{chromium}=require('playwright-core'),jpeg=require('jpeg-js'),school=require('../school-data'),academic=require('../academic-session'),del=require('../school-deletion'),{Client}=require('pg');
assert.equal(process.env.RF_DISPOSABLE,'yes');
const base='http://127.0.0.1:'+(process.env.PORT||5091)+'/',owner=process.env.RF_PLATFORM_OWNER_EMAIL,password='OwnerTest-password-very-secure!',setup=process.env.RF_TEST_SETUP_CODE,today=school.todayInIndia(),year=academic.yearLabel(academic.yearForDate());
let cookie='';
async function call(path,method='GET',body,token='',expected=200,useOwner=false){
 const r=await fetch(base+'api/'+path,{method,headers:{Authorization:'Bearer '+token,'Content-Type':'application/json',...(useOwner&&cookie?{Cookie:cookie}:{})},body:body===undefined?undefined:JSON.stringify(body)});
 const j=await r.json();assert.equal(r.status,expected,path+' '+JSON.stringify(j));if(useOwner&&r.headers.get('set-cookie'))cookie=r.headers.get('set-cookie').split(';')[0];return j;
}
const control=(p,m='GET',b,s=200)=>call('platform-control/'+p,m,b,'',s,true);
async function makeSchool(){
 const email=randomUUID()+'@example.invalid',pass=randomUUID();await call('auth/signup','POST',{email,pass,inviteCode:process.env.SIGNUP_CODE});const {token}=await call('auth/login','POST',{email,pass});const req=(p,m='GET',b,s=200)=>call(p,m,b,token,s);
 await req('settings','POST',{school_name:'Same School Name'});
 const id=randomUUID();await req('students','POST',{students:[{id,studentName:'Same Student',fatherName:'Parent',classSection:'5TH',feeAmount:12000,newAdmission:false}]});
 await req('fee-ledger/'+id+'/payments','POST',{academicYear:year,paymentDate:today,paymentTime:'00:00',paymentMode:'Cash',amount:500,requestId:randomUUID()},201);
 const studentPass=await req('portal-admin/credential','POST',{role:'student',memberId:id,action:'issue'}),student=(await call('portal/login','POST',{role:'student',studentName:'Same Student',fatherName:'Parent',password:studentPass.password})).token;
 const photo='data:image/jpeg;base64,'+jpeg.encode({width:100,height:100,data:Buffer.alloc(40000,220)},80).data.toString('base64');
 await req('staff-attendance/directory-categories','POST',{label:'Operations'});
 const staff=await req('staff-attendance/staff','POST',{directoryCategory:'operations',secondaryRole:'Material records',name:'Same Teacher',code:'T1',role:'Teacher',photo,consent:true,embedding:Array(1024).fill(.5),model:'human-3.3.6-faceres'});
 const initial=await req('portal-admin/credential','POST',{role:'staff',memberId:staff.id,action:'reveal'}),staffToken=(await call('portal/login','POST',{role:'staff',rollNumber:staff.roll_number,password:initial.password})).token;await call('portal/password','POST',{password:'TeacherTestPassword123!'},staffToken,403);

 const stockId=randomUUID();await req('supply/uniform/stock','PUT',{id:stockId,requestId:randomUUID(),version:0,item:'QA Shirt',size:30,remaining:5,unitPrice:500,note:'QA stock'});await req('supply/uniform/issue','POST',{requestId:randomUUID(),stockId,studentId:id,quantity:1,amount:500,paidAmount:0},201);
 await req('portal-admin/class-teacher','POST',{classKey:'5TH',staffId:staff.id});
 await call('portal/class-attendance','POST',{classKey:'5TH',date:today,entries:[{studentId:id,status:'Present'}]},staffToken);
 await call('portal/daily-reports','POST',{date:today,classKey:'5TH',subject:'English',details:'Reading practice'},staffToken);
 return {id,email,pass,token,req,student,studentPassword:studentPass.password,staffToken,roll:staff.roll_number};
}
async function counts(db,email){const sql='SELECT '+del.order.map((t,i)=>'(SELECT count(*)::int FROM public."'+t+'" WHERE lower(btrim("'+del.emailColumn(t)+'"))=$1) AS t'+i).join(',');return Object.values((await db.query(sql,[email])).rows[0]);}
(async()=>{
 const a=await makeSchool(),b=await makeSchool();const db=new Client({connectionString:process.env.DATABASE_URL});await db.connect();
 try{
  await del.inventory(db);assert.equal(del.order.length,80);
  for(const x of [a,b]){const driver=await x.req('staff-attendance/staff','POST',{name:'QA Driver',code:'D1',role:'Driver'});const login=await call('portal/login','POST',{role:'staff',rollNumber:driver.roll_number,password:driver.roll_number});await call('portal/driver-location/start','POST',{shareId:randomUUID(),consent:true,latitude:27.3,longitude:77.7,accuracy:25,timestamp:Date.now()},login.token);}
  for(const x of [a,b])await x.req('portal-admin/notices','POST',{id:randomUUID(),title:'School notice',message:'School only'});
  for(const x of [a,b])await db.query("INSERT INTO staff_attendance_review_requests(user_email,staff_id,attendance_date,phase,requested_at,generation) SELECT user_email,id,current_date,'entry',now(),0 FROM staff_attendance_people WHERE user_email=$1",[x.email]);
  for(const x of [a,b]){const g=randomUUID();await db.query("INSERT INTO family_fee_groups(user_email,id,academic_year,name,mode,amount) VALUES($1,$2,$3,'Family QA','annual',12000)",[x.email,g,year]);await db.query("INSERT INTO family_fee_members(user_email,student_id,academic_year,group_id,net_share,opening_share,name,class_name) VALUES($1,$2,$3,$4,12000,12000,'Same Student','5TH')",[x.email,x.id,year,g]);const pay=randomUUID();await db.query("INSERT INTO family_fee_extra_payments(user_email,payment_id,group_id,amount,original_total,member_count) VALUES($1,$2,$3,100,100,2)",[x.email,pay,g]);await db.query("INSERT INTO report_entries(user_email,id,direction,name,purpose,amount,entry_date,entry_time,mode,class_name,reference,notes,party_type) VALUES($1,$2,'in','Family QA','Family fee extra',100,$3,'00:00','Cash','','','','other')",[x.email,pay,today]);}
  for(const x of [a,b])await db.query("INSERT INTO former_due_accounts(user_email,id,academic_year,name,total) VALUES($1,$2,'2025-2026','Former QA',1000)",[x.email,randomUUID()]);
  for(const x of [a,b])await db.query("INSERT INTO portal_staff_password_runs(user_email,operation_id,cursor,result) VALUES($1,$2,'',$3::jsonb)",[x.email,randomUUID(),JSON.stringify({processed:1,next:null})]);
  if((await control('status')).setupRequired)await control('setup','POST',{email:owner,password,code:setup});else await control('login','POST',{email:owner,password});
  const list=await control('schools'),selected=list.schools.find(s=>s.email===a.email),second=list.schools.find(s=>s.email===b.email);
  assert.equal(selected.name,second.name);assert.notEqual(selected.id,second.id);
  await control('lock','PUT',{email:a.email,feature:'homework',locked:true});await control('lock','PUT',{email:b.email,feature:'staff_reports',locked:true});
  await control('student-limit','PUT',{email:a.email,schoolId:selected.id,studentLimit:10});await control('student-limit','PUT',{email:b.email,schoolId:second.id,studentLimit:20});
  await control('staff-limit','PUT',{email:a.email,schoolId:selected.id,staffLimit:10});await control('staff-limit','PUT',{email:b.email,schoolId:second.id,staffLimit:20});
  await control('school-access','PUT',{email:a.email,schoolId:selected.id,suspended:false,expiresOn:null});
  await db.query("UPDATE driver_live_locations SET expires_at=now()+interval '10 minutes' WHERE user_email=ANY($1::text[])",[[a.email,b.email]]);
  const beforeA=await counts(db,a.email),beforeB=await counts(db,b.email);assert(beforeA.filter(x=>x>0).length>10);
  const payload={email:a.email,schoolId:selected.id,confirmEmail:a.email,password,permanent:true};
  await call('platform-control/school','DELETE',payload,a.token,401);
  await control('school','DELETE',{...payload,confirmEmail:b.email},400);
  await control('school','DELETE',{...payload,permanent:false},400);
  await control('school','DELETE',{...payload,password:'incorrect'},403);
  await control('school','DELETE',{...payload,schoolId:second.id},409);
  await control('school','DELETE',{...payload,email:'demo@school.com',confirmEmail:'demo@school.com'},400);
  assert.deepEqual(await counts(db,a.email),beforeA);
  // Exercise real owner UI: cancel without changing either school; delete requires
  // typed email, password and checkbox, then removes selected school only.
  if(process.env.CHROME){
   const browser=await chromium.launch({executablePath:process.env.CHROME,args:[...(await import('@sparticuz/chromium')).default.args,'--no-sandbox']});
   try{
    const ctx=await browser.newContext({viewport:{width:390,height:844},userAgent:'Mozilla/5.0 (Linux; Android 15) AppleWebKit/537.36 Chrome/131.0 Mobile Safari/537.36'});await ctx.route('**/*',r=>r.request().url().startsWith(base)?r.continue():r.abort());const p=await ctx.newPage();await p.goto(base+'platform-control');await p.fill('#form [name=email]',owner);await p.fill('#form [name=password]',password);await p.click('#submit');await p.waitForSelector('#overviewStats .owner-stat');await p.click('[data-section=schools]');await p.waitForSelector('#schools button');await p.fill('#search',a.email);await p.locator('#schools button').click();await p.click('[data-detail=danger]');await p.click('#deleteSchool');await p.waitForSelector('#deleteDialog[open]');assert(await p.locator('#confirmDelete').isDisabled());assert((await p.locator('#deleteTarget').innerText()).includes(a.email));await p.click('#cancelDelete');assert.equal(await p.locator('#deleteDialog[open]').count(),0);assert.deepEqual(await counts(db,a.email),beforeA);
    await p.click('#deleteSchool');await p.fill('#deleteForm [name=confirmEmail]',b.email);await p.fill('#deleteForm [name=password]',password);await p.check('#deleteForm [name=permanent]');assert(await p.locator('#confirmDelete').isDisabled());await p.fill('#deleteForm [name=confirmEmail]',a.email);assert.equal(await p.locator('#confirmDelete').isDisabled(),false);await p.click('#confirmDelete');await p.waitForFunction(()=>document.querySelector('#status').textContent.includes('permanently deleted'),{},{timeout:30000});await p.waitForFunction(()=>!document.querySelector('#deleteDialog').open);assert(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+2));console.log('PASS mobile owner dialog cancel, exact email, password, checkbox and permanent delete');
   }finally{await browser.close();}
  }else await control('school','DELETE',payload);
  assert((await counts(db,a.email)).every(x=>x===0),'all 80 tenant tables must be clear');
  assert.deepEqual(await counts(db,b.email),beforeB,'other school must remain unchanged');
  assert(await del.isDeleted(db,a.email));
  assert(!(await control('schools')).schools.some(s=>s.email===a.email));assert((await control('schools')).schools.some(s=>s.email===b.email));
  // Old sessions, old credentials, and re-registration cannot recreate deleted data.
  await a.req('students','GET',undefined,401);
  const data=Buffer.from(JSON.stringify({email:a.email,exp:Math.floor(Date.now()/1000)+600})).toString('base64url'),legacy=data+'.'+createHmac('sha256',process.env.AUTH_TOKEN_SECRET).update(data).digest('base64url');await call('students','GET',undefined,legacy,401);
  await call('portal/dashboard','GET',undefined,a.staffToken,401);await call('portal/dashboard','GET',undefined,a.student,401);
  await call('auth/login','POST',{email:a.email,pass:a.pass},'',401);await call('auth/signup','POST',{email:a.email,pass:a.pass,inviteCode:process.env.SIGNUP_CODE},'',403);
  await call('portal/login','POST',{role:'staff',rollNumber:a.roll,password:a.roll},'',401);await call('portal/login','POST',{role:'student',studentName:'Same Student',fatherName:'Parent',password:a.studentPassword},'',401);
  await assert.rejects(db.query('INSERT INTO school_records(user_email,payload) VALUES($1,$2)',[a.email,{}]),/permanently deleted/);
  assert.equal((await b.req('students')).length,1);assert.equal(+(await b.req('fee-ledger/'+b.id)).payments[0].amount,500);assert.equal((await call('portal/dashboard','GET',undefined,b.student)).todayAttendance.status,'Present');
  // Future tenant tables cannot silently escape the purge allowlist.
  await db.query('CREATE TABLE qa_unknown_tenant(user_email text)');
  try{await control('school','DELETE',{email:b.email,schoolId:second.id,confirmEmail:b.email,password,permanent:true},503);assert.equal((await b.req('students')).length,1);}finally{await db.query('DROP TABLE qa_unknown_tenant');}
  console.log('PASS permanent removal across 80 scoped tables, identical school names remain isolated, original credentials/sessions denied, re-registration and orphan writes blocked, unknown table fails closed, owner preserved');
 }finally{await db.end();}
})().catch(e=>{console.error(e);process.exitCode=1;});
