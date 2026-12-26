'use strict';
const assert=require('node:assert/strict'),{randomUUID}=require('node:crypto');
assert.equal(process.env.RF_DISPOSABLE,'yes');const base='http://127.0.0.1:'+(process.env.PORT||5091)+'/';
(async()=>{
 const email=randomUUID()+'@example.invalid',pass=randomUUID();let token='';
 async function api(path,method='GET',body){const r=await fetch(base+'api/'+path,{method,headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},body:JSON.stringify(body)});const j=await r.json();assert(r.ok,[path,r.status,j.error].join(' '));return j;}
 await api('auth/signup','POST',{email,pass,inviteCode:process.env.SIGNUP_CODE});token=(await api('auth/login','POST',{email,pass})).token;
 const date='2026-12-01',previous='2026-11-30';
 await api('salary','PUT',{name:'Shift boundary',salaryType:'datewise',date,amount:700});
 await api('salary','PUT',{name:'Shift boundary',salaryType:'datewise',date:previous,amount:300});
 const {chromium}=require('playwright-core'),browser=await chromium.launch({executablePath:process.env.CHROME,args:[...(await import('@sparticuz/chromium')).default.args,'--no-sandbox']});
 try{
  const ctx=await browser.newContext({viewport:{width:1280,height:850},timezoneId:'UTC'});
  await ctx.route('**/*',r=>r.request().url().startsWith(base)?r.continue():r.abort());
  await ctx.addInitScript(({time})=>{const RealDate=Date;window.Date=class extends RealDate {constructor(...args){super(...(args.length?args:[time]));}static now(){return time;}};},{time:Date.parse(date+'T00:15:00+05:30')});
  const p=await ctx.newPage();p.setDefaultTimeout(10000);p.on('dialog',d=>d.accept());
  await p.goto(base);await p.fill('#loginEmail',email);await p.fill('#loginPassword',pass);await p.click('#loginForm button[type=submit]');await p.waitForSelector('#newStudent');
  await p.click('#navAccountSectionBtn');await p.click('#navShowReportBtn');await p.selectOption('#reportPeriod','all');
  await p.waitForSelector('#salaryDueRows button');
  assert.equal(await p.locator('#reportFrom').inputValue(),'');
  const detail=await p.locator('#salaryDueRows').innerText();
  console.log('Dues at UTC Nov30 / India Dec1:',JSON.stringify(detail));
  assert.match(detail,/01 Dec|1 Dec/);assert.match(detail,/700/);assert.match(detail,/30 Nov/);assert.match(detail,/300/);
  await p.locator('#ledgerFolders button').filter({hasText:'Shift boundary'}).click();
  assert.equal(await p.locator('#salaryWorkPeriod').inputValue(),date);
  await p.click('#salaryAddWorkDate');assert.equal(await p.locator('#salaryForm [name=date]').inputValue(),date);
  console.log('PASS date-wise due alerts, preferred work date and new wage setup use India day, including month rollover in a UTC browser');
 }finally{await browser.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
