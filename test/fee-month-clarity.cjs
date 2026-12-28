'use strict';
const assert=require('node:assert/strict'),{randomUUID}=require('node:crypto'),{chromium}=require('playwright-core'),school=require('../school-data'),academic=require('../academic-session');
assert.equal(process.env.RF_DISPOSABLE,'yes');
assert.equal(new URL(process.env.DATABASE_URL).hostname,'127.0.0.1');
const base='http://127.0.0.1:'+(process.env.PORT||5091)+'/',year=academic.yearForDate(),ay=academic.yearLabel(year),today=school.todayInIndia(),nov=year+'-11',dec=year+'-12';
assert(today>=dec+'-28','fixture dates must be in the past');
let token='';
async function call(path,method='GET',body,auth=token){const r=await fetch(base+'api/'+path,{method,headers:{Authorization:'Bearer '+auth,'Content-Type':'application/json'},body:body===undefined?undefined:JSON.stringify(body)});const j=await r.json();assert(r.ok,path+' '+r.status+' '+JSON.stringify(j));return j;}
(async()=>{
 const email=randomUUID()+'@example.invalid',pass=randomUUID(),sid=randomUUID();
 await call('auth/signup','POST',{email,pass,inviteCode:process.env.SIGNUP_CODE});token=(await call('auth/login','POST',{email,pass})).token;
 await call('school-records','PUT',{version:0,payload:{classes:['PG'],cards:[],templates:{},fees:{PG:12000},admissionFees:{PG:3000}}});
 await call('students','POST',{students:[{id:sid,studentName:'Month Clarity QA',fatherName:'Parent',classSection:'PG',newAdmission:true,admissionDate:nov+'-11',usesTransport:true,address:'North'}]});
 await call('transport-ledger/route-fee','PUT',{routeKey:'North',year,basis:'annual',rate:15000,months:12});
 const path='fee-ledger/'+sid;
 // Reproduce an already-recorded legacy waiver; the new prorated cap must
 // not silently erase it. This SQL is only on the disposable test database.
 const db=new (require('pg').Pool)({connectionString:process.env.DATABASE_URL,ssl:false});
 try{await db.query('INSERT INTO fee_ledger_years(user_email,student_id,academic_year) VALUES($1,$2,$3)',[email,sid,ay]);await db.query('INSERT INTO fee_ledger_month_discounts(user_email,student_id,academic_year,month,amount) VALUES($1,$2,$3,$4,$5)',[email,sid,ay,'11',11600]);}finally{await db.end();}
 for(const [date,amount] of [[nov+'-25',1700],[dec+'-28',1000]])await call(path+'/payments','POST',{academicYear:ay,paymentDate:date,paymentTime:'00:00',paymentMode:'Cash',amount,requestId:randomUUID()});
 const ledger=await call(path+'?compact=1'),months=ledger.years[0].late_fee_months;assert.equal(ledger.payments.length,2);assert.equal(ledger.payments.reduce((n,p)=>n+Number(p.amount),0),2700);
 assert.deepEqual(months.filter(x=>x.month>=nov).map(x=>[x.discount,x.regular_paid,x.regular_due]),[[3000,0,0],[3000,0,0],[3000,0,0],[2600,400,0],[0,2300,700]]);
 const cred=await call('portal-admin/credential','POST',{role:'student',memberId:sid,action:'issue'});
 const browser=await chromium.launch({executablePath:process.env.CHROME,args:[...(await import('@sparticuz/chromium')).default.args,'--no-sandbox']});
 try{
  const context=await browser.newContext({viewport:{width:1280,height:900}});await context.route('**/*',r=>r.request().url().startsWith(base)?r.continue():r.abort());const p=await context.newPage();p.setDefaultTimeout(15000);p.on('dialog',d=>d.accept());const errors=[];p.on('pageerror',e=>errors.push(e.message));
  await p.goto(base);await p.fill('#loginEmail',email);await p.fill('#loginPassword',pass);await p.click('#loginForm [type=submit]');await p.waitForSelector('#newStudent');await p.click('#navFeeSectionBtn');await p.click('#navShowFeeManagerBtn');await p.locator('#feeClassFolderGrid button').first().click();await p.locator('#feeTableBody tr[data-student-id="'+sid+'"]').getByRole('button',{name:'Payment History'}).click();await p.click('[data-year="'+ay+'"]');
  const metric=async(m,k)=>p.locator('[data-month="'+m+'"] [data-ledger-metric="'+k+'"] strong').innerText();
  for(const [m,discount,cash,applied,due] of [['11','₹3,000','₹1,700','₹0','₹0'],['12','₹3,000','₹1,000','₹0','₹0'],['01','₹3,000','₹0','₹0','₹0'],['02','₹2,600','₹0','₹400','₹0'],['03','₹0','₹0','₹2,300','Upcoming ₹700']]){
   assert.equal(await metric(m,'discount'),discount);assert.equal(await metric(m,'received'),cash);assert.equal(await metric(m,'adjusted'),applied);assert.equal(await metric(m,'due'),due);
  }
  await p.click('[data-month="12"]');const history=p.locator('.ledger-cash-history');assert((await history.innerText()).includes('Actual payments received · ₹1,000'));assert((await history.innerText()).includes('March'));assert.equal(await history.locator('[data-original-cash-receipt]').count(),1);assert.equal(await p.locator('[data-receipt]').count(),0);
  const popup=p.waitForEvent('popup');await history.getByRole('button',{name:'Original receipt'}).click();const pop=await popup;await pop.waitForSelector('.receipt');assert((await pop.locator('.receipt').innerText()).includes('1,000'));await pop.close();assert.deepEqual(errors,[]);
  console.log('PASS actual month cards: ₹11,600 discount applied Nov–Feb, original ₹1,700 Nov and ₹1,000 Dec, Feb ₹400/March ₹2,300 adjusted, March ₹700 upcoming. Original receipt printable from Dec, no new payment.');
  const mobile=await browser.newContext({viewport:{width:390,height:844},userAgent:'Mozilla/5.0 (Linux; Android 15) AppleWebKit/537.36 Chrome/131.0 Mobile Safari/537.36 ResultForgeAndroid/1.0.2'});await mobile.route('**/*',r=>r.request().url().startsWith(base)?r.continue():r.abort());const q=await mobile.newPage();q.setDefaultTimeout(15000);q.on('pageerror',e=>console.log('STUDENT ERROR',e.message));q.on('console',m=>{if(m.type()==='error')console.log('STUDENT CONSOLE',m.text().slice(0,300));});
  await q.goto(base+'role-portal.html?role=student');await q.fill('[name=studentName]','Month Clarity QA');await q.fill('[name=fatherName]','Parent');await q.fill('[name=password]',cred.password);await q.click('#rpLoginForm button[type=submit]');await q.waitForSelector('#rpAppNav [data-view=feeDetails]');await q.click('#rpAppNav [data-view=feeDetails]');await q.waitForSelector('[data-fee-type=regular]');await q.click('[data-fee-type=regular]');try{await q.waitForSelector('#rpRegularCalendar');}catch(e){console.log((await q.locator('body').innerText()).slice(0,1500));throw e;}await q.fill('#rpRegularCalendar',dec);await q.dispatchEvent('#rpRegularCalendar','change');
  assert((await q.locator('[data-regular-month-summary]').innerText()).includes('Discount applied: ₹3,000'));assert((await q.locator('[data-actual-month-receipts="'+dec+'"]').innerText()).includes('₹1,000'));assert.equal(await q.locator('[data-fee-receipt]').count(),0);
  console.log('PASS student mobile: actual received and applied discount distinct, month allocations stay unchanged.');
 }finally{await browser.close();}
})().catch(e=>{console.error(e);process.exitCode=1});
