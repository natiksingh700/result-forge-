'use strict';
const assert=require('node:assert/strict');
const {randomUUID,createHmac}=require('node:crypto');
assert.equal(process.env.RF_DISPOSABLE,'yes');
const base='http://127.0.0.1:5091/';
async function account(){
    const email=randomUUID()+'@example.invalid',pass=randomUUID();let token='';
    async function req(path,method='GET',body,status){
        const r=await fetch(base+'api/'+path,{method,headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},body:JSON.stringify(body)});
        const data=await r.json();assert(status?r.status===status:r.ok,[path,r.status,data.error].join(' '));return data;
    }
    await req('auth/signup','POST',{email,pass,inviteCode:process.env.SIGNUP_CODE});
    token=(await req('auth/login','POST',{email,pass})).token;
    return {req,email,pass};
}
async function run(){
    const a=await account(),b=await account();
    const payment={id:randomUUID(), name:'Neha',partyType:'other',direction:'out',amount:2000,date:'2026-12-26',time:'12:00',mode:'Cash',purpose:'Travel fare',expenseCategory:'Travel'};
    await a.req('money-report','POST',payment);
    const archive=(kind,name,archived=true)=>a.req('report-folders/visibility','PUT',{kind,name,archived});
    await b.req('report-folders/visibility','PUT',{kind:'person',name:'Neha',archived:true},404);
    await a.req('report-folders/visibility','PUT',{kind:'expense',name:'Expenses',archived:true},400);
    await archive('person',' nEHa  ');await archive('expense','Travel');
    let report=await a.req('money-report');
    assert.equal(report.archivedFolders.length,2);assert.equal(report.entries.length,1);assert.equal(+report.entries[0].amount,2000);
    assert.deepEqual((await b.req('money-report')).archivedFolders,[]);
    const backup=await a.req('school-backup');assert.equal(backup.archive.data.report_folder_archives.length,2);
    await archive('expense','travel',false);
    assert.equal((await a.req('money-report')).archivedFolders.length,1);
    // New transaction for the archived payee brings the folder back; existing money is unchanged.
    await a.req('money-report','POST',{...payment,id:randomUUID(),amount:100});
    report=await a.req('money-report');assert.equal(report.archivedFolders.length,0);assert.equal(report.entries.length,2);
    assert.equal(report.entries.reduce((n,x)=>n+Number(x.amount),0),2100);
    // Signed backup can restore folder visibility and older signed backups lacking the new table still work.
    await a.req('school-restore','POST',backup);
    assert.equal((await a.req('money-report')).archivedFolders.length,2);
    delete backup.archive.data.report_folder_archives;
    const signature=createHmac('sha256',process.env.AUTH_TOKEN_SECRET).update('ResultForge backup v2\n'+JSON.stringify(backup.archive)).digest('hex');
    await a.req('school-restore','POST',{archive:backup.archive,signature});
    console.log('PASS folder archive/restore, protected summary, tenant isolation, same payment retained, automatic reopen, backup compatibility');
    const deleteAccount=await account(), other=await account();
    const call=(kind,name,extra={},status)=>deleteAccount.req('report-folders/delete','POST',{kind,name,...extra},status);
    const sid=randomUUID();
    await deleteAccount.req('students','POST',{students:[{id:sid,studentName:'Neha',classSection:'5TH'}]});
    await deleteAccount.req('fee-ledger/'+sid+'/payments','POST',{requestId:randomUUID(),amount:111,paymentDate:'2026-12-26',paymentTime:'12:00',paymentMode:'Cash'});
    await deleteAccount.req('money-report','POST',{...payment,id:randomUUID()});
    await deleteAccount.req('money-report','POST',{...payment,id:randomUUID(),name:' neha ',amount:300,date:'2026-11-01',mode:'UPI',expenseCategory:'Food'});
    await deleteAccount.req('money-report','POST',{...payment,id:randomUUID(),name:'Other',amount:50});
    await other.req('money-report','POST',{...payment,id:randomUUID()});
    await deleteAccount.req('salary','PUT',{name:'NEHA',period:'2026-12',amount:16000});
    await call('expense','Expenses',{preview:true},400);await call('mode','Cash',{preview:true},400);
    const firstPreview=await call('person','Neha',{preview:true});
    assert.equal(firstPreview.entries,2);assert.equal(firstPreview.salaries,1);assert.equal(firstPreview.paid,2300);
    await call('person','Neha',{},409);
    await other.req('report-folders/delete','POST',{kind:'person',name:'Neha',confirmation:firstPreview.confirmation},409);
    await deleteAccount.req('money-report','POST',{...payment,id:randomUUID(),name:'NEHA',amount:100});
    await call('person','Neha',{confirmation:firstPreview.confirmation},409);
    const updated=await call('person','Neha',{preview:true});
    const deleted=await call('person','Neha',{confirmation:updated.confirmation});
    assert.equal(deleted.deletedEntries,3);assert.equal(deleted.deletedSalaries,1);
    report=await deleteAccount.req('money-report');
    assert.equal(report.entries.length,2);assert.equal(report.salaries.length,0);
    assert(report.entries.some(x=>x.source==='fee'&&+x.amount===111));assert(report.entries.some(x=>x.name==='Other'&&+x.amount===50));
    assert.equal((await other.req('money-report')).entries.length,1);
    const category=await call('expense','Travel',{preview:true});assert.equal(category.entries,1);
    await call('expense','Travel',{confirmation:category.confirmation});assert.equal((await deleteAccount.req('money-report')).entries.length,1);
    const deletedBackup=await deleteAccount.req('school-backup');
    assert(deletedBackup.archive.data.audit_events.some(e=>e.entity_type==='report_folder'&&e.action==='deleted'));
    assert.equal(deletedBackup.archive.data.audit_events.filter(e=>e.entity_type==='report_entry'&&e.action==='deleted').length,4);
    console.log('PASS permanent deletion all dates, confirmation required, stale preview, case-insensitive matching, salary deletion, cross-account isolation, student receipts and audit retained');
    if(!process.env.CHROME)return;
    const ui=await account(),{chromium}=require('playwright-core');
    await ui.req('money-report','POST',{...payment,id:randomUUID()});
    const browser=await chromium.launch({executablePath:process.env.CHROME,args:[...(await import('@sparticuz/chromium')).default.args,'--no-sandbox']});
    try{
        const ctx=await browser.newContext({viewport:{width:1200,height:900}});
        await ctx.route('**/*',r=>r.request().url().startsWith(base)?r.continue():r.abort());
        const p=await ctx.newPage();p.setDefaultTimeout(8000);let approve=false;p.on('dialog',d=>approve?d.accept():d.dismiss());
        await p.goto(base);await p.fill('#loginEmail',ui.email);await p.fill('#loginPassword',ui.pass);await p.click('#loginForm button[type=submit]');await p.waitForSelector('#newStudent');
        if(!await p.isVisible('#navShowReportBtn'))await p.click('#navAccountSectionBtn');await p.click('#navShowReportBtn');await p.selectOption('#reportPeriod','all');await p.waitForSelector('[data-expense-folder=travel]');
        assert.equal(await p.locator('#ledgerFolders button').count(),1);
        await p.click('[data-expense-folder=travel]');
        await p.waitForSelector('#reportDeleteFolder');await p.click('#reportDeleteFolder');
        await p.waitForFunction(()=>!reportDeleteFolder.disabled);
        assert.equal((await ui.req('money-report')).entries.length,1);
        assert((await p.locator('#reportOut').innerText()).includes('2,000'));
        approve=true;await p.click('#reportDeleteFolder');
        await p.waitForFunction(()=>reportFolderTitle.textContent==='All folders'&&reportOut.textContent.includes('0'));
        assert.equal(await p.locator('[data-expense-folder=travel]').count(),0);
        assert.equal(await p.locator('#ledgerFolders button').count(),0);
        assert.equal((await ui.req('money-report')).entries.length,0);
        await p.click('[data-expense-folder=all]');assert(!(await p.isVisible('#reportDeleteFolder')));
        console.log('PASS browser cancel/confirm permanent deletion, linked folder removal, totals, protected cashbook');
    }finally{await browser.close();}
}
run().catch(err=>{console.error(err);process.exitCode=1;});
