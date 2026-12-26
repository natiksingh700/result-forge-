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
    await api('salary','PUT',daily);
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
        await p.goto(base);await fill('#loginEmail',a.email);await fill('#loginPassword',a.pass);await click('#loginForm [type=submit]');await p.waitForSelector('#newStudent');await click('#navShowReportBtn');await select('#reportPeriod','all');
        await p.locator('#ledgerFolders button').filter({hasText:/Daily Work QA/i}).click();await fill('#salaryPeriod','2026-12');await wait('#salaryTypeSummary','Date-wise');await wait('#salaryStats','1,300');
        assert.deepEqual(await stats(),['1300','0','0','1300']);
        assert.equal(await p.locator('#salaryWorkDates button').count(),2);
        await click('#salaryAddWorkDate');assert.equal(await p.locator(field('salaryType')).inputValue(),'datewise');
        assert(await p.isVisible('#salaryDateLabel'));await fill(field('period'),'2026-12');await fill(field('date'),'2026-12-20');await fill(field('amount'),400);await click('#salaryForm .mr-primary');await p.waitForSelector('#salaryDialog',{state:'hidden'});await wait('#salaryStats','1,700');
        assert.equal(await p.locator('#salaryWorkDates button').count(),3);
        await p.locator('#salaryWorkDates button').filter({hasText:'20 Dec'}).click();assert.equal(await p.locator(field('date')).inputValue(),'2026-12-20');assert.equal(+await p.locator(field('amount')).inputValue(),400);
        await fill(field('amount'),500);await click('#salaryForm .mr-primary');await p.waitForSelector('#salaryDialog',{state:'hidden'});await wait('#salaryStats','1,800');
        await click('#reportAdd');await select('#reportForm [name=payKind]','advance');await fill('#reportForm [name=amount]',300);await click('#reportForm [type=submit]');await p.waitForSelector('#reportDialog',{state:'hidden'});await wait('#salaryStats','1,500');
        await click('#reportAdd');await select('#reportForm [name=payKind]','salary');await fill('#reportForm [name=amount]',1500);await click('#reportForm [type=submit]');await p.waitForSelector('#reportDialog',{state:'hidden'});await wait('#salaryStats div:last-child strong','₹0');
        assert.deepEqual(await stats(),['1800','300','1500','0']);
        await fill('#salaryPeriod','2027-01');await wait('#salaryDateEmpty','No wages');assert.deepEqual(await stats(),['0','0','0','0']);
        await click('#salarySetup');assert.equal(await p.locator(field('salaryType')).inputValue(),'datewise');assert((await p.locator(field('date')).inputValue()).startsWith('2027-01'));await click('#salaryClose');
        await click('#allFolders');await p.locator('#ledgerFolders button').filter({hasText:'Monthly Work QA'}).click();await fill('#salaryPeriod','2027-01');await wait('#salaryStats','16,000');assert(!(await p.isVisible('#salaryDateSection')));
        await click('#salarySetup');assert.equal(await p.locator(field('salaryType')).inputValue(),'monthly');assert(!(await p.isVisible('#salaryDateLabel')));
        await select(field('salaryType'),'datewise');await fill(field('date'),'2027-01-16');await fill(field('amount'),900);await click('#salaryForm .mr-primary');await p.waitForSelector('#salaryDialog',{state:'hidden'});await wait('#salaryStats','900');
        await fill('#salaryPeriod','2027-02');await wait('#salaryDateEmpty','No wages');assert.deepEqual(await stats(),['0','0','0','0']);
        await fill('#salaryPeriod','2026-12');await wait('#salaryStats','16,000');assert(!(await p.isVisible('#salaryDateSection')));
        await click('#allFolders');await wait('#reportOut','1,800');assert.equal((await api('money-report')).entries.length,2);
        assert.deepEqual(errors,[]);
        console.log('PASS browser date-wise wages, editing one date, salary advance/settlement, non-recurring month rollover, monthly carry-forward, switch to date-wise, historic salary preserved, no artificial expense');
    }finally{await browser.close();}
}
run().catch(e=>{console.error(e);process.exitCode=1;});
