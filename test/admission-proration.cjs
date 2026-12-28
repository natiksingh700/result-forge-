'use strict';
const assert=require('node:assert/strict'),{randomUUID}=require('node:crypto'),{Pool}=require('pg'),{chromium}=require('playwright-core'),school=require('../school-data'),academic=require('../academic-session');
assert.equal(process.env.RF_DISPOSABLE,'yes');assert.equal(new URL(process.env.DATABASE_URL).hostname,'127.0.0.1');
const base='http://127.0.0.1:'+(process.env.PORT||5091)+'/',year=academic.yearForDate(),ay=academic.yearLabel(year),today=school.todayInIndia(),nov=year+'-11';
assert(today>=year+'-12-01'&&today<year+'-12-31');
let token='';
async function call(path,method='GET',body,auth=token,status){const r=await fetch(base+'api/'+path,{method,headers:{Authorization:'Bearer '+auth,'Content-Type':'application/json'},body:body===undefined?undefined:JSON.stringify(body)});const j=await r.json();assert(status?r.status===status:r.ok,path+' '+r.status+' '+JSON.stringify(j));return j;}
(async()=>{
 const email=randomUUID()+'@example.invalid',pass=randomUUID(),sid=randomUUID(),legacy=randomUUID(),manual=randomUUID(),bus=randomUUID(),busLater=randomUUID(),oldSession=randomUUID();
 await call('auth/signup','POST',{email,pass,inviteCode:process.env.SIGNUP_CODE});token=(await call('auth/login','POST',{email,pass})).token;
 await call('school-records','PUT',{version:0,payload:{classes:['LKG'],cards:[],templates:{},fees:{LKG:12000},admissionFees:{LKG:3000}}});
 const make=(id,name,transport=false)=>({id,studentName:name,fatherName:'Parent',classSection:'LKG',newAdmission:true,admissionDate:nov+'-11',usesTransport:transport,address:'North'});
 await call('students','POST',{students:[make(sid,'Prorated Pupil'),make(legacy,'Legacy Conflict'),make(manual,'Manual Opening'),make(bus,'Bus Pupil',true),make(busLater,'Later Bus'),make(oldSession,'Historical Prorated')]});
 const db=new Pool({connectionString:process.env.DATABASE_URL,ssl:false});
 try{await db.query('INSERT INTO fee_ledger_years(user_email,student_id,academic_year) VALUES($1,$2,$3)',[email,legacy,ay]);await db.query('INSERT INTO fee_ledger_month_discounts(user_email,student_id,academic_year,month,amount) VALUES($1,$2,$3,$4,$5)',[email,legacy,ay,'11',11600]);}finally{await db.end();}
 await call('fee-ledger/'+manual+'/years/'+ay,'PATCH',{openingBalance:9000});await call('transport-ledger/route-fee','PUT',{routeKey:'North',year,basis:'annual',rate:4800,months:12});
 await call('students/'+busLater,'PATCH',{...make(busLater,'Later Bus',true),transportStartMonth:(year+1)+'-01'});
 const historicalDb=new Pool({connectionString:process.env.DATABASE_URL,ssl:false});
 try{await historicalDb.query('UPDATE student_session_profiles SET start_year=$3,admission_year=$3,admission_date=$4 WHERE user_email=$1 AND student_id=$2',[email,oldSession,year-1,(year-1)+'-11-11']);}finally{await historicalDb.end();}
 await call('students');
 const historical=(await call('fee-ledger/'+oldSession)).years.find(y=>y.academic_year===(year-1)+'-'+year);assert.equal(Number(historical.opening_balance),8000);assert(historical.admission_prorated);assert.equal(historical.late_fee_months[0].installment,4000);
 await call('fee-ledger/late-fee-rules','PUT',{year,effectiveMonth:year+'-04',amount:100,classKey:'LKG',studentIds:[]});
 const path='fee-ledger/'+sid,record=async id=>(await call('fee-ledger/'+id+'?compact=1')).years.find(x=>x.academic_year===ay);
 const y=await record(sid);assert.equal(Number(y.opening_balance),8000);assert.equal(y.base_fee,5000);assert.equal(y.admission_fee,3000);assert.equal(y.admission_date,nov+'-11');assert(y.admission_proration.prorated);
 assert.deepEqual(y.late_fee_months.map(x=>[x.month,x.installment,x.late_due]),[[nov,4000,100],[year+'-12',1000,0],[(year+1)+'-01',1000,0],[(year+1)+'-02',1000,0],[(year+1)+'-03',1000,0]]);
 const old=await record(legacy);assert.equal(old.opening_balance,15000);assert(old.admission_proration.prorationReview);assert.equal(old.admission_proration.proposedOpening,8000);assert.equal((await record(manual)).opening_balance,9000);
 const created=await call('fee-ledger/'+busLater+'/years','POST',{academicYear:ay,automatic:true});assert.equal(created.year.opening_balance_source,null);assert.equal((await record(busLater)).opening_balance,8000);
 const tr=(await call('transport-ledger/'+bus)).years[0];assert.equal(Number(tr.opening_balance),2000);assert.equal(tr.opening_max_months,5);const later=(await call('transport-ledger/'+busLater)).years[0];assert.equal(Number(later.opening_balance),1200);assert.equal(later.opening_max_months,3);
 const report=await call('fee-ledger/overview?year='+year),row=report.students.find(x=>x.id===sid);assert.equal(row.opening,8000);assert.equal(row.extra,100);assert.equal(row.remaining,8100);assert(report.students.find(x=>x.id===legacy).admissionProration.prorationReview);
 const reg=await call('fee-ledger/class-summary?year='+year);assert.equal(Number(reg.students.find(x=>x.student_id===sid).opening_balance_total),8000);
 const cred=await call('portal-admin/credential','POST',{role:'student',memberId:sid,action:'issue'}),member=await call('portal/login','POST',{role:'student',studentName:'Prorated Pupil',fatherName:'Parent',password:cred.password},'');
 const before=await call('portal/fees','GET',undefined,member.token),r=before.regularFees.find(y=>y.academic_year===ay);assert.equal(r.opening_balance,8000);assert.equal(r.fee,8100);assert.equal(r.due,8100);
 const p=await call(path+'/payments','POST',{academicYear:ay,paymentDate:today,paymentTime:'00:00',paymentMode:'Cash',amount:5100,requestId:randomUUID(),billingMonth:'auto'});
 assert.deepEqual(p.payments.map(x=>[x.payment_component,x.billing_month,Number(x.amount)]),[['late_fee',null,100],['regular',nov,4000],['regular',year+'-12',1000]]);
 const after=await call('portal/fees','GET',undefined,member.token),z=after.regularFees.find(y=>y.academic_year===ay);assert.equal(z.opening_balance,8000);assert.equal(z.due,3000);assert.equal(z.paid,5000);assert.equal(z.late_fee_paid,100);
 const oldFee=await record(legacy);assert.equal(oldFee.opening_balance,15000);
 const backup=await call('school-backup');assert.deepEqual((await call('school-restore','POST',backup)).conflicts,[]);
 console.log('PASS school ₹8000, November ₹4000 then ₹1000 monthly, late only eligible month ₹100, transport ₹2000, manual ₹9000, legacy waiver conflict kept, bulk receipt, dashboard/class/student sync and signed backup.');
 if(process.env.CHROME){
  const browser=await chromium.launch({executablePath:process.env.CHROME,args:[...(await import('@sparticuz/chromium')).default.args,'--no-sandbox']});
  try{
   const context=await browser.newContext({viewport:{width:1366,height:900}});await context.route('**/*',r=>r.request().url().startsWith(base)?r.continue():r.abort());const page=await context.newPage();page.setDefaultTimeout(15000);page.on('dialog',d=>d.accept());const errors=[];page.on('pageerror',e=>errors.push(e.message));
   await page.goto(base);await page.fill('#loginEmail',email);await page.fill('#loginPassword',pass);await page.click('#loginForm [type=submit]');await page.waitForSelector('#newStudent');await page.click('#navFeeSectionBtn');await page.click('#navShowFeeManagerBtn');await page.locator('#feeClassFolderGrid button').first().click();
   const tr=page.locator('#feeTableBody tr[data-student-id="'+sid+'"]');assert.equal(await tr.locator('[data-opening-balance]').innerText(),'₹8,000');
   assert.equal(await tr.locator('[data-edit-class-opening]').count(),0);
   await tr.getByRole('button',{name:'Payment History'}).click();await page.waitForSelector('[data-year-fee-note="'+ay+'"]');const note=await page.locator('[data-year-fee-note="'+ay+'"]').innerText();assert(note.includes('11 November '+year));assert(note.includes('₹8,000'));assert(note.includes('5 months'));assert(note.includes('₹5,000'));assert.equal(await page.locator('[data-edit-opening]').count(),0);

   await page.click('[data-year="'+ay+'"]');assert.equal(await page.locator('[data-month="11"] [data-ledger-metric=fee] strong').innerText(),'₹4,000');assert.equal(await page.locator('[data-month="12"] [data-ledger-metric=fee] strong').innerText(),'₹1,000');assert.deepEqual(errors,[]);
   console.log('PASS actual class register, year folder date and explanation, monthly admission charge cards.');
  }finally{await browser.close();}
 }
})().catch(e=>{console.error(e);process.exitCode=1});
