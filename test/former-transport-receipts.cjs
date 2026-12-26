'use strict';
const assert=require('node:assert/strict'),{randomUUID}=require('node:crypto'),s=require('../school-data'),academic=require('../academic-session');
assert.equal(process.env.RF_DISPOSABLE,'yes');
const base='http://127.0.0.1:'+(process.env.PORT||5091)+'/',today=s.todayInIndia(),y=academic.yearForDate(),year=y+'-'+(y+1),prior=(y-1)+'-'+y;
(async()=>{let token='';const email=randomUUID()+'@example.invalid',pass=randomUUID(),former=randomUUID(),active=randomUUID(),never=randomUUID();
 async function api(path,method='GET',body,status){const r=await fetch(base+'api/'+path,{method,headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},body:JSON.stringify(body)});const j=await r.json();assert(status?r.status===status:r.ok,[path,r.status,j.error].join(' '));return j;}
 await api('auth/signup','POST',{email,pass,inviteCode:process.env.SIGNUP_CODE});token=(await api('auth/login','POST',{email,pass})).token;
 const pupil={id:former,studentName:'Former Route QA',classSection:'5TH',newAdmission:false,address:'North',usesTransport:true};
 await api('students','POST',{students:[pupil,{id:active,studentName:'Current Route QA',classSection:'5TH',newAdmission:false,address:'North',usesTransport:true},{id:never,studentName:'Never Route QA',classSection:'5TH',newAdmission:false,address:'South',usesTransport:false}]});
 const pay=(amount,academicYear)=>({paymentDate:today,paymentTime:'00:00',amount,academicYear,paymentMode:'Cash',requestId:randomUUID()});
 await api('transport-ledger/'+former+'/payments','POST',pay(800,prior));
 await api('transport-ledger/route-fee','PUT',{routeKey:'North',year:y,basis:'monthly',rate:800,months:12});
 await api('students/'+former,'PATCH',{...pupil,usesTransport:false});
 let picker=(await api('fee-ledger/student-picker')).students;
 assert.equal(picker.find(x=>x.id===former).usesTransport,false);assert(picker.find(x=>x.id===former).transportHistoryYears.includes(y-1));
 assert.equal(picker.find(x=>x.id===active).usesTransport,true);assert.deepEqual(picker.find(x=>x.id===never).transportHistoryYears,[]);
 await api('transport-ledger/'+former+'/payments','POST',pay(50,(y-2)+'-'+(y-1)),400);
 await api('transport-ledger/'+never+'/payments','POST',pay(50,prior),404);
 console.log('PASS school-scoped picker history and inactive student cannot create unrecorded transport year');
 const {chromium}=require('playwright-core'),browser=await chromium.launch({executablePath:process.env.CHROME,args:[...(await import('@sparticuz/chromium')).default.args,'--no-sandbox']});
 try{const ctx=await browser.newContext({viewport:{width:1366,height:900}});await ctx.route('**/*',r=>r.request().url().startsWith(base)?r.continue():r.abort());const p=await ctx.newPage();p.setDefaultTimeout(15000);p.on('dialog',d=>d.accept().catch(()=>{}));await p.goto(base);await p.fill('#loginEmail',email);await p.fill('#loginPassword',pass);await p.click('#loginForm [type=submit]');await p.waitForSelector('#newStudent');await p.click('#navAccountSectionBtn');await p.click('#navShowReportBtn');await p.click('#reportAdd');await p.selectOption('#reportPartyType','student');await p.waitForFunction(()=>reportStudent.options.length===4);await p.selectOption('#reportFeeType','transport');await p.waitForFunction(()=>reportStudent.options.length===3);assert((await p.locator('#reportStudent option').allTextContents()).some(t=>t.includes('Former Route QA')&&t.includes('Past transport')));assert(!(await p.locator('#reportStudent option').allTextContents()).some(t=>t.includes('Never Route QA')));
 await p.selectOption('#reportStudent',former);await p.fill('[name=feeAllocationStart]',String(y-1));await p.fill('#reportForm [name=amount]','200');await p.fill('#reportForm [name=date]',today);await p.fill('#reportForm [name=time]','00:00');await p.click('#reportForm [type=submit]');await p.waitForSelector('#reportDialog',{state:'hidden'});
 const ledger=await api('transport-ledger/'+former);assert.equal(ledger.payments.filter(p=>p.academic_year===prior).reduce((n,p)=>n+Number(p.amount),0),1000);const report=await api('money-report');assert.equal(report.entries.filter(x=>x.purpose==='Transportation fee').reduce((n,p)=>n+Number(p.amount),0),1000);
 console.log('PASS browser former-student selector, actual receipt date with previous transport session, prior fee history and cash counted once');
 }finally{await browser.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
