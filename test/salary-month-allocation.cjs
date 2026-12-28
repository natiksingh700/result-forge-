'use strict';
const assert=require('node:assert/strict'),{randomUUID}=require('node:crypto'),{chromium}=require('playwright-core'),school=require('../school-data');
assert.equal(process.env.RF_DISPOSABLE,'yes');
const base='http://127.0.0.1:'+(process.env.PORT||5091)+'/',today=school.todayInIndia(),year=+today.slice(0,4),nov=year+'-11',dec=year+'-12';
assert(today>=dec+'-12','Fixture requires December');
let token='';
async function api(path,m='GET',body){const r=await fetch(base+'api/'+path,{method:m,headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},body:body===undefined?undefined:JSON.stringify(body)});const d=await r.json();assert(r.ok,path+' '+r.status+' '+JSON.stringify(d));return d;}
(async()=>{
 const email=randomUUID()+'@example.invalid',pass=randomUUID(),name='Salary Month QA',ref='07';
 await api('auth/signup','POST',{email,pass,inviteCode:process.env.SIGNUP_CODE});token=(await api('auth/login','POST',{email,pass})).token;
 await api('salary','PUT',{name,staffRef:ref,period:nov,amount:16500});
 const browser=await chromium.launch({executablePath:process.env.CHROME,args:[...(await import('@sparticuz/chromium')).default.args,'--no-sandbox']});
 try {
 const c=await browser.newContext({viewport:{width:1366,height:900}});await c.route('**/*',r=>r.request().url().startsWith(base)?r.continue():r.abort());await c.addInitScript(()=>{window.print=()=>{}});const p=await c.newPage();p.setDefaultTimeout(15000);p.on('dialog',d=>d.accept().catch(()=>{}));const errors=[];p.on('pageerror',e=>errors.push(e.message));
 await p.goto(base);await p.fill('#loginEmail',email);await p.fill('#loginPassword',pass);await p.click('#loginForm [type=submit]');await p.waitForSelector('#newStudent');await p.click('#navAccountSectionBtn');await p.click('#navShowReportBtn');await p.selectOption('#reportPeriod','all');await p.waitForFunction(()=>ledgerFolders.textContent.includes('Salary Month QA'));
 await p.locator('#ledgerFolders button').filter({hasText:name}).click();await p.waitForFunction(()=>reportFolderTitle.textContent.includes('Salary Month QA'));
 const field=n=>'#reportForm [name='+n+']',add=async()=>{await p.click('#reportAdd');await p.selectOption(field('payKind'),'advance');},save=async()=>{await p.click('#reportForm button[type=submit]');await p.waitForSelector('#reportDialog',{state:'hidden'});};
 async function pay(date,amount,mode){await add();await p.fill(field('date'),date);await p.fill(field('time'),'00:00');assert.equal(await p.inputValue(field('period')),date.slice(0,7));assert((await p.locator('#reportSalaryMonthHint').textContent()).includes('Automatically follows'));await p.fill(field('amount'),String(amount));await p.selectOption(field('mode'),mode);await save();}
 await pay(nov+'-12',1000,'UPI');
 await pay(dec+'-12',500,'Cash');await pay(dec+'-13',500,'Cash');
 let data=await api('money-report');assert.equal(data.entries.filter(r=>r.period===nov).reduce((n,r)=>n+Number(r.amount),0),1000);assert.equal(data.entries.filter(r=>r.period===dec).reduce((n,r)=>n+Number(r.amount),0),1000);
 await p.fill('#salaryPeriod',nov);await p.dispatchEvent('#salaryPeriod','change');await p.waitForFunction(()=>salaryStats.textContent.includes('1,000')&&salaryStats.textContent.includes('15,500'));
 assert((await p.locator('#salaryTypeSummary').textContent()).includes('November'));
 await p.fill('#salaryPeriod',dec);await p.dispatchEvent('#salaryPeriod','change');await p.waitForFunction(()=>salaryStats.textContent.includes('1,000')&&salaryStats.textContent.includes('15,500'));
 const popup=p.waitForEvent('popup');await p.click('#reportPDF');const w=await popup;await w.waitForFunction(()=>document.body.textContent.includes('November')&&document.body.textContent.includes('December'),undefined,{polling:100});const tables=await w.locator('table').allTextContents();const salary=tables.find(t=>t.includes('Net advances'));assert(salary.includes('November')&&salary.includes('December')&&salary.includes('₹1,000'));await w.close();await p.bringToFront();
 console.log('PASS actual Nov ₹1,000 and Dec ₹500+₹500 assigned to separate salary periods; each due ₹15,500, both named months on printed report.');
 // Deliberately allocated advance for a different month must be retained.
 await add();await p.fill(field('date'),dec+'-15');await p.fill(field('time'),'00:00');await p.fill(field('period'),nov);assert.equal(await p.inputValue(field('date')),dec+'-15');assert((await p.locator('#reportSalaryMonthHint').textContent()).includes('Payment date is in December'));await p.fill(field('amount'),'200');await save();
 data=await api('money-report');const cross=data.entries.find(r=>Number(r.amount)===200);assert.equal(cross.period,nov);assert.equal(cross.date,dec+'-15');
 // Reproduce the existing wrong period and correct through the new button, not a fake cash-date change.
 const old=(await api('money-report','POST',{id:randomUUID(),partyType:'staff',name,staffRef:ref,direction:'out',amount:333,date:nov+'-21',time:'00:00',mode:'UPI',purpose:'Legacy wrong period',payKind:'advance',period:dec,legacyFolder:true})).entry;
 await p.click('#reportRefresh');await p.waitForFunction(()=>reportRows.textContent.includes('Legacy wrong period'));await p.locator('#reportRows button').filter({hasText:'Legacy wrong period'}).click();await p.click('#reportEdit');assert.equal(await p.inputValue(field('period')),dec);assert((await p.locator('#reportSalaryMonthHint').textContent()).includes('Payment date is in November'));await p.click('#reportUsePaymentMonth');assert.equal(await p.inputValue(field('period')),nov);assert.equal(await p.inputValue(field('date')),nov+'-21');await save();
 data=await api('money-report');const fixed=data.entries.find(r=>r.id===old.id);assert.equal(fixed.period,nov);assert.equal(fixed.date,nov+'-21');assert.equal(Number(fixed.amount),333);assert.deepEqual(errors,[]);
 console.log('PASS deliberate cross-month advance stays allocated; existing mismatch corrected without changing date or amount.');
 }finally{await browser.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
