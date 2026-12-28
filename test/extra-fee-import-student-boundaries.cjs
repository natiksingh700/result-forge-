'use strict';
const assert=require('node:assert/strict'),{randomUUID}=require('node:crypto'),school=require('../school-data');
assert.equal(process.env.RF_DISPOSABLE,'yes');
const base='http://127.0.0.1:'+(process.env.PORT||5091)+'/api/',ay=school.currentAcademicYear(),today=school.todayInIndia();
(async()=>{const email=randomUUID()+'@example.invalid',pass=randomUUID(),a=randomUUID(),b=randomUUID();let token='';
 async function api(path,method='GET',body,status){const res=await fetch(base+path,{method,headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},body:body===undefined?undefined:JSON.stringify(body)}),j=await res.json();assert(status?res.status===status:res.ok,path+' '+res.status+' '+JSON.stringify(j));return j;}
 await api('auth/signup','POST',{email,pass,inviteCode:process.env.SIGNUP_CODE});token=(await api('auth/login','POST',{email,pass})).token;
 await api('students','POST',{students:[{id:a,studentName:'Source A',fatherName:'Parent A',classSection:'5TH'},{id:b,studentName:'Target B',fatherName:'Parent B',classSection:'5TH'}]});
 for(const [type,details] of [['uniform',{uniformSize:30,quantity:1}],['exam',{examTerm:'yearly'}],['material',{materialCategory:'Books',materialItem:'Notebook',quantity:1}]]){
  const path='extra-fees/'+type+'/'+b,valid={studentId:b,student_id:b,academicYear:ay,paymentDate:today,paymentTime:'00:00',paymentMode:'Cash',amount:500,...details};
  const mixed={...valid,student_id:a};
  await api(path+'/import','POST',{student:{id:b},studentId:b,student_id:a,payments:[valid]},400);
  const rejected=await api(path+'/import','POST',{student:{id:b},payments:[mixed,{...valid,studentId:[b]}]});assert.equal(rejected.rejected,2);assert.equal(rejected.added,0);
  if(type!=='uniform'){
   const amount={studentId:b,student_id:b,academicYear:ay,examTerm:'yearly',amount:800};
   const wrong=await api(path+'/import','POST',{amounts:[{...amount,student_id:a}]});assert.equal(wrong.rejected,1);assert.equal(wrong.amounts,0);
   assert.equal((await api(path+'/import','POST',{amounts:[amount]})).amounts,1);
  }
  if(type==='material'){const catalog=await api(path+'/import','POST',{catalog:[{studentId:b,student_id:a,name:'Wrong source',item:'Wrong source'}]});assert.equal(catalog.rejected,1);assert.equal(catalog.catalog,0);}
  const result=await api(path+'/import','POST',{payments:[mixed,valid]});assert.equal(result.rejected,1);assert.equal(result.added,1);
  const replay=await api(path+'/import','POST',{payments:[valid]});assert.equal(replay.skipped,1);assert.equal(replay.added,0);
  const target=await api(path+'/export');assert.equal(target.payments.length,1);assert.equal(Number(target.payments[0].amount),500);assert.equal(target.amounts.length,type==='uniform'?0:1);
  assert.equal((await api('extra-fees/'+type+'/'+a+'/export')).payments.length,0);
 }
 const report=(await api('money-report?from='+today+'&to='+today)).entries;assert.equal(report.length,3);assert.equal(report.reduce((n,r)=>n+Number(r.amount),0),1500);
 console.log('PASS all three extra fee ledgers reject contradictory student aliases at file and row boundaries, valid mixed batch retained, exact replay and cashbook unchanged');
})().catch(e=>{console.error(e);process.exitCode=1;});
