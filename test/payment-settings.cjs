'use strict';
const assert=require('node:assert/strict'),{randomUUID}=require('node:crypto'),{chromium}=require('playwright-core');
assert.equal(process.env.RF_DISPOSABLE,'yes');const base='http://127.0.0.1:'+(process.env.PORT||5091)+'/';
async function account(){
 const email=randomUUID()+'@example.invalid',pass=randomUUID();let token;
 const req=async(path,method='GET',body,status=200)=>{const r=await fetch(base+'api/'+path,{method,headers:{Authorization:'Bearer '+(token||''),'Content-Type':'application/json'},body:body===undefined?undefined:JSON.stringify(body)});const j=await r.json();assert.equal(r.status,status,path+' '+JSON.stringify(j));return j;};
 await req('auth/signup','POST',{email,pass,inviteCode:process.env.SIGNUP_CODE});token=(await req('auth/login','POST',{email,pass})).token;return {req,email,pass,token};
}
(async()=>{
 const a=await account(),b=await account(),id=randomUUID();
 assert.equal((await a.req('payment-settings')).provider,'none');
 await a.req('payment-settings','PUT',{provider:'razorpay'});
 const saved=await a.req('payment-settings');assert.equal(saved.provider,'razorpay');assert.equal(saved.connected,false);assert.equal(saved.autoReceiptEnabled,false);
 assert.equal((await b.req('payment-settings')).provider,'none');await b.req('payment-settings','PUT',{provider:'cashfree'});assert.equal((await a.req('payment-settings')).provider,'razorpay');
 await a.req('payment-settings','PUT',{provider:'invalid'},400);
 const demo=await fetch(base+'api/auth/login',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({email:'demo@school.com',pass:'demo'})}).then(r=>r.json());
 assert.equal((await fetch(base+'api/payment-settings',{method:'PUT',headers:{Authorization:'Bearer '+demo.token,'Content-Type':'application/json'},body:JSON.stringify({provider:'bank'})})).status,403);
 assert.equal((await fetch(base+'payment-settings-api.js')).status,404);
 assert.equal((await fetch(base+'api/payment-settings')).status,401);
 const backup=await a.req('school-backup');assert.equal(backup.archive.data.school_payment_preferences[0].provider,'razorpay');assert.deepEqual((await a.req('school-restore','POST',backup,201)).conflicts,[]);
 await a.req('students','POST',{students:[{id,studentName:'QR Test Student',classSection:'5TH'}]});
 assert.equal((await a.req('fee-ledger/'+id)).payments.length,0);
 console.log('PASS tenant scoped provider preference, demo and unauthenticated writes rejected, signed backup, no live payments enabled');
 const browser=await chromium.launch({executablePath:process.env.CHROME,args:[...(await import('@sparticuz/chromium')).default.args,'--no-sandbox']});
 try{
  const ctx=await browser.newContext({viewport:{width:1366,height:900}});await ctx.route('**/*',r=>r.request().url().startsWith(base)?r.continue():r.abort());const p=await ctx.newPage();p.setDefaultTimeout(12000);const errors=[];p.on('pageerror',e=>errors.push(e.message));
  await p.goto(base);await p.fill('#loginEmail',a.email);await p.fill('#loginPassword',a.pass);await p.click('#loginForm button[type=submit]');await p.waitForSelector('#newStudent');
  await p.click('#userProfileWidget');await p.waitForFunction(()=>!document.getElementById('rfPaymentProvider').disabled);assert.equal(await p.locator('#rfPaymentProvider').inputValue(),'razorpay');assert.equal(await p.locator('#rfAccountSettings').evaluate(e=>e.tagName),'SECTION');assert.equal(await p.locator('dialog[open]').count(),0);assert(await p.locator('#userProfileWidget').isVisible());assert(!(await p.locator('#manageView').isVisible()));
  await p.selectOption('#rfPaymentProvider','bank');await p.click('#rfSavePaymentProvider');await p.waitForFunction(()=>rfPaymentStatus.textContent.includes('Saved Bank'));assert.equal((await a.req('payment-settings')).provider,'bank');assert(await p.getByText('Not connected — automatic QR & receipts disabled',{exact:true}).isVisible());await p.click('#rfAccountSettingsClose');
  await p.click('#navFeeSectionBtn');await p.click('#navShowFeeManagerBtn');await p.waitForSelector('#feeClassFolderGrid button');await p.locator('#feeClassFolderGrid button').first().click();await p.locator('#feeTableBody button').first().click();
  await p.locator('#feeLedgerView [data-year]').first().click();await p.locator('#feeLedgerView [data-month="01"]').click();
  await p.click('#ledgerOnlinePayment');assert(await p.locator('#rfStudentQrDialog').isVisible());assert.equal(await p.locator('#rfQrMonth').inputValue(),'01');await p.selectOption('#rfQrMonth','02');await p.fill('#rfQrAmount','1500');assert((await p.locator('#rfQrPreview').innerText()).includes('February'));assert((await p.locator('#rfQrPreview').innerText()).includes('1,500'));assert(await p.locator('#rfGenerateQrBtn').isDisabled());assert.equal((await a.req('fee-ledger/'+id)).payments.length,0);
  await p.click('#rfQrOpenSettings');await p.waitForSelector('#rfAccountSettings');await p.click('#rfAccountSettingsClose');await p.waitForSelector('#feeManagerView');assert(!(await p.locator('#rfAccountSettings').isVisible()));
  assert.deepEqual(errors,[]);console.log('PASS desktop profile settings and monthly ledger QR setup, month selection and no unverified collection');
  const mobile=await browser.newContext({viewport:{width:390,height:844},userAgent:'Mozilla/5.0 (Linux; Android 15) AppleWebKit/537.36 Chrome/131.0 Mobile Safari/537.36 ResultForgeAndroid/1.0'});await mobile.route('**/*',r=>r.request().url().startsWith(base)?r.continue():r.abort());const m=await mobile.newPage();await m.goto(base);await m.fill('#loginEmail',a.email);await m.fill('#loginPassword',a.pass);await m.click('#loginForm button[type=submit]');await m.waitForSelector('#rfAppHub');await m.locator('.rf-app-update-secondary').click({timeout:5000}).catch(()=>{});await m.getByRole('button',{name:'More tools',exact:true}).click();await m.getByRole('button',{name:'School Admin account settings',exact:true}).click();await m.waitForFunction(()=>!rfPaymentProvider.disabled);assert.equal(await m.locator('#rfPaymentProvider').inputValue(),'bank');assert(await m.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1));assert.equal(await m.locator('dialog[open]').count(),0);assert(await m.locator('#rfAccountSettings').isVisible());assert(await m.locator('#rfAppBottom').isVisible());await m.getByRole('button',{name:'Back',exact:true}).first().click();await m.getByRole('button',{name:'School Admin account settings',exact:true}).waitFor();assert(!(await m.locator('#rfAccountSettings').isVisible()));console.log('PASS Android app profile opens the same isolated payment settings');
 }finally{await browser.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
