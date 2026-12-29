'use strict';
const assert=require('node:assert/strict'),{randomUUID}=require('node:crypto'),{chromium}=require('playwright-core'),school=require('../school-data'),calendar=require('../school-calendar');
assert.equal(process.env.RF_DISPOSABLE,'yes');assert.equal(new URL(process.env.DATABASE_URL).hostname,'127.0.0.1');
const base='http://127.0.0.1:'+(process.env.PORT||5091)+'/',date=school.todayInIndia(),prior=calendar.startYear(date)-1,ay=prior+'-'+(prior+1);
async function account(){const email=randomUUID()+'@example.invalid',pass=randomUUID();let token='';async function req(path,method='GET',body,status){const r=await fetch(base+'api/'+path,{method,headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},body:body===undefined?undefined:JSON.stringify(body)});const j=await r.json();assert(status?r.status===status:r.ok,path+' '+r.status+' '+JSON.stringify(j));return j;}await req('auth/signup','POST',{email,pass,inviteCode:process.env.SIGNUP_CODE});token=(await req('auth/login','POST',{email,pass})).token;return {email,pass,req,token};}
(async()=>{
 const a=await account(),b=await account(),sid=randomUUID();
 await a.req('students','POST',{students:[{id:sid,studentName:'Same Name',fatherName:'QA Parent',classSection:'5TH',feeAmount:12000,newAdmission:false}]});
 const before=await a.req('fee-ledger/class-summary'),original=before.students.find(s=>s.student_id===sid);
 const name='Same Name',body={partyType:'former-due',id:randomUUID(),direction:'in',purpose:'Last Year Due',name,amount:500,date,time:'00:00',mode:'Cash',reference:'QA reference',notes:'Prior school fee'};
 const first=await a.req('money-report','POST',body,201);assert.equal(first.entry.formerDueYear,ay);
 const retry=await a.req('money-report','POST',body,200);assert(retry.skipped);
 await a.req('money-report','POST',{...body,amount:501},409);await a.req('money-report','POST',{...body,id:randomUUID(),direction:'out'},400);
 await a.req('money-report/'+body.id,'PUT',{...body,version:first.entry.version,partyType:'other'},409);
 await a.req('fee-ledger/'+sid+'/convert-report','POST',{reportEntryId:body.id,version:first.entry.version},400);
 const old=await a.req('fee-ledger/last-year-due');assert.equal(old.formerCollections.length,1);assert.equal(old.formerCollections[0].name,name);assert(!old.students.some(s=>s.id===sid));
 assert.equal((await b.req('fee-ledger/last-year-due')).formerCollections.length,0);
 await b.req('fee-ledger/last-year-due/former-receipt/'+body.id,'GET',undefined,404);
 const r=await a.req('fee-ledger/last-year-due/former-receipt/'+body.id);assert.equal(r.versions[0].student.name,name);assert.equal(r.versions[0].fields.academic_year,ay);
 assert.deepEqual((await a.req('fee-ledger/class-summary')).students.find(s=>s.student_id===sid),original);
 const report=await a.req('money-report');assert.equal(report.entries.length,1);assert.equal(report.entries[0].formerDueYear,ay);assert.equal(Number(report.entries[0].amount),500);assert(!report.directory.some(x=>x.name===name));
 const d=await a.req('money-report','POST',{...body,id:randomUUID(),partyType:'other',purpose:'Ordinary income',amount:100},201);
 const preview=await a.req('report-folders/delete','POST',{kind:'person',name,staffRef:'',preview:true});assert.equal(preview.entries,1);
 await a.req('report-folders/delete','POST',{kind:'person',name,staffRef:'',confirmation:preview.confirmation});assert.equal((await a.req('fee-ledger/last-year-due')).formerCollections.length,1);
 const archive=await a.req('school-backup');assert(archive.archive.data.report_entries.some(x=>x.id===body.id&&x.former_due_year===ay));
 const restored=await a.req('school-restore','POST',archive,201);assert.deepEqual(restored.conflicts,[]);
 console.log('PASS former name-only payment, retry, exact year, original receipt, no active fee/roster mutation, tenant and folder isolation, signed backup');
 const browser=await chromium.launch({executablePath:process.env.CHROME,args:[...(await import('@sparticuz/chromium')).default.args,'--no-sandbox']});
 try{for(const mobile of [false,true]){
  const ctx=await browser.newContext(mobile?{viewport:{width:390,height:844},isMobile:true,hasTouch:true,userAgent:'Mozilla/5.0 (Linux; Android 15) AppleWebKit/537.36 Chrome/131.0 Mobile Safari/537.36 ResultForgeAndroid/1.0.2'}:{viewport:{width:1366,height:900}});
  await ctx.route('**/*',r=>r.request().url().startsWith(base)?r.continue():r.abort());const p=await ctx.newPage();p.on('dialog',d=>d.accept());p.setDefaultTimeout(20000);const errors=[];p.on('pageerror',e=>errors.push(e.message));await p.goto(base);await p.fill('#loginEmail',a.email);await p.fill('#loginPassword',a.pass);await p.click('#loginForm button[type=submit]');await p.waitForSelector(mobile?'#rfAppHub':'#newStudent');
  if(mobile){await p.getByText('Got it',{exact:true}).click({timeout:2000}).catch(()=>{});await p.click('#rfAppBottom [data-group=accounts]');await p.click('[data-rf-route=navShowReportBtn]');}else{await p.click('#navAccountSectionBtn');await p.click('#navShowReportBtn');}
  await p.click('#reportAdd');
  if(mobile){await p.selectOption('#reportPartyType','student');await p.selectOption('#reportFeeType','former-due');}else await p.selectOption('#reportPartyType','former-due');
  const nm=mobile?'Former Mobile':'Former Desktop';await p.fill('#reportForm [name=name]',nm);assert(!(await p.locator('#reportStudent').isVisible()));await p.fill('#reportForm [name=amount]','750');await p.fill('#reportForm [name=time]','00:00');
  const [pop]=await Promise.all([p.waitForEvent('popup'),p.click('#reportForm button[type=submit]')]);await pop.waitForFunction(()=>document.body.innerText.includes('Last Year Due Payment Receipt'));assert((await pop.locator('body').innerText()).includes(nm));assert((await pop.locator('body').innerText()).includes(ay));await pop.close();
  await p.waitForFunction(n=>document.querySelector('#reportRows').textContent.includes(n),nm);const card=p.locator('#reportRows .mr-entry').filter({hasText:nm});await card.click();await p.waitForSelector('#reportDetails');assert((await p.locator('#reportDetails').innerText()).includes('Former student'));
  await p.click('#reportEdit');assert.equal(await p.inputValue('#reportPartyType'),'former-due');await p.fill('#reportForm [name=amount]','800');const [second]=await Promise.all([p.waitForEvent('popup'),p.click('#reportForm button[type=submit]')]);await second.waitForFunction(()=>document.body.innerText.includes('800'));await second.close();await p.waitForFunction(n=>[...document.querySelectorAll('#reportRows .mr-entry')].some(e=>e.textContent.includes(n)&&e.textContent.includes('800')),nm);
  if(mobile){await p.click('#rfAppBottom [data-group=fees]');await p.click('[data-rf-route=navLastYearDueBtn]');}else{await p.click('#navFeeSectionBtn');await p.click('#navLastYearDueBtn');}
  await p.waitForFunction(n=>document.querySelector('#rfFormerDueList').textContent.includes(n),nm);assert((await p.locator('#rfFormerDueList').innerText()).includes('₹800'));
  assert.deepEqual(errors,[]);await ctx.close();console.log('PASS '+(mobile?'Android via student fee type':'Desktop direct option')+' former receipt by name, edit, synced Last Year Due screen');
 }}finally{await browser.close();}
 const current=(await a.req('money-report')).entries.find(x=>x.id===body.id);await a.req('money-report/'+body.id,'DELETE',{version:current.version});await a.req('money-report','POST',body,409);assert(!(await a.req('fee-ledger/last-year-due')).formerCollections.some(x=>x.id===body.id));console.log('PASS delete removes same receipt from both views, deleted request cannot replay');
})().catch(e=>{console.error(e);process.exitCode=1});
