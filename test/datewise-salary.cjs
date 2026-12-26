'use strict';
const assert=require('node:assert/strict');
const {randomUUID,createHmac}=require('node:crypto');
assert.equal(process.env.RF_DISPOSABLE,'yes');
const base='http://127.0.0.1:'+(process.env.RF_TEST_PORT||5091)+'/';
async function account(){
    const email=randomUUID()+'@example.invalid',pass=randomUUID();let token='';
    async function api(path,method='GET',body,status){
        const r=await fetch(base+'api/'+path,{method,headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},body:body?JSON.stringify(body):undefined});
        const data=await r.json();assert(status?r.status===status:r.ok,[path,r.status,data.error].join(' '));return data;
    }
    await api('auth/signup','POST',{email,pass,inviteCode:process.env.SIGNUP_CODE});
    token=(await api('auth/login','POST',{email,pass})).token;
    return {api,email,pass};
}
async function run(){
    const a=await account(),b=await account(),api=a.api;
    const daily={name:'Daily Work QA',period:'2026-12',salaryType:'datewise',date:'2026-12-10',amount:500};
    await api('salary','PUT',{...daily,date:'2026-12-32'},400);
    await api('salary','PUT',{...daily,date:'2027-01-01'},400);
    const withoutMonth={...daily};delete withoutMonth.period;await api('salary','PUT',withoutMonth);
    await api('salary','PUT',{...daily,name:' daily WORK qa ',date:'2026-12-15',amount:700});
    await api('salary','PUT',{...daily,amount:600}); // date-wise update, not duplicate
    await api('salary','PUT',{...daily,amount:600}); // idempotent
    await api('salary','PUT',{name:'Daily Work QA',period:'2026-12',amount:16000},400);
    await api('salary','PUT',{name:'Monthly Work QA',period:'2026-12',amount:16000});
    await api('salary','PUT',{...daily,name:'Monthly Work QA'},400);
    const first=await api('money-report');
    assert.equal(first.entries.length,0);
    assert.deepEqual(first.salaries.filter(r=>r.period.length===10).map(r=>[r.period,+r.amount]).sort(),[['2026-12-10',600],['2026-12-15',700]]);
    assert.deepEqual((await b.api('money-report')).salaries,[]);
    const backup=await api('school-backup');
    assert.equal(backup.archive.data.school_salaries.length,3);
    assert.deepEqual((await api('school-restore','POST',backup)).conflicts,[]);
    // An earlier signed backup from the other salary scheme must not create duplicate obligations.
    const conflicting=structuredClone(backup.archive);
    const oneDaily=conflicting.data.school_salaries.find(x=>x.period==='2026-12-10');
    conflicting.data.school_salaries.push({...oneDaily,period:'2026-12',amount:16000});
    const signature=createHmac('sha256',process.env.AUTH_TOKEN_SECRET).update('ResultForge backup v2\n'+JSON.stringify(conflicting)).digest('hex');
    const restored=await api('school-restore','POST',{archive:conflicting,signature});
    assert(restored.conflicts.some(x=>x.includes('monthly / date-wise conflict')));
    assert.equal((await api('money-report')).salaries.length,3);
    const audits=(await api('audit-events?limit=200')).events.filter(e=>e.entity_type==='salary');
    assert.equal(audits.length,4);assert(audits.some(e=>e.action==='edited'&&e.summary.includes('2026-12-10')));
    console.log('PASS API valid dates, per-day amounts, one row per work date, non-overlapping salary type, audit, backup and tenant isolation');
    if(!process.env.CHROME)return;
    const {chromium}=require('playwright-core');
    const browser=await chromium.launch({executablePath:process.env.CHROME,args:[...(await import('@sparticuz/chromium')).default.args,'--no-sandbox']});
    try{
        const ctx=await browser.newContext({viewport:{width:1200,height:900}});
        await ctx.route('**/*',r=>r.request().url().startsWith(base)?r.continue():r.abort());
        const p=await ctx.newPage();p.setDefaultTimeout(8000);p.on('dialog',d=>d.accept());
        const errors=[];p.on('pageerror',e=>errors.push(e.message));
        const click=s=>p.click(s),fill=(s,v)=>p.fill(s,String(v)),select=(s,v)=>p.selectOption(s,v);
        const wait=(s,t)=>p.waitForFunction(([s,t])=>document.querySelector(s)?.textContent.includes(t),[s,t]);
        const stats=async()=> (await p.locator('#salaryStats strong').allTextContents()).map(x=>x.replace(/[^0-9]/g,''));
        const field=s=>'#salaryForm [name='+s+']';
        await p.goto(base);await fill('#loginEmail',a.email);await fill('#loginPassword',a.pass);await click('#loginForm [type=submit]');await p.waitForSelector('#newStudent');if(!await p.isVisible('#navShowReportBtn'))await click('#navAccountSectionBtn');await click('#navShowReportBtn');await select('#reportPeriod','all');
        await p.waitForSelector('#salaryDueRows button');
        const dailyCard=p.locator('#ledgerFolders button').filter({hasText:/Daily Work QA/i});
        assert((await dailyCard.locator('.mr-due-badge').textContent()).includes('1,300'));
        assert.equal(await p.locator('#ledgerFolders button').filter({hasText:'Monthly Work QA'}).locator('.mr-due-badge').count(),0);
        await dailyCard.click();
        assert(await p.isVisible('#salaryWorkPeriod'));assert(!(await p.isVisible('#salaryPeriod')));
        await fill('#salaryWorkPeriod','2026-12-10');await wait('#salaryStats','600');
        assert.deepEqual(await stats(),['600','0','0','600']);
        assert.equal(await p.locator('#salaryWorkDates button').count(),2);
        // Direct calendar date in setup, with no separate month selector.
        await click('#salaryAddWorkDate');assert.equal(await p.locator(field('salaryType')).inputValue(),'datewise');
        assert(await p.isVisible('#salaryDateLabel'));assert(!(await p.isVisible('#salarySetupMonthLabel')));
        await fill(field('date'),'2026-12-20');await fill(field('amount'),400);await click('#salaryForm .mr-primary');await p.waitForSelector('#salaryDialog',{state:'hidden'});await wait('#salaryStats div:last-child strong','400');
        assert.equal(await p.locator('#salaryWorkDates button').count(),3);
        await p.locator('#salaryWorkDates button').filter({hasText:'20 Dec'}).click();assert.equal(await p.locator(field('date')).inputValue(),'2026-12-20');assert.equal(+await p.locator(field('amount')).inputValue(),400);
        await fill(field('amount'),500);await click('#salaryForm .mr-primary');await p.waitForSelector('#salaryDialog',{state:'hidden'});await wait('#salaryStats div:last-child strong','500');
        await fill('#salaryWorkPeriod','2026-12-10');await wait('#salaryStats div:last-child strong','600');
        await click('#reportAdd');assert(!(await p.isVisible('#payPeriodLabel')));assert(!(await p.isVisible('#payPeriodModeLabel')));assert(await p.isVisible('#payWorkDateLabel'));assert.equal(await p.locator('#reportForm [name=payWorkDate]').inputValue(),'2026-12-10');
        await select('#reportForm [name=payKind]','advance');await fill('#reportForm [name=amount]',100);await fill('#reportForm [name=date]','2026-12-12');await click('#reportForm [type=submit]');await p.waitForSelector('#reportDialog',{state:'hidden'});await wait('#salaryStats div:last-child strong','500');
        assert.deepEqual(await stats(),['600','100','0','500']);assert((await p.locator('#salaryTypeSummary .mr-due-badge').textContent()).includes('500'));assert.equal(await p.locator('#salaryTypeSummary .mr-due-badge').evaluate(el=>getComputedStyle(el).animationName),'mr-due-pulse');
        await click('#reportAdd');await select('#reportForm [name=payKind]','salary');await fill('#reportForm [name=amount]',500);await click('#reportForm [type=submit]');await p.waitForSelector('#reportDialog',{state:'hidden'});await wait('#salaryStats div:last-child strong','₹0');
        assert.deepEqual(await stats(),['600','100','500','0']);assert.equal(await p.locator('#salaryTypeSummary .mr-due-badge').count(),0);
        await click('#allFolders');await p.waitForSelector('#salaryDueRows button');assert((await dailyCard.locator('.mr-due-badge').textContent()).includes('1,200'));
        // Due list opens the exact unpaid date instead of the month.
        await p.locator('#salaryDueRows button').filter({hasText:'15 Dec'}).click();await wait('#salaryStats div:last-child strong','700');
        assert.equal(await p.locator('#salaryWorkPeriod').inputValue(),'2026-12-15');
        await click('#reportAdd');await fill('#reportForm [name=amount]',700);await click('#reportForm [type=submit]');await p.waitForSelector('#reportDialog',{state:'hidden'});await wait('#salaryStats div:last-child strong','₹0');
        await fill('#salaryWorkPeriod','2026-12-20');await wait('#salaryStats div:last-child strong','500');
        await click('#reportAdd');await fill('#reportForm [name=amount]',500);await click('#reportForm [type=submit]');await p.waitForSelector('#reportDialog',{state:'hidden'});await wait('#salaryStats div:last-child strong','₹0');
        await p.waitForFunction(()=>salaryDuePanel.hidden);
        // Deleting a settled dated payment restores its exact due alert; re-payment clears it again.
        await p.locator('#salaryRows button').filter({hasText:'Salary payment'}).click();await click('#reportDelete');await click('#reportRemove');
        await p.waitForSelector('#reportDialog',{state:'hidden'});await wait('#salaryStats div:last-child strong','500');
        assert((await p.locator('#salaryTypeSummary .mr-due-badge').textContent()).includes('500'));
        await click('#reportAdd');await fill('#reportForm [name=amount]',500);await click('#reportForm [type=submit]');await p.waitForSelector('#reportDialog',{state:'hidden'});await wait('#salaryStats div:last-child strong','₹0');
        await p.waitForFunction(()=>salaryDuePanel.hidden);
        // Date-wise salary does not repeat. Set a future date directly without month, no due alert yet.
        await fill('#salaryWorkPeriod','2027-01-01');await wait('#salaryStats','Not set');assert(!(await p.isVisible('#salaryPeriod')));
        await click('#salarySetup');assert.equal(await p.locator(field('salaryType')).inputValue(),'datewise');assert.equal(await p.locator(field('date')).inputValue(),'2027-01-01');assert(!(await p.isVisible('#salarySetupMonthLabel')));await click('#salaryClose');
        await click('#salaryAddWorkDate');await fill(field('date'),'2027-01-15');await fill(field('amount'),800);await click('#salaryForm .mr-primary');await p.waitForSelector('#salaryDialog',{state:'hidden'});await wait('#salaryStats div:last-child strong','800');
        assert(!(await p.isVisible('#salaryDuePanel')));
        // Existing monthly staff keeps month selection and never gets a date-wise due badge.
        await click('#allFolders');await p.locator('#ledgerFolders button').filter({hasText:'Monthly Work QA'}).click();await fill('#salaryPeriod','2027-01');await wait('#salaryStats','16,000');assert(!(await p.isVisible('#salaryWorkPeriod')));
        await click('#salarySetup');assert.equal(await p.locator(field('salaryType')).inputValue(),'monthly');assert(!(await p.isVisible('#salaryDateLabel')));
        await select(field('salaryType'),'datewise');await fill(field('date'),'2027-01-16');await fill(field('amount'),900);await click('#salaryForm .mr-primary');await p.waitForSelector('#salaryDialog',{state:'hidden'});await wait('#salaryStats div:last-child strong','900');assert(!(await p.isVisible('#salaryPeriod')));
        await fill('#salaryWorkPeriod','2027-02-01');await wait('#salaryStats','Not set');
        await select('#salaryPeriodKind','month');await fill('#salaryPeriod','2026-12');await wait('#salaryStats','16,000');
        await click('#allFolders');await wait('#reportOut','1,800');
        const report=await api('money-report');
        assert.equal(report.entries.length,4);assert(report.entries.every(r=>r.period.length===10));
        assert.equal(report.entries.find(r=>r.payKind==='advance').date,'2026-12-12');
        // Existing whole-month entries never disappear. The user can explicitly
        // allocate an older payment to its work date without changing cash date.
        await api('salary','PUT',{name:'Legacy Date QA',salaryType:'datewise',date:'2026-12-11',amount:250});
        await api('money-report','POST',{id:randomUUID(),name:'Legacy Date QA',partyType:'staff',purpose:'Old monthly payout',direction:'out',amount:250,date:'2026-12-22',time:'12:00',mode:'Cash',payKind:'salary',period:'2026-12'});
        await click('#reportRefresh');await wait('#salaryDueRows','Legacy Date QA');
        await p.locator('#salaryDueRows button').filter({hasText:'Legacy Date QA'}).click();await wait('#salaryStats div:last-child strong','250');
        assert(await p.isVisible('#salaryAllocationHint'));
        await p.locator('#salaryUnassignedRows button').first().click();await click('#reportEdit');
        await select('#reportForm [name=payPeriodMode]','date');await fill('#reportForm [name=payWorkDate]','2026-12-11');
        assert.equal(await p.locator('#reportForm [name=date]').inputValue(),'2026-12-22');
        await click('#reportForm [type=submit]');await p.waitForSelector('#reportDialog',{state:'hidden'});await wait('#salaryStats div:last-child strong','₹0');
        assert(!(await p.isVisible('#salaryAllocationHint')));await p.waitForFunction(()=>salaryDuePanel.hidden);
        const legacy=(await api('money-report')).entries.find(r=>r.name==='Legacy Date QA');assert.equal(legacy.period,'2026-12-11');assert.equal(legacy.date,'2026-12-22');
        // Reproduce a normal cash expense recorded before salary setup, including
        // a staff reference, multiple dates, an unrelated expense and a namesake.
        const general={id:randomUUID(),name:'Staff Auto',staffRef:'Staff Auto',partyType:'other',purpose:'TRANSPORT',direction:'out',amount:650,date:'2026-12-26',time:'01:06',mode:'Cash',expenseCategory:'Expenses'};
        await api('money-report','POST',general);
        await api('money-report','POST',{...general,id:randomUUID(),name:' staff AUTO ',date:'2026-12-25',amount:300});
        await api('money-report','POST',{...general,id:randomUUID(),amount:20,salaryExcluded:true});
        await api('money-report','POST',{...general,id:randomUUID(),staffRef:'Another ID',amount:100});
        await api('money-report','POST',{...general,id:randomUUID(),direction:'in',amount:10});
        assert.equal((await api('money-report')).automaticSalaryPayments.length,0);
        await api('salary','PUT',{name:'STAFF AUTO',staffRef:'STAFF AUTO',salaryType:'datewise',date:'2026-12-26',amount:700});
        await api('salary','PUT',{name:'STAFF AUTO',staffRef:'STAFF AUTO',salaryType:'datewise',date:'2026-12-25',amount:500});
        const matched=await api('money-report?from=2026-12-01&to=2026-12-01');
        assert.equal(matched.entries.length,0);assert.equal(matched.automaticSalaryPayments.length,2);
        assert.deepEqual(matched.automaticSalaryPayments.map(x=>[x.date,+x.amount]),[['2026-12-26',650],['2026-12-25',300]]);
        await click('#allFolders');await click('#reportRefresh');await wait('#salaryDueRows','STAFF AUTO');
        const autoDue=p.locator('#salaryDueRows button').filter({hasText:/Staff Auto/i});
        assert.equal(await autoDue.count(),2);
        assert((await autoDue.filter({hasText:'26 Dec'}).innerText()).includes('₹50'));
        assert((await autoDue.filter({hasText:'25 Dec'}).innerText()).includes('₹200'));
        await autoDue.filter({hasText:'26 Dec'}).click();await wait('#salaryStats div:last-child strong','₹50');
        assert.deepEqual(await stats(),['700','0','650','50']);
        assert((await p.locator('#salaryRows button').innerText()).includes('automatic'));
        await fill('#salaryWorkPeriod','2026-12-25');await wait('#salaryStats div:last-child strong','₹200');assert.deepEqual(await stats(),['500','0','300','200']);
        await fill('#salaryWorkPeriod','2026-12-26');await wait('#salaryStats div:last-child strong','₹50');
        await p.locator('#salaryRows button').click();await click('#reportEdit');
        assert.equal(await p.locator('#reportForm [name=payKind]').inputValue(),'');
        await p.check('#reportForm [name=salaryExcluded]');await click('#reportForm [type=submit]');await p.waitForSelector('#reportDialog',{state:'hidden'});await wait('#salaryStats div:last-child strong','₹700');
        const entry=p.locator('#reportRows button').filter({hasText:'₹650'});await entry.click();await click('#reportEdit');
        assert(await p.locator('#reportForm [name=salaryExcluded]').isChecked());
        await p.uncheck('#reportForm [name=salaryExcluded]');await fill('#reportForm [name=amount]',700);await click('#reportForm [type=submit]');await p.waitForSelector('#reportDialog',{state:'hidden'});await wait('#salaryStats div:last-child strong','₹0');
        assert.equal(await p.locator('#salaryTypeSummary .mr-due-badge').count(),0);
        const savedGeneral=(await api('money-report')).entries.find(x=>x.id===general.id);
        assert.equal(savedGeneral.payKind,'');assert.equal(savedGeneral.expenseCategory,'Expenses');assert.equal(+savedGeneral.amount,700);
        await p.locator('#salaryRows button').click();await click('#reportDelete');await click('#reportRemove');await p.waitForSelector('#reportDialog',{state:'hidden'});await wait('#salaryStats div:last-child strong','₹700');
        console.log('PASS automatic general wage payments: 700-650=50; separate dates, exclusions, namesake, date filters, edit/delete and no double count');
        assert.deepEqual(errors,[]);
        console.log('PASS browser pure date-wise controls, per-date advances/settlement, due badges, no future alerts, no recurrence, monthly history, independent payment date, no duplicate expense');
    }finally{await browser.close();}
}
run().catch(e=>{console.error(e);process.exitCode=1;});
