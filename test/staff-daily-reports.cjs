'use strict';
const assert=require('node:assert/strict'),{randomUUID}=require('node:crypto'),jpeg=require('jpeg-js'),{chromium}=require('playwright-core');
assert.equal(process.env.RF_DISPOSABLE,'yes');
const base='http://127.0.0.1:'+(process.env.PORT||5091)+'/',apiBase=base+'api/';
const photo='data:image/jpeg;base64,'+jpeg.encode({width:100,height:100,data:Buffer.alloc(40000,220)},80).data.toString('base64');
const qrA='data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/kz8AAAAASUVORK5CYII=';
async function call(path,method='GET',body,token='',expected=200){const r=await fetch(apiBase+path,{method,headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},body:body===undefined?undefined:JSON.stringify(body)});const j=await r.json();assert.equal(r.status,expected,path+' '+JSON.stringify(j));return j;}
async function makeSchool(label){
 const email=randomUUID()+'@example.invalid',pass=randomUUID();await call('auth/signup','POST',{email,pass,inviteCode:process.env.SIGNUP_CODE});const {token}=await call('auth/login','POST',{email,pass});const req=(path,m,b,s)=>call(path,m,b,token,s);
 await req('settings','POST',{school_name:label});const state=await req('school-records');await req('school-records','PUT',{version:state.version,payload:{...state.payload,classes:[],cards:[],templates:{},fees:{},subjects:label==='School A'?{'5TH':['English','Math','Computer','Art'],'6TH':['Hindi','Science','EVS']}:{'5TH':['English','History']}}});
 const pupil=randomUUID(),other=randomUUID();await req('students','POST',{students:[{id:pupil,studentName:'Same Student',fatherName:'Same Father',motherName:'Mother '+label,mobileNumber:'0123456789',classSection:'5TH'},{id:other,studentName:'Other Student',fatherName:'Other Father',classSection:'6TH'}]});
 const staff=await req('staff-attendance/staff','POST',{name:'Same Teacher',code:'01',role:'Teacher',photo,consent:true,embedding:Array(1024).fill(.5),model:'human-3.3.6-faceres'});assert.match(staff.roll_number,/^\d{12}$/);
 return {req,email,pass,token,pupil,other,staff:staff.id,roll:staff.roll_number};
}
(async()=>{
 const a=await makeSchool('School A'),b=await makeSchool('School B');
 const initial=await a.req('portal-admin/credential','POST',{role:'staff',memberId:a.staff,action:'reveal'});
 const login=await call('portal/login','POST',{role:'staff',rollNumber:a.roll,password:initial.password});
 const teacher=(p,m,body,s)=>call('portal'+p,m,body,login.token,s);
 const pass=a.roll;assert.equal(initial.password,pass);await teacher('/password','POST',{password:'PrivateReport2026!'},403);

 const today=require('../school-data').todayInIndia(),yesterday=new Date(Date.parse(today+'T00:00:00Z')-86400000).toISOString().slice(0,10);
 const earlier={date:yesterday,classKey:'5TH',subject:'English',details:'Yesterday: verbs'};
 await teacher('/daily-reports','POST',earlier);
 await teacher('/daily-reports','POST',{...earlier,details:'Yesterday: verbs and nouns'});
 assert.equal((await teacher('/daily-reports?date='+yesterday)).reports.length,1);
 assert.equal((await teacher('/daily-reports?date='+yesterday)).reports[0].details,'Yesterday: verbs and nouns');
 await teacher('/daily-reports','POST',{...earlier,date:today,subject:'Invalid'},400);
 await teacher('/daily-reports','POST',{...earlier,date:'2099-01-01'},400);
 assert.equal((await b.req('portal-admin/daily-reports?date='+yesterday)).staff.flatMap(x=>x.reports).length,0);
 const student=await a.req('portal-admin/credential','POST',{role:'student',memberId:a.pupil,action:'issue'});
 const sp=await call('portal/login','POST',{role:'student',studentName:'Same Student',fatherName:'Same Father',password:student.password});
 await call('portal/daily-reports','GET',undefined,sp.token,403);await call('portal/daily-reports','POST',earlier,sp.token,403);
 await call('portal/daily-reports','DELETE',{date:yesterday,classKey:'5TH',subject:'English'},sp.token,403);
 await call('portal-admin/daily-reports','GET',undefined,login.token,401);
 assert(!(await call('portal/dashboard','GET',undefined,sp.token)).dailyReports);
 const backup=await a.req('school-backup');assert.equal(backup.archive.data.portal_daily_reports.length,1);
 const bInitial=await b.req('portal-admin/credential','POST',{role:'staff',memberId:b.staff,action:'reveal'});
 const bLogin=await call('portal/login','POST',{role:'staff',rollNumber:b.roll,password:bInitial.password});
 const bTeacher=(p,m,body,status)=>call('portal'+p,m,body,bLogin.token,status);await bTeacher('/password','POST',{password:'OtherSchoolReport2026!'},403);

 const deletion={date:yesterday,classKey:'5TH',subject:'English'};
 assert.equal((await bTeacher('/daily-reports','DELETE',deletion)).deleted,false);
 await bTeacher('/daily-reports','POST',{...deletion,details:'School B report'});
 assert.equal((await bTeacher('/daily-reports','DELETE',deletion)).deleted,true);
 assert.equal((await teacher('/daily-reports?date='+yesterday)).reports.length,1);
 await teacher('/daily-reports','DELETE',{...deletion,staffId:b.staff},400);
 await teacher('/daily-reports','DELETE',{...deletion,date:'2099-01-01'},400);
 console.log('PASS date validation, same-subject updates, backup, school isolation, student and staff/admin privilege boundaries');
 if(process.env.CHROME){
 const browser=await chromium.launch({executablePath:process.env.CHROME,args:[...(await import('@sparticuz/chromium')).default.args,'--no-sandbox']});
 try{
  const ctx=await browser.newContext({viewport:{width:390,height:844},userAgent:'Mozilla/5.0 (Linux; Android 15) AppleWebKit/537.36 Chrome/131.0 Mobile Safari/537.36 ResultForgeAndroid/1.0.2'});
  await ctx.route('**/*',r=>r.request().url().startsWith(base)?r.continue():r.abort());const p=await ctx.newPage();
  await p.goto(base+'role-portal.html?role=staff');await p.fill('[name=rollNumber]',a.roll);await p.fill('#rpPassword',pass);await p.click('#rpLoginForm button[type=submit]');await p.waitForSelector('#rpAppNav');
  await p.click('#rpAppNav [data-view=reports]');await p.waitForSelector('#rpDailyReportForm');assert.equal(await p.locator('#rpDailyReportForm [name=date]').inputValue(),today);
  for(const [cl,sub,details] of [['5TH','Math','Fractions practice'],['6TH','Science','Plant life cycles']]){
   await p.selectOption('#rpDailyReportForm [name=classKey]',cl);await p.selectOption('#rpDailyReportForm [name=subject]',sub);await p.fill('#rpDailyReportForm [name=details]',details);await p.click('#rpDailyReportForm button[type=submit]');await p.waitForFunction(()=>rpDailyReportMessage.textContent.includes('Report saved'));
  }
  assert.equal(await p.locator('#rpDailyReportList article').count(),2);
  await p.setViewportSize({width:320,height:844});assert(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+2));await p.screenshot({path:'/tmp/daily-report-staff.png'});
  await p.fill('#rpDailyReportForm [name=date]',yesterday);await p.waitForFunction(()=>rpDailyReportList.textContent.includes('Yesterday: verbs and nouns'));
  console.log('PASS staff Android class/subject form, two classes, date history and narrow screen');
  const admin=await browser.newContext({viewport:{width:1440,height:900}});await admin.route('**/*',r=>r.request().url().startsWith(base)?r.continue():r.abort());const q=await admin.newPage();await q.goto(base);await q.fill('#loginEmail',a.email);await q.fill('#loginPassword',a.pass);await q.click('#loginForm button[type=submit]');await q.waitForSelector('#newStudent');
  await q.click('#navStaffSectionBtn');await q.click('#navStaffReportsBtn');await q.waitForSelector('#staffReportList details');assert((await q.locator('#staffReportList').innerText()).includes('Same Teacher'));
  await q.click('#staffReportList summary');assert((await q.locator('#staffReportList').innerText()).includes('Fractions practice'));assert((await q.locator('#staffReportList').innerText()).includes('Plant life cycles'));
  await q.fill('#staffReportDate',yesterday);await q.waitForFunction(()=>staffReportList.textContent.includes('Yesterday: verbs and nouns'));assert(!(await q.locator('#staffReportList').innerText()).includes('Fractions practice'));await q.screenshot({path:'/tmp/daily-report-admin.png'});
  await q.click('#staffReportList summary');
  // Cancel must not remove, confirm must remove the exact historical report.
  p.once('dialog',d=>d.dismiss());await p.getByRole('button',{name:'Delete 5TH English report'}).click();
  assert((await p.locator('#rpDailyReportList').innerText()).includes('Yesterday: verbs and nouns'));
  p.once('dialog',d=>d.accept());await p.getByRole('button',{name:'Delete 5TH English report'}).click();
  await p.waitForFunction(()=>rpDailyReportMessage.textContent.includes('Report deleted'));
  assert((await p.locator('#rpDailyReportList').innerText()).includes('No reports saved'));
  await q.waitForFunction(()=>staffReportList.textContent.includes('Not submitted'),{},{timeout:25000});
  assert(!(await q.locator('#staffReportList').innerText()).includes('Yesterday: verbs and nouns'));
  assert.equal(await q.locator('#staffReportList details').evaluate(x=>x.open),true);
  assert.equal((await a.req('portal-admin/daily-reports?date='+today)).staff.flatMap(x=>x.reports).length,2);
  console.log('PASS Android confirm/cancel delete, prior date removal, auto-sync to admin, current reports preserved');
  await q.click('#navStaffDatabaseBtn');await q.waitForSelector('#staffDatabasePage',{state:'visible'});await q.waitForFunction(()=>staffDirectory.textContent.includes('Same Teacher'));
  console.log('PASS admin desktop dropdown, date calendar, past reports and attendance navigation');
  const app=await browser.newContext({viewport:{width:390,height:844},userAgent:'Mozilla/5.0 (Linux; Android 15) AppleWebKit/537.36 Chrome/131.0 Mobile Safari/537.36 ResultForgeAndroid/1.0.2'});await app.route('**/*',r=>r.request().url().startsWith(base)?r.continue():r.abort());const r=await app.newPage();await r.goto(base);await r.fill('#loginEmail',a.email);await r.fill('#loginPassword',a.pass);await r.click('#loginForm button[type=submit]');await r.waitForSelector('#rfAppBottom');await r.locator('#rfAppBottom [data-group=staff]').click();await r.locator('[data-rf-route=navStaffReportsBtn]').click();await r.waitForSelector('#staffReportList summary');await r.click('#staffReportList summary');assert((await r.locator('#staffReportList').innerText()).includes('Fractions practice'));assert(await r.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+2));
  console.log('PASS admin Android staff reports route and dropdown');
 }finally{await browser.close();}
 }
 const otherStaff=await a.req('staff-attendance/staff','POST',{name:'Another teacher',code:'02',role:'Teacher',photo,consent:true,embedding:Array(1024).fill(.5),model:'human-3.3.6-faceres'});
 const otherInitial=await a.req('portal-admin/credential','POST',{role:'staff',memberId:otherStaff.id,action:'reveal'});
 const otherLogin=await call('portal/login','POST',{role:'staff',rollNumber:otherStaff.roll_number,password:otherInitial.password});
 const other=(p,m,body,status)=>call('portal'+p,m,body,otherLogin.token,status);await other('/password','POST',{password:'SameSchoolTeacher2026!'},403);

 const sameKey={date:today,classKey:'5TH',subject:'Math'};
 await teacher('/daily-reports','POST',{...sameKey,details:'Original teacher report'});
 assert.equal((await other('/daily-reports','DELETE',sameKey)).deleted,false);
 await other('/daily-reports','POST',{...sameKey,details:'Other teacher report'});
 assert.equal((await other('/daily-reports','DELETE',sameKey)).deleted,true);
 assert((await a.req('portal-admin/daily-reports?date='+today)).staff.find(x=>x.id===a.staff).reports.some(x=>x.details==='Original teacher report'));
 console.log('PASS report deletion restricted to own teacher and school; matching class and subject remain isolated');
})().catch(e=>{console.error(e);process.exitCode=1;});
