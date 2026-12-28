'use strict';
const assert=require('node:assert/strict'),{randomUUID}=require('node:crypto'),school=require('../school-data'),billing=require('../transport-billing'),{chromium}=require('playwright-core');
assert.equal(process.env.RF_DISPOSABLE,'yes');
const base='http://127.0.0.1:'+(process.env.PORT||5091)+'/',year=+school.currentAcademicYear().slice(0,4),ay=school.currentAcademicYear(),months=billing.sessionMonths(year),jan=months[9],july=months[3];
let token='';
async function call(path,m='GET',body,auth=token,status){const r=await fetch(base+'api/'+path,{method:m,headers:{Authorization:'Bearer '+auth,'Content-Type':'application/json'},body:body===undefined?undefined:JSON.stringify(body)});const d=await r.json();assert(status?r.status===status:r.ok,path+' '+r.status+' '+JSON.stringify(d));return d;}
(async()=>{
 const email=randomUUID()+'@example.invalid',pass=randomUUID();await call('auth/signup','POST',{email,pass,inviteCode:process.env.SIGNUP_CODE});token=(await call('auth/login','POST',{email,pass})).token;
 const pupil=(name,active=false,date=null)=>({id:randomUUID(),studentName:name,fatherName:'Parent',classSection:'LKG',newAdmission:false,address:'North Route',usesTransport:active,admissionDate:date});
 const anchor=pupil('Existing Route',true),fresh=pupil('Explicit Initial'),late=pupil('July Admission',false,july+'-01'),browser=pupil('January Setup'),foreign=pupil('Outside School');
 await call('students','POST',{students:[anchor,fresh,late,browser]});
 const rate=amount=>call('transport-ledger/route-fee','PUT',{routeKey:'North Route',year,basis:'monthly',rate:amount,months:12});
 await rate(400);
 let denied=await call('students/'+fresh.id,'PATCH',{...fresh,usesTransport:true},token,400);assert.match(denied.error,/start month/i);
 await call('students/'+fresh.id,'PATCH',{...fresh,usesTransport:true,transportStartMonth:months[0]});
 let data=await call('transport-ledger/'+fresh.id),y=data.years[0];assert.equal(Number(y.opening_balance),4800);assert.equal(Number(y.annual_fee),4800);assert.equal(y.transport_start.month,months[0]);assert.equal(y.opening_max_months,12);assert(y.billing_months.every(m=>m.amount===400&&!m.serviceDisabled));
 // Payment after the explicit billing start, but before the date it was entered, belongs to the original chosen route.
 const pay=(await call('transport-ledger/'+fresh.id+'/payments','POST',{academicYear:ay,paymentDate:months[0]+'-06',paymentTime:'00:00',paymentMode:'Cash',amount:400,requestId:randomUUID(),billingMonth:months[0]})).payment;assert.equal(pay.student_snapshot.route,'North Route');
 await call('students/'+late.id,'PATCH',{...late,usesTransport:true,transportStartMonth:months[0]},token,400);
 await call('students/'+late.id,'PATCH',{...late,usesTransport:true,transportStartMonth:jan});
 const get=async id=>(await call('transport-ledger/'+id)).years[0],correct=async(id,month)=>{const d=await get(id);return call('transport-ledger/'+id+'/transport-start/'+ay,'PUT',{effectiveMonth:month,expectedMonth:d.transport_start.month,expectedEventId:d.transport_start.eventId,confirm:true});};
 y=await get(late.id);assert.equal(y.opening_max_months,3);assert.equal(Number(y.opening_balance),1200);assert.equal(y.transport_start.min,july);assert.equal(y.admission_date,july+'-01');assert.deepEqual(y.opening_eligible_months,months.slice(9));
 await correct(late.id,july);y=await get(late.id);assert.equal(y.opening_max_months,9);assert.equal(Number(y.opening_balance),3600);assert.equal(y.transport_start.month,july);assert(y.billing_months.filter(m=>m.month>=july).every(m=>m.amount===400));
 await call('students/'+browser.id,'PATCH',{...browser,usesTransport:true,transportStartMonth:jan});y=await get(browser.id);assert.equal(y.opening_max_months,3);assert.equal(Number(y.opening_balance),1200);
 await rate(450);y=await get(fresh.id);assert.equal(Number(y.opening_balance),5400);assert(y.billing_months.every(m=>m.amount===450));assert.equal((await call('transport-ledger/'+fresh.id)).payments[0].receipt_no,pay.receipt_no);
 const current=await get(fresh.id);await call('transport-ledger/'+fresh.id+'/transport-start/'+ay,'PUT',{effectiveMonth:july,expectedMonth:current.transport_start.month,expectedEventId:current.transport_start.eventId,confirm:true},token,409); // do not hide April receipt
 console.log('PASS explicit first start required, April gives full 4800, July admission and Jan start give 3 months, corrected July gives 9 months, route rate save updates opening, original receipt/ref protected.');
 if(!process.env.CHROME)return;
 const b=await chromium.launch({executablePath:process.env.CHROME,args:[...(await import('@sparticuz/chromium')).default.args,'--no-sandbox']});
 try{
 const c=await b.newContext({viewport:{width:1366,height:900}});await c.route('**/*',r=>r.request().url().startsWith(base)?r.continue():r.abort());const p=await c.newPage();p.setDefaultTimeout(15000);p.on('dialog',d=>d.accept().catch(()=>{}));const errors=[];p.on('pageerror',e=>errors.push(e.message));
 await p.goto(base);await p.fill('#loginEmail',email);await p.fill('#loginPassword',pass);await p.click('#loginForm [type=submit]');await p.waitForSelector('#newStudent');await p.click('#newStudent');
 await p.selectOption('#dbClass','LKG');await p.selectOption('#dbAdmissionStatus','continuing');await p.fill('#dbStudentName','Browser Explicit Start');await p.fill('#dbFatherName','Parent');await p.fill('#dbMotherName','Parent');await p.fill('#dbDob','2020-01-01');await p.fill('#dbAddress','North Route');await p.check('[name=dbTransport][value=yes]');
 assert(await p.isVisible('#dbTransportStartMonth'));assert.equal(await p.inputValue('#dbTransportStartMonth'),'');assert(await p.locator('#dbTransportStartMonth').evaluate(e=>e.required));
 await p.selectOption('#dbTransportStartMonth',months[0]);await p.click('#addStudentForm [type=submit]');await p.waitForSelector('#studentDialog',{state:'hidden'});
 const created=(await call('students')).find(s=>s.studentName==='Browser Explicit Start');assert(created?.usesTransport);assert.equal((await get(created.id)).transport_start.month,months[0]);
 await p.click('#navFeeSectionBtn');await p.click('#navShowTransportBtn');await p.waitForSelector('#transportRouteGrid [data-transport-route="route:north route"]');await p.click('[data-transport-route="route:north route"]');
 await p.locator('#transportTableBody tr[data-student-id="'+browser.id+'"]').getByRole('button',{name:'Payment History'}).click();await p.waitForSelector('[data-year="'+ay+'"]');
 assert((await p.locator('#feeLedgerView').innerText()).includes('3 eligible months'));
 await p.locator('[data-edit-opening="'+ay+'"]').click();assert.equal(await p.locator('#rfOpeningBalanceMonths option').count(),3);assert.equal(await p.inputValue('#rfOpeningBalanceMonths'),'3');assert((await p.locator('#rfOpeningAdmissionReason').innerText()).includes('Admission date is not recorded'));assert((await p.locator('#rfOpeningTransportReason').textContent()).includes('Maximum 3 chargeable'));
 await p.getByRole('button',{name:'Change Transport Start Month'}).click();await p.selectOption('#rfTransportStartMonth',months[0]);await p.getByRole('button',{name:'Save Transport Start Month'}).click();await p.waitForSelector('#rfTransportStartDialog',{state:'hidden'});await p.waitForFunction(()=>document.querySelector('#feeLedgerView').textContent.includes('12 eligible months'));
 y=await get(browser.id);assert.equal(y.transport_start.month,months[0]);assert.equal(y.opening_max_months,12);assert.equal(Number(y.opening_balance),5400);
 await p.locator('[data-edit-opening="'+ay+'"]').click();assert.equal(await p.locator('#rfOpeningBalanceMonths option').count(),12);assert.equal(await p.inputValue('#rfOpeningBalanceMonths'),'12');await p.getByRole('button',{name:'Cancel',exact:true}).click();
 await p.evaluate(async id=>{await window.openStudentFeeLedger({id,studentName:'July Admission'},'transport');},late.id);await p.waitForSelector('[data-year="'+ay+'"]');await p.locator('[data-edit-opening="'+ay+'"]').click();
 assert.equal(await p.locator('#rfOpeningBalanceMonths option').count(),9);const message=await p.locator('#rfOpeningAdmissionReason').innerText();assert(message.includes('1 July '+year));assert(message.includes('April '+year+' – June '+year));assert(message.includes('9 months'));await p.getByRole('button',{name:'Cancel',exact:true}).click();
 assert.deepEqual(errors,[]);console.log('PASS browser mandatory start month on add; 3 eligible month dropdown corrected to 12 from opening dialog, route opening auto-updates.');
 }finally{await b.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
