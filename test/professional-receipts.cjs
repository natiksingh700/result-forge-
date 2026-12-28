'use strict';
const assert=require('node:assert/strict'),{randomUUID}=require('node:crypto'),{chromium}=require('playwright-core'),{Pool}=require('pg'),school=require('../school-data'),jpeg=require('jpeg-js'),{execFileSync}=require('node:child_process'),fs=require('node:fs');
assert.equal(process.env.RF_DISPOSABLE,'yes');
const base='http://127.0.0.1:'+process.env.PORT+'/',today=school.todayInIndia(),year=school.currentAcademicYear(),start=Number(year.slice(0,4));
async function api(path,method='GET',body,token='',status=200){
 const res=await fetch(base+'api/'+path,{method,headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},body:body===undefined?undefined:JSON.stringify(body)});
 const j=await res.json();assert(status===200?res.ok:res.status===status,path+' '+res.status+' '+JSON.stringify(j).slice(0,2000));return j;
}
async function create(){const email=randomUUID()+'@example.invalid',pass=randomUUID();await api('auth/signup','POST',{email,pass,inviteCode:process.env.SIGNUP_CODE});const token=(await api('auth/login','POST',{email,pass})).token;return {email,pass,token,call:(path,method,body,status)=>api(path,method,body,token,status)};}
const photo='data:image/jpeg;base64,'+jpeg.encode({width:50,height:50,data:Buffer.alloc(10000,200)},80).data.toString('base64');
(async()=>{
 const a=await create(),b=await create(),sid=randomUUID(),other=randomUUID();
 const student={id:sid,studentName:'Original Receipt Pupil',fatherName:'Original Father',classSection:'LKG',admitCardNo:'QA-102',newAdmission:false,usesTransport:true,address:'North',feeAmount:12000};
 await a.call('settings','POST',{school_name:'Original Receipt School',logo_img:photo,principal_sig_img:photo});
 await a.call('students','POST',{students:[student,{...student,id:other,admitCardNo:'QA-103',studentName:'Another Pupil',fatherName:'Other Parent',usesTransport:false}]});
 await a.call('school-records','PUT',{version:0,payload:{classes:['LKG'],cards:[],templates:{},fees:{LKG:12000}}});
 await a.call('transport-ledger/route-fee','PUT',{routeKey:'North',year:start,basis:'monthly',rate:400,months:12});
 const pay=(amount,extra={})=>({academicYear:year,paymentDate:today,paymentTime:'00:00',paymentMode:'Cash',amount,requestId:randomUUID(),transactionId:'QR-TEST-ONLY',remarks:'PRIVATE SCHOOL NOTE',...extra});
 const paths={school:'fee-ledger/'+sid,transport:'transport-ledger/'+sid,uniform:'extra-fees/uniform/'+sid,exam:'extra-fees/exam/'+sid,material:'extra-fees/material/'+sid};
 const inputs={school:pay(1000),transport:pay(400),uniform:pay(250,{uniformSize:30,quantity:2,uniformItem:'Shirt'}),exam:pay(100,{examTerm:'yearly'}),material:pay(200,{materialCategory:'Books',materialItem:'Math Book',quantity:1})};
 const saved={};for(const [type,path] of Object.entries(paths))saved[type]=(await a.call(path+'/payments','POST',inputs[type])).payment;
 const doc=(type,acct=a,status=200)=>acct.call('receipt-document?'+new URLSearchParams({type,id:saved[type].id,receipt:saved[type].receipt_no}),'GET',undefined,status);
 for(const type of Object.keys(saved)){const r=await doc(type),v=r.versions[0];assert.equal(v.number,1);assert.equal(v.state,'ISSUED');assert.equal(v.student.name,student.studentName);assert.equal(v.student.father,student.fatherName);assert.equal(v.school.name,'Original Receipt School');assert.equal(r.assets[v.logoKey],photo);assert.equal(r.assets[v.signatureKey],photo);}
 assert.equal((await doc('school')).versions[0].balance.previous,12000);assert.equal((await doc('school')).versions[0].balance.remaining,11000);
 assert.equal((await doc('transport')).versions[0].balance.previous,4800);
 await doc('school',b,404);
 const cred=(await a.call('portal-admin/credential','POST',{role:'student',memberId:sid,action:'issue'})).password;
 const wrong=(await a.call('portal-admin/credential','POST',{role:'student',memberId:other,action:'issue'})).password;
 const pupil=await api('portal/login','POST',{role:'student',studentName:student.studentName,fatherName:student.fatherName,password:cred});
 const otherPupil=await api('portal/login','POST',{role:'student',studentName:'Another Pupil',fatherName:'Other Parent',password:wrong});
 const memberDoc='portal/receipt-document?type=school&id='+saved.school.id;
 assert.equal((await api(memberDoc,'GET',undefined,pupil.token)).versions[0].fields.remarks,null);await api(memberDoc,'GET',undefined,otherPupil.token,404);
 await a.call('settings','POST',{school_name:'Renamed School'});
 // Profile values are modified in the isolated database only, avoiding login reset concerns.
 const db=new Pool({connectionString:process.env.DATABASE_URL,ssl:false});
 try{await db.query('UPDATE students SET "studentName"=$3,"fatherName"=$4 WHERE user_email=$1 AND id=$2',[a.email,sid,'Renamed Pupil','Renamed Father']);
  assert.equal(Number((await db.query('SELECT count(*) AS n FROM rf_receipt_assets WHERE user_email=$1',[a.email])).rows[0].n),1);
 }finally{await db.end();}
 await a.call(paths.school+'/payments/'+saved.school.id+'/mode','PUT',{paymentMode:'UPI'});
 await a.call(paths.school+'/payments/'+saved.school.id+'/details','PATCH',{amount:800,previous:1000,reason:'Cash entry correction'});
 const corrected=await doc('school');
 assert.deepEqual(corrected.versions.map(v=>[v.number,Number(v.fields.amount),v.fields.payment_mode]),[[1,1000,'Cash'],[2,1000,'UPI'],[3,800,'UPI']]);
 assert(corrected.versions.every(v=>v.student.name==='Original Receipt Pupil'&&v.school.name==='Original Receipt School'));
 assert.equal(corrected.versions[2].reason,'Cash entry correction');assert.equal(corrected.versions[2].balance.remaining,11200);
 await a.call(paths.uniform+'/payments/'+saved.uniform.id,'DELETE',{reason:'Uniform payment cancellation'});
 assert.equal((await doc('uniform')).state,'CANCELLED');
 assert.equal((await doc('uniform')).cancellation.reason,'Uniform payment cancellation');
 assert.equal((await a.call(paths.uniform)).payments.length,0);
 const backup=await a.call('school-backup');assert.equal(backup.archive.data.rf_receipt_assets.length,1);assert.equal((await a.call('school-restore','POST',backup)).conflicts.length,0);
 assert.equal((await doc('school')).versions.length,3);
 console.log('PASS all five categories freeze school logo/signature, student identity, canonical balances; exact tenant/student authorization; immutable versions/correction and cancellation; deduplicated assets and backup');
 if(!process.env.CHROME)return;
 const browser=await chromium.launch({executablePath:process.env.CHROME,args:[...(await import('@sparticuz/chromium')).default.args,'--no-sandbox']});
 try{
  const context=await browser.newContext({viewport:{width:1366,height:900}});await context.route('**/*',r=>r.request().url().startsWith(base)?r.continue():r.abort());
  const page=await context.newPage();await page.goto(base);await page.fill('#loginEmail',a.email);await page.fill('#loginPassword',a.pass);await page.click('#loginForm [type=submit]');await page.waitForSelector('#newStudent');
  await page.click('#navFeeSectionBtn');await page.click('#navShowFeeManagerBtn');await page.locator('#feeClassFolderGrid button').filter({hasText:/LKG/i}).click();await page.locator('#feeTableBody tr').filter({hasText:'Renamed Pupil'}).getByText('Payment History').click();await page.click('[data-year="'+year+'"]');await page.click('[data-month="'+today.slice(5,7)+'"]');
  const [pop]=await Promise.all([page.waitForEvent('popup'),page.locator('[data-receipt]').first().click()]);
  await pop.waitForSelector('.receipt .brand');assert((await pop.locator('.receipt').innerText()).includes('Original Receipt School'));assert((await pop.locator('.receipt').innerText()).includes('Original Receipt Pupil'));assert.equal(await pop.locator('.brand img').count(),1);
  await pop.selectOption('[aria-label="Receipt version"]','1');assert((await pop.locator('.receipt').innerText()).includes('SUPERSEDED'));
  await pop.locator('input[type=checkbox]').check();assert((await pop.locator('.receipt').innerText()).includes('DUPLICATE COPY'));
  for(const size of ['a4','compact']){
   await pop.emulateMedia({media:'screen'});await pop.selectOption('[aria-label="Paper size"]',size);await pop.emulateMedia({media:'print'});const tmp='/tmp/rf-receipt-'+size+'-'+randomUUID()+'.pdf';await pop.pdf({path:tmp,preferCSSPageSize:true});
   const content=execFileSync('pdftotext',[tmp,'-'],{encoding:'utf8'});assert(content.includes('Original Receipt School'));assert(content.includes('Original Receipt Pupil'));assert(content.includes('DUPLICATE COPY'));assert(content.includes('One Thousand Rupees Only'));assert(!content.includes('Print / Save PDF'));
   const info=execFileSync('pdfinfo',[tmp],{encoding:'utf8'});assert(info.includes('Pages:           1'),info);assert(info.includes(size==='compact'?'A5':'A4'),info);fs.unlinkSync(tmp);
  }
  await pop.close();console.log('PASS admin ledger receipt popup, version selection, duplicate copy and actual single-page A4/A5 PDFs');
 }finally{await browser.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
