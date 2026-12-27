'use strict';
const assert=require('node:assert/strict'),{randomUUID}=require('node:crypto'),{Pool}=require('pg'),school=require('../school-data'),academic=require('../academic-session');
assert.equal(process.env.RF_DISPOSABLE,'yes');
const base='http://127.0.0.1:'+(process.env.PORT||5091)+'/api/';
(async()=>{
 const email=randomUUID()+'@example.invalid',pass=randomUUID(),sid=randomUUID(),entry=randomUUID(),today=school.todayInIndia(),ay=academic.yearLabel(academic.yearForDate());
 let token='';
 async function request(path,method='GET',body,status){const r=await fetch(base+path,{method,headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},body:body===undefined?undefined:JSON.stringify(body)});const data=await r.json();assert(status?r.status===status:r.ok,path+' '+r.status+' '+JSON.stringify(data));return data;}
 await request('auth/signup','POST',{email,pass,inviteCode:process.env.SIGNUP_CODE});token=(await request('auth/login','POST',{email,pass})).token;
 await request('students','POST',{students:[{id:sid,studentName:'Conversion QA',fatherName:'Parent',classSection:'5TH'}]});
 await request('money-report','POST',{id:entry,direction:'in',name:'Conversion QA',purpose:'Fee',date:today,time:'00:00',amount:250,mode:'Cash'});
 const old=(await request('money-report')).entries.find(p=>p.id===entry),conversion={reportEntryId:entry,version:old.version,academicYear:ay};
 const db=new Pool({connectionString:process.env.DATABASE_URL,ssl:false});
 try{
  await db.query("INSERT INTO rf_school_feature_locks(user_email,feature) VALUES($1,'accounting')",[email]);
  await request('fee-ledger/'+sid+'/convert-report','POST',conversion,423);
  assert.equal((await db.query('SELECT count(*)::integer AS n FROM report_entries WHERE user_email=$1 AND id=$2',[email,entry])).rows[0].n,1);
  assert.equal((await request('fee-ledger/'+sid)).payments.length,0);
  await db.query("DELETE FROM rf_school_feature_locks WHERE user_email=$1 AND feature='accounting'",[email]);
  await request('fee-ledger/'+sid+'/convert-report','POST',conversion);
  assert.equal((await request('fee-ledger/'+sid)).payments.length,1);
  assert.equal((await db.query('SELECT count(*)::integer AS n FROM report_entries WHERE user_email=$1 AND id=$2',[email,entry])).rows[0].n,0);
  await db.query("INSERT INTO rf_school_feature_locks(user_email,feature) VALUES($1,'accounting')",[email]);
  await request('fee-ledger/'+sid+'/convert-report','POST',conversion,423);
 }finally{await db.end();}
 console.log('PASS accounting lock prevents fee conversion and replay, preserves cashbook and ledger; unlocked conversion remains atomic');
})().catch(e=>{console.error(e);process.exitCode=1;});
