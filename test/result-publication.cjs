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
(async()=>{
 const a=await createSchool('A'),b=await createSchool('B'),sessionYear=(await call('portal/staff-marks','GET',undefined,a.sa)).j.sessionYear;
 const x={classKey:'5TH',examName:'FINAL EXAM Marks Statement',termName:'Term - 1',sessionYear};
 const setup=async(s,n=0)=>{const pass=(await call('portal-admin/credential','POST',{role:'student',memberId:s.ids[n],action:'issue'},s.auth)).j.password;const auth={Authorization:'Bearer '+(await call('portal/login','POST',{role:'student',studentName:'Pupil '+(n+1),fatherName:'Parent '+(n+1),password:pass})).j.token};return {pass,auth};};
 const pupil=await setup(a),other=await setup(a,1),foreign=await setup(b);
 const entry=(studentId,subject,value)=>({studentId,subject,value,version:0});
 const save=async(s,n,exam)=>{await call('portal/staff-marks','POST',{...exam,entries:[entry(s.ids[n],'Math','90'),entry(s.ids[n],'Art','A+')]},s.sa);};
 const generate=(s,n,exam)=>call('portal-admin/staff-marks/generate','POST',{...exam,studentId:s.ids[n]},s.auth);
 const read=async(s=pupil)=>(await call('portal/results','GET',undefined,s.auth)).j.results;
 const date=new Date(),today=new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Kolkata',year:'numeric',month:'2-digit',day:'2-digit'}).format(date);
 const yesterday=new Date(Date.parse(today+'T00:00:00Z')-86400000).toISOString().slice(0,10);
 const set=(exam,ptmDate,s=a)=>call('portal-admin/result-publication','PUT',{...exam,ptmDate},s.auth);
 await save(a,0,x);const pending=(await call('portal-admin/result-publication','GET',undefined,a.auth)).j.options.find(o=>o.classKey===x.classKey&&o.examName===x.examName);assert.equal(pending.savedCount,0);assert.equal(pending.draftStudents,1);await generate(a,0,x); await save(a,1,x);const ready=(await call('portal-admin/result-publication','GET',undefined,a.auth)).j.options.find(o=>o.classKey===x.classKey&&o.examName===x.examName);assert.equal(ready.savedCount,1);assert.equal(ready.draftStudents,2);await save(b,0,x);await generate(b,0,x);
 assert.equal((await read()).length,0);
 await set(x,today);assert.equal((await read()).length,0);
 await set(x,yesterday,b);assert.equal((await read()).length,0);assert.equal((await read(foreign)).length,1);
 await set(x,yesterday);let r=(await read())[0];assert.equal(r.subjects[1].marks,'A+');assert.equal(r.grandTotal,90);assert.equal(r.classSection,'5TH');assert.equal((await read(other)).length,0);
 const correction=(await call('portal-admin/staff-marks','POST',{...x,entries:[{studentId:a.ids[0],subject:'Math',value:'93',version:1}]},a.auth)).j;assert.equal(correction.updatedResults,1);assert.equal((await read())[0].grandTotal,93);assert.equal((await read()).length,1);
 await call('portal/results?studentId='+b.ids[0],'GET',undefined,pupil.auth,400);await call('portal/results','GET',undefined,a.sa,403);
 const term2={...x,termName:'Term - 2'};await save(a,0,term2);await generate(a,0,term2);await set(term2,today);assert.equal((await read()).length,1);await set(term2,yesterday);assert.equal((await read()).length,2);
 await set(x,null);assert.equal((await read()).length,1);await set(x,yesterday);
 const {Client}=require('pg'),db=new Client({connectionString:process.env.DATABASE_URL});await db.connect();try{await db.query('UPDATE students SET "classSection"=$1 WHERE id=$2 AND user_email=$3',['6TH',a.ids[0],a.email]);await db.query('UPDATE students SET "classSection"=$1 WHERE id=$2 AND user_email=$3',['6TH',a.ids[1],a.email]);}finally{await db.end();}
 const schoolRecords=(await call('school-records','GET',undefined,a.auth)).j;await call('school-records','PUT',{version:schoolRecords.version,payload:{...schoolRecords.payload,classes:[...new Set([...schoolRecords.payload.classes,'6TH'])],subjects:{...schoolRecords.payload.subjects,'6TH':['Math','Art']}}},a.auth);
 const class6={...x,classKey:'6TH'};await save(a,1,class6);await generate(a,1,class6);await set(class6,today);assert.equal((await read(other)).length,0);assert.equal((await read()).length,2);await set(class6,yesterday);assert.equal((await read(other)).length,1);assert.equal((await read(other))[0].classSection,'6TH');await set(class6,today);

 assert.equal((await read())[0].classSection,'5TH');
 const backup=(await call('school-backup','GET',undefined,a.auth)).j;assert.equal(backup.archive.data.portal_result_ptm.length,3);
 console.log('PASS API PTM date gating, change/clear, same student only, staff draft exclusion, multi-school isolation, historical snapshot, both terms and backup');
 if(process.env.CHROME){
 const browser=await chromium.launch({executablePath:process.env.CHROME,args:[...(await import('@sparticuz/chromium')).default.args,'--no-sandbox']});
 try{
 const ctx=await browser.newContext({viewport:{width:390,height:844},userAgent:'Mozilla/5.0 (Linux; Android 15) AppleWebKit/537.36 Chrome/131.0 Mobile Safari/537.36 ResultForgeAndroid/1.0.2'});await ctx.route('**/*',r=>r.request().url().startsWith(base)?r.continue():r.abort());const page=await ctx.newPage();await page.goto(base+'role-portal.html?role=student');await page.fill('#rpLoginForm [name=studentName]','Pupil 1');await page.fill('#rpLoginForm [name=fatherName]','Parent 1');await page.fill('#rpPassword',pupil.pass);await page.click('#rpLoginForm button[type=submit]');await page.waitForSelector('#rpAppNav [data-view=results]');await page.click('#rpAppNav [data-view=results]');await page.waitForSelector('#rpResultList details');assert.equal(await page.locator('#rpResultList details').count(),2);await page.locator('#rpResultList summary').first().click();assert.match(await page.locator('#rpResultList details').first().innerText(),/A\+/);assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+2));console.log('PASS Android student Results tab and marksheet expansion');
 const actx=await browser.newContext({viewport:{width:1280,height:850}});await actx.route('**/*',r=>r.request().url().startsWith(base)?r.continue():r.abort());const admin=await actx.newPage();await admin.goto(base);await admin.fill('#loginEmail',a.email);await admin.fill('#loginPassword',a.pass);await admin.click('#loginForm button[type=submit]');await admin.waitForSelector('#newStudent');if(!(await admin.locator('#navStaffMarksBtn').isVisible()))await admin.click('#navResultSectionBtn');await admin.click('#navStaffMarksBtn');const area=admin.locator('.rf-result-ptm');await area.locator('select').first().locator('option').nth(1).waitFor({state:'attached'});const choice=await area.locator('select').first().locator('option').evaluateAll(opts=>opts.find(o=>o.textContent.includes('5TH · FINAL EXAM Marks Statement · Term - 1')).value);await area.locator('select').first().selectOption(choice);await area.locator('input[type=date]').fill(today);await area.getByRole('button',{name:'Save PTM date',exact:true}).click();await area.getByText('PTM date saved. Results will be available the next day.').waitFor();assert.equal((await read()).length,1);console.log('PASS Admin PTM scheduling UI updates student publication gate');
 }finally{await browser.close();}
 }
})().catch(e=>{console.error(e);process.exitCode=1;});
