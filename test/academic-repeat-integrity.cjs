'use strict';
const assert=require('node:assert/strict'),{randomUUID}=require('node:crypto'),school=require('../school-data');
assert.equal(process.env.RF_DISPOSABLE,'yes');assert.equal(new URL(process.env.DATABASE_URL).hostname,'127.0.0.1');
const origin='http://127.0.0.1:'+(process.env.PORT||5091)+'/',email=randomUUID()+'@example.invalid',pass=randomUUID(),deleted=randomUUID(),sid=randomUUID();let token='';
async function api(path,method='GET',body,status){const r=await fetch(origin+'api/'+path,{method,headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},body:JSON.stringify(body)});const data=await r.json();assert(status?r.status===status:r.ok,path+' '+r.status+' '+JSON.stringify(data));return data;}
(async()=>{
 await api('auth/signup','POST',{email,pass,inviteCode:process.env.SIGNUP_CODE});token=(await api('auth/login','POST',{email,pass})).token;
 const pupil={id:deleted,studentName:'Old Pupil',classSection:'5TH',newAdmission:false,admitCardNo:'OLD-1'};
 const pupil2={id:sid,studentName:'Existing Marks QA',classSection:'5TH',newAdmission:false,admitCardNo:'MARKS-1',fatherName:'Father QA',motherName:'Mother QA',dob:'2015-01-01',examName:'Previous Exam',termName:'Term - 1',sessionYear:school.currentAcademicYear(),subjectsData:'Math:70'};
 await api('students','POST',{students:[pupil,pupil2]});
 await api('fee-ledger/'+deleted+'/payments','POST',{paymentDate:school.todayInIndia(),paymentTime:'00:00',amount:500,paymentMode:'Cash',requestId:randomUUID()});
 const backup=await api('school-backup');await api('students/'+deleted,'DELETE');
 const imposter={...pupil,studentName:'Different Pupil',admitCardNo:'NEW-1'};
 const rejection=await api('students','POST',{appendOnly:true,students:[imposter]},409);assert.match(rejection.error,/previously deleted/);
 await api('students','POST',{students:[...await api('students'),imposter]},409);
 await api('migrate','POST',{students:[imposter]},409);
 assert(!(await api('students')).some(s=>s.id===deleted));
 assert.equal((await api('fee-ledger/'+deleted)).payments[0].student_snapshot.name,'Old Pupil');
 await api('school-restore','POST',backup);
 const revived=(await api('students')).find(s=>s.id===deleted);assert.equal(revived.studentName,'Old Pupil');assert.equal((await api('fee-ledger/'+deleted)).payments.length,1);
 console.log('PASS deleted ID cannot be reused by append, full roster or migrate; signed original restore succeeds, receipt remains original');
 const policyPupil={...pupil2,subjectsData:'Social  Science:40|Math:100',passingPolicy:{min:33,aggregate:35,required:true,rules:'Social Science=60'}};
 await api('students','POST',{students:[revived,policyPupil]});assert.equal((await api('students')).find(s=>s.id===sid).resultStatus,'Failed');
 await api('students','POST',{students:[revived,{...policyPupil,passingPolicy:{rules:'Math=33,Ｍａｔｈ=60'}}]},400);
 await api('students','POST',{students:[revived,pupil2]});
 console.log('PASS normalized subject-specific minimum enforced across whitespace, contradictory duplicate rules rejected');
 if(!process.env.CHROME)return;
 const {chromium}=require('playwright-core'),browser=await chromium.launch({executablePath:process.env.CHROME,args:[...(await import('@sparticuz/chromium')).default.args,'--no-sandbox']});
 try{
  const ctx=await browser.newContext({viewport:{width:1366,height:900}});await ctx.route('**/*',r=>r.request().url().startsWith(origin)?r.continue():r.request().url().includes('xlsx.full')?r.fulfill({path:process.env.SHEETJS,contentType:'application/javascript'}):r.abort());
  const p=await ctx.newPage();p.setDefaultTimeout(15000);p.on('dialog',d=>d.accept().catch(()=>{}));p.on('pageerror',e=>console.log('PAGE ERROR',e.message));
  await p.goto(origin);await p.fill('#loginEmail',email);await p.fill('#loginPassword',pass);await p.click('#loginForm [type=submit]');await p.locator('.edit-student-btn[data-id="'+sid+'"]').waitFor();
  await p.click('#tabGenerateBtn');await p.selectOption('#selectClassToGenerate','5TH');await p.waitForFunction(()=>studentName.value==='Existing Marks QA');
  assert.equal(await p.locator('[name="obtainedMarks[]"]').first().inputValue(),'70');
  await p.locator('#excelMarksFile').setInputFiles({name:'new-marks.csv',mimeType:'text/csv',buffer:Buffer.from('Student Name,Class,Admission No.,Math\nExisting Marks QA,5TH,MARKS-1,95\n')});
  await p.waitForFunction(()=>excelStatusMsg.textContent.includes('1 students loaded'));
  assert.equal(await p.locator('[name="obtainedMarks[]"]').first().inputValue(),'95');
  assert(await p.locator('#resultCard').isHidden());
  assert.equal((await api('students')).find(s=>s.id===sid).subjectsData,'Math:70');
  await p.fill('#examName','New Exam');await p.locator('[name="obtainedMarks[]"]').first().fill('96');
  await p.click('#generateResultBtn');await p.waitForTimeout(1000);await p.evaluate(()=>rfStudents.flush());
  const saved=(await api('students')).find(s=>s.id===sid);assert.equal(saved.examName,'New Exam');assert.equal(saved.grandTotal,96);assert(Object.values(saved.savedResults).some(x=>x.examName==='Previous Exam'&&x.grandTotal===70));
  await p.selectOption('#selectClassToGenerate','');await p.selectOption('#selectClassToGenerate','5TH');
  assert.equal(await p.locator('[name="obtainedMarks[]"]').first().inputValue(),'96');
  console.log('PASS real browser importing marks for an already-resulted pupil loads draft, preserves prior exam, consumes file only after new result saved');
 }finally{await browser.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
