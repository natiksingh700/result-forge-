'use strict';
const assert=require('node:assert/strict'),{randomUUID}=require('node:crypto'),{chromium}=require('playwright-core');
assert.equal(process.env.RF_DISPOSABLE,'yes');assert.equal(new URL(process.env.DATABASE_URL).hostname,'127.0.0.1');
const base='http://127.0.0.1:'+(process.env.PORT||5162)+'/',month=require('../school-data').todayInIndia().slice(0,7);
// Simulated school calendar crossing two successive days, preserving all actual
// backend row data. Fixed adjacent dates make the midnight condition deterministic.
const day1=month+'-14',day2=month+'-15';
(async()=>{
 let token='';const email=randomUUID()+'@example.invalid',pass=randomUUID(),sid=randomUUID();
 async function call(path,method='GET',body,t=token,status=200){const r=await fetch(base+'api/'+path,{method,headers:{Authorization:'Bearer '+t,'Content-Type':'application/json'},body:body===undefined?undefined:JSON.stringify(body)});const d=await r.json();assert.equal(r.status,status,path+' '+JSON.stringify(d));return d;}
 await call('auth/signup','POST',{email,pass,inviteCode:process.env.SIGNUP_CODE});token=(await call('auth/login','POST',{email,pass})).token;
 await call('students','POST',{students:[{id:sid,studentName:'Midnight QA Pupil',fatherName:'Parent',classSection:'5TH',newAdmission:false}]});
 const credentials=await call('portal-admin/credential','POST',{role:'student',memberId:sid,action:'issue'});
 const browser=await chromium.launch({executablePath:process.env.CHROME,args:[...(await import('@sparticuz/chromium')).default.args,'--no-sandbox']});
 try{
  const ctx=await browser.newContext({viewport:{width:390,height:844},userAgent:'Mozilla/5.0 (Linux; Android 15) AppleWebKit/537.36 Chrome/131.0 Mobile Safari/537.36 ResultForgeAndroid/1.0'});
  await ctx.route('**/*',r=>r.request().url().startsWith(base)?r.continue():r.abort());
  let schoolDay=day1,requests=0;
  await ctx.route(new RegExp('/api/portal/(?:dashboard|student-attendance)'),async route=>{
   const response=await route.fetch(),json=await response.json();
   if(route.request().url().includes('student-attendance'))requests++;
   if(response.ok())json.today=schoolDay;
   await route.fulfill({response,json});
  });
  const pg=await ctx.newPage();pg.setDefaultTimeout(10000);await pg.goto(base+'role-portal.html?role=student');
  await pg.fill('#rpLoginForm [name=studentName]','Midnight QA Pupil');await pg.fill('#rpLoginForm [name=fatherName]','Parent');await pg.fill('#rpPassword',credentials.password);await pg.click('#rpLoginForm button[type=submit]');
  await pg.waitForSelector('#rpAppNav');await pg.click('#rpAppNav [data-view=attendance]');
  await pg.waitForFunction(()=>document.querySelector('#rpStudentAttendanceCounts .unmarked strong')?.textContent==='14');
  const before=requests;schoolDay=day2;
  await pg.evaluate(()=>window.dispatchEvent(new Event('focus')));
  await pg.waitForFunction(()=>document.querySelector('#rpTodayAttendance').textContent.includes('15'));
  const end=Date.now()+5000;while(requests<=before&&Date.now()<end)await new Promise(r=>setTimeout(r,100));assert(requests>before,'Quiet monthly refresh must run');
  await pg.waitForTimeout(300);
  const count=await pg.locator('#rpStudentAttendanceCounts .unmarked strong').innerText();console.log('After dashboard advances one day, monthly Not marked count',count);
  assert.equal(count,'15');assert((await pg.locator('#rpAttendanceCalendar .today').innerText()).includes('15'));
  console.log('PASS quiet cross-midnight refresh updates student calendar and counts even without new attendance rows.');
 }finally{await browser.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
