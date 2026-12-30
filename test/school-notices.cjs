'use strict';
const assert=require('node:assert/strict'),{randomUUID}=require('node:crypto'),jpeg=require('jpeg-js'),{chromium}=require('playwright-core'),{Client}=require('pg');
assert.equal(process.env.RF_DISPOSABLE,'yes');assert.equal(new URL(process.env.DATABASE_URL).hostname,'127.0.0.1');
const base='http://127.0.0.1:'+(process.env.PORT||5152)+'/',photo='data:image/jpeg;base64,'+jpeg.encode({width:100,height:100,data:Buffer.alloc(40000,220)},80).data.toString('base64');
async function api(path,method='GET',body,token='',expected=200){const r=await fetch(base+'api/'+path,{method,headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},body:body===undefined?undefined:JSON.stringify(body)});const data=await r.json();assert.equal(r.status,expected,path+' '+JSON.stringify(data));return data;}
async function makeSchool(label){
 const email=randomUUID()+'@example.invalid',pass=randomUUID();await api('auth/signup','POST',{email,pass,inviteCode:process.env.SIGNUP_CODE});
 const {token}=await api('auth/login','POST',{email,pass}),req=(p,m,b,s)=>api(p,m,b,token,s);
 await req('settings','POST',{school_name:label});const studentId=randomUUID();
 await req('students','POST',{students:[{id:studentId,studentName:'Notice Student',fatherName:'Parent',classSection:'5TH'}]});
 const pupil=await req('portal-admin/credential','POST',{role:'student',memberId:studentId,action:'issue'});
 const student=(await api('portal/login','POST',{role:'student',studentName:'Notice Student',fatherName:'Parent',password:pupil.password})).token;
 const person=await req('staff-attendance/staff','POST',{name:'Notice Teacher',code:'01',role:'Teacher',photo,consent:true,embedding:Array(1024).fill(.5),model:'human-3.3.6-faceres'});
 const staff=(await api('portal/login','POST',{role:'staff',rollNumber:person.roll_number,password:person.roll_number})).token;
 return {email,pass,req,token,staff,student,roll:person.roll_number,studentPassword:pupil.password};
}
(async()=>{
 const a=await makeSchool('School A'),b=await makeSchool('School B'),payload={id:randomUUID(),title:'School announcement',message:'School A only <img src=x onerror=alert(1)>\nSecond line'};
 assert.deepEqual((await a.req('portal-admin/notices')).notices,[]);
 await a.req('portal-admin/notices','POST',{...payload,message:' '},400);
 await a.req('portal-admin/notices','POST',payload);assert.equal((await a.req('portal-admin/notices','POST',payload)).already,true);
 await a.req('portal-admin/notices','POST',{...payload,message:'changed'},409);
 for(const t of [a.staff,a.student]){assert.equal((await api('portal/dashboard','GET',undefined,t)).notices[0].message,payload.message);await api('portal-admin/notices','POST',payload,t,401);await api('portal-admin/notices/'+payload.id,'DELETE',undefined,t,401);}
 for(const t of [b.staff,b.student])assert.deepEqual((await api('portal/dashboard','GET',undefined,t)).notices,[]);
 await b.req('portal-admin/notices/'+payload.id,'DELETE',undefined,404);
 const backup=await a.req('school-backup');assert(backup.archive.data.portal_notices.some(n=>n.id===payload.id));
 await a.req('portal-admin/notices/'+payload.id,'DELETE');await a.req('portal-admin/notices/'+payload.id,'DELETE');
 await a.req('portal-admin/notices','POST',payload,409);
 assert.deepEqual((await api('portal/dashboard','GET',undefined,a.student)).notices,[]);
 // A backup made before removal must never re-publish a removed notice.
 await a.req('school-restore','POST',backup,201);assert.deepEqual((await a.req('portal-admin/notices')).notices,[]);
 const newNotice={id:randomUUID(),title:'Sports day',message:'Bring your sports shoes.'};
 await a.req('portal-admin/notices','POST',newNotice);
 assert.equal((await a.req('portal-admin/notices')).notices.length,1);
 console.log('PASS school scoped member/admin notices, idempotent posting/removal, authorization, old backup cannot resurrect removed notices.');
 if(!process.env.CHROME)return;
 const browser=await chromium.launch({executablePath:process.env.CHROME,args:[...(await import('@sparticuz/chromium')).default.args,'--no-sandbox']});
 const mobile={viewport:{width:320,height:844},userAgent:'Mozilla/5.0 (Linux; Android 15) AppleWebKit/537.36 Chrome/131.0 Mobile Safari/537.36 ResultForgeAndroid/1.0.2'};
 async function context(m){const ctx=await browser.newContext(m?mobile:{viewport:{width:1440,height:900}});await ctx.route('**/*',r=>r.request().url().startsWith(base)?r.continue():r.abort());return ctx;}
 async function adminLogin(m){const ctx=await context(m),p=await ctx.newPage();await p.goto(base);await p.fill('#loginEmail',a.email);await p.fill('#loginPassword',a.pass);await p.click('#loginForm button[type=submit]');if(m){await p.waitForSelector('#rfAppBottom');const got=p.getByRole('button',{name:'Got it',exact:true});if(await got.isVisible())await got.click();await p.locator('#rfAppBottom [data-group=home]').click();await p.locator('[data-rf-route=navNoticeBoardBtn]').click();}else{await p.waitForSelector('#newStudent');await p.click('#navNoticeBoardBtn');}await p.waitForFunction(()=>schoolNoticeList.textContent.includes('Sports day'));return p;}
 async function member(role,m){const ctx=await context(m),p=await ctx.newPage();await p.goto(base+'role-portal.html?role='+role);if(role==='staff')await p.fill('[name=rollNumber]',a.roll);else{await p.fill('[name=studentName]','Notice Student');await p.fill('[name=fatherName]','Parent');}await p.fill('#rpPassword',role==='staff'?a.roll:a.studentPassword);await p.click('#rpLoginForm button[type=submit]');await p.waitForSelector('#rpSchoolNotices',{state:'visible'});assert((await p.locator('#rpSchoolNotices').innerText()).includes('Sports day'));assert(await p.evaluate(()=>document.querySelector('.rf-member-hero').nextElementSibling.id==='rpSchoolNotices'));return p;}
 try{
  const [admin,staff,student]=await Promise.all([adminLogin(true),member('staff',true),member('student',false)]);
  await admin.fill('#schoolNoticeForm [name=title]','Holiday update');
  await admin.fill('#schoolNoticeForm [name=message]','Tomorrow school is closed. <img src=x onerror=alert(1)>');
  await admin.click('#schoolNoticeForm button[type=submit]');await admin.waitForFunction(()=>schoolNoticeStatus.textContent.includes('posted successfully'));
  for(const p of [staff,student]){
   await p.waitForFunction(()=>rpSchoolNoticeList.textContent.includes('Holiday update'),{},{timeout:35000});
   assert.equal(await p.locator('#rpSchoolNoticeList img').count(),0);
   assert((await p.locator('#rpSchoolNoticeList').textContent()).includes('<img src=x onerror=alert(1)>'));
   assert(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+2));
   const animations=await p.evaluate(()=>[document.querySelector('#rpSchoolNotices'),...document.querySelectorAll('#rpSchoolNoticeList article')].map(e=>{const s=getComputedStyle(e,'::after');return [s.animationName,s.animationIterationCount,s.animationDuration];}));
   assert(animations.length>=3&&animations.every(a=>a[0]==='rf-active-notice-blink'&&a[1]==='infinite'&&a[2]==='2.4s'));
   await p.emulateMedia({reducedMotion:'reduce'});assert.equal(await p.locator('#rpSchoolNotices').evaluate(e=>getComputedStyle(e,'::after').animationName),'none');await p.emulateMedia({reducedMotion:'no-preference'});

  }
  await staff.locator('#rpAppNav [data-view=homework]').click();assert(await staff.locator('#rpSchoolNotices').isHidden());await staff.locator('#rpAppNav [data-view=home]').click();assert(await staff.locator('#rpSchoolNotices').isVisible());
  await staff.evaluate(()=>document.documentElement.dataset.theme='dark');await staff.waitForTimeout(500);await staff.screenshot({path:'/tmp/notices-staff-mobile.png'});
  await admin.evaluate(()=>document.documentElement.dataset.theme='dark');await admin.waitForTimeout(500);assert(await admin.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+2));await admin.screenshot({path:'/tmp/notices-admin-mobile.png'});
  const desktop=await adminLogin(false);await desktop.waitForFunction(()=>schoolNoticeList.textContent.includes('Holiday update'));const item=desktop.locator('#schoolNoticeList article').filter({hasText:'Holiday update'});
  desktop.once('dialog',d=>d.dismiss());await item.getByRole('button',{name:'Remove'}).click();assert.equal(await item.count(),1);
  desktop.once('dialog',d=>d.accept());await item.getByRole('button',{name:'Remove'}).click();await desktop.waitForFunction(()=>schoolNoticeStatus.textContent.includes('removed'));
  for(const p of [staff,student])await p.waitForFunction(()=>!rpSchoolNoticeList.textContent.includes('Holiday update')&&rpSchoolNoticeList.textContent.includes('Sports day'),{},{timeout:35000});
  desktop.once('dialog',d=>d.accept());await desktop.locator('#schoolNoticeList article').filter({hasText:'Sports day'}).getByRole('button',{name:'Remove'}).click();await desktop.waitForFunction(()=>schoolNoticeList.textContent.includes('No active notices'));
  for(const p of [staff,student])await p.waitForSelector('#rpSchoolNotices',{state:'hidden',timeout:35000});
  await desktop.click('#tabManageBtn');assert(await desktop.locator('#schoolNoticeView').isHidden());
  console.log('PASS actual Android Admin posting, desktop Admin removal, staff/student live update without reload, notice directly below identity, no dismiss, XSS-safe text, dark mode and narrow layout.');
 }finally{await browser.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
