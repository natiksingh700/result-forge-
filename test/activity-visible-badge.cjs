'use strict';
const assert=require('node:assert/strict'),{randomUUID}=require('node:crypto');
assert.equal(process.env.RF_DISPOSABLE,'yes');
const base='http://127.0.0.1:'+(process.env.RF_TEST_PORT||5091)+'/',email=randomUUID()+'@example.invalid',pass=randomUUID();let token='';
async function api(path,method='GET',body){const r=await fetch(base+'api/'+path,{method,headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},body:body===undefined?undefined:JSON.stringify(body)});const j=await r.json();assert(r.ok,path+' '+r.status+' '+JSON.stringify(j));return j;}
(async()=>{
 await api('auth/signup','POST',{email,pass,inviteCode:process.env.SIGNUP_CODE});token=(await api('auth/login','POST',{email,pass})).token;
 const entry=()=>({id:randomUUID(),name:'History QA',purpose:'Activity receipt',date:'2026-12-01',time:'10:00',mode:'Cash',direction:'in',amount:123});
 await api('money-report','POST',entry());
 await api('settings','POST',{school_name:'Hidden Settings Audit QA',school_board:'State'});
 const all=await api('audit-events?limit=1');assert.equal(all.events[0].category,'settings');
 const visible=await api('audit-events?hideSettings=1&limit=1');assert.equal(visible.events[0].category,'report');assert.equal(visible.total,1);
 if(!process.env.CHROME)return;
 const {chromium}=require('playwright-core'),browser=await chromium.launch({executablePath:process.env.CHROME,args:[...(await import('@sparticuz/chromium')).default.args,'--no-sandbox']});
 try{
  const p=await browser.newPage({viewport:{width:1200,height:900}});await p.route('**/*',r=>r.request().url().startsWith(base)?r.continue():r.abort());
  await p.goto(base);await p.fill('#loginEmail',email);await p.fill('#loginPassword',pass);await p.click('#loginForm button[type=submit]');await p.waitForSelector('#newStudent');
  await p.click('#navShowActivityHistoryBtn');await p.waitForFunction(()=>document.querySelector('#activityHistoryView').innerText.includes('1 changes'));
  await p.waitForFunction(()=>document.querySelector('#activityHistoryBadge').classList.contains('hidden'));
  await api('settings','POST',{school_name:'Another hidden setting',school_board:'State'});
  await p.evaluate(()=>window.dispatchEvent(new Event('resultForge:activity-updated')));await p.waitForResponse(r=>r.url().includes('hideSettings=1&limit=1'));
  await p.waitForTimeout(100);assert(await p.locator('#activityHistoryBadge').evaluate(e=>e.classList.contains('hidden')));
  await api('money-report','POST',entry());
  await p.evaluate(()=>window.dispatchEvent(new Event('resultForge:activity-updated')));await p.waitForFunction(()=>!document.querySelector('#activityHistoryBadge').classList.contains('hidden'));
  await p.evaluate(()=>window.openActivityHistory());await p.waitForFunction(()=>document.querySelector('#activityHistoryBadge').classList.contains('hidden'));
  assert.equal(await p.locator('#auditClearHistory').count(),0);
  console.log('PASS hidden settings cannot create an unread badge; visible report activity blinks and clears when opened; Clear History button absent.');
 }finally{await browser.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
