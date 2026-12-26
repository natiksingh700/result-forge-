'use strict';
const assert=require('node:assert/strict'),{randomUUID}=require('node:crypto'),{Pool}=require('pg'),{indiaMinute}=require('../payment-datetime'),{academicYearForDate}=require('../school-data');
assert.equal(process.env.RF_DISPOSABLE,'yes');const base='http://127.0.0.1:'+(process.env.PORT||5091)+'/';
(async()=>{
 const email=randomUUID()+'@example.invalid',pass=randomUUID(),sid=randomUUID();let token='';
 async function api(path,method='GET',body,status){const r=await fetch(base+'api/'+path,{method,headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},body:JSON.stringify(body)});const j=await r.json();if(status)assert.equal(r.status,status,[path,r.status,JSON.stringify(j)].join(' '));else assert(r.ok,[path,r.status,j.error].join(' '));return j;}
 await api('auth/signup','POST',{email,pass,inviteCode:process.env.SIGNUP_CODE});token=(await api('auth/login','POST',{email,pass})).token;
 const now=indiaMinute(),date=now.slice(0,10),current=academicYearForDate(date),start=Number(current.slice(0,4)),last=(start-2)+'-'+(start-1),gap=(start-1)+'-'+start;
 await api('students','POST',{students:[{id:sid,studentName:'Final Graduate',classSection:'10TH',fatherName:'Parent',address:'North',usesTransport:true,newAdmission:false}]});
 const db=new Pool({connectionString:process.env.DATABASE_URL,ssl:false});
 try{await db.query('UPDATE student_session_profiles SET start_year=$3 WHERE user_email=$1 AND student_id=$2',[email,sid,start-2]);}finally{await db.end();}
 const pay=(year)=>({academicYear:year,paymentDate:date,paymentTime:'00:00',amount:100,paymentMode:'Cash',requestId:randomUUID()});
 // Direct write is first request after simulated missed April rollover: no GET to warm profile.
 await api('fee-ledger/'+sid+'/payments','POST',pay(current),400);
 const roster=await api('students');assert.equal(roster.find(s=>s.id===sid).academicCompleted,true);
 for(const year of [current,gap]){
  await api('fee-ledger/'+sid+'/payments','POST',pay(year),400);
  await api('fee-ledger/'+sid+'/years','POST',{academicYear:year,openingBalance:50},400);
  await api('fee-ledger/'+sid+'/discounts/'+year+'/04','PUT',{amount:50},400);
  assert.equal((await api('fee-ledger/'+sid+'/import','POST',{payments:[{...pay(year),receiptNo:'RF-'+randomUUID()}]},400)).rejected,1);
  await api('transport-ledger/'+sid+'/payments','POST',pay(year),400);
  await api('transport-ledger/'+sid+'/years','POST',{academicYear:year,openingBalance:100},400);
  await api('extra-fees/exam/'+sid+'/payments','POST',{...pay(year),examTerm:'yearly'},400);
  await api('extra-fees/exam/'+sid+'/amount','PUT',{academicYear:year,examTerm:'yearly',amount:500},400);
  assert.equal((await api('extra-fees/exam/'+sid+'/import','POST',{amounts:[{academicYear:year,examTerm:'yearly',amount:500}]})).rejected,1);
 }
 await api('extra-fees/uniform/'+sid+'/payments','POST',{...pay(current),uniformSize:30,quantity:1},400);
 await api('extra-fees/material/'+sid+'/payments','POST',{...pay(current),materialCategory:'Books',materialItem:'Final',quantity:1},400);
 const cur=await api('fee-ledger/class-summary?year='+start);assert(!cur.students.some(x=>x.student_id===sid));
 assert.equal((await api('money-report')).entries.length,0);
 // Genuine arrears from last attended session, paid today, remain valid receipts.
 const school=await api('fee-ledger/'+sid+'/payments','POST',pay(last));
 const transport=await api('transport-ledger/'+sid+'/payments','POST',pay(last));
 const exam=await api('extra-fees/exam/'+sid+'/payments','POST',{...pay(last),examTerm:'yearly'});
 for(const row of [school,transport,exam]){assert.equal(row.payment.academic_year,last);assert.equal(row.payment.payment_date,date);}
 await api('extra-fees/exam/'+sid+'/amount','PUT',{academicYear:last,examTerm:'yearly',amount:500});
 assert.equal(Number((await api('fee-ledger/class-summary?year='+(start-2))).students.find(x=>x.student_id===sid).payments_total),100);
 assert.equal((await api('money-report')).entries.reduce((n,r)=>n+Number(r.amount),0),300);
 assert.equal((await api('fee-ledger/'+sid+'/import','POST',{payments:[school.payment]})).skipped,1);
 assert.equal((await api('transport-ledger/'+sid+'/import','POST',{payments:[transport.payment]})).skipped,1);
 console.log('PASS missed-April first-write synchronization, known final enrollment cutoff across fees/discounts/import, and genuine late previous-session arrears');
})().catch(e=>{console.error(e);process.exitCode=1;});
