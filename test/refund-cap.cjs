'use strict';
// Use only the disposable local PostgreSQL and optionally the local browser.
const assert=require('node:assert/strict');
const {randomUUID}=require('node:crypto');
assert.equal(process.env.RF_DISPOSABLE,'yes');
const base='http://127.0.0.1:'+(process.env.RF_TEST_PORT||5091)+'/';
async function account(){
  const email=randomUUID()+'@example.invalid',pass=randomUUID();let token='';
  async function api(path,method='GET',body,status){
    const r=await fetch(base+'api/'+path,{method,headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},body:body===undefined?undefined:JSON.stringify(body)});
    const data=await r.json();assert(status?r.status===status:r.ok,[path,r.status,data.error].join(' '));return data;
  }
  await api('auth/signup','POST',{email,pass,inviteCode:process.env.SIGNUP_CODE});
  token=(await api('auth/login','POST',{email,pass})).token;
  return {api,email,pass,token};
}
async function run(){
  const a=await account(),api=a.api,b=await account();
  const month='2026-12',name='Refund QA';
  await api('salary','PUT',{name,period:month,amount:16000});
  const entry=(payKind,amount,more={})=>({id:randomUUID(),name,staffRef:'',payKind,period:month,date:'2026-12-10',time:'10:00',amount,purpose:payKind||'General',direction:payKind.endsWith('refund')?'in':'out',mode:'Cash',partyType:'staff',...more});
  const add=(row,status)=>api('money-report','POST',row,status);
  const edit=(row,patch,status)=>api('money-report/'+row.id,'PUT',{...row,...patch,version:1},status);
  const remove=(row,status)=>api('money-report/'+row.id,'DELETE',{version:1},status);
  const result=await add(entry('refund',1000),400);assert(/cannot exceed actual payments/.test(result.error));
  await add(entry('advance',2500));
  await add(entry('advance-refund',3000),400);
  await add(entry('refund',1),400);
  const salary=entry('salary','1000.01',{expenseCategory:'Payroll source'});await add(salary);
  await add(entry('refund',1,{date:'2026-12-09'}),400);
  await add(entry('refund',1,{time:'09:59'}),400);
  await add(entry('refund',1,{period:'2026-11'}),400);
  await add(entry('refund',1,{staffRef:'Different ID'}),400);
  await b.api('money-report','POST',entry('refund',1),400);
  const refund=entry('refund','600.01',{name:' refund   QA ',time:'11:00',expenseCategory:'Payroll refund'});await add(refund);
  await add(entry('refund','400.01',{time:'11:00'}),400);
  const remainder=entry('refund','400.00',{time:'11:01'});await add(remainder);
  await remove(salary,400);await edit(salary,{amount:'1000.00'},400);await edit(salary,{name:'Namesake'},400);await edit(salary,{period:'2026-11'},400);await edit(refund,{amount:'600.02'},400);
  const prev=await api('report-folders/delete','POST',{kind:'expense',name:'Payroll source',preview:true});assert.equal(prev.entries,1);
  await api('report-folders/delete','POST',{kind:'expense',name:'Payroll source',confirmation:prev.confirmation},400);
  const still=await api('money-report');assert(still.entries.some(r=>r.id===salary.id));assert.equal(still.entries.filter(r=>r.payKind==='refund').length,2);
  assert(!(await api('audit-events?limit=200')).events.some(e=>e.entity_type==='report_entry'&&e.entity_id===salary.id&&['deleted','edited'].includes(e.action)));
  await remove(remainder);await remove(refund);await remove(salary);
  console.log('PASS salary/advance cap, chronology, exact period/identity, tenant boundary, edit/delete and folder rollback');

  // Concurrent requests both see one previously paid amount, but only one refund may commit.
  await add(entry('salary',1000));
  const concurrent=await Promise.all([entry('refund',700),entry('refund',700)].map(row=>fetch(base+'api/money-report',{method:'POST',headers:{Authorization:'Bearer '+a.token,'Content-Type':'application/json'},body:JSON.stringify(row)})));
  assert.deepEqual(concurrent.map(r=>r.status).sort(),[201,400]);
  // General outgoing payment in a configured date-wise period participates in salary cap.
  await api('salary','PUT',{name:'Daily Refund QA',staffRef:'daily',salaryType:'datewise',period:month,date:'2026-12-10',amount:500});
  const dailyPayment=entry('',500,{name:'Daily Refund QA',staffRef:'daily',partyType:'other',period:'',expenseCategory:'Daily transport'});await add(dailyPayment);
  const dailyRefund=entry('refund',300,{name:' daily REFUND QA ',staffRef:'DAILY',period:'2026-12-10',time:'11:00'});await add(dailyRefund);
  await add(entry('refund',201,{name:'Daily Refund QA',staffRef:'daily',period:'2026-12-10',time:'11:01'}),400);
  await add(entry('refund',1,{name:'Daily Refund QA',staffRef:'daily',period:month,time:'11:01'}),400);
  await add(entry('advance-refund',1,{name:'Daily Refund QA',staffRef:'daily',period:'2026-12-10',time:'11:01'}),400);
  await edit(dailyPayment,{salaryExcluded:true},400);await edit(dailyPayment,{date:'2026-12-11'},400);await remove(dailyPayment,400);
  const dailyFolder=await api('report-folders/delete','POST',{kind:'expense',name:'Daily transport',preview:true});
  await api('report-folders/delete','POST',{kind:'expense',name:'Daily transport',confirmation:dailyFolder.confirmation},400);
  const personFolder=await api('report-folders/delete','POST',{kind:'person',name:'Daily Refund QA',staffRef:'daily',preview:true});
  await api('report-folders/delete','POST',{kind:'person',name:'Daily Refund QA',staffRef:'daily',confirmation:personFolder.confirmation});
  assert(!(await api('money-report')).entries.some(r=>r.id===dailyRefund.id));
  console.log('PASS concurrency, automatic date-wise salaried general payments, excluded payouts and complete folder deletion');
  if(!process.env.CHROME)return;
  const {chromium}=require('playwright-core'),browser=await chromium.launch({executablePath:process.env.CHROME,args:[...(await import('@sparticuz/chromium')).default.args,'--no-sandbox']});
  try{
    const p=await browser.newPage({viewport:{width:1200,height:900}});await p.route('**/*',r=>r.request().url().startsWith(base)?r.continue():r.abort());
    p.on('dialog',d=>d.accept());
    await p.goto(base);await p.fill('#loginEmail',a.email);await p.fill('#loginPassword',a.pass);await p.click('#loginForm [type=submit]');await p.waitForSelector('#newStudent');
    if(!await p.isVisible('#navShowReportBtn'))await p.click('#navAccountSectionBtn');await p.click('#navShowReportBtn');await p.selectOption('#reportPeriod','all');
    await p.locator('#ledgerFolders button').filter({hasText:'Refund QA'}).click();
    await p.fill('#salaryPeriod',month);await p.dispatchEvent('#salaryPeriod','change');
    await p.click('#reportAdd');await p.selectOption('#reportForm [name=payKind]','refund');await p.fill('#reportForm [name=amount]','301');await p.fill('#reportForm [name=date]','2026-12-10');await p.fill('#reportForm [name=time]','11:10');
    await p.click('#reportForm [type=submit]');await p.waitForFunction(()=>document.body.innerText.includes('cannot exceed actual payments'));
    assert(await p.isVisible('#reportDialog'));
    await p.fill('#reportForm [name=amount]','300');await p.click('#reportForm [type=submit]');await p.waitForSelector('#reportDialog',{state:'hidden'});
    console.log('PASS browser displays refund-cap message, preserves form, and accepts corrected refund');
  }finally{await browser.close();}
}
run().catch(e=>{console.error(e);process.exitCode=1});
