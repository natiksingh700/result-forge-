'use strict';
const assert=require('node:assert/strict'),{randomUUID}=require('node:crypto'),{chromium}=require('playwright-core'),{Pool}=require('pg'),school=require('../school-data'),cal=require('../school-calendar');
assert.equal(process.env.RF_DISPOSABLE,'yes');assert.equal(new URL(process.env.DATABASE_URL).hostname,'127.0.0.1');
const base='http://127.0.0.1:'+(process.env.PORT||5094)+'/',date=school.todayInIndia(),prev=cal.startYear(date,7)-1,ay=prev+'-'+(prev+1),current=(prev+1)+'-'+(prev+2);
const oldPath='fee-ledger/last-year-due',payPath=oldPath+'/payment';
async function call(path,method='GET',body,token='',status){const r=await fetch(base+'api/'+path,{method,headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},body:body===undefined?undefined:JSON.stringify(body)});const j=await r.json();assert(status?r.status===status:r.ok,path+' '+r.status+' '+JSON.stringify(j));return j;}
async function account(){const email=randomUUID()+'@example.invalid',pass=randomUUID(),sid=randomUUID();await call('auth/signup','POST',{email,pass,inviteCode:process.env.SIGNUP_CODE});const {token}=await call('auth/login','POST',{email,pass});const api=(p,m,b,s)=>call(p,m,b,token,s);await api('school-calendar','PUT',{startMonth:7});return{email,pass,sid,token,api};}
(async()=>{
 const a=await account(),other=await account(),paid=randomUUID(),newId=randomUUID(),missing=randomUUID();
 await a.api('students','POST',{students:[{id:a.sid,studentName:'Old Due QA',fatherName:'Old Parent',classSection:'5TH',usesTransport:true,address:'North',feeAmount:12000,newAdmission:false},{id:paid,studentName:'Paid QA',classSection:'5TH',newAdmission:false},{id:missing,studentName:'Missing old fee QA',classSection:'6TH',newAdmission:false},{id:newId,studentName:'New Admission QA',classSection:'4TH',newAdmission:true,admissionDate:date}]});
 await a.api('fee-ledger/'+a.sid+'/years','POST',{academicYear:ay,openingBalance:8000});
 await a.api('transport-ledger/'+a.sid+'/years','POST',{academicYear:ay,openingBalance:3000,chargeableMonths:12});
 await a.api('fee-ledger/'+paid+'/years','POST',{academicYear:ay,openingBalance:1000});
 const direct=(sid,kind,amount,year=ay)=>a.api((kind==='school'?'fee-ledger/':'transport-ledger/')+sid+'/payments?compact=1','POST',{academicYear:year,amount,billingMonth:'auto',requestId:randomUUID(),paymentDate:date,paymentTime:'00:00',paymentMode:'Cash',...(kind==='school'?{autoBulk:true}:{})});
 await direct(paid,'school',1000);await direct(a.sid,'school',1000);await direct(a.sid,'transport',500);await direct(a.sid,'school',200,current);
 const balances=async()=> (await a.api(oldPath)).students.find(x=>x.id===a.sid);
 const draft=(kind,amount,additional={})=>({studentId:a.sid,kind,academicYear:ay,requestId:randomUUID(),paymentDate:date,paymentTime:'00:00',paymentMode:'UPI',transactionId:'QA REF',remarks:'QA old balance',amount,...additional});
 const db=new Pool({connectionString:process.env.DATABASE_URL,ssl:{rejectUnauthorized:false}});
 let browser;
 try{
 assert.equal((await balances()).schoolDue,7000);assert.equal((await balances()).transportDue,2500);
 await a.api(payPath,'POST',draft('school',7001),409);
 await a.api(payPath,'POST',draft('school',100,{studentId:paid}),409);
 await a.api(payPath,'POST',draft('school',100,{studentId:newId}),400);
 await a.api(payPath,'POST',draft('school',100,{studentId:missing}),409);
 await a.api(payPath,'POST',draft('school',100,{academicYear:current}),409);
 await other.api(payPath,'POST',draft('school',100),404);
 await call(payPath,'POST',draft('school',100),'',401);
 console.log('PASS server rejects excess/no due, pre-admission, wrong year, other school and unauthenticated requests');
 browser=await chromium.launch({executablePath:process.env.CHROME,args:[...(await import('@sparticuz/chromium')).default.args,'--no-sandbox']});
 let savedDraft;
 async function open(mobile){
  const ctx=await browser.newContext(mobile?{viewport:{width:390,height:844},isMobile:true,hasTouch:true,userAgent:'Mozilla/5.0 (Linux; Android 15) AppleWebKit/537.36 Chrome/131.0 Mobile Safari/537.36 ResultForgeAndroid/1.0.2'}:{viewport:{width:1366,height:900}});
  await ctx.addInitScript(()=>{window.print=()=>{};});await ctx.route('**/*',r=>r.request().url().startsWith(base)?r.continue():r.abort());
  const p=await ctx.newPage(),errors=[];p.on('pageerror',e=>errors.push(e.message));p.on('dialog',d=>d.accept());p.setDefaultTimeout(20000);
  await p.goto(base);await p.fill('#loginEmail',a.email);await p.fill('#loginPassword',a.pass);await p.click('#loginForm button[type=submit]');
  if(mobile){await p.waitForSelector('#rfAppHub');await p.getByText('Got it',{exact:true}).click({timeout:1500}).catch(()=>{});await p.locator('#rfAppBottom [data-group=accounts]').click();await p.locator('[data-rf-route=navShowReportBtn]').click();}
  else{await p.waitForSelector('#newStudent');await p.click('#navAccountSectionBtn');await p.click('#navShowReportBtn');}
  return {p,ctx,errors};
 }
 const openDraft=async p=>{
  await p.click('#reportAdd');await p.selectOption('#reportPartyType','student');await p.waitForFunction(()=>reportStudent.options.length>1);
  await p.selectOption('#reportFeeType','last-year-due');await p.waitForFunction(()=>!reportStudent.disabled&&reportStudentHint.textContent.includes('verified prior-session'));
  assert.equal(await p.locator('#reportStudent option').count(),2);assert.match(await p.locator('#reportStudent').innerText(),/Old Due QA/);
  await p.selectOption('#reportStudent',a.sid);assert(await p.locator('#reportPriorDueKind').isVisible());
  assert(!(await p.locator('#reportFeeAllocationLabel').isVisible()));assert(!(await p.locator('#reportFeeMonthLabel').isVisible()));assert(!(await p.locator('#reportRegularComponentLabel').isVisible()));
  assert.match(await p.locator('#reportStudentYear').innerText(),new RegExp(ay));assert.equal(await p.locator('#reportForm [name=date]').inputValue(),date);
 };
 for(const mobile of [false,true]){
  const {p,ctx,errors}=await open(mobile);await openDraft(p);
  const kind=mobile?'transport':'school',amount=mobile?500:1000;
  await p.selectOption('#reportPriorDueKind',kind);assert.match(await p.locator('#reportPriorDueAmount').innerText(),mobile?/2,500/:/7,000/);
  await p.fill('#reportForm [name=amount]',String(amount));await p.fill('#reportForm [name=time]','00:00');
  await p.selectOption('#reportForm [name=mode]',mobile?'Cash':'UPI');await p.fill('#reportForm [name=reference]',mobile?'QA bus ref':'QA tuition ref');await p.fill('#reportForm [name=notes]',mobile?'Bus old due':'Tuition old due');
  const reply=p.waitForResponse(r=>r.url().endsWith('/'+payPath)&&r.request().method()==='POST');
  const popup=p.waitForEvent('popup');await p.click('#reportForm button[type=submit]');const [receipt,resp]=await Promise.all([popup,reply]);assert(resp.ok(),await resp.text());
  assert.equal(resp.request().postDataJSON().academicYear,ay);assert.equal(resp.request().postDataJSON().kind,kind);if(!mobile)savedDraft=resp.request().postDataJSON();
  await receipt.waitForFunction(()=>document.body.innerText.includes('Receipt'));assert.match(await receipt.locator('body').innerText(),new RegExp(ay));await receipt.close();await p.bringToFront();
  await p.waitForSelector('#reportDialog',{state:'hidden'});assert.deepEqual(errors,[]);
  if(!mobile){const same=await a.api(payPath,'POST',savedDraft);assert(same.skipped);assert.equal((same.payments||[same.payment]).reduce((n,r)=>n+Number(r.amount),0),amount);await a.api(payPath,'POST',{...savedDraft,amount:1001},409);}
  await ctx.close();
  console.log('PASS '+(mobile?'Android':'desktop')+' Add Entry selects verified old due, canonical '+kind+' receipt, exact previous session and cash details');
 }
 const report=await a.api('money-report?from='+date+'&to='+date);
 assert.equal(report.entries.reduce((n,r)=>n+Number(r.amount),0),4200);
 for(const [ref,amount,mode,notes] of [['QA tuition ref',1000,'UPI','Tuition old due'],['QA bus ref',500,'Cash','Bus old due']]){
  const rows=report.entries.filter(r=>r.reference===ref);assert.equal(rows.length,1);const r=rows[0];assert.equal(r.source,'fee');assert.equal(r.studentId,a.sid);assert.equal(r.year,ay);assert.equal(+r.amount,amount);assert.equal(r.date,date);assert.equal(r.time,'00:00');assert.equal(r.mode,mode);assert.equal(r.notes,notes);
 }
 assert.equal((await balances()).schoolDue,6000);assert.equal((await balances()).transportDue,2000);
 const currentReport=await a.api('fee-ledger/overview?year='+(prev+1));const pupil=currentReport.students.find(s=>s.id===a.sid);assert.equal(pupil.paid,200);
 assert.equal((await db.query('SELECT count(*)::int AS n FROM report_entries WHERE user_email=$1',[a.email])).rows[0].n,0);
 // Two independent cash submissions race for the same exact old balance.
 const first=draft('school',6000),second=draft('school',6000);
 const post=async b=>({body:b,response:await fetch(base+'api/'+payPath,{method:'POST',headers:{Authorization:'Bearer '+a.token,'Content-Type':'application/json'},body:JSON.stringify(b)})});
 const race=await Promise.all([post(first),post(second)]);assert.deepEqual(race.map(x=>x.response.status).sort(),[201,409]);
 const winner=race.find(x=>x.response.ok);assert((await a.api(payPath,'POST',winner.body)).skipped);assert.equal((await balances()).schoolDue,0);
 await db.query("INSERT INTO rf_school_feature_locks(user_email,feature) VALUES($1,'accounting'),($1,'transport_fee')",[a.email]);
 await a.api(payPath,'POST',draft('transport',100),423);
 await db.query("DELETE FROM rf_school_feature_locks WHERE user_email=$1 AND feature='accounting'",[a.email]);
 await a.api(payPath,'POST',draft('transport',100),423);await db.query("DELETE FROM rf_school_feature_locks WHERE user_email=$1",[a.email]);
 const closure=await a.api('fee-ledger/session-close','PUT',{year:prev});await a.api('fee-ledger/session-close','PUT',{year:prev,confirm:closure.revision});
 assert((await a.api(oldPath)).closed);await a.api(payPath,'POST',draft('transport',100),409);
 const {p,ctx,errors}=await open(false);await p.click('#reportAdd');await p.selectOption('#reportPartyType','student');await p.waitForFunction(()=>reportStudent.options.length>1);await p.selectOption('#reportFeeType','last-year-due');await p.waitForFunction(()=>reportStudentHint.textContent.includes('already carried forward'));assert.equal(await p.locator('#reportStudent option').count(),1);assert.deepEqual(errors,[]);await ctx.close();
 console.log('PASS one report row per actual payment, no manual/double cash, current session unchanged, atomic concurrent stale due rejection and replay, locks and closed carry blocked');
 // Annual mode should preserve original single payment and remain independent of the current year.
 await other.api('students','POST',{students:[{id:other.sid,studentName:'Annual Old QA',classSection:'5TH',usesTransport:true,address:'East',feeAmount:12000,newAdmission:false}]});
 await other.api('fee-ledger/'+other.sid+'/years','POST',{academicYear:ay,openingBalance:4000});
 await other.api('transport-ledger/'+other.sid+'/years','POST',{academicYear:ay,openingBalance:3000,chargeableMonths:12});
 await db.query('UPDATE user_settings SET regular_fee_modes=$2::jsonb WHERE email=$1',[other.email,JSON.stringify({[String(prev)]:'annual',['transport:'+prev]:'annual'})]);
 for(const kind of ['school','transport']){
  const b=draft(kind,1500,{studentId:other.sid}),saved=await other.api(payPath,'POST',b);
  assert.equal((saved.payments||[saved.payment]).length,1);assert.equal(saved.payment.billing_month,null);assert.equal(+saved.payment.amount,1500);assert((await other.api(payPath,'POST',b)).skipped);
 }
 console.log('PASS annual prior school and transport preserve one unsplit original receipt and idempotent replay');
 }finally{if(browser)await browser.close();await db.end();}
})().catch(e=>{console.error(e);process.exitCode=1;});
