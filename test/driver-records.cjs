'use strict';
const assert=require('node:assert/strict'),{randomUUID}=require('node:crypto'),{Pool}=require('pg');
assert.equal(process.env.RF_DISPOSABLE,'yes');assert.equal(new URL(process.env.DATABASE_URL).hostname,'127.0.0.1');
const base='http://127.0.0.1:'+(process.env.PORT||5159)+'/',db=new Pool({connectionString:process.env.DATABASE_URL});
async function call(path,method='GET',body,token='',status){const r=await fetch(base+'api/'+path,{method,headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},body:body===undefined?undefined:JSON.stringify(body)});const j=await r.json();assert(status?r.status===status:r.ok,path+' '+r.status+' '+JSON.stringify(j));return j;}
async function school(){const email=randomUUID()+'@example.invalid',pass=randomUUID();await call('auth/signup','POST',{email,pass,inviteCode:process.env.SIGNUP_CODE});const {token}=await call('auth/login','POST',{email,pass});return {email,api:(p,m,b,s)=>call(p,m,b,token,s)};}
async function staff(a,role,code){const p=await a.api('staff-attendance/staff','POST',{name:'QA Driver',code,role});const {token}=await call('portal/login','POST',{role:'staff',rollNumber:p.roll_number,password:p.roll_number});return {...p,name:'QA Driver',staff_code:code,token,api:(p,m,b,s)=>call('portal/'+p,m,b,token,s)};}
(async()=>{
 const a=await school(),b=await school(),d=await staff(a,'Driver','D1'),same=await staff(a,'Driver','D2'),other=await staff(b,'Driver','D1'),peon=await staff(a,'Peon','P1');
 const today=(await d.api('dashboard')).today,month=today.slice(0,7),previous=new Date(Date.UTC(+today.slice(0,4),+today.slice(5,7)-2,1)).toISOString().slice(0,7);
 const salary=(a,p,period,amount)=>a.api('salary','PUT',{registeredStaffId:p.id,name:p.name,staffRef:p.staff_code,period,amount});
 await salary(a,d,previous,12000);await salary(a,same,previous,99000);await salary(b,other,previous,88000);
 async function pay(a,p,amount,kind,period=month,date=today,excluded=false){return a.api('money-report','POST',{id:randomUUID(),direction:kind==='refund'||kind==='advance-refund'?'in':'out',registeredStaffId:p.id,name:p.name,staffRef:p.staff_code,partyType:'staff',purpose:'QA '+kind,payKind:kind,period:kind?period:'',amount,date,time:'00:00',mode:kind==='advance'?'UPI':'Cash',salaryExcluded:excluded,notes:'internal-only QA note'},201);}
 await pay(a,d,3000,'salary');await pay(a,d,1000,'advance');await pay(a,d,200,'refund');await pay(a,d,250,'');await pay(a,same,9900,'salary');await pay(b,other,8800,'salary');
 const salaryPath='driver-records/salary',attendancePath='driver-records/attendance';
 let s=await d.api(salaryPath);assert.equal(s.totalSalary,12000);assert.equal(s.salaryReceived,3800);assert(!/due|remaining|balance|internal-only/i.test(JSON.stringify(s)));
 assert.equal(s.payments.length,3);assert.deepEqual(s.payments.map(p=>p.amount).sort((a,b)=>a-b),[-200,1000,3000]);assert(s.payments.every(p=>p.date===today&&p.time==='00:00'));assert.equal(s.payments.find(p=>p.kind==='advance').mode,'UPI');
 assert.deepEqual((await d.api(salaryPath+'?month='+previous)).payments,[]);
 const cross=(await pay(a,d,500,'advance',previous)).entry;
 let prior=await d.api(salaryPath+'?month='+previous);assert.equal(prior.salaryReceived,500);assert.equal(prior.payments[0].date,today);
 const corrected=(await a.api('money-report/'+cross.id,'PUT',{...cross,amount:650,mode:'Cash'})).entry;
 prior=await d.api(salaryPath+'?month='+previous);assert.equal(prior.salaryReceived,650);assert.deepEqual(prior.payments.map(p=>[p.amount,p.mode]),[[650,'Cash']]);
 await a.api('money-report/'+cross.id,'DELETE',{version:corrected.version});assert.deepEqual((await d.api(salaryPath+'?month='+previous)).payments,[]);
 assert.deepEqual((await same.api(salaryPath)).payments.map(p=>p.amount),[9900]);assert.deepEqual((await other.api(salaryPath)).payments.map(p=>p.amount),[8800]);
 assert.equal((await same.api(salaryPath)).totalSalary,99000);assert.equal((await other.api(salaryPath)).salaryReceived,8800);
 await peon.api(salaryPath,'GET',undefined,403);await peon.api(attendancePath,'GET',undefined,403);await d.api(salaryPath+'?staffId='+same.id,'GET',undefined,400);await d.api(attendancePath+'?month=2999-01','GET',undefined,400);
 await a.api('staff-attendance/manual','PUT',{staffId:d.id,date:previous+'-10',status:'Present',entryTime:'09:00',departureTime:'15:00',note:'QA full'});
 await a.api('staff-attendance/manual','PUT',{staffId:d.id,date:previous+'-11',status:'Present',entryTime:'11:00',departureTime:'15:00',note:'QA half'});
 await a.api('staff-attendance/manual','PUT',{staffId:d.id,date:previous+'-12',status:'Absent',note:'QA absent'});
 await a.api('staff-attendance/manual','PUT',{staffId:same.id,date:previous+'-10',status:'Leave',note:'Different driver'});
 let r=await d.api(attendancePath+'?month='+previous);assert.deepEqual(r.records.map(x=>x.status),['Full Day','Half Day','Absent']);assert(!JSON.stringify(r).includes('Different driver'));
 // Datewise wage uses the same general-payment allocation as the admin report.
 await a.api('salary','PUT',{registeredStaffId:d.id,name:d.name,staffRef:d.staff_code,period:month,amount:700,salaryType:'datewise',date:today});s=await d.api(salaryPath);assert.equal(s.totalSalary,700);assert.equal(s.salaryReceived,4050);assert.equal(s.payments.length,4);assert(s.payments.some(x=>x.kind==='salary'&&x.amount===250));
 const ledger=await a.api('money-report');assert(ledger.automaticSalaryPayments.some(x=>Number(x.amount)===250));
 // Correcting attendance or salary setup is immediately reflected in the personal view.
 await a.api('staff-attendance/manual','PUT',{staffId:d.id,date:previous+'-11',status:'Present',entryTime:'09:00',departureTime:'15:00',note:'QA corrected'});
 assert.equal((await d.api(attendancePath+'?month='+previous)).records[1].status,'Full Day');
 await a.api('salary','PUT',{registeredStaffId:d.id,name:d.name,staffRef:d.staff_code,period:month,amount:900,salaryType:'datewise',date:today});
 assert.equal((await d.api(salaryPath)).totalSalary,900);
 await db.query("INSERT INTO rf_school_feature_locks(user_email,feature) VALUES($1,'accounting')",[a.email]);await d.api(salaryPath,'GET',undefined,423);await db.query("DELETE FROM rf_school_feature_locks WHERE user_email=$1 AND feature='accounting'",[a.email]);
 console.log('PASS driver-only read, same-name and same-code cross-school isolation, datewise and monthly payroll, refunds, day classification, corrections and feature lock; no due returned');
 if(!process.env.CHROME)return;
 const {chromium}=require('playwright-core'),browser=await chromium.launch({executablePath:process.env.CHROME,args:[...(await import('@sparticuz/chromium')).default.args,'--no-sandbox']});
 try{
  for(const mobile of [false,true]){
   const ctx=await browser.newContext(mobile?{viewport:{width:390,height:844},isMobile:true,hasTouch:true,userAgent:'Mozilla/5.0 (Linux; Android 15) AppleWebKit/537.36 Chrome/131.0 Mobile Safari/537.36 ResultForgeAndroid/1.0.6'}:{viewport:{width:1280,height:900}});
   await ctx.route('**/*',r=>r.request().url().startsWith(base)?r.continue():r.abort());
   const p=await ctx.newPage();p.setDefaultTimeout(15000);const errors=[];p.on('pageerror',e=>errors.push(e.message));
   await p.goto(base+'role-portal.html?role=staff');await p.fill('#rpRollNumber',d.roll_number);await p.fill('#rpPassword',d.roll_number);await p.click('#rpLoginForm button[type=submit]');await p.waitForSelector('#rpDriverLocation');
   if(mobile){assert.deepEqual(await p.locator('#rpAppNav button').allTextContents(),['Driver Location','Attendance','Salary']);await p.click('#rpAppNav [data-view=driverAttendance]');}
   await p.waitForSelector('#rpDriverAttendance');await p.fill('#rpDriverAttendanceMonth',previous);await p.waitForFunction(()=>document.querySelector('#rpDriverAttendanceRows').textContent.includes('Full Day'));
   assert.match(await p.locator('#rpDriverAttendanceRows').innerText(),/Absent/);
   if(mobile)await p.click('#rpAppNav [data-view=driverSalary]');
   await p.waitForSelector('#rpDriverSalary');await p.waitForFunction(()=>document.querySelector('#rpDriverSalaryTotals').textContent.includes('4,050'));
   assert.match(await p.locator('#rpDriverSalaryTotals').innerText(),/900/);
   assert.equal(await p.locator('#rpDriverSalaryHistory article').count(),4);const history=await p.locator('#rpDriverSalaryHistory').innerText();assert.match(history,/3,000/);assert.match(history,/1,000/);assert.match(history,/UPI/);assert.match(history,/Salary refund/);assert.match(history,/250/);assert(!history.includes('internal-only'));
   await p.fill('#rpDriverSalaryMonth',previous);await p.getByText('No salary payments recorded for this month.',{exact:true}).waitFor();
   await p.fill('#rpDriverSalaryMonth',month);await p.waitForFunction(()=>document.querySelectorAll('#rpDriverSalaryHistory article').length===4);assert(!/due|remaining|balance/i.test(await p.locator('#rpDriverSalary').innerText()));
   if(mobile){await p.click('#rpRefresh');await p.waitForTimeout(500);assert(await p.locator('#rpDriverSalary').isVisible());}
   await p.click('#rpDriverSignout');await p.waitForSelector('#rpLoginForm');await p.fill('#rpRollNumber',peon.roll_number);await p.fill('#rpPassword',peon.roll_number);await p.click('#rpLoginForm button[type=submit]');await p.waitForSelector('#rpDashboard');assert(await p.locator('#rpDriverAttendance').isHidden());assert(await p.locator('#rpDriverSalary').isHidden());assert.equal(await p.locator('#rpDriverSalaryTotals').textContent(),'');assert.equal(await p.locator('#rpDriverSalaryHistory').textContent(),'');assert.deepEqual(errors,[]);
   await ctx.close();
  }
  console.log('PASS actual desktop and Android driver attendance/salary sections, month choice, no due, sign-out and non-driver workspace');
 }finally{await browser.close();}
})().catch(e=>{console.error(e);process.exitCode=1;}).finally(()=>db.end());
