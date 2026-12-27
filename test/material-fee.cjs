'use strict';
const assert=require('node:assert/strict'),{randomUUID}=require('node:crypto'),academic=require('../academic-session');
assert.equal(process.env.RF_DISPOSABLE,'yes');const base='http://127.0.0.1:5091/',year=academic.yearForDate(),date=year+'-12-26';
async function account(){const email=randomUUID()+'@example.invalid',pass=randomUUID();let token='';
 async function api(path,method='GET',body,status){const r=await fetch(base+'api/'+path,{method,headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},body:JSON.stringify(body)});const j=await r.json();assert(status?r.status===status:r.ok,[path,r.status,j.error].join(' '));return j;}
 await api('auth/signup','POST',{email,pass,inviteCode:process.env.SIGNUP_CODE});token=(await api('auth/login','POST',{email,pass})).token;return{api,email,pass};}
(async()=>{
 const a=await account(),b=await account(),sid=randomUUID(),sid2=randomUUID(),catalog='extra-fees/material/catalog',path='extra-fees/material/'+sid;
 await a.api('students','POST',{students:[{id:sid,studentName:'Book QA',classSection:'5TH'},{id:sid2,studentName:'Material QA',classSection:'UKG'}]});
 assert.deepEqual((await a.api(catalog)).categories,[{name:'Books',items:[]}]);
 await a.api(catalog,'POST',{category:'Books',item:'English Reader'});await a.api(catalog,'POST',{category:' books ',item:'english reader'});await a.api(catalog,'POST',{category:'Books',item:'Math Reader'});
 await a.api(catalog,'POST',{category:'Stationery'});await a.api(catalog,'POST',{category:'stationery',item:'Notebook'});await a.api(catalog,'POST',{category:'Bags',item:'School Bag'});
 assert.deepEqual((await a.api(catalog)).categories,[{name:'Books',items:['English Reader','Math Reader']},{name:'Bags',items:['School Bag']},{name:'Stationery',items:['Notebook']}]);
 assert.deepEqual((await b.api(catalog)).categories,[{name:'Books',items:[]}]);
 const payment={paymentDate:date,paymentTime:'12:00',paymentMode:'Cash',materialCategory:'Books',materialItem:'English Reader',quantity:2,amount:300,requestId:randomUUID()};
 const first=await a.api(path+'/payments','POST',payment);assert(first.payment.receipt_no.startsWith('MF-'));assert((await a.api(path+'/payments','POST',payment)).skipped);
 await a.api(path+'/payments','POST',{...payment,requestId:randomUUID(),materialCategory:'Stationery',materialItem:'Notebook',amount:100,quantity:1});
 await a.api(path+'/payments','POST',{...payment,requestId:randomUUID(),materialItem:''},400);
 await b.api(path+'/payments','POST',payment,404);
 assert.equal((await a.api('extra-fees/material/register?category=Books')).students.find(x=>x.id===sid).paid,300);
 assert.equal((await a.api('extra-fees/material/register')).students.find(x=>x.id===sid).paid,400);
 assert.equal((await a.api('extra-fees/uniform/register')).students.find(x=>x.id===sid).paid,0);
 const report=await a.api('money-report');assert.equal(report.entries.length,2);assert(report.entries.every(x=>x.purpose==='Material fee'));assert.equal(report.directory.length,0);
 assert.equal(+(await a.api('profit-loss?from='+year+'-12-01&to='+year+'-12-31')).rows.find(x=>x.source==='material').amount,400);
 const backup=await a.api('school-backup');assert.equal(backup.archive.data.extra_fee_payments.length,2);assert(backup.archive.data.material_fee_catalog.length>=6);assert.deepEqual((await a.api('school-restore','POST',backup)).conflicts,[]);
 await a.api(path+'/payments/'+first.payment.id,'PUT',{paymentMode:'UPI'});assert((await a.api('money-report')).entries.some(x=>x.receipt===first.payment.receipt_no&&x.mode==='UPI'));
 console.log('PASS persistent reusable categories and items, case normalization, quantity, receipt de-duplication, filtering, isolation, audit, backup, mode and profit/loss');
 const {chromium}=require('playwright-core'),browser=await chromium.launch({executablePath:process.env.CHROME,args:[...(await import('@sparticuz/chromium')).default.args,'--no-sandbox']});
 try{
 const ctx=await browser.newContext({viewport:{width:1366,height:900}});await ctx.route('**/*',r=>r.request().url().startsWith(base)?r.continue():r.abort());
 const p=await ctx.newPage();p.setDefaultTimeout(12000);p.on('dialog',d=>d.accept());const errors=[];p.on('pageerror',e=>{errors.push(e.message);console.log('PAGE ERROR',e.message);});
 await p.goto(base);await p.fill('#loginEmail',a.email);await p.fill('#loginPassword',a.pass);await p.click('#loginForm button[type=submit]');await p.waitForSelector('#newStudent');
 await p.click('#navFeeSectionBtn');await p.click('#navShowMaterialBtn');await p.waitForSelector('[data-material-class="5TH"]');
 await p.waitForFunction(()=>materialCategory.options.length===4);await p.fill('#materialNewCategory','Art Supplies');
 // Drop the acknowledgement AFTER the database commits, then let the same request retry.
 await p.route('**/api/extra-fees/material/catalog',async route=>{if(route.request().method()!=='POST')return route.fallback();const r=await route.fetch();assert.equal(r.status(),201);await route.abort('failed');},{times:1});
 await p.click('#materialSaveCategory');await p.waitForFunction(()=>materialCatalogStatus.textContent==='Category saved.');
 assert.equal(await p.locator('#materialCategory').inputValue(),'Art Supplies');await p.fill('#materialNewItem','Paint Set');await p.click('#materialSaveItem');await p.waitForFunction(()=>materialCatalogStatus.textContent.includes('Item saved'));
 await p.selectOption('#materialCategory','Books');await p.waitForFunction(()=>extraFeeStatus.textContent===''&&extraFeeCollected.textContent==='₹300');
 await p.click('[data-material-class="5TH"]');await p.locator('[data-extra-student="'+sid+'"] button').click();assert.equal(await p.locator('#extraMaterialCategory').inputValue(),'Books');
 await p.fill('#extraMaterialItem','Math Reader');await p.fill('#extraFeeForm [name=quantity]','2');await p.fill('#extraFeeForm [name=amount]','450');await p.fill('#extraFeeForm [name=paymentDate]',date);await p.route('**/api/extra-fees/material/'+sid+'/payments',async route=>{const r=await route.fetch();assert.equal(r.status(),201);await route.abort('failed');},{times:1});
 await p.click('#extraFeeForm button[type=submit]');await p.waitForFunction(()=>extraFeeDetailStatus.textContent.includes('Payment saved'));
 assert((await p.locator('#extraFeeHistory').innerText()).includes('Math Reader'));assert(!(await p.locator('#extraFeeHistory').innerText()).includes('Notebook'));
 await p.click('#navAccountSectionBtn');await p.click('#navShowReportBtn');await p.selectOption('#reportPeriod','all');await p.click('[data-fee-type="material"]');await p.waitForFunction(()=>reportFolderTitle.textContent==='Material Fee'&&reportIn.textContent==='₹850');
 await p.click('#reportAdd');await p.waitForFunction(()=>reportMaterialCategory.options.length>=5&&reportStudent.options.length>1);
 await p.selectOption('#reportStudent',sid2);await p.selectOption('#reportMaterialCategory','Art Supplies');await p.fill('#reportForm [name=materialItem]','Paint Set');await p.fill('#reportForm [name=quantity]','1');await p.fill('#reportForm [name=amount]','150');await p.fill('#reportForm [name=date]',date);await p.route('**/api/extra-fees/material/'+sid2+'/payments',async route=>{const r=await route.fetch();assert.equal(r.status(),201);await route.abort('failed');},{times:1});
 await p.click('#reportForm button[type=submit]');await p.waitForFunction(()=>reportIn.textContent==='₹1,000');
 assert.equal((await a.api('extra-fees/material/register?category=Art%20Supplies')).students.find(x=>x.id===sid2).paid,150);
 await p.click('#reportBack');await p.click('[data-payment-mode="Cash"]');await p.waitForFunction(()=>reportIn.textContent==='₹700');
 await p.click('#reportBack');await p.setViewportSize({width:390,height:844});await p.waitForFunction(()=>feeTypeFolders.scrollWidth<=feeTypeFolders.clientWidth+1);await p.click('#openNav');await p.click('#navShowMaterialBtn');await p.waitForFunction(()=>materialCategory.options.length===5);
 assert(await p.isVisible('#materialCatalogPanel'));assert.deepEqual(errors,[]);
 await a.api(path+'/payments/'+first.payment.id,'DELETE');assert.equal((await a.api('extra-fees/material/register')).students.find(x=>x.id===sid).paid,550);
 assert.equal((await a.api('extra-fees/material/'+sid2)).payments.length,1);
 console.log('PASS lost acknowledgement and safe retry for catalog, Material Fee purchase, and View Report payment; no duplicate entries; mobile and deletion');
 }finally{await browser.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
