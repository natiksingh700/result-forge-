'use strict';
const assert=require('node:assert/strict'),{randomUUID}=require('node:crypto'),{Client}=require('pg');
assert.equal(process.env.RF_DISPOSABLE,'yes');
assert.equal(new URL(process.env.DATABASE_URL).hostname,'127.0.0.1');
const base='http://127.0.0.1:'+(process.env.RF_TEST_PORT||5091)+'/api/';
async function account(){
 const email=randomUUID()+'@example.invalid',pass=randomUUID();let token='';
 async function api(path,method='GET',body){const r=await fetch(base+path,{method,headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},body:body===undefined?undefined:JSON.stringify(body)});const j=await r.json();assert(r.ok,path+' '+r.status+' '+JSON.stringify(j));return j;}
 await api('auth/signup','POST',{email,pass,inviteCode:process.env.SIGNUP_CODE});token=(await api('auth/login','POST',{email,pass})).token;return {api,email};
}
const delay=ms=>new Promise(r=>setTimeout(r,ms));
(async()=>{
 const {api}=await account(),name='Concurrent cash read',period='2026-12';
 await api('salary','PUT',{name,period,amount:16000});
 const payment={id:randomUUID(),name,direction:'out',payKind:'salary',period,date:'2026-12-01',time:'10:00',amount:1000,mode:'Cash',purpose:'Salary',partyType:'staff',expenseCategory:'Payroll'};
 await api('money-report','POST',payment);
 const blocking=new Client({connectionString:process.env.DATABASE_URL}),inspect=new Client({connectionString:process.env.DATABASE_URL});
 await Promise.all([blocking.connect(),inspect.connect()]);
 let read;
 try{
  await blocking.query('BEGIN');
  // Let the report read the cash listing, then pause it immediately before
  // the separate salary query. This simulates another admin deleting a payment.
  await blocking.query('LOCK TABLE school_salaries IN ACCESS EXCLUSIVE MODE');
  read=api('money-report');
  let paused=false;
  for(let i=0;i<100;i++){
   const waiting=await inspect.query("SELECT 1 FROM pg_stat_activity WHERE pid<>pg_backend_pid() AND wait_event_type='Lock' AND query LIKE 'SELECT name,staff_ref AS %FROM school_salaries WHERE user_email=$1'");
   if(waiting.rowCount){paused=true;break;}await delay(25);
  }
  assert(paused,'report was not blocked at salary read');
  await api('money-report/'+payment.id,'DELETE',{version:1});
 }finally{
  await blocking.query('ROLLBACK');await blocking.end();await inspect.end();
 }
 const report=await read;
 const cash=report.entries.filter(e=>e.id===payment.id);
 const payroll=report.payroll.filter(e=>e.id===payment.id);
 assert.equal(cash.length,payroll.length,'cash report and salary settlements must be from one committed state, not mixed across concurrent deletion');
 assert.equal(cash.length,1,'report had started before deletion');
 const fresh=await api('money-report');assert.equal(fresh.entries.length,0);assert.equal(fresh.payroll.length,0);
 console.log('PASS committed report snapshot remains coherent through concurrent deleted payout, and next request reflects deletion.');
})().catch(e=>{console.error(e);process.exitCode=1;});
