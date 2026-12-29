'use strict';
const assert=require('node:assert/strict'),{randomUUID}=require('node:crypto'),jpeg=require('jpeg-js'),{chromium}=require('playwright-core');
assert.equal(process.env.RF_DISPOSABLE,'yes');assert.equal(new URL(process.env.DATABASE_URL).hostname,'127.0.0.1');
const base='http://127.0.0.1:'+(process.env.PORT||5091)+'/',today=require('../school-data').todayInIndia(),ua='Mozilla/5.0 (Linux; Android 15) AppleWebKit/537.36 Chrome/131.0 Mobile Safari/537.36 ResultForgeAndroid/1.0.2';
async function call(path,method='GET',body,token=''){const r=await fetch(base+'api/'+path,{method,headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},body:body===undefined?undefined:JSON.stringify(body)}),j=await r.json();assert(r.ok,path+' '+r.status+' '+JSON.stringify(j));return j;}
(async()=>{
 const email=randomUUID()+'@example.invalid',pass=randomUUID(),ids=[randomUUID(),randomUUID(),randomUUID()],names=['Alpha Pupil','Beta Pupil','Gamma Pupil'],photo='data:image/jpeg;base64,'+jpeg.encode({width:100,height:100,data:Buffer.alloc(40000,220)},80).data.toString('base64');
 await call('auth/signup','POST',{email,pass,inviteCode:process.env.SIGNUP_CODE});const token=(await call('auth/login','POST',{email,pass})).token,req=(p,m,b)=>call(p,m,b,token);
 await req('students','POST',{students:ids.map((id,i)=>({id,studentName:names[i],fatherName:'Parent '+i,classSection:'5TH'}))});
 const teacher=await req('staff-attendance/staff','POST',{name:'Tick Teacher',code:'T1',role:'Teacher',photo,consent:true,embedding:Array(1024).fill(.5),model:'human-3.3.6-faceres'});
 await req('portal-admin/class-teacher','POST',{classKey:'5TH',staffId:teacher.id});
 const initial=await req('portal-admin/credential','POST',{role:'staff',memberId:teacher.id,action:'reveal'}),login=await call('portal/login','POST',{role:'staff',rollNumber:teacher.roll_number,password:initial.password}),staffPass=teacher.roll_number;assert.equal(initial.password,staffPass);assert.equal(login.mustChange,false);

 const read=()=>req('portal-admin/student-attendance?classKey=5TH&date='+today);
 const browser=await chromium.launch({executablePath:process.env.CHROME,args:[...(await import('@sparticuz/chromium')).default.args,'--no-sandbox']});
 async function page(options){const ctx=await browser.newContext(options);await ctx.route('**/*',r=>r.request().url().startsWith(base)?r.continue():r.abort());const p=await ctx.newPage();p.setDefaultTimeout(20000);return p;}
 try{
  const t=await page({viewport:{width:390,height:844},userAgent:ua,isMobile:true,hasTouch:true});let teacherGets=0;t.on('request',r=>{if(r.method()==='GET'&&r.url().includes('/api/portal/class-attendance?'))teacherGets++;});
  await t.goto(base+'role-portal.html?role=staff');await t.fill('#rpRollNumber',teacher.roll_number);await t.fill('#rpPassword',staffPass);await t.click('#rpLoginForm button[type=submit]');await t.waitForSelector('#rpAppNav');await t.locator('#rpAppNav [data-view=attendance]').click();
  await t.waitForFunction(()=>document.querySelectorAll('#rpClassAttendanceRows .rp-attendance-tick').length===3);
  assert((await read()).students.every(r=>r.status===null),'opening class must not record absent');
  const original=t.locator('#rpClassAttendanceRows .rp-attendance-row');await t.evaluate(()=>window.__initialAttendanceRows=[...document.querySelectorAll('#rpClassAttendanceRows .rp-attendance-row')]);const beforeGets=teacherGets;
  await t.getByRole('checkbox',{name:'Present — Alpha Pupil'}).check();assert.equal(await t.getByRole('checkbox',{name:'Present — Beta Pupil'}).isChecked(),false);
  await t.getByRole('button',{name:'Not marked — Gamma Pupil'}).click();assert.equal(await t.getByRole('checkbox',{name:'Present — Gamma Pupil'}).evaluate(e=>e.indeterminate),true);
  assert(await original.nth(0).evaluate(e=>e===window.__initialAttendanceRows[0]));assert(await original.nth(1).evaluate(e=>e===window.__initialAttendanceRows[1]));assert.equal(teacherGets,beforeGets);
  await t.click('#rpSaveAttendance');await t.waitForFunction(()=>rpClassAttendanceStatus.textContent.includes('Attendance saved'));
  assert.equal(teacherGets,beforeGets,'no form-led attendance reload');assert(await t.evaluate(()=>window.__initialAttendanceRows.every((r,i)=>r===document.querySelectorAll('#rpClassAttendanceRows .rp-attendance-row')[i])));
  const saved=(await read()).students;assert.deepEqual(saved.map(r=>r.status),['Present','Absent','Not marked']);assert(await t.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+2));
  console.log('PASS Android teacher tick/untick/explicit Not marked, no writes on open, no roster request on tick or save, same DOM rows, exact DB statuses');
  const ad=await page({viewport:{width:320,height:844},userAgent:ua,isMobile:true,hasTouch:true});let adminGets=0;ad.on('request',r=>{if(r.method()==='GET'&&r.url().includes('/api/portal-admin/student-attendance?'))adminGets++;});
  await ad.goto(base);await ad.fill('#loginEmail',email);await ad.fill('#loginPassword',pass);await ad.click('#loginForm button[type=submit]');await ad.waitForSelector('#rfAppBottom');await ad.locator('#rfAppBottom [data-group=students]').click();await ad.locator('[data-rf-route=navStudentAttendanceBtn]').click();
  await ad.waitForFunction(()=>document.querySelectorAll('#rfStudentAttendanceRows tr[data-student-id]').length===3);
  await ad.evaluate(()=>window.__initialAdminRows=[...document.querySelectorAll('#rfStudentAttendanceRows tr')]);const adminBefore=adminGets;
  await ad.getByRole('checkbox',{name:'Present — Alpha Pupil'}).uncheck();
  await ad.getByRole('checkbox',{name:'Present — Beta Pupil'}).check();
  assert.equal(await ad.locator('#rfStudentAttendanceRows button').filter({hasText:'Save'}).count(),0);assert.equal(await ad.getByRole('button',{name:'Save Attendance',exact:true}).count(),1);
  assert.deepEqual((await read()).students.map(r=>r.status),['Present','Absent','Not marked'],'ticks remain local before Save');
  await ad.locator('#rfStudentAttendanceSave').evaluate(e=>e.scrollIntoView({block:'center'}));
  const posted=ad.waitForRequest(r=>r.method()==='POST'&&r.url().endsWith('/api/portal-admin/student-attendance'));
  await ad.click('#rfStudentAttendanceSave');const batch=(await posted).postDataJSON();assert.equal(batch.entries.length,2);
  await ad.waitForFunction(()=>rfStudentAttendanceStatus.textContent.includes('Attendance saved'));
  assert.equal(adminGets,adminBefore,'no full attendance GET after admin save');
  assert(await ad.evaluate(()=>window.__initialAdminRows.every((r,i)=>r===document.querySelectorAll('#rfStudentAttendanceRows tr')[i])));
  assert.deepEqual((await read()).students.map(r=>r.status),['Absent','Present','Not marked']);
  assert(await ad.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+2));
  await ad.getByRole('checkbox',{name:'Present — Beta Pupil'}).uncheck();await ad.click('#rfStudentAttendanceCancel');assert.deepEqual((await read()).students.map(r=>r.status),['Absent','Present','Not marked']);
  console.log('PASS Android admin 320px multiple local ticks, single batch POST, single footer Save, no GET after save, same rows, discard works');
  const fresh=(await read()).students;
  const staleBatch={classKey:'5TH',date:today,entries:[{studentId:fresh[0].id,status:'Present',expectedStatus:fresh[0].status,expectedUpdatedAt:fresh[0].updated_at},{studentId:fresh[1].id,status:'Absent',expectedStatus:null,expectedUpdatedAt:null}]};
  let rejection=await fetch(base+'api/portal-admin/student-attendance',{method:'POST',headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},body:JSON.stringify(staleBatch)});assert.equal(rejection.status,409);
  assert.deepEqual((await read()).students.map(r=>r.status),['Absent','Present','Not marked'],'stale member rejects the whole batch');
  const validBatch={classKey:'5TH',date:today,entries:fresh.slice(0,2).map((r,i)=>({studentId:r.id,status:i===0?'Present':'Absent',expectedStatus:r.status,expectedUpdatedAt:r.updated_at}))};
  assert.equal((await req('portal-admin/student-attendance','POST',validBatch)).saved,2);assert.equal((await req('portal-admin/student-attendance','POST',validBatch)).saved,0);
  const audits=await req('audit-events?limit=1000');assert.equal(audits.events.filter(x=>x.entity_type==='student_attendance').length,4);
  console.log('PASS atomic admin batch rejects stale rows, successful retry is idempotent and audits each change exactly once');

 }finally{await browser.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
