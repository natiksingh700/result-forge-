'use strict';
const assert=require('node:assert/strict'),{randomUUID}=require('node:crypto'),{chromium}=require('playwright-core'),school=require('../school-data'),calendar=require('../school-calendar');
assert.equal(process.env.RF_DISPOSABLE,'yes');assert.equal(new URL(process.env.DATABASE_URL).hostname,'127.0.0.1');
const base='http://127.0.0.1:'+(process.env.PORT||5096)+'/',date=school.todayInIndia(),year=calendar.startYear(date),ay=year+'-'+(year+1),previous=(year-1)+'-'+year;
async function account(){const email=randomUUID()+'@example.invalid',pass=randomUUID();let token='';async function req(path,method='GET',body,status){const r=await fetch(base+'api/'+path,{method,headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},body:body===undefined?undefined:JSON.stringify(body)});const j=await r.json();assert(status?r.status===status:r.ok,path+' '+r.status+' '+JSON.stringify(j));return j;}await req('auth/signup','POST',{email,pass,inviteCode:process.env.SIGNUP_CODE});token=(await req('auth/login','POST',{email,pass})).token;return {email,pass,req,token};}
const payload=(row,kind,mode)=>({kind,studentId:row.studentId,year:row.year,amount:row.amount,previousMode:row.mode,mode,receipts:row.receiptRevisions||[{receipt:row.receipt,version:row.version}]});
(async()=>{
 const a=await account(),b=await account(),sid=randomUUID(),path='fee-ledger/'+sid,transport='transport-ledger/'+sid;
 await a.req('school-records','PUT',{version:0,payload:{classes:['LKG'],cards:[],templates:{},fees:{LKG:12000}}});
 await a.req('students','POST',{students:[{id:sid,studentName:'Mode QA',fatherName:'Parent',classSection:'LKG',newAdmission:false,feeAmount:12000,usesTransport:true,address:'North'}]});
 await a.req('transport-ledger/route-fee','PUT',{routeKey:'North',year,basis:'monthly',rate:1000,months:12});
 const payment={academicYear:ay,paymentDate:date,paymentTime:'00:00',paymentMode:'UPI',amount:3000,requestId:randomUUID(),paymentComponent:'regular',billingMonth:'auto',transactionId:'QA-RF-1',remarks:'Mode correction QA'};
 await a.req(path+'/payments','POST',payment);
 await a.req(transport+'/payments','POST',{...payment,requestId:randomUUID()});
 for(const [type,extra] of [['exam',{examTerm:'half-yearly'}],['uniform',{uniformSize:28,quantity:1}],['material',{materialCategory:'Books',materialItem:'Reader',quantity:1}]])await a.req('extra-fees/'+type+'/'+sid+'/payments','POST',{...payment,requestId:randomUUID(),amount:500,...extra});
 const manual=randomUUID(),former=randomUUID();
 await a.req('money-report','POST',{id:manual,partyType:'other',direction:'in',purpose:'General income',name:'Manual QA',amount:123,date,time:'00:00',mode:'UPI'});
 await a.req('fee-ledger/last-year-due/former-account','POST',{requestId:former,academicYear:previous,name:'Former QA',total:1000,amount:300,date,time:'00:00',mode:'UPI'});
 const report=()=>a.req('money-report'),row=(r,p)=>r.entries.find(x=>x.purpose===p),group=row(await report(),'School fee');
 assert(group.receiptRevisions.length>1);
 const correction=payload(group,'school','Cash');
 await b.req('money-report/fee-mode','PUT',correction,409);
 await a.req('money-report/fee-mode','PUT',{...correction,receipts:correction.receipts.slice(1)},409);
 await a.req('money-report/fee-mode','PUT',{...correction,receipts:correction.receipts.map((r,i)=>i===0?{...r,version:r.version+1}:r)},409);
 assert.equal(row(await report(),'School fee').mode,'UPI');
 const prior=(await a.req(path)).payments;
 const db=new (require('pg').Pool)({connectionString:process.env.DATABASE_URL,ssl:false});
 try{for(const feature of ['accounting','regular_fee']){
  await db.query('INSERT INTO rf_school_feature_locks(user_email,feature) VALUES($1,$2)',[a.email,feature]);
  await a.req('money-report/fee-mode','PUT',correction,423);
  await db.query('DELETE FROM rf_school_feature_locks WHERE user_email=$1 AND feature=$2',[a.email,feature]);
 }}finally{await db.end();}
 const corrected=await a.req('money-report/fee-mode','PUT',correction);assert.equal(corrected.receiptCount,group.receiptRevisions.length);
 await a.req('money-report/fee-mode','PUT',correction,409);
 const after=(await a.req(path)).payments;
 for(const p of after){const old=prior.find(x=>x.id===p.id);for(const key of ['amount','receipt_no','payment_date','payment_time','billing_month','manual_allocations','transaction_id','remarks'])assert.deepEqual(p[key],old[key]);assert.equal(p.payment_mode,'Cash');const doc=await a.req('receipt-document?type=school&receipt='+encodeURIComponent(p.receipt_no));assert.equal(doc.versions[0].fields.payment_mode,'UPI');assert.equal(doc.versions.at(-1).fields.payment_mode,'Cash');}
 for(const [kind,purpose] of [['transport','Transportation fee'],['exam','Examination fee'],['material','Material fee'],['uniform','Uniform fee']]){
  const item=row(await report(),purpose);
  await a.req('money-report/fee-mode','PUT',payload(item,kind,'PhonePe'));
  const saved=row(await report(),purpose);
  assert.equal(saved.mode,'PhonePe');assert.equal(saved.receipt,item.receipt);assert.equal(saved.amount,item.amount);
 }
 const browser=await chromium.launch({executablePath:process.env.CHROME,args:[...(await import('@sparticuz/chromium')).default.args,'--no-sandbox']});
 try{for(const mobile of [false,true]){
  const ctx=await browser.newContext(mobile?{viewport:{width:390,height:844},isMobile:true,hasTouch:true,userAgent:'Mozilla/5.0 (Linux; Android 15) AppleWebKit/537.36 Chrome/131.0 Mobile Safari/537.36 ResultForgeAndroid/1.0.2'}:{viewport:{width:1366,height:900}});
  await ctx.route('**/*',r=>r.request().url().startsWith(base)?r.continue():r.abort());const p=await ctx.newPage();p.on('dialog',d=>d.accept());p.setDefaultTimeout(20000);const errors=[];p.on('pageerror',e=>errors.push(e.message));
  await p.goto(base);await p.fill('#loginEmail',a.email);await p.fill('#loginPassword',a.pass);await p.click('#loginForm button[type=submit]');await p.waitForSelector(mobile?'#rfAppHub':'#newStudent');await p.getByText('Got it',{exact:true}).click({timeout:1500}).catch(()=>{});
  if(mobile){await p.click('#rfAppBottom [data-group=accounts]');const route=p.locator('[data-rf-route=navShowReportBtn]');assert((await route.innerText()).includes('Daily Reports & Entry'));await route.click();}else{if(!await p.locator('#navShowReportBtn').isVisible())await p.click('#navAccountSectionBtn');assert((await p.locator('#navShowReportBtn').innerText()).includes('Daily Reports & Entry'));await p.click('#navShowReportBtn');}
  assert.equal(await p.locator('#reportTitle').innerText(),'Daily Reports & Entry');assert((await p.locator('#reportLocationTrail').innerText()).startsWith('Daily Reports & Entry'));
  const next=mobile?'Cheque':'Bank Transfer';
  for(const purpose of ['School fee','Former QA','Manual QA']){
   await p.locator('#reportRows .mr-entry').filter({hasText:purpose}).first().click();await p.click('#reportEdit');
   if(purpose==='School fee'){assert(!await p.isVisible('#reportForm'));assert(!await p.isVisible('#reportDelete'));await p.selectOption('#reportFeeEditMode',next);await p.click('#reportFeeModeForm button[type=submit]');}
   else {await p.selectOption('#reportForm [name=mode]',next);await p.click('#reportForm button[type=submit]');}
   await p.waitForSelector('#reportDialog',{state:'hidden'});
   const saved=(await report()).entries.find(x=>x.purpose===purpose||x.name===purpose);assert.equal(saved.mode,next,purpose);
  }
  assert.deepEqual(errors,[]);await ctx.close();console.log('PASS '+(mobile?'Android':'Desktop')+' Edit Entry changes mode for grouped and manual/former paid entries');
 }}finally{await browser.close();}
 const final=await report();assert.equal(final.entries.reduce((n,r)=>n+Number(r.amount),0),7923);
 assert.deepEqual((await a.req('fee-ledger/last-year-due')).formerAccounts.map(x=>[+x.total,+x.paid,+x.remaining]),[[1000,300,700]]);
 console.log('PASS grouped stale/incomplete and cross-school rejection, all canonical categories, identity/date/allocation and old due/cash unchanged');
})().catch(e=>{console.error(e);process.exitCode=1;});
