'use strict';
const assert=require('node:assert/strict'),{randomUUID}=require('node:crypto'),school=require('../school-data');
assert.equal(process.env.RF_DISPOSABLE,'yes');
let token='';const base='http://127.0.0.1:'+(process.env.PORT||5091)+'/api/';
async function q(path,m='GET',body,status){const r=await fetch(base+path,{method:m,headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},body:JSON.stringify(body)});const j=await r.json();assert(status?r.status===status:r.ok,path+' '+r.status+' '+JSON.stringify(j));return j;}
(async()=>{const email=randomUUID()+'@example.invalid',pass=randomUUID(),a=randomUUID(),b=randomUUID(),ay=school.currentAcademicYear();
 await q('auth/signup','POST',{email,pass,inviteCode:process.env.SIGNUP_CODE});token=(await q('auth/login','POST',{email,pass})).token;
 await q('students','POST',{students:[{id:a,studentName:'A',fatherName:'PA',classSection:'5TH',usesTransport:true,address:'North'},{id:b,studentName:'B',fatherName:'PB',classSection:'5TH',usesTransport:true,address:'North'}]});
 for(const t of ['fee-ledger','transport-ledger']){
  const url=t+'/'+b+'/import',row={academic_year:ay,opening_balance:7000},discount={academic_year:ay,month:'12',amount:300};
  await q(url,'POST',{student:{id:a},years:[row]},400);
  const bad=async payload=>{const data=await q(url,'POST',payload,t==='fee-ledger'?400:201);assert.equal(data.rejected,1);};
  await bad({years:[{...row,student_id:a}]});
  await q(url,'POST',{student:{id:b},years:[{...row,student_id:b}]});
  await bad({discounts:[{...discount,studentId:b,student_id:a}]});
  await bad({discounts:[{...discount,month:['11']}]});
  await bad({discounts:[{...discount,academic_year:[ay]}]});
  const mixed=await q(url,'POST',{discounts:[{...discount,student_id:b},{...discount,month:['11']}]});assert.equal(mixed.discounts,1);assert.equal(mixed.rejected,1);
  const d=await q(t+'/'+b);assert.equal(Number(d.years.find(x=>x.academic_year===ay).opening_balance),7000);assert.equal(d.discounts.length,1);assert.equal(d.discounts[0].month,'12');
  assert.equal((await q(t+'/'+a)).discounts.length,0);
 }
 console.log('PASS wrong student file/row or conflicting aliases rejected, malformed month/year rows safely rejected without losing valid rows, both ledgers unchanged except intended allocation');
})().catch(e=>{console.error(e);process.exitCode=1;});
