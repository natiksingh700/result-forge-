'use strict';
const assert=require('node:assert/strict'),{randomUUID}=require('node:crypto'),{chromium}=require('playwright-core'),school=require('../school-data'),academic=require('../academic-session');
assert.equal(process.env.RF_DISPOSABLE,'yes');assert.equal(new URL(process.env.DATABASE_URL).hostname,'127.0.0.1');
const base='http://127.0.0.1:'+(process.env.PORT||5091)+'/',year=academic.yearForDate(),ay=academic.yearLabel(year),today=school.todayInIndia(),months=require('../school-calendar').months(year),dec=year+'-12';
let token='';
async function call(path,method='GET',body){const r=await fetch(base+'api/'+path,{method,headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},body:body===undefined?undefined:JSON.stringify(body)});const j=await r.json();assert(r.ok,path+' '+r.status+' '+JSON.stringify(j));return j;}
(async()=>{
 const email=randomUUID()+'@example.invalid',pass=randomUUID(),id=randomUUID();
 await call('auth/signup','POST',{email,pass,inviteCode:process.env.SIGNUP_CODE});token=(await call('auth/login','POST',{email,pass})).token;
 await call('school-records','PUT',{version:0,payload:{classes:['9TH'],cards:[],templates:{},fees:{'9TH':30000}}});
 await call('students','POST',{students:[{id,studentName:'Oldest First QA',fatherName:'Parent',classSection:'9TH',newAdmission:false,feeAmount:30000}]});
 const browser=await chromium.launch({executablePath:process.env.CHROME,args:[...(await import('@sparticuz/chromium')).default.args,'--no-sandbox']});
 try{
 const ctx=await browser.newContext({viewport:{width:1366,height:900}});await ctx.route('**/*',r=>r.request().url().startsWith(base)?r.continue():r.abort());const p=await ctx.newPage();p.setDefaultTimeout(25000);p.on('dialog',d=>d.accept());
 await p.goto(base);await p.fill('#loginEmail',email);await p.fill('#loginPassword',pass);await p.click('#loginForm [type=submit]');await p.waitForSelector('#newStudent');
 await p.click('#navAccountSectionBtn');await p.click('#navShowReportBtn');
 async function pay(amount,expectedCount){
  await p.click('#reportAdd');await p.selectOption('#reportPartyType','student');await p.waitForFunction(()=>reportStudent.options.length>1);await p.selectOption('#reportStudent',id);await p.fill('#reportForm [name=date]',today);await p.fill('#reportForm [name=time]','00:00');await p.selectOption('#reportForm [name=billingMonth]',dec);await p.fill('#reportForm [name=amount]',String(amount));
  const pop=p.waitForEvent('popup');await p.click('#reportForm button[type=submit]');const w=await pop;await w.waitForSelector('.receipt');assert.equal(await w.locator('.receipt').count(),expectedCount);await w.close();await p.bringToFront();await p.waitForSelector('#reportDialog',{state:'hidden'});
 }
 await pay(10000,4);
 let ledger=await call('fee-ledger/'+id+'?compact=1');
 assert.deepEqual(ledger.payments.map(r=>[r.billing_month,Number(r.amount)]).sort(),[...months.slice(0,3),dec].sort().map(m=>[m,2500]));
 let data=await call('money-report?from='+today+'&to='+today);assert.equal(data.entries.length,1);assert.equal(Number(data.entries[0].amount),10000);assert.equal(data.entries[0].allocations.length,4);
 await p.waitForFunction(()=>reportRows.textContent.includes('10,000')&&reportRows.textContent.includes('April')&&reportRows.textContent.includes('June')&&reportRows.textContent.includes('December'));
 assert(!((await p.locator('#reportRows').innerText()).includes('January 2027')));
 await pay(2500,1);
 ledger=await call('fee-ledger/'+id+'?compact=1');assert.equal(ledger.payments.length,5);assert.equal(ledger.payments.filter(r=>r.billing_month===dec).length,1);assert.equal(Number(ledger.payments.find(r=>r.billing_month===months[3]).amount),2500);
 data=await call('money-report?from='+today+'&to='+today);assert.deepEqual(data.entries.map(r=>Number(r.amount)).sort((a,b)=>a-b),[2500,10000]);
 const fineId=randomUUID();
 await call('students','POST',{students:[{id:fineId,studentName:'Late Fee Oldest QA',fatherName:'Parent',classSection:'9TH',newAdmission:false,feeAmount:30000}]});
 await call('fee-ledger/late-fee-rules','PUT',{year,effectiveMonth:year+'-10',amount:100,classKey:'9TH',studentIds:[]});
 const payload={academicYear:ay,paymentDate:today,paymentTime:'00:01',paymentMode:'UPI',amount:10200,requestId:randomUUID(),paymentComponent:'regular',billingMonth:dec,autoBulk:true,reportSelectedFirst:true};
 const late=await call('fee-ledger/'+fineId+'/payments','POST',payload);
 assert.deepEqual(late.payments.map(r=>[r.payment_component,r.billing_month,Number(r.amount)]),[['late_fee',null,200],['regular',dec,2500],...months.slice(0,3).map(m=>['regular',m,2500])]);
 assert.equal((await call('fee-ledger/'+fineId+'/payments','POST',payload)).skipped,true);
 const fineReport=(await call('money-report?from='+today+'&to='+today)).entries.filter(r=>r.studentId===fineId);
 assert.equal(fineReport.length,1);assert.equal(Number(fineReport[0].amount),10200);assert.equal(fineReport[0].allocations.filter(a=>a.component==='late_fee').reduce((n,a)=>n+a.amount,0),200);
 console.log('PASS late fee ₹200 deducted, then selected December, then oldest April–June, same original cash and idempotent retry');
 console.log('PASS ₹30,000 yearly school fee / ₹10,000 received in December: December first, then April–June, actual 10k remains one report entry; extra 2.5k after December is settled goes to July.');
 }finally{await browser.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
