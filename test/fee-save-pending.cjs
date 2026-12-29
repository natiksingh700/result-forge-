'use strict';
const assert=require('node:assert/strict');
const {randomUUID}=require('node:crypto');
const {chromium}=require('playwright-core');
assert.equal(process.env.RF_DISPOSABLE,'yes');
const base='http://127.0.0.1:'+(process.env.RF_TEST_PORT||5091)+'/';
async function call(path,method='GET',body,token=''){
 const res=await fetch(base+'api/'+path,{method,headers:{'Content-Type':'application/json',Authorization:'Bearer '+token},body:body===undefined?undefined:JSON.stringify(body)});
 const result=await res.json();assert(res.ok,path+' '+res.status+' '+result.error);return result;
}
(async()=>{
 const email=randomUUID()+'@example.invalid',pass=randomUUID(),sid=randomUUID();
 await call('auth/signup','POST',{email,pass,inviteCode:process.env.SIGNUP_CODE});
 const {token}=await call('auth/login','POST',{email,pass});
 await call('students','POST',{students:[{id:sid,studentName:'Pending Fee Test',classSection:'5TH',fatherName:'QA',motherName:'QA'}]},token);
 const browser=await chromium.launch({executablePath:process.env.CHROME,args:[...(await import('@sparticuz/chromium')).default.args,'--no-sandbox']});
 let release;
 try{
  const ctx=await browser.newContext({viewport:{width:1366,height:900}});await ctx.route('**/*',r=>r.request().url().startsWith(base)?r.continue():r.abort());
  await ctx.addInitScript(()=>{window.print=()=>{};});
  const p=await ctx.newPage();p.setDefaultTimeout(7000);p.on('dialog',d=>d.accept());
  await p.goto(base);await p.fill('#loginEmail',email);await p.fill('#loginPassword',pass);await p.click('#loginForm button[type=submit]');await p.waitForSelector('#newStudent');
  if(!await p.isVisible('#navShowFeeManagerBtn'))await p.click('#navFeeSectionBtn');await p.click('#navShowFeeManagerBtn');
  await p.click('#feeClassFolderGrid button');await p.click('#feeTableBody button');
  await p.click('#feeLedgerView [data-year]');
  const month=new Intl.DateTimeFormat('en-GB',{month:'2-digit',timeZone:'Asia/Kolkata'}).format(new Date());
  await p.click('[data-month="'+month+'"]');
  await p.fill('#ledgerPaymentForm [name=amount]','321');
  let start;const started=new Promise(resolve=>start=resolve),gate=new Promise(resolve=>release=resolve);
  const route=/\/api\/fee-ledger\/[^/?]+\/payments\?compact=1$/;
  await p.route(route,async r=>{start();await gate;await r.continue();});
  const popup=p.waitForEvent('popup',{timeout:1800}).catch(()=>null);
  await p.click('#ledgerPaymentForm [type=submit]');await started;
  const w=await popup,backEnabled=await p.locator('#ledgerBackMonths').isEnabled();
  console.log('While POST is deliberately held:',{popupOpened:!!w,backEnabled});
  if(w)assert((await w.locator('body').innerText()).includes('Saving payment'));
  if(backEnabled)await p.click('#ledgerBackMonths');
  const response=p.waitForResponse(x=>route.test(x.url()));
  release();await response;
  if(backEnabled){
   await p.waitForTimeout(500);
   const text=await p.locator('[data-month="'+month+'"]').innerText();
   console.log('Month card after confirmed POST:',text);
   assert(text.includes('321'),'Committed payment missing from visible month after navigating back mid-save');
  }
  assert(w,'Receipt window should be reserved immediately, before any network acknowledgement');
  assert(!backEnabled,'Prevent changing folder while the current receipt is being saved');
  await w.waitForFunction(()=>document.body.innerText.includes('321')&&document.body.innerText.includes('RF-'));
  await w.close();await p.bringToFront();
  await p.waitForFunction(()=>document.querySelector('#feeLedgerView').innerText.includes('321'),null,{polling:100,timeout:15000});
  await p.click('#ledgerBackMonths');
  assert((await p.locator('[data-month="'+month+'"]').innerText()).includes('321'));
  assert.equal((await call('fee-ledger/'+sid,'GET',undefined,token)).payments.length,1);
  console.log('PASS immediate pending popup, confirmed receipt, safe navigation and one saved payment');
  // A definitive rejection must not print, claim success or disable further work.
  await p.unroute(route);
  await p.click('[data-month="'+month+'"]');
  await p.fill('#ledgerPaymentForm [name=amount]','987');
  let rejectPost;const rejectionGate=new Promise(resolve=>rejectPost=resolve);
  await p.route(route,async r=>{await rejectionGate;await r.fulfill({status:400,contentType:'application/json',body:JSON.stringify({error:'Test rejection'})});});
  const [rejectedPopup]=await Promise.all([p.waitForEvent('popup'),p.click('#ledgerPaymentForm [type=submit]')]);
  assert((await rejectedPopup.locator('body').innerText()).includes('Saving payment'));
  const closed=rejectedPopup.waitForEvent('close');rejectPost();await closed;
  await p.waitForFunction(()=>!document.querySelector('#ledgerPaymentForm button[type=submit]').disabled);
  assert.equal(await p.inputValue('#ledgerPaymentForm [name=amount]'),'987');
  assert.equal((await call('fee-ledger/'+sid,'GET',undefined,token)).payments.length,1);
  console.log('PASS rejected payment closes pending popup, preserves draft and unlocks controls');
  // The sidebar remains usable. Reopening the same student must wait for a
  // pending receipt and the popup must retain the original student identity.
  await p.unroute(route);
  let finish,posted;const pendingPost=new Promise(resolve=>posted=resolve),pendingGate=new Promise(resolve=>finish=resolve);
  await p.route(route,async r=>{posted();await pendingGate;await r.continue();});
  const [secondPopup]=await Promise.all([p.waitForEvent('popup'),p.click('#ledgerPaymentForm [type=submit]')]);
  await pendingPost;
  await p.click('#navShowFeeManagerBtn');await p.click('#feeClassFolderGrid button');await p.click('#feeTableBody button');
  await p.waitForFunction(()=>document.querySelector('#feeLedgerView').textContent.includes('Saving the previous payment'));
  finish();
  await secondPopup.waitForFunction(()=>document.body.innerText.includes('987')&&document.body.innerText.includes('Pending Fee Test'));
  await secondPopup.close();
  await p.click('#feeLedgerView [data-year]');await p.click('[data-month="'+month+'"]');
  assert((await p.locator('#feeLedgerView').innerText()).includes('1,308'));
  assert.equal((await call('fee-ledger/'+sid,'GET',undefined,token)).payments.length,2);
  console.log('PASS re-enter ledger during pending receipt, correct identity and totals');
  // Editing a previous receipt must not erase a different, unsaved payment.
  await p.fill('#ledgerPaymentForm [name=amount]','444');
  await p.fill('#ledgerPaymentForm [name=remarks]','Still editing');
  await p.setInputFiles('#ledgerPaymentForm [name=voucher]',{name:'draft.png',mimeType:'image/png',buffer:Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/lF8AAAAASUVORK5CYII=','base64')});
  const checkDraft=async()=>{
   assert.equal(await p.inputValue('#ledgerPaymentForm [name=amount]'),'444');
   assert.equal(await p.inputValue('#ledgerPaymentForm [name=remarks]'),'Still editing');
   assert.equal(await p.locator('#ledgerPaymentForm [name=voucher]').evaluate(el=>el.files[0]?.name),'draft.png');
  };
  await p.locator('[data-payment-mode-id]').first().selectOption('UPI');
  await p.waitForFunction(()=>!document.querySelector('[data-payment-mode-id]').disabled);
  await checkDraft();
  await p.fill('[name=discount]','100');await p.click('#ledgerDiscountForm button');
  await p.waitForFunction(()=>!document.querySelector('#ledgerDiscountForm button').disabled);
  await checkDraft();
  p.removeAllListeners('dialog');let prompts=0;p.on('dialog',d=>{if(d.type()==='prompt'){prompts++;return d.dismiss();}return d.accept();});
  const deleted=p.waitForResponse(r=>r.request().method()==='DELETE'&&r.url().includes('/payments/'));
  await p.locator('[data-delete-payment]').first().click();await deleted;
  await p.waitForFunction(()=>document.querySelectorAll('[data-delete-payment]').length===1);
  await checkDraft();
  assert.equal(prompts,0,'single receipt deletion has no typing prompt');
  console.log('PASS payment draft and attached voucher survive mode, discount and receipt deletion without typing');
 }finally{release?.();await browser.close();}
})().catch(e=>{console.error(e);process.exitCode=1});
