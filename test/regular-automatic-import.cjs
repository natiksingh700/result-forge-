'use strict';
const assert=require('node:assert/strict'),{randomUUID}=require('node:crypto'),school=require('../school-data');
assert.equal(process.env.RF_DISPOSABLE,'yes');
const base='http://127.0.0.1:'+(process.env.PORT||5091)+'/api/',ay=school.currentAcademicYear(),today=school.todayInIndia(),month=today.slice(5,7);
(async()=>{
 const email=randomUUID()+'@example.invalid',pass=randomUUID();let token='';
 async function api(path,method='GET',body,status){const r=await fetch(base+path,{method,headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},body:body===undefined?undefined:JSON.stringify(body)}),j=await r.json();assert(status?r.status===status:r.ok,path+' '+r.status+' '+JSON.stringify(j));return j;}
 await api('auth/signup','POST',{email,pass,inviteCode:process.env.SIGNUP_CODE});token=(await api('auth/login','POST',{email,pass})).token;
 for(const format of ['json','csv']){
  const sid=randomUUID(),name='Automatic Import '+format,url='fee-ledger/'+sid;
  await api('students','POST',{appendOnly:true,students:[{id:sid,studentName:name,fatherName:'Parent',classSection:'5TH',newAdmission:false,feeAmount:12000}]});
  const virtual=(await api(url)).years.find(y=>y.academic_year===ay);assert(virtual.opening_balance_automatic);assert.equal(virtual.created_at,null);
  const marker=format==='json'?virtual:{academicYear:ay,openingBalance:12000,openingBalanceSource:'automatic'};
  const discount={studentId:sid,academicYear:ay,month,amount:300},payment={studentId:sid,academicYear:ay,paymentDate:today,paymentTime:'00:00',paymentMode:'Cash',amount:500,receiptNo:'RF-'+randomUUID()};
  // Importing only the virtual year must not create an actual fee record.
  await api(url+'/import','POST',{student:{id:sid},years:[marker]});
  assert.equal((await api(url)).years.find(y=>y.academic_year===ay).created_at,null);
  const body={student:{id:sid},years:[marker],discounts:[discount],payments:[payment]};
  const first=await api(url+'/import','POST',body);assert.equal(first.rejected,0);assert.equal(first.discounts,1);assert.equal(first.added,1);
  const ledger=await api(url);assert.equal(ledger.discounts.length,1);assert.equal(ledger.payments.length,1);assert.equal(Number(ledger.discounts[0].amount),300);
  const saved=ledger.years.find(y=>y.academic_year===ay);assert(saved.opening_balance_automatic);assert.equal(saved.opening_balance_source,null);assert.equal(saved.opening_balance,12000);assert(saved.created_at);
  assert.equal(saved.late_fee_months.reduce((n,m)=>n+m.regular_due,0),11200);
  const replay=await api(url+'/import','POST',body);assert.equal(replay.skipped,1);assert.equal(replay.rejected,0);assert.equal((await api(url)).discounts.length,1);
  const cred=await api('portal-admin/credential','POST',{role:'student',memberId:sid,action:'issue'}),session=await api('portal/login','POST',{role:'student',studentName:name,fatherName:'Parent',password:cred.password});
  const response=await fetch(base+'portal/fees',{headers:{Authorization:'Bearer '+session.token}});assert(response.ok);const fees=await response.json(),r=fees.regularFees.find(y=>y.academic_year===ay);assert.equal(r.paid,500);assert.equal(r.due,11200);
 }
 const cashbook=(await api('money-report?from='+today+'&to='+today)).entries;
 assert.equal(cashbook.length,2);assert.equal(cashbook.reduce((n,r)=>n+Number(r.amount),0),1000);
 const recent=randomUUID(),prior=(Number(ay.slice(0,4))-1)+'-'+Number(ay.slice(0,4));
 await api('students','POST',{appendOnly:true,students:[{id:recent,studentName:'Recent enrollee',fatherName:'Parent',classSection:'5TH',newAdmission:true,admissionDate:today,feeAmount:12000}]});
 const recentPath='fee-ledger/'+recent;
 const invalid=await api(recentPath+'/import','POST',{student:{id:recent},years:[{academicYear:prior,openingBalance:12000,openingBalanceSource:'automatic'}],discounts:[{studentId:recent,academicYear:prior,month:'12',amount:300}]},400);
 assert.equal(invalid.rejected,1);const recentLedger=await api(recentPath);assert.equal(recentLedger.discounts.length,0);assert(!recentLedger.years.some(y=>y.academic_year===prior));
 console.log('PASS automatic regular opening imports preserve recorded discount and receipt together; JSON and CSV provenance, exact repeated import, admin/student totals match');
})().catch(e=>{console.error(e);process.exitCode=1;});
