'use strict';
const assert=require('node:assert/strict'),{randomUUID}=require('node:crypto'),{chromium}=require('playwright-core');
assert.equal(process.env.RF_DISPOSABLE,'yes');assert.equal(new URL(process.env.DATABASE_URL).hostname,'127.0.0.1');
const base='http://127.0.0.1:'+(process.env.PORT||5091)+'/',email=randomUUID()+'@example.invalid',pass=randomUUID(),blank=randomUUID(),known=randomUUID();let token='';
async function api(path,method='GET',body){const r=await fetch(base+'api/'+path,{method,headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},body:body===undefined?undefined:JSON.stringify(body)});const j=await r.json();assert(r.ok,path+' '+r.status+' '+JSON.stringify(j));return j;}
(async()=>{
 await api('auth/signup','POST',{email,pass,inviteCode:process.env.SIGNUP_CODE});token=(await api('auth/login','POST',{email,pass})).token;
 await api('school-records','PUT',{version:0,payload:{classes:['PG','5TH','12TH'],cards:[],templates:{},fees:{}}});
 await api('students','POST',{students:[{id:blank,studentName:'Blank DOB QA',classSection:'5TH',fatherName:'Father A',motherName:'Mother A',usesTransport:false,newAdmission:false},{id:known,studentName:'Known DOB QA',classSection:'5TH',fatherName:'Father B',motherName:'Mother B',dob:'01-01-2015',usesTransport:false,newAdmission:false}]});
 const browser=await chromium.launch({executablePath:process.env.CHROME,args:[...(await import('@sparticuz/chromium')).default.args,'--no-sandbox']});
 try{
  const ctx=await browser.newContext({viewport:{width:390,height:844},isMobile:true,hasTouch:true,userAgent:'Mozilla/5.0 (Linux; Android 15) AppleWebKit/537.36 Chrome/131.0 Mobile Safari/537.36 ResultForgeAndroid/1.0.3'});await ctx.route('**/*',r=>r.request().url().startsWith(base)?r.continue():r.abort());const p=await ctx.newPage();p.setDefaultTimeout(15000);p.on('dialog',d=>d.accept());const errors=[];p.on('pageerror',e=>errors.push(e.message));
  await p.goto(base);await p.fill('#loginEmail',email);await p.fill('#loginPassword',pass);await p.click('#loginForm button[type=submit]');await p.waitForSelector('#rfAppHub');await p.getByText('Got it',{exact:true}).click({timeout:2000}).catch(()=>{});
  // Open Student Database through the accessible mobile navigation.
  await p.locator('#rfAppToolSearch').fill('student database');await p.locator('#rfAppToolResults [data-rf-route=tabManageBtn]').click();await p.waitForSelector('#dbTableBody .edit-student-btn');
  const edit=async id=>{await p.locator('.edit-student-btn[data-id="'+id+'"]').click();await p.waitForSelector('#studentDialog[open]');assert.equal(await p.locator('#dbDob').evaluate(e=>e.required),false);assert.match(await p.locator('label[for=dbDob]').innerText(),/optional/);};
  const save=async(id)=>{const response=p.waitForResponse(r=>r.request().method()==='PATCH'&&r.url().endsWith('/students/'+id));await p.click('#addStudentForm button[type=submit]');assert((await response).ok());await p.waitForSelector('#studentDialog',{state:'hidden'});};
  await edit(blank);assert.equal(await p.inputValue('#dbDob'),'');await p.fill('#dbAddress','Address without DOB');await save(blank);let rows=await api('students');assert.equal(rows.find(x=>x.id===blank).address,'Address without DOB');assert(!rows.find(x=>x.id===blank).dob);
  await edit(known);assert.equal(await p.inputValue('#dbDob'),'01-01-2015');await p.fill('#dbAddress','Address with DOB');await save(known);rows=await api('students');assert.equal(rows.find(x=>x.id===known).dob,'01-01-2015');
  await edit(blank);await p.fill('#dbDob','31-02-2020');let invalid=0;p.on('dialog',d=>{if(d.message().includes('valid date of birth'))invalid++;});await p.click('#addStudentForm button[type=submit]');assert(await p.locator('#studentDialog').isVisible());assert.equal(invalid,1);await p.fill('#dbDob','01-02-2015');await save(blank);assert.equal((await api('students')).find(x=>x.id===blank).dob,'01-02-2015');

  await p.click('#newStudent');assert.equal(await p.locator('#dbDob').evaluate(e=>e.required),false);assert.match(await p.locator('label[for=dbDob]').innerText(),/optional/);
  await p.selectOption('#dbClass','PG');await p.fill('#dbStudentName','New admission blank DOB QA');await p.fill('#dbFatherName','Parent C');await p.fill('#dbMotherName','Parent D');await p.selectOption('#dbAdmissionStatus','new');await p.fill('#dbAdmissionDate',require('../school-data').todayInIndia());
  await p.fill('#dbDob','31-02-2020');await p.click('#addStudentForm button[type=submit]');assert(await p.locator('#studentDialog').isVisible());
  await p.fill('#dbDob','');await p.click('#addStudentForm button[type=submit]');await p.waitForSelector('#studentDialog',{state:'hidden'});
  rows=await api('students');const newStudent=rows.find(x=>x.studentName==='New admission blank DOB QA');assert(newStudent);assert(!newStudent.dob);assert.equal(newStudent.classSection,'PG');
  await p.setViewportSize({width:1280,height:900});await p.click('#newStudent');assert.equal(await p.locator('#dbDob').evaluate(e=>e.required),false);
  await p.selectOption('#dbClass','12TH');await p.fill('#dbStudentName','Continuing blank DOB QA');await p.fill('#dbFatherName','Parent E');await p.fill('#dbMotherName','Parent F');await p.selectOption('#dbAdmissionStatus','continuing');await p.click('#addStudentForm button[type=submit]');await p.waitForSelector('#studentDialog',{state:'hidden'});
  rows=await api('students');const continuing=rows.find(x=>x.studentName==='Continuing blank DOB QA');assert(continuing);assert(!continuing.dob);assert.equal(continuing.classSection,'12TH');assert.equal(rows.find(x=>x.id===known).dob,'01-01-2015');assert.deepEqual(errors,[]);
  console.log('PASS Add and Edit Student: optional DOB for new PG and continuing 12TH, invalid DOB rejected, existing DOB preserved, mobile and wide viewport');

 }finally{await browser.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
