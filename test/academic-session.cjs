'use strict';
const assert=require('node:assert/strict'),{randomUUID}=require('node:crypto'),{Pool}=require('pg'),academic=require('../academic-session');
assert.equal(process.env.RF_DISPOSABLE,'yes');const base='http://127.0.0.1:'+(process.env.PORT||5091)+'/',year=academic.yearForDate(),prior=year-1;
async function account(){const email=randomUUID()+'@example.invalid',pass=randomUUID();let token='';
 async function api(path,method='GET',body,status){const r=await fetch(base+'api/'+path,{method,headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},body:JSON.stringify(body)});const j=await r.json();assert(status?r.status===status:r.ok,[path,r.status,j.error].join(' '));return j;}
 await api('auth/signup','POST',{email,pass,inviteCode:process.env.SIGNUP_CODE});token=(await api('auth/login','POST',{email,pass})).token;return{api,email,pass};}
(async()=>{
 const a=await account(),b=await account(),db=new Pool({connectionString:process.env.DATABASE_URL,ssl:false});
 const pg=randomUUID(),nur=randomUUID(),last=randomUUID(),newId=randomUUID(),other=randomUUID();
 try{
  await a.api('school-records','PUT',{version:0,payload:{classes:[],cards:[],templates:{},fees:{PG:12000,LKG:15000,UKG:16000,'10TH':20000},admissionFees:{PG:2000,LKG:3000,UKG:4000}}});
  await a.api('students','POST',{students:[{id:pg,studentName:'Old PG',classSection:'PG',fatherName:'Parent',feeAmount:12000,feeDiscount:0,admitCardNo:'PG-1',usesTransport:true,newAdmission:true},{id:nur,studentName:'Old Nursery',classSection:'LKG',feeAmount:15000,newAdmission:false},{id:last,studentName:'Final Pupil',classSection:'10TH',feeAmount:20000,newAdmission:false}]});
  await b.api('students','POST',{students:[{id:other,studentName:'Other School',classSection:'PG'}]});
  await db.query('UPDATE student_session_profiles SET admission_year=$3 WHERE user_email=$1 AND student_id=$2',[a.email,pg,prior]);
  // At this point the fixture has not yet simulated the April promotion and
  // there is no recorded prior-year class. Preserve that unknown snapshot
  // instead of copying today's class into a backdated receipt.
  const priorReceipt=(await a.api('fee-ledger/'+pg+'/payments','POST',{requestId:randomUUID(),amount:2500,paymentDate:prior+'-12-26',paymentTime:'12:00',paymentMode:'Cash'})).payment;
  assert.equal(priorReceipt.student_snapshot.class,null);
  // Simulate crossing April in a disposable database without changing the production clock.
  await db.query('UPDATE student_session_profiles SET start_year=$2::integer,admission_year=CASE WHEN student_id=$3 THEN $2::integer ELSE NULL END WHERE user_email=$1',[a.email,prior,pg]);
  const roster=await a.api('students');
  assert.equal(roster.find(s=>s.id===pg).classSection,'LKG');assert.equal(roster.find(s=>s.id===pg).feeAmount,undefined);
  assert.equal(roster.find(s=>s.id===nur).classSection,'UKG');
  assert.equal(roster.find(s=>s.id===last).academicCompleted,true);
  assert.equal(roster.find(s=>s.id===pg).admissionYearStart,prior);
  assert.equal(roster.find(s=>s.id===pg).usesTransport,true);
  assert.equal((await a.api('students')).find(s=>s.id===pg).classSection,'LKG');
  assert.equal((await b.api('students'))[0].classSection,'PG');
  const old=await a.api('fee-ledger/class-summary?year='+prior),now=await a.api('fee-ledger/class-summary?year='+year);
  assert.equal(old.students.find(s=>s.student_id===pg).historical_class,'PG');
  assert.equal(+old.students.find(s=>s.student_id===pg).base_fee,12000);
  assert.equal(+old.students.find(s=>s.student_id===pg).admission_fee,2000);
  assert.equal(+old.students.find(s=>s.student_id===pg).payments_total,2500);
  assert.equal(+now.students.find(s=>s.student_id===pg).payments_total,0);assert.equal(+now.students.find(s=>s.student_id===pg).opening_balance_total,15000);assert.equal(+old.students.find(s=>s.student_id===pg).opening_balance_total,14000);
  assert(!now.students.some(s=>s.student_id===last));
  assert.deepEqual(now.years,[year,prior]);
  await a.api('fee-ledger/'+pg+'/payments','POST',{requestId:randomUUID(),amount:100,paymentDate:prior+'-11-20',paymentTime:'12:00',paymentMode:'UPI'});
  const ledger=await a.api('fee-ledger/'+pg);
  assert(ledger.years.some(y=>y.class_section==='PG'&&+y.admission_fee===2000&&+y.opening_balance===14000));
  assert(ledger.years.some(y=>y.class_section==='LKG'&&+y.admission_fee===0&&+y.opening_balance===15000&&y.late_fee_months.every(m=>m.installment===1250)));
  assert.equal(ledger.payments.find(p=>String(p.id)===String(priorReceipt.id)).student_snapshot.class,null);
  assert.equal(ledger.payments.find(p=>String(p.id)!==String(priorReceipt.id)).student_snapshot.class,'PG');
  await a.api('students','POST',{students:[...roster,{id:newId,studentName:'Fresh Nursery',classSection:'LKG',fatherName:'Parent',newAdmission:true}]});
  const after=await a.api('students');
  assert.equal(after.find(s=>s.id===newId).admissionYearStart,year);
  const fresh=await a.api('fee-ledger/'+newId);assert.equal(+fresh.years[0].admission_fee,3000);assert.equal(+fresh.years[0].base_fee,15000);assert.equal(+fresh.years[0].opening_balance,18000);assert.equal(fresh.years[0].late_fee_months.reduce((s,m)=>s+m.installment,0),18000);
  await a.api('students','POST',{students:after.map(s=>s.id===pg?{...s,academicYearStart:prior,classSection:'PG'}:s)},409);
  const backup=await a.api('school-backup');assert.equal(backup.archive.data.student_session_history.length,3);
  assert.equal(backup.archive.data.student_session_profiles.length,4);
  assert.deepEqual((await a.api('school-restore','POST',backup)).conflicts,[]);
  assert.equal(backup.archive.data.audit_events.filter(e=>e.entity_type==='academic_promotion').length,3);
  console.log('PASS simulated Apr rollover, idempotence, PG/Nur/UKG, final class completion, separate yearly payments and admission, old receipt class, stale write protection, tenant isolation and backup');
  if(!process.env.CHROME)return;
  const {chromium}=require('playwright-core'),browser=await chromium.launch({executablePath:process.env.CHROME,args:[...(await import('@sparticuz/chromium')).default.args,'--no-sandbox']});
  try{
   const ctx=await browser.newContext({viewport:{width:1366,height:900}});await ctx.route('**/*',r=>r.request().url().startsWith(base)?r.continue():r.abort());
   const p=await ctx.newPage();p.setDefaultTimeout(10000);const errors=[];p.on('pageerror',e=>{errors.push(e.message);console.log('PAGE ERROR',e.message);});p.on('dialog',d=>d.accept());
   await p.goto(base);await p.fill('#loginEmail',a.email);await p.fill('#loginPassword',a.pass);await p.click('#loginForm button[type=submit]');await p.waitForSelector('#newStudent');
   await p.waitForFunction(()=>dbTableBody.textContent.includes('Old PG'));
   if(!await p.isVisible('#navShowFeeManagerBtn'))await p.click('#navFeeSectionBtn');await p.click('#navShowFeeManagerBtn');const folder=p.locator('#feeClassFolderGrid button').filter({hasText:'NURSERY / LKG'});await folder.click();
   await p.waitForFunction(()=>feeClassTotalNet.textContent==='₹33,000');
   const oldRow=p.locator('#feeTableBody tr').filter({hasText:'Old PG'}),newRow=p.locator('#feeTableBody tr').filter({hasText:'Fresh Nursery'});
   assert((await oldRow.innerText()).includes('Continuing'));assert((await oldRow.innerText()).includes('₹15,000'));
   assert((await newRow.innerText()).includes('New admission'));assert((await newRow.innerText()).includes('₹3,000'));assert((await newRow.innerText()).includes('₹18,000'));
   await p.fill('#feeClassAdmissionInput','4000');await p.click('#saveFeeClassDefaultBtn');await p.waitForFunction(()=>feeClassTotalNet.textContent==='₹34,000');
   await p.waitForFunction(()=>feeSaveStatus.textContent.includes('Saved')||feeSaveStatus.textContent.includes('saved'));
   assert.equal((await a.api('school-records')).payload.admissionFees.LKG,4000);
   await p.click('#backToFeeFoldersBtn');await p.selectOption('#feeRegisterYear',String(prior));
   await p.locator('#feeClassFolderGrid button').filter({hasText:'Class: PG'}).click();
   await p.waitForFunction(()=>feeClassTotalNet.textContent==='₹14,000'&&feeClassTotalPaid.textContent==='₹2,600');
   assert(!(await p.isVisible('#feeClassSettings')));assert((await p.locator('#feeTableBody tr').innerText()).includes('₹2,000'));
   await p.locator('#feeTableBody button').filter({hasText:'Payment History'}).click();await p.waitForSelector('#feeLedgerView [data-year]');
   assert((await p.locator('#feeLedgerView').innerText()).includes('Class: PG'));
   await p.click('#ledgerBackClass');
   await p.click('#backToFeeFoldersBtn');await p.selectOption('#feeRegisterYear',String(year));
   await p.waitForFunction(()=>feeSessionHint.textContent.startsWith('Current session')&&feeClassFolderGrid.textContent.includes('NURSERY')&&feeOverviewTotal.textContent==='₹50,000');
   assert(!((await p.locator('#feeClassFolderGrid').innerText()).includes('Class: 10TH')));
   await p.click('#tabManageBtn');await p.click('#newStudent');
   await p.selectOption('#dbClass','LKG');await p.fill('#dbStudentName','Transport QA');await p.fill('#dbFatherName','Parent');await p.fill('#dbMotherName','Parent');await p.fill('#dbDob','01-01-2020');await p.fill('#dbAdmissionDate',require('../school-data').todayInIndia());
   await p.check('[name=dbTransport][value=yes]');await p.selectOption('#dbTransportStartMonth',await p.locator('#dbTransportStartMonth option').nth(1).getAttribute('value'));await p.click('#addStudentForm [type=submit]');await p.waitForSelector('#studentDialog',{state:'hidden'});
   let added=(await a.api('students')).find(s=>s.studentName==='Transport QA');
   assert.equal(added.usesTransport,true);assert.equal(added.admissionYearStart,year);
   await p.locator('#dbTableBody tr').filter({hasText:'Transport QA'}).locator('.edit-student-btn').click();assert(await p.locator('[name=dbTransport][value=yes]').isChecked());
   await p.check('[name=dbTransport][value=no]');await p.click('#addStudentForm [type=submit]');await p.waitForSelector('#studentDialog',{state:'hidden'});
   added=(await a.api('students')).find(s=>s.studentName==='Transport QA');assert.equal(added.usesTransport,false);
   console.log('PASS browser add/edit yes/no transport, stored selection and admission status');
   assert.deepEqual(errors,[]);
   console.log('PASS browser current vs historical registers, one-time admission column, editable class rate, saved history, excluded graduates');
  }finally{await browser.close();}
 }finally{await db.end();}
})().catch(e=>{console.error(e);process.exitCode=1;});
