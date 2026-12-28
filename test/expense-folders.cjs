'use strict';
// Run against an isolated localhost database, never production.
const assert=require('node:assert/strict');
const {randomUUID,createHmac}=require('node:crypto');
assert.equal(process.env.RF_DISPOSABLE,'yes');
const base='http://127.0.0.1:5091/';
async function account(){
  const email=randomUUID()+'@example.invalid',pass=randomUUID();let token='';
  async function req(path,method='GET',body,status){
    const r=await fetch(base+'api/'+path,{method,headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},body:JSON.stringify(body)});
    const data=await r.json();assert(status?r.status===status:r.ok,[path,r.status,data.error].join(' '));return data;
  }
  await req('auth/signup','POST',{email,pass,inviteCode:process.env.SIGNUP_CODE});
  token=(await req('auth/login','POST',{email,pass})).token;
  return {email,pass,req};
}
const cash=(name,amount,details={})=>({id:randomUUID(),name,amount,partyType:'other',purpose:'General expense',direction:'out',date:'2026-12-01',time:'10:00',mode:'Cash',...details});
async function run(){
  const a=await account(),b=await account();
  const first=cash('Neha',2000,{expenseCategory:'Expenses'});
  const second=cash(' neha ',300,{expenseCategory:'  Stationery  '});
  await a.req('money-report','POST',first);await a.req('money-report','POST',second);
  await a.req('money-report','POST',cash('Vendor',400,{expenseCategory:'stationery'}));
  await a.req('money-report','POST',cash('Neha',1000,{payKind:'advance',partyType:'staff',period:'2026-12',expenseCategory:'Expenses'}));
  const report=await a.req('money-report');
  assert.equal(report.entries.length,4);
  assert.equal(report.entries.reduce((s,r)=>s+Number(r.amount),0),3700);
  assert.equal(report.entries.find(r=>r.id===second.id).expenseCategory,'Stationery');
  assert.equal(report.entries.find(r=>r.payKind).expenseCategory,null);
  assert.equal(report.entries.find(r=>r.payKind).partyType,'staff');
  assert.deepEqual((await b.req('money-report')).directory,[]);
  const empty=await a.req('money-report?from=2026-12-02&to=2026-12-02');
  assert.equal(empty.entries.length,0);assert(empty.directory.some(x=>x.name==='Neha'));
  await a.req('money-report/'+first.id,'PUT',{...first,version:1,amount:2100,expenseCategory:'Travel'});
  const edited=await a.req('money-report');
  assert.equal(edited.entries.find(r=>r.id===first.id).expenseCategory,'Travel');
  assert.equal(edited.entries.reduce((s,r)=>s+Number(r.amount),0),3800);
  await a.req('money-report/'+first.id,'DELETE',{version:2});
  assert.equal((await a.req('money-report')).entries.length,3);
  const backup=await a.req('school-backup');
  assert(backup.archive.data.report_entries.some(r=>r.expense_category==='Stationery'));
  const legacyAcct=await account();
  const prior=cash('Legacy',12,{direction:'in',partyType:undefined});
  await legacyAcct.req('money-report','POST',prior);
  const legacy=await legacyAcct.req('school-backup');
  for(const row of legacy.archive.data.report_entries){delete row.party_type;delete row.expense_category;}
  const signature=createHmac('sha256',process.env.AUTH_TOKEN_SECRET).update('ResultForge backup v2\n'+JSON.stringify(legacy.archive)).digest('hex');
  assert.deepEqual((await legacyAcct.req('school-restore','POST',{archive:legacy.archive,signature})).conflicts,[]);
  console.log('PASS API category/recipient one transaction, payroll exclusion, edit/delete, date-independent directory, tenant isolation, signed backup compatibility');

  if(!process.env.CHROME)return;
  const ui=await account(),{chromium}=require('playwright-core');
  const browser=await chromium.launch({executablePath:process.env.CHROME,args:[...(await import('@sparticuz/chromium')).default.args,'--no-sandbox']});
  try{
    const ctx=await browser.newContext({viewport:{width:1200,height:900}});
    await ctx.route('**/*',r=>r.request().url().startsWith(base)?r.continue():r.abort());
    const page=await ctx.newPage();page.setDefaultTimeout(8000);page.on('dialog',d=>d.accept());
    await page.goto(base);await page.fill('#loginEmail',ui.email);await page.fill('#loginPassword',ui.pass);await page.click('#loginForm button[type=submit]');await page.waitForSelector('#newStudent');
    if(!await page.isVisible('#navShowReportBtn'))await page.click('#navAccountSectionBtn');await page.click('#navShowReportBtn');await page.selectOption('#reportPeriod','all');
    const click=(s)=>page.click(s), fill=(s,x)=>page.fill(s,String(x));
    const wait=async(s,t)=>page.waitForFunction(([s,t])=>document.querySelector(s)?.textContent.includes(t),[s,t]);
    await click('[data-expense-folder=all]');
    assert(await page.isVisible('#salarySetup'));assert(!(await page.isVisible('#salaryPanel')));
    await click('#salarySetup');assert.equal(await page.locator('#salaryForm [name=name]').inputValue(),'');await click('#salaryClose');
    await click('#reportAdd'); assert.equal(await page.locator('#reportForm [name=name]').inputValue(),'');
    assert.equal(await page.locator('#reportForm [name=expenseCategory]').inputValue(),'Expenses');
    assert(!(await page.isVisible('#reportPayKindLabel')));
    await fill('#reportForm [name=name]','Neha');await fill('#reportForm [name=purpose]','Office purchase');await fill('#reportForm [name=amount]',2000);
    await click('#reportForm button[type=submit]');await page.waitForSelector('#reportDialog',{state:'hidden'});await wait('#reportOut','2,000');
    await click('#allFolders');await wait('#reportOut','2,000');
    assert.equal(await page.locator('#ledgerFolders button').count(),1);
    assert((await page.locator('[data-expense-folder=all]').innerText()).includes('2,000'));
    assert((await page.locator('#ledgerFolders button').first().innerText()).includes('2,000'));
    await page.locator('#ledgerFolders button').filter({hasText:'Neha'}).click();await wait('#reportIn','2,000');
    assert(await page.isVisible('#salarySetup'));
    await click('#salarySetup');assert.equal(await page.locator('#salaryForm [name=name]').inputValue(),'Neha');await click('#salaryClose');
    await click('#reportAdd');await page.check('#reportForm [name=direction][value=in]');await fill('#reportForm [name=expenseCategory]','Stationery');await fill('#reportForm [name=purpose]','Pens');await fill('#reportForm [name=amount]',300);
    await click('#reportForm button[type=submit]');await page.waitForSelector('#reportDialog',{state:'hidden'});await wait('#reportIn','2,300');
    await click('#allFolders');await wait('#reportOut','2,300');
    assert((await page.locator('[data-expense-folder=stationery]').innerText()).includes('300'));
    await click('[data-expense-folder=stationery]');await wait('#reportOut','300');
    assert(!(await page.isVisible('#salaryPanel')));assert(await page.isVisible('#salarySetup'));
    await click('#salarySetup');assert.equal(await page.locator('#salaryForm [name=name]').inputValue(),'');await click('#salaryClose');
    await page.locator('#reportRows button').first().click();await click('#reportEdit');await fill('#reportForm [name=amount]',400);
    await click('#reportForm button[type=submit]');await page.waitForSelector('#reportDialog',{state:'hidden'});await wait('#reportOut','400');
    await click('#allFolders');await wait('#reportOut','2,400');
    assert((await page.locator('#ledgerFolders button').first().innerText()).includes('2,400'));
    await click('[data-expense-folder=stationery]');await wait('#reportOut','400');await page.locator('#reportRows button').first().click();await click('#reportDelete');await click('#reportRemove');await page.waitForSelector('#reportDialog',{state:'hidden'});
    await click('#allFolders');await wait('#reportOut','2,000');
    assert.equal(await page.locator('[data-expense-folder=stationery]').count(),0);
    await page.locator('#ledgerFolders button').filter({hasText:'Neha'}).click();await click('#salarySetup');assert.equal(await page.locator('#salaryForm [name=name]').inputValue(),'Neha');await fill('#salaryForm [name=period]','2026-12');await fill('#salaryForm [name=amount]',16000);await click('#salaryForm button.mr-primary');await page.waitForSelector('#salaryDialog',{state:'hidden'});
    await wait('#salaryStats','16,000');
    await click('#reportAdd');await page.selectOption('#reportForm [name=payKind]','advance');await fill('#reportForm [name=amount]',1000);await click('#reportForm button[type=submit]');await page.waitForSelector('#reportDialog',{state:'hidden'});await wait('#salaryStats','15,000');await wait('#reportIn','3,000');
    await click('#allFolders');await wait('#reportOut','3,000');assert((await page.locator('[data-expense-folder=all]').innerText()).includes('3,000'));
    // Root Add Entry -> one expense -> recipient perspective and Expenses.
    await click('#reportAdd');await page.check('#reportForm [name=direction][value=out]');await fill('#reportForm [name=name]','Vendor');await fill('#reportForm [name=purpose]','Electricity');await fill('#reportForm [name=amount]',150);
    await click('#reportForm button[type=submit]');await page.waitForSelector('#reportDialog',{state:'hidden'});await wait('#reportOut','3,150');
    assert((await page.locator('[data-expense-folder=all]').innerText()).includes('3,150'));
    await click('[data-expense-folder=all]');await wait('#reportOut','3,150');
    await click('#reportAdd');await fill('#reportForm [name=name]',' nEHA ');await page.selectOption('#reportForm [name=partyType]','staff');
    await page.selectOption('#reportForm [name=payKind]','advance');await fill('#reportForm [name=period]','2026-12');
    assert((await page.locator('#reportForm [name=date]').inputValue()).startsWith('2026-12'));
    await fill('#reportForm [name=amount]',2000);await click('#reportForm button[type=submit]');await page.waitForSelector('#reportDialog',{state:'hidden'});await wait('#reportOut','5,150');
    await click('#allFolders');await wait('#reportOut','5,150');
    await page.locator('#ledgerFolders button').filter({hasText:/Neha/i}).click();await wait('#salaryStats','13,000');await wait('#reportIn','5,000');
    await click('#reportAdd');assert.equal(await page.locator('#reportForm [name=direction]:checked').inputValue(),'in');
    assert.equal(await page.locator('#reportForm [name=payKind]').inputValue(),'salary');
    await fill('#reportForm [name=amount]',13000);await click('#reportForm button[type=submit]');await page.waitForSelector('#reportDialog',{state:'hidden'});await wait('#salaryStats','₹0');await wait('#reportIn','18,000');
    assert.deepEqual((await page.locator('#salaryStats strong').allTextContents()).map(x=>x.replace(/[^0-9]/g,'')),['16000','3000','13000','0']);
    await fill('#salaryPeriod','2027-01');await wait('#salaryStats','16,000');
    assert.deepEqual((await page.locator('#salaryStats strong').allTextContents()).map(x=>x.replace(/[^0-9]/g,'')),['16000','0','0','16000']);
    await click('#reportAdd');assert.equal(await page.locator('#reportForm [name=period]').inputValue(),'2027-01');
    assert.equal(await page.locator('#reportForm [name=date]').inputValue(), ['2027-01-'+new Date().toLocaleDateString('en-CA',{timeZone:'Asia/Kolkata'}).slice(8),new Date().toLocaleDateString('en-CA',{timeZone:'Asia/Kolkata'})].sort()[0]);
    const chosenCashDate=await page.locator('#reportForm [name=date]').inputValue();await fill('#reportForm [name=period]','2027-02');
    assert.equal(await page.locator('#reportForm [name=date]').inputValue(),chosenCashDate);assert.equal(await page.locator('#reportForm [name=period]').inputValue(),'2027-02');
    await click('#reportClose');
    await click('#allFolders');await wait('#reportOut','18,150');
    assert((await page.locator('[data-expense-folder=all]').innerText()).includes('18,150'));
    const finalReport=await ui.req('money-report');
    assert.equal(finalReport.entries.length,5);
    assert.equal(finalReport.entries.reduce((n,r)=>n+Number(r.amount),0),18150);
    assert(finalReport.entries.every(r=>r.direction==='out'));
    await page.selectOption('#reportPeriod','previous');await page.waitForFunction(()=>reportOut.textContent!=='—');assert.equal(await page.locator('#ledgerFolders button').count(),2);
    console.log('PASS browser Expenses→Neha, both folders, one total, category/edit/delete sync, salary only staff, advance included in main expense folder');
  }finally{await browser.close();}
}
run().catch(err=>{console.error(err);process.exitCode=1;});
