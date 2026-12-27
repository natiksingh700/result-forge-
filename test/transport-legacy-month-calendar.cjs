'use strict';
const assert=require('node:assert/strict'),{randomUUID}=require('node:crypto'),{Pool}=require('pg'),{chromium}=require('playwright-core'),school=require('../school-data'),academic=require('../academic-session');
assert.equal(process.env.RF_DISPOSABLE,'yes');
const base='http://127.0.0.1:'+(process.env.PORT||5091)+'/',year=academic.yearForDate(),ay=academic.yearLabel(year),today=school.todayInIndia(),month=today.slice(0,7),m=month.slice(5),apr=year+'-04';
async function call(path,method='GET',body,token='',expected){const r=await fetch(base+'api/'+path,{method,headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},body:body===undefined?undefined:JSON.stringify(body)});const j=await r.json();assert(expected?r.status===expected:r.ok,path+' '+r.status+' '+JSON.stringify(j));return j;}
async function account(){const email=randomUUID()+'@example.invalid',pass=randomUUID();await call('auth/signup','POST',{email,pass,inviteCode:process.env.SIGNUP_CODE});const {token}=await call('auth/login','POST',{email,pass});return {email,pass,api:(p,m,b,s)=>call(p,m,b,token,s)};}
const pay=(amount,extra={})=>({academicYear:ay,paymentDate:today,paymentTime:'00:00',paymentMode:'Cash',amount,requestId:randomUUID(),...extra});
(async()=>{
 const a=await account(),b=await account(),sid=randomUUID(),other=randomUUID();
 await a.api('students','POST',{students:[{id:sid,studentName:'Legacy Monthly Student',fatherName:'Parent',classSection:'5TH',newAdmission:false,usesTransport:true,address:'Parkham',feeAmount:12000},{id:other,studentName:'Second Route Student',fatherName:'Other',classSection:'5TH',newAdmission:false,usesTransport:true,address:'Parkham'}]});
 await a.api('transport-ledger/route-fee','PUT',{routeKey:'Parkham',year,basis:'annual',rate:9350,months:1});
 const db=new Pool({connectionString:process.env.DATABASE_URL,ssl:false});try{
 // Simulate an annual contract from before route auto-fill existed.
 await db.query('UPDATE transport_route_rates SET annual_split_months=NULL,months=1 WHERE user_email=$1',[a.email]);
 await db.query('DELETE FROM transport_ledger_years WHERE user_email=$1',[a.email]);
 const blank={key:'',name:'',rate:null},current={key:'parkham',name:'Parkham',rate:null};await db.query('INSERT INTO transport_route_changes(id,user_email,student_id,start_year,changed_at,effective_month,from_state,to_state) VALUES($1,$2,$3,$4,now(),$5,$6,$7)',[randomUUID(),a.email,sid,year,month,JSON.stringify(blank),JSON.stringify(current)]);}finally{await db.end();}
 await a.api('transport-ledger/'+sid+'/payments','POST',pay(600));
 const row=async()=>(await a.api('transport-ledger/register?year='+year)).students.find(x=>x.id===sid),selected=async()=>(await row()).monthly.months.find(x=>x.month===month);
 assert.equal((await selected()).due,null);assert.equal((await selected()).received,600);
 await b.api('transport-ledger/'+sid+'/monthly-fee/'+ay+'/'+m,'PUT',{amount:850},404);
 const regPay=await a.api('fee-ledger/'+sid+'/payments','POST',pay(2000));if(month!==apr)await a.api('fee-ledger/'+sid+'/payments','POST',pay(1000,{paymentDate:apr+'-01'}));
 const browser=await chromium.launch({executablePath:process.env.CHROME,args:[...(await import('@sparticuz/chromium')).default.args,'--no-sandbox']});
 try{
 const ctx=await browser.newContext({viewport:{width:1366,height:900}});await ctx.route('**/*',r=>r.request().url().startsWith(base)?r.continue():r.abort());const p=await ctx.newPage();await p.goto(base);await p.fill('#loginEmail',a.email);await p.fill('#loginPassword',a.pass);await p.click('#loginForm button[type=submit]');await p.waitForSelector('#newStudent');await p.click('#navFeeSectionBtn');await p.click('#navShowTransportBtn');await p.click('[data-transport-route="route:parkham"]');const tr=p.locator('#transportTableBody tr[data-student-id="'+sid+'"]');
 assert((await tr.innerText()).includes('Monthly fee not set'));await p.click('[data-edit-transport-month="'+sid+'"]');await p.fill('#transportMonthlyFeeInput','850');await p.locator('#transportMonthlyFeeDialog button[type=submit]').click();await p.waitForFunction(()=>transportRouteStatus.textContent.includes('Monthly fee saved'));assert((await tr.innerText()).includes('DUE ₹250'));assert.equal((await selected()).due,250);
 assert.equal((await a.api('transport-ledger/register?year='+year)).students.find(x=>x.id===other).monthly.months.find(x=>x.month===month).due,null);
 const backup=await a.api('school-backup');assert.equal(backup.archive.data.transport_ledger_month_charges.length,1);assert.deepEqual((await a.api('school-restore','POST',backup)).conflicts,[]);
 const ledger=await a.api('transport-ledger/'+sid);const imported=await a.api('transport-ledger/'+sid+'/import','POST',{charges:ledger.charges});assert.equal(imported.rejected,0);
 // Equivalent annual plan may be converted only when legacy history is blank initial setup.
 await a.api('transport-ledger/route-fee','PUT',{routeKey:'Parkham',year,basis:'monthly',rate:850,months:11});assert.equal((await row()).feeAmount,9350);assert.equal((await selected()).amount,850);assert.equal((await selected()).due,250);
 const cred=await a.api('portal-admin/credential','POST',{role:'student',memberId:sid,action:'issue'});
 const mobile=await browser.newContext({viewport:{width:390,height:844},userAgent:'Mozilla/5.0 (Linux; Android 15) AppleWebKit/537.36 Chrome/131.0 Mobile Safari/537.36 ResultForgeAndroid/1.0'});await mobile.route('**/*',r=>r.request().url().startsWith(base)?r.continue():r.abort());const q=await mobile.newPage();await q.goto(base+'role-portal.html?role=student');await q.fill('[name=studentName]','Legacy Monthly Student');await q.fill('[name=fatherName]','Parent');await q.fill('[name=password]',cred.password);await q.click('#rpLoginForm button[type=submit]');await q.waitForSelector('#rpDashboard');await q.click('#rpAppNav [data-view=feeDetails]');await q.waitForSelector('[data-fee-type=regular]');await q.fill('#rpRegularCalendar',month);await q.dispatchEvent('#rpRegularCalendar','change');assert.equal(await q.locator('[data-fee-receipt]').count(),1);assert((await q.locator('#rpFeeHistory').innerText()).includes('Monthly regular fee: ₹1,000'));
 if(month!==apr){await q.fill('#rpRegularCalendar',apr);await q.dispatchEvent('#rpRegularCalendar','change');assert.equal(await q.locator('[data-fee-receipt]').count(),1);assert((await q.locator('#rpFeeHistory [data-fee-receipt]').innerText()).includes('1,000'));}
 await q.click('[data-fee-type=transport]');assert((await q.locator('#rpFeeHistory').innerText()).includes('DUE ₹250'));assert.equal(await q.locator('#rpTransportCalendar').inputValue(),month);
 if(month!==apr){await q.fill('#rpTransportCalendar',apr);await q.dispatchEvent('#rpTransportCalendar','change');assert((await q.locator('#rpFeeHistory').innerText()).includes('DUE ₹850'));await q.fill('#rpTransportCalendar',month);await q.dispatchEvent('#rpTransportCalendar','change');}
 assert((await q.locator('#rpFeeHistory').innerText()).includes('DUE ₹250'));await a.api('transport-ledger/'+sid+'/payments','POST',pay(250));await q.click('#rpFeeRefresh');await q.waitForFunction(()=>rpFeeHistory.textContent.includes('Paid toward month: ₹850')&&rpFeeHistory.querySelectorAll('.rf-fee-due-pulse').length===0);
 console.log('PASS legacy annual ₹9350, ₹850 monthly and ₹600 receipt show ₹250 due, exact month edit, other student untouched, equivalent conversion, mobile calendar filters and full payment clears due');
 }finally{await browser.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
