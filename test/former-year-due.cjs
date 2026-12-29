'use strict';
const assert=require('node:assert/strict'),{randomUUID}=require('node:crypto'),{chromium}=require('playwright-core'),school=require('../school-data'),calendar=require('../school-calendar');
assert.equal(process.env.RF_DISPOSABLE,'yes');assert.equal(new URL(process.env.DATABASE_URL).hostname,'127.0.0.1');
const base='http://127.0.0.1:'+(process.env.PORT||5091)+'/',date=school.todayInIndia(),prior=calendar.startYear(date)-1,ay=prior+'-'+(prior+1),path='fee-ledger/last-year-due';
async function account(){const email=randomUUID()+'@example.invalid',pass=randomUUID();let token='';async function req(path,method='GET',body,status){const r=await fetch(base+'api/'+path,{method,headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},body:body===undefined?undefined:JSON.stringify(body)});const j=await r.json();assert(status?r.status===status:r.ok,path+' '+r.status+' '+JSON.stringify(j));return j;}await req('auth/signup','POST',{email,pass,inviteCode:process.env.SIGNUP_CODE});token=(await req('auth/login','POST',{email,pass})).token;return {email,pass,req,token};}
(async()=>{
 const a=await account(),b=await account(),sid=randomUUID();
 await a.req('students','POST',{students:[{id:sid,studentName:'Same Name',fatherName:'QA Parent',classSection:'5TH',feeAmount:12000,newAdmission:false}]});
 const before=await a.req('fee-ledger/class-summary'),original=before.students.find(s=>s.student_id===sid);
 const name='Same Name',id=randomUUID(),body={requestId:id,academicYear:ay,name,total:10000,amount:3000,date,time:'00:00',mode:'Cash',reference:'QA reference',notes:'Prior school fee'};
 const first=await a.req(path+'/former-account','POST',body,201);assert.equal(first.account.academicYear,ay);
 const retry=await a.req(path+'/former-account','POST',body,201);assert(retry.skipped);
 await a.req(path+'/former-account','POST',{...body,amount:3001},409);
 const second={...body,requestId:randomUUID(),accountId:id,amount:2000};
 await a.req(path+'/former-account','POST',second,201);
 await a.req(path+'/former-account','POST',{...second,requestId:randomUUID(),amount:6000},409);
 await b.req(path+'/former-account','POST',{...second,requestId:randomUUID()},404);
 const snap=()=>a.req(path);let v=await snap(),acc=v.formerAccounts.find(x=>x.id===id);assert.deepEqual([+acc.total,+acc.paid,+acc.remaining],[10000,5000,5000]);assert.equal(v.formerCollections.length,2);assert(!v.students.some(s=>s.id===sid));assert.equal((await b.req(path)).formerAccounts.length,0);
 const zero=randomUUID();await a.req(path+'/former-account','POST',{...body,requestId:zero,name:'Zero payment',total:1500,amount:0},201);assert((await snap()).formerAccounts.some(x=>x.id===zero&&+x.remaining===1500));
 let report=await a.req('money-report');assert.equal(report.entries.length,2);assert.equal(report.entries.reduce((n,p)=>n+Number(p.amount),0),5000);assert(report.entries.every(x=>x.formerDueAccountId===id&&!x.receipt));assert(!report.directory.some(x=>x.name===name));
 let payment=report.entries.find(x=>x.id===second.requestId);await a.req('money-report/'+payment.id,'PUT',{...payment,partyType:'former-due',amount:8000},409);await a.req('money-report/'+payment.id,'PUT',{...payment,partyType:'former-due',amount:2500});
 v=await snap();assert.equal(+v.formerAccounts.find(x=>x.id===id).remaining,4500);
 await a.req(path+'/former-account/'+id,'PUT',{total:5000,expectedTotal:10000},400);
 await a.req(path+'/former-account/'+id,'PUT',{total:11000,expectedTotal:10000});assert.equal(+(await snap()).formerAccounts.find(x=>x.id===id).remaining,5500);
 const legacy=randomUUID();await a.req('money-report','POST',{id:legacy,partyType:'former-due',direction:'in',purpose:'Last Year Due',name:'Legacy Name',amount:500,date,time:'00:00',mode:'Cash'},201);
 const linked=randomUUID();await a.req(path+'/former-account','POST',{requestId:linked,legacyPaymentId:legacy,academicYear:ay,name:'Legacy Name',total:2000,amount:0},201);assert.equal(+(await snap()).formerAccounts.find(x=>x.id===linked).remaining,1500);assert.equal((await a.req('money-report')).entries.length,3);
 await a.req('fee-ledger/'+sid+'/convert-report','POST',{reportEntryId:legacy,version:(await a.req('money-report')).entries.find(x=>x.id===legacy).version},400);
 assert.deepEqual((await a.req('fee-ledger/class-summary')).students.find(s=>s.student_id===sid),original);
 const archive=await a.req('school-backup');assert(archive.archive.data.former_due_accounts.some(x=>x.id===id));const restored=await a.req('school-restore','POST',archive,201);assert.deepEqual(restored.conflicts,[]);
 console.log('PASS total vs actual paid/remaining, repeated payments, cap and same request replay, zero payment, legacy exact link, school isolation, receipt-free report, backup and current fee unchanged');
 const browser=await chromium.launch({executablePath:process.env.CHROME,args:[...(await import('@sparticuz/chromium')).default.args,'--no-sandbox']});
 try{for(const mobile of [false,true]){
  const ctx=await browser.newContext(mobile?{viewport:{width:390,height:844},isMobile:true,hasTouch:true,userAgent:'Mozilla/5.0 (Linux; Android 15) AppleWebKit/537.36 Chrome/131.0 Mobile Safari/537.36 ResultForgeAndroid/1.0.2'}:{viewport:{width:1366,height:900}});
  await ctx.route('**/*',r=>r.request().url().startsWith(base)?r.continue():r.abort());const p=await ctx.newPage();p.on('dialog',d=>d.accept());p.setDefaultTimeout(25000);const errors=[];p.on('pageerror',e=>errors.push(e.message));let popups=0;p.on('popup',()=>popups++);
  await p.goto(base);await p.fill('#loginEmail',a.email);await p.fill('#loginPassword',a.pass);await p.click('#loginForm button[type=submit]');await p.waitForSelector(mobile?'#rfAppHub':'#newStudent');
  const openReport=async()=>{if(mobile){await p.click('#rfAppBottom [data-group=accounts]');await p.click('[data-rf-route=navShowReportBtn]');}else{if(!await p.locator('#navShowReportBtn').isVisible())await p.click('#navAccountSectionBtn');await p.click('#navShowReportBtn');}};
  await openReport();await p.click('#reportAdd');
  if(mobile){await p.selectOption('#reportPartyType','student');await p.selectOption('#reportFeeType','former-due');}else await p.selectOption('#reportPartyType','former-due');
  await p.waitForFunction(()=>!document.querySelector('#reportFormerTotal').disabled);const nm=mobile?'Former Mobile':'Former Desktop';await p.fill('#reportForm [name=name]',nm);await p.fill('#reportFormerTotal','10000');await p.fill('#reportForm [name=amount]','3000');await p.fill('#reportForm [name=time]','00:00');
  assert((await p.locator('#reportFormerBalanceHint').innerText()).includes('7,000'));await p.click('#reportForm button[type=submit]');await p.waitForFunction(n=>document.querySelector('#reportRows').textContent.includes(n),nm);assert.equal(popups,0);
  const newAcc=(await snap()).formerAccounts.find(x=>x.name===nm);assert.deepEqual([+newAcc.total,+newAcc.paid,+newAcc.remaining],[10000,3000,7000]);
  await p.click('#reportAdd');await p.selectOption('#reportPartyType','former-due');await p.waitForFunction(id=>Array.from(document.querySelector('#reportFormerAccount').options).some(o=>o.value===id),newAcc.id);await p.selectOption('#reportFormerAccount',newAcc.id);await p.fill('#reportForm [name=amount]','2000');await p.fill('#reportForm [name=time]','00:00');assert((await p.locator('#reportFormerBalanceHint').innerText()).includes('5,000'));await p.click('#reportForm button[type=submit]');await p.waitForSelector('#reportDialog',{state:'hidden'});
  if(mobile){await p.click('#rfAppBottom [data-group=fees]');await p.click('[data-rf-route=navLastYearDueBtn]');}else{if(!await p.locator('#navLastYearDueBtn').isVisible())await p.click('#navFeeSectionBtn');await p.click('#navLastYearDueBtn');}
  await p.waitForFunction(id=>document.querySelector('[data-former-account="'+id+'"] [data-former-amount=remaining]')?.textContent.includes('5,000'),newAcc.id);const card=p.locator('[data-former-account="'+newAcc.id+'"]');assert((await card.innerText()).includes('10,000'));assert.equal(await card.getByText('Original receipt',{exact:true}).count(),0);assert.equal(popups,0);assert.deepEqual(errors,[]);await ctx.close();console.log('PASS '+(mobile?'Android':'Desktop')+' add total and received, next payment reduces same due, no print popup or receipt button');
 }}finally{await browser.close();}
 report=await a.req('money-report');payment=report.entries.find(x=>x.id===second.requestId);await a.req('money-report/'+payment.id,'DELETE',{version:payment.version});assert.equal(+(await snap()).formerAccounts.find(x=>x.id===id).remaining,8000);await a.req(path+'/former-account','POST',second,409);console.log('PASS deletion restores remaining and deleted payment cannot be replayed');
})().catch(e=>{console.error(e);process.exitCode=1});
