'use strict';
// Disposable PostgreSQL and actual browser. Folder navigation must never broaden the selected period.
const assert=require('node:assert/strict'),{randomUUID}=require('node:crypto'),{todayInIndia}=require('../school-data');
assert.equal(process.env.RF_DISPOSABLE,'yes');
const base='http://127.0.0.1:5091/',today=todayInIndia(),[y,m]=today.split('-').map(Number);
const date=(year,month,d)=>new Date(Date.UTC(year,month-1,d)).toISOString().slice(0,10);
const previous=date(y,m-1,1);
(async()=>{
 const email=randomUUID()+'@example.invalid',pass=randomUUID();let token='';
 async function api(path,method='GET',body){const r=await fetch(base+'api/'+path,{method,headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},body:JSON.stringify(body)});const j=await r.json();assert(r.ok,[method,path,r.status,j.error].join(' '));return j;}
 await api('auth/signup','POST',{email,pass,inviteCode:process.env.SIGNUP_CODE});token=(await api('auth/login','POST',{email,pass})).token;
 const sid=randomUUID();await api('students','POST',{students:[{id:sid,studentName:'Report QA',classSection:'5TH',newAdmission:false,address:'North',usesTransport:true}]});
 for(const [d,amount] of [[previous,200],[today,100]])await api('money-report','POST',{id:randomUUID(),name:'Filter Vendor',date:d,time:'00:00',amount,purpose:'Audit expense',direction:'out',mode:'Cash',partyType:'other',expenseCategory:'Filter Category'});
 await api('extra-fees/uniform/'+sid+'/payments','POST',{paymentDate:previous,paymentTime:'00:00',amount:300,paymentMode:'UPI',uniformSize:30,quantity:1,requestId:randomUUID()});
 await api('extra-fees/uniform/'+sid+'/payments','POST',{paymentDate:today,paymentTime:'00:00',amount:50,paymentMode:'UPI',uniformSize:32,quantity:1,requestId:randomUUID()});
 const {chromium}=require('playwright-core'),browser=await chromium.launch({executablePath:process.env.CHROME,args:[...(await import('@sparticuz/chromium')).default.args,'--no-sandbox']});
 try{
 const ctx=await browser.newContext({viewport:{width:1366,height:900},timezoneId:'America/Los_Angeles'});
 await ctx.route('**/*',r=>r.request().url().startsWith(base)?r.continue():r.abort());const p=await ctx.newPage();p.setDefaultTimeout(12000);p.on('dialog',d=>d.dismiss());
 await p.goto(base);await p.fill('#loginEmail',email);await p.fill('#loginPassword',pass);await p.click('#loginForm [type=submit]');await p.waitForSelector('#newStudent');await p.click('#navAccountSectionBtn');await p.click('#navShowReportBtn');
 const wait=async(id,value)=>p.waitForFunction(([s,v])=>document.querySelector(s)?.textContent===v,[id,value]);
 async function assertRange(preset,from,to){assert.equal(await p.locator('#reportPeriod').inputValue(),preset);assert.equal(await p.locator('#reportFrom').inputValue(),from);assert.equal(await p.locator('#reportTo').inputValue(),to);}
 const from=date(y,m,1),to=date(y,m+1,0);
 await p.selectOption('#reportPeriod','month');await wait('#reportOut','₹100');await wait('#reportIn','₹50');await assertRange('month',from,to);
 for(const selector of ['[data-payment-mode="Cash"]','[data-expense-folder="all"]','[data-expense-folder="filter category"]']){
  await p.click(selector);await wait('#reportOut','₹100');await assertRange('month',from,to);await p.click('#reportBack');await wait('#reportOut','₹100');await assertRange('month',from,to);
 }
 await p.locator('#ledgerFolders button').filter({hasText:'Filter Vendor'}).click();await wait('#reportIn','₹100');await assertRange('month',from,to);await p.click('#allFolders');await wait('#reportIn','₹50');
 await p.click('[data-fee-type="uniform"]');await wait('#reportIn','₹50');await assertRange('month',from,to);await p.click('#allFolders');await wait('#reportOut','₹100');
 await p.selectOption('#reportPeriod','custom');await p.fill('#reportFrom',previous);await p.fill('#reportTo',previous);await p.dispatchEvent('#reportTo','change');await wait('#reportOut','₹200');await p.click('[data-payment-mode="Cash"]');await wait('#reportOut','₹200');await assertRange('custom',previous,previous);assert(await p.isVisible('#reportDateFields'));await p.click('#reportBack');await wait('#reportOut','₹200');await assertRange('custom',previous,previous);
 await p.selectOption('#reportPeriod','all');await wait('#reportOut','₹300');await p.click('[data-payment-mode="Cash"]');await wait('#reportOut','₹300');await assertRange('all','','');
 console.log('PASS selected month/custom/all ranges persist through mode, cashbook, category, person, additional fee, back navigation; India dates even abroad');
 }finally{await browser.close();}
})().catch(e=>{console.error(e);process.exitCode=1});
