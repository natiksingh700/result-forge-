'use strict';
const assert=require('node:assert/strict'),{randomUUID}=require('node:crypto'),{chromium}=require('playwright-core'),school=require('../school-data');
assert.equal(process.env.RF_DISPOSABLE,'yes');assert.equal(new URL(process.env.DATABASE_URL).hostname,'127.0.0.1');
const base='http://127.0.0.1:'+(process.env.PORT||5091)+'/',ua='Mozilla/5.0 (Linux; Android 15) AppleWebKit/537.36 Chrome/131.0 Mobile Safari/537.36 ResultForgeAndroid/1.0.2',month=school.todayInIndia().slice(5,7);
(async()=>{
 const email=randomUUID()+'@example.invalid',pass=randomUUID(),sid=randomUUID();let token='';
 async function api(path,method='GET',body){const r=await fetch(base+'api/'+path,{method,headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},body:body===undefined?undefined:JSON.stringify(body)}),j=await r.json();assert(r.ok,path+' '+r.status+' '+JSON.stringify(j));return j;}
 await api('auth/signup','POST',{email,pass,inviteCode:process.env.SIGNUP_CODE});token=(await api('auth/login','POST',{email,pass})).token;
 await api('students','POST',{students:[{id:sid,studentName:'Typography Test',fatherName:'Parent',classSection:'5TH',feeAmount:12000,newAdmission:false}]});
 const browser=await chromium.launch({executablePath:process.env.CHROME,args:[...(await import('@sparticuz/chromium')).default.args,'--no-sandbox']});
 async function ctx(options){const c=await browser.newContext(options);await c.route('**/*',r=>r.request().url().startsWith(base)?r.continue():r.abort());return c;}
 try{
  const c=await ctx({viewport:{width:390,height:844},isMobile:true,hasTouch:true,userAgent:ua,deviceScaleFactor:3});
  const p=await c.newPage();p.setDefaultTimeout(15000);const errors=[];p.on('pageerror',e=>errors.push(e.message));p.on('dialog',d=>d.accept());
  await p.goto(base);await p.waitForSelector('#loginForm');
  const font=async selector=>p.locator(selector).first().evaluate(e=>getComputedStyle(e).fontSize);
  assert.equal(await font('#loginEmail'),'15px');assert.equal(await p.locator('meta[name=text-scale]').getAttribute('content'),'scale');
  await p.fill('#loginEmail',email);await p.fill('#loginPassword',pass);await p.click('#loginForm button[type=submit]');await p.waitForSelector('#rfAppHub');await p.getByText('Got it',{exact:true}).click({timeout:2000}).catch(()=>{});
  await p.locator('#rfAppBottom [data-group=fees]').click();await p.locator('[data-rf-route=navShowFeeManagerBtn]').click();await p.locator('#feeClassFolderGrid button').first().click();await p.locator('#feeTableBody tr[data-student-id="'+sid+'"]').getByRole('button',{name:'Payment History'}).click();await p.click('#feeLedgerView [data-year]');await p.click('[data-month="'+month+'"]');
  const form=p.locator('#ledgerPaymentForm');await form.waitFor();
  const session=await c.newCDPSession(p);
  for(const [width,scale,dpr] of [[320,0.85,1],[360,1,2],[390,1.3,3],[430,1.8,3.5],[600,2,2]]){
   await session.send('Emulation.setDeviceMetricsOverride',{width,height:844,deviceScaleFactor:dpr,mobile:true});await session.send('Emulation.setEmulatedOSTextScale',{scale});
   assert.equal(await font('#ledgerPaymentForm [name=amount]'),'15px');
   assert.equal(await font('#ledgerPaymentForm label'),'12px');assert.equal(await font('#ledgerPaymentForm button[type=submit]'),'13px');
   assert.equal(await font('#feeLedgerView .ledger-balance-cell strong'),'15px');
   assert.equal(await p.locator('html').evaluate(e=>getComputedStyle(e).getPropertyValue('-webkit-text-size-adjust')),'100%');
   const dim=await form.evaluate(f=>({page:document.documentElement.scrollWidth,view:innerWidth,fields:[...f.querySelectorAll('input:not([type=hidden]),select')].filter(e=>!!e.getClientRects().length).map(e=>({h:e.getBoundingClientRect().height,w:e.getBoundingClientRect().width,right:e.getBoundingClientRect().right}))}));
   assert(dim.page<=dim.view+2,JSON.stringify(dim));assert(dim.fields.every(x=>x.h>=43&&x.w>0&&x.right<=width+2),JSON.stringify(dim));
   await form.locator('[name=amount]').fill('600');assert.equal(await form.locator('[name=amount]').inputValue(),'600');
   console.log('PASS fee form at '+width+'px, DPR '+dpr+', OS text scale '+scale);
  }
  await session.send('Emulation.setDeviceMetricsOverride',{width:390,height:844,deviceScaleFactor:3,mobile:true});
  await form.locator('[name=paymentTime]').fill('00:00');const [receipt]=await Promise.all([p.waitForEvent('popup'),form.locator('button[type=submit]').click()]);await receipt.waitForFunction(()=>document.body.innerText.includes('RF-')&&document.body.innerText.includes('600'));await receipt.close();
  await p.waitForFunction(()=>document.getElementById('feeLedgerView').textContent.includes('600'));
  await p.locator('#rfAppBottom [data-group=accounts]').click();await p.locator('[data-rf-route=navShowReportBtn]').click();await p.click('#reportAdd');await p.waitForSelector('#reportDialog[open]');assert.equal(await font('#reportForm input:not([type=hidden])'),'15px');assert(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+2));
  assert.deepEqual(errors,[]);await c.close();
  const web=await ctx({viewport:{width:390,height:844},isMobile:true});const w=await web.newPage();await w.goto(base);await w.waitForSelector('#loginForm');assert.equal(await w.locator('html').evaluate(e=>e.classList.contains('rf-android-app')),false);assert.equal(await w.locator('meta[name=text-scale]').count(),0);assert.notEqual(await w.locator('#loginEmail').evaluate(e=>getComputedStyle(e).fontSize),'15px');await web.close();
  console.log('PASS real payment submission and receipt, View Report dialog, normal website unaffected');
 }finally{await browser.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
