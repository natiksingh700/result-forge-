'use strict';
const assert=require('node:assert/strict'),{randomUUID}=require('node:crypto'),{Pool}=require('pg'),{todayInIndia,academicYearForDate}=require('../school-data');
assert.equal(process.env.RF_DISPOSABLE,'yes');
const base='http://127.0.0.1:'+(process.env.PORT||5091)+'/api/',today=todayInIndia(),year=academicYearForDate(today),start=Number(year.slice(0,4)),prior=(start-1)+'-'+start,month=today.slice(5,7),preMonth=month==='04'?null:String(Number(month)===1?12:Number(month)-1).padStart(2,'0');
(async()=>{
 const email=randomUUID()+'@example.invalid',pass=randomUUID(),sid=randomUUID(),cont=randomUUID();let token='';
 async function api(path,method='GET',body,status){const r=await fetch(base+path,{method,headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},body:JSON.stringify(body)});const d=await r.json();assert(status?r.status===status:r.ok,[path,r.status,JSON.stringify(d)].join(' '));return d;}
 await api('auth/signup','POST',{email,pass,inviteCode:process.env.SIGNUP_CODE});token=(await api('auth/login','POST',{email,pass})).token;
 await api('students','POST',{students:[{id:sid,studentName:'New Student',classSection:'5TH',fatherName:'New Father',address:'North',usesTransport:true,newAdmission:true,admissionDate:today},{id:cont,studentName:'Continuing Student',classSection:'5TH',fatherName:'Continuing Father',address:'North',usesTransport:true,newAdmission:false}]});
 const term={academicYear:prior,examTerm:'half-yearly',amount:100};
 assert.match((await api('extra-fees/exam/'+sid+'/amount','PUT',term,400)).error,/before.*admitted/i);
 assert.equal((await api('extra-fees/exam/'+sid+'/import','POST',{amounts:[term]})).rejected,1);
 assert(!(await api('extra-fees/exam/register?year='+(start-1))).students.some(s=>s.id===sid));
 await api('extra-fees/exam/'+sid+'/amount','PUT',{...term,academicYear:year});await api('extra-fees/exam/'+cont+'/amount','PUT',term);
 for(const ledger of ['fee-ledger','transport-ledger']){
  const path=ledger+'/'+sid,old=ledger+'/'+cont;
  for(const openingBalance of [0,100]){
   await api(path+'/years','POST',{academicYear:prior,openingBalance},400);
   await api(path+'/years/'+prior,'PATCH',{openingBalance},400);
  }
  await api(path+'/discounts/'+prior+'/12','PUT',{amount:100},400);
  const failed=await api(path+'/import','POST',{years:[{academicYear:prior,openingBalance:100}],discounts:[{academicYear:prior,month:'12',amount:30}]},ledger==='fee-ledger'?400:undefined);
  assert.equal(failed.rejected,2);
  const history=await api(path);assert(!history.years.some(y=>y.academic_year===prior));assert(!history.discounts.some(d=>d.academic_year===prior));
  await api(path+'/years/'+year,'PATCH',{openingBalance:50});
  if(preMonth){
   await api(path+'/discounts/'+year+'/'+preMonth,'PUT',{amount:100},400);
   assert.equal((await api(path+'/import','POST',{discounts:[{academicYear:year,month:preMonth,amount:50}]},ledger==='fee-ledger'?400:undefined)).rejected,1);
  }
  await api(path+'/discounts/'+year+'/'+month,'PUT',{amount:25});
  await api(old+'/years','POST',{academicYear:prior,openingBalance:100});
  await api(old+'/discounts/'+prior+'/12','PUT',{amount:40});
  assert((await api(path)).discounts.some(d=>d.month===month&&Number(d.amount)===25));
 }
 // Existing invalid data from older app versions remains readable, identical import allowed,
 // and a correction to zero can remove the invalid liability without deleting financial history.
 const db=new Pool({connectionString:process.env.DATABASE_URL,ssl:false});
 try{
  for(const prefix of ['fee','transport']){
   await db.query('INSERT INTO '+prefix+'_ledger_years(user_email,student_id,academic_year,opening_balance) VALUES($1,$2,$3,100)',[email,sid,prior]);
   await db.query('INSERT INTO '+prefix+'_ledger_month_discounts(user_email,student_id,academic_year,month,amount) VALUES($1,$2,$3,$4,100)',[email,sid,prior,'12']);
  }
  await db.query("INSERT INTO exam_fee_amounts(user_email,student_id,academic_year,exam_term,amount) VALUES($1,$2,$3,'half-yearly',100)",[email,sid,prior]);
 }finally{await db.end();}
 for(const ledger of ['fee-ledger','transport-ledger']){
  const path=ledger+'/'+sid;
  assert((await api(path)).years.some(y=>y.academic_year===prior&&Number(y.opening_balance)===100));
  // Exact replay does not create additional liability. Different positive value still blocked.
  assert.equal((await api(path+'/import','POST',{years:[{academicYear:prior,openingBalance:100}],discounts:[{academicYear:prior,month:'12',amount:100}]})).rejected,0);
  await api(path+'/years/'+prior,'PATCH',{openingBalance:101},400);
  await api(path+'/discounts/'+prior+'/12','PUT',{amount:101},400);
  await api(path+'/years/'+prior,'PATCH',{openingBalance:0});
  await api(path+'/discounts/'+prior+'/12','PUT',{amount:0});
 }
 assert.equal((await api('extra-fees/exam/'+sid+'/import','POST',{amounts:[term]})).skipped,1);
 await api('extra-fees/exam/'+sid+'/amount','PUT',{...term,amount:101},400);
 await api('extra-fees/exam/'+sid+'/amount','PUT',{...term,amount:0});
 console.log('PASS all three fee configuration APIs and import, exact-date earlier month rejection, same admission month allowed, continuing historical records, legacy replay and zero correction');
})().catch(e=>{console.error(e);process.exitCode=1;});
