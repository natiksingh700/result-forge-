'use strict';
const assert=require('node:assert/strict'),{randomUUID}=require('node:crypto'),{chromium}=require('playwright-core'),jpeg=require('jpeg-js');
assert.equal(process.env.RF_DISPOSABLE,'yes');
const base='http://127.0.0.1:'+(process.env.PORT||5091)+'/',owner=process.env.RF_PLATFORM_OWNER_EMAIL,ownerPass='OwnerTest-password-very-secure!';
async function call(path,method='GET',body,auth={},expected=200){const r=await fetch(base+'api/'+path,{method,headers:{'Content-Type':'application/json',...auth},body:body===undefined?undefined:JSON.stringify(body)});const j=await r.json();assert.equal(r.status,expected,path+' '+JSON.stringify(j));return {j,cookie:r.headers.get('set-cookie')?.split(';')[0]};}
async function createSchool(label){
 const email=randomUUID()+'@example.invalid',pass=randomUUID();
 await call('auth/signup','POST',{email,pass,inviteCode:process.env.SIGNUP_CODE});
 const {j}=await call('auth/login','POST',{email,pass}),auth={Authorization:'Bearer '+j.token};
 const ids=[randomUUID(),randomUUID()];await call('students','POST',{students:ids.map((id,i)=>({id,studentName:'Pupil '+(i+1),fatherName:'Parent '+(i+1),motherName:'Mother',classSection:'5TH'}))},auth);
 const records=(await call('school-records','GET',undefined,auth)).j;await call('school-records','PUT',{version:records.version,payload:{...records.payload,classes:['5TH'],cards:[],templates:{},subjects:{'5TH':['Math','Art']},policy:{min:33,aggregate:35,required:true,rules:''}}},auth);
 const photo='data:image/jpeg;base64,'+jpeg.encode({width:100,height:100,data:Buffer.alloc(40000,220)},80).data.toString('base64');const staff=(await call('staff-attendance/staff','POST',{name:'Teacher '+label,code:'T1',role:'Teacher',photo,consent:true,embedding:Array(1024).fill(.5),model:'human-3.3.6-faceres'},auth)).j;
 const initial=(await call('portal-admin/credential','POST',{role:'staff',memberId:staff.id,action:'reveal'},auth)).j;
 const t=(await call('portal/login','POST',{role:'staff',rollNumber:staff.roll_number,password:initial.password})).j,sa={Authorization:'Bearer '+t.token},staffPass=staff.roll_number;await call('portal/password','POST',{password:'PersonalStaff-'+randomUUID()},sa,403);
 return {email,pass,auth,ids,roll:staff.roll_number,staffPass,sa};
}
const ownerControl=async(path,method,body)=>{const {cookie}=await call('platform-control/login','POST',{email:owner,password:ownerPass});return call('platform-control/'+path,method,body,{Cookie:cookie});};
(async()=>{
 const a=await createSchool('A'),b=await createSchool('B'),sessionYear=(await call('portal/staff-marks','GET',undefined,a.sa)).j.sessionYear,x={classKey:'5TH',examName:'FINAL EXAM Marks Statement',termName:'Term - 1',sessionYear},q=new URLSearchParams(x);
 const read=async()=> (await call('portal-admin/staff-marks?'+q,'GET',undefined,a.auth)).j;
 const entry=(studentId,subject,value,version=0)=>({studentId,subject,value,version});
 const save=(entries,auth=a.sa,s=200)=>call('portal/staff-marks','POST',{...x,entries},auth,s);
 assert.equal((await read()).students.length,2);
 await save([entry(b.ids[0],'Math','50')],a.sa,400);await save([entry(a.ids[0],'Not configured','70')],a.sa,400);await save([entry(a.ids[0],'Math','101')],a.sa,400);
 const batch=await save([entry(a.ids[0],'Math','80'),entry(a.ids[1],'Math','75')]);assert.equal(batch.j.savedEntries.length,2);assert(batch.j.savedEntries.every(m=>m.version===1));await save([entry(a.ids[0],'Math','81')],a.sa,409);
 const miss=await call('portal-admin/staff-marks/generate','POST',{...x,studentId:a.ids[0]},a.auth,409);assert.match(miss.j.error,/Art/);
 await save([entry(a.ids[0],'Art','A+'),entry(a.ids[1],'Art','B')]);assert.equal((await read()).students[0].missing.length,0);
 await call('portal-admin/staff-marks','POST',{...x,entries:[entry(a.ids[0],'Math','90',1)]},a.auth);
 await save([entry(a.ids[0],'Math','80',2)],a.sa,409);
 const r=(await call('portal-admin/staff-marks/generate','POST',{...x,studentId:a.ids[0]},a.auth)).j.result;assert.equal(r.grandTotal,90);assert.equal(r.maxTotalMarks,100);assert.equal(r.percentage,'90.00');assert.equal(r.subjectsData,'Math: 90 | Art: A+');
 const saved=(await call('students','GET',undefined,a.auth)).j.find(s=>s.id===a.ids[0]);assert.equal(saved.subjectsData,r.subjectsData);assert.equal(Object.keys(saved.savedResults).length,1);assert.equal((await call('portal-admin/staff-marks?'+q,'GET',undefined,b.auth)).j.students.every(s=>s.missing.length===2),true);
 const auto=(await call('portal-admin/staff-marks','POST',{...x,entries:[entry(a.ids[0],'Math','92',2)]},a.auth)).j;assert.equal(auto.updatedResults,1);
 const corrected=(await call('students','GET',undefined,a.auth)).j.find(s=>s.id===a.ids[0]);assert.equal(corrected.grandTotal,92);assert.equal(corrected.percentage,'92.00');assert.equal(Object.keys(corrected.savedResults).length,1);
 await call('portal-admin/staff-marks','POST',{...x,entries:[entry(a.ids[0],'Math','',3)]},a.auth,409);
 const backup=(await call('school-backup','GET',undefined,a.auth)).j;assert.equal(backup.archive.data.portal_exam_marks.length,4);
 const lock=await ownerControl('lock','PUT',{email:a.email,feature:'staff_marks',locked:true});assert.equal(lock.j.ok,true);await call('portal/staff-marks?'+q,'GET',undefined,a.sa,423);await call('portal-admin/staff-marks?'+q,'GET',undefined,a.auth,423);await call('students','GET',undefined,a.auth);await ownerControl('lock','PUT',{email:a.email,feature:'staff_marks',locked:false});
 console.log('PASS isolated classes, invalid/cross-school marks, missing warning, optimistic edits, admin override, numeric and qualitative result saved, backup, feature lock');
 if(process.env.CHROME){
  const browser=await chromium.launch({executablePath:process.env.CHROME,args:[...(await import('@sparticuz/chromium')).default.args,'--no-sandbox']});
  try{
   const open=async(options)=>{const ctx=await browser.newContext(options);await ctx.route('**/*',r=>r.request().url().startsWith(base)?r.continue():r.abort());return ctx.newPage();};
   const staff=await open({viewport:{width:390,height:844},userAgent:'Mozilla/5.0 (Linux; Android 15) AppleWebKit/537.36 Chrome/131.0 Mobile Safari/537.36 ResultForgeAndroid/1.0.2'});await staff.goto(base+'role-portal.html?role=staff');await staff.fill('#rpLoginForm [name=rollNumber]',a.roll);await staff.fill('#rpPassword',a.staffPass);await staff.click('#rpLoginForm button[type=submit]');await staff.waitForSelector('#rpAppNav [data-view=marks]');await staff.click('#rpAppNav [data-view=marks]');const sf=staff.locator('#rpStaffMarks');await sf.locator('.rf-marks-filters select').first().selectOption('5TH');await sf.locator('select').nth(2).selectOption('Art');await sf.locator('.rf-marks-row').first().waitFor();await sf.locator('.rf-marks-row').nth(1).locator('input').fill('A2');await sf.getByRole('button',{name:'Save marks',exact:true}).click();await sf.getByText('Marks saved.',{exact:true}).waitFor();
   assert(await staff.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+2));
   const admin=await open({viewport:{width:1280,height:850}});await admin.goto(base);await admin.fill('#loginEmail',a.email);await admin.fill('#loginPassword',a.pass);await admin.click('#loginForm button[type=submit]');await admin.waitForSelector('#newStudent');if(!(await admin.locator('#navStaffMarksBtn').isVisible()))await admin.click('#navResultSectionBtn');await admin.click('#navStaffMarksBtn');await admin.bringToFront();const ar=admin.locator('#staffMarksView');await ar.locator('.rf-marks-filters select').first().selectOption('5TH');await ar.locator('.rf-marks-row').first().waitFor();const row=ar.locator('.rf-marks-row').nth(1);await row.getByRole('button',{name:'Edit',exact:true}).click();const dialog=ar.locator('dialog');await dialog.getByLabel('Math marks',{exact:true}).fill('88');await dialog.getByRole('button',{name:'Save marks',exact:true}).click();await dialog.waitFor({state:'hidden'});await ar.locator('.rf-marks-row').nth(1).getByRole('button',{name:'Generate',exact:true}).click();await ar.getByText(/Result saved successfully/).waitFor();assert(await ar.locator('.rf-marks-row').nth(1).getByText('DONE · Result saved',{exact:true}).isVisible());const pupil=(await call('students','GET',undefined,a.auth)).j.find(s=>s.id===a.ids[1]);assert.equal(pupil.subjectsData,'Math: 88 | Art: A2');await admin.click('#navShowSavedResultsBtn');await admin.waitForSelector('#savedView:not(.hidden)');await admin.locator('#savedTermFolderGrid button').first().click();await admin.waitForSelector('#bulkPrintContainer #marksTableBody');assert.match(await admin.locator('#bulkPrintContainer').innerText(),/A2/);assert.match(await admin.locator('#bulkPrintContainer').innerText(),/88/);console.log('PASS actual Android staff batch marks entry, Admin edit and Generate, Saved Results navigation');
  }finally{await browser.close();}
 }
})().catch(e=>{console.error(e);process.exitCode=1;});
