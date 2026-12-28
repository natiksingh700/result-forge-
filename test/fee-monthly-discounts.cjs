'use strict';
const assert=require('node:assert/strict'),{randomUUID}=require('node:crypto'),school=require('../school-data'),academic=require('../academic-session');
assert.equal(process.env.RF_DISPOSABLE,'yes');
const base='http://127.0.0.1:'+(process.env.PORT||5091)+'/api/',year=academic.yearForDate(),ay=academic.yearLabel(year),today=school.todayInIndia(),month=today.slice(5,7);
async function request(path,method='GET',body,token='',status){
 const r=await fetch(base+path,{method,headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},body:body===undefined?undefined:JSON.stringify(body)}),data=await r.json();assert(status?r.status===status:r.ok,path+' '+r.status+' '+JSON.stringify(data));return data;
}
(async()=>{
 const email=randomUUID()+'@example.invalid',pass=randomUUID(),sid=randomUUID();
 await request('auth/signup','POST',{email,pass,inviteCode:process.env.SIGNUP_CODE});const {token}=await request('auth/login','POST',{email,pass}),api=(p,m,b,s)=>request(p,m,b,token,s);
 await api('students','POST',{students:[{id:sid,studentName:'Monthly Discount QA',fatherName:'Parent',classSection:'5TH',newAdmission:false,usesTransport:true,address:'North',feeAmount:12000}]});
 await api('transport-ledger/route-fee','PUT',{routeKey:'North',year,basis:'monthly',rate:1000,months:12});
 for(const ledger of ['fee-ledger','transport-ledger']){
  await api(ledger+'/'+sid+'/discounts/'+ay+'/'+month,'PUT',{amount:1500,category:'General',reason:'QA approved monthly waiver'});
  for(const amount of [null,false,true,[],[100],'   ','1e2'])await api(ledger+'/'+sid+'/discounts/'+ay+'/'+month,'PUT',{amount,category:'General',reason:'QA invalid amount'},400);
  for(const openingBalance of [null,false,true,[],[100],'   ','1e2'])await api(ledger+'/'+sid+'/years','POST',{academicYear:ay,openingBalance},400);
  await api(ledger+'/'+sid+'/payments','POST',{academicYear:ay,paymentDate:today,paymentTime:'00:00',paymentMode:'Cash',requestId:randomUUID(),amount:300});
 }
 const regular=(await api('fee-ledger/'+sid)).years.find(y=>y.academic_year===ay).late_fee_months,transport=(await api('transport-ledger/register?year='+year)).students.find(s=>s.id===sid);
 assert.equal(transport.discount,1500);assert.equal(transport.paid,300);assert.equal(transport.monthly.months.reduce((s,m)=>s+m.due,0),10200);assert.equal(transport.monthly.months.reduce((s,m)=>s+m.discount,0),1500);
 assert.equal(regular.reduce((s,m)=>s+m.regular_due,0),10200);assert.equal(regular.reduce((s,m)=>s+m.regular_paid,0),300);assert.equal(regular.reduce((s,m)=>s+m.recorded_discount,0),1500);
 const cred=await api('portal-admin/credential','POST',{role:'student',memberId:sid,action:'issue'}),pupil=await request('portal/login','POST',{role:'student',studentName:'Monthly Discount QA',fatherName:'Parent',password:cred.password});
 const fees=await request('portal/fees','GET',undefined,pupil.token),r=fees.regularFees.find(y=>y.academic_year===ay),t=fees.transportMonths.find(y=>y.academic_year===ay);
 assert.equal(r.due,10200);assert.equal(r.paid,300);assert.deepEqual(r.late_fee_months,regular);assert.deepEqual(t.months,transport.monthly.months);
 console.log('PASS excess monthly waiver reconciles regular and transport annual totals, actual receipt stays ₹300, and pupil view exactly matches admin');
})().catch(e=>{console.error(e);process.exitCode=1;});
