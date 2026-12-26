'use strict';
const assert=require('node:assert/strict');
const {randomUUID}=require('node:crypto');
assert.equal(process.env.RF_DISPOSABLE,'yes');
const base='http://127.0.0.1:5091/';
async function account(){
 const email=randomUUID()+'@example.invalid',pass=randomUUID();let token='';
 async function req(path,method='GET',body,status){
  const r=await fetch(base+'api/'+path,{method,headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},body:JSON.stringify(body)});
  const data=await r.json();assert(status?r.status===status:r.ok,[path,r.status,data.error].join(' '));return data;
 }
 await req('auth/signup','POST',{email,pass,inviteCode:process.env.SIGNUP_CODE});
 token=(await req('auth/login','POST',{email,pass})).token;return {req,email,pass};
}
(async()=>{
 const a=await account(),b=await account();
 const payment={id:randomUUID(),name:'Neha',partyType:'staff',direction:'out',amount:100,date:'2026-12-26',time:'12:00',mode:'UPI',purpose:'Daily advance',payKind:'advance',period:'2026-12-26',expenseCategory:'Travel'};
 await a.req('salary','PUT',{name:'NEHA',salaryType:'datewise',date:'2026-12-26',amount:600});
 await a.req('money-report','POST',payment);
 const rename=(kind,name,newName,status)=>a.req('report-folders/rename','PUT',{kind,name,newName},status);
 await b.req('report-folders/rename','PUT',{kind:'person',name:'Neha',newName:'Other'},404);
 await rename('expense','Expenses','Main',400);
 await rename('expense','Travel','Expenses',400);
 await a.req('money-report','POST',{...payment,id:randomUUID(),name:'Other',partyType:'other',payKind:'',amount:50,expenseCategory:'Food'});
 await rename('person','Neha','Other',409);await rename('expense','Travel','Food',409);
 await rename('person',' neha ','Neha Sharma');await rename('expense','Travel','Transport');
 let report=await a.req('money-report');
 assert.equal(report.entries.find(x=>x.id===payment.id).name,'Neha Sharma');
 assert.equal(report.entries.find(x=>x.id===payment.id).expenseCategory,'Transport');
 assert.equal(report.salaries[0].name,'Neha Sharma');assert.equal(+report.salaries[0].amount,600);
 assert.equal(report.payroll[0].period,'2026-12-26');assert.equal(+report.payroll[0].amount,100);
 assert.equal(report.entries.reduce((s,x)=>s+Number(x.amount),0),150);
 await a.req('report-folders/visibility','PUT',{kind:'person',name:'Neha Sharma',archived:true});
 await rename('person','Neha Sharma','NEHA SHARMA');
 assert.equal((await a.req('money-report')).archivedFolders[0].name,'NEHA SHARMA');
 await a.req('report-folders/visibility','PUT',{kind:'person',name:'NEHA SHARMA',archived:false});
 const backup=await a.req('school-backup');assert.equal(backup.archive.data.school_salaries[0].name,'NEHA SHARMA');
 assert.equal(backup.archive.data.report_entries.find(x=>x.id===payment.id).expense_category,'Transport');
 console.log('PASS rename transactions, salaries, categories, case, collisions, archive, protection, tenant isolation and backup');
 if(!process.env.CHROME)return;
 const {chromium}=require('playwright-core');
 const browser=await chromium.launch({executablePath:process.env.CHROME,args:[...(await import('@sparticuz/chromium')).default.args,'--no-sandbox']});
 try {
  const ctx=await browser.newContext({viewport:{width:1200,height:900}});
  await ctx.route('**/*',r=>r.request().url().startsWith(base)?r.continue():r.abort());
  const p=await ctx.newPage();p.setDefaultTimeout(10000);
  await p.goto(base);await p.fill('#loginEmail',a.email);await p.fill('#loginPassword',a.pass);await p.click('#loginForm button[type=submit]');await p.waitForSelector('#newStudent');
  assert(!(await p.isVisible('#navShowReportBtn')));
  await p.click('#navAccountSectionBtn');assert(await p.isVisible('#navShowProfitLossBtn'));
  await p.click('#navShowProfitLossBtn');assert(await p.isVisible('#profitLossView'));assert(!(await p.isVisible('#moneyReportView')));
  await p.click('#navShowReportBtn');await p.selectOption('#reportPeriod','all');
  await p.locator('#ledgerFolders button').filter({hasText:'NEHA SHARMA'}).click();
  await p.click('#reportRenameFolder');await p.fill('#reportRenameForm [name=newName]','Other');await p.click('#reportRenameForm [type=submit]');
  await p.waitForFunction(()=>reportRenameError.textContent.includes('already exists')&&!reportRenameError.hidden);
  await p.fill('#reportRenameForm [name=newName]','New Neha');await p.click('#reportRenameForm [type=submit]');
  await p.waitForFunction(()=>reportFolderTitle.textContent==='New Neha'&&!reportRenameDialog.open);
  await p.waitForFunction(()=>reportIn.textContent.includes('100'));
  await p.click('#reportBack');await p.click('[data-expense-folder=transport]');
  await p.click('#reportRenameFolder');await p.fill('#reportRenameForm [name=newName]','Bus Travel');await p.click('#reportRenameForm [type=submit]');
  await p.waitForFunction(()=>reportFolderTitle.textContent==='Bus Travel'&&!reportRenameDialog.open);
  await p.waitForFunction(()=>reportOut.textContent.includes('100'));
  await p.click('#reportBack');await p.click('[data-payment-mode=UPI]');assert(!(await p.isVisible('#reportRenameFolder')));
  await p.click('#reportBack');await p.click('[data-expense-folder=all]');assert(!(await p.isVisible('#reportRenameFolder')));
  await p.setViewportSize({width:390,height:844});await p.click('#openNav');
  if(await p.isVisible('#navShowReportBtn'))await p.click('#navAccountSectionBtn');
  await p.click('#navAccountSectionBtn');assert(await p.isVisible('#navShowProfitLossBtn'));
  assert(await p.isVisible('#closeNav'));await p.click('#navShowProfitLossBtn');
  assert(await p.isVisible('#profitLossView'));assert(!(await p.isVisible('#portalNav')));
  console.log('PASS browser account dropdown desktop/mobile, placeholder, rename/error, retained totals, nested back and protected folders');
 }finally{await browser.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
