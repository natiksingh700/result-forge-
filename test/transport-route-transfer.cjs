'use strict';
const assert=require('node:assert/strict'),{randomUUID}=require('node:crypto'),academic=require('../academic-session');
assert.equal(process.env.RF_DISPOSABLE,'yes');const base='http://127.0.0.1:5091/',year=academic.yearForDate(),date=new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Kolkata',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date());
async function account(){const email=randomUUID()+'@example.invalid',pass=randomUUID();let token='';
 async function api(path,method='GET',body,status){const r=await fetch(base+'api/'+path,{method,headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},body:JSON.stringify(body)});const j=await r.json();assert(status?r.status===status:r.ok,[path,r.status,j.error].join(' '));return j;}
 await api('auth/signup','POST',{email,pass,inviteCode:process.env.SIGNUP_CODE});token=(await api('auth/login','POST',{email,pass})).token;return{api,email,pass};}
(async()=>{
 const a=await account(),b=await account(),id=randomUUID(),other=randomUUID(),student={id,studentName:'Route Transfer QA',classSection:'5TH',admitCardNo:'TR-1',fatherName:'Parent',address:'North Route',usesTransport:true};
 await a.api('students','POST',{students:[student,{id:other,studentName:'South Student QA',classSection:'6TH',address:'South Route',usesTransport:true}]});
 const reg=()=>a.api('transport-ledger/register'),path='transport-ledger/'+id;
 const rate=(key,amount)=>a.api('transport-ledger/route-fee','PUT',{routeKey:key,year,basis:'annual',rate:amount});
 await rate('North Route',5000);await rate('South Route',9000);
 const pay=(amount)=>({paymentDate:date,paymentTime:new Intl.DateTimeFormat('en-GB',{timeZone:'Asia/Kolkata',hour:'2-digit',minute:'2-digit',hourCycle:'h23'}).format(new Date()),amount,paymentMode:'Cash',requestId:randomUUID()});
 const first=(await a.api(path+'/payments','POST',pay(1200))).payment;
 await a.api('students/'+id,'PATCH',{...student,address:'South Route'});
 const second=(await a.api(path+'/payments','POST',pay(500))).payment;
 let v=await reg();const north=v.routeCollections.find(r=>r.routeKey==='north route'),south=v.routeCollections.find(r=>r.routeKey==='south route');
 assert.equal(north.paid,1200);assert.equal(south.paid,500);assert.equal(north.students[0].id,id);assert.equal(v.students.find(s=>s.id===id).paid,1700);assert.equal(v.students.find(s=>s.id===id).feeAmount,9000);
 assert(!v.students.some(s=>s.routeKey==='north route'));assert.equal((await b.api('transport-ledger/register')).routeCollections.length,0);
 // Delete and import original JSON receipt after moving routes: restore original receipt attribution.
 await require('./simulate-missing-receipt.cjs')(a.email,'transport_ledger_payments',first.id);assert(!(await reg()).routeCollections.some(r=>r.routeKey==='north route'));
 const imported=await a.api(path+'/import','POST',{payments:[first]});assert.equal(imported.added,1);
 v=await reg();assert.equal(v.routeCollections.find(r=>r.routeKey==='north route').paid,1200);assert.equal(v.routeCollections.find(r=>r.routeKey==='south route').paid,500);
 assert.equal(v.students.find(s=>s.id===id).paid,1700);
 const money=(await a.api('money-report')).entries.filter(p=>p.purpose==='Transportation fee');
 assert.equal(money.reduce((n,p)=>n+Number(p.amount),0),1700);
 assert.deepEqual(money.find(p=>Number(p.amount)===1200).transportRoutes,['North Route']);
 assert.deepEqual(money.find(p=>Number(p.amount)===500).transportRoutes,['South Route']);
 assert.equal((await b.api('money-report')).entries.length,0);
 console.log('PASS original route collections, no duplicate cash, moving student session credit, deleted and restored receipt attribution, account isolation');
 if(!process.env.CHROME)return;
 const {chromium}=require('playwright-core'),browser=await chromium.launch({executablePath:process.env.CHROME,args:[...(await import('@sparticuz/chromium')).default.args,'--no-sandbox']});
 try{
  const ctx=await browser.newContext({viewport:{width:1366,height:900}});await ctx.route('**/*',r=>r.request().url().startsWith(base)?r.continue():r.abort());
  const p=await ctx.newPage();p.setDefaultTimeout(12000);p.on('dialog',d=>d.accept());
  await p.goto(base);await p.fill('#loginEmail',a.email);await p.fill('#loginPassword',a.pass);await p.click('#loginForm button[type=submit]');await p.waitForSelector('#newStudent');
  await p.click('#navFeeSectionBtn');await p.click('#navShowTransportBtn');await p.waitForSelector('#transportRegisterMonth option',{state:'attached'});await p.selectOption('#transportRegisterMonth','');await p.waitForFunction(()=>transportTotalPaid.textContent==='₹1,700');
  await p.click('[data-transport-route="history:north route"]');assert.equal(await p.locator('#transportRoutePaid').innerText(),'₹1,200');assert((await p.locator('#transportCollectionRows').innerText()).includes('Route Transfer QA'));assert((await p.locator('#transportCollectionRows').innerText()).includes('Current roster: South Route'));
  await p.click('#backTransportRoutes');await p.click('[data-transport-route="route:south route"]');assert.equal(await p.locator('#transportRoutePaid').innerText(),'₹500');assert((await p.locator('#transportTableBody').innerText()).includes('₹1,700'));
  await p.click('#navAccountSectionBtn');await p.click('#navShowReportBtn');
  await p.waitForFunction(()=>document.querySelector('#reportRows')?.textContent.includes('1,200'));
  for(const [amount,route] of [['₹1,200','North Route'],['₹500','South Route']]){
   await p.locator('#reportRows .mr-entry').filter({hasText:amount}).click();
   await p.waitForSelector('#reportDialog[open]');
   const field=p.locator('#reportDetails>div').filter({has:p.locator('span').getByText('Route',{exact:true})});
   assert.equal(await field.locator('b').innerText(),route);
   assert.equal(await p.locator('#reportDetails>strong').innerText(),amount);
   await p.keyboard.press('Escape');await p.waitForSelector('#reportDialog',{state:'hidden'});
  }
  console.log('PASS View Report payment detail shows exact original route after student transfer, both actual cash totals intact');
  console.log('PASS browser original route remains accessible even with no current students; new route cash and student session balances shown separately');
 }finally{await browser.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
