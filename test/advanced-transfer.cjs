'use strict';
const assert=require('node:assert/strict'),{randomUUID}=require('node:crypto'),fs=require('node:fs'),academic=require('../academic-session'),school=require('../school-data');
assert.equal(process.env.RF_DISPOSABLE,'yes');
const origin='http://127.0.0.1:'+(process.env.PORT||5097)+'/',base=origin+'api/',year=academic.yearForDate(),ay=year+'-'+(year+1),today=school.todayInIndia(),date=year+'-04-01';
async function account(){const email=randomUUID()+'@example.invalid',pass=randomUUID();let token='';
 async function api(path,method='GET',body,status){const r=await fetch(base+path,{method,headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},body:JSON.stringify(body)});const j=await r.json();assert(status?r.status===status:r.ok,path+' '+r.status+' '+JSON.stringify(j));return j;}
 await api('auth/signup','POST',{email,pass,inviteCode:process.env.SIGNUP_CODE});token=(await api('auth/login','POST',{email,pass})).token;return{api,email,pass,token};}
(async()=>{
 const a=await account(),b=await account(),sid=randomUUID(),bsid=randomUUID();
 await a.api('students','POST',{students:[{id:sid,studentName:'Verified PDF Pupil',classSection:'5TH',fatherName:'Parent',motherName:'Mother',usesTransport:true,address:'North',feeAmount:12000}]});
 await b.api('students','POST',{students:[{id:bsid,studentName:'Other School',classSection:'5TH',usesTransport:true,address:'North',feeAmount:12000}]});
 const r={routeKey:'north',academicYear:ay,basis:'monthly',rate:'400',months:'12',autoOpening:'true'};
 const importRoutes=rows=>a.api('transport-ledger/routes/import','POST',{rows});
 assert.equal((await importRoutes([r])).added,1);assert.equal((await importRoutes([r])).skipped,1);
 assert.equal((await importRoutes([{...r,rate:'900'}])).rejected,1);
 assert.equal((await importRoutes([{...r,routeKey:'not-in-roster'}])).rejected,1);
 assert.equal(Number((await a.api('transport-ledger/register')).rates[0].rate),400);
 assert.equal((await b.api('transport-ledger/register')).rates.length,0);
 console.log('PASS route import creates only owned active route, repeated import idempotent, conflicting values rejected, tenant isolation');
 if(!process.env.CHROME)return;
 const {chromium}=require('playwright-core'),browser=await chromium.launch({executablePath:process.env.CHROME,args:['--no-sandbox','--disable-gpu','--single-process']});
 try{
  const ctx=await browser.newContext({viewport:{width:1280,height:900}});
  await ctx.route('**/*',route=>route.request().url().startsWith(origin)?route.continue():route.request().url().includes('xlsx.full')?route.fulfill({path:process.env.SHEETJS,contentType:'application/javascript'}):route.abort());
  const pdfPage=await ctx.newPage();
  const receipt='RF-VERIFIED-PDF-1';
  const headers=['academicYear','paymentDate','paymentTime','amount','paymentMode','receiptNo'];
  const values=[ay,date,'08:00','775.25','UPI',receipt];
  await pdfPage.setContent('<style>td,th{padding:12px;text-align:left}table{border-spacing:0}</style><table><tr>'+headers.map(x=>'<th>'+x+'</th>').join('')+'</tr><tr>'+values.map(x=>'<td>'+x+'</td>').join('')+'</tr></table>');
  const pdf=await pdfPage.pdf({format:'A4'});assert(pdf.length>2000);
  await pdfPage.setContent('<img width="100" height="100" src="data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/lF8AAAAASUVORK5CYII=">');
  const scanned=await pdfPage.pdf({format:'A4'});await pdfPage.close();
  const p=await ctx.newPage();p.setDefaultTimeout(20000);let messages=[],cancelLegacy=false;
  p.on('dialog',async d=>{messages.push(d.message());if(cancelLegacy&&d.message().startsWith('Found '))await d.dismiss();else await d.accept();});
  const pageErrors=[];p.on('pageerror',e=>pageErrors.push(e.message));p.on('console',m=>{if(m.type()==='error')console.log('browser console',m.text());});
  await p.goto(origin);await p.fill('#loginEmail',a.email);await p.fill('#loginPassword',a.pass);await p.click('#loginForm button[type=submit]');await p.waitForSelector('#newStudent');
  async function open(scope,id){await p.evaluate(([s,i])=>openResultForgeTransfer(s,i),[scope,id]);if(id)await p.selectOption('#rfTransferStudent',id);}
  async function verifiedPdf(replay){
    await open('fees',sid);await p.setInputFiles('#rfTransferFile',{name:'payments.pdf',mimeType:'application/pdf',buffer:pdf});await p.click('#rfTransferImport');
    await p.waitForSelector('#rfPdfReview',{state:'visible'});
    const raw=await p.locator('#rfPdfRaw').inputValue(),draft=await p.locator('#rfPdfTable').inputValue();
    assert(raw.includes(receipt));assert(draft.includes(receipt));console.log('PDF draft:',draft);
    await p.fill('#rfPdfTable',headers.join('\t')+'\n'+['',...values.slice(1)].join('\t'));await p.click('#rfPdfProceed');assert.match(await p.locator('#rfPdfErrors').textContent(),/academic session/);
    assert.equal((await a.api('fee-ledger/'+sid)).payments.length,replay?1:0);
    await p.fill('#rfPdfTable',headers.join('\t')+'\n'+values.join('\t'));await p.click('#rfPdfProceed');assert.match(await p.locator('#rfPdfErrors').textContent(),/Confirm/);
    await p.check('#rfPdfVerified');await p.click('#rfPdfProceed');
    await p.getByRole('button',{name:'Preview mapped records'}).click();await p.getByRole('button',{name:'Continue to confirmation'}).click();
    await p.waitForSelector('#rfTransferModal',{state:'hidden'});
    const ledger=await a.api('fee-ledger/'+sid);assert.equal(ledger.payments.length,1);assert.equal(Number(ledger.payments[0].amount),775.25);assert.equal(ledger.payments[0].receipt_no,receipt);
    assert.match(messages.at(-1),replay?/skipped 1/:/Payments added 1/);
  }
  await verifiedPdf(false);await verifiedPdf(true);
  await open('fees',sid);await p.setInputFiles('#rfTransferFile',{name:'image-only.pdf',mimeType:'application/pdf',buffer:scanned});await p.click('#rfTransferImport');await p.waitForTimeout(500);await p.waitForFunction(()=>document.getElementById('rfTransferHint').textContent.includes('draft only'));assert(messages.some(m=>m.includes('no searchable text')));await p.click('#rfTransferClose');
  const report=await a.api('money-report');assert.equal(report.entries.filter(r=>r.receipt===receipt).length,1);
  // Actual collection report CSV and register JSON downloads; no import allowed.
  await open('collection');assert(await p.locator('#rfTransferImport').isDisabled());await p.selectOption('#rfTransferFormat','csv');let download=p.waitForEvent('download');await p.click('#rfTransferExport');const csv=fs.readFileSync(await (await download).path(),'utf8');assert(csv.includes(receipt));assert(csv.includes('775.25'));await p.click('#rfTransferClose');
  await open('register');assert(await p.locator('#rfTransferImport').isDisabled());await p.selectOption('#rfTransferFormat','json');download=p.waitForEvent('download');await p.click('#rfTransferExport');const register=JSON.parse(fs.readFileSync(await (await download).path(),'utf8'));assert(register.some(r=>r.name==='Verified PDF Pupil'));await p.click('#rfTransferClose');
  // Legacy cancellation must never replace the roster.
  cancelLegacy=true;
  await p.locator('#importDbFile').setInputFiles({name:'legacy.csv',mimeType:'text/csv',buffer:Buffer.from('Class,Name,Father Name,Mother Name\n5TH,Should Not Add,P,M\n')});await p.waitForTimeout(700);assert(messages.some(m=>m.includes('Cancel to stop the import')));
  const roster=await a.api('students');assert.equal(roster.length,1);assert.equal(roster[0].id,sid);
  assert.deepEqual(pageErrors,[]);console.log('PASS actual PDF extraction, manual validation required, duplicate receipt replay, scanned PDF rejection, collection/register downloads, safe legacy cancel, and no page errors');
 }finally{await browser.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
