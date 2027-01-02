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
 const correction={...payload(group,'school','Cash'),newAmount:4500.25,reason:'Wrong amount typed'};
 await b.req('money-report/fee-mode','PUT',correction,409);
 await a.req('money-report/fee-mode','PUT',{...correction,receipts:correction.receipts.slice(1)},409);
 await a.req('money-report/fee-mode','PUT',{...correction,reason:''},400);
 await a.req('money-report/fee-mode','PUT',{...correction,newAmount:'0'},400);
 assert.equal(+row(await report(),'School fee').amount,3000);
 const prior=(await a.req(path)).payments;
 await a.req('money-report/fee-mode','PUT',correction);
 await a.req('money-report/fee-mode','PUT',correction,409);
 const after=(await a.req(path)).payments;
 assert.equal(after.reduce((n,p)=>n+Math.round(Number(p.amount)*100),0),450025);
 assert.equal(row(await report(),'School fee').mode,'Cash');assert.equal(+row(await report(),'School fee').amount,4500.25);
 for(const p of prior){const doc=await a.req('receipt-document?type=school&receipt='+encodeURIComponent(p.receipt_no));assert.equal(doc.state,'CANCELLED');assert.equal(+doc.versions[0].fields.amount,+p.amount);}
 for(const p of after){assert.equal(p.payment_date.slice(0,10),date);assert.equal(p.payment_time,'00:00');assert.equal(p.transaction_id,'QA-RF-1');}
 for(const [kind,purpose] of [['transport','Transportation fee'],['exam','Examination fee'],['material','Material fee'],['uniform','Uniform fee']]){
  const item=row(await report(),purpose),amount=kind==='transport'?1250.75:275.25;
  await a.req('money-report/fee-mode','PUT',{...payload(item,kind,'PhonePe'),newAmount:amount,reason:'Incorrect amount'});
  const saved=row(await report(),purpose);assert.equal(saved.mode,'PhonePe');assert.equal(+saved.amount,amount);assert.equal(saved.date,item.date);
  if(kind!=='transport'){assert.equal(saved.receipt,item.receipt);const doc=await a.req('receipt-document?type='+kind+'&receipt='+encodeURIComponent(item.receipt));assert.equal(+doc.versions[0].fields.amount,500);assert.equal(+doc.versions.at(-1).fields.amount,amount);}
 }
 console.log('PASS grouped school/transport and exam/uniform/material amount corrections, receipt archive/revision, no duplicate cash, cross-school/stale, zero/blank reason rejected');
 // Independently exercise annual fee and late-fee allocation and actual student portal.
 const kid=randomUUID(),annualPath='fee-ledger/'+kid;
 await b.req('school-records','PUT',{version:0,payload:{classes:['LKG'],cards:[],templates:{},fees:{LKG:12000}}});
 await b.req('students','POST',{students:[{id:kid,studentName:'Annual QA',fatherName:'Annual Parent',classSection:'LKG',newAdmission:false,feeAmount:12000,usesTransport:true,address:'North'}]});
 const db=new (require('pg').Pool)({connectionString:process.env.DATABASE_URL,ssl:false});
 try{
  await db.query("INSERT INTO user_settings(email,regular_fee_modes) VALUES($1,$2::jsonb) ON CONFLICT(email) DO UPDATE SET regular_fee_modes=excluded.regular_fee_modes",[b.email,JSON.stringify({[year]:'annual',['transport:'+year]:'annual'})]);
  await b.req('transport-ledger/route-fee','PUT',{routeKey:'North',year,basis:'monthly',rate:1000,months:12});
  await b.req(annualPath+'/payments','POST',{...payment,requestId:randomUUID(),amount:2000,billingMonth:null});
  await b.req('transport-ledger/'+kid+'/payments','POST',{...payment,requestId:randomUUID(),amount:1000,billingMonth:null});
  const annualReport=()=>b.req('money-report');
  const annualRow=row(await annualReport(),'School fee');assert.equal(annualRow.feeMode,'annual');
  const change={...payload(annualRow,'school','UPI'),newAmount:3200.50,reason:'Annual amount correction'};
  await db.query("INSERT INTO rf_school_feature_locks(user_email,feature) VALUES($1,'regular_fee')",[b.email]);await b.req('money-report/fee-mode','PUT',change,423);await db.query("DELETE FROM rf_school_feature_locks WHERE user_email=$1 AND feature='regular_fee'",[b.email]);
  await b.req('money-report/fee-mode','PUT',change);
  const annualSaved=row(await annualReport(),'School fee');assert.equal(+annualSaved.amount,3200.50);assert.equal(annualSaved.feeMode,'annual');assert.equal(annualSaved.allocations.length,0);
  const busRow=row(await annualReport(),'Transportation fee');await b.req('money-report/fee-mode','PUT',{...payload(busRow,'transport','UPI'),newAmount:600,reason:'Annual transport amount correction'});
  assert.equal((await b.req('transport-ledger/'+kid)).payments[0].billing_month,null);
  const cred=await b.req('portal-admin/credential','POST',{role:'student',memberId:kid,action:'issue'});
  const login=await fetch(base+'api/portal/login',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({role:'student',studentName:'Annual QA',fatherName:'Annual Parent',password:cred.password})});assert(login.ok);const {token}=await login.json();
  const fees=await fetch(base+'api/portal/fees',{headers:{Authorization:'Bearer '+token}});assert(fees.ok);const own=await fees.json(),regular=own.regularFees.find(y=>y.academic_year===ay);assert.equal(regular.paid,3200.50);assert.equal(regular.due,8799.50);
  console.log('PASS annual school/transport, feature lock, student portal updated paid/due and no monthly split');
 }finally{await db.end();}
 const browser=await chromium.launch({executablePath:process.env.CHROME,args:[...(await import('@sparticuz/chromium')).default.args,'--no-sandbox']});
 try{for(const mobile of [false,true]){
  const ctx=await browser.newContext(mobile?{viewport:{width:390,height:844},isMobile:true,hasTouch:true,userAgent:'Mozilla/5.0 (Linux; Android 15) AppleWebKit/537.36 Chrome/131.0 Mobile Safari/537.36 ResultForgeAndroid/1.0.6'}:{viewport:{width:1366,height:900}});
  await ctx.route('**/*',r=>r.request().url().startsWith(base)?r.continue():r.abort());const p=await ctx.newPage();p.on('dialog',d=>d.accept());p.setDefaultTimeout(20000);const errors=[];p.on('pageerror',e=>errors.push(e.message));
  await p.goto(base);await p.fill('#loginEmail',a.email);await p.fill('#loginPassword',a.pass);await p.click('#loginForm button[type=submit]');await p.waitForSelector(mobile?'#rfAppHub':'#newStudent');await p.getByText('Got it',{exact:true}).click({timeout:1500}).catch(()=>{});
  if(mobile){await p.click('#rfAppBottom [data-group=accounts]');const route=p.locator('[data-rf-route=navShowReportBtn]');assert((await route.innerText()).includes('Daily Reports & Entry'));await route.click();}else{if(!await p.locator('#navShowReportBtn').isVisible())await p.click('#navAccountSectionBtn');assert((await p.locator('#navShowReportBtn').innerText()).includes('Daily Reports & Entry'));await p.click('#navShowReportBtn');}
  assert.equal(await p.locator('#reportTitle').innerText(),'Daily Reports & Entry');assert((await p.locator('#reportLocationTrail').innerText()).startsWith('Daily Reports & Entry'));
  const newAmount=mobile?'925.40':'1750.50';
  await p.locator('#reportRows .mr-entry').filter({hasText:'School fee'}).first().click();await p.click('#reportEdit');
  assert(await p.isVisible('#reportFeeEditAmount'));await p.fill('#reportFeeEditAmount',newAmount);await p.fill('#reportFeeEditReason','QA amount correction');await p.click('#reportFeeModeForm button[type=submit]');
  await p.waitForSelector('#reportDialog',{state:'hidden'});const saved=row(await report(),'School fee');assert.equal(+saved.amount,+newAmount);assert.equal(saved.mode,'Cash');
  if(mobile){
   await p.locator('#rfAppBottom [data-group=fees]').click();await p.locator('[data-rf-route=navShowFeeManagerBtn]').click();await p.locator('#feeClassFolderGrid button').first().click();await p.locator('#feeTableBody tr[data-student-id="'+sid+'"]').getByRole('button',{name:'Payment History'}).click();await p.click('#feeLedgerView [data-year]');await p.click('[data-month="'+date.slice(5,7)+'"]');
   await p.locator('[data-edit-cash-amount]').first().click();await p.fill('#ledgerCashAmountDialog [name=amount]','1100.50');await p.fill('#ledgerCashAmountDialog [name=reason]','Correct from student history');await p.click('#ledgerCashAmountDialog button[type=submit]');await p.waitForSelector('#ledgerCashAmountDialog',{state:'detached'});
   const l=await a.req(path+'?compact=1');assert.equal(l.cash_groups.length,1);assert.equal(l.cash_groups[0].amount,1100.50);assert.equal(l.payments.reduce((n,r)=>n+Math.round(Number(r.amount)*100),0),110050);
   assert.equal(l.years[0].late_fee_months.reduce((n,m)=>n+Math.round(Number(m.regular_due)*100),0),1089950);
   assert.equal(+row(await report(),'School fee').amount,1100.50);console.log('PASS student Payment History edit, monthly paid and remaining synchronized');
  }
  assert.deepEqual(errors,[]);await ctx.close();console.log('PASS '+(mobile?'Android':'Desktop')+' Edit Entry changes amount for grouped original payment');
 }}finally{await browser.close();}
 const final=await report();assert.equal(final.entries.reduce((n,r)=>n+Math.round(Number(r.amount)*100),0),360000);
 assert.deepEqual((await a.req('fee-ledger/last-year-due')).formerAccounts.map(x=>[+x.total,+x.paid,+x.remaining]),[[1000,300,700]]);
 console.log('PASS edited amounts counted once, former due untouched');
})().catch(e=>{console.error(e);process.exitCode=1;});
