'use strict';
const assert=require('node:assert/strict'),{randomUUID}=require('node:crypto'),academic=require('../academic-session');
assert.equal(process.env.RF_DISPOSABLE,'yes');const base='http://127.0.0.1:5091/',year=academic.yearForDate(),ay=year+'-'+(year+1);
async function account(){const email=randomUUID()+'@example.invalid',pass=randomUUID();let token='';
 async function api(path,method='GET',body,status){const r=await fetch(base+'api/'+path,{method,headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},body:JSON.stringify(body)});const j=await r.json();assert(status?r.status===status:r.ok,[path,r.status,j.error].join(' '));return j;}
 await api('auth/signup','POST',{email,pass,inviteCode:process.env.SIGNUP_CODE});token=(await api('auth/login','POST',{email,pass})).token;return{api,email,pass};}
(async()=>{
 const a=await account(),b=await account(),sid=randomUUID(),sid2=randomUUID(),no=randomUUID(),other=randomUUID(),blank=randomUUID();
 await a.api('students','POST',{students:[
  {id:sid,studentName:'Route Aarav',classSection:'5TH',fatherName:'Parent',address:'North Nagar',usesTransport:true},
  {id:sid2,studentName:'Route Diya',classSection:'UKG',fatherName:'Parent',address:' north   NAGAR ',usesTransport:true},
  {id:no,studentName:'No Bus',classSection:'5TH',address:'North Nagar',usesTransport:false},
  {id:other,studentName:'Route Riya',classSection:'6TH',address:'South Nagar',usesTransport:true},
  {id:blank,studentName:'Blank Address',classSection:'1ST',usesTransport:true}
 ]});
 const register=()=>a.api('transport-ledger/register?year='+year);
 let v=await register();assert.equal(v.students.length,4);assert.equal(v.students.filter(s=>s.routeKey==='north nagar').length,2);assert(!v.students.some(s=>s.id===no));
 assert.equal((await b.api('transport-ledger/register')).students.length,0);
 await a.api('transport-ledger/'+no,'GET',undefined,404);
 await a.api('transport-ledger/route-fee','PUT',{routeKey:'North Nagar',year,basis:'monthly',rate:500,months:10});
 await a.api('transport-ledger/route-fee','PUT',{routeKey:'South Nagar',year,basis:'annual',rate:2000});
 await a.api('transport-ledger/route-fee','PUT',{routeKey:'',year,basis:'annual',rate:500},400);
 v=await register();assert(v.students.filter(s=>s.routeKey==='north nagar').every(s=>s.feeAmount===5000));
 let history=await a.api('transport-ledger/'+sid);assert.equal(history.years[0].academic_year,ay);assert.equal(history.years[0].automatic,true);
 const pay={requestId:randomUUID(),academicYear:ay,paymentDate:year+'-12-24',paymentTime:'12:00',amount:1000,paymentMode:'UPI',transactionId:'TF-TEST',voucherData:'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/lF8AAAAASUVORK5CYII='};
 const first=await a.api('transport-ledger/'+sid+'/payments','POST',pay);assert(first.payment.receipt_no.startsWith('TF-'));
 assert((await a.api('transport-ledger/'+sid+'/payments','POST',pay)).skipped);
 const second=await a.api('transport-ledger/'+sid+'/payments','POST',{...pay,requestId:randomUUID(),amount:500});
 await a.api('transport-ledger/'+sid+'/discounts/'+ay+'/12','PUT',{amount:50,category:'General',reason:'QA transport discount'});
 await a.api('transport-ledger/'+sid+'/years/'+ay,'PATCH',{openingBalance:123});
 await a.api('fee-ledger/'+sid+'/payments','POST',{...pay,requestId:randomUUID(),amount:2000});
 v=await register();const aa=v.students.find(s=>s.id===sid);assert.equal(aa.paid,1500);assert.equal(aa.discount,50);assert.equal(aa.feeAmount,5000);
 const school=(await a.api('fee-ledger/class-summary?year='+year)).students.find(s=>s.student_id===sid);assert.equal(+school.payments_total,2000);
 const report=await a.api('money-report');assert.equal(report.entries.reduce((s,x)=>s+Number(x.amount),0),3500);assert.equal(report.entries.filter(x=>x.purpose==='Transportation fee').length,2);
 const pl=await a.api('profit-loss?from='+year+'-12-01&to='+year+'-12-31');assert.equal(pl.rows.filter(x=>x.source==='transport').reduce((s,x)=>s+Number(x.amount),0),1500);
 await a.api('transport-ledger/'+sid+'/payments/'+first.payment.id+'/mode','PUT',{paymentMode:'Card'});
 assert((await a.api('money-report')).entries.some(x=>x.receipt===first.payment.receipt_no&&x.mode==='Card'));
 await b.api('transport-ledger/'+sid+'/payments/'+first.payment.id,'DELETE',undefined,404);
 history=await a.api('transport-ledger/'+sid);assert.equal(+history.years[0].opening_balance,123);assert(history.payments.every(p=>p.voucher_data===pay.voucherData));
 const compact=await a.api('transport-ledger/'+sid+'?compact=1');
 assert(compact.payments.every(p=>p.hasVoucher&&!Object.hasOwn(p,'voucher_data')));
 assert.equal((await a.api('transport-ledger/'+sid+'/payments/'+first.payment.id+'/voucher')).voucher,pay.voucherData);
 await b.api('transport-ledger/'+sid+'/payments/'+first.payment.id+'/voucher','GET',undefined,404);
 const replay=await a.api('transport-ledger/'+sid+'/payments?compact=1','POST',{...pay,paymentMode:'Card'});
 assert(replay.skipped&&replay.payment.hasVoucher&&!Object.hasOwn(replay.payment,'voucher_data'));
 console.log('PASS transport compact history and receipt, voucher retrieval and isolation');
 const imported=await a.api('transport-ledger/'+sid+'/import','POST',history);assert.equal(imported.skipped,2);assert.equal(imported.rejected,0);
 await a.api('transport-ledger/'+sid+'/payments/'+second.payment.id,'DELETE',{reason:'QA cancellation'});assert.equal((await register()).students.find(s=>s.id===sid).paid,1000);
 const backup=await a.api('school-backup');assert.equal(backup.archive.data.transport_ledger_payments.length,1);assert.equal(backup.archive.data.transport_route_rates.length,2);
 assert.deepEqual((await a.api('school-restore','POST',backup)).conflicts,[]);
 console.log('PASS route grouping, rates, independent years/discounts/opening, receipts, dedupe, mode, delete, P&L, account isolation and backup');
 // Independent simulated rollover verifies the transport rate and historical route
 // stay attached to the previous session even while a pupil advances class.
 const roll=await account(),rid=randomUUID();
 await roll.api('students','POST',{students:[{id:rid,studentName:'Rollover Transport',classSection:'PG',address:'Route Z',usesTransport:true}]});
 await roll.api('transport-ledger/route-fee','PUT',{routeKey:'Route Z',year,basis:'monthly',rate:400,months:10});
 const db=new (require('pg').Pool)({connectionString:process.env.DATABASE_URL,ssl:false});
 try{
  await db.query('UPDATE student_session_profiles SET start_year=$2::integer WHERE user_email=$1',[roll.email,year-1]);
  await db.query('UPDATE transport_route_rates SET start_year=$2::integer WHERE user_email=$1',[roll.email,year-1]);
 }finally{await db.end();}
 const next=await roll.api('transport-ledger/register?year='+year);
 assert.equal(next.students[0].classSection,'LKG');assert.equal(next.students[0].feeAmount,4000);
 const past=await roll.api('transport-ledger/register?year='+(year-1));assert.equal(past.students[0].classSection,'PG');assert.equal(past.students[0].feeAmount,4000);
 const both=await roll.api('transport-ledger/'+rid);assert.equal(both.years.length,2);
 assert(both.years.some(y=>y.class_section==='PG'&&y.route_name==='Route Z'));
 console.log('PASS transport route fee carry-forward and historical route/class snapshots across April');

 if(!process.env.CHROME)return;
 const {chromium}=require('playwright-core'),browser=await chromium.launch({executablePath:process.env.CHROME,args:[...(await import('@sparticuz/chromium')).default.args,'--no-sandbox']});
 try{
  const ctx=await browser.newContext({viewport:{width:1366,height:900}});await ctx.route('**/*',r=>r.request().url().startsWith(base)?r.continue():r.abort());
  const p=await ctx.newPage();p.setDefaultTimeout(10000);p.on('dialog',d=>d.type()==='prompt'?d.accept('QA cancellation'):d.accept());const errors=[];p.on('pageerror',e=>{errors.push(e.message);console.log('PAGE ERROR',e.message);});
  await p.goto(base);await p.fill('#loginEmail',a.email);await p.fill('#loginPassword',a.pass);await p.click('#loginForm button[type=submit]');await p.waitForSelector('#newStudent');
  assert(!(await p.isVisible('#navShowTransportBtn')));
  await p.click('#navFeeSectionBtn');assert(await p.isVisible('#navShowFeeManagerBtn'));assert(await p.isVisible('#navShowTransportBtn'));
  assert.equal(await p.getAttribute('#navFeeSectionBtn','aria-expanded'),'true');
  await p.click('#navShowTransportBtn');assert.equal(await p.getAttribute('#navShowTransportBtn','aria-current'),'page');
  await p.locator('[data-transport-route="route:north nagar"]').click();
  await p.selectOption('#transportRegisterMonth','');await p.waitForFunction(()=>transportStudentCount.textContent==='2'&&transportRouteNet.textContent==='₹5,073');
  assert((await p.locator('#transportTableBody').innerText()).includes('Route Diya'));assert(!(await p.locator('#transportTableBody').innerText()).includes('No Bus'));
  await p.selectOption('#transportFeeBasis','monthly');await p.fill('#transportFeeAmount','600');await p.selectOption('#transportFeeMonths','10');await p.click('#saveTransportRate');
  await p.waitForFunction(()=>transportRouteNet.textContent==='₹6,073');
  // Restore the deliberate legacy manual balance to a realistic test amount before an additional receipt.
  await a.api('transport-ledger/'+sid+'/years/'+ay,'PATCH',{openingBalance:5000});await p.evaluate(()=>window.dispatchEvent(new Event('focus')));
  await p.locator('#transportTableBody tr').filter({hasText:'Route Aarav'}).getByRole('button',{name:'Payment History'}).click();await p.waitForSelector('#feeLedgerView [data-year]');
  assert((await p.locator('#feeLedgerView').innerText()).includes('Transportation Fee History'));
  await p.click('#feeLedgerView [data-year]');assert.equal(await p.locator('#feeLedgerView [data-month]').count(),12);
  await p.click('[data-month="12"]');await p.fill('#ledgerPaymentForm [name=amount]','750');await p.selectOption('#ledgerPaymentForm [name=paymentMode]','Cash');
  const [receipt]=await Promise.all([p.waitForEvent('popup'),p.click('#ledgerPaymentForm [type=submit]')]);await receipt.waitForFunction(()=>document.body.innerText.includes('Transportation Fee Payment Receipt'));assert((await receipt.locator('body').innerText()).includes('North Nagar'));await receipt.close();
  await p.waitForFunction(()=>document.getElementById('feeLedgerView').textContent.includes('1,750'),null,{polling:100});
  // A ₹750 payment may span multiple monthly receipts. Delete only the
  // newly created receipt(s), never the original ₹1,000 payment.
  const generated=(await a.api('transport-ledger/'+sid)).payments.filter(x=>String(x.id)!==String(first.payment.id));
  assert.equal(generated.reduce((n,x)=>n+Number(x.amount),0),750);
  let removedOne=false;
  for(const x of generated){
   const del=p.locator('[data-delete-payment="'+x.id+'"]');
   if(!removedOne&&await del.isVisible()){
    const mode=p.locator('[data-payment-mode-id="'+x.id+'"]');if(await mode.isVisible())await mode.selectOption('Bank Transfer');
    await del.click();await p.waitForFunction(id=>!document.querySelector('[data-delete-payment="'+id+'"]'),x.id);removedOne=true;
   }else await a.api('transport-ledger/'+sid+'/payments/'+x.id,'DELETE',{reason:'QA split receipt cancellation'});
  }
  assert.equal((await a.api('transport-ledger/'+sid)).payments.length,1);
  await p.click('#ledgerBackMonths');await p.click('#ledgerBackYears');await p.click('#ledgerBackClass');
  await p.waitForFunction(()=>!transportRegisterView.classList.contains('hidden')&&transportRoutePaid.textContent==='₹1,000');
  await p.click('#backTransportRoutes');
  await p.setViewportSize({width:390,height:844});await p.locator('[data-transport-route="route:north nagar"]').click();
  assert(await p.isVisible('#transportTableBody'));
  await p.setViewportSize({width:1366,height:900});
  await p.evaluate(()=>window.openResultForgeTransfer('transport'));await p.selectOption('#rfTransferFormat','json');await p.selectOption('#rfTransferStudent',sid);
  const [download]=await Promise.all([p.waitForEvent('download'),p.click('#rfTransferExport')]);const bytes=require('node:fs').readFileSync(await download.path());
  const exported=JSON.parse(bytes);assert.equal(exported.type,'result-forge-transport-ledger');assert(exported.payments.every(r=>r.receipt_no.startsWith('TF-')));
  await p.setInputFiles('#rfTransferFile',{name:'transport.json',mimeType:'application/json',buffer:bytes});await p.click('#rfTransferImport');await require('./transfer-review.cjs').confirmTransferReview(p,'transport');await p.waitForSelector('#rfTransferModal',{state:'hidden'});
  assert.equal((await a.api('transport-ledger/'+sid)).payments.length,1);
  await p.click('#navShowFeeManagerBtn');assert(await p.isVisible('#feeFoldersView'));assert(!(await p.isVisible('#transportRegisterView')));
  assert.equal(await p.getAttribute('#navShowFeeManagerBtn','aria-current'),'page');
  await p.click('#navFeeSectionBtn');assert(!(await p.isVisible('#navShowTransportBtn')));assert(await p.isVisible('#feeFoldersView'));
  await p.setViewportSize({width:390,height:844});await p.click('#openNav');await p.click('#navFeeSectionBtn');
  assert(await p.isVisible('#navShowTransportBtn'));assert.equal(await p.getAttribute('#openNav','aria-expanded'),'true');
  await p.click('#navShowTransportBtn');assert.equal(await p.getAttribute('#openNav','aria-expanded'),'false');
  await p.waitForSelector('#transportRouteGrid [data-transport-route]');assert(!(await p.isVisible('#feeFoldersView')));
  await p.click('#openNav');if(!await p.isVisible('#navShowReportBtn'))await p.click('#navAccountSectionBtn');await p.click('#navShowReportBtn');
  await p.waitForSelector('#moneyReportView');await p.click('#reportBack');
  await p.waitForSelector('#transportRegisterView');assert.equal(await p.getAttribute('#navShowTransportBtn','aria-current'),'page');
  assert.deepEqual(errors,[]);
  console.log('PASS browser dropdown, route fee, month folders, payment/receipt/mode/delete, school fees separate, mobile');
 }finally{await browser.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
