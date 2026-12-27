'use strict';
const assert=require('node:assert/strict'),{randomUUID}=require('node:crypto'),{chromium}=require('playwright-core'),school=require('../school-data'),academic=require('../academic-session'),{sessionMonths}=require('../transport-billing');
assert.equal(process.env.RF_DISPOSABLE,'yes');
const base='http://127.0.0.1:'+(process.env.PORT||5091)+'/',year=academic.yearForDate(),ay=academic.yearLabel(year),today=school.todayInIndia(),month=today.slice(0,7),months=sessionMonths(year),otherMonth=months.find(m=>m!==month);
async function call(path,method='GET',body,token=''){const r=await fetch(base+'api/'+path,{method,headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},body:body===undefined?undefined:JSON.stringify(body)});const j=await r.json();assert(r.ok,path+' '+r.status+' '+JSON.stringify(j));return j;}
(async()=>{
 const email=randomUUID()+'@example.invalid',pass=randomUUID(),sid=randomUUID();await call('auth/signup','POST',{email,pass,inviteCode:process.env.SIGNUP_CODE});const {token}=await call('auth/login','POST',{email,pass});const a=(p,m,b)=>call(p,m,b,token);
 await a('students','POST',{students:[{id:sid,studentName:'Monthly Only',fatherName:'Parent',classSection:'5TH',newAdmission:false,feeAmount:12000}]});
 await a('fee-ledger/'+sid+'/payments','POST',{academicYear:ay,paymentDate:today,paymentTime:'00:00',paymentMode:'Cash',amount:500,requestId:randomUUID()});
 const summary=await a('fee-ledger/class-summary?year='+year);assert.equal(+summary.students[0].opening_balance_total,12000);assert.equal(+summary.students[0].payments_total,500);
 const cred=await a('portal-admin/credential','POST',{role:'student',memberId:sid,action:'issue'});
 const browser=await chromium.launch({executablePath:process.env.CHROME,args:[...(await import('@sparticuz/chromium')).default.args,'--no-sandbox']});
 try{
 const mobile=await browser.newContext({viewport:{width:390,height:844},userAgent:'Mozilla/5.0 (Linux; Android 15) AppleWebKit/537.36 Chrome/131.0 Mobile Safari/537.36 ResultForgeAndroid/1.0'});await mobile.route('**/*',r=>r.request().url().startsWith(base)?r.continue():r.abort());const q=await mobile.newPage();await q.goto(base+'role-portal.html?role=student');await q.fill('[name=studentName]','Monthly Only');await q.fill('[name=fatherName]','Parent');await q.fill('[name=password]',cred.password);await q.click('#rpLoginForm button[type=submit]');await q.waitForSelector('#rpDashboard');await q.click('#rpAppNav [data-view=feeDetails]');await q.waitForSelector('[data-fee-type=regular]');
 assert.equal(await q.locator('#rpRegularCalendar').inputValue(),month);
 const detail=q.locator('[data-regular-month-summary]'),card=q.locator('[data-fee-type=regular]');
 assert((await detail.innerText()).includes('Monthly regular fee: ₹1,000'));assert((await detail.innerText()).includes('Regular paid: ₹500'));assert((await detail.innerText()).includes('DUE ₹500'));
 assert((await card.innerText()).includes('DUE ₹500'));assert.equal(await q.locator('[data-fee-receipt]').count(),1);
 assert(!/₹11,500|₹12,000|Yearly fee|Session opening balance/.test(await q.locator('#rpFeeContents').innerText()));
 await q.fill('#rpRegularCalendar',otherMonth);await q.dispatchEvent('#rpRegularCalendar','change');assert((await detail.innerText()).includes('Regular paid: ₹0'));assert((await detail.innerText()).includes('Regular due: ₹1,000'));assert.equal(await q.locator('[data-fee-receipt]').count(),0);
 await q.getByRole('button',{name:'Show all receipt dates'}).click();assert.equal(await q.locator('[data-fee-receipt]').count(),1);assert.equal(await q.locator('#rpRegularCalendar').inputValue(),otherMonth);assert((await detail.innerText()).includes('Regular due: ₹1,000'));
 await q.fill('#rpRegularCalendar',month);await q.dispatchEvent('#rpRegularCalendar','change');assert((await detail.innerText()).includes('DUE ₹500'));assert.equal(await q.locator('[data-fee-receipt]').count(),1);
 const parent=await call('portal/login','POST',{role:'student',studentName:'Monthly Only',fatherName:'Parent',password:cred.password});const fees=await call('portal/fees','GET',undefined,parent.token);assert.equal(fees.regularFees[0].fee,12000);assert.equal(fees.regularFees[0].due,11500);
 assert(await q.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1));
 console.log('PASS December-like ₹1000/₹500 payment: student displays only ₹500 due, month changes to ₹1000, receipt filtering/optional all receipts, annual admin totals preserved');
 }finally{await browser.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
