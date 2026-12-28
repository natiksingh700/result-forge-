const assert = require('node:assert/strict');
const { chromium } = require('playwright-core');
module.exports = async ({ school, base, pass, randomUUID }) => {
    const email = randomUUID() + '@example.invalid',
        api = await school(email);
    const browser = await chromium.launch({
        executablePath: process.env.CHROME,
        args: ['--no-sandbox', '--disable-gpu', '--disable-dev-shm-usage'],
    });
    const errors = [];
    let p;
    async function open(legacy = false) {
        const context = await browser.newContext({
            reducedMotion: 'reduce',
            viewport: { width: 1366, height: 920 },
        });
        await context.route('**/*', (r) =>
            r.request().url().startsWith(base)
                ? r.continue()
                : r.request().url().includes('xlsx.full')
                  ? r.fulfill({ path: process.env.SHEETJS, contentType: 'application/javascript' })
                  : r.abort(),
        );
        await context.addInitScript(
            () =>
                (window.print = () => {
                    window.printRequested = true;
                }),
        );
        p = await context.newPage();
        p.setDefaultTimeout(4000);
        p.on('pageerror', (e) => {
            console.log(e.stack.slice(0, 350));
            errors.push(e.message);
        });
        p.on('response', (r) => {
            if (r.status() >= 400) console.log(r.status(), r.url());
        });
        p.on('dialog', async (d) => {
            console.log('UI', d.message().slice(0, 140));
            await d.accept(
                d.type() === 'prompt'
                    ? d.message().startsWith('Academic')
                        ? '2026-27'
                        : d.message().startsWith('Opening')
                          ? '12,000'
                          : '11TH'
                    : undefined,
            );
        });
        await p.goto(base);
        if (legacy)
            await p.evaluate((user) => {
                localStorage.setItem(
                    'resultForgeSavedAdmitCards_' + user,
                    JSON.stringify([{ id: 'old', html: '<body>Old</body>', name: 'Prior', className: 'PG' }]),
                );
                localStorage.setItem(
                    'resultForgeAdmitClassTemplates_' + user,
                    JSON.stringify({ PG: { examName: 'Legacy', schedule: [] } }),
                );
                localStorage.setItem(
                    'resultForgeSavedAdmitCards_unrelated@example.invalid',
                    JSON.stringify([{ id: 'wrong' }]),
                );
            }, email);
        await p.fill('#loginEmail', email);
        await p.fill('#loginPassword', pass);
        await p.click('#loginForm button[type=submit]');
        await p.waitForSelector('#newStudent');
        await p.waitForFunction(() => localStorage.getItem('rf-migrated-v2_' + sessionStorage.currentUser));
    }
    const wait = async (selector, text) =>
        p.waitForFunction(([s, t]) => document.querySelector(s)?.textContent.includes(t), [selector, text]);
    const click = (s) => p.click(s),
        fill = (s, v) => p.fill(s, String(v));
    const report = async () => {
        if(!await p.isVisible('#navShowReportBtn'))await click('#navAccountSectionBtn');await click('#navShowReportBtn');
        await p.selectOption('#reportPeriod', 'all');
        await p.waitForFunction(() => document.querySelector('#reportIn').textContent !== '—');
    };
    const download = async (s) => {
        const [d] = await Promise.all([p.waitForEvent('download'), click(s)]);
        assert(!(await d.failure()));
        return await d.path();
    };
    try {
        await open(true);
        const migrated = (await api('school-records')).payload;
        assert.deepEqual(
            migrated.cards.map((c) => c.id),
            ['old'],
        );
        assert.equal(migrated.templates.PG.examName, 'Legacy');
        await p.reload();
        await p.waitForFunction(() => schoolState.data.cards.length === 1);
        assert.equal(await p.evaluate(() => schoolState.data.cards[0].id), 'old');
        console.log('PASS scoped legacy migration and replay');
        await wait('#statTotalClasses', '0');
        await click('#recordMenu summary');
        await click('#createClass');
        await wait('#statTotalClasses', '1');
        if (!(await p.isVisible('#removeClass'))) await click('#recordMenu summary');
        await click('#removeClass');
        await wait('#statTotalClasses', '0');
        await click('#newStudent');
        await p.selectOption('#dbClass', '5TH');
        for (const [id, v] of Object.entries({
            StudentName: 'Kiran',
            FatherName: 'Jay',
            MotherName: 'Priya',
            Dob: '2016-03-02',
        }))
            await fill('#db' + id, v);
        await fill('#dbAdmissionDate', require('../school-data').todayInIndia());
        await click('#addStudentForm [type=submit]');
        await wait('#statTotalClasses', '1');
        console.log('PASS browser student + empty class creation/removal');
        await p.evaluate(()=>{
            const canvas=document.createElement('canvas');
            canvas.width=canvas.height=100;
            const ctx=canvas.getContext('2d');
            ctx.fillStyle='#163968';
            ctx.beginPath(); ctx.arc(50,50,48,0,2*Math.PI); ctx.fill();
            ctx.fillStyle='white'; ctx.font='bold 26px serif';ctx.fillText('OAK',19,59);
            localStorage.setItem('logoImg_'+sessionStorage.currentUser,canvas.toDataURL());
        });
        // Use the real principal-signature upload shared with Results and Admit Cards.
        let signature;
        for (const tinted of [false,true]) {
            const sigPng = await p.evaluate(tinted => {
                const canvas = document.createElement('canvas');
                canvas.width=200; canvas.height=90;
                const ctx=canvas.getContext('2d');
                const paper=ctx.createLinearGradient(0,0,200,90);
                paper.addColorStop(0,tinted?'#f1e3c4':'#fff');
                paper.addColorStop(1,tinted?'#b5ab96':'#eee');
                ctx.fillStyle=paper; ctx.fillRect(0,0,200,90);
                ctx.fillStyle='#142f70'; ctx.font='italic 26px serif'; ctx.fillText('QA Sign',25,50);
                return canvas.toDataURL().split(',')[1];
            },tinted);
            const savedSignature = p.waitForResponse(r=>r.url().endsWith('/api/settings') && r.request().method()==='POST' && r.ok());
            await p.locator('#uploadPrincipalSig').setInputFiles({name:'qa-signature.png',mimeType:'image/png',buffer:Buffer.from(sigPng,'base64')});
            await savedSignature;
            signature = (await api('settings')).principal_sig_img;
            assert(signature?.startsWith('data:image/png;base64,'));
            const pixels=await p.evaluate(async src=>{
                const img=new Image(); img.src=src; await img.decode();
                const canvas=document.createElement('canvas'); canvas.width=img.width; canvas.height=img.height;
                const ctx=canvas.getContext('2d'); ctx.drawImage(img,0,0);
                const d=ctx.getImageData(0,0,img.width,img.height).data;
                let clear=0, ink=0;
                for(let i=0;i<d.length;i+=4){if(d[i+3]===0)clear++; if(d[i+3]>180 && d[i+2]>d[i])ink++;}
                return {clear:clear/(img.width*img.height),ink};
            },signature);
            assert(pixels.clear>.50 && pixels.ink>40,JSON.stringify(pixels));
        }
        console.log('PASS white and tinted shaded paper backgrounds removed, ink retained');
        await click('#tcOpen');
        await p.waitForSelector('#tcStudent option:nth-child(2)',{state:'attached'});
        await p.selectOption('#tcStudent',{index:1});
        assert.equal(await p.inputValue('#tcForm [name=name]'),'Kiran');
        await fill('#tcForm [name=school]','Oak School');
        for (const [key,value] of Object.entries({phone:'0123456789',email:'office@example.invalid',
            address:'School Road, Agra',board:'Affiliated to Example Board',remarks:'The student participated in school activities and maintained good academic performance.'}))
            await fill('#tcForm [name='+key+']',value);
        await fill('#tcForm [name=pen]','001234');
        await fill('#tcForm [name=attendance]','Total working days: 180 | Days attended: 175');
        await fill('#tcForm [name=subjects]','Mathematics, Science, English, Hindi, Social Studies');
        await fill('#tcForm [name=reason]','Family relocation');
        await click('#tcForm button');
        await wait('.tcPaper','Family relocation');
        assert.equal(await p.locator('.tcPrincipalSignature').getAttribute('src'),signature);
        await p.waitForFunction(()=>document.querySelector('.tcPrincipalSignature')?.naturalWidth>0);
        await click('#tcIssue');
        await wait('.tcPaper','TC-000001');
        await wait('.tcPaper','001234');
        assert.equal(await p.locator('.tcLine').count(),33);
        assert.equal(await p.locator('.tcPrincipalSignature').getAttribute('src'),signature);
        assert.equal((await api('transfer-certificates'))[0].certificate.principalSignature,signature);
        const [certificate] = await Promise.all([p.waitForEvent('popup'), click('#tcPrint')]);
        await certificate.waitForFunction(()=>document.body.innerText.includes('Kiran'));
        await certificate.waitForFunction(()=>document.querySelector('.tcHead img')?.naturalWidth>0 && document.querySelector('.tcPrincipalSignature')?.naturalWidth>0);
        assert.equal(await certificate.locator('.tcPrincipalSignature').getAttribute('src'),signature);
        assert((await certificate.pdf({preferCSSPageSize:true,path:process.env.TC_PDF})).length>1000);
        await certificate.close();
        await click('#tcClose');
        await click('#tcOpen');
        await click('#tcSaved');
        await click('#tcList button');
        await wait('.tcPaper','TC-000001');
        await wait('.tcPaper','001234');
        assert.equal(await p.locator('.tcLine').count(),33);
        await p.setViewportSize({width:320,height:740});
        assert(await p.evaluate(()=>tcDesk.scrollWidth<=tcDesk.clientWidth+1));
        await p.setViewportSize({width:1366,height:920});
        await click('#tcClose');
        console.log('PASS TC preview, issue, PDF, saved reprint and mobile');
        await report();
        await click('#salarySetup');
        for (const [name, v] of Object.entries({ name: 'Nia', amount: 16000, period: '2026-12' }))
            await fill('#salaryForm [name=' + name + ']', v);
        await click('#salaryForm .mr-primary');
        await wait('#salaryStats', '16,000');
        const values = () => p.locator('#salaryStats strong').allTextContents();
        const payment = async (name, amount, kind) => {
            await click('#reportAdd');
            await fill('#reportForm [name=name]', name);
            await p.selectOption('#reportForm [name=payKind]', kind);
            await fill('#reportForm [name=amount]', amount);
            await fill('#reportForm [name=date]', '2026-12-12');
            await click('#reportForm [type=submit]');
            await p.waitForSelector('#reportDialog', { state: 'hidden' });
        };
        await payment(' NIA ', 2000, 'advance');
        await wait('#salaryStats', '14,000');
        await payment('nia', 1000, 'advance');
        await wait('#salaryStats', '13,000');
        assert((await values())[1].includes('3,000'));
        await payment('Nia', 13000, 'salary');
        await wait('#reportIn', '16,000');
        assert.equal((await values())[3].replace(/\D/g, ''), '0');
        await payment('Nia', 500, 'salary');
        await wait('#salaryStats', 'Overpaid');
        await payment('Nia', 500, 'refund');
        await wait('#reportOut', '500');
        await p.waitForFunction(() => !salaryStats.innerText.includes('Overpaid'));
        await fill('#salaryPeriod', '2027-01');
        await p.dispatchEvent('#salaryPeriod', 'change');
        await wait('#salaryStats', '16,000');
        assert((await values())[3].includes('16,000'));
        await fill('#salaryPeriod', '2026-12');
        await p.dispatchEvent('#salaryPeriod', 'change');
        await wait('#salaryStats', '16,000');
        for (const kind of ['Salary refund', 'Salary payment']) {
            await p
                .locator('#salaryRows button')
                .filter({ hasText: kind })
                .filter({ hasText: '500' })
                .first()
                .click();
            await click('#reportDelete');
            await click('#reportRemove');
            await p.waitForSelector('#reportDialog', { state: 'hidden' });
            await p.waitForFunction(() => reportOut.textContent !== '—');
        }
        await wait('#reportIn', '16,000');
        await p.locator('#salaryRows button').first().click();
        await click('#reportEdit');
        await fill('#reportForm [name=notes]', 'Checked');
        await click('#reportForm [type=submit]');
        await wait('#salaryRows', 'Checked');
        console.log('PASS overpayment, refund, separate month, edits and deletions');
        await click('#allFolders');
        await p.waitForSelector('#ledgerFolders button');
        assert.equal(await p.locator('#ledgerFolders button').count(), 1);
        console.log('PASS Nia browser advances, settlement and grouping');
        const workbook = require(process.env.SHEETJS).read(
            require('node:fs').readFileSync(await download('#reportExcel')),
            { type: 'buffer' },
        );
        assert.equal(workbook.Sheets.Summary.B6.v, 16000);
        assert.equal(workbook.SheetNames.length, 4);
        const [print] = await Promise.all([p.waitForEvent('popup'), click('#reportPDF')]);
        await print.waitForFunction(() => document.body.innerText.includes('16,000'));
        assert((await print.pdf()).length > 1000);
        await print.close();
        for (const width of [1366, 768, 390, 320]) {
            await p.setViewportSize({ width, height: 820 });
            await p.waitForTimeout(350);
            const layout = await p.evaluate(() => {
                const a = reportFrom.getBoundingClientRect(),
                    b = reportTo.getBoundingClientRect();
                return [
                    document.documentElement.scrollWidth - innerWidth,
                    a.right <= b.left || a.bottom <= b.top,
                    moneyReportView.scrollWidth - moneyReportView.clientWidth,
                ];
            });
            console.log('layout', width, layout);
            assert(layout[1] && layout[0] <= 1 && layout[2] <= 1);
            if (await p.isVisible('#openNav')) {
                await click('#openNav');
                await p.waitForTimeout(380);
                const rect = await p.locator('#portalNav').boundingBox();
                assert(rect && rect.x >= -1 && rect.x < width);
                await click('#closeNav');
            }
        }
        await p.setViewportSize({ width: 1366, height: 920 });
        await click('#navShowAdmitCardBtn');
        await p.selectOption('#admitClassSelect', '5TH');
        await p.selectOption('#admitStudentSelect', { index: 1 });
        await click('#generateAdmitCardBtn');
        await fill('#acExam', 'Final exam');
        await p.locator('#acDateRows input[placeholder*=Subject]').first().fill('English');
        await p.locator('#acDateRows input[type=date]').first().fill('2026-12-29');
        await click('#acSave');
        await p.waitForFunction(() => schoolState.data.cards.length === 2);
        await p.evaluate(() => schoolState.flush());
        await click('#generateWholeClassAdmitBtn');
        const [bulk] = await Promise.all([p.waitForEvent('popup'), click('#acGenerate')]);
        await bulk.waitForFunction(() => document.body.innerText.toLowerCase().includes('kiran'));
        assert.equal(await bulk.locator('.principal-sig-img').first().getAttribute('src'),signature);
        await bulk.waitForFunction(()=>document.querySelector('.principal-sig-img')?.naturalWidth>0);
        assert((await bulk.pdf()).length > 1000);
        await bulk.close();
        await click('#logoutBtn');
        await p.waitForSelector('#loginEmail');
        await open();
        await p.reload();
        await p.waitForFunction(() => schoolState.data.cards.length === 2);
        assert.equal(
            await p.evaluate(() => schoolState.data.cards.find((card) => card.name === 'Kiran').examName),
            'Final exam',
        );
        console.log('PASS admit card in second browser context');
        await click('#tcOpen');
        await click('#tcSaved');
        await click('#tcList button');
        await wait('.tcPaper','TC-000001');
        assert.equal(await p.locator('.tcPrincipalSignature').getAttribute('src'),signature);
        await p.waitForFunction(()=>document.querySelector('.tcPrincipalSignature')?.naturalWidth>0);
        await click('#tcClose');
        console.log('PASS TC saved signature in a fresh browser session');
        await click('#tabGenerateBtn');
        await p.selectOption('#selectClassToGenerate', '5TH');
        await p.selectOption('#selectStudentToGenerate', { index: 1 });
        await p.waitForFunction(() => studentName.value.toUpperCase() === 'KIRAN');
        const marks = p.locator('[name="obtainedMarks[]"]');
        for (const input of await marks.all()) await input.fill('100');
        await marks.first().fill('-1');
        await click('#generateResultBtn');
        await wait('#marksError', '0 to 100');
        const subject = await p.locator('[name="subjectName[]"]').first().inputValue();
        await fill('#subjectRules', subject + '=60');
        await fill('#aggregateMin', '51');
        await click('#savePolicy');
        await p.evaluate(() => schoolState.flush());
        assert.equal((await api('school-records')).payload.policy.rules, subject + '=60');
        await marks.first().fill('50');
        await click('#generateResultBtn');
        await wait('#dispResult', 'Failed');
        await marks.first().fill('100');
        await click('#generateResultBtn');
        await wait('#dispCGPA', '10.0');
        assert.equal(await p.locator('#resultCard .principal-signature').getAttribute('src'),signature);
        await p.waitForFunction(()=>document.querySelector('#resultCard .principal-signature')?.naturalWidth>0);
        await p.waitForTimeout(800);
        assert.equal(+(await api('students'))[0].cgpa, 10);
        console.log('PASS result browser validation, passing and CGPA');
        if(!await p.isVisible('#navShowFeeManagerBtn'))await click('#navFeeSectionBtn');await click('#navShowFeeManagerBtn');
        await click('#feeClassFolderGrid button');
        await wait('#feeTableBody', 'Fee not set');
        await fill('#feeClassDefaultInput', '12000');
        await p.waitForTimeout(900);
        await click('#feeTableBody button');
        await p.waitForSelector('[data-year]');
        await click('[data-edit-opening]');
        await fill('#rfOpeningBalanceInput','12000');
        await click('#rfOpeningBalanceForm button[type=submit]');
        await wait('#feeLedgerView','12,000');
        await click('[data-year]');
        await click('[data-month="12"]');
        await fill('[name=discount]', '100.50');
        await click('#ledgerDiscountForm button');
        await p.waitForTimeout(300);
        await fill('#ledgerPaymentForm [name=amount]', '5000.25');
        await p.setInputFiles('[name=voucher]', {
            name: 'test.png',
            mimeType: 'image/png',
            buffer: Buffer.from(
                'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/lF8AAAAASUVORK5CYII=',
                'base64',
            ),
        });
        // Hold the post-save reconciliation request. The receipt must be shown
        // before the network read completes, and a new draft must survive it.
        let unblock,readStarted;
        const waitRead=new Promise(resolve=>readStarted=resolve);
        const gate=new Promise(resolve=>unblock=resolve);
        const compactRoute=/\/api\/fee-ledger\/[^/?]+\?compact=1$/;
        await p.route(compactRoute,async r=>{readStarted(); await gate;await r.continue();});
        const [receipt] = await Promise.all([p.waitForEvent('popup'), click('#ledgerPaymentForm [type=submit]')]);
        await receipt.waitForFunction(() => document.body.innerText.includes('RF-'));
        await receipt.close();
        await waitRead;
        await wait('#feeLedgerView','5,000.25');
        await fill('#ledgerPaymentForm [name=amount]','42');
        const reconciled=p.waitForResponse(r=>compactRoute.test(r.url()));
        unblock();await reconciled;await p.waitForTimeout(250);await p.unroute(compactRoute);
        assert.equal(await p.inputValue('#ledgerPaymentForm [name=amount]'),'42');
        console.log('PASS receipt shown before delayed history load; new draft preserved');
        const [voucher] = await Promise.all([p.waitForEvent('popup'), click('[data-voucher]')]);
        assert((await voucher.locator('iframe').getAttribute('src')).startsWith('data:image/png'));
        await voucher.close();
        await click('#ledgerBackMonths');
        await click('#ledgerBackYears');
        await click('#ledgerBackClass');
        await wait('#feeTableBody', '5,000.25');
        await wait('#feeTableBody', '6,899.25');
        await fill('#feeClassDefaultInput', '5100.75');
        await wait('#feeTableBody', '₹0 · Paid');
        await fill('#feeClassDefaultInput', '12000');
        await p.waitForTimeout(900);
        console.log('PASS browser voucher, receipt, opening and class totals');
        const sid = (await api('students'))[0].id;
        const transfer = async (scope, format) => {
            await p.evaluate((scope) => openResultForgeTransfer(scope), scope);
            await p.selectOption('#rfTransferFormat', format);
            if (scope === 'fees') await p.selectOption('#rfTransferStudent', sid);
            const path = await download('#rfTransferExport');
            const file = {
                name: 'test.' + format,
                mimeType: 'application/octet-stream',
                buffer: require('node:fs').readFileSync(path),
            };
            await p.setInputFiles('#rfTransferFile', file);
            await click('#rfTransferImport');
            await require('./transfer-review.cjs').confirmTransferReview(p,scope);
            await p.waitForSelector('#rfTransferModal', { state: 'hidden' });
            assert.equal((await api('students')).length, 1);
            assert.equal(+(await api('students'))[0].cgpa, 10);
            const state = await api('fee-ledger/' + sid);
            assert.equal(state.payments.length, 1);
            assert.equal(+state.discounts[0].amount, 100.5);
            console.log('PASS transfer', scope, format);
        };
        for (const fmt of ['json', 'xlsx', 'csv']) await transfer('fees', fmt);
        for (const kind of ['students', 'admit'])
            for (const fmt of ['json', 'xlsx', 'csv']) await transfer(kind, fmt);
        await transfer('all', 'json');
        await report();
        await wait('#reportIn', '5,000.25');
        await wait('#reportOut', '16,000');
        await wait('#reportNet', '10,999.75');
        console.log('PASS combined income / expense / net');
        for (const range of ['today', 'week', 'month', 'session', 'all']) {
            await p.selectOption('#reportPeriod', range);
            await p.waitForFunction(() => reportOut.textContent !== '—');
            const [from, to] = await p.evaluate(() => [reportFrom.value, reportTo.value]);
            const list = (await api('money-report' + (from ? '?from=' + from + '&to=' + to : ''))).entries;
            assert.equal(+(await p.textContent('#reportCount').then((s) => s.split(' ')[0])), list.length);
        }
        await p.selectOption('#reportPeriod', 'custom');
        await fill('#reportFrom', '2026-12-12');
        await fill('#reportTo', '2026-12-12');
        await p.dispatchEvent('#reportTo', 'change');
        await wait('#reportOut', '16,000');
        await fill('#reportSearch', '   NIa   ');
        await wait('#reportCount', '3 Entries');
        await click('#ledgerFolders button');
        await wait('#salaryStats', '3,000');
        await click('#allFolders');
        assert.equal(await p.locator('#reportPeriod').inputValue(), 'custom');
        assert.equal(await p.locator('#reportFrom').inputValue(), '2026-12-12');
        assert.equal(await p.locator('#reportTo').inputValue(), '2026-12-12');
        await p.selectOption('#reportPeriod', 'all');
        await wait('#reportIn', '5,000.25');
        await click('#tabManageBtn');
        await click('.edit-student-btn');
        await fill('#dbStudentName', 'Kiran Updated');
        await click('#addStudentForm [type=submit]');
        await wait('#dbTableBody', 'Kiran Updated');
        await click('.delete-btn');
        await wait('#statTotalClasses', '0');
        await report();
        await wait('#reportIn', '5,000.25');
        await wait('#reportRows', 'Kiran');
        console.log('PASS periods, custom search, folder reopen, browser student edit and deletion');
        await click('#logoutBtn');
        await click('#demoLoginBtn');
        await wait('#statTotalStudents', '10');
        await p.evaluate(() => openResultForgeTransfer('fees'));
        assert.equal(await p.locator('#rfTransferStudent option').count(), 11);
        await p.selectOption('#rfTransferScope', 'students');
        await download('#rfTransferExport');
        console.log('PASS local demo 10 student picker and student export');

        assert.deepEqual(errors, []);
    } catch (err) {
        console.log(await p?.evaluate(() => document.body.innerText.slice(-450)).catch(() => null));
        throw err;
    } finally {
        await browser.close();
    }
};
