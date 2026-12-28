'use strict';
const assert=require('node:assert/strict'),{randomUUID}=require('node:crypto'),{chromium}=require('playwright-core'),{todayInIndia}=require('../school-data');
assert.equal(process.env.RF_DISPOSABLE,'yes');
const base='http://127.0.0.1:'+ (process.env.PORT||5091)+'/',today=todayInIndia();
let token='';
async function api(path,m='GET',body,auth=token){const r=await fetch(base+'api/'+path,{method:m,headers:{Authorization:'Bearer '+auth,'Content-Type':'application/json'},body:body===undefined?undefined:JSON.stringify(body)});const d=await r.json();assert(r.ok,path+' '+r.status+' '+JSON.stringify(d));return d;}
(async()=>{
 const email=randomUUID()+'@example.invalid',pass=randomUUID();await api('auth/signup','POST',{email,pass,inviteCode:process.env.SIGNUP_CODE});token=(await api('auth/login','POST',{email,pass})).token;await api('settings','POST',{school_name:'QA School'});
 const entry=(name,ref,amount,direction='out')=>({id:randomUUID(),partyType:'other',name,staffRef:ref,direction,amount,date:today,time:'00:00',mode:'Cash',purpose:'Existing test entry'});
 await api('money-report','POST',entry('Neha Books','Vendor-1',500));
 await api('money-report','POST',entry('Same Name','A',100));
 await api('money-report','POST',entry('Same Name','B',100));
 const browser=await chromium.launch({executablePath:process.env.CHROME,args:[...(await import('@sparticuz/chromium')).default.args,'--no-sandbox']});
 try{
  const c=await browser.newContext({viewport:{width:1366,height:900}});await c.route('**/*',r=>r.request().url().startsWith(base)?r.continue():r.abort());const p=await c.newPage();p.setDefaultTimeout(15000);const errors=[];p.on('pageerror',e=>errors.push(e.message));p.on('dialog',d=>d.accept().catch(()=>{}));
  await p.goto(base);await p.fill('#loginEmail',email);await p.fill('#loginPassword',pass);await p.click('#loginForm [type=submit]');await p.waitForSelector('#newStudent');await p.waitForFunction(()=>localStorage.getItem('instName_'+sessionStorage.currentUser)==='QA School');
  await p.click('#navAccountSectionBtn');await p.click('#navShowReportBtn');await p.waitForFunction(()=>ledgerFolders.textContent.includes('Neha Books'));
  const field=n=>'#reportForm [name='+n+']',add=()=>p.click('#reportAdd'),save=async()=>{await p.click('#reportForm button[type=submit]');await p.waitForSelector('#reportDialog',{state:'hidden'});},back=()=>p.click('#allFolders');
  await add();assert.equal(await p.locator('#reportParty').textContent(),'From (person / item)');assert.equal(await p.locator('#reportSchoolPartyTitle').textContent(),'To (school)');assert.equal(await p.inputValue('#reportSchoolParty'),'QA School');assert(await p.locator('#reportSchoolParty').evaluate(e=>e.readOnly));
  await p.fill(field('name'),'  neha  books  ');await p.dispatchEvent(field('name'),'change');assert.equal(await p.inputValue(field('name')),'Neha Books');assert.equal(await p.inputValue(field('staffRef')),'Vendor-1');assert((await p.locator('#reportPersonFolderHint').innerText()).includes('existing folder'));
  await p.fill(field('purpose'),'Incoming refund');await p.fill(field('amount'),'250');await save();await p.waitForFunction(()=>reportIn.textContent==='₹250');
  let r=await api('money-report');assert.equal(r.entries.filter(e=>e.name==='Neha Books'&&e.staffRef==='Vendor-1').length,2);
  assert.equal(await p.locator('#ledgerFolders button').filter({hasText:'Neha Books'}).count(),1);await p.locator('#reportRows button').filter({hasText:'Incoming refund'}).click();assert((await p.locator('#reportDetails').innerText()).includes('From'));assert((await p.locator('#reportDetails').innerText()).includes('QA School'));await p.click('#reportClose');
  await add();await p.check(field('direction')+'[value=out]');assert.equal(await p.locator('#reportParty').textContent(),'To (person / item)');assert.equal(await p.locator('#reportSchoolPartyTitle').textContent(),'From (school)');
  await p.fill(field('name'),'New Stationery');assert((await p.locator('#reportPersonFolderHint').innerText()).includes('new folder'));await p.fill(field('purpose'),'Stationery purchase');await p.fill(field('amount'),'300');await save();
  await p.waitForFunction(()=>ledgerFolders.textContent.includes('New Stationery'));assert.equal(await p.locator('#ledgerFolders button').filter({hasText:'New Stationery'}).count(),1);
  await p.locator('#ledgerFolders button').filter({hasText:'New Stationery'}).click();await p.waitForFunction(()=>reportFolderTitle.textContent==='New Stationery');await p.waitForFunction(()=>document.querySelector('#reportRows').textContent.includes('From: QA School → To: New Stationery'));
  await add();assert.equal(await p.locator('#reportParty').textContent(),'To (person / item)');await p.check(field('direction')+'[value=out]');assert.equal(await p.locator('#reportParty').textContent(),'From (person / item)');assert.equal(await p.locator('#reportSchoolPartyTitle').textContent(),'To (school)');await p.fill(field('purpose'),'Return of excess');await p.fill(field('amount'),'50');await save();await p.waitForFunction(()=>reportRows.textContent.includes('Return of excess'));await back();
  await add();await p.fill(field('name'),'Same Name');await p.fill(field('purpose'),'Namesake check');await p.fill(field('amount'),'25');await p.click('#reportForm [type=submit]');await p.waitForFunction(()=>document.querySelector('#reportError').textContent.includes('More than one folder'));const options=await p.locator('#reportExistingPerson option').evaluateAll(opts=>opts.map(x=>({v:x.value,t:x.textContent})));await p.selectOption('#reportExistingPerson',options.find(x=>x.t.includes('Same Name')&&x.t.endsWith('B')).v);assert.equal(await p.inputValue(field('staffRef')),'B');await save();
  r=await api('money-report');assert.equal(r.entries.filter(e=>e.purpose==='Namesake check'&&e.staffRef==='B').length,1);assert.equal(r.entries.length,7);assert.equal(r.entries.reduce((sum,e)=>sum+Number(e.amount),0),1325);
  await p.setViewportSize({width:390,height:844});await add();assert(await p.isVisible('#reportSchoolParty'));assert(await p.isVisible('#reportExistingPerson'));assert(await p.evaluate(()=>document.querySelector('#reportDialog').scrollWidth<=document.querySelector('#reportDialog').clientWidth+2));await p.click('#reportClose');
  assert.deepEqual(errors,[]);
  console.log('PASS desktop and phone From/To fields swap with direction and folder perspective; case-insensitive existing match and ID, new folder, namesake selection, original cash entries only.');
 }finally{await browser.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
