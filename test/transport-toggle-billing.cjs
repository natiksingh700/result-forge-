'use strict';
const assert=require('node:assert/strict'),{randomUUID}=require('node:crypto'),academic=require('../academic-session'),billing=require('../transport-billing');
assert.equal(process.env.RF_DISPOSABLE,'yes');const base='http://127.0.0.1:'+(process.env.PORT||5091)+'/',year=academic.yearForDate(),date=billing.indiaDay(),month=billing.effectiveMonth();
async function account(){const email=randomUUID()+'@example.invalid',pass=randomUUID();let token='';
 async function api(path,method='GET',body,status){const r=await fetch(base+'api/'+path,{method,headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},body:JSON.stringify(body)});const j=await r.json();assert(status?r.status===status:r.ok,[path,r.status,j.error].join(' '));return j;}
 await api('auth/signup','POST',{email,pass,inviteCode:process.env.SIGNUP_CODE});token=(await api('auth/login','POST',{email,pass})).token;return{api,email,pass};}
(async()=>{
 const a=await account(),b=await account(),id=randomUUID(),other=randomUUID(),third=randomUUID(),fresh=randomUUID(),legacy=randomUUID();
 const student={id,studentName:'Monthly Transfer QA',classSection:'5TH',admitCardNo:'MONTH-1',fatherName:'Parent',address:'North Route',usesTransport:true};
 const northPupil={id:other,studentName:'North Student QA',classSection:'6TH',address:'North Route',usesTransport:true};
 const southPupil={id:third,studentName:'South Student QA',classSection:'6TH',address:'South Route',usesTransport:true};
 const freshPupil={id:fresh,studentName:'New Transport QA',classSection:'7TH',address:'South Route',usesTransport:false};
 const legacyPupil={id:legacy,studentName:'Legacy Disabled QA',classSection:'7TH',address:'North Route',usesTransport:true};
 await a.api('students','POST',{students:[student,northPupil,southPupil,freshPupil,legacyPupil]});
 const rate=(key,amount)=>a.api('transport-ledger/route-fee','PUT',{routeKey:key,year,basis:'monthly',rate:amount,months:12});
 await rate('North Route',800);await rate('South Route',900);
 const path='transport-ledger/'+id,reg=()=>a.api('transport-ledger/register');
 const oldMonths=billing.sessionMonths(year).filter(m=>m<month).length,newMonths=12-oldMonths,expected=oldMonths*800+newMonths*900;
 const before=(await reg()).students.find(s=>s.id===id);assert.equal(before.feeAmount,9600);
 const pay=amount=>({paymentDate:date,paymentTime:'00:00',amount,paymentMode:'Cash',requestId:randomUUID()});
 const first=(await a.api(path+'/payments','POST',pay(800))).payment;assert.equal(first.student_snapshot.route,'North Route');
 await a.api('students/'+id,'PATCH',{...student,usesTransport:false});
 let off=await a.api(path),offYear=off.years[0];
 assert.equal(+offYear.annual_fee,oldMonths*800);
 assert.equal(offYear.route_changes.length,1);
 assert.equal(offYear.route_changes[0].to_state.enabled,false);
 assert(offYear.billing_months.filter(m=>m.month>=month).every(m=>m.amount===0&&m.serviceDisabled));
 await a.api('students/'+id,'PATCH',{...student,address:'South Route',usesTransport:false});
 assert.equal((await a.api(path)).years[0].route_changes.length,1);
 await a.api('students/'+id,'PATCH',{...student,address:'South Route',usesTransport:true});
 let ledger=await a.api(path);let y=ledger.years.find(r=>r.academic_year===year+'-'+(year+1));assert.equal(y.annual_fee,expected);assert.equal(y.route_changes.length,2);assert.equal(y.route_changes[0].effective_month,month);
 assert.equal(y.billing_months.filter(m=>m.route==='North Route').length,oldMonths);assert.equal(y.billing_months.filter(m=>m.route==='South Route').length,newMonths);
 // Switching billing basis after a monthly transfer must not erase finalized months.
 const changed=await a.api('transport-ledger/route-fee','PUT',{routeKey:'South Route',year,basis:'annual',rate:10800},409);
 assert.match(changed.error,/Cannot change the billing basis/);
 assert.equal((await reg()).students.find(s=>s.id===id).feeAmount,expected);
 // Editing the old route rate after the transfer must not re-price the transferred child's old months.
 await rate('North Route',1100);assert.equal((await reg()).students.find(s=>s.id===id).feeAmount,expected);
 // The new route rate continues to be editable for its applicable months.
 await rate('South Route',950);const updated=oldMonths*800+newMonths*950;assert.equal((await reg()).students.find(s=>s.id===id).feeAmount,updated);
 assert.equal((await a.api(path)).payments[0].student_snapshot.route,'North Route');
 assert.equal((await b.api('transport-ledger/register')).students.length,0);
 const backup=await a.api('school-backup');assert.equal(backup.archive.data.transport_route_changes.length,2);assert.equal((await a.api('school-restore','POST',backup)).conflicts.length,0);
 // New activation with no prior bill is allowed, without re-pricing months before service starts.
 await a.api('students/'+fresh,'PATCH',{...freshPupil,usesTransport:true,transportStartMonth:month});
 assert.equal((await reg()).students.find(s=>s.id===fresh).feeAmount,newMonths*950);
 // A legacy OFF student whose old bill is known but whose cutoff date never
 // got recorded must not have that saved obligation silently re-priced.
 if(process.env.DATABASE_URL&&new URL(process.env.DATABASE_URL).hostname==='127.0.0.1'&&oldMonths){
  await a.api('students/'+legacy,'PATCH',{...legacyPupil,usesTransport:false});
  const oldBill=(await a.api('transport-ledger/'+legacy)).years[0];
  const {Pool}=require('pg'),pool=new Pool({connectionString:process.env.DATABASE_URL});
  try{await pool.query('DELETE FROM transport_route_changes WHERE user_email=$1 AND student_id=$2',[a.email,legacy]);}finally{await pool.end();}
  const blocked=await a.api('students/'+legacy,'PATCH',{...legacyPupil,address:'South Route',usesTransport:true},409);
  assert.match(blocked.error,/no recorded service-off date/);
  assert.equal(+(await a.api('transport-ledger/'+legacy)).years[0].annual_fee,+oldBill.annual_fee);
  assert.equal((await reg()).students.find(s=>s.id===legacy).historyOnly,true);
 }
 console.log('PASS OFF → move → ON, basis-change rejection, monthly route effective date, old rate frozen, new rate only in applicable months, student balance, original receipt, tenant isolation and signed backup replay');
 if(!process.env.CHROME)return;
 const {chromium}=require('playwright-core'),browser=await chromium.launch({executablePath:process.env.CHROME,args:[...(await import('@sparticuz/chromium')).default.args,'--no-sandbox']});
 try{
  const ctx=await browser.newContext({viewport:{width:1366,height:900}});await ctx.route('**/*',r=>r.request().url().startsWith(base)?r.continue():r.abort());
  const p=await ctx.newPage();p.setDefaultTimeout(12000);p.on('dialog',d=>d.accept());
  await p.goto(base);await p.fill('#loginEmail',a.email);await p.fill('#loginPassword',a.pass);await p.click('#loginForm button[type=submit]');await p.waitForSelector('#newStudent');
  await p.click('#navFeeSectionBtn');await p.click('#navShowTransportBtn');await p.click('[data-transport-route="route:south route"]');
  await p.selectOption('#transportFeeBasis','annual');await p.fill('#transportFeeAmount','10800');await p.click('#saveTransportRate');
  await p.waitForFunction(()=>document.querySelector('#transportRouteStatus').textContent.includes('Cannot change the billing basis'));
  await p.locator('#transportTableBody tr').filter({hasText:'Monthly Transfer QA'}).getByRole('button',{name:'Payment History'}).click();
  await p.waitForSelector('#feeLedgerView [data-year]');await p.click('#feeLedgerView [data-year]');
  await p.waitForSelector('#feeLedgerView [data-month]');assert.equal(await p.locator('#feeLedgerView [data-month]').count(),12);
  assert((await p.locator('#feeLedgerView').innerText()).includes('Transport route change history'));assert((await p.locator('#feeLedgerView').innerText()).includes('Transport off'));
  const oldCard=billing.sessionMonths(year).find(m=>m<month);
  if(oldCard){const text=await p.locator('#feeLedgerView [data-month="'+oldCard.slice(5)+'"]').innerText();assert(text.includes('Monthly fee')&&text.includes('₹800')&&text.includes('Billed route: North Route'),text);}
  const newCard=billing.sessionMonths(year).find(m=>m>=month);
  if(newCard){const text=await p.locator('#feeLedgerView [data-month="'+newCard.slice(5)+'"]').innerText();assert(text.includes('Monthly fee')&&text.includes('₹950')&&text.includes('Billed route: South Route'),text);}
  console.log('PASS browser monthly charged route/rate and transfer date/time history');
 }finally{await browser.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
