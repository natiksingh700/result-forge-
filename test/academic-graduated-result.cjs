'use strict';
const assert=require('node:assert/strict'),{randomUUID}=require('node:crypto'),{Client}=require('pg');
assert.equal(process.env.RF_DISPOSABLE,'yes');assert.equal(new URL(process.env.DATABASE_URL).hostname,'127.0.0.1');
const origin='http://127.0.0.1:'+(process.env.PORT||5091)+'/',email=randomUUID()+'@example.invalid',pass=randomUUID(),sid=randomUUID(),other=randomUUID();let token='';
async function api(path,method='GET',body){const r=await fetch(origin+'api/'+path,{method,headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},body:JSON.stringify(body)});const j=await r.json();assert(r.ok,path+' '+r.status);return j;}
(async()=>{
 await api('auth/signup','POST',{email,pass,inviteCode:process.env.SIGNUP_CODE});token=(await api('auth/login','POST',{email,pass})).token;
 const historical={classSection:'10TH',sessionYear:'2025-2026',termName:'Term - 2',examName:'Graduation exam',subjectsData:'Math:80',grandTotal:80,maxTotalMarks:100,percentage:'80.00',cgpa:'8.0',overallGrade:'B1',resultStatus:'Passed'};
 const pupils=[{id:sid,studentName:'Graduate QA',classSection:'10TH',newAdmission:false,fatherName:'Parent One',motherName:'Mother One',admitCardNo:'GQA1',dob:'2011-01-01',savedResults:{prior:historical}},
 {id:other,studentName:'Active QA',classSection:'10TH',newAdmission:false,fatherName:'Parent Two',motherName:'Mother Two',admitCardNo:'GQA2',dob:'2011-01-01'}];
 await api('students','POST',{students:pupils});
 const db=new Client({connectionString:process.env.DATABASE_URL});await db.connect();try{await db.query('UPDATE student_session_profiles SET completed=true WHERE user_email=$1 AND student_id=$2',[email,sid]);}finally{await db.end();}
 const {chromium}=require('playwright-core'),browser=await chromium.launch({executablePath:process.env.CHROME,args:[...(await import('@sparticuz/chromium')).default.args,'--no-sandbox']});
 try{
  const ctx=await browser.newContext({viewport:{width:1366,height:900}});await ctx.route('**/*',r=>r.request().url().startsWith(origin)?r.continue():r.abort());
  const p=await ctx.newPage();p.setDefaultTimeout(15000);p.on('dialog',d=>d.accept().catch(()=>{}));
  await p.goto(origin);await p.fill('#loginEmail',email);await p.fill('#loginPassword',pass);await p.click('#loginForm [type=submit]');await p.locator('.edit-student-btn[data-id="'+sid+'"]').waitFor();
  await p.click('#tabGenerateBtn');await p.selectOption('#selectClassToGenerate','10TH');
  assert.match(await p.locator('#selectStudentToGenerate').innerText(),/Active QA/);assert.doesNotMatch(await p.locator('#selectStudentToGenerate').innerText(),/Graduate QA/);
  await p.click('#navShowSavedResultsBtn');await p.locator('#savedTermFolderGrid button').filter({hasText:'Term - 2'}).click();await p.locator('.saved-result-item').filter({hasText:'Graduation exam'}).locator('button',{hasText:'Edit This Result'}).click();
  assert.equal(await p.inputValue('#studentName'),'Graduate QA');assert.equal(await p.inputValue('#examName'),'Graduation exam');
  await p.locator('[name="obtainedMarks[]"]').first().fill('90');await p.waitForTimeout(1000);await p.evaluate(()=>rfStudents.flush());
  const graduate=(await api('students')).find(s=>s.id===sid);assert.equal(graduate.academicCompleted,true);assert.equal(graduate.classSection,'10TH');assert(!graduate.subjectsData);
  assert(Object.values(graduate.savedResults).some(x=>x.examName==='Graduation exam'&&x.grandTotal===90));
  await p.selectOption('#selectClassToGenerate','');await p.selectOption('#selectClassToGenerate','10TH');assert.doesNotMatch(await p.locator('#selectStudentToGenerate').innerText(),/Graduate QA/);
  console.log('PASS completed pupil excluded from normal generation, archived historical result correctable without creating a new result or changing enrolment');
 }finally{await browser.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
