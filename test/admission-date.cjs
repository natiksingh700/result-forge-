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
 await api('students/'+id,'PATCH',{...fresh,admissionDate:'2099-01-01'},400);
 await api('students/'+id,'PATCH',{...fresh,admissionDate:'1900-01-01'},400);
 if(date<today)await api('students/'+id,'PATCH',{...fresh,admissionDate:date});
 const backup=await api('school-backup');assert.equal(backup.archive.data.student_session_profiles.find(x=>x.student_id===id).admission_date,date);
 assert.equal((await api('school-restore','POST',backup)).conflicts.length,0);
 console.log('PASS exact admission date, same-day payment across all five ledgers, blank legacy date, invalid profile date, backup/replay');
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
    await page.locator('.edit-student-btn[data-id="'+id+'"]').click();
    assert.equal(await field.inputValue(),date);assert.equal(await field.evaluate(el=>el.required),false);
    await field.fill(today);await page.fill('#dbDob','01-01-2015');await page.locator('#addStudentForm button[type=submit]').click();
    await page.waitForFunction(()=>!document.querySelector('#dbAdmissionDate').closest('dialog').open);
    assert.equal((await api('students')).find(s=>s.id===id).admissionDate,today);
    console.log('PASS browser new admission date required, continuing date optional, saved date visible and editable');
  }finally{await browser.close();}
 }
})().catch(e=>{console.error(e);process.exitCode=1;});
