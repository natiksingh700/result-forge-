'use strict';
const assert=require('node:assert/strict'),{randomUUID}=require('node:crypto'),school=require('../school-data'),{chromium}=require('playwright-core');
assert.equal(process.env.RF_DISPOSABLE,'yes');
assert.equal(new URL(process.env.DATABASE_URL).hostname,'127.0.0.1');
const base='http://127.0.0.1:'+(process.env.PORT||5091)+'/',today=school.todayInIndia(),ay=school.currentAcademicYear(),year=+ay.slice(0,4),month=today.slice(5,7);
async function account(){
 const email=randomUUID()+'@example.invalid',pass=randomUUID();let token='';
 async function api(path,method='GET',body,expected,auth=token){const r=await fetch(base+'api/'+path,{method,headers:{Authorization:'Bearer '+auth,'Content-Type':'application/json'},body:body===undefined?undefined:JSON.stringify(body)});const j=await r.json();assert(expected?r.status===expected:r.ok,path+' '+r.status+' '+JSON.stringify(j));return j;}
 await api('auth/signup','POST',{email,pass,inviteCode:process.env.SIGNUP_CODE});token=(await api('auth/login','POST',{email,pass})).token;
 return {api,email,pass};
}
(async()=>{
 const a=await account(),b=await account(),id=randomUUID(),pay=(amount,extra={})=>({academicYear:ay,paymentDate:today,paymentTime:'00:00',amount,paymentMode:'Cash',requestId:randomUUID(),...extra});
 const api=a.api;
 await api('students','POST',{students:[{id,studentName:'Integrated Fee QA',fatherName:'Parent',motherName:'Parent Two',classSection:'LKG',newAdmission:false,usesTransport:true,address:'North',feeAmount:12000}]});
 await api('transport-ledger/route-fee','PUT',{routeKey:'North',year,basis:'annual',rate:8000,months:12,autoOpening:true});
 const summary=async()=>{const r=await api('fee-ledger/overview?year='+year);return {row:r.students.find(s=>s.id===id),entries:r.entries.filter(x=>x.student_id===id),reversals:r.reversals.filter(x=>x.student_id===id)};};
 let s=await summary();assert.deepEqual([s.row.opening,s.row.transport,s.row.gross,s.row.paid,s.row.remaining],[12000,8000,20000,0,20000]);
 for(const ledger of ['fee-ledger','transport-ledger'])await api(ledger+'/'+id+'/discounts/'+ay+'/'+month,'PUT',{amount:1000,category:'General',reason:'QA approved waiver'});
 s=await summary();assert.deepEqual([s.row.discount,s.row.net,s.row.paid,s.row.remaining],[2000,18000,0,18000]);
 const payload=pay(5000),first=await api('fee-ledger/'+id+'/payments','POST',payload),firstId=first.payment.id;
 const retried=await api('fee-ledger/'+id+'/payments','POST',payload);assert.equal(retried.payment.id,firstId);
 const combined=await api('fee-ledger/'+id+'/combined/payments','POST',pay(2000,{transportAmount:1000}));
 assert.equal(Number(combined.payment.amount)+Number(combined.transport.amount),2000);
 s=await summary();assert.deepEqual([s.row.paid,s.row.remaining,s.row.count],[7000,11000,3]);assert.equal(s.entries.reduce((n,r)=>n+Number(r.amount),0),7000);
 const cred=await api('portal-admin/credential','POST',{role:'student',memberId:id,action:'issue'});
 const member=await api('portal/login','POST',{role:'student',studentName:'Integrated Fee QA',fatherName:'Parent',password:cred.password},undefined,'');
 const pupil=async()=>api('portal/fees','GET',undefined,undefined,member.token);
 let m=await pupil();assert.equal(m.regularFees.find(y=>y.academic_year===ay).paid,6000);
 const transport=m.transportMonths.find(y=>y.academic_year===ay);assert.equal(transport.months.reduce((n,x)=>n+x.paid,0),1000);
 await api('fee-ledger/'+id+'/payments/'+firstId+'/mode','PUT',{paymentMode:'UPI'});
 s=await summary();assert.equal(s.row.paid,7000);assert.equal(s.entries.filter(x=>x.mode==='UPI').reduce((n,x)=>n+Number(x.amount),0),5000);
 const c=await api('money-report?from='+today+'&to='+today);assert.equal(c.entries.filter(x=>x.studentId===id).reduce((n,x)=>n+Number(x.amount),0),7000);
 await api('fee-ledger/'+id+'/payments/'+firstId,'DELETE',{},400);
 await api('fee-ledger/'+id+'/payments/'+firstId,'DELETE',{reason:'QA receipt reversal',state:'REFUNDED'});
 s=await summary();assert.deepEqual([s.row.paid,s.row.remaining,s.row.count],[2000,16000,2]);assert.equal(s.reversals.length,1);assert.equal(s.reversals[0].state,'REFUNDED');
 assert.equal((await api('money-report?from='+today+'&to='+today)).entries.filter(x=>x.studentId===id).reduce((n,x)=>n+Number(x.amount),0),2000);
 m=await pupil();assert.equal(m.regularFees.find(y=>y.academic_year===ay).paid,1000);
 const foreign=await b.api('fee-ledger/overview?year='+year);assert(!foreign.students.some(v=>v.id===id));
 await b.api('fee-ledger/'+id+'/payments','POST',payload,404);
 console.log('PASS live database model: combined ₹20,000 gross, ₹2,000 discounts, actual ₹7,000 collected, idempotent double submission, exact mode totals, ₹5,000 reversal, report and pupil synchronization, school isolation.');
 if(process.env.CHROME){
  const browser=await chromium.launch({executablePath:process.env.CHROME,args:[...(await import('@sparticuz/chromium')).default.args,'--no-sandbox']});
  try{
   const p=await browser.newPage({viewport:{width:1280,height:900}});p.setDefaultTimeout(15000);
   await p.route('**/*',r=>r.request().url().startsWith(base)?r.continue():r.request().url().includes('xlsx.full')&&process.env.SHEETJS?r.fulfill({path:process.env.SHEETJS,contentType:'application/javascript'}):r.abort());
   const errors=[];p.on('pageerror',e=>errors.push(e.message));p.on('dialog',d=>d.accept());
   await p.goto(base);await p.fill('#loginEmail',a.email);await p.fill('#loginPassword',a.pass);await p.click('#loginForm [type=submit]');await p.waitForSelector('#newStudent');await p.click('#navFeeSectionBtn');await p.click('#navShowFeeManagerBtn');
   await p.waitForFunction(()=>document.querySelector('.rf-books [data-summary]')?.textContent.includes('₹2,000'));
   const cards=await p.locator('.rf-books [data-summary]').innerText();assert(cards.includes('₹16,000'));assert(cards.includes('₹18,000'));assert.deepEqual(errors,[]);
   console.log('PASS actual admin dashboard displays synchronized totals after reversal.');
  }finally{await browser.close();}
 }
})().catch(e=>{console.error(e);process.exitCode=1;});
