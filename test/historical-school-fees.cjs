'use strict';
const assert=require('node:assert/strict'),{randomUUID}=require('node:crypto'),academic=require('../academic-session'),school=require('../school-data'),{Pool}=require('pg');
assert.equal(process.env.RF_DISPOSABLE,'yes');assert.equal(new URL(process.env.DATABASE_URL).hostname,'127.0.0.1');
const base='http://127.0.0.1:'+(process.env.PORT||5091)+'/',now=academic.yearForDate(),prior=now-1,oldYear=academic.yearLabel(prior),today=school.todayInIndia();
async function account(){let token='';const email=randomUUID()+'@example.invalid',pass=randomUUID();async function api(path,method='GET',body,status){const r=await fetch(base+'api/'+path,{method,headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},body:JSON.stringify(body)});const j=await r.json();assert(status?r.status===status:r.ok,[path,r.status,j.error].join(' '));return j;}await api('auth/signup','POST',{email,pass,inviteCode:process.env.SIGNUP_CODE});token=(await api('auth/login','POST',{email,pass})).token;return{api,email,pass};}
(async()=>{
 const a=await account(),b=await account(),id=randomUUID(),known=randomUUID(),snapshot=randomUUID(),deleted=randomUUID(),discount=randomUUID();
 await a.api('students','POST',{students:[{id,studentName:'Continuing Learner',classSection:'5TH',newAdmission:false,feeAmount:15000},{id:known,studentName:'Known Prior Session',classSection:'6TH',newAdmission:false},{id:snapshot,studentName:'Recorded Class Only',classSection:'7TH',newAdmission:false},{id:deleted,studentName:'Archived Prior Student',classSection:'8TH',newAdmission:false},{id:discount,studentName:'Discount Only',classSection:'9TH',newAdmission:false}]});
 const pool=new Pool({connectionString:process.env.DATABASE_URL});
 try{await pool.query('INSERT INTO student_session_history(user_email,student_id,start_year,class_section,base_fee,admission_fee) VALUES($1,$2,$3,$4,$5,$6)',[a.email,known,prior,'5TH',10000,500]);}finally{await pool.end();}
 const pay=(sid,amount)=>a.api('fee-ledger/'+sid+'/payments','POST',{academicYear:oldYear,paymentDate:today,paymentTime:'00:00',amount,paymentMode:'Cash',requestId:randomUUID()});
 const receipt=(await pay(id,500)).payment;assert.equal(receipt.student_snapshot.class,null);
 const actual=(await pay(known,800)).payment;assert.equal(actual.student_snapshot.class,'5TH');
 const oldSnap=(await pay(snapshot,300)).payment;
 await pay(deleted,200);await a.api('students/'+deleted,'DELETE');
 const db=new Pool({connectionString:process.env.DATABASE_URL});try{
  await db.query("UPDATE fee_ledger_payments SET student_snapshot=jsonb_set(student_snapshot,'{class}',to_jsonb('6TH'::text)) WHERE user_email=$1 AND student_id=$2 AND id=$3",[a.email,snapshot,oldSnap.id]);
  await db.query('INSERT INTO fee_ledger_years(user_email,student_id,academic_year,opening_balance) VALUES($1,$2,$3,0)',[a.email,discount,oldYear]);
  await db.query('INSERT INTO fee_ledger_month_discounts(user_email,student_id,academic_year,month,amount) VALUES($1,$2,$3,$4,$5)',[a.email,discount,oldYear,'04',150]);
 }finally{await db.end();}
 const summary=await a.api('fee-ledger/class-summary?year='+prior),row=summary.students.find(s=>s.student_id===id);
 assert(summary.years.includes(prior));assert.equal(row.historical_class,null);assert.equal(row.historical_fee_known,false);assert.equal(row.base_fee,null);assert.equal(+row.payments_total,500);
 assert.equal(summary.students.find(s=>s.student_id===known).historical_class,'5TH');assert.equal(summary.students.find(s=>s.student_id===known).historical_fee_known,true);
 assert.equal(summary.students.find(s=>s.student_id===snapshot).historical_class,'6TH');assert.equal(summary.students.find(s=>s.student_id===snapshot).historical_fee_known,false);
 assert.equal(+summary.students.find(s=>s.student_id===discount).discount_total,150);assert.equal(summary.archived.length,1);assert.equal(+summary.archived[0].payments_total,200);assert.equal(summary.archived[0].class,'');
 assert.equal((await b.api('fee-ledger/class-summary?year='+prior)).students.length,0);
 assert.equal((await a.api('fee-ledger/'+id)).payments[0].payment_date.slice(0,10),today);
 assert.equal((await a.api('money-report')).entries.reduce((n,x)=>n+Number(x.amount),0),1800);
 console.log('PASS historical-only roster, known and unknown snapshots, discount-only and archived receipts, actual cash date, isolation');
 if(!process.env.CHROME)return;
 const {chromium}=require('playwright-core'),browser=await chromium.launch({executablePath:process.env.CHROME,args:[...(await import('@sparticuz/chromium')).default.args,'--no-sandbox']});try{
  const p=await browser.newPage({viewport:{width:1300,height:900}});await p.route('**/*',r=>r.request().url().startsWith(base)?r.continue():r.abort());p.setDefaultTimeout(15000);p.on('dialog',d=>d.accept());
  await p.goto(base);await p.fill('#loginEmail',a.email);await p.fill('#loginPassword',a.pass);await p.click('#loginForm [type=submit]');await p.waitForSelector('#newStudent');await p.click('#navFeeSectionBtn');await p.click('#navShowFeeManagerBtn');
  await p.selectOption('#feeRegisterYear',String(prior));await p.getByRole('button',{name:/Unknown historical class/}).waitFor();assert.equal(await p.locator('#feeOverviewPaid').innerText(),'₹1,800');assert.match(await p.locator('#feeOverviewTotal').innerText(),/unknown/i);
  await p.getByRole('button',{name:/Unknown historical class/}).click();const row=p.locator('#feeTableBody tr').filter({hasText:'Continuing Learner'});await row.waitFor();assert.match(await row.innerText(),/Not recorded/);assert.equal(await row.locator('[data-fee-field=feePaid]').inputValue(),'500');assert.equal(await row.locator('[data-rem-cell]').innerText(),'Not recorded');
  await row.getByRole('button',{name:'Payment History'}).click();await p.locator('#feeLedgerView [data-year="'+oldYear+'"]').waitFor();assert.match(await p.locator('#feeLedgerView [data-year="'+oldYear+'"]').innerText(),/Class: Not recorded/);
  await p.click('#feeLedgerView [data-year="'+oldYear+'"]');await p.click('#feeLedgerView [data-month="'+'late'+'"]');assert.match(await p.locator('#feeLedgerView').innerText(),/500/);
  console.log('PASS browser previous session unknown-class folder, paid receipt and reachable individual history');
 }finally{await browser.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
