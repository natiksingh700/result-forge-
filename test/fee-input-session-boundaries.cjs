'use strict';
const assert=require('node:assert/strict'),{randomUUID}=require('node:crypto'),school=require('../school-data'),academic=require('../academic-session');
assert.equal(process.env.RF_DISPOSABLE,'yes');
const base='http://127.0.0.1:'+(process.env.PORT||5091)+'/api/',year=academic.yearForDate(),ay=academic.yearLabel(year),next=academic.yearLabel(year+1),today=school.todayInIndia(),month=today.slice(5,7);
(async()=>{
 const email=randomUUID()+'@example.invalid',pass=randomUUID(),sid=randomUUID();let token='';
 async function request(path,method='GET',body,status=200){const r=await fetch(base+path,{method,headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},body:body===undefined?undefined:JSON.stringify(body)}),data=await r.json();assert(status===200?r.ok:r.status===status,path+' '+r.status+' '+JSON.stringify(data));return data;}
 await request('auth/signup','POST',{email,pass,inviteCode:process.env.SIGNUP_CODE});token=(await request('auth/login','POST',{email,pass})).token;
 await request('students','POST',{students:[{id:sid,studentName:'Boundary Student',fatherName:'Parent',classSection:'5TH',newAdmission:false,usesTransport:true,address:'North',feeAmount:12000}]});
 await request('fee-ledger/'+sid+'/years','POST',{academicYear:next,openingBalance:1000},400);
 await request('fee-ledger/'+sid+'/import','POST',{years:[{academicYear:next,openingBalance:1000}]},400);
 await request('transport-ledger/route-fee','PUT',{routeKey:'North',year,basis:'monthly',rate:1000,months:12});
 const pay=()=>({academicYear:ay,paymentDate:today,paymentTime:'00:00',paymentMode:'Cash',requestId:randomUUID(),amount:250});
 const routes=[['fee-ledger/'+sid+'/payments',{}],['transport-ledger/'+sid+'/payments',{}],['extra-fees/uniform/'+sid+'/payments',{uniformSize:30,quantity:1}],['extra-fees/material/'+sid+'/payments',{materialCategory:'Books',materialItem:'Notebook',quantity:1}],['extra-fees/exam/'+sid+'/payments',{examTerm:'yearly'}]];
 for(const [route,extra] of routes){
  for(const patch of [{amount:[250]},{paymentTime:['00:00']},{paymentDate:[today]},{transactionId:['Ref']},{remarks:{value:'note'}},{voucherData:['data:image/png;base64,AAAA']}])await request(route,'POST',{...pay(),...extra,...patch},400);
 }

 for(const patch of [{uniformSize:[30]},{uniformSize:true},{quantity:[1]},{quantity:true},{quantity:'1e2'},{quantity:null}])await request('extra-fees/uniform/'+sid+'/payments','POST',{...pay(),uniformSize:30,quantity:1,...patch},400);
 for(const patch of [{quantity:[1]},{quantity:true},{quantity:'1e2'},{quantity:null}])await request('extra-fees/material/'+sid+'/payments','POST',{...pay(),materialCategory:'Books',materialItem:'Notebook',quantity:1,...patch},400);
 await request('fee-ledger/'+sid+'/import','POST',{payments:[{...pay(),amount:[250]}]},400);
 assert.equal((await request('transport-ledger/'+sid+'/import','POST',{payments:[{...pay(),paymentTime:['00:00']}]})).rejected,1);
 assert.equal((await request('extra-fees/uniform/'+sid+'/import','POST',{payments:[{...pay(),uniformSize:30,quantity:[1]}]})).rejected,1);
 assert(!(await request('fee-ledger/'+sid)).years.some(y=>y.academic_year===next));assert.equal((await request('fee-ledger/'+sid)).payments.length,0);assert.equal((await request('transport-ledger/'+sid)).payments.length,0);
 for(const type of ['uniform','material','exam'])assert.equal((await request('extra-fees/'+type+'/'+sid)).payments.length,0);
 for(const [route,extra] of routes){const valid={...pay(),...extra,transactionId:12345};const first=await request(route,'POST',valid);assert.equal(first.payment.transaction_id,'12345');const replay=await request(route,'POST',valid);assert(replay.skipped);}
 const rows=(await request('money-report?from='+today+'&to='+today)).entries;assert.equal(rows.filter(x=>Number(x.amount)===250).length,5);
 console.log('PASS future-session liability rejected, malformed amount/date/time rejected across all five ledgers, valid receipts each counted exactly once');
})().catch(e=>{console.error(e);process.exitCode=1;});
