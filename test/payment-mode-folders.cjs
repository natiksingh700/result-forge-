'use strict';
// Disposable PostgreSQL + browser only. Each mode uses the same canonical ledger rows.
const assert=require('node:assert/strict');
const {randomUUID}=require('node:crypto');
assert.equal(process.env.RF_DISPOSABLE,'yes');
const base='http://127.0.0.1:5091/';
async function run(){
    const email=randomUUID()+'@example.invalid',pass=randomUUID();let token='';
    async function api(path,method='GET',body,status){
        const r=await fetch(base+'api/'+path,{method,headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},body:body?JSON.stringify(body):undefined});
        const data=await r.json();assert(status?r.status===status:r.ok,[path,r.status,data.error].join(' '));return data;
    }
    await api('auth/signup','POST',{email,pass,inviteCode:process.env.SIGNUP_CODE});
    token=(await api('auth/login','POST',{email,pass})).token;
    const sid=randomUUID();
    await api('students','POST',{students:[{id:sid,studentName:'Student Mode QA',classSection:'5TH',admitCardNo:'M01'}]});
    await api('salary','PUT',{name:'Staff Mode QA',period:'2026-12',amount:16000});
    await api('report-folders/visibility','PUT',{kind:'mode',name:'Cash',archived:true},400);
    if(!process.env.CHROME) return;
    const {chromium}=require('playwright-core');
    const browser=await chromium.launch({executablePath:process.env.CHROME,args:[...(await import('@sparticuz/chromium')).default.args,'--no-sandbox']});
    try{
        const ctx=await browser.newContext({viewport:{width:390,height:844}});
        await ctx.route('**/*',r=>r.request().url().startsWith(base)?r.continue():r.abort());
        const p=await ctx.newPage();p.setDefaultTimeout(8000);p.on('dialog',d=>d.accept());
        const errors=[];p.on('pageerror',e=>errors.push(e.message));
        const click=s=>p.click(s),fill=(s,v)=>p.fill(s,String(v)),select=(s,v)=>p.selectOption(s,v);
        const wait=(s,t)=>p.waitForFunction(([s,t])=>document.querySelector(s)?.textContent.includes(t),[s,t]);
        const mode=s=>'[data-payment-mode="'+s+'"]';
        const field=s=>'#reportForm [name='+s+']';
        async function submit(){await click('#reportForm [type=submit]');await p.waitForSelector('#reportDialog',{state:'hidden'});await p.waitForFunction(()=>reportOut.textContent!=='—');}
        async function home(){await click('#allFolders');await p.waitForSelector('#paymentModeFolders button');await p.waitForFunction(()=>reportOut.textContent!=='—');}
        await p.goto(base);await fill('#loginEmail',email);await fill('#loginPassword',pass);await click('#loginForm [type=submit]');await p.waitForSelector('#newStudent');
        // Desktop for forms, then verify phone folder layout below.
        await p.setViewportSize({width:1200,height:900});if(!await p.isVisible('#navShowFeeManagerBtn'))await click('#navFeeSectionBtn');await click('#navShowFeeManagerBtn');if(!await p.isVisible('#navShowReportBtn'))await click('#navAccountSectionBtn');await click('#navShowReportBtn');await select('#reportPeriod','all');await p.waitForFunction(()=>reportOut.textContent!=='—');
        assert.equal(await p.locator('#paymentModeFolders button').count(),6);
        assert.equal(await p.locator('#moneyReportView').getAttribute('data-folder-view'),'overview');
        assert.equal(await p.locator('#reportFolderTitle').textContent(),'All folders');
        assert(!(await p.isVisible('#allFolders')));
        assert(await p.isVisible('#reportFolderShortcuts'));
        assert(!(await p.isVisible('#reportAdvancedFilters')));
        assert(!(await p.isVisible('#reportDateFields')));
        await click('#reportFilterToggle');assert(await p.isVisible('#reportAdvancedFilters'));assert(await p.isVisible('#reportDateFields'));await click('#reportFilterToggle');
        await select('#reportPeriod','custom');assert(await p.isVisible('#reportDateFields'));await select('#reportPeriod','all');assert(!(await p.isVisible('#reportDateFields')));
        const modeColor=await p.locator('#paymentModeSection').evaluate(el=>getComputedStyle(el).backgroundColor);
        const expenseColor=await p.locator('#expenseFolderSection').evaluate(el=>getComputedStyle(el).backgroundColor);
        assert.notEqual(modeColor,expenseColor);
        for(const [i,label] of ['Cash','UPI','Bank Transfer','Cheque','Card','Other'].entries()){
            await click(mode(label));await wait('#reportFolderTitle',label);assert(!(await p.isVisible('#reportDeleteFolder')));
            assert(await p.isVisible('#salarySetup'));await click('#salarySetup');assert.equal(await p.locator('#salaryForm [name=name]').inputValue(),'');await click('#salaryClose');
            assert.equal(await p.locator('#moneyReportView').getAttribute('data-folder-view'),'mode');
            assert((await p.locator('#reportLocationTrail').textContent()).includes('Payment modes / '+label));
            assert(await p.isVisible('#allFolders'));assert(!(await p.isVisible('#paymentModeSection')));
            assert((await p.locator('#reportEntriesHeading').textContent()).includes(label));
            await click('#reportAdd');assert.equal(await p.locator(field('mode')).inputValue(),label);assert.equal(await p.locator(field('name')).inputValue(),'');
            assert((await p.locator('#reportReferenceLabel').textContent()).includes(['Cash receipt','UPI','Bank UTR','Cheque number','Card transaction','Reference'][i]),label+' '+await p.locator('#reportReferenceLabel').textContent());
            await p.check(field('direction')+'[value=out]');await fill(field('name'),'Vendor Mode QA');await fill(field('purpose'),'Mode test '+label);await fill(field('amount'),(i+1)*100);await fill(field('reference'),'REF-'+i);
            await submit();await wait('#reportOut',String((i+1)*100));await home();
        }
        await wait('#reportOut','2,100');assert.equal((await api('money-report')).entries.length,6);
        await click(mode('UPI'));await click('#reportAdd');await select('#reportPartyType','student');await p.waitForFunction(()=>reportStudent.options.length===2);await select('#reportStudent',sid);await fill(field('amount'),1250);
        await fill(field('reference'),'FEE-UPI-1');await submit();await wait('#reportIn','1,250');await wait('#reportFolderTitle','UPI');await home();
        assert(!(await p.locator('#ledgerFolders').innerText()).includes('Student Mode QA'));
        assert.equal(+(await api('fee-ledger/class-summary')).students.find(x=>x.student_id===sid).payments_total,1250);
        await click(mode('Bank Transfer'));await click('#reportAdd');await select('#reportPartyType','staff');assert.equal(await p.locator(field('direction')+':checked').inputValue(),'in');assert.equal(await p.locator(field('payKind')).inputValue(),'');await fill(field('name'),'Staff Mode QA');await select(field('payKind'),'advance');await fill(field('period'),'2026-12');await fill(field('amount'),3000);
        await submit();await wait('#reportOut','3,300');await home();
        await p.locator('#ledgerFolders button').filter({hasText:'Staff Mode QA'}).click();await wait('#salaryStats','13,000');await wait('#reportIn','3,000');
        await click('#reportAdd');await select(field('mode'),'Cheque');await fill(field('amount'),13000);await submit();await wait('#reportIn','16,000');await home();
        await click('[data-expense-folder=all]');await wait('#reportOut','18,100');await wait('#reportIn','1,250');
        await click('#reportAdd');await p.check(field('direction')+'[value=in]');await fill(field('name'),'Vendor Mode QA');await fill(field('purpose'),'Refund received');await fill(field('amount'),50);await select(field('mode'),'Cash');await submit();await wait('#reportIn','1,300');await home();
        await click(mode('Cash'));await wait('#reportIn','50');await wait('#reportOut','100');await p.locator('#reportRows button').filter({hasText:'Mode test Cash'}).click();await click('#reportEdit');await select(field('mode'),'Card');await submit();await wait('#reportFolderTitle','Card');await wait('#reportOut','600');await home();
        await click(mode('Cash'));await wait('#reportOut','₹0');await wait('#reportIn','50');await home();
        const raw=await api('money-report');assert.equal(raw.entries.length,10);
        const fee=raw.entries.find(r=>r.source==='fee');await api('fee-ledger/'+sid+'/payments/'+fee.id+'/mode','PUT',{paymentMode:'Card'});
        await click('#reportRefresh');await p.waitForFunction(()=>document.querySelector('[data-payment-mode="Card"]').textContent.includes('1,250'));
        await click(mode('Card'));await wait('#reportIn','1,250');await wait('#reportOut','600');
        await p.locator('#reportRows button').filter({hasText:'Mode test Cash'}).click();await click('#reportDelete');await click('#reportRemove');await p.waitForSelector('#reportDialog',{state:'hidden'});await wait('#reportOut','500');await home();
        await wait('#reportOut','18,000');await wait('#reportIn','1,300');
        assert.equal((await api('money-report')).entries.length,9);
        await p.setViewportSize({width:390,height:844});
        await click(mode('UPI'));await wait('#reportFolderTitle','UPI');assert(await p.isVisible('#allFolders'));
        await click('#reportBack');await wait('#reportFolderTitle','All folders');assert(await p.isVisible('#paymentModeSection'));assert(!(await p.isVisible('#allFolders')));
        assert(await p.isVisible('#moneyReportView'));assert(await p.isVisible('#reportFolderShortcuts'));
        // The arrow itself, not the secondary Back button, must traverse each nested type.
        await click('[data-expense-folder=all]');await wait('#reportFolderTitle','Expenses');await click('#reportBack');await wait('#reportFolderTitle','All folders');assert(await p.isVisible('#moneyReportView'));
        await p.locator('#ledgerFolders button').filter({hasText:'Staff Mode QA'}).click();await wait('#reportFolderTitle','Staff Mode QA');await click('#reportBack');await wait('#reportFolderTitle','All folders');assert(await p.isVisible('#moneyReportView'));
        // Second back from the overview exits to the actual previous Fee Management workspace.
        await click('#reportBack');assert(!(await p.isVisible('#moneyReportView')));
        assert(await p.locator('#navShowFeeManagerBtn').evaluate(el=>el.classList.contains('active-nav')));
        await p.setViewportSize({width:1200,height:900});if(!await p.isVisible('#navShowReportBtn'))await click('#navAccountSectionBtn');await click('#navShowReportBtn');await wait('#reportFolderTitle','All folders');
        await click('[data-expense-folder=all]');await wait('#reportFolderTitle','Expenses');assert.equal(await p.locator('#moneyReportView').getAttribute('data-folder-view'),'expense');await home();
        await p.locator('#ledgerFolders button').filter({hasText:'Staff Mode QA'}).click();await wait('#reportFolderTitle','Staff Mode QA');assert.equal(await p.locator('#moneyReportView').getAttribute('data-folder-view'),'staff');await home();
        await p.setViewportSize({width:390,height:844});await p.waitForFunction(()=>document.querySelector('#paymentModeFolders').scrollWidth<=document.querySelector('#paymentModeFolders').clientWidth+1);
        assert.deepEqual(errors,[]);
        console.log('PASS all 6 modes, mode forms, school cash book, student fee, staff salary, recipient sync, incoming cash, edit mode relocation, fee correction, deletion, mobile layout, distinct folder types, both navigation buttons and no duplication');
    }finally{await browser.close();}
}
run().catch(e=>{console.error(e);process.exitCode=1;});
