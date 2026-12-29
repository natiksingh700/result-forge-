'use strict';
const assert=require('node:assert/strict'),{randomUUID}=require('node:crypto'),{chromium}=require('playwright-core'),school=require('../school-data'),academic=require('../academic-session');
assert.equal(process.env.RF_DISPOSABLE,'yes');assert.equal(new URL(process.env.DATABASE_URL).hostname,'127.0.0.1');
const origin='http://127.0.0.1:'+(process.env.PORT||5091)+'/',start=academic.yearForDate(),year=academic.yearLabel(start),date=school.todayInIndia(),email=randomUUID()+'@example.invalid',pass=randomUUID(),sid=randomUUID();
let token='';
async function api(path,method='GET',body,auth=token){const r=await fetch(origin+'api/'+path,{method,headers:{Authorization:'Bearer '+auth,'Content-Type':'application/json'},body:body===undefined?undefined:JSON.stringify(body)});const j=await r.json();assert(r.ok,path+' '+r.status+' '+JSON.stringify(j));return j;}
(async()=>{
 await api('auth/signup','POST',{email,pass,inviteCode:process.env.SIGNUP_CODE});token=(await api('auth/login','POST',{email,pass})).token;
 await api('students','POST',{students:[{id:sid,studentName:'Exam Cancellation QA',fatherName:'Parent QA',classSection:'5TH',newAdmission:false}]});
 const path='extra-fees/exam/'+sid;
 await api(path+'/amounts','PUT',{academicYear:year,amounts:[{examTerm:'half-yearly',amount:1000},{examTerm:'yearly',amount:1500}]});
 const pay=(amount,examTerm)=>api(path+'/payments','POST',{academicYear:year,paymentDate:date,paymentTime:'00:00',paymentMode:'Cash',requestId:randomUUID(),amount,examTerm});
 const first=(await pay(400,'half-yearly')).payment,second=(await pay(600,'half-yearly')).payment,other=(await pay(1500,'yearly')).payment;
 const credentials=await api('portal-admin/credential','POST',{role:'student',memberId:sid,action:'issue'});
 const pupil=(await api('portal/login','POST',{role:'student',studentName:'Exam Cancellation QA',fatherName:'Parent QA',password:credentials.password},'')).token;
 const register=async()=>((await api('extra-fees/exam/register?year='+start)).students.find(x=>x.id===sid)).terms;
 const check=async(paid,due)=>{
  assert.deepEqual(await register(),{'half-yearly':{amount:1000,paid},yearly:{amount:1500,paid:1500}});
  const student=(await api('portal/fees','GET',undefined,pupil)).examFees;
  assert.equal(+student.find(x=>x.exam_term==='half-yearly').due,due);
  assert.equal(+student.find(x=>x.exam_term==='yearly').due,0);
  const report=(await api('money-report?from='+date+'&to='+date)).entries.filter(x=>String(x.id).startsWith('exam:'));
  assert.equal(report.reduce((n,x)=>n+Number(x.amount),0),paid+1500);
 };
 await check(1000,0);
 const browser=await chromium.launch({executablePath:process.env.CHROME,args:[...(await import('@sparticuz/chromium')).default.args,'--no-sandbox']});
 try{
  const ctx=await browser.newContext({viewport:{width:390,height:844},userAgent:'Mozilla/5.0 (Linux; Android 15) AppleWebKit/537.36 Chrome/131.0 Mobile Safari/537.36 ResultForgeAndroid/1.0.2'});
  await ctx.route('**/*',r=>r.request().url().startsWith(origin)?r.continue():r.abort());const p=await ctx.newPage();p.setDefaultTimeout(15000);
  await p.goto(origin);await p.fill('#loginEmail',email);await p.fill('#loginPassword',pass);await p.click('#loginForm button[type=submit]');await p.waitForSelector('#rfAppHub');await p.getByText('Got it',{exact:true}).click({timeout:2000}).catch(()=>{});
  await p.locator('#rfAppBottom [data-group=fees]').click();await p.locator('[data-rf-route=navShowExamBtn]').click();await p.locator('[data-extra-student="'+sid+'"] button').click();
  await p.waitForSelector('[data-extra-receipt="'+second.id+'"]');
  const summary=p.locator('#extraExamStudentDue');assert.equal(await summary.locator('.rf-fee-due-pulse').count(),0);assert.match(await summary.innerText(),/Received: ₹1,000/);
  const dialogs=[];let approve=false;p.on('dialog',async d=>{dialogs.push({type:d.type(),message:d.message()});if(approve)await d.accept();else await d.dismiss();});
  const del=p.locator('[data-extra-receipt="'+second.id+'"] button').filter({hasText:'Delete'});
  await del.click();assert.equal(dialogs.length,1);assert.equal(dialogs[0].type,'confirm');assert.match(dialogs[0].message,/₹600/);await check(1000,0);
  approve=true;await del.click();await p.waitForFunction(()=>extraExamStudentDue.textContent.includes('DUE ₹600')&&extraExamStudentDue.textContent.includes('Received: ₹400'));assert.equal(dialogs.length,2);assert.equal(dialogs[1].type,'confirm');
  assert.equal(await p.locator('[data-extra-receipt="'+second.id+'"]').count(),0);await check(400,600);
  const history=await api(path);assert(history.cancelled.some(x=>x.id===second.id&&x.reason==='Examination fee payment cancelled from Payment History'));assert.deepEqual(new Set(history.payments.map(x=>x.id)),new Set([first.id,other.id]));
  await p.selectOption('#extraFeeForm [name=examTerm]','half-yearly');await p.fill('#extraFeeForm [name=amount]','600');await p.click('#extraFeeForm button[type=submit]');await p.waitForFunction(()=>extraFeeDetailStatus.textContent.includes('Payment saved'));
  assert.equal(await summary.locator('.rf-fee-due-pulse').count(),0);await check(1000,0);
  console.log('PASS one confirmation without reason typing, decline unchanged, cancellation restores due in register and student portal, report cash reduced once, archive preserved, replacement payment clears due');
 }finally{await browser.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
