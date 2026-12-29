'use strict';
const assert=require('node:assert/strict'),{randomUUID}=require('node:crypto'),{chromium}=require('playwright-core'),{Client}=require('pg'),school=require('../school-data'),academic=require('../academic-session');
assert.equal(process.env.RF_DISPOSABLE,'yes');assert.equal(new URL(process.env.DATABASE_URL).hostname,'127.0.0.1');
const base='http://127.0.0.1:'+(process.env.PORT||5091)+'/',today=school.todayInIndia(),ay=academic.yearLabel(academic.yearForDate());
async function call(token,path,method='GET',body,status){const r=await fetch(base+'api/'+path,{method,headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},body:body===undefined?undefined:JSON.stringify(body)});const j=await r.json();assert(status?r.status===status:r.ok,path+' '+r.status+' '+JSON.stringify(j));return j;}
async function create(){const email=randomUUID()+'@example.invalid',pass=randomUUID();await call('','auth/signup','POST',{email,pass,inviteCode:process.env.SIGNUP_CODE});const {token}=await call('','auth/login','POST',{email,pass});return {email,pass,token,api:(...a)=>call(token,...a)};}
(async()=>{
 const {email,pass,token,api}=await create(),other=await create(),id=randomUUID(),payment=randomUUID();
 await api('school-records','PUT',{version:0,payload:{classes:['LKG'],cards:[],templates:{},fees:{LKG:12000}}});
 await api('students','POST',{students:[{id,studentName:'History Pupil',fatherName:'History Parent',classSection:'LKG',newAdmission:false,feeAmount:12000}]});
 await api('fee-ledger/'+id+'/payments','POST',{academicYear:ay,paymentDate:today,paymentTime:'00:00',paymentMode:'Cash',amount:500,requestId:payment,paymentComponent:'regular',billingMonth:'auto'});
 const entry=(name)=>({id:randomUUID(),name,purpose:'History test',date:today,time:'00:00',mode:'Cash',direction:'in',amount:123});
 await api('money-report','POST',entry('History cash'));await other.api('money-report','POST',entry('Other school'));
 const old=await api('audit-events?hideSettings=1');assert(old.total>=3);
 const otherBefore=await other.api('audit-events');
 await api('audit-events','DELETE',undefined,400);await call('','audit-events','DELETE',{confirm:true},401);
 const demo=(await call('','auth/login','POST',{email:'demo@school.com',pass:'demo'})).token;
 await call(demo,'audit-events','DELETE',{confirm:true},403);
 assert.equal((await api('audit-events?hideSettings=1')).total,old.total);
 const browser=await chromium.launch({executablePath:process.env.CHROME,args:[...(await import('@sparticuz/chromium')).default.args,'--no-sandbox']});
 try{
 const ctx=await browser.newContext({viewport:{width:1366,height:900}});await ctx.route('**/*',r=>r.request().url().startsWith(base)?r.continue():r.abort());const p=await ctx.newPage();p.setDefaultTimeout(20000);const errors=[];p.on('pageerror',e=>errors.push(e.message));
 let approve=false;const confirmations=[];p.on('dialog',d=>{confirmations.push(d.message());return d.type()==='confirm'&&!approve?d.dismiss():d.accept();});
 await p.goto(base);await p.fill('#loginEmail',email);await p.fill('#loginPassword',pass);await p.click('#loginForm [type=submit]');await p.waitForSelector('#newStudent');await p.click('#navShowActivityHistoryBtn');await p.waitForSelector('#auditClearHistory:enabled');
 const ledger=await api('fee-ledger/'+id+'?compact=1'),report=await api('money-report'),roster=await api('students');
 const visibleBeforeCancel=(await api('audit-events?hideSettings=1')).total;await p.click('#auditClearHistory');assert.equal((await api('audit-events?hideSettings=1')).total,visibleBeforeCancel);
 approve=true;
 const response=p.waitForResponse(r=>r.request().method()==='DELETE'&&r.url().endsWith('/api/audit-events'));await p.click('#auditClearHistory');assert.equal((await response).status(),200);await p.waitForFunction(()=>activityHistoryView.textContent.includes('0 changes')&&document.querySelector('#auditClearHistory')&&!auditClearHistory.disabled);
 for(const path of ['audit-events','audit-events?hideSettings=1','audit-events?category=fee','audit-events?studentId='+id])assert.equal((await api(path)).total,0,path);
 assert.deepEqual((await other.api('audit-events')).events,otherBefore.events);
 assert.deepEqual((await api('fee-ledger/'+id+'?compact=1')).payments,ledger.payments);
 assert.deepEqual((await api('money-report')).entries,report.entries);
 assert.deepEqual((await api('students')).students??await api('students'),roster.students??roster);
 const db=new Client({connectionString:process.env.DATABASE_URL});await db.connect();
 try{const rows=(await db.query('SELECT id,entity_type FROM audit_events WHERE user_email=$1',[email])).rows;assert(rows.length>old.total);assert(rows.some(x=>x.entity_type==='activity_history_clear'));assert(old.events.every(x=>rows.some(r=>String(r.id)===String(x.id))));}finally{await db.end();}
 await p.reload();await p.waitForSelector('#newStudent');if(!await p.isVisible('#activityHistoryView'))await p.click('#navShowActivityHistoryBtn');await p.waitForFunction(()=>activityHistoryView.textContent.includes('0 changes'));
 await api('money-report','POST',entry('Fresh activity'));await p.click('#auditRefresh');await p.waitForFunction(()=>activityHistoryView.textContent.includes('1 changes'));assert.equal((await api('audit-events')).total,1);
 await p.setViewportSize({width:390,height:844});assert(await p.isVisible('#auditClearHistory'));assert(await p.locator('.audit-head').evaluate(e=>e.scrollWidth<=e.clientWidth+2));
 assert(confirmations.some(t=>t.includes('Internal audit records are retained')));assert.deepEqual(errors,[]);
 console.log('PASS actual admin clear/cancel/reload, new activity, hidden and filtered history, fee receipts/cash/roster unchanged, append-only audit retained, tenant isolation, unauthorized/demo denied, mobile control.');
 }finally{await browser.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
