'use strict';
const assert=require('node:assert/strict'),{randomUUID}=require('node:crypto'),academic=require('../academic-session');
assert.equal(process.env.RF_DISPOSABLE,'yes');const base='http://127.0.0.1:'+(process.env.PORT||5091)+'/',year=academic.yearForDate(),ay=year+'-'+(year+1),date=year+'-12-26';
async function account(){const email=randomUUID()+'@example.invalid',pass=randomUUID();let token='';
 async function api(path,method='GET',body,status){const r=await fetch(base+'api/'+path,{method,headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},body:JSON.stringify(body)});const j=await r.json();assert(status?r.status===status:r.ok,[path,r.status,j.error].join(' '));return j;}
 await api('auth/signup','POST',{email,pass,inviteCode:process.env.SIGNUP_CODE});token=(await api('auth/login','POST',{email,pass})).token;return{api,email,pass};}
(async()=>{
 const a=await account(),b=await account(),sid=randomUUID(),sid2=randomUUID();
 await a.api('students','POST',{students:[{id:sid,studentName:'Uniform Aarav',classSection:'5TH',address:'Nagar',usesTransport:true},{id:sid2,studentName:'Exam Diya',classSection:'UKG',usesTransport:false}]});
 const path='extra-fees/uniform/'+sid,exam='extra-fees/exam/'+sid;
 assert.equal((await a.api('extra-fees/uniform/register')).students.length,2);
 assert.equal((await b.api('extra-fees/uniform/register')).students.length,0);
 const pay={paymentDate:date,paymentTime:'12:30',paymentMode:'Cash',amount:650,uniformSize:28,quantity:1,requestId:randomUUID()};
 const first=await a.api(path+'/payments','POST',pay);assert(first.payment.receipt_no.startsWith('UF-'));
 assert((await a.api(path+'/payments','POST',pay)).skipped);
 await a.api(path+'/payments','POST',{...pay,requestId:randomUUID(),amount:900,uniformSize:32,quantity:2});
 await a.api(path+'/payments','POST',{...pay,requestId:randomUUID(),uniformSize:'bad'},400);
 await b.api(path+'/payments','POST',pay,404);
 await a.api(exam+'/amount','PUT',{academicYear:ay,examTerm:'half-yearly',amount:1000});
 await a.api(exam+'/amount','PUT',{academicYear:ay,examTerm:'yearly',amount:1500});
 for(const [term,amount] of [['half-yearly',500],['half-yearly',250],['yearly',1500]])await a.api(exam+'/payments','POST',{...pay,requestId:randomUUID(),examTerm:term,amount});
 const u=(await a.api('extra-fees/uniform/register')).students.find(s=>s.id===sid);assert.equal(u.count,2);assert.equal(u.quantity,3);assert.equal(u.paid,1550);
 const x=(await a.api('extra-fees/exam/register')).students.find(s=>s.id===sid);assert.deepEqual(x.terms,{'half-yearly':{amount:1000,paid:750},yearly:{amount:1500,paid:1500}});
 const r=await a.api('money-report');assert.equal(r.entries.length,5);assert.equal(r.entries.reduce((n,p)=>n+Number(p.amount),0),3800);assert.equal(r.directory.length,0);
 assert.equal(+(await a.api('fee-ledger/class-summary?year='+year)).students.find(s=>s.student_id===sid).payments_total,0);
 const pl=await a.api('profit-loss?from='+year+'-12-01&to='+year+'-12-31');assert.equal(+pl.rows.find(p=>p.source==='uniform').amount,1550);assert.equal(+pl.rows.find(p=>p.source==='exam').amount,2250);
 const backup=await a.api('school-backup');assert.equal(backup.archive.data.extra_fee_payments.length,5);assert.equal(backup.archive.data.exam_fee_amounts.length,2);assert.deepEqual((await a.api('school-restore','POST',backup)).conflicts,[]);
 await a.api(path+'/payments/'+first.payment.id,'PUT',{paymentMode:'UPI'});assert((await a.api('money-report')).entries.some(p=>p.receipt===first.payment.receipt_no&&p.mode==='UPI'));
 await a.api(path+'/payments/'+first.payment.id,'DELETE');assert.equal((await a.api('extra-fees/uniform/register')).students.find(s=>s.id===sid).paid,900);
 console.log('PASS additional fee API, per-term balances, multi-purchase sizes, idempotency, tenant isolation, backup, mode change/delete, one cashbook entry per receipt');
 const {chromium}=require('playwright-core'),browser=await chromium.launch({executablePath:process.env.CHROME,args:[...(await import('@sparticuz/chromium')).default.args,'--no-sandbox']});
 try{
 const ctx=await browser.newContext({viewport:{width:1366,height:900}});await ctx.route('**/*',r=>r.request().url().startsWith(base)?r.continue():r.abort());
 const p=await ctx.newPage();p.setDefaultTimeout(12000);p.on('dialog',d=>d.accept());const errors=[];p.on('pageerror',e=>{errors.push(e.message);console.log('PAGE ERROR',e.message);});
 await p.goto(base);await p.fill('#loginEmail',a.email);await p.fill('#loginPassword',a.pass);await p.click('#loginForm button[type=submit]');await p.waitForSelector('#newStudent');
 await p.click('#navFeeSectionBtn');await p.click('#navShowUniformBtn');await p.waitForSelector('[data-extra-student="'+sid+'"]');assert.equal(await p.locator('#extraFeeRows tr').count(),2);
 await p.selectOption('#extraFeeClass','5TH');assert.equal(await p.locator('#extraFeeRows tr').count(),1);
 await p.locator('[data-extra-student="'+sid+'"] button').click();
 await p.fill('#extraFeeForm [name=uniformSize]','30');await p.fill('#extraFeeForm [name=quantity]','2');await p.fill('#extraFeeForm [name=amount]','1200');await p.fill('#extraFeeForm [name=paymentDate]',date);
 await p.click('#extraFeeForm button[type=submit]');await p.waitForFunction(()=>extraFeeDetailStatus.textContent.includes('Payment saved'));
 assert((await p.locator('#extraFeeHistory').innerText()).includes('Size 30'));assert((await p.locator('#extraFeeHistory').innerText()).includes('Size 32'));
 await p.click('#navShowExamBtn');await p.waitForSelector('[data-extra-student="'+sid+'"]');await p.locator('[data-extra-student="'+sid+'"] button').click();
 assert.equal(await p.locator('#extraHalfAmount').inputValue(),'1000');assert.equal(await p.locator('#extraYearAmount').inputValue(),'1500');
 await p.fill('#extraHalfAmount','1250');await p.click('#extraSaveAmounts');await p.waitForFunction(()=>extraFeeDetailStatus.textContent.includes('Term fees saved for '));
 await p.selectOption('#extraFeeForm [name=examTerm]','half-yearly');await p.fill('#extraFeeForm [name=amount]','500');await p.fill('#extraFeeForm [name=paymentDate]',date);await p.click('#extraFeeForm button[type=submit]');await p.waitForFunction(()=>extraFeeDetailStatus.textContent.includes('Payment saved'));
 await p.click('#navAccountSectionBtn');await p.click('#navShowReportBtn');await p.selectOption('#reportPeriod','all');await p.waitForSelector('[data-fee-type="uniform"]');
 assert.equal(await p.locator('#feeTypeFolders button').count(),4);
 await p.click('[data-fee-type="uniform"]');await p.waitForFunction(()=>reportFolderTitle.textContent==='Uniform Fee'&&reportIn.textContent==='₹2,100');
 await p.click('#reportAdd');await p.waitForFunction(()=>reportStudent.options.length>1);assert.equal(await p.locator('#reportFeeType').inputValue(),'uniform');
 await p.selectOption('#reportStudent',sid);await p.fill('#reportForm [name=uniformSize]','34');await p.fill('#reportForm [name=quantity]','1');await p.fill('#reportForm [name=amount]','300');await p.fill('#reportForm [name=date]',date);await p.click('#reportForm button[type=submit]');await p.waitForFunction(()=>reportIn.textContent==='₹2,400');
 await p.click('#reportBack');await p.click('[data-fee-type="exam"]');await p.waitForFunction(()=>reportIn.textContent==='₹2,750');await p.click('#reportAdd');await p.waitForFunction(()=>reportStudent.options.length>1);await p.selectOption('#reportStudent',sid2);await p.selectOption('#reportForm [name=examTerm]','yearly');await p.fill('#reportForm [name=amount]','600');await p.fill('#reportForm [name=date]',date);await p.click('#reportForm button[type=submit]');await p.waitForFunction(()=>reportIn.textContent==='₹3,350');
 await p.click('#reportBack');await p.click('[data-fee-type="transport"]');await p.click('#reportAdd');await p.waitForFunction(()=>reportStudent.options.length===2);await p.selectOption('#reportStudent',sid);await p.fill('#reportForm [name=amount]','450');await p.fill('#reportForm [name=date]',date);await p.click('#reportForm button[type=submit]');await p.waitForFunction(()=>reportIn.textContent==='₹450');
 assert.equal((await a.api('transport-ledger/'+sid)).payments.length,1);
 assert.equal((await a.api(path)).payments.length,3);assert.equal((await a.api('extra-fees/exam/'+sid2)).payments.length,1);
 await p.click('#reportBack');await p.click('[data-payment-mode="Cash"]');await p.waitForFunction(()=>reportIn.textContent==='₹6,200');
 for(const width of [1366,390,320]){
  await p.setViewportSize({width,height:900});
  for(const label of ['Uniform fee','Examination fee','Transportation fee']){
   const badges=p.locator('#reportRows .mr-purpose').filter({hasText:label});
   assert(await badges.first().isVisible(),label+' badge');
   const style=await badges.first().evaluate(e=>{const c=getComputedStyle(e);return {size:parseFloat(c.fontSize),weight:Number(c.fontWeight),bg:c.backgroundColor,wrap:c.whiteSpace,overflow:e.scrollWidth>e.clientWidth+1}});
   assert(style.size>=15&&style.weight>=800&&style.bg!=='rgba(0, 0, 0, 0)'&&style.wrap==='normal'&&!style.overflow,JSON.stringify(style));
  }
 }
 await p.setViewportSize({width:1366,height:900});
 await p.locator('#reportRows .mr-entry').filter({has:p.locator('.mr-purpose',{hasText:'Uniform fee'})}).first().click();
 assert(await p.locator('#reportDialog').isVisible());await p.click('#reportClose');
 console.log('PASS persistent prominent fee labels on desktop and mobile with details still functional');
 await p.click('#reportBack');
 await p.setViewportSize({width:390,height:844});await p.waitForFunction(()=>feeTypeFolders.scrollWidth<=feeTypeFolders.clientWidth+1);await p.click('#openNav');await p.click('#navShowUniformBtn');await p.waitForSelector('[data-extra-student="'+sid+'"]');
 assert(await p.isVisible('#extraFeeView'));assert(!(await p.isVisible('#feeFoldersView')));assert.deepEqual(errors,[]);
 console.log('PASS desktop/mobile sidebar, class filter, multiple uniform sizes, exam terms, all three report folders and direct entry sync without double counting');
 }finally{await browser.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
