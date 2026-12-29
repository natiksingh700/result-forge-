'use strict';
const assert=require('node:assert/strict'),{randomUUID}=require('node:crypto'),{chromium}=require('playwright-core'),jpeg=require('jpeg-js'),school=require('../school-data');
assert.equal(process.env.RF_DISPOSABLE,'yes');
const base='http://127.0.0.1:'+(process.env.PORT||5091)+'/',owner=process.env.RF_PLATFORM_OWNER_EMAIL,password='OwnerTest-password-very-secure!',code=process.env.RF_TEST_SETUP_CODE,today=school.todayInIndia(),yesterday=new Date(Date.parse(today+'T00:00:00Z')-86400000).toISOString().slice(0,10);
let cookie='';
async function call(path,method='GET',body,token='',expected=200,useOwner=false){
 const r=await fetch(base+'api/'+path,{method,headers:{Authorization:'Bearer '+token,'Content-Type':'application/json',...(useOwner&&cookie?{Cookie:cookie}:{})},body:body===undefined?undefined:JSON.stringify(body)});
 const j=await r.json();assert.equal(r.status,expected,path+' '+JSON.stringify(j));if(useOwner&&r.headers.get('set-cookie')){const match=r.headers.get('set-cookie').match(/rf_platform_session=[^;,]+/);if(match)cookie=match[0];}return j;
}
const control=(p,m='GET',b,s=200)=>call('platform-control/'+p,m,b,'',s,true);
const studentRow=name=>({id:randomUUID(),studentName:name,fatherName:'Parent '+name,classSection:'5TH',newAdmission:false});
const photo='data:image/jpeg;base64,'+jpeg.encode({width:100,height:100,data:Buffer.alloc(40000,220)},80).data.toString('base64');
const staffRow=code=>({name:'Teacher '+code,code,role:'Teacher',photo,consent:true,embedding:Array(1024).fill(.5),model:'human-3.3.6-faceres'});
async function makeSchool(label){
 const email=randomUUID()+'@example.invalid',pass=randomUUID();await call('auth/signup','POST',{email,pass,inviteCode:process.env.SIGNUP_CODE});const {token}=await call('auth/login','POST',{email,pass});const req=(p,m='GET',b,s=200)=>call(p,m,b,token,s);
 await req('settings','POST',{school_name:label});const pupil=studentRow('First');await req('students','POST',{students:[pupil]});const studentPass=await req('portal-admin/credential','POST',{role:'student',memberId:pupil.id,action:'issue'}),studentPayload={role:'student',studentName:pupil.studentName,fatherName:pupil.fatherName,password:studentPass.password},student=(await call('portal/login','POST',studentPayload)).token;
 const staff=await req('staff-attendance/staff','POST',staffRow('T1'));const initial=await req('portal-admin/credential','POST',{role:'staff',memberId:staff.id,action:'reveal'}),staffToken=(await call('portal/login','POST',{role:'staff',rollNumber:staff.roll_number,password:initial.password})).token;await call('portal/password','POST',{password:'TeacherTestPassword123!'},staffToken);const staffPayload={role:'staff',rollNumber:staff.roll_number,password:'TeacherTestPassword123!'};
 return {email,pass,token,req,pupil,student,studentPayload,staffToken,staffPayload};
}
(async()=>{
 const a=await makeSchool('Policy School A'),b=await makeSchool('Policy School B');
 if((await control('status')).setupRequired)await control('setup','POST',{email:owner,password,code});else await control('login','POST',{email:owner,password});
 // Ordinary Admin endpoint issues private owner cookie, never a school token.
 const normal=await call('auth/login','POST',{email:owner,pass:password},'',200,true);assert.equal(normal.platformOwner,true);assert.equal(normal.redirect,'/platform-control');assert.equal(normal.token,undefined);assert((await control('schools')).schools.length>=2);
 const get=async email=>(await control('schools')).schools.find(x=>x.email===email);
 const A=await get(a.email),B=await get(b.email);assert.equal(A.access_status,'active');assert.equal(A.plan_key,null);assert.equal(A.staff_count,1);assert(A.last_admin_login&&A.last_staff_login&&A.last_student_login);assert.equal(B.access_status,'active');
 const update=(s,id,suspended,expiresOn,status=200)=>control('school-access','PUT',{email:s.email,schoolId:id,suspended,expiresOn},status);
 await call('platform-control/school-access','PUT',{email:a.email,schoolId:A.id,suspended:true,expiresOn:null},a.token,401);
 await update(a,B.id,true,null,409);await update(a,A.id,false,'2026-02-30',400);
 await update(a,A.id,false,today);assert.equal((await a.req('feature-access')).access.access_status,'active');
 await update(a,A.id,false,yesterday);assert.equal((await get(a.email)).access_status,'expired');
 await a.req('students','GET',undefined,423);await call('portal/dashboard','GET',undefined,a.staffToken,423);await call('portal/dashboard','GET',undefined,a.student,423);
 await call('auth/login','POST',{email:a.email,pass:a.pass},'',423);await call('portal/login','POST',a.staffPayload,'',423);await call('portal/login','POST',a.studentPayload,'',423);
 const afterFailure=await get(a.email);assert.equal(afterFailure.last_admin_login,A.last_admin_login);assert.equal(afterFailure.last_staff_login,A.last_staff_login);assert.equal(afterFailure.last_student_login,A.last_student_login);
 assert.equal((await b.req('students')).length,1);
 await update(a,A.id,false,today);await a.req('students');await call('portal/dashboard','GET',undefined,a.student);
 await update(a,A.id,true,null);assert.equal((await get(a.email)).access_status,'suspended');await a.req('students','GET',undefined,423);await call('portal/dashboard','GET',undefined,a.staffToken,423);
 await update(a,A.id,false,null);assert.equal((await a.req('students')).length,1);assert.equal((await get(a.email)).access_status,'active');
 // Editable templates do not affect other schools or current assignments.
 await control('plan-template','PUT',{planKey:'basic',studentLimit:1,staffLimit:1,lockedFeatures:['homework','profit_loss']});
 await control('school-plan','PUT',{email:a.email,schoolId:A.id,planKey:'basic',applyTemplate:true});
 let q=await a.req('feature-access');assert.deepEqual(q.quota,{used:1,student_limit:1});assert.deepEqual(q.staffQuota,{used:1,staff_limit:1});assert.deepEqual(new Set(q.locked),new Set(['homework','profit_loss']));
 await a.req('students','POST',{students:[studentRow('Blocked')],appendOnly:true},409);await a.req('staff-attendance/staff','POST',staffRow('T2'),409);
 await a.req('profit-loss','GET',undefined,423);assert.equal((await get(a.email)).plan_key,'basic');assert.equal((await get(b.email)).plan_key,null);
 await control('plan-template','PUT',{planKey:'basic',studentLimit:3,staffLimit:4,lockedFeatures:['transport_fee']});q=await a.req('feature-access');assert.equal(q.quota.student_limit,1);assert(q.locked.includes('homework'));
 await control('school-plan','PUT',{email:a.email,schoolId:A.id,planKey:'basic',applyTemplate:true});
 q=await a.req('feature-access');assert.equal(q.quota.student_limit,3);assert.equal(q.staffQuota.staff_limit,4);assert.deepEqual(q.locked,['transport_fee']);
 await control('school-plan','PUT',{email:a.email,schoolId:A.id,planKey:null,applyTemplate:false});assert.equal((await get(a.email)).plan_key,null);assert.deepEqual((await a.req('feature-access')).locked,['transport_fee']);
 await control('lock','PUT',{email:a.email,feature:'transport_fee',locked:false});
 assert((await control('history')).accessHistory.some(x=>x.user_email===a.email&&x.action==='plan'));console.log('PASS inclusive India expiry, suspension and reactivation, current and new sessions blocked across all roles, school isolation, activity only successful login, editable plan templates, manual overrides, normal owner login');
 if(process.env.CHROME){
  const browser=await chromium.launch({executablePath:process.env.CHROME,args:[...(await import('@sparticuz/chromium')).default.args,'--no-sandbox']});
  async function open(options){const ctx=await browser.newContext(options);await ctx.route('**/*',r=>r.request().url().startsWith(base)?r.continue():r.abort());return ctx.newPage();}
  try{
   const p=await open({viewport:{width:390,height:844},userAgent:'Mozilla/5.0 (Linux; Android 15) AppleWebKit/537.36 Chrome/131.0 Mobile Safari/537.36 ResultForgeAndroid/1.0.2'});
   await p.goto(base);await p.fill('#loginEmail',owner);await p.fill('#loginPassword',password);await p.click('#loginForm button[type=submit]');await p.waitForURL('**/platform-control');await p.waitForSelector('#overviewStats .owner-stat');assert.equal(await p.locator('.owner-stat').count(),6);assert(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+2));
   await p.click('[data-section=schools]');await p.fill('#search',a.email);await p.locator('#schools button').click();await p.fill('#schoolExpiry',today);p.once('dialog',d=>d.accept());await p.click('#saveExpiry');await p.waitForFunction(date=>schoolAccessState.textContent.includes(date),today);await p.locator('#ownerSaveFeedback[data-state=success] #ownerSaveDone').click();
   p.once('dialog',d=>d.accept());await p.click('#toggleSuspend');await p.waitForFunction(()=>schoolAccessState.textContent.includes('Suspended'));await p.locator('#ownerSaveFeedback[data-state=success] #ownerSaveDone').click();await a.req('students','GET',undefined,423);
   p.once('dialog',d=>d.accept());await p.click('#toggleSuspend');await p.waitForFunction(()=>schoolAccessState.textContent.includes('Active'));await p.locator('#ownerSaveFeedback[data-state=success] #ownerSaveDone').click();await a.req('students');
   await p.click('[data-detail=limits]');await p.fill('#staffLimit','2');p.once('dialog',d=>d.accept());await p.click('#saveStaffLimit');await p.waitForFunction(()=>staffQuotaUsage.textContent.includes('1 / 2'));await p.locator('#ownerSaveFeedback[data-state=success] #ownerSaveDone').click();assert.equal((await a.req('feature-access')).staffQuota.staff_limit,2);
   await p.click('[data-section=plans]');await p.selectOption('#templatePlan','standard');await p.fill('#templateStudentLimit','5');await p.fill('#templateStaffLimit','4');p.once('dialog',d=>d.accept());await p.click('#saveTemplate');await p.waitForFunction(()=>document.querySelector('#status').textContent.includes('Plan template saved'));await p.locator('#ownerSaveFeedback[data-state=success] #ownerSaveDone').click();
   await p.click('[data-section=schools]');await p.click('[data-detail=access]');await p.selectOption('#schoolPlan','standard');p.once('dialog',d=>d.accept());await p.click('#applyPlan');await p.waitForFunction(()=>schoolAccessState.textContent.includes('Standard'));await p.locator('#ownerSaveFeedback[data-state=success] #ownerSaveDone').click();assert.equal((await a.req('feature-access')).quota.student_limit,5);
   await p.click('[data-section=activity]');await p.waitForFunction(()=>document.getElementById('history').textContent.includes('Applied standard plan template'));
   await p.setViewportSize({width:320,height:844});assert(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+2));
   // Simulate native cold reopen on root: securely restore owner, not a school.
   await p.goto(base);await p.waitForURL('**/platform-control');await p.waitForSelector('#overviewStats .owner-stat');await p.click('#logout');await p.waitForURL('**/?portal=admin');await p.waitForSelector('#loginForm');
   console.log('PASS mobile normal Admin form to owner dashboard, executive sections, expiry/suspend, staff limit, plan edit/apply, history, narrow layout, native reopen and owner signout');
  }finally{await browser.close();}
 }
})().catch(e=>{console.error(e);process.exitCode=1;});
