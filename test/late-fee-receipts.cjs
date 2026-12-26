'use strict';
const assert=require('node:assert/strict'),{randomUUID}=require('node:crypto'),{Pool}=require('pg'),{todayInIndia,academicYearForDate}=require('../school-data');
assert.equal(process.env.RF_DISPOSABLE,'yes');
const base='http://127.0.0.1:'+process.env.PORT+'/',today=todayInIndia(),current=academicYearForDate(today),start=Number(current.slice(0,4)),prior=(start-1)+'-'+start,oldDate=(start-1)+'-12-20';
(async()=>{
 const email=randomUUID()+'@example.invalid',pass=randomUUID(),sid=randomUUID(),fresh=randomUUID();let token='';
 async function api(path,method='GET',body,status){const res=await fetch(base+'api/'+path,{method,headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},body:JSON.stringify(body)});const j=await res.json();assert(status?res.status===status:res.ok,[path,res.status,j.error].join(' '));return j;}
 await api('auth/signup','POST',{email,pass,inviteCode:process.env.SIGNUP_CODE});token=(await api('auth/login','POST',{email,pass})).token;
 await api('students','POST',{students:[{id:sid,studentName:'Late Pupil',classSection:'5TH',fatherName:'Parent',motherName:'Mother',address:'Route A',usesTransport:true,newAdmission:false},{id:fresh,studentName:'Fresh Pupil',classSection:'5TH',fatherName:'Other Parent',motherName:'Other Mother',address:'Route A',usesTransport:true,newAdmission:true}]});
 const db=new Pool({connectionString:process.env.DATABASE_URL,ssl:false});
 try{await db.query('UPDATE student_session_profiles SET start_year=$3 WHERE user_email=$1 AND student_id=$2',[email,sid,start-1]);}finally{await db.end();}
 await api('students'); // rollover creates historical class and transport folder
 const pay=(amount,meta={},date=today)=>({requestId:randomUUID(),paymentDate:date,paymentTime:'00:00',academicYear:prior,amount,paymentMode:'UPI',...meta});
 const oldSchool=await api('fee-ledger/'+sid+'/payments','POST',pay(100));
 const oldTransport=await api('transport-ledger/'+sid+'/payments','POST',pay(200));
 const oldExam=await api('extra-fees/exam/'+sid+'/payments','POST',pay(300,{examTerm:'yearly'}));
 for(const r of [oldSchool,oldTransport,oldExam]){
  assert.equal(r.payment.academic_year,prior);assert.equal(r.payment.payment_date,today);
 }
 await api('fee-ledger/'+fresh+'/payments','POST',pay(10),400);
 await api('transport-ledger/'+fresh+'/payments','POST',pay(10),400);
 await api('extra-fees/exam/'+fresh+'/payments','POST',pay(10,{examTerm:'yearly'}),400);
 await api('fee-ledger/'+sid+'/payments','POST',pay(10,{academicYear:current},oldDate),400);
 assert.equal((await api('fee-ledger/class-summary?year='+(start-1))).students.find(s=>s.student_id===sid).payments_total,'100.00');
 assert.equal(Number((await api('fee-ledger/class-summary?year='+start)).students.find(s=>s.student_id===sid).payments_total),0);
 assert.equal((await api('transport-ledger/register?year='+(start-1))).students.find(s=>s.id===sid).paid,200);
 assert.equal((await api('transport-ledger/register?year='+start)).students.find(s=>s.id===sid).paid,0);
 assert.equal((await api('extra-fees/exam/register?year='+(start-1))).students.find(s=>s.id===sid).terms.yearly.paid,300);
 const report=await api('money-report?from='+today+'&to='+today);assert.equal(report.entries.reduce((n,x)=>n+Number(x.amount),0),600);
 assert.equal((await api('money-report?from='+oldDate+'&to='+oldDate)).entries.length,0);
 const pl=await api('profit-loss?from='+today+'&to='+today);assert.equal(pl.rows.reduce((n,x)=>n+Number(x.amount),0),600);
 assert.equal((await api('fee-ledger/'+sid+'/import','POST',{payments:[oldSchool.payment]})).skipped,1);
 assert.equal((await api('transport-ledger/'+sid+'/import','POST',{payments:[oldTransport.payment]})).skipped,1);
 const manualId=randomUUID();await api('money-report','POST',{id:manualId,direction:'in',name:'Late Pupil',purpose:'Fee',date:today,time:'00:00',amount:50,mode:'Cash'});
 const manualRow=(await api('money-report')).entries.find(x=>x.id===manualId);
 assert(manualRow.id);
 const converted=await api('fee-ledger/'+sid+'/convert-report','POST',{reportEntryId:manualRow.id,version:manualRow.version,academicYear:prior});
 assert.equal(converted.payment.academic_year,prior);assert.equal(converted.payment.payment_date,today);
 console.log('PASS school, transport, exam previous-session allocation, previous due only, actual report and P&L date, pre-admission rejection, import replay and manual conversion');
 if(!process.env.CHROME)return;
 const {chromium}=require('playwright-core'),browser=await chromium.launch({executablePath:process.env.CHROME,args:[...(await import('@sparticuz/chromium')).default.args,'--no-sandbox']});
 try{
  const ctx=await browser.newContext({viewport:{width:1366,height:900}});await ctx.route('**/*',r=>r.request().url().startsWith(base)?r.continue():r.abort());
  const p=await ctx.newPage();p.setDefaultTimeout(10000);const errors=[];p.on('pageerror',e=>errors.push(e.message));p.on('dialog',d=>d.accept());
  await p.goto(base);await p.fill('#loginEmail',email);await p.fill('#loginPassword',pass);await p.click('#loginForm button[type=submit]');await p.waitForSelector('#newStudent');
  await p.click('#navFeeSectionBtn');await p.click('#navShowFeeManagerBtn');
  await p.selectOption('#feeRegisterYear',String(start-1));await p.locator('#feeClassFolderGrid button').filter({hasText:'Class: 5TH'}).click();
  await p.locator('#feeTableBody tr').filter({hasText:'Late Pupil'}).getByText('Payment History').click();
  await p.locator('#feeLedgerView [data-year="'+prior+'"]').click();
  assert.equal(await p.locator('#feeLedgerView [data-month="late"]').count(),1);
  const sameMonth=today.slice(5,7);assert((await p.locator('#feeLedgerView [data-month="'+sameMonth+'"]').innerText()).includes('0 payment(s)'));
  await p.locator('#feeLedgerView [data-month="late"]').click();
  assert.equal(await p.locator('#ledgerPaymentForm [name=paymentDate]').inputValue(),today);
  assert((await p.locator('#feeLedgerView').innerText()).includes('₹150'));
  assert.equal(await p.locator('#ledgerDiscountForm').count(),0);
  await p.fill('#ledgerPaymentForm [name=amount]','25');await p.fill('#ledgerPaymentForm [name=paymentTime]','00:00');
  await p.locator('#ledgerPaymentForm [type=submit]').click();await p.waitForFunction(()=>document.querySelector('#feeLedgerView').innerText.includes('₹175'));
  assert.equal((await api('fee-ledger/'+sid)).payments.filter(x=>x.academic_year===prior).length,3);
  await p.click('#navAccountSectionBtn');await p.click('#navShowReportBtn');await p.click('#reportAdd');
  await p.selectOption('#reportForm [name=partyType]','student');await p.waitForFunction(id=>[...document.querySelector('#reportStudent').options].some(o=>o.value===id),sid);
  await p.selectOption('#reportStudent',sid);await p.fill('#reportForm [name=feeAllocationStart]',String(start-1));await p.fill('#reportForm [name=date]',today);await p.fill('#reportForm [name=time]','00:00');
  await p.fill('#reportForm [name=amount]','15');assert((await p.locator('#reportStudentYear').innerText()).includes('late receipt'));
  await p.locator('#reportForm button[type=submit]').click();await p.waitForFunction(()=>!document.querySelector('#reportDialog').open);
  const ledger=await api('fee-ledger/'+sid);assert(ledger.payments.some(x=>x.academic_year===prior&&Number(x.amount)===15&&x.payment_date===today));
  assert.deepEqual(errors,[]);
  console.log('PASS browser older session Late Receipts folder and report allocation form');
 }finally{await browser.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
