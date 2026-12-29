'use strict';
const assert=require('node:assert/strict'),{randomUUID}=require('node:crypto'),{chromium}=require('playwright-core'),school=require('../school-data'),academic=require('../academic-session');
assert.equal(process.env.RF_DISPOSABLE,'yes');assert.equal(new URL(process.env.DATABASE_URL).hostname,'127.0.0.1');
const base='http://127.0.0.1:'+(process.env.PORT||5091)+'/',year=academic.yearForDate(),ay=academic.yearLabel(year),today=school.todayInIndia();
let token='';
async function call(path,method='GET',body){const r=await fetch(base+'api/'+path,{method,headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},body:body===undefined?undefined:JSON.stringify(body)});const j=await r.json();assert(r.ok,path+' '+r.status+' '+JSON.stringify(j));return j;}
(async()=>{
 const email=randomUUID()+'@example.invalid',pass=randomUUID(),id=randomUUID();
 await call('auth/signup','POST',{email,pass,inviteCode:process.env.SIGNUP_CODE});token=(await call('auth/login','POST',{email,pass})).token;
 await call('school-records','PUT',{version:0,payload:{classes:['LKG'],cards:[],templates:{},fees:{LKG:12000}}});
 await call('students','POST',{students:[{id,studentName:'Original Payment QA',fatherName:'Parent',classSection:'LKG',newAdmission:false,feeAmount:12000}]});
 const browser=await chromium.launch({executablePath:process.env.CHROME,args:[...(await import('@sparticuz/chromium')).default.args,'--no-sandbox']});
 try{
 const ctx=await browser.newContext({viewport:{width:1366,height:900}});await ctx.addInitScript(()=>{window.print=()=>{}});await ctx.route('**/*',r=>r.request().url().startsWith(base)?r.continue():process.env.SHEETJS&&r.request().url().includes('xlsx.full.min.js')?r.fulfill({path:process.env.SHEETJS,contentType:'application/javascript'}):r.abort());const p=await ctx.newPage();p.setDefaultTimeout(25000);p.on('dialog',d=>d.accept());const errors=[];p.on('pageerror',e=>errors.push(e.message));
 await p.goto(base);await p.fill('#loginEmail',email);await p.fill('#loginPassword',pass);await p.click('#loginForm [type=submit]');await p.waitForSelector('#newStudent');
 await p.click('#navAccountSectionBtn');await p.click('#navShowReportBtn');await p.click('#reportAdd');await p.selectOption('#reportPartyType','student');await p.waitForFunction(()=>reportStudent.options.length>1);await p.selectOption('#reportStudent',id);await p.fill('#reportForm [name=date]',today);await p.fill('#reportForm [name=time]','00:00');await p.fill('#reportForm [name=amount]','10000');assert.equal(await p.inputValue('#reportForm [name=billingMonth]'),'auto');
 const pop=p.waitForEvent('popup');await p.click('#reportForm button[type=submit]');const receipt=await pop;await receipt.waitForSelector('.receipt');assert.equal(await receipt.locator('.receipt').count(),10);await receipt.close();await p.bringToFront();await p.waitForSelector('#reportDialog',{state:'hidden'});
 const ledger=await call('fee-ledger/'+id+'?compact=1');assert.equal(ledger.payments.length,10);assert(ledger.payments.every(r=>Number(r.amount)===1000));assert.equal(ledger.payments.reduce((n,r)=>n+Number(r.amount),0),10000);
 let report=await call('money-report?from='+today+'&to='+today);assert.equal(report.entries.length,1);assert.equal(Number(report.entries[0].amount),10000);assert.equal(report.entries[0].allocations.length,10);
 await p.waitForFunction(()=>reportRows.textContent.includes('10,000')&&reportRows.textContent.includes('Fee month adjustment:'));
 const card=p.locator('#reportRows .mr-entry');assert.equal(await card.count(),1);assert((await card.innerText()).includes('April'));assert((await card.innerText()).includes('January'));assert((await p.locator('#reportIn').innerText()).includes('10,000'));
 const printPromise=p.waitForEvent('popup');await p.click('#reportPDF');const print=await printPromise;await print.waitForSelector('table');assert((await print.locator('body').innerText()).includes('Fee month adjustment:'));assert.equal(await print.locator('table').last().locator('tbody tr').count(),1);assert((await print.locator('table').last().innerText()).includes('10,000'));await print.close();await p.bringToFront();
 if(process.env.SHEETJS){const downloading=p.waitForEvent('download');await p.click('#reportExcel');const download=await downloading;const xlsx=require(process.env.SHEETJS),book=xlsx.read(require('node:fs').readFileSync(await download.path()),{type:'buffer'}),rows=xlsx.utils.sheet_to_json(book.Sheets.Entries,{header:1});assert.equal(rows.length,2);assert.equal(rows[1][6],10000);assert(rows[1].at(-1).includes('April'));console.log('PASS Excel contains one actual amount and month-adjustment column');}
 await p.click('#reportBillingDetails summary');const month=ledger.payments[0].billing_month;await p.fill('#reportBillingMonth',month);await p.dispatchEvent('#reportBillingMonth','change');await p.waitForFunction(()=>reportBillingRows.textContent.includes('10,000')&&reportBillingRows.textContent.includes('Allocated to'));assert.equal(await p.locator('#reportBillingRows .mr-entry').count(),1);assert((await p.locator('#reportBillingStatus').innerText()).includes('1,000'));
 // A genuine unrelated payment at the exact same timestamp remains separate.
 const request={academicYear:ay,paymentDate:today,paymentTime:'00:00',paymentMode:'Cash',amount:500,requestId:randomUUID(),paymentComponent:'regular',billingMonth:'auto'};
 await call('fee-ledger/'+id+'/payments','POST',request);
 report=await call('money-report?from='+today+'&to='+today);assert.deepEqual(report.entries.map(r=>Number(r.amount)).sort((a,b)=>a-b),[500,10000]);
 await call('fee-ledger/'+id+'/payments/'+ledger.payments[0].id,'DELETE',{reason:'QA test reversal'});
 report=await call('money-report?from='+today+'&to='+today);assert.deepEqual(report.entries.map(r=>Number(r.amount)).sort((a,b)=>a-b),[500,9000]);assert.equal(report.entries.find(r=>Number(r.amount)===9000).originalPaymentAmount,10000);
 assert.deepEqual(errors,[]);console.log('PASS View Report real ₹10,000 submission, one cash row, ten unchanged receipts, month filter, PDF, independent same-time payment, cancellation');
 }finally{await browser.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
