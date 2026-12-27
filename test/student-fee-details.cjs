'use strict';
const assert=require('node:assert/strict'),{randomUUID}=require('node:crypto'),jpeg=require('jpeg-js'),{chromium}=require('playwright-core'),academic=require('../academic-session'),school=require('../school-data');
assert.equal(process.env.RF_DISPOSABLE,'yes');
const base='http://127.0.0.1:'+(process.env.PORT||5091)+'/',year=academic.yearForDate(),ay=academic.yearLabel(year),prior=academic.yearLabel(year-1);
const date=new Date(Date.now()-86400000).toLocaleDateString('en-CA',{timeZone:'Asia/Kolkata'});
async function call(path,method='GET',body,token='',status=200){const response=await fetch(base+'api/'+path,{method,headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},body:body===undefined?undefined:JSON.stringify(body)});const result=await response.json();assert(status===200?response.ok:response.status===status,path+' '+response.status+' '+JSON.stringify(result));return result;}
async function create(label){const email=randomUUID()+'@example.invalid',pass=randomUUID();await call('auth/signup','POST',{email,pass,inviteCode:process.env.SIGNUP_CODE});const {token}=await call('auth/login','POST',{email,pass}),api=(p,m,b,s)=>call(p,m,b,token,s);await api('settings','POST',{school_name:label});const id=randomUUID(),other=randomUUID(),never=randomUUID();
 const student={id,studentName:'Fee Pupil',fatherName:'Fee Father',classSection:'5TH',newAdmission:false,address:'North',usesTransport:true};
 await api('students','POST',{students:[student,{...student,id:other,studentName:'Other Pupil',usesTransport:false},{...student,id:never,studentName:'No Bus',usesTransport:false}]});
 const issue=async(p)=>api('portal-admin/credential','POST',{role:'student',memberId:p,action:'issue'});return {api,id,student,other,never,credentials:await issue(id),otherCredentials:await issue(other),neverCredentials:await issue(never)};}
