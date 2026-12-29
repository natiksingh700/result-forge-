'use strict';
const assert=require('node:assert/strict'),{randomUUID}=require('node:crypto'),{Pool}=require('pg'),school=require('../school-data'),{chromium}=require('playwright-core');
assert.equal(process.env.RF_DISPOSABLE,'yes');
const url='http://127.0.0.1:'+process.env.PORT+'/',api=url+'api/';
async function call(path,method='GET',body,token='',status=200){const r=await fetch(api+path,{method,body:body===undefined?undefined:JSON.stringify(body),headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'}});const j=await r.json();assert.equal(r.status,status,path+' '+JSON.stringify(j));return j;}
async function setupSchool(){
 const email=randomUUID()+'@example.invalid',password=randomUUID();
 await call('auth/signup','POST',{email,pass:password,inviteCode:process.env.SIGNUP_CODE});
 const token=(await call('auth/login','POST',{email,pass:password})).token,admin=(p,m,b,s)=>call(p,m,b,token,s);
 await admin('school-records','PUT',{version:0,payload:{classes:['LKG'],cards:[],templates:{},fees:{LKG:12000}}});
 const student=randomUUID(),person={id:student,studentName:'Fee Pupil',fatherName:'Parent',classSection:'LKG',newAdmission:false,usesTransport:true,address:'North',feeAmount:12000};
 await admin('students','POST',{students:[person]});
 const photo='data:image/jpeg;base64,'+require('jpeg-js').encode({width:100,height:100,data:Buffer.alloc(40000,220)},80).data.toString('base64');
 const staff=await admin('staff-attendance/staff','POST',{name:'Fee Worker',code:'11',role:'Teacher',photo,consent:true,embedding:Array(1024).fill(.5),model:'human-3.3.6-faceres'});
 const credential=await admin('portal-admin/credential','POST',{role:'staff',memberId:staff.id,action:'reveal'}),login=await call('portal/login','POST',{role:'staff',rollNumber:staff.roll_number,password:credential.password});assert.equal(credential.password,staff.roll_number);await call('portal/password','POST',{password:'StaffPrivate2026!'},login.token,403);

 return {email,password,admin,student,staff,staffToken:login.token,worker:(action,b={},status=200)=>call('portal/fee-office','POST',{action,...b},login.token,status),config:()=>call('portal/fee-office','GET',undefined,login.token)};
}
(async()=>{
 const db=new Pool({connectionString:process.env.DATABASE_URL,ssl:false});
 try{
  const a=await setupSchool(),b=await setupSchool(),year=school.currentAcademicYear(),now=school.todayInIndia(),month=now.slice(5,7);
  const assign=(role,rights)=>a.admin('portal-admin/fee-staff','PUT',{id:a.staff.id,role,rights});
  const pay={id:a.student,mode:'Cash',amount:1000,key:randomUUID()};
  assert.deepEqual((await a.config()).rights,[]);await a.worker('receive',pay,403);
  await assign('Read-only Staff',['history']);
  await a.worker('receive',pay,403);await a.worker('transport_history',{},403);
  assert.equal((await a.worker('history')).rows.length,0);
  await a.admin('portal-admin/fee-staff','PUT',{id:a.staff.id,role:'Fee Collector',rights:['opening']},403);
  await assign('Fee Collector',['receive','history']);
  const receipt=await a.worker('receive',pay);
  assert.equal((await a.worker('receive',pay)).receipt,receipt.receipt);
  const printed=await call('portal/fee-office/receipt?type=school&receipt='+encodeURIComponent(receipt.receipt),'GET',undefined,a.staffToken);
  assert.equal(printed.state,'ACTIVE');assert.equal(printed.versions.length,1);assert.equal(Number(printed.versions[0].fields.amount),1000);
  await call('portal/fee-office/receipt?type=school&receipt='+encodeURIComponent(receipt.receipt),'GET',undefined,b.staffToken,403);
  await a.worker('receive',{...pay,amount:2000},409);
  await a.worker('receive',{...pay,id:b.student,key:randomUUID()},400);
  await a.worker('transport_receive',pay,403);await a.worker('reverse',{...pay,receipt:receipt.receipt,previous:1000,reason:'Test'},403);
  await call('students','GET',undefined,a.staffToken,401);
  await call('portal-admin/fee-staff','PUT',{id:a.staff.id,role:'Accountant',rights:['opening']},a.staffToken,401);
  const adminReceipt=await a.admin('fee-ledger/'+a.student+'/payments','POST',{amount:500,paymentDate:now,paymentTime:'00:00',paymentMode:'Cash',requestId:randomUUID()},201);
  await assign('Accountant',['receive','history','edit','reverse','export','opening','discount','route_fee','transport_history','transport_receive','transport_edit','transport_reverse','transport_export','transport_opening','transport_discount']);
  await a.worker('edit',{id:a.student,receipt:adminReceipt.payment.receipt_no,previous:500,amount:600,reason:'No permission for admin receipt'},409);
  const correction={id:a.student,receipt:receipt.receipt,previous:1000,previousMode:'Cash',amount:900,mode:'UPI',reason:'Corrected amount and mode'};
  await a.worker('edit',correction);await a.worker('edit',correction,409);
  await a.worker('reverse',{id:a.student,receipt:receipt.receipt,previous:900,reason:'Cancelled mistaken payment'});
  const history=(await a.worker('history')).rows;assert.equal(history.find(x=>x.receipt_no===receipt.receipt).state,'CANCELLED');
  await a.worker('receive',pay,409);
  const previewSave=async(action,body)=>{await a.worker(action,body,409);const p=await a.worker(action,{...body,preview:true});assert(p.revision);return {p,result:await a.worker(action,{...body,confirm:p.revision})};};
  const opening={id:a.student,amount:13000,reason:'Opening correction'};
  const dry=await a.worker('opening',{...opening,preview:true});
  assert.equal(dry.preview.oldAmount,12000);assert.equal(dry.preview.newAmount,13000);
  const before=await a.admin('fee-ledger/'+a.student+'?compact=1');assert.equal(Number(before.years[0].opening_balance),12000);
  await previewSave('opening',opening);
  assert.equal(Number((await a.admin('fee-ledger/'+a.student+'?compact=1')).years[0].opening_balance),13000);
  const discount={id:a.student,amount:300,month,reason:'Approved concession',category:'General'};
  await previewSave('discount',discount);
  await a.worker('discount',{...discount,amount:14000,preview:true},400);
  await a.worker('opening',{...opening,amount:100,preview:true},400);
  const route={routeKey:'north',amount:500,basis:'monthly',months:12,autoOpening:true,reason:'Set route'};
  await previewSave('route_fee',route);
  const tr=await a.admin('transport-ledger/register');assert.equal(tr.students[0].openingBalance,6000);
  const trPay={id:a.student,amount:500,mode:'UPI',key:randomUUID()};
  const tf=await a.worker('transport_receive',trPay);assert.match(tf.receipt,/^TF-/);assert.equal((await a.worker('transport_receive',trPay)).receipt,tf.receipt);
  await a.worker('receive',trPay,409);
  await a.worker('transport_edit',{id:a.student,receipt:tf.receipt,previous:500,amount:400,mode:'Cash',reason:'Correction'});
  await previewSave('transport_discount',{...discount,amount:100});
  await a.worker('transport_reverse',{id:a.student,receipt:tf.receipt,previous:400,reason:'Rejected'});
  assert.equal((await a.worker('transport_history')).rows[0].state,'CANCELLED');
  const archived=await call('portal/fee-office/receipt?type=transport&receipt='+encodeURIComponent(tf.receipt),'GET',undefined,a.staffToken);
  assert.equal(archived.state,'CANCELLED');assert.equal(archived.versions.length,2);assert.equal(Number(archived.versions[0].fields.amount),500);assert.equal(Number(archived.versions[1].fields.amount),400);
  await a.worker('transport_export');assert.equal((await b.config()).rights.length,0);
  const grant=await a.admin('portal-admin/fee-staff');assert(grant.rows.find(x=>x.id===a.staff.id).rights.includes('transport_receive'));
  const actors=(await db.query("SELECT actor_email,summary FROM audit_events WHERE user_email=$1 AND actor_email LIKE 'Fee Worker%' ",[a.email])).rows;
  assert(actors.some(x=>x.summary.includes('Received'))&&actors.some(x=>x.summary.includes('opening balance'))&&actors.some(x=>x.summary.includes('Transport route fee')));
  await db.query("INSERT INTO rf_school_feature_locks(user_email,feature) VALUES($1,'transport_fee') ON CONFLICT DO NOTHING",[a.email]);
  assert(!(await a.config()).rights.includes('transport_receive'));await a.worker('transport_receive',{...trPay,key:randomUUID()},403);assert((await a.worker('history')).rows.length);
  await db.query("DELETE FROM rf_school_feature_locks WHERE user_email=$1 AND feature='transport_fee'",[a.email]);
  const stale=await a.worker('opening',{...opening,preview:true});await previewSave('opening',{...opening,amount:14000});await a.worker('opening',{...opening,confirm:stale.revision},409);
  console.log('PASS role defaults, forbidden rights, direct admin denial, tenant isolation, grants, receipt retry/edit/reversal, cancelled history, school and transport discounts/opening/route preview, stale preview, audit actor and live feature-lock enforcement');
  if(process.env.CHROME){
   const browser=await chromium.launch({executablePath:process.env.CHROME,args:['--no-sandbox','--disable-gpu','--single-process']});
   try{
    const page=await browser.newPage({viewport:{width:390,height:844},userAgent:'Mozilla/5.0 (Linux; Android 15) AppleWebKit/537.36 Chrome/131.0 Mobile Safari/537.36 ResultForgeAndroid/1.0.2'});
    await page.route('**/*',r=>r.request().url().startsWith(url)?r.continue():r.abort());page.on('dialog',d=>d.accept());const errors=[];page.on('pageerror',e=>errors.push(e.message));
    await page.goto(url+'role-portal.html?role=staff');await page.fill('[name=rollNumber]',a.staff.roll_number);await page.fill('#rpPassword',a.staff.roll_number);await page.click('#rpLoginForm button[type=submit]');await page.waitForSelector('#rpAppNav [data-view=feeOffice]');await page.click('#rpAppNav [data-view=feeOffice]');assert(await page.locator('#rpFeeOffice').isVisible());assert(await page.getByText('School fees',{exact:true}).isVisible());await page.getByText('School fees',{exact:true}).click();await page.getByText('Receive payment',{exact:true}).first().click();const form=page.locator('#rpFeeOffice details details').first();await form.locator('select').first().selectOption(a.student);await form.getByPlaceholder('Amount in rupees').fill('200');await form.getByRole('button',{name:'Record payment'}).click();await page.waitForFunction(()=>document.querySelector('#rpFeeOffice input[placeholder="Amount in rupees"]').value==='');assert.equal(Number((await a.admin('fee-ledger/'+a.student+'?compact=1')).payments.find(p=>Number(p.amount)===200).amount),200);
    await assign('None',[]);await page.click('#rpRefresh');await page.waitForFunction(()=>!document.querySelector('#rpAppNav [data-view=feeOffice]'));assert(!await page.locator('#rpFeeOffice').isVisible());assert.deepEqual(errors,[]);
    console.log('PASS installed Android staff Fees tab, actual payment, immediate role revocation when refreshed and no browser errors');
   }finally{await browser.close();}
  }
  await assign('None',[]);await a.worker('history',{},403);
 }finally{await db.end();}
})().catch(e=>{console.error(e);process.exitCode=1;});
