'use strict';
const assert=require('node:assert/strict'),{randomUUID}=require('node:crypto'),school=require('../school-data'),academic=require('../academic-session'),{chromium}=require('playwright-core');
assert.equal(process.env.RF_DISPOSABLE,'yes');assert.equal(new URL(process.env.DATABASE_URL).hostname,'127.0.0.1');
const base='http://127.0.0.1:'+(process.env.PORT||5096)+'/',year=academic.yearForDate(),ay=academic.yearLabel(year),today=school.todayInIndia(),month=year+'-11';
let token='';async function call(path,method='GET',body,status){const r=await fetch(base+'api/'+path,{method,headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},body:body===undefined?undefined:JSON.stringify(body)});const j=await r.json();assert(status?r.status===status:r.ok,path+' '+r.status+' '+JSON.stringify(j));return j;}
(async()=>{
 assert(today>=month+'-20');
 const email=randomUUID()+'@example.invalid',pass=randomUUID(),id=randomUUID(),actual=randomUUID(),other=randomUUID();
 await call('auth/signup','POST',{email,pass,inviteCode:process.env.SIGNUP_CODE});token=(await call('auth/login','POST',{email,pass})).token;
 await call('school-records','PUT',{version:0,payload:{classes:['LKG'],cards:[],templates:{},fees:{LKG:12000},admissionFees:{LKG:3000}}});
 const pupil=(sid,name,date,precision,transport=false)=>({id:sid,studentName:name,fatherName:name+' Parent',motherName:name+' Mother',dob:'2019-01-01',classSection:'LKG',newAdmission:true,admissionDate:date,admissionDatePrecision:precision,usesTransport:transport,address:'North',...(transport?{transportStartMonth:month}:{})});
 await call('students','POST',{students:[pupil(id,'Month Pupil',month,'month',true),pupil(actual,'Exact Pupil',month+'-19','day')]});
 let roster=await call('students'),get=(sid)=>roster.find(s=>s.id===sid);
 assert.equal(get(id).admissionDate,month+'-01');assert.equal(get(id).admissionDatePrecision,'month');assert.equal(get(actual).admissionDatePrecision,'day');
 await call('students/'+actual,'PATCH',{...get(actual),admissionDate:month,admissionDatePrecision:'month'});
 roster=await call('students');assert.equal(get(actual).admissionDate,month+'-19');assert.equal(get(actual).admissionDatePrecision,'day');
 await call('students/'+id,'PATCH',{...get(id),admissionDate:'2099-01',admissionDatePrecision:'month'},400);
 await call('students/'+id,'PATCH',{...get(id),admissionDate:month+'-15',admissionDatePrecision:'month'},400);
 await call('students/'+id,'PATCH',{...get(id),admissionDate:month,admissionDatePrecision:'month'});
 await call('students','POST',{students:await call('students')});
 roster=await call('students');assert.equal(get(id).admissionDatePrecision,'month');
 await call('transport-ledger/route-fee','PUT',{routeKey:'North',year,basis:'monthly',rate:400,months:12});
 const reg=(await call('fee-ledger/'+id+'?compact=1')).years.find(y=>y.academic_year===ay);
 const trans=(await call('transport-ledger/'+id+'?compact=1')).years.find(y=>y.academic_year===ay);
 assert.equal(reg.admission_date_precision,'month');assert.equal(trans.admission_date_precision,'month');assert.equal(trans.transport_start.admission_date_precision,'month');
 assert.equal(Number(reg.base_fee),5000);assert.equal(Number(trans.opening_balance),2000);
 const tc={studentId:id,school:'QA School',name:'Month Pupil',lastClass:'LKG',reason:'Transfer',left:today,issued:today};
 await call('transfer-certificates','POST',tc,400);await call('transfer-certificates','POST',{...tc,joined:year+'-10-15'},400);
 assert.equal((await call('transfer-certificates','POST',{...tc,joined:month+'-17'})).certificate.joined,month+'-17');
 const backup=await call('school-backup');assert.equal(backup.archive.data.student_session_profiles.find(p=>p.student_id===id).admission_date_precision,'month');await call('school-restore','POST',backup);
 roster=await call('students');assert.equal(get(id).admissionDatePrecision,'month');
 if(process.env.CHROME){
   const browser=await chromium.launch({executablePath:process.env.CHROME,args:['--no-sandbox','--disable-gpu','--single-process']});
   try{const page=await browser.newPage({viewport:{width:1366,height:900}});await page.route('**/*',r=>r.request().url().startsWith(base)?r.continue():r.abort());page.on('dialog',d=>d.accept());const errors=[];page.on('pageerror',e=>errors.push(e.message));
     await page.goto(base);await page.fill('#loginEmail',email);await page.fill('#loginPassword',pass);await page.click('#loginForm [type=submit]');await page.waitForSelector('#newStudent');await page.waitForFunction(()=>dbTableBody.textContent.includes('Exact Pupil'));
     await page.locator('#dbTableBody tr').filter({hasText:'Month Pupil'}).locator('.edit-student-btn').click();
     assert.equal(await page.locator('#dbAdmissionPrecision').inputValue(),'month');assert.equal(await page.locator('#dbAdmissionMonth').inputValue(),month);assert(!(await page.locator('#dbAdmissionDate').isVisible()));
     await page.selectOption('#dbAdmissionPrecision','day');assert.equal(await page.locator('#dbAdmissionDate').inputValue(),'');await page.selectOption('#dbAdmissionPrecision','month');assert.equal(await page.locator('#dbAdmissionMonth').inputValue(),month);await page.click('#addStudentForm [type=submit]');await page.waitForSelector('#studentDialog',{state:'hidden'});
     await page.click('#newStudent');assert.equal(await page.locator('#dbAdmissionPrecision').inputValue(),'day');await page.selectOption('#dbAdmissionPrecision','month');await page.fill('#dbAdmissionMonth',month);await page.selectOption('#dbClass','LKG');await page.fill('#dbStudentName','Browser Month Pupil');await page.fill('#dbFatherName','Browser Parent');await page.fill('#dbMotherName','Browser Mother');await page.fill('#dbDob','01-01-2019');await page.check('[name=dbTransport][value=no]');await page.click('#addStudentForm [type=submit]');await page.waitForSelector('#studentDialog',{state:'hidden'});assert.equal((await call('students')).find(s=>s.studentName==='Browser Month Pupil').admissionDatePrecision,'month');assert.deepEqual(errors,[]);
   }finally{await browser.close();}
 }
 console.log('PASS month-only admission, exact-day preservation, invalid future rejected, regular/transport proration and display metadata, TC verified day, backup, browser add/edit');
})().catch(e=>{console.error(e);process.exitCode=1;});
