'use strict';
const assert=require('node:assert/strict'),{randomUUID}=require('node:crypto'),{chromium}=require('playwright-core'),school=require('../school-data'),cal=require('../school-calendar');
assert.equal(process.env.RF_DISPOSABLE,'yes');assert.equal(new URL(process.env.DATABASE_URL).hostname,'127.0.0.1');
const base='http://127.0.0.1:'+(process.env.PORT||5094)+'/',date=school.todayInIndia(),previous=cal.startYear(date,7)-1,ay=previous+'-'+(previous+1),current=(previous+1)+'-'+(previous+2);
async function call(path,method='GET',body,token='',status){const r=await fetch(base+'api/'+path,{method,headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},body:body===undefined?undefined:JSON.stringify(body)});const j=await r.json();assert(status?r.status===status:r.ok,path+' '+r.status+' '+JSON.stringify(j));return j;}
async function account(){const email=randomUUID()+'@example.invalid',pass=randomUUID(),sid=randomUUID();await call('auth/signup','POST',{email,pass,inviteCode:process.env.SIGNUP_CODE});const {token}=await call('auth/login','POST',{email,pass});const api=(p,m,b,s)=>call(p,m,b,token,s);await api('school-calendar','PUT',{startMonth:7});return{email,pass,sid,token,api};}
(async()=>{
const a=await account(),other=await account(),paid=randomUUID(),legacy=randomUUID(),newId=randomUUID();
await a.api('students','POST',{students:[{id:a.sid,studentName:'Due QA',fatherName:'Parent QA',classSection:'5TH',usesTransport:true,address:'North',feeAmount:12000,newAdmission:false},{id:paid,studentName:'Paid QA',classSection:'5TH',newAdmission:false},{id:legacy,studentName:'Legacy QA',classSection:'6TH',newAdmission:false},{id:newId,studentName:'New QA',classSection:'4TH',newAdmission:true,admissionDate:date}]});
const path='fee-ledger/last-year-due';
const add=(studentId,kind,amount,status)=>a.api(path,'POST',{studentId,kind,amount,academicYear:ay},status);
const pending=()=>a.api(path);
await a.api('fee-ledger/'+a.sid+'/years','POST',{academicYear:ay,openingBalance:8000});
await a.api('transport-ledger/'+a.sid+'/years','POST',{academicYear:ay,openingBalance:3000,chargeableMonths:12});
await a.api('fee-ledger/'+paid+'/years','POST',{academicYear:ay,openingBalance:1000});
const pay=(sid,kind,amount,year=ay,key=randomUUID())=>a.api((kind==='school'?'fee-ledger/':'transport-ledger/')+sid+'/payments?compact=1','POST',{academicYear:year,amount,billingMonth:'auto',requestId:key,paymentDate:date,paymentTime:'00:00',paymentMode:'Cash',...(kind==='school'?{autoBulk:true}:{})});
await pay(paid,'school',1200);await pay(a.sid,'school',1000);await pay(a.sid,'transport',500);
let v=await pending();assert.equal(v.academicYear,ay);assert.equal(v.students.length,1);assert.equal(v.students[0].schoolDue,7000);assert.equal(v.students[0].transportDue,2500);assert(!v.candidates.some(s=>s.id===newId));assert(v.candidates.some(s=>s.id===legacy&&s.school));
await add(a.sid,'school',100,409);await add(newId,'school',100,404);await other.api(path,'POST',{studentId:a.sid,kind:'school',amount:99,academicYear:ay},404);assert.deepEqual((await other.api(path)).students,[]);
await add(legacy,'school',2000);await add(legacy,'school',2000,409);v=await pending();assert.equal(v.students.find(s=>s.id===legacy).schoolDue,2000);
const before=await a.api('money-report?from='+date+'&to='+date);assert.equal(before.entries.reduce((n,p)=>n+Number(p.amount),0),2700);
await pay(a.sid,'school',200,current);v=await pending();assert.equal(v.students.find(s=>s.id===a.sid).schoolDue,7000);
console.log('PASS automatic old dues and category isolation, recorded advance excluded, safe legacy add, wrong student/session rejection, current year independent');
const browser=await chromium.launch({executablePath:process.env.CHROME,args:[...(await import('@sparticuz/chromium')).default.args,'--no-sandbox']});
try{
const ctx=await browser.newContext({viewport:{width:390,height:844},isMobile:true,hasTouch:true,userAgent:'Mozilla/5.0 (Linux; Android 15) AppleWebKit/537.36 Chrome/131.0 Mobile Safari/537.36 ResultForgeAndroid/1.0.2'});await ctx.route('**/*',r=>r.request().url().startsWith(base)?r.continue():r.abort());
const p=await ctx.newPage();const errors=[];p.on('pageerror',e=>errors.push(e.message));p.on('dialog',d=>d.accept());p.setDefaultTimeout(20000);await p.goto(base);await p.fill('#loginEmail',a.email);await p.fill('#loginPassword',a.pass);await p.click('#loginForm button[type=submit]');await p.waitForSelector('#rfAppHub');await p.getByText('Got it',{exact:true}).click({timeout:2000}).catch(()=>{});
await p.locator('#rfAppBottom [data-group=fees]').click();await p.locator('[data-rf-route=navLastYearDueBtn]').click();await p.waitForSelector('#rfPriorStudents [data-prior-receive]');assert.match(await p.locator('#rfPriorStudents').innerText(),/Due QA/);await p.locator('[data-prior-receive=school][data-student-id="'+a.sid+'"]').click();assert.equal(await p.locator('#rfPriorPaymentForm [name=paymentDate]').inputValue(),date);await p.fill('#rfPriorPaymentForm [name=amount]','1000');await p.fill('#rfPriorPaymentForm [name=paymentTime]','00:00');const [popup]=await Promise.all([p.waitForEvent('popup'),p.click('#rfPriorPaymentForm button[type=submit]')]);await popup.waitForFunction(()=>document.body.innerText.includes('Receipt'));await popup.close();await p.waitForFunction(id=>document.querySelector('[data-prior-receive=school][data-student-id="'+id+'"]')?.parentElement.textContent.includes('6,000'),a.sid);
assert.deepEqual(errors,[]);await p.locator('[data-prior-receive=transport][data-student-id="'+a.sid+'"]').click();await p.fill('#rfPriorPaymentForm [name=amount]','500');await p.fill('#rfPriorPaymentForm [name=paymentTime]','00:00');const [popup2]=await Promise.all([p.waitForEvent('popup'),p.click('#rfPriorPaymentForm button[type=submit]')]);await popup2.waitForFunction(()=>document.body.innerText.includes('Receipt'));await popup2.close();await p.waitForFunction(id=>document.querySelector('[data-prior-receive=transport][data-student-id="'+id+'"]')?.parentElement.textContent.includes('2,000'),a.sid);
v=await pending();assert.equal(v.students.find(s=>s.id===a.sid).schoolDue,6000);assert.equal(v.students.find(s=>s.id===a.sid).transportDue,2000);
const report=await a.api('money-report?from='+date+'&to='+date);assert.equal(report.entries.reduce((n,p)=>n+Number(p.amount),0),4400);assert(report.entries.some(r=>r.studentId===a.sid&&r.year===ay&&Number(r.amount)===1000));assert(report.entries.some(r=>r.studentId===a.sid&&r.year===ay&&Number(r.amount)===500));assert.deepEqual(errors,[]);
console.log('PASS Android Fees > Last Year Due direct school & transport receipt payments, actual current cash date, balances refreshed and View Report totals');
const closure=await a.api('fee-ledger/session-close','PUT',{year:previous});await a.api('fee-ledger/session-close','PUT',{year:previous,confirm:closure.revision});
v=await pending();assert.equal(v.closed,true);assert.equal(v.students.find(s=>s.id===a.sid).schoolDue,6000);assert.deepEqual(v.candidates,[]);
await p.click('#rfPriorRefresh');await p.waitForFunction(()=>document.getElementById('rfPriorStatus').textContent.includes('already included'));assert(await p.locator('[data-prior-receive=school][data-student-id="'+a.sid+'"]').isDisabled());
const blocked=await a.api(path,'POST',{studentId:a.sid,kind:'school',amount:100,academicYear:ay},409);assert(blocked.error.includes('Reopen'));
console.log('PASS closed session carry is displayed as read-only, no duplicate debt or receipt');
}finally{await browser.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