function pay(amount,extra={}){return {academicYear:ay,paymentDate:date,paymentTime:'14:25',paymentMode:'UPI',amount,requestId:randomUUID(),transactionId:'PRIVATE-TRANSACTION',remarks:'PRIVATE-ADMIN-NOTE',...extra};}
const login=(name,password)=>call('portal/login','POST',{role:'student',studentName:name,fatherName:'Fee Father',password});
(async()=>{
 const a=await create('School A'),b=await create('School B');
 const regular=await a.api('fee-ledger/'+a.id+'/payments','POST',pay(1200));
 await a.api('fee-ledger/'+a.id+'/payments','POST',pay(300,{paymentTime:'09:08'}));
 await a.api('fee-ledger/'+a.id+'/payments','POST',pay(150,{academicYear:prior}));
 await a.api('transport-ledger/route-fee','PUT',{routeKey:'North',year,basis:'monthly',rate:500,months:10});await a.api('transport-ledger/'+a.id+'/payments','POST',pay(400));
 const uniform=await a.api('extra-fees/uniform/'+a.id+'/payments','POST',pay(250,{uniformSize:30,quantity:2}));
 await a.api('extra-fees/material/'+a.id+'/payments','POST',pay(190,{materialCategory:'Books',materialItem:'Math book',quantity:1}));
 await a.api('extra-fees/exam/'+a.id+'/payments','POST',pay(500,{examTerm:'yearly'}));
 await a.api('fee-ledger/'+a.other+'/payments','POST',pay(7999));await b.api('fee-ledger/'+b.id+'/payments','POST',pay(9888));
 const sa=await login('Fee Pupil',a.credentials.password),sb=await login('Fee Pupil',b.credentials.password),sother=await login('Other Pupil',a.otherCredentials.password),snever=await login('No Bus',a.neverCredentials.password);
 const history=(session)=>call('portal/fees','GET',undefined,session.token);
 const h=await history(sa);assert.deepEqual([...new Set(h.payments.map(p=>p.category))].sort(),['exam','material','regular','transport','uniform']);assert.equal(h.payments.length,7);assert(h.transportEnabled);assert(h.payments.some(p=>p.payment_time==='14:25'));assert(h.payments.some(p=>p.academic_year===prior));assert(!JSON.stringify(h).includes('PRIVATE-'));assert(!JSON.stringify(h).includes('voucher_data'));assert(!JSON.stringify(h).includes('user_email'));
 assert.equal((await history(sb)).payments[0].amount,'9888.00');assert.equal((await history(sother)).payments[0].amount,'7999.00');assert.equal((await history(snever)).payments.length,0);assert.equal((await history(snever)).transportEnabled,false);
 await call('portal/fees?studentId='+b.id,'GET',undefined,sa.token,400);await call('portal/fees','GET',undefined,'',401);
 const photo='data:image/jpeg;base64,'+jpeg.encode({width:100,height:100,data:Buffer.alloc(40000,220)},80).data.toString('base64');
 const staff=await a.api('staff-attendance/staff','POST',{name:'Fee Teacher',code:'01',role:'Teacher',photo,consent:true,embedding:Array(1024).fill(.5),model:'human-3.3.6-faceres'});const staffCred=await a.api('portal-admin/credential','POST',{role:'staff',memberId:staff.id,action:'reveal'});const st=await call('portal/login','POST',{role:'staff',rollNumber:staff.roll_number,password:staffCred.password});await call('portal/password','POST',{password:'TestStaffPrivate123!'},st.token);await call('portal/fees','GET',undefined,st.token,403);
 console.log('PASS all five payment categories, timestamps, historical session, school and student isolation, no private admin data, no staff access');
 const browser=await chromium.launch({executablePath:process.env.CHROME,args:[...(await import('@sparticuz/chromium')).default.args,'--no-sandbox']});
 async function open(mobile,name,password){const ctx=await browser.newContext(mobile?{viewport:{width:390,height:844},timezoneId:'America/Los_Angeles',userAgent:'Mozilla/5.0 (Linux; Android 15) AppleWebKit/537.36 Chrome/131.0 Mobile Safari/537.36 ResultForgeAndroid/1.0'}:{viewport:{width:1366,height:850},timezoneId:'America/Los_Angeles'});await ctx.route('**/*',r=>r.request().url().startsWith(base)?r.continue():r.abort());const p=await ctx.newPage();await p.goto(base+'role-portal.html?role=student');await p.fill('[name=studentName]',name);await p.fill('[name=fatherName]','Fee Father');await p.fill('[name=password]',password);await p.click('#rpLoginForm button[type=submit]');await p.waitForSelector('#rpDashboard');if(mobile){await p.locator('#rpAppNav [data-view=feeDetails]').click();assert(await p.locator('#rpFeeDetails').isVisible());assert(!(await p.locator('#rpQr').isVisible()));}else{assert(await p.locator('#rpOpenFeeDetails').isVisible());await p.click('#rpOpenFeeDetails');}await p.waitForSelector('[data-fee-type=regular]');return {ctx,p};}
 try{
 const {ctx,p}=await open(false,'Fee Pupil',a.credentials.password);assert.equal(await p.locator('#rpFeeCategories button').count(),5);assert((await p.locator('#rpFeeHistory').innerText()).includes('2:25 PM IST'));assert((await p.locator('#rpFeeHistory').innerText()).includes('9:08 AM IST'));assert.equal(await p.locator('[data-fee-receipt]').count(),3);
 await p.selectOption('#rpFeeYear',ay);assert.equal(await p.locator('[data-fee-receipt]').count(),2);await p.click('[data-fee-type=uniform]');assert((await p.locator('#rpFeeHistory').innerText()).includes('Size 30'));
 await p.click('[data-fee-type=material]');assert((await p.locator('#rpFeeHistory').innerText()).includes('Math book'));
 await p.click('[data-fee-type=exam]');assert((await p.locator('#rpFeeHistory').innerText()).includes('Yearly'));
 await p.click('[data-fee-type=transport]');assert((await p.locator('#rpFeeHistory').innerText()).includes('400'));
 await p.click('[data-fee-type=regular]');await a.api('fee-ledger/'+a.id+'/payments/'+regular.payment.id+'/mode','PUT',{paymentMode:'Cash'});await p.click('#rpFeeRefresh');await p.waitForFunction(()=>rpFeeHistory.textContent.includes('Cash'));
 await a.api('fee-ledger/'+a.id+'/payments','POST',pay(123));await p.waitForFunction(()=>rpFeeHistory.textContent.includes('₹123.00')||rpFeeHistory.textContent.includes('₹123'),{},{timeout:25000});
 await a.api('extra-fees/uniform/'+a.id+'/payments/'+uniform.payment.id,'DELETE');await p.click('#rpFeeRefresh');await p.click('[data-fee-type=uniform]');await p.waitForFunction(()=>rpFeeHistory.textContent.includes('No payments recorded'));
 assert(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1));await p.screenshot({path:'/tmp/rf-student-fee-desktop.png'});await ctx.close();
 const mobile=await open(true,'Fee Pupil',a.credentials.password);await mobile.p.click('[data-fee-type=material]');assert((await mobile.p.locator('#rpFeeHistory').innerText()).includes('Math book'));assert.equal(await mobile.p.locator('#rpAppNav button').count(),5);await mobile.p.screenshot({path:'/tmp/rf-student-fee-mobile.png'});assert(await mobile.p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1));await mobile.p.locator('#rpAppNav [data-view=fees]').click();assert(await mobile.p.locator('#rpQr').isVisible());assert(!(await mobile.p.locator('#rpFeeDetails').isVisible()));await mobile.ctx.close();
 const empty=await open(true,'No Bus',a.neverCredentials.password);assert.equal(await empty.p.locator('[data-fee-type=transport]').count(),0);assert((await empty.p.locator('#rpFeeHistory').innerText()).includes('No payments recorded'));await empty.ctx.close();
 console.log('PASS desktop and Android fee details, category clicks, accurate IST, year filter, auto-refresh for new admin payments, update/delete sync and transport-only visibility');
 }finally{await browser.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
