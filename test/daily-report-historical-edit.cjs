'use strict';
const assert=require('node:assert/strict'),{randomUUID}=require('node:crypto'),jpeg=require('jpeg-js');
assert.equal(process.env.RF_DISPOSABLE,'yes');assert.equal(new URL(process.env.DATABASE_URL).hostname,'127.0.0.1');
const base='http://127.0.0.1:'+(process.env.PORT||5152)+'/',photo='data:image/jpeg;base64,'+jpeg.encode({width:100,height:100,data:Buffer.alloc(40000,220)},80).data.toString('base64');
(async()=>{
 let token='';const email=randomUUID()+'@example.invalid',pass=randomUUID();
 async function call(path,method='GET',body,t=token,status=200){const r=await fetch(base+'api/'+path,{method,headers:{Authorization:'Bearer '+t,'Content-Type':'application/json'},body:body===undefined?undefined:JSON.stringify(body)});const d=await r.json();assert.equal(r.status,status,path+' '+JSON.stringify(d));return d;}
 await call('auth/signup','POST',{email,pass,inviteCode:process.env.SIGNUP_CODE});token=(await call('auth/login','POST',{email,pass})).token;
 let state=await call('school-records');
 await call('school-records','PUT',{version:state.version,payload:{...state.payload,cards:[],templates:{},fees:{},classes:['SPECIAL GROUP'],subjects:{'SPECIAL GROUP':['Old Art'],'5TH':['Old Science']}}});
 const p=await call('staff-attendance/staff','POST',{name:'Daily Report QA',code:'REPORT',photo,role:'Teacher',embedding:Array(1024).fill(.5),consent:true,model:'human-3.3.6-faceres'});
 const pw=await call('portal-admin/credential','POST',{role:'staff',memberId:p.id,action:'reveal'}),teacher=(await call('portal/login','POST',{role:'staff',rollNumber:p.roll_number,password:pw.password})).token;
 const password=p.roll_number;await call('portal/password','POST',{password:'HistoricReport2026!'},teacher,403);
 const today=require('../school-data').todayInIndia(),date=new Date(Date.parse(today)-86400000).toISOString().slice(0,10),reports=[{date,classKey:'SPECIAL GROUP',subject:'Old Art',details:'Original art'},{date,classKey:'5TH',subject:'Old Science',details:'Original science'}];
 for(const report of reports)await call('portal/daily-reports','POST',report,teacher);
 state=await call('school-records');
 await call('school-records','PUT',{version:state.version,payload:{...state.payload,classes:[],subjects:{'5TH':['New Science']}}});
 // Editing a saved report must be possible even after its class/subject retired.
 for(const report of reports){
  const saved=await call('portal/daily-reports','POST',{...report,details:'Corrected historical details'},teacher);
  assert.equal(saved.report.details,'Corrected historical details');
  await call('portal/daily-reports','POST',{...report,date:today,details:'New invalid report'},teacher,400);
 }
 const admin=await call('portal-admin/daily-reports?date='+date);assert.equal(admin.staff.flatMap(r=>r.reports).length,2);assert(admin.staff.flatMap(r=>r.reports).every(r=>r.details==='Corrected historical details'));
 console.log('PASS historical reports editable after subject/class retirement without permit to create new retired reports.');
 if(process.env.CHROME){
  const {chromium}=require('playwright-core'),browser=await chromium.launch({executablePath:process.env.CHROME,args:[...(await import('@sparticuz/chromium')).default.args,'--no-sandbox']});
  try{
   const ctx=await browser.newContext({viewport:{width:390,height:844},userAgent:'Mozilla/5.0 (Linux; Android 15) AppleWebKit/537.36 Chrome/131.0 Mobile Safari/537.36 ResultForgeAndroid/1.0'});
   await ctx.route('**/*',r=>r.request().url().startsWith(base)?r.continue():r.abort());
   const pg=await ctx.newPage();pg.setDefaultTimeout(10000);
   await pg.goto(base+'role-portal.html?role=staff');await pg.fill('#rpLoginForm [name=rollNumber]',p.roll_number);await pg.fill('#rpLoginForm [name=password]',password);await pg.click('#rpLoginForm button[type=submit]');
   await pg.waitForSelector('#rpAppNav');await pg.click('#rpAppNav [data-view=reports]');await pg.waitForSelector('#rpDailyReportForm');
   await pg.fill('#rpDailyReportForm [name=date]',date);
   const card=pg.locator('#rpDailyReportList article').filter({hasText:'SPECIAL GROUP · Old Art'});await card.getByRole('button',{name:'Edit'}).click();
   assert.equal(await pg.locator('#rpDailyReportForm [name=classKey]').inputValue(),'SPECIAL GROUP');
   assert.equal(await pg.locator('#rpDailyReportForm [name=subject]').inputValue(),'Old Art');
   await pg.fill('#rpDailyReportForm [name=details]','Browser correction retained');
   await pg.click('#rpDailyReportForm button[type=submit]');await pg.waitForFunction(()=>rpDailyReportMessage.textContent.includes('Report saved'));
   const actual=(await call('portal/daily-reports?date='+date,'GET',undefined,teacher)).reports.find(x=>x.class_key==='SPECIAL GROUP');assert.equal(actual.details,'Browser correction retained');
   console.log('PASS real browser Edit selects retired class and subject, saves correction, and keeps history.');
  }finally{await browser.close();}
 }
})().catch(e=>{console.error(e);process.exitCode=1;});
