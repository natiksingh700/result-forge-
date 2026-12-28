'use strict';
const assert=require('node:assert/strict'),{randomUUID}=require('node:crypto'),school=require('../school-data');
assert.equal(process.env.RF_DISPOSABLE,'yes');
const base='http://127.0.0.1:'+(process.env.PORT||5091)+'/api/';
const today=school.todayInIndia(),year=school.currentAcademicYear(),before=year.slice(0,4)+'-04-01';
const date=today===before?today:new Date(Date.parse(today)-86400000).toISOString().slice(0,10);
(async()=>{
 let token='';const email=randomUUID()+'@example.invalid',pass=randomUUID(),id=randomUUID(),old=randomUUID();
 async function api(path,method='GET',body,status){
  const r=await fetch(base+path,{method,headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},body:JSON.stringify(body)});const d=await r.json();assert(status?r.status===status:r.ok,JSON.stringify(d));return d;
 }
 await api('auth/signup','POST',{email,pass,inviteCode:process.env.SIGNUP_CODE});
 token=(await api('auth/login','POST',{email,pass})).token;
 const fresh={id,studentName:'Date New',classSection:'5TH',fatherName:'Father New',motherName:'Mother New',admitCardNo:'QA-NEW',address:'North',usesTransport:true,newAdmission:true,admissionDate:today};
 const continuing={id:old,studentName:'Date Old',classSection:'5TH',fatherName:'Father Old',motherName:'Mother Old',admitCardNo:'QA-OLD',address:'North',usesTransport:true,newAdmission:false};
 await api('students','POST',{students:[{...fresh,admissionDate:null},continuing]},400);
 await api('students','POST',{students:[fresh,continuing]});
 const roster=await api('students');assert.equal(roster.find(s=>s.id===id).admissionDate,today);assert.equal(roster.find(s=>s.id===old).admissionDate,null);
 for(const [path,meta] of [['fee-ledger/',{}],['transport-ledger/',{}],['extra-fees/uniform/',{uniformSize:30,quantity:1}],['extra-fees/exam/',{examTerm:'half-yearly'}],['extra-fees/material/',{materialCategory:'Books',materialItem:'History',quantity:1}]]){
  const pay=(d)=>({paymentDate:d,paymentTime:'00:00',amount:100,paymentMode:'Cash',requestId:randomUUID(),academicYear:school.academicYearForDate(d),...meta});
  if(date<today){const reject=await api(path+id+'/payments','POST',pay(date),400);assert.match(reject.error,/admission date/);}
  const same=await api(path+id+'/payments','POST',pay(today));assert(same.payment.id);
  assert((await api(path+old+'/payments','POST',pay(date))).payment.id);
 }
 // Known dates cannot be silently cleared by PATCH or bulk save, even if
 // the caller toggles the status to continuing.
 await api('students/'+id,'PATCH',{...fresh,admissionDate:null,newAdmission:false},400);
 await api('students','POST',{students:roster.map(s=>s.id===id?{...s,admissionDate:''}:s)},400);
 assert.equal((await api('students')).find(s=>s.id===id).admissionDate,today);
 // Each fee type must independently protect its earlier receipt.
 if(date<today){
  const ledgers=[['fee-ledger/',{}],['transport-ledger/',{}],['extra-fees/uniform/',{uniformSize:30,quantity:1}],['extra-fees/exam/',{examTerm:'half-yearly'}],['extra-fees/material/',{materialCategory:'Books',materialItem:'History',quantity:1}]];
  for(const [path,meta] of ledgers){
   const sid=randomUUID(),student={...continuing,id:sid,studentName:'History '+sid,admitCardNo:sid,admissionDate:date};
   await api('students','POST',{students:[...await api('students'),student]});
   const saved=await api(path+sid+'/payments','POST',{paymentDate:date,paymentTime:'00:00',amount:100,paymentMode:'Cash',requestId:randomUUID(),academicYear:school.academicYearForDate(date),...meta});
   assert(saved.payment.id);
   const denied=await api('students/'+sid,'PATCH',{...student,admissionDate:today},400);assert.match(denied.error,/existing fee payment/);
   const unchanged=await api('students');assert.equal(unchanged.find(s=>s.id===sid).admissionDate,date);
   await api('students','POST',{students:unchanged.map(s=>s.id===sid?{...s,admissionDate:today}:s)},400);
   assert.equal((await api(path+sid)).payments.length,1);
  }
 }
 // An explicit date cannot invalidate existing annual obligations, even
 // when no cash receipts exist. A discount in the admission month is valid.
 const prior=Number(year.slice(0,4))-1,priorYear=prior+'-'+(prior+1),priorDate=prior+'-04-01';
 for(const [path,method,body] of [
  ['fee-ledger/{id}/years','POST',{academicYear:priorYear,openingBalance:500}],
  ['transport-ledger/{id}/years','POST',{academicYear:priorYear,openingBalance:500}],
  ['extra-fees/exam/{id}/amount','PUT',{academicYear:priorYear,examTerm:'half-yearly',amount:500}]
 ]){
  const sid=randomUUID(),student={...continuing,id:sid,studentName:'Opening '+sid,admitCardNo:sid};
  await api('students','POST',{students:[...await api('students'),student]});
  await api(path.replace('{id}',sid),method,body);
  const denied=await api('students/'+sid,'PATCH',{...student,admissionDate:today},400);assert.match(denied.error,/existing fee records/);
  await api('students/'+sid,'PATCH',{...student,admissionDate:priorDate});
 }
 if(today.slice(0,7)!==before.slice(0,7)){
  for(const prefix of ['fee-ledger/','transport-ledger/']){
   const sid=randomUUID(),student={...continuing,id:sid,studentName:'Discount '+sid,admitCardNo:sid};
   await api('students','POST',{students:[...await api('students'),student]});
   await api(prefix+sid+'/years','POST',{academicYear:year,openingBalance:500});
   await api(prefix+sid+'/discounts/'+year+'/04','PUT',{amount:50,category:'General',reason:'QA admission-month discount'});
   const denied=await api('students/'+sid,'PATCH',{...student,admissionDate:today},400);assert.match(denied.error,/monthly fee discount/);
   await api('students/'+sid,'PATCH',{...student,admissionDate:before});
  }
 }
 // Enrollment snapshots and established transport charges without receipts
 // are still historical obligations; a later admission date must not erase them.
 const enrollmentId=randomUUID(),billedId=randomUUID();
 const enrollment={...continuing,id:enrollmentId,studentName:'Historical enrollment QA',admitCardNo:enrollmentId};
 const billed={...continuing,id:billedId,studentName:'Historical transport bill QA',admitCardNo:billedId};
 await api('students','POST',{students:[...await api('students'),enrollment,billed]});
 const {Pool}=require('pg'),db=new Pool({connectionString:process.env.DATABASE_URL,ssl:false});
 try{
  await db.query('INSERT INTO student_session_history(user_email,student_id,start_year,class_section) VALUES($1,$2,$3,$4)',[email,enrollmentId,prior,'4TH']);
  await db.query('INSERT INTO transport_ledger_years(user_email,student_id,academic_year,annual_fee,fee_configured,opening_balance) VALUES($1,$2,$3,9600,true,0)',[email,billedId,priorYear]);
  for(const pupil of [enrollment,billed]){
   const rejected=await api('students/'+pupil.id,'PATCH',{...pupil,admissionDate:today},400);assert.match(rejected.error,/existing fee records/);
   await api('students/'+pupil.id,'PATCH',{...pupil,admissionDate:priorDate});
  }
 }finally{await db.end();}
 // Old unknown records remain editable. Changing to a new-admission status
 // without a date cannot remove the compatibility guard.
 await api('students/'+old,'PATCH',{...continuing,studentName:'Date Old edited',admissionDate:null});
 await api('students/'+old,'PATCH',{...continuing,newAdmission:true,admissionDate:null},400);
  await api('students/'+id,'PATCH',{...fresh,admissionDate:'2099-01-01'},400);
 await api('students/'+id,'PATCH',{...fresh,admissionDate:'1900-01-01'},400);
 if(date<today)await api('students/'+id,'PATCH',{...fresh,admissionDate:date});
 const backup=await api('school-backup');assert.equal(backup.archive.data.student_session_profiles.find(x=>x.student_id===id).admission_date,date);
 assert.equal((await api('school-restore','POST',backup)).conflicts.length,0);
 console.log('PASS admission date creation/edit and clear protection, all five fee ledgers, both opening balances/discounts, exam obligation, unknown legacy date, backup/replay');
 if(process.env.CHROME){
  const {chromium}=require('playwright-core'),browser=await chromium.launch({executablePath:process.env.CHROME,args:[...(await import('@sparticuz/chromium')).default.args,'--no-sandbox']});
  try{
    const site=base.replace(/api\/$/,'');const context=await browser.newContext({viewport:{width:1280,height:850}});
    await context.route('**/*',r=>r.request().url().startsWith(site)?r.continue():r.abort());
    const page=await context.newPage();page.setDefaultTimeout(12000);page.on('dialog',d=>d.accept());
    await page.goto(site);await page.fill('#loginEmail',email);await page.fill('#loginPassword',pass);await page.click('#loginForm button[type=submit]');
    await page.waitForSelector('#newStudent');await page.click('#newStudent');
    const field=page.locator('#dbAdmissionDate');
    assert.equal(await field.evaluate(el=>el.required),true);assert.equal(await field.getAttribute('max'),today);
    await page.selectOption('#dbAdmissionStatus','continuing');assert.equal(await field.evaluate(el=>el.required),false);
    await page.selectOption('#dbAdmissionStatus','new');assert.equal(await field.evaluate(el=>el.required),true);
    assert.equal(await field.evaluate(el=>el.validity.valueMissing),true);await page.fill('#dbAdmissionDate',today);
    assert.equal(await field.evaluate(el=>el.validity.valid),true);
    await page.locator('#studentDialog').evaluate(el=>el.close()).catch(()=>page.locator('#dbAdmissionDate').evaluate(el=>el.closest('dialog').close()));
    await page.fill('#recordSearch','Date New');
    await page.locator('.edit-student-btn[data-id="'+id+'"]').click();
    assert.equal(await field.inputValue(),date);assert.equal(await field.evaluate(el=>el.required),true);
    await field.fill('');assert.equal(await field.evaluate(el=>el.validity.valueMissing),true);
    await field.fill(today);await page.fill('#dbDob','01-01-2015');await page.locator('#addStudentForm button[type=submit]').click();
    await page.waitForFunction(()=>!document.querySelector('#dbAdmissionDate').closest('dialog').open);
    assert.equal((await api('students')).find(s=>s.id===id).admissionDate,today);
    if(date<today){
      const first=(await api('students')).find(s=>s.studentName.startsWith('History '));
      await page.fill('#recordSearch',first.studentName);await page.locator('.edit-student-btn[data-id="'+first.id+'"]').click();
      await field.fill(today);await page.fill('#dbDob','01-01-2015');
      const warning=page.waitForEvent('dialog');await page.locator('#addStudentForm button[type=submit]').click();
      assert.match((await warning).message(),/existing fee payment/);
      assert.equal(await page.locator('#studentDialog').evaluate(el=>el.open),true);assert.equal((await api('students')).find(s=>s.id===first.id).admissionDate,date);
    }
    console.log('PASS browser date requirement, saved date editing, server rejection of contradictory date with form retained');
  }finally{await browser.close();}
 }
})().catch(e=>{console.error(e);process.exitCode=1;});
