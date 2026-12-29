'use strict';
const assert=require('node:assert/strict'),{randomUUID}=require('node:crypto'),{chromium}=require('playwright-core');
assert.equal(process.env.RF_DISPOSABLE,'yes');assert.equal(new URL(process.env.DATABASE_URL).hostname,'127.0.0.1');
const base='http://127.0.0.1:'+(process.env.PORT||5091)+'/',email=randomUUID()+'@example.invalid',pass=randomUUID(),blank=randomUUID(),known=randomUUID();let token='';
async function api(path,method='GET',body){const r=await fetch(base+'api/'+path,{method,headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},body:body===undefined?undefined:JSON.stringify(body)});const j=await r.json();assert(r.ok,path+' '+r.status+' '+JSON.stringify(j));return j;}
(async()=>{
 await api('auth/signup','POST',{email,pass,inviteCode:process.env.SIGNUP_CODE});token=(await api('auth/login','POST',{email,pass})).token;
 await api('students','POST',{students:[{id:blank,studentName:'Blank DOB QA',classSection:'5TH',fatherName:'Father A',motherName:'Mother A',usesTransport:false,newAdmission:false},{id:known,studentName:'Known DOB QA',classSection:'5TH',fatherName:'Father B',motherName:'Mother B',dob:'01-01-2015',usesTransport:false,newAdmission:false}]});
 const browser=await chromium.launch({executablePath:process.env.CHROME,args:[...(await import('@sparticuz/chromium')).default.args,'--no-sandbox']});
 try{
  const ctx=await browser.newContext({viewport:{width:390,height:844},isMobile:true,hasTouch:true,userAgent:'Mozilla/5.0 (Linux; Android 15) AppleWebKit/537.36 Chrome/131.0 Mobile Safari/537.36 ResultForgeAndroid/1.0.2'});await ctx.route('**/*',r=>r.request().url().startsWith(base)?r.continue():r.abort());const p=await ctx.newPage();p.setDefaultTimeout(15000);p.on('dialog',d=>d.accept());const errors=[];p.on('pageerror',e=>errors.push(e.message));
  await p.goto(base);await p.fill('#loginEmail',email);await p.fill('#loginPassword',pass);await p.click('#loginForm button[type=submit]');await p.waitForSelector('#rfAppHub');await p.getByText('Got it',{exact:true}).click({timeout:2000}).catch(()=>{});
  // Open Student Database through the accessible mobile navigation.
  await p.locator('#rfAppToolSearch').fill('student database');await p.locator('#rfAppToolResults [data-rf-route=tabManageBtn]').click();await p.waitForSelector('#dbTableBody .edit-student-btn');
  const edit=async id=>{await p.locator('.edit-student-btn[data-id="'+id+'"]').click();await p.waitForSelector('#studentDialog[open]');assert.equal(await p.locator('#dbDob').evaluate(e=>e.required),false);assert.match(await p.locator('label[for=dbDob]').innerText(),/optional/);};
  const save=async(id)=>{const response=p.waitForResponse(r=>r.request().method()==='PATCH'&&r.url().endsWith('/students/'+id));await p.click('#addStudentForm button[type=submit]');assert((await response).ok());await p.waitForSelector('#studentDialog',{state:'hidden'});};
  await edit(blank);assert.equal(await p.inputValue('#dbDob'),'');await p.fill('#dbAddress','Address without DOB');await save(blank);let rows=await api('students');assert.equal(rows.find(x=>x.id===blank).address,'Address without DOB');assert(!rows.find(x=>x.id===blank).dob);
  await edit(known);assert.equal(await p.inputValue('#dbDob'),'01-01-2015');await p.fill('#dbAddress','Address with DOB');await save(known);rows=await api('students');assert.equal(rows.find(x=>x.id===known).dob,'01-01-2015');
  await edit(blank);await p.fill('#dbDob','31-02-2020');let invalid=0;p.on('dialog',d=>{if(d.message().includes('valid date of birth'))invalid++;});await p.click('#addStudentForm button[type=submit]');assert(await p.locator('#studentDialog').isVisible());assert.equal(invalid,1);await p.fill('#dbDob','01-02-2015');await save(blank);assert.equal((await api('students')).find(x=>x.id===blank).dob,'01-02-2015');
  await p.click('#newStudent');assert.equal(await p.locator('#dbDob').evaluate(e=>e.required),true);assert(!/optional/.test(await p.locator('label[for=dbDob]').innerText()));await p.click('#cancelStudentEdit');assert.deepEqual(errors,[]);
  console.log('PASS real mobile Edit Student missing DOB, existing DOB preserved, date validation intact, new student requirement unchanged');
 }finally{await browser.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
