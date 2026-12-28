'use strict';
const assert=require('node:assert/strict'),{randomUUID}=require('node:crypto'),school=require('../school-data'),academic=require('../academic-session'),billing=require('../transport-billing');
assert.equal(process.env.RF_DISPOSABLE,'yes');
const base='http://127.0.0.1:'+(process.env.PORT||5091)+'/api/',year=academic.yearForDate(),ay=academic.yearLabel(year),today=school.todayInIndia(),month=today.slice(0,7),eligible=billing.sessionMonths(year).filter(m=>m>=month),expected=eligible.length*1000;
(async()=>{
 const email=randomUUID()+'@example.invalid',pass=randomUUID();let token='';
 async function request(path,method='GET',body,status){const r=await fetch(base+path,{method,headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},body:body===undefined?undefined:JSON.stringify(body)}),data=await r.json();assert(status?r.status===status:r.ok,path+' '+r.status+' '+JSON.stringify(data));return data;}
 const student=(id,name,address,newAdmission=false)=>({id,studentName:name,fatherName:'Parent',classSection:'5TH',newAdmission,usesTransport:true,address,...(newAdmission?{admissionDate:today}:{})});
 await request('auth/signup','POST',{email,pass,inviteCode:process.env.SIGNUP_CODE});token=(await request('auth/login','POST',{email,pass})).token;
 const seed=randomUUID(),seed2=randomUUID(),newAnnual=randomUUID(),newMonthly=randomUUID();
 await request('students','POST',{students:[student(seed,'Annual seed','Annual route'),student(seed2,'Monthly seed','Monthly route')]});
 for(const [route,basis,rate] of [['Annual route','annual',12000],['Monthly route','monthly',1000]]){await request('transport-ledger/route-fee','PUT',{routeKey:route,basis,rate,months:12,year});for(const months of [true,[12],null,'1e1'])await request('transport-ledger/route-fee','PUT',{routeKey:route,basis,rate,months,year},400);}
 await request('students','POST',{appendOnly:true,students:[student(newAnnual,'Annual newcomer','Annual route',true),student(newMonthly,'Monthly newcomer','Monthly route',true)]});
 const reg=async id=>(await request('transport-ledger/register?year='+year)).students.find(s=>s.id===id);
 for(const [id,name] of [[newAnnual,'Annual newcomer'],[newMonthly,'Monthly newcomer']]){
  const a=await reg(id),d=(await request('transport-ledger/'+id)).years.find(y=>y.academic_year===ay);

  assert.equal(a.openingBalance,expected);assert.equal(a.feeAmount,expected);assert(a.billingSplit);assert.equal(Number(d.opening_balance),expected);
  assert(a.monthly.months.every(m=>m.month<month?m.amount===0:m.amount===1000));assert.deepEqual(a.monthly.months,d.monthly_balances.months);
  const cred=await request('portal-admin/credential','POST',{role:'student',memberId:id,action:'issue'}),studentToken=(await request('portal/login','POST',{role:'student',studentName:name,fatherName:'Parent',password:cred.password})).token;
  const history=async()=>{const result=await fetch(base+'portal/fees',{headers:{Authorization:'Bearer '+studentToken}});assert(result.ok);return (await result.json()).transportMonths.find(y=>y.academic_year===ay);};
  let v=await history();assert.equal(v.opening_balance,expected);assert.deepEqual(v.months,a.monthly.months);
  await request('transport-ledger/'+id+'/payments','POST',{academicYear:ay,paymentDate:today,paymentTime:'00:00',paymentMode:'Cash',requestId:randomUUID(),amount:300});
  const next=await reg(id);assert.equal(next.openingBalance,expected);assert.equal(next.feeAmount,expected);assert.equal(next.monthly.months.find(m=>m.month===month).due,700);assert.deepEqual((await history()).months,next.monthly.months);
  const ledger=(await request('transport-ledger/'+id)).years.find(y=>y.academic_year===ay);assert.equal(ledger.opening_balance_source,'route');assert(ledger.route_auto_split);
 }

 const backup=await request('school-backup');for(const id of [newAnnual,newMonthly])assert(backup.archive.data.transport_ledger_years.some(x=>x.student_id===id&&Number(x.opening_balance)===expected));
 console.log('PASS newly admitted children inherit previously saved annual or monthly route plan, opening and prorated fees match all views, first actual receipt and backup persist untouched route-managed split');
})().catch(e=>{console.error(e);process.exitCode=1;});
