'use strict';
const assert=require('node:assert/strict'),{randomUUID}=require('node:crypto');
assert.equal(process.env.RF_DISPOSABLE,'yes');const base='http://127.0.0.1:5091/';
async function account(){const email=randomUUID()+'@example.invalid',pass=randomUUID();let token='';
 async function api(path,method='GET',body,status){const r=await fetch(base+'api/'+path,{method,headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},body:JSON.stringify(body)});const j=await r.json();assert(status?r.status===status:r.ok,[path,r.status,j.error].join(' '));return j;}
 await api('auth/signup','POST',{email,pass,inviteCode:process.env.SIGNUP_CODE});token=(await api('auth/login','POST',{email,pass})).token;return{api,email,pass};}
(async()=>{
 const a=await account(),b=await account(),id=randomUUID(),id2=randomUUID();
 const student={id,studentName:'Contact QA',classSection:'5TH',fatherName:'Parent A',motherName:'Parent B',dob:'2015-01-01',address:'House 12, Test Road',mobileNumber:'+91 98765 43210',category:'OBC',usesTransport:true};
 await a.api('students','POST',{students:[student,{id:id2,studentName:'No Mobile QA',classSection:'5TH',fatherName:'Parent A',motherName:'Parent B',dob:'2015-01-01'}]});
 let roster=await a.api('students'),r=roster.find(s=>s.id===id);
 assert.equal(r.address,student.address);assert.equal(r.mobileNumber,student.mobileNumber);assert.equal(r.category,'OBC');
 assert.equal(roster.find(s=>s.id===id2).mobileNumber,undefined);assert.deepEqual(await b.api('students'),[]);
 await b.api('students/'+id,'PATCH',{studentName:'Wrong account',classSection:'5TH',mobileNumber:'1234567890'},404);
 await a.api('students/'+id,'PATCH',{...r,address:'Updated address, Floor 2',mobileNumber:'0123456789',category:'SC'});
 r=(await a.api('students')).find(s=>s.id===id);assert.equal(r.address,'Updated address, Floor 2');assert.equal(r.mobileNumber,'0123456789');assert.equal(r.category,'SC');
 const {address,mobileNumber,category,...oldClient}=r;
 await a.api('students','POST',{students:[oldClient,roster.find(s=>s.id===id2)]});
 r=(await a.api('students')).find(s=>s.id===id);assert.equal(r.address,address);assert.equal(r.mobileNumber,mobileNumber);assert.equal(r.category,category);
 await a.api('students/'+id,'PATCH',{...r,mobileNumber:''});r=(await a.api('students')).find(s=>s.id===id);assert.equal(r.mobileNumber,'');
 const backup=await a.api('school-backup');assert.equal(JSON.parse(backup.archive.data.students.find(s=>s.id===id).resultData).category,'SC');
 assert.deepEqual((await a.api('school-restore','POST',backup)).conflicts,[]);
 console.log('PASS optional phone, create/edit/clear, old client field preservation, school isolation, signed backup');
 if(!process.env.CHROME)return;
 const {chromium}=require('playwright-core'),browser=await chromium.launch({executablePath:process.env.CHROME,args:[...(await import('@sparticuz/chromium')).default.args,'--no-sandbox']});
 try{
  const ctx=await browser.newContext({viewport:{width:1280,height:900}});await ctx.route('**/*',r=>r.request().url().startsWith(base)?r.continue():r.abort());
  const p=await ctx.newPage();p.setDefaultTimeout(10000);p.on('dialog',d=>d.accept());const errors=[];p.on('pageerror',e=>errors.push(e.message));
  await p.goto(base);await p.fill('#loginEmail',a.email);await p.fill('#loginPassword',a.pass);await p.click('#loginForm button[type=submit]');await p.waitForSelector('#newStudent');
  await p.click('#newStudent');assert(!(await p.locator('#dbMobileNumber').evaluate(e=>e.required)));
  const categories=await p.locator('#dbCategory option').evaluateAll(rows=>rows.map(r=>r.value));for(const v of ['General','OBC','SC','ST','EWS','Other'])assert(categories.includes(v));
  await p.selectOption('#dbClass','LKG');await p.fill('#dbStudentName','New Contact QA');await p.fill('#dbFatherName','Parent A');await p.fill('#dbMotherName','Parent B');await p.fill('#dbDob','01-01-2021');await p.fill('#dbAdmissionDate',require('../school-data').todayInIndia());
  await p.fill('#dbAddress','One line, New Road');await p.selectOption('#dbCategory','EWS');
  await p.click('#addStudentForm [type=submit]');await p.waitForSelector('#studentDialog',{state:'hidden'});
  let newContact=(await a.api('students')).find(s=>s.studentName==='New Contact QA');assert.equal(newContact.address,'One line, New Road');assert.equal(newContact.mobileNumber,'');assert.equal(newContact.category,'EWS');
  await p.locator('#dbTableBody tr').filter({hasText:'New Contact QA'}).locator('.edit-student-btn').click();
  assert.equal(await p.locator('#dbAddress').inputValue(),'One line, New Road');assert.equal(await p.locator('#dbCategory').inputValue(),'EWS');assert.equal(await p.locator('#dbMobileNumber').inputValue(),'');
  await p.fill('#dbAddress','Changed Road');await p.fill('#dbMobileNumber','+91 98765 40000');await p.selectOption('#dbCategory','ST');
  await p.click('#addStudentForm [type=submit]');await p.waitForSelector('#studentDialog',{state:'hidden'});
  newContact=(await a.api('students')).find(s=>s.studentName==='New Contact QA');assert.equal(newContact.mobileNumber,'+91 98765 40000');assert.equal(newContact.category,'ST');assert.equal(newContact.address,'Changed Road');
  await p.locator('#dbTableBody tr').filter({hasText:'New Contact QA'}).locator('.edit-student-btn').click();
  assert.equal(await p.locator('#dbMobileNumber').inputValue(),'+91 98765 40000');assert.equal(await p.locator('#dbCategory').inputValue(),'ST');await p.setViewportSize({width:390,height:844});assert(await p.isVisible('#dbMobileNumber'));assert(await p.isVisible('#dbCategory'));assert(await p.locator('#studentDialog').evaluate(e=>e.getBoundingClientRect().width<=window.innerWidth));
  await p.fill('#dbMobileNumber','');await p.click('#addStudentForm [type=submit]');await p.waitForSelector('#studentDialog',{state:'hidden'});
  assert.equal((await a.api('students')).find(s=>s.studentName==='New Contact QA').mobileNumber,'');assert.deepEqual(errors,[]);
  console.log('PASS browser add/edit/reopen and clear optional mobile, address/category and mobile viewport');
 }finally{await browser.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
