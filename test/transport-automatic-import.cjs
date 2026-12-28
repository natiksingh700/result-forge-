'use strict';
const assert=require('node:assert/strict'),{randomUUID}=require('node:crypto'),fs=require('node:fs'),school=require('../school-data'),academic=require('../academic-session');
assert.equal(process.env.RF_DISPOSABLE,'yes');
const base='http://127.0.0.1:'+(process.env.PORT||5091)+'/',year=academic.yearForDate(),ay=academic.yearLabel(year),today=school.todayInIndia(),month=today.slice(5,7);
(async()=>{
 const email=randomUUID()+'@example.invalid',pass=randomUUID();let token='';
 async function api(path,method='GET',body,status){const res=await fetch(base+'api/'+path,{method,headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},body:body===undefined?undefined:JSON.stringify(body)}),j=await res.json();assert(status?res.status===status:res.ok,path+' '+res.status+' '+JSON.stringify(j));return j;}
 await api('auth/signup','POST',{email,pass,inviteCode:process.env.SIGNUP_CODE});token=(await api('auth/login','POST',{email,pass})).token;
 const student=(name)=>({id:randomUUID(),studentName:name,fatherName:'Parent',classSection:'5TH',newAdmission:false,usesTransport:true,address:'North'});
 const seed=student('Route setup'),json=student('JSON auto'),csv=student('CSV auto'),xlsx=student('Excel auto'),manual=student('Manual opening'),paid=student('Paid auto');
 await api('students','POST',{students:[seed]});const rate=amount=>api('transport-ledger/route-fee','PUT',{routeKey:'North',year,basis:'annual',rate:amount,months:12});await rate(12000);
 await api('students','POST',{appendOnly:true,students:[json,csv,xlsx,manual,paid]});
 const path=s=>'transport-ledger/'+s.id,ledger=s=>api(path(s)),y=s=>ledger(s).then(d=>d.years.find(r=>r.academic_year===ay));
 const actualImport=async(s,payload)=>api(path(s)+'/import','POST',payload);
 const marker=(s,r)=>({student:{id:s.id},years:[r]});
 for(const s of [json,csv,xlsx]){
  const before=await y(s);assert(before.automatic&&before.route_auto_split);assert.equal(before.opening_balance,12000);assert.equal(before.created_at,undefined);
  const valid=s===json?before:{academicYear:ay,openingBalance:12000,openingBalanceSource:'automatic'};
  const result=await actualImport(s,marker(s,valid));assert.equal(result.rejected,0);assert.equal(result.years,0);assert.equal((await y(s)).created_at,undefined);
 }
 const mismatch=await actualImport(json,marker(json,{...(await y(json)),opening_balance:11000}));assert.equal(mismatch.rejected,1);assert.equal((await y(json)).created_at,undefined);
 await api(path(manual)+'/years/'+ay,'PATCH',{openingBalance:6000,chargeableMonths:12});
 const keep=await actualImport(manual,marker(manual,{academicYear:ay,openingBalance:6000,openingBalanceSource:'automatic'}));assert.equal(keep.rejected,0);assert.equal((await y(manual)).opening_balance_source,'manual');
 const receipt={studentId:paid.id,academicYear:ay,paymentDate:today,paymentTime:'00:00',paymentMode:'Cash',amount:500,receiptNo:'TF-'+randomUUID(),routeAtPayment:'North'};
 const discount={studentId:paid.id,academicYear:ay,month,amount:100};
 const file={student:{id:paid.id},years:[await y(paid)],discounts:[discount],payments:[receipt]};const imported=await actualImport(paid,file);assert.equal(imported.rejected,0);assert.equal(imported.discounts,1);assert.equal(imported.added,1);assert.equal((await y(paid)).opening_balance_source,'route');
 assert.equal((await actualImport(paid,file)).skipped,1);
 if(process.env.CHROME){
  const {chromium}=require('playwright-core'),browser=await chromium.launch({executablePath:process.env.CHROME,args:[...(await import('@sparticuz/chromium')).default.args,'--no-sandbox']});
  try{const ctx=await browser.newContext({viewport:{width:1366,height:900}});await ctx.route('**/*',r=>r.request().url().startsWith(base)?r.continue():r.request().url().includes('xlsx.full')?r.fulfill({path:process.env.SHEETJS,contentType:'application/javascript'}):r.abort());
   const p=await ctx.newPage();p.setDefaultTimeout(15000);const dialogs=[];p.on('dialog',d=>{dialogs.push(d.message());return d.accept();});
   await p.goto(base);await p.fill('#loginEmail',email);await p.fill('#loginPassword',pass);await p.click('#loginForm button[type=submit]');await p.waitForSelector('#newStudent');
   await p.click('#navFeeSectionBtn');await p.click('#navShowFeeManagerBtn');
   for(const [format,s] of [['json',json],['csv',csv],['xlsx',xlsx]]){
    await p.click('[data-rf-transfer="fees"]');await p.selectOption('#rfTransferScope','transport');await p.selectOption('#rfTransferStudent',s.id);await p.selectOption('#rfTransferFormat',format);
    const downloaded=p.waitForEvent('download');await p.click('#rfTransferExport');const f=await (await downloaded).path(),raw=fs.readFileSync(f);
    assert(raw.length>50);
    await p.setInputFiles('#rfTransferFile',{name:'transport.'+format,mimeType:'application/octet-stream',buffer:raw});
    await p.click('#rfTransferImport');await require('./transfer-review.cjs').confirmTransferReview(p,'transport');await p.waitForSelector('#rfTransferModal',{state:'hidden'});assert.match(dialogs.at(-1),/rejected entries 0/i);
    assert.equal((await y(s)).created_at,undefined);
   }
  }finally{await browser.close();}
  console.log('PASS actual transport JSON/CSV/XLSX download and first import preserves virtual automatic origin');
 }
 await rate(15000);
 for(const s of [json,csv,xlsx,paid]){const current=await y(s);assert.equal(Number(current.opening_balance),15000);assert.equal(Number(current.annual_fee),15000);assert.equal(current.billing_months[0].amount,1250);assert.equal(current.opening_balance_source,'route');}
 assert.equal(Number((await y(manual)).opening_balance),6000);assert.equal((await y(manual)).opening_balance_source,'manual');
 const history=await ledger(paid);assert.equal(history.payments.length,1);assert.equal(history.discounts.length,1);assert.equal(Number(history.payments[0].amount),500);assert.equal(history.payments[0].student_snapshot.route,'North');
 const paidReg=(await api('transport-ledger/register?year='+year)).students.find(s=>s.id===paid.id);
 assert.equal(paidReg.openingBalance,15000);const currentMonth=today.slice(0,7);assert.equal(paidReg.monthly.months.find(m=>m.month===currentMonth).due,650);
 const cred=await api('portal-admin/credential','POST',{role:'student',memberId:paid.id,action:'issue'}),session=await api('portal/login','POST',{role:'student',studentName:paid.studentName,fatherName:'Parent',password:cred.password});
 const pupil=await fetch(base+'api/portal/fees',{headers:{Authorization:'Bearer '+session.token}});assert(pupil.ok);const pupilYear=(await pupil.json()).transportMonths.find(r=>r.academic_year===ay);assert.equal(pupilYear.opening_balance,15000);assert.deepEqual(pupilYear.months,paidReg.monthly.months);
 const cash=(await api('money-report?from='+today+'&to='+today)).entries;assert.equal(cash.length,1);assert.equal(Number(cash[0].amount),500);
 console.log('PASS automatic route change updates ₹12,000 to ₹15,000, manual ₹6,000 untouched, receipt/discount replay and cashbook exact');
})().catch(e=>{console.error(e);process.exitCode=1;});
