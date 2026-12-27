'use strict';
const assert=require('node:assert/strict'),{randomUUID}=require('node:crypto'),{chromium}=require('playwright-core'),school=require('../school-data');
assert.equal(process.env.RF_DISPOSABLE,'yes');
const base='http://127.0.0.1:'+(process.env.PORT||5091)+'/',today=school.todayInIndia(),month=today.slice(5,7);
(async()=>{
 const email=randomUUID()+'@example.invalid',pass=randomUUID(),sid=randomUUID();let token='';
 async function api(path,method='GET',body){const r=await fetch(base+'api/'+path,{method,headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},body:body===undefined?undefined:JSON.stringify(body)}),j=await r.json();assert(r.ok,path+' '+r.status+' '+JSON.stringify(j));return j;}
 await api('auth/signup','POST',{email,pass,inviteCode:process.env.SIGNUP_CODE});token=(await api('auth/login','POST',{email,pass})).token;
 await api('students','POST',{students:[{id:sid,studentName:'Fast receipt QA',fatherName:'Parent',classSection:'5TH',feeAmount:12000,newAdmission:false}]});
 const browser=await chromium.launch({executablePath:process.env.CHROME,args:[...(await import('@sparticuz/chromium')).default.args,'--no-sandbox']});
 let unblock;
 try{
  const ctx=await browser.newContext({viewport:{width:1366,height:900}});await ctx.route('**/*',r=>r.request().url().startsWith(base)?r.continue():r.abort());const p=await ctx.newPage();await p.goto(base);p.on('dialog',d=>d.accept());await p.fill('#loginEmail',email);await p.fill('#loginPassword',pass);await p.click('#loginForm button[type=submit]');await p.waitForSelector('#newStudent');await p.click('#navFeeSectionBtn');await p.click('#navShowFeeManagerBtn');await p.click('#feeClassFolderGrid button');await p.click('#feeTableBody button');await p.click('#feeLedgerView [data-year]');await p.click('[data-month="'+month+'"]');
  let readStarted;const started=new Promise(r=>readStarted=r),gate=new Promise(r=>unblock=r);const compactRoute=/\/api\/fee-ledger\/[^/?]+\?compact=1$/;
  await p.route(compactRoute,async r=>{readStarted();await gate;await r.continue();});
  await p.fill('#ledgerPaymentForm [name=amount]','600');await p.fill('#ledgerPaymentForm [name=paymentTime]','00:00');
  const [receipt]=await Promise.all([p.waitForEvent('popup'),p.click('#ledgerPaymentForm [type=submit]')]);
  await receipt.waitForFunction(()=>document.body.innerText.includes('RF-')&&document.body.innerText.includes('600'),{},{timeout:4000});await receipt.close();
  await started;assert((await p.locator('#feeLedgerView').innerText()).includes('600'));
  await p.fill('#ledgerPaymentForm [name=amount]','42');await p.fill('#ledgerPaymentForm [name=remarks]','New draft');
  await p.setInputFiles('#ledgerPaymentForm [name=voucher]',{name:'new-draft.png',mimeType:'image/png',buffer:Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/lF8AAAAASUVORK5CYII=','base64')});
  const response=p.waitForResponse(r=>compactRoute.test(r.url()));unblock();await response;await p.waitForFunction(()=>feeLedgerView.textContent.includes('DUE ₹400'));
  assert.equal(await p.inputValue('#ledgerPaymentForm [name=amount]'),'42');assert.equal(await p.inputValue('#ledgerPaymentForm [name=remarks]'),'New draft');assert.equal(await p.locator('#ledgerPaymentForm [name=voucher]').evaluate(el=>el.files[0]?.name),'new-draft.png');
  console.log('PASS confirmed receipt and draft immediately available despite held history GET; new amount, remark and voucher retained when balance refresh arrives');
 }finally{unblock?.();await browser.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
