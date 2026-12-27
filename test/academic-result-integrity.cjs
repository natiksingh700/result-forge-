'use strict';
const assert=require('node:assert/strict'),{randomUUID}=require('node:crypto');
assert.equal(process.env.RF_DISPOSABLE,'yes');assert.equal(new URL(process.env.DATABASE_URL).hostname,'127.0.0.1');
const origin='http://127.0.0.1:'+(process.env.PORT||5091)+'/',email=randomUUID()+'@example.invalid',pass=randomUUID(),sid=randomUUID();let token='';
async function api(path,method='GET',body,status){
 const r=await fetch(origin+'api/'+path,{method,headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},body:JSON.stringify(body)});const data=await r.json();assert(status?r.status===status:r.ok,path+' '+r.status+' '+JSON.stringify(data));return data;
}
(async()=>{
 await api('auth/signup','POST',{email,pass,inviteCode:process.env.SIGNUP_CODE});token=(await api('auth/login','POST',{email,pass})).token;
 const student={id:sid,studentName:'Academic QA',classSection:'5TH',fatherName:'QA Father',motherName:'QA Mother',address:'Route North',dob:'2015-01-01',usesTransport:true,newAdmission:false,admitCardNo:'ACADEMIC-1'};
 await api('students','POST',{students:[student]});
 await api('students','POST',{students:[{...student,subjectsData:'Math:90| math:90'}]},400);
 await api('students','POST',{students:[{...student,subjectsData:'Math:100|English:100',overallGrade:'E',maxTotalMarks:1,percentage:1,cgpa:1,grandTotal:1,resultStatus:'Failed'}]});
 let row=(await api('students')).find(s=>s.id===sid);assert.equal(row.overallGrade,'A1');assert.equal(row.maxTotalMarks,200);assert.equal(+row.cgpa,10);assert.equal(row.resultStatus,'Passed');
 await api('students','POST',{students:[{...row,overallGrade:'E',maxTotalMarks:2}]});
 row=(await api('students')).find(s=>s.id===sid);assert.equal(row.overallGrade,'A1');assert.equal(row.maxTotalMarks,200);
 const migrated={id:randomUUID(),studentName:'Import QA',classSection:'4TH',newAdmission:false,subjectsData:'Math:34',minMarksVal:40,overallGrade:'A1',maxTotalMarks:1000,cgpa:9,grandTotal:999,percentage:99,resultStatus:'Passed'};
 await api('migrate','POST',{students:[migrated]});
 const restored=(await api('students')).find(s=>s.id===migrated.id);assert.equal(restored.resultStatus,'Failed');assert.equal(restored.maxTotalMarks,100);assert.equal(restored.grandTotal,34);assert.equal(restored.overallGrade,'E');
 await api('students','POST',{students:(await api('students')).map(s=>s.id===sid?{...s,examName:'Unit Test',termName:'Term - 1',sessionYear:'2026-2027'}:s)});
 const before=(await api('school-backup')).archive.data.transport_route_changes.filter(r=>r.student_id===sid).length;
 const image='data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAACklEQVQIHWP4DwQACfsD/QX/PU4AAAAASUVORK5CYII=';
 await api('settings','POST',{school_name:'QA School',logo_img:image});
 const tc=await api('transfer-certificates','POST',{studentId:sid,school:'QA School',name:'Academic QA',lastClass:'5TH',reason:'Test',left:'2026-12-20',issued:'2026-12-20'});
 assert.equal(tc.certificate.schoolLogo,image);
 await api('settings','POST',{school_name:'QA School',logo_img:null});
 assert.equal((await api('transfer-certificates'))[0].certificate.schoolLogo,image);
 console.log('PASS duplicate subject rejection, authoritative grade/totals across add/edit/migration, TC immutable branding');
 if(!process.env.CHROME)return;
 const {chromium}=require('playwright-core'),browser=await chromium.launch({executablePath:process.env.CHROME,args:[...(await import('@sparticuz/chromium')).default.args,'--no-sandbox']});
 try{
  const context=await browser.newContext({viewport:{width:1366,height:900}});await context.route('**/*',r=>r.request().url().startsWith(origin)?r.continue():r.request().url().includes('xlsx.full')&&process.env.SHEETJS?r.fulfill({path:process.env.SHEETJS,contentType:'application/javascript'}):r.abort());
  const page=await context.newPage();page.setDefaultTimeout(15000);page.on('dialog',d=>d.accept().catch(()=>{}));page.on('pageerror',e=>console.log('PAGE ERROR',e.message));
  await page.goto(origin);await page.fill('#loginEmail',email);await page.fill('#loginPassword',pass);await page.click('#loginForm [type=submit]');await page.locator('.edit-student-btn[data-id="'+sid+'"]').waitFor();
  await page.click('#tabGenerateBtn');await page.selectOption('#selectClassToGenerate','5TH');await page.waitForFunction(()=>studentName.value==='Academic QA');
  await page.fill('#examName','Midterm');await page.locator('[name="obtainedMarks[]"]').first().fill('80');await page.locator('[name="obtainedMarks[]"]').nth(1).fill('70');
  await page.waitForTimeout(1000);
  await page.evaluate(()=>rfStudents.flush());
  const exams=await api('students');const stored=exams.find(s=>s.id===sid);assert.equal(stored.address,'Route North');assert.equal(stored.examName,'Midterm');
  assert.equal(Object.values(stored.savedResults).filter(x=>x.subjectsData).length,2);assert(Object.values(stored.savedResults).some(x=>x.examName==='Unit Test'&&x.grandTotal===200));
  assert.equal((await api('school-backup')).archive.data.transport_route_changes.filter(r=>r.student_id===sid).length,before);
  // Open the older test rather than silently editing the newest Midterm.
  await page.click('#navShowSavedResultsBtn');await page.locator('#savedTermFolderGrid button').filter({hasText:'Term - 1'}).click();
  const older=page.locator('.saved-result-item').filter({hasText:'Unit Test'});await older.locator('button',{hasText:'Edit This Result'}).click();
  assert.equal(await page.inputValue('#examName'),'Unit Test');
  await page.locator('[name="obtainedMarks[]"]').first().fill('90');await page.waitForTimeout(1000);await page.evaluate(()=>rfStudents.flush());
  const corrected=(await api('students')).find(s=>s.id===sid);assert.equal(corrected.examName,'Midterm');assert.equal(corrected.grandTotal,150);
  assert(Object.values(corrected.savedResults).some(x=>x.examName==='Unit Test'&&x.grandTotal===190));assert.equal(corrected.address,'Route North');
  console.log('PASS actual browser marks save preserves transport route; distinct exams per term; older exam edit updates only selected result');
  // Two genuine same-name children must be identified by admission/PEN or parents,
  // not by whichever student appears first in the class.
  const left={id:randomUUID(),studentName:'Twin QA',fatherName:'Father One',motherName:'Mother One',classSection:'5TH',newAdmission:false,admitCardNo:'TWIN1'};
  const right={...left,id:randomUUID(),fatherName:'Father Two',motherName:'Mother Two',admitCardNo:'TWIN2'};
  await api('students','POST',{students:[left,right],appendOnly:true});await page.reload();await page.locator('.edit-student-btn[data-id="'+sid+'"]').waitFor();
  await page.click('#tabGenerateBtn');
  const upload=csv=>page.locator('#excelMarksFile').setInputFiles({name:'marks.csv',mimeType:'text/csv',buffer:Buffer.from(csv)});
  await upload('Student Name,Class,Math\nTwin QA,5TH,43\n');await page.waitForFunction(()=>excelStatusMsg.textContent.includes('multiple or conflicting'));
  await upload('Student Name,Father Name,Mother Name,Class,Math\nTwin QA,Father One,Mother One,5TH,43\nTwin QA,Father Two,Mother Two,5TH,91\n');
  await page.waitForFunction(()=>excelStatusMsg.textContent.includes('2 students loaded'));
  await page.selectOption('#selectClassToGenerate','5TH');
  const studentIndex=await page.evaluate(()=>rfStudents.getDb().filter(s=>s.classSection==='5TH').sort((a,b)=>(a.studentName||'').localeCompare(b.studentName||'',undefined,{sensitivity:'base'})||String(a.id).localeCompare(String(b.id))).findIndex(s=>s.admitCardNo==='TWIN2'));
  await page.selectOption('#selectStudentToGenerate',String(studentIndex));assert.equal(await page.locator('[name="obtainedMarks[]"]').first().inputValue(),'91');
  assert.equal((await api('students')).filter(s=>s.studentName==='Twin QA').length,2);
  console.log('PASS ambiguous marks import blocked, same-name pupils with different parents receive correct marks');
 }finally{await browser.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
