'use strict';
const assert=require('node:assert/strict'),{randomUUID}=require('node:crypto'),{chromium}=require('playwright-core'),school=require('../school-data'),academic=require('../academic-session');
assert.equal(process.env.RF_DISPOSABLE,'yes');
const origin='http://127.0.0.1:'+(process.env.PORT||5091)+'/',year=academic.yearForDate(),ay=academic.yearLabel(year),today=school.todayInIndia(),month=today.slice(0,7),april=year+'-04-01';
async function call(path,method='GET',body,token='',expected){const r=await fetch(origin+'api/'+path,{method,headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},body:body===undefined?undefined:JSON.stringify(body)});const j=await r.json();assert(expected?r.status===expected:r.ok,path+' '+r.status+' '+JSON.stringify(j));return j;}
async function account(){const email=randomUUID()+'@example.invalid',pass=randomUUID();await call('auth/signup','POST',{email,pass,inviteCode:process.env.SIGNUP_CODE});const {token}=await call('auth/login','POST',{email,pass});return {email,pass,token,api:(p,m,b,s)=>call(p,m,b,token,s)};}
const pay=(amount,extra={})=>({academicYear:ay,paymentDate:today,paymentTime:'00:00',paymentMode:'Cash',requestId:randomUUID(),amount,...extra});
(async()=>{
 const a=await account(),b=await account(),sid=randomUUID(),no=randomUUID(),other=randomUUID();
 await a.api('students','POST',{students:[{id:sid,studentName:'Transport Pupil',fatherName:'Parent',classSection:'5TH',newAdmission:false,address:'North',usesTransport:true,feeAmount:12000},{id:no,studentName:'No Bus',fatherName:'Parent',classSection:'5TH',newAdmission:false,address:'North',usesTransport:false,feeAmount:12000}]});
 await b.api('students','POST',{students:[{id:other,studentName:'Transport Pupil',fatherName:'Parent',classSection:'5TH',newAdmission:false,address:'North',usesTransport:true,feeAmount:9999}]});
 await a.api('transport-ledger/route-fee','PUT',{routeKey:'North',year,basis:'monthly',rate:800,months:12});
 if(month!==april.slice(0,7))await a.api('transport-ledger/'+sid+'/payments','POST',pay(800,{paymentDate:april}));
 await a.api('transport-ledger/'+sid+'/payments','POST',pay(500));await a.api('fee-ledger/'+sid+'/payments','POST',pay(5000));
 const register=async()=>(await a.api('transport-ledger/register?year='+year)).students.find(s=>s.id===sid);
 let row=await register(),current=row.monthly.months.find(m=>m.month===month);
 assert.equal(current.amount,800);assert.equal(current.paid,500);assert.equal(current.due,300);assert.equal(row.feeAmount,9600);
 const cred=await a.api('portal-admin/credential','POST',{role:'student',memberId:sid,action:'issue'}),pupil=await call('portal/login','POST',{role:'student',studentName:'Transport Pupil',fatherName:'Parent',password:cred.password});
 const fees=()=>call('portal/fees','GET',undefined,pupil.token);
 let fee=await fees();assert.equal(fee.regularFees.find(x=>x.academic_year===ay).fee,12000);assert.equal(fee.regularFees.find(x=>x.academic_year===ay).paid,5000);assert.equal(fee.regularFees.find(x=>x.academic_year===ay).due,7000);
 assert.deepEqual(fee.transportMonths.find(x=>x.academic_year===ay).months.find(x=>x.month===month),current);
 const otherCred=await b.api('portal-admin/credential','POST',{role:'student',memberId:other,action:'issue'});const otherStudent=await call('portal/login','POST',{role:'student',studentName:'Transport Pupil',fatherName:'Parent',password:otherCred.password});assert.equal((await call('portal/fees','GET',undefined,otherStudent.token)).regularFees[0].fee,9999);
 const noCred=await a.api('portal-admin/credential','POST',{role:'student',memberId:no,action:'issue'});const noLogin=await call('portal/login','POST',{role:'student',studentName:'No Bus',fatherName:'Parent',password:noCred.password});assert.equal((await call('portal/fees','GET',undefined,noLogin.token)).transportMonths.length,0);
 console.log('PASS shared monthly transport and yearly regular balances, transport eligibility and tenant isolation');
 const browser=await chromium.launch({executablePath:process.env.CHROME,args:[...(await import('@sparticuz/chromium')).default.args,'--no-sandbox']});
 try{
 const ctx=await browser.newContext({viewport:{width:1366,height:900}});await ctx.route('**/*',r=>r.request().url().startsWith(origin)?r.continue():r.abort());const p=await ctx.newPage();p.setDefaultTimeout(15000);await p.goto(origin);await p.fill('#loginEmail',a.email);await p.fill('#loginPassword',a.pass);await p.click('#loginForm button[type=submit]');await p.waitForSelector('#newStudent');
 await p.click('#navFeeSectionBtn');await p.click('#navShowTransportBtn');await p.waitForSelector('#transportRouteGrid [data-transport-route="route:north"]');assert.equal(await p.locator('#transportRegisterMonth').inputValue(),month);await p.click('[data-transport-route="route:north"]');
 const tr=p.locator('#transportTableBody tr[data-student-id="'+sid+'"]');const text=await tr.innerText();assert(text.includes('₹800')&&text.includes('₹500')&&text.includes('DUE ₹300'),text);assert(!text.includes('₹9,600'));
 await p.fill('#transportFeeAmount','1,200');await p.click('#saveTransportRate');await p.waitForFunction(()=>transportRouteStatus.textContent.includes('Route fee saved'));assert((await tr.innerText()).includes('₹1,200'));await p.fill('#transportFeeAmount','800');await p.click('#saveTransportRate');await p.waitForFunction(()=>transportRouteStatus.textContent.includes('Route fee saved'));
 await p.locator('#transportTableBody tr[data-student-id="'+sid+'"]').getByRole('button',{name:'Payment History'}).click();await p.waitForSelector('[data-year="'+ay+'"]');await p.click('[data-year="'+ay+'"]');await p.click('[data-month="'+month.slice(5)+'"]');assert((await p.locator('#feeLedgerView .stats-grid').innerText()).includes('DUE ₹300'));
 const parent=await browser.newContext({viewport:{width:390,height:844},userAgent:'Mozilla/5.0 (Linux; Android 15) AppleWebKit/537.36 Chrome/131.0 Mobile Safari/537.36 ResultForgeAndroid/1.0'});await parent.route('**/*',r=>r.request().url().startsWith(origin)?r.continue():r.abort());const q=await parent.newPage();await q.goto(origin+'role-portal.html?role=student');await q.fill('[name=studentName]','Transport Pupil');await q.fill('[name=fatherName]','Parent');await q.fill('[name=password]',cred.password);await q.click('#rpLoginForm button[type=submit]');await q.waitForSelector('#rpDashboard');await q.click('#rpAppNav [data-view=feeDetails]');await q.waitForSelector('[data-fee-type=regular]');let s=await q.locator('#rpFeeHistory').innerText();assert(s.includes('12,000')&&s.includes('5,000')&&s.includes('7,000'),s);
 await q.click('[data-fee-type=transport]');s=await q.locator('#rpFeeHistory').innerText();assert(s.includes('Monthly fee: ₹800')&&s.includes('Paid toward month: ₹500')&&s.includes('DUE ₹300'),s);assert.equal(await q.locator('#rpTransportMonth').inputValue(),month);
 await a.api('transport-ledger/'+sid+'/payments','POST',pay(300));await q.click('#rpFeeRefresh');await q.waitForFunction(()=>rpFeeHistory.textContent.includes('Paid toward month: ₹800')&&rpFeeHistory.querySelectorAll('.rf-fee-due-pulse').length===0);
 assert.equal((await register()).monthly.months.find(x=>x.month===month).due,0);
 await q.screenshot({path:'/tmp/rf-monthly-transport-student.png'});assert(await q.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1));
 console.log('PASS monthly default on Admin, monthly amount editing, student transport month and regular annual due, final payment removes due and no fabricated receipt');
 }finally{await browser.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
