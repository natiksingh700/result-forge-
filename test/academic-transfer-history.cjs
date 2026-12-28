'use strict';
const assert=require('node:assert/strict'),{randomUUID}=require('node:crypto'),school=require('../school-data');
assert.equal(process.env.RF_DISPOSABLE,'yes');assert.equal(new URL(process.env.DATABASE_URL).hostname,'127.0.0.1');
const origin='http://127.0.0.1:'+(process.env.PORT||5091)+'/',email=randomUUID()+'@example.invalid',pass=randomUUID(),sid=randomUUID();let token='';
async function api(path,method='GET',body,status){const r=await fetch(origin+'api/'+path,{method,headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},body:JSON.stringify(body)});const data=await r.json();assert(status?r.status===status:r.ok,path+' '+r.status+' '+JSON.stringify(data));return data;}
(async()=>{
 await api('auth/signup','POST',{email,pass,inviteCode:process.env.SIGNUP_CODE});token=(await api('auth/login','POST',{email,pass})).token;
 const year=school.currentAcademicYear(),today=school.todayInIndia();
 const base={id:sid,studentName:'Transfer QA',classSection:'5TH',newAdmission:true,admissionDate:today,fatherName:'Father QA',motherName:'Mother QA',admitCardNo:'TRQA-1',dob:'2015-01-01'};
 const result=(examName,mark)=>({examName,sessionYear:year,termName:'Term - 1',classSection:'5TH',subjectsData:'Math:'+mark});
 const old=result('First Exam',70),newer=result('Second Exam',95),extra=result('Older Archived Exam',60);
 await api('students','POST',{students:[{...base,...old,savedResults:{first:old}}]});
 const oldFile=(await api('students'))[0];oldFile.savedResults.extra=extra;
 await api('students','POST',{students:[{...base,...newer,savedResults:{first:{...old,subjectsData:'Math:75'},second:newer}}]});
 const {chromium}=require('playwright-core'),browser=await chromium.launch({executablePath:process.env.CHROME,args:[...(await import('@sparticuz/chromium')).default.args,'--no-sandbox']});
 try{
  const ctx=await browser.newContext({viewport:{width:1366,height:900}});await ctx.route('**/*',r=>r.request().url().startsWith(origin)?r.continue():r.request().url().includes('xlsx.full')?r.fulfill({path:process.env.SHEETJS,contentType:'application/javascript'}):r.abort());
  const p=await ctx.newPage();p.setDefaultTimeout(15000);p.on('dialog',d=>d.accept().catch(()=>{}));
  await p.goto(origin);await p.fill('#loginEmail',email);await p.fill('#loginPassword',pass);await p.click('#loginForm [type=submit]');await p.locator('.edit-student-btn[data-id="'+sid+'"]').waitFor();
  await p.evaluate(()=>openResultForgeTransfer('students'));await p.selectOption('#rfTransferFormat','json');
  await p.setInputFiles('#rfTransferFile',{name:'old-student-backup.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify({type:'result-forge-student-backup',students:[oldFile]}))});
  await p.click('#rfTransferImport');await require('./transfer-review.cjs').confirmTransferReview(p,'students');await p.waitForSelector('#rfTransferModal',{state:'hidden'});
  const stored=(await api('students'))[0];
  console.log('AFTER OLD TRANSFER',stored.examName,stored.subjectsData,Object.values(stored.savedResults||{}).map(x=>[x.examName,x.subjectsData]));
  assert.equal(stored.examName,'Second Exam');assert.equal(stored.grandTotal,95);
  assert(Object.values(stored.savedResults).some(x=>x.examName==='First Exam'&&x.grandTotal===75));
  assert(Object.values(stored.savedResults).some(x=>x.examName==='Older Archived Exam'&&x.grandTotal===60));
  // Replay a typed XLSX export of the same older record: no duplicate exam or
  // loss of the existing corrected/latest result.
  const XLSX=require('xlsx'),wb=XLSX.utils.book_new();
  const flat=Object.fromEntries([['rfFormat','student-v2'],...Object.entries(oldFile).map(([k,v])=>[k,typeof v==='object'?JSON.stringify(v):v])]);
  XLSX.utils.book_append_sheet(wb,XLSX.utils.json_to_sheet([flat]),'Students');
  await p.evaluate(()=>openResultForgeTransfer('students'));await p.selectOption('#rfTransferFormat','xlsx');
  await p.setInputFiles('#rfTransferFile',{name:'old-student-backup.xlsx',mimeType:'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',buffer:Buffer.from(XLSX.write(wb,{type:'buffer',bookType:'xlsx'}))});
  await p.click('#rfTransferImport');await require('./transfer-review.cjs').confirmTransferReview(p,'students');await p.waitForSelector('#rfTransferModal',{state:'hidden'});
  const replay=(await api('students'))[0];assert.equal(replay.examName,'Second Exam');assert.equal(Object.values(replay.savedResults).length,3);
  console.log('PASS stale student JSON/XLSX transfer merges distinct historical exams, preserves conflicting live records and is replay-safe');
 }finally{await browser.close();}
 const before=new Date(Date.parse(today)-86400000).toISOString().slice(0,10);
 const tc=await fetch(origin+'api/transfer-certificates',{method:'POST',headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},body:JSON.stringify({studentId:sid,school:'QA School',name:'Transfer QA',lastClass:'5TH',reason:'Test',left:before,issued:today})});
 assert.equal(tc.status,400);
 await api('transfer-certificates','POST',{studentId:sid,school:'QA School',name:'Transfer QA',lastClass:'5TH',reason:'Test',joined:before,left:today,issued:today},400);
 const certificate=await api('transfer-certificates','POST',{studentId:sid,school:'QA School',name:'Transfer QA',lastClass:'5TH',reason:'Test',left:today,issued:today});
 assert.equal(certificate.certificate.joined,today);assert.equal(certificate.certificate.dob,'2015-01-01');
 console.log('PASS pre-admission TC and contradictory entered admission date rejected; valid certificate snapshots known admission and birth');
})().catch(e=>{console.error(e);process.exitCode=1;});
