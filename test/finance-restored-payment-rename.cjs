'use strict';
const assert=require('node:assert/strict'),{randomUUID}=require('node:crypto');
assert.equal(process.env.RF_DISPOSABLE,'yes');
const base='http://127.0.0.1:'+(process.env.RF_TEST_PORT||5091)+'/api/';
async function account(){
 const email=randomUUID()+'@example.invalid',pass=randomUUID();let token='';
 async function api(path,method='GET',body){const r=await fetch(base+path,{method,headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},body:body===undefined?undefined:JSON.stringify(body)});const j=await r.json();assert(r.ok,path+' '+r.status+' '+JSON.stringify(j));return j;}
 await api('auth/signup','POST',{email,pass,inviteCode:process.env.SIGNUP_CODE});token=(await api('auth/login','POST',{email,pass})).token;return {api};
}
(async()=>{
 const {api}=await account(),name='Historical payroll',newName='Renamed payroll',period='2026-12';
 await api('salary','PUT',{name,period,amount:16000});
 const payment={id:randomUUID(),name,direction:'out',payKind:'salary',period,date:'2026-12-01',time:'10:00',amount:1000,mode:'Cash',purpose:'Salary',partyType:'staff',expenseCategory:'Payroll'};
 await api('money-report','POST',payment);
 const refund={...payment,id:randomUUID(),direction:'in',payKind:'refund',amount:300,time:'11:00',purpose:'Refund'};
 await api('money-report','POST',refund);
 const old=await api('school-backup');
 await api('report-folders/rename','PUT',{kind:'person',name,newName});
 const rows=await api('money-report');
 await api('money-report/'+refund.id,'DELETE',{version:rows.entries.find(x=>x.id===refund.id).version});
 await api('money-report/'+payment.id,'DELETE',{version:rows.entries.find(x=>x.id===payment.id).version});
 await api('school-restore','POST',old);
 await api('school-restore','POST',old); // no double-count on retry
 const report=await api('money-report');
 assert.equal(report.salaries.length,1);
 const row=report.entries.find(x=>x.id===payment.id);
 assert.equal(Number(row.amount),1000);
 assert.equal(row.name,newName,'restored cash must settle existing renamed salary, not recreate a disconnected old person');
 assert.equal(report.entries.find(x=>x.id===refund.id).name,newName);
 assert.equal(report.entries.filter(x=>[payment.id,refund.id].includes(x.id)).length,2);
 const profit=await api('profit-loss?from=2026-12-01&to=2026-12-31');
 assert.equal(profit.rows.filter(x=>x.direction==='out').reduce((n,x)=>n+Number(x.amount),0),1000);
 assert.equal(profit.rows.filter(x=>x.direction==='in').reduce((n,x)=>n+Number(x.amount),0),300);
 const daily=await account(),date='2026-12-05';
 await daily.api('salary','PUT',{name:'Daily old',date,salaryType:'datewise',amount:700});
 const general={...payment,id:randomUUID(),name:'Daily old',date,payKind:'',period:'',amount:500,purpose:'Daily wage',partyType:'other',expenseCategory:'Payroll'};
 await daily.api('money-report','POST',general);
 const dailyArchive=await daily.api('school-backup');
 await daily.api('report-folders/rename','PUT',{kind:'person',name:'Daily old',newName:'Daily new'});
 const dailyVersion=(await daily.api('money-report')).entries[0].version;
 await daily.api('money-report/'+general.id,'DELETE',{version:dailyVersion});
 await daily.api('school-restore','POST',dailyArchive);
 const dayReport=await daily.api('money-report');
 assert.equal(dayReport.automaticSalaryPayments.length,1,'restored eligible date-wise general wage should count towards renamed salary');
 assert.equal(dayReport.automaticSalaryPayments[0].name,'Daily new');
 console.log('PASS restored deleted payroll uses surviving renamed salary identity.');
})().catch(e=>{console.error(e);process.exitCode=1;});
