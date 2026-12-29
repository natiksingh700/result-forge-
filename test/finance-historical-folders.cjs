'use strict';
const assert=require('node:assert/strict'),{randomUUID,createHmac}=require('node:crypto');
assert.equal(process.env.RF_DISPOSABLE,'yes');
const base='http://127.0.0.1:'+(process.env.RF_TEST_PORT||5091)+'/api/';
async function account(){
 const email=randomUUID()+'@example.invalid',pass=randomUUID();let token='';
 async function api(path,method='GET',body,status){const r=await fetch(base+path,{method,headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},body:body===undefined?undefined:JSON.stringify(body)});const j=await r.json();assert(status?r.status===status:r.ok,path+' '+r.status+' '+JSON.stringify(j));return j;}
 await api('auth/signup','POST',{email,pass,inviteCode:process.env.SIGNUP_CODE});token=(await api('auth/login','POST',{email,pass})).token;
 return {email,pass,api};
}
(async()=>{
 const {api}=await account(),other=await account(),name='Legacy salary rename',newName='Renamed salary',period='2026-12';
 await api('salary','PUT',{name,period,amount:16000});
 const payment={id:randomUUID(),name,direction:'out',payKind:'salary',period,date:'2026-12-01',time:'10:00',amount:1000,mode:'Cash',purpose:'Salary',partyType:'staff',expenseCategory:'Payroll'};
 await api('money-report','POST',payment);
 const old=await api('school-backup');
 // Simulate the original signed v2 archive that predates alias metadata.
 for(const r of old.archive.data.school_salaries)delete r.former_parties;
 old.signature=createHmac('sha256',process.env.AUTH_TOKEN_SECRET).update('ResultForge backup v2\n'+JSON.stringify(old.archive)).digest('hex');
 await api('report-folders/rename','PUT',{kind:'person',name,newName});
 // Clear All remains the existing operation; persisted aliases must protect
 // obligations without depending on activity history being present.
 await api('audit-events','DELETE',{confirm:true});
 const restored=await api('school-restore','POST',old);
 assert(restored.conflicts.some(x=>x.includes('salary setup was renamed or linked')));
 let report=await api('money-report');assert.equal(report.salaries.length,1);assert.equal(report.salaries[0].name,newName);assert.equal(Number(report.salaries[0].amount),16000);assert.equal(report.entries.filter(x=>x.id===payment.id).length,1);
 await api('report-folders/rename','PUT',{kind:'person',name:newName,newName:'Latest salary'});
 await api('audit-events','DELETE',{confirm:true});
 await api('school-restore','POST',old);
 assert.equal((await api('money-report')).salaries.length,1);
 // Even if the user deliberately restores a different historical folder name,
 // an exact independent salary on another school remains completely separate.
 await other.api('salary','PUT',{name,period,amount:16000});
 assert.equal((await other.api('money-report')).salaries[0].name,name);
 await api('report-folders/rename','PUT',{kind:'cashbook',name:'Expenses',newName:'My cashbook'});
 const manual={...payment,id:randomUUID(),payKind:'',period:'',name:'Vendor',partyType:'other',expenseCategory:' my   CASHbook '};
 const error=await api('money-report','POST',manual,409);
 assert(error.error.includes('main school cash book'));
 await api('money-report','POST',{...manual,expenseCategory:'Expenses'});
 await api('money-report/'+manual.id,'PUT',{...manual,version:1},409);
 await other.api('money-report','POST',manual); // custom label reserved only for its own school
 report=await api('money-report');assert.equal(report.cashbookName,'My cashbook');
 assert.equal(report.entries.filter(e=>e.id===manual.id)[0].expenseCategory,'Expenses');
 // Net cash remains exactly the two original actual payments.
 const pl=await api('profit-loss?from=2026-12-01&to=2026-12-31');
 assert.equal(pl.rows.filter(r=>r.direction==='out').reduce((n,r)=>n+Number(r.amount),0),2000);
 // Emulate a rename made before the schema upgrade: the old audit event
 // is the only available relationship. Its signed historical backup is safe.
 const legacy=await account(),legacyName='Old pre-upgrade name';
 await legacy.api('salary','PUT',{name:legacyName,period,amount:9000});
 const legacyBackup=await legacy.api('school-backup');
 await legacy.api('report-folders/rename','PUT',{kind:'person',name:legacyName,newName:'Pre-upgrade renamed'});
 const {Client}=require('pg'),db=new Client({connectionString:process.env.DATABASE_URL});
 assert.equal(new URL(process.env.DATABASE_URL).hostname,'127.0.0.1');
 await db.connect();
 try{await db.query("UPDATE school_salaries SET former_parties='{}' WHERE user_email=$1",[legacy.email]);}finally{await db.end();}
 const replay=await legacy.api('school-restore','POST',legacyBackup);
 assert(replay.conflicts.some(x=>x.includes('salary setup was renamed or linked')));
 assert.equal((await legacy.api('money-report')).salaries.length,1);
 console.log('PASS old signed salary backup retains renamed obligation through chained renames and explicit history clearing; pre-upgrade rename history, cross-school isolation and main cashbook category collision guarded.');
})().catch(e=>{console.error(e);process.exitCode=1;});
