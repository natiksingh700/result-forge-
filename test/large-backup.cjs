'use strict';
const assert=require('node:assert/strict'),{randomUUID,createHmac,createHash}=require('node:crypto'),{Readable}=require('node:stream'),{pipeline}=require('node:stream/promises'),fs=require('node:fs'),fsp=require('node:fs/promises'),os=require('node:os'),path=require('node:path');
const school=require('../school-data');
const base='http://127.0.0.1:'+(process.env.RF_TEST_PORT||5091)+'/',sid=randomUUID();
assert.equal(process.env.RF_DISPOSABLE,'yes');
async function account(){
 const email=randomUUID()+'@example.invalid',pass=randomUUID();let token='';
 const headers=()=>({Authorization:'Bearer '+token,'Content-Type':'application/json'});
 async function api(path,method='GET',body,status){const r=await fetch(base+'api/'+path,{method,headers:headers(),body:JSON.stringify(body)});const j=await r.json();assert(status?r.status===status:r.ok,[path,r.status,j.error].join(' '));return j;}
 await api('auth/signup','POST',{email,pass,inviteCode:process.env.SIGNUP_CODE});token=(await api('auth/login','POST',{email,pass})).token;
 return {api,email,pass,headers};
}
const createVoucher=()=>{
 const chunks=['%PDF-1.4\n%'+'.'.repeat(8*1024*1024-512)+'\n'],offsets=[0];
 for(const obj of ['<< /Type /Catalog /Pages 2 0 R >>','<< /Type /Pages /Count 1 /Kids [3 0 R] >>','<< /Type /Page /Parent 2 0 R /MediaBox [0 0 200 200] >>']){
  offsets.push(chunks.join('').length);chunks.push((offsets.length-1)+' 0 obj\n'+obj+'\nendobj\n');
 }
 const xref=chunks.join('').length;chunks.push('xref\n0 4\n0000000000 65535 f \n'+offsets.slice(1).map(x=>String(x).padStart(10,'0')+' 00000 n \n').join('')+'trailer\n<< /Size 4 /Root 1 0 R >>\nstartxref\n'+xref+'\n%%EOF\n');
 return 'data:application/pdf;base64,'+Buffer.from(chunks.join('')).toString('base64');
};
const stageBase='school-restore/uploads',digest=x=>createHash('sha256').update(x).digest('hex');
(async()=>{
 const a=await account(),b=await account(),dir=await fsp.mkdtemp(path.join(os.tmpdir(),'rf-big-backup-'));
 try{
  await a.api('students','POST',{students:[{id:sid,studentName:'Large Backup QA',classSection:'5TH',newAdmission:false}]});
  // v2 streaming signer remains compatible with old direct JSON archives.
  const small=await a.api('school-backup');
  assert.equal(small.signature,createHmac('sha256',process.env.AUTH_TOKEN_SECRET).update('ResultForge backup v2\n'+JSON.stringify(small.archive)).digest('hex'));
  await a.api('school-restore','POST',small);
  const voucher=createVoucher(),voucherDigest=digest(voucher),fee='extra-fees/uniform/'+sid,receipts=[];
  for(let i=0;i<5;i++){const p=await a.api(fee+'/payments','POST',{paymentDate:school.todayInIndia(),paymentTime:'00:00',amount:100,paymentMode:'Cash',requestId:randomUUID(),uniformSize:30,quantity:1,voucherData:voucher});receipts.push(p.payment);}
  const file=path.join(dir,'large.json'),exp=await fetch(base+'api/school-backup',{headers:a.headers()});assert(exp.ok);
  await pipeline(Readable.fromWeb(exp.body),fs.createWriteStream(file));
  const totalBytes=(await fsp.stat(file)).size;assert(totalBytes>50*1024*1024&&totalBytes<96*1024*1024,totalBytes);
  const requestId=randomUUID(),started=await a.api(stageBase,'POST',{requestId,totalBytes});
  assert.equal(started.offset,0);assert.equal((await a.api(stageBase,'POST',{requestId,totalBytes})).uploadId,started.uploadId);
  const stage=stageBase+'/'+started.uploadId;
  await a.api(stage+'/finish','POST',{},409);
  await b.api(stage+'/chunk','POST',{offset:0,data:'YQ=='},404);await b.api(stage+'/finish','POST',{},404);await b.api(stage,'DELETE',undefined,404);
  await a.api(stageBase,'POST',{requestId:randomUUID(),totalBytes:96*1024*1024+1},413);
  const handle=await fsp.open(file,'r');
  try{
   for(let offset=0;offset<totalBytes;){
    const bytes=Buffer.alloc(Math.min(started.chunkBytes,totalBytes-offset));assert.equal((await handle.read(bytes,0,bytes.length,offset)).bytesRead,bytes.length);
    const chunk={offset,data:bytes.toString('base64')},r=await a.api(stage+'/chunk','POST',chunk);assert.equal(r.offset,offset+bytes.length);
    if(offset===0){
     assert.equal((await a.api(stage+'/chunk','POST',chunk)).offset,r.offset);
     bytes[0]^=1;await a.api(stage+'/chunk','POST',{offset,data:bytes.toString('base64')},409);
    }
    offset=r.offset;
   }
  }finally{await handle.close();}
  await require('./simulate-missing-receipt.cjs')(a.email,'extra_fee_payments',receipts[0].id);
  const restored=await a.api(stage+'/finish','POST',{});assert(restored.added>=1,JSON.stringify(restored));
  const list=(await a.api(fee)).payments;assert.equal(list.length,5);
  const receipt=list.find(p=>p.receipt_no===receipts[0].receipt_no);assert(receipt);
  assert.equal(digest((await a.api(fee+'/payments/'+receipt.id+'/voucher')).voucher),voucherDigest);
  await a.api(stage+'/finish','POST',{});assert.equal((await a.api(fee)).payments.length,5);
  await a.api(stage,'DELETE');await a.api(stage+'/finish','POST',{},404);
  assert.equal((await a.api('money-report')).entries.filter(p=>p.id.startsWith('uniform:')).reduce((n,p)=>n+Number(p.amount),0),500);
  console.log('PASS actual '+totalBytes+'-byte signed backup restored; chunk replay, incomplete upload, cross-school isolation, voucher integrity, cleanup, no duplicate cash');
  const invalid=Buffer.from(JSON.stringify({...small,signature:'bad'})),bad=await a.api(stageBase,'POST',{requestId:randomUUID(),totalBytes:invalid.length}),badStage=stageBase+'/'+bad.uploadId;
  await a.api(badStage+'/chunk','POST',{offset:0,data:invalid.toString('base64')});await a.api(badStage+'/finish','POST',{},400);await a.api(badStage+'/finish','POST',{},404);
  assert.equal((await a.api(fee)).payments.length,5);
  if(!process.env.CHROME)return;
  const {chromium}=require('playwright-core'),browser=await chromium.launch({executablePath:process.env.CHROME,args:[...(await import('@sparticuz/chromium')).default.args,'--no-sandbox']});
  try{
   const ctx=await browser.newContext({viewport:{width:1200,height:900}});await ctx.route('**/*',r=>r.request().url().startsWith(base)?r.continue():r.abort());
   const p=await ctx.newPage();p.setDefaultTimeout(15000);const dialogs=[],errors=[],uploads=[];p.on('dialog',d=>{dialogs.push(d.message());return d.accept();});p.on('pageerror',e=>errors.push(e.message));p.on('response',r=>{if(r.url().includes('/school-restore/uploads'))uploads.push({url:r.url(),status:r.status()});});
   await p.goto(base);await p.fill('#loginEmail',a.email);await p.fill('#loginPassword',a.pass);await p.click('#loginForm [type=submit]');await p.waitForSelector('#newStudent');
   await p.evaluate(()=>window.openResultForgeTransfer('all'));const dl=p.waitForEvent('download',{timeout:120000});await p.click('#rfTransferExport');const browserBackup=await (await dl).path();assert((await fsp.stat(browserBackup)).size>50*1024*1024);
   const before=(await a.api(fee)).payments;await require('./simulate-missing-receipt.cjs')(a.email,'extra_fee_payments',before[0].id);
   // Use an actual named file to preserve the normal JSON file input behavior.
   const named=path.join(dir,'browser-backup.json');await fsp.copyFile(browserBackup,named);await p.setInputFiles('#rfTransferFile',named);
   await p.click('#rfTransferImport');await p.waitForSelector('#rfTransferModal',{state:'hidden',timeout:240000});
   assert(dialogs.at(-1).includes('Restored '),dialogs.at(-1));assert(uploads.filter(r=>r.url.endsWith('/chunk')&&r.status===201).length>1);assert(uploads.some(r=>r.url.endsWith('/finish')&&r.status===201));
   assert.equal((await a.api(fee)).payments.length,5);assert.deepEqual(errors,[]);
   console.log('PASS browser downloads and restores >50MB backup through bounded chunks with committed result');
  }finally{await browser.close();}
 }finally{await fsp.rm(dir,{recursive:true,force:true});}
})().catch(e=>{console.error(e);process.exitCode=1});
