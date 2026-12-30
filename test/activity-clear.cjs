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
 const deletes=[];p.on('request',r=>{if(r.method()==='DELETE'&&r.url().endsWith('/api/audit-events'))deletes.push(r.url());});
 await p.goto(base);await p.fill('#loginEmail',email);await p.fill('#loginPassword',pass);await p.click('#loginForm [type=submit]');await p.waitForSelector('#newStudent');await p.click('#navShowActivityHistoryBtn');await p.waitForSelector('#auditRefresh:enabled');
 const ledger=await api('fee-ledger/'+id+'?compact=1'),report=await api('money-report'),roster=await api('students');
 assert.equal(await p.locator('#auditClearHistory').count(),0);
 assert.equal(await p.getByRole('button',{name:/clear.*history/i}).count(),0);
 const beforeRefresh=await api('audit-events?hideSettings=1');await p.click('#auditRefresh');await p.waitForSelector('#auditRefresh:enabled');const afterRefresh=await api('audit-events?hideSettings=1');assert(beforeRefresh.events.every(e=>afterRefresh.events.some(x=>x.id===e.id)));assert.deepEqual(deletes,[]);
 // Compatibility endpoint remains tested directly against isolated data only;
 // there is deliberately no administrator-facing button.
 await api('audit-events','DELETE',{confirm:true});await p.click('#auditRefresh');await p.waitForFunction(()=>activityHistoryView.textContent.includes('0 changes'));
 for(const path of ['audit-events','audit-events?hideSettings=1','audit-events?category=fee','audit-events?studentId='+id])assert.equal((await api(path)).total,0,path);
 assert.deepEqual((await other.api('audit-events')).events,otherBefore.events);
 assert.deepEqual((await api('fee-ledger/'+id+'?compact=1')).payments,ledger.payments);
 assert.deepEqual((await api('money-report')).entries,report.entries);
 assert.deepEqual((await api('students')).students??await api('students'),roster.students??roster);
 const db=new Client({connectionString:process.env.DATABASE_URL});await db.connect();
 try{const rows=(await db.query('SELECT id,entity_type FROM audit_events WHERE user_email=$1',[email])).rows;assert(rows.length>old.total);assert(rows.some(x=>x.entity_type==='activity_history_clear'));assert(old.events.every(x=>rows.some(r=>String(r.id)===String(x.id))));}finally{await db.end();}
 await p.reload();await p.waitForSelector('#newStudent');if(!await p.isVisible('#activityHistoryView'))await p.click('#navShowActivityHistoryBtn');await p.waitForFunction(()=>activityHistoryView.textContent.includes('0 changes'));
 await api('money-report','POST',entry('Fresh activity'));await p.click('#auditRefresh');await p.waitForFunction(()=>activityHistoryView.textContent.includes('1 changes'));assert.equal((await api('audit-events')).total,1);
 await p.setViewportSize({width:390,height:844});assert.equal(await p.locator('#auditClearHistory').count(),0);assert(await p.locator('.audit-head').evaluate(e=>e.scrollWidth<=e.clientWidth+2));
 assert.deepEqual(deletes,[]);assert.deepEqual(errors,[]);
 const mobile=await browser.newContext({viewport:{width:320,height:844},userAgent:'Mozilla/5.0 (Linux; Android 15) AppleWebKit/537.36 Chrome/131.0 Mobile Safari/537.36 ResultForgeAndroid/1.0.2'});await mobile.route('**/*',r=>r.request().url().startsWith(base)?r.continue():r.abort());const q=await mobile.newPage();
 await q.goto(base);await q.fill('#loginEmail',email);await q.fill('#loginPassword',pass);await q.click('#loginForm [type=submit]');await q.waitForSelector('#rfAppBottom');const got=q.getByRole('button',{name:'Got it',exact:true});if(await got.isVisible())await got.click();await q.getByRole('button',{name:'More tools',exact:true}).click();await q.locator('[data-rf-route=navShowActivityHistoryBtn]').click();await q.waitForSelector('#auditRefresh:enabled');assert.equal(await q.locator('#auditClearHistory').count(),0);await q.locator('#activityHistoryView [data-all]').click();await q.waitForSelector('.audit-event');assert((await q.locator('#activityHistoryView').innerText()).includes('Fresh activity'));await mobile.close();

 console.log('PASS no Clear History control or browser delete requests, refresh preserves existing history; legacy isolated API, new activity, append-only audit, tenant isolation and mobile verified.');
 }finally{await browser.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
