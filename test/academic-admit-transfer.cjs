'use strict';
const assert=require('node:assert/strict'),{randomUUID}=require('node:crypto'),school=require('../school-data');
assert.equal(process.env.RF_DISPOSABLE,'yes');assert.equal(new URL(process.env.DATABASE_URL).hostname,'127.0.0.1');
const origin='http://127.0.0.1:'+(process.env.PORT||5091)+'/',email=randomUUID()+'@example.invalid',pass=randomUUID(),sid=randomUUID();let token='';
async function api(path,method='GET',body,status){const r=await fetch(origin+'api/'+path,{method,headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},body:JSON.stringify(body)});const data=await r.json();assert(status?r.status===status:r.ok,path+' '+r.status+' '+JSON.stringify(data));return data;}
(async()=>{
 await api('auth/signup','POST',{email,pass,inviteCode:process.env.SIGNUP_CODE});token=(await api('auth/login','POST',{email,pass})).token;
 const today=school.todayInIndia(),base={id:sid,studentName:'Alpha QA',classSection:'5TH',newAdmission:false,dob:'2015-01-01',fatherName:'Father QA',admitCardNo:'ALPHA'};
 await api('students','POST',{students:[base,{...base,id:randomUUID(),studentName:'Beta QA',admitCardNo:'BETA'}]});
 const {chromium}=require('playwright-core'),browser=await chromium.launch({executablePath:process.env.CHROME,args:[...(await import('@sparticuz/chromium')).default.args,'--no-sandbox']});
 try{
 const ctx=await browser.newContext({viewport:{width:1366,height:900}});await ctx.route('**/*',r=>r.request().url().startsWith(origin)?r.continue():r.abort());
 const p=await ctx.newPage();p.setDefaultTimeout(15000);const notices=[];p.on('dialog',d=>{notices.push(d.message());d.accept().catch(()=>{});});
 await p.goto(origin);await p.fill('#loginEmail',email);await p.fill('#loginPassword',pass);await p.click('#loginForm [type=submit]');await p.locator('.edit-student-btn[data-id="'+sid+'"]').waitFor();
 await p.click('#navShowAdmitCardBtn');await p.selectOption('#admitClassSelect','5TH');await p.selectOption('#admitStudentSelect',sid);await p.click('#generateAdmitCardBtn');
 await p.fill('#acExam','Identity Test');await p.locator('#acDateRows input[placeholder*=Subject]').first().fill('Math');await p.locator('#acDateRows input[type=date]').first().fill(today);await p.click('#acSave');await p.waitForSelector('#admitCardSetupModal',{state:'detached'});
 const original=(await api('school-records')).payload.cards[0];assert.equal(original.admitCardNo,'ALPHA');
 await p.click('#generateAdmitCardBtn');await p.fill('#acNumber','BETA');notices.length=0;
 await p.click('#acSave');await p.waitForTimeout(2000);
 let saved=(await api('school-records')).payload.cards||[];
 console.log('DUPLICATE NUMBER',saved.map(c=>[c.name,c.admitCardNo]),notices);
 assert.deepEqual(saved,[original]);assert(notices.some(s=>s.includes('already assigned')));assert(!notices.some(s=>s.includes('Admit card saved')));assert.equal((await api('students')).find(s=>s.id===sid).admitCardNo,'ALPHA');await p.fill('#acNumber','ALPHA-NEW');await p.click('#acSave');await p.waitForSelector('#admitCardSetupModal',{state:'detached'});saved=(await api('school-records')).payload.cards;assert.equal(saved.length,1);assert.equal(saved[0].admitCardNo,'ALPHA-NEW');assert.equal((await api('students')).find(s=>s.id===sid).admitCardNo,'ALPHA-NEW');
 const corrected=saved[0];
 const distinct={...original,id:'historical-'+randomUUID(),examName:'Previous Examination'};
 const anotherSession={...original,id:'another-session-'+randomUUID(),session:'2025-2026'};
 const legacy={...corrected,id:'legacy-'+randomUUID()};delete legacy.studentId;
 const legacyOther={...legacy,id:'legacy-other-'+randomUUID(),name:'Another Legacy Pupil'};
 const oldFile={type:'result-forge-admit-backup',templates:{},savedAdmitCards:[original,distinct,anotherSession,legacy,legacyOther]};
 async function upload(){
  await p.evaluate(()=>openResultForgeTransfer('admit'));await p.selectOption('#rfTransferFormat','json');
  await p.setInputFiles('#rfTransferFile',{name:'old-admit-backup.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify(oldFile))});
  await p.click('#rfTransferImport');await require('./transfer-review.cjs').confirmTransferReview(p,'admit');await p.waitForSelector('#rfTransferModal',{state:'hidden'});
  return (await api('school-records')).payload.cards;
 }
 const imported=await upload();console.log('OLDER ADMIT IMPORT',imported.map(c=>[c.examName,c.admitCardNo]));
 assert.equal(imported.length,4);assert(imported.some(c=>c.id===corrected.id&&c.admitCardNo==='ALPHA-NEW'));assert(imported.some(c=>c.id===distinct.id));assert(imported.some(c=>c.id===anotherSession.id));assert(imported.some(c=>c.id===legacyOther.id));assert(!imported.some(c=>[original.id,legacy.id].includes(c.id)));assert.deepEqual(await upload(),imported);

 }finally{await browser.close();}
 const tc={studentId:sid,school:'QA School',name:'Alpha QA',lastClass:'5TH',reason:'Transfer',left:today,issued:today,dob:'2016-01-01'};
 await api('transfer-certificates','POST',tc,400);const valid=await api('transfer-certificates','POST',{...tc,dob:''});assert.equal(valid.certificate.dob,'2015-01-01');
 console.log('PASS academic document identity checks');
})().catch(e=>{console.error(e);process.exitCode=1;});
