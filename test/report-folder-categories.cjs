'use strict';
const assert=require('node:assert/strict'),{randomUUID}=require('node:crypto'),jpeg=require('jpeg-js'),{chromium}=require('playwright-core'),{todayInIndia}=require('../school-data');
assert.equal(process.env.RF_DISPOSABLE,'yes');assert.equal(new URL(process.env.DATABASE_URL).hostname,'127.0.0.1');
const base='http://127.0.0.1:'+(process.env.PORT||5091)+'/',today=todayInIndia(),photo='data:image/jpeg;base64,'+jpeg.encode({width:100,height:100,data:Buffer.alloc(40000,220)},80).data.toString('base64');
(async()=>{
 let token='';const email=randomUUID()+'@example.invalid',pass=randomUUID();
 async function api(path,method='GET',body){const response=await fetch(base+'api/'+path,{method,headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},body:body===undefined?undefined:JSON.stringify(body)});const data=await response.json();assert(response.ok,path+' '+response.status+' '+JSON.stringify(data));return data;}
 await api('auth/signup','POST',{email,pass,inviteCode:process.env.SIGNUP_CODE});token=(await api('auth/login','POST',{email,pass})).token;
 await api('staff-attendance/directory-categories','POST',{label:'Office Team'});
 const staff=async(name,code,role,directoryCategory)=>api('staff-attendance/staff','POST',{name,code,role,directoryCategory,photo,consent:true,embedding:Array(1024).fill(.5),model:'human-3.3.6-faceres'});
 await staff('Teacher Existing','T1','TGT');await staff('Driver Existing','D1','Driver');await staff('Office Existing','O1','Teacher','office team');
 const add=(name,staffRef,partyType,expenseCategory,extra={})=>api('money-report','POST',{id:randomUUID(),name,staffRef,partyType,expenseCategory,direction:'out',amount:100,date:today,time:'00:00',mode:'Cash',purpose:'Old payment',...extra});
 await add('Teacher Existing','T1','staff','');await add('Driver Existing','D1','staff','');await add('Office Existing','O1','staff','');
 await add('Legacy Staff','L1','staff','');
 await add('Petrol Bike','','other','Fuel');
 await add('Petrol Bike','','other','Fuel',{date:'2025-01-01'});
 await add('Mixed Vendor','','other','Fuel');await add('Mixed Vendor','','other','Stationery',{date:'2025-01-01'});
 await add('Office Exp','','other','');
 await add('Refund Person','','other','',{direction:'in'});
 const before=await api('money-report');assert.equal(before.entries.length,10);assert.equal(before.registeredStaff.find(x=>x.staffRef==='O1').directoryCategoryLabel,'Office Team');
 const browser=await chromium.launch({executablePath:process.env.CHROME,args:[...(await import('@sparticuz/chromium')).default.args,'--no-sandbox']});
 try{
 const ctx=await browser.newContext({viewport:{width:1366,height:900}});await ctx.route('**/*',r=>r.request().url().startsWith(base)?r.continue():r.abort());const p=await ctx.newPage();p.setDefaultTimeout(20000);const errors=[];p.on('pageerror',e=>errors.push(e.message));p.on('dialog',d=>d.accept());
 await p.goto(base);await p.fill('#loginEmail',email);await p.fill('#loginPassword',pass);await p.click('#loginForm [type=submit]');await p.waitForSelector('#newStudent');await p.click('#navAccountSectionBtn');await p.click('#navShowReportBtn');await p.selectOption('#reportPeriod','all');await p.waitForFunction(()=>ledgerFolders.textContent.includes('Mixed Vendor')&&reportOut.textContent==='₹900');
 const check=async(id,name)=>{const section=p.locator('[data-folder-category="'+id+'"]');assert.equal(await section.count(),1,id);assert.equal(await section.locator('button').filter({hasText:name}).count(),1,name);assert.equal(await p.locator('#ledgerFolders button').filter({hasText:name}).count(),1,name);};
 for(const [id,name] of [['staff:teacher','Teacher Existing'],['staff:driver','Driver Existing'],['staff:office team','Office Existing'],['staff:unclassified','Legacy Staff'],['expense:fuel','Petrol Bike'],['other:multiple','Mixed Vendor'],['other:general','Office Exp'],['other:people','Refund Person']])await check(id,name);
 assert.equal(await p.locator('#ledgerFolders button').count(),8);assert.equal(await p.locator('#reportIn').textContent(),'₹100');assert.equal(await p.locator('#reportNet').textContent(),'-₹800');
 await p.selectOption('#reportPeriod','today');await p.waitForFunction(()=>reportOut.textContent==='₹700');await check('other:multiple','Mixed Vendor');
 await p.locator('#ledgerFolders button').filter({hasText:'Teacher Existing'}).click();await p.waitForFunction(()=>reportLocationTrail.textContent.includes('Teacher / Teacher Existing'));await p.waitForFunction(()=>reportRows.textContent.includes('Old payment'));await p.click('#allFolders');await p.waitForSelector('[data-folder-category="staff:driver"]');
 await p.fill('#reportSearch','Petrol');await p.waitForFunction(()=>ledgerFolders.querySelectorAll('button').length===1);await check('expense:fuel','Petrol Bike');await p.fill('#reportSearch','');
 await p.setViewportSize({width:390,height:844});await p.waitForSelector('[data-folder-category="staff:teacher"]');assert(await p.locator('#ledgerFolders').evaluate(e=>e.scrollWidth<=e.clientWidth+2));
 await p.setViewportSize({width:320,height:740});assert(await p.locator('#ledgerFolders').evaluate(e=>e.scrollWidth<=e.clientWidth+2));
 const after=await api('money-report');assert.deepEqual(after.entries,before.entries);assert.deepEqual(errors,[]);
 console.log('PASS existing staff by exact role/custom category, unlinked staff, expenses and multi-category folders, date/search stability, folder navigation, mobile, unchanged cash rows.');
 }finally{await browser.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
