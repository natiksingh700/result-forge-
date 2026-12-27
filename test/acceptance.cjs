'use strict';
// Only use with a disposable localhost database and mock email transport.
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const fs = require('node:fs');
const base = 'http://127.0.0.1:5091/';
assert.equal(process.env.RF_DISPOSABLE, 'yes');
const pass = randomUUID(),
    email = randomUUID() + '@example.invalid';
async function http(token, path, method = 'GET', body, status) {
    const r = await fetch(base + 'api/' + path, {
        method,
        headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
    });
    const data = await r.json();
    assert(status ? r.status === status : r.ok, [path, method, r.status, data.error].join(' '));
    return data;
}
async function school(email) {
    const info = { email, pass, inviteCode: process.env.SIGNUP_CODE };
    await http('', 'auth/signup', 'POST', info);
    const { token } = await http('', 'auth/login', 'POST', info);
    assert(token);
    return http.bind(null, token);
}
async function run() {
    const a = await school(email),
        b = await school(randomUUID() + '@example.invalid');
    assert.deepEqual(await a('students'), []);
    const id = randomUUID(),
        student = { id, studentName: 'Uma', classSection: '5TH', admitCardNo: '004', dob: '2016-02-29' };
    const fee = 'fee-ledger/' + id,
        year = '2026-2027';
    const post = (s) => a('students', 'POST', { students: [s] });
    await post(student);
    for (const subjectsData of ['Math: -1', 'Science: 101', 'Test: xx', 'Test: '])
        await a('students', 'POST', { students: [{ ...student, subjectsData }] }, 400);
    await a('students/' + id, 'PATCH', { ...student, dob: '2016-02-30' }, 400);
    await a('students/' + id, 'PATCH', { ...student, studentName: 'Uma II' });
    assert.equal((await a('students'))[0].studentName, 'Uma II');
    await post({ ...student, subjectsData: 'One: 100 | Two: 100' });
    assert.equal(+(await a('students'))[0].cgpa, 10);
    await a(fee + '/years', 'POST', { academicYear: year, openingBalance: 12000 });
    const payment = {
        academicYear: year,
        paymentDate: '2026-12-26',
        paymentTime: '09:30',
        amount: '5000.25',
        paymentMode: 'UPI',
        transactionId: '0009',
        remarks: 'instalment',
        requestId: randomUUID(),
        voucherData: 'data:image/png;base64,' + 'A'.repeat(512*1024),
    };
    await a(fee + '/payments', 'POST', { ...payment, paymentDate: '2027-02-30' }, 400);
    const { payment: p } = await a(fee + '/payments?compact=1', 'POST', payment);
    assert(p.hasVoucher && !Object.hasOwn(p,'voucher_data'));
    const compact=await a(fee+'?compact=1'),full=await a(fee);
    assert(compact.payments[0].hasVoucher && !Object.hasOwn(compact.payments[0],'voucher_data'));
    assert(JSON.stringify(full).length>100*JSON.stringify(compact).length);
    assert.equal(full.payments[0].voucher_data,payment.voucherData);
    assert.equal((await a(fee+'/payments/'+p.id+'/voucher')).voucher,payment.voucherData);
    await b(fee+'/payments/'+p.id+'/voucher','GET',undefined,404);
    assert((await a(fee+'/payments?compact=1','POST',payment)).skipped);
    console.log('PASS compact receipt responses and on-demand voucher isolation',JSON.stringify(full).length,JSON.stringify(compact).length);

    assert((await a(fee + '/payments', 'POST', payment)).skipped);
    const audit = async () =>
        (await a('audit-events?limit=200')).events.filter((e) => e.entity_type === 'payment');
    assert.deepEqual(
        (await audit()).map((e) => e.action),
        ['added'],
    );
    await a(fee + '/payments/' + p.id + '/mode', 'PUT', { paymentMode: 'Cash' });
    assert.equal((await audit())[0].before_data.payment_mode, 'UPI');
    await a(fee + '/payments/' + p.id, 'DELETE');
    assert.deepEqual(
        (await audit()).map((e) => e.action),
        ['deleted', 'edited', 'added'],
    );
    const file = {
        years: [{ academicYear: year, openingBalance: 12000 }],
        discounts: [{ academicYear: year, month: '12', amount: 200.5 }],
        payments: ['0001', '0002'].map((receiptNo) => ({ ...payment, receiptNo })),
    };
    const imp = (body) => a(fee + '/import', 'POST', body);
    assert.equal((await imp(file)).added, 2);
    assert.equal((await imp(file)).skipped, 2);
    const mixed = await imp({ ...file, payments: [...file.payments, { ...payment, amount: -2 }] });
    assert.equal(mixed.rejected, 1);
    const exported = await a(fee);
    assert.equal((await imp(exported)).skipped, 2);
    const summary = async () => (await a('fee-ledger/class-summary')).students[0];
    assert.equal(+(await summary()).payments_total, 10000.5);
    assert.equal(+(await summary()).discount_total, 200.5);
    assert.equal(+(await summary()).opening_balance_total, 12000);
    const canonical = (r) =>
        r.payments
            .map(({ id, created_at, ...row }) => row)
            .sort((a, b) => a.receipt_no.localeCompare(b.receipt_no));
    for (const row of exported.payments) await a(fee + '/payments/' + row.id, 'DELETE');
    assert.equal(+(await summary()).payments_total, 0);
    await imp(exported);
    assert.deepEqual(canonical(await a(fee)), canonical(exported));
    await b(fee, 'GET', undefined, 404);
    console.log('PASS signup login, roster, dates, fees, modes, history, round-trip and deduplication');
    const manual = 'money-report',
        period = '2026-12';
    await a('salary', 'PUT', { name: 'Nia', period, amount: 16000 });
    const entry = {
        name: ' NIA ',
        id: randomUUID(),
        direction: 'out',
        amount: 2000,
        mode: 'Cash',
        purpose: 'Advance',
        period,
        payKind: 'advance',
        date: '2026-12-26',
        time: '16:20',
    };
    await a(manual, 'POST', { ...entry, date: '2026-02-30' }, 400);
    await a(manual, 'POST', entry);
    await a(manual, 'POST', entry, 409);
    await a(manual, 'POST', { ...entry, id: randomUUID(), name: 'nia', amount: 1000 });
    await a(manual, 'POST', { ...entry, id: randomUUID(), name: 'Nia', payKind: 'salary', amount: 13000 });
    const report = await a(manual + '?from=2026-12-26&to=2026-12-26');
    assert.equal(report.entries.length, 5);
    assert.equal(
        report.payroll.reduce((s, r) => s + Number(r.amount), 0),
        16000,
    );
    assert.equal((await a(manual + '?from=2027-01-01')).entries.length, 0);
    assert.deepEqual((await b(manual)).entries, []);
    await a(
        'school-records',
        'PUT',
        { version: 0, payload: { cards: [], templates: { PG: { startDate: '2026-02-30' } }, classes: [] } },
        400,
    );
    await a('school-records', 'PUT', {
        version: 0,
        payload: { cards: [{ id: 'card' }], templates: { PG: {} }, classes: ['PG'] },
    });
    assert.equal((await b('school-records')).version, 0);
    await a('settings', 'POST', {
        school_name: 'Fixture School',
        school_tagline: 'QA',
        school_board: 'State',
        school_affiliation: 'State',
        remove_logo_bg: false,
    });
    const tc = {school:'Fixture School',studentId:id,name:'Uma',lastClass:'5TH',reason:'Moving',
        issued:'2025-03-31',left:'2025-03-30',dob:'2016-02-29'};
    const endpoint = 'transfer-certificates';
    await b(endpoint,'POST',tc,400);
    await a(endpoint,'POST',{...tc,left:'2025-02-30'},400);
    const unsigned = await a(endpoint,'POST',{...tc,principalSignature:'data:image/png;base64,AAAA'});
    assert.equal(unsigned.serial,1);
    assert.equal(unsigned.certificate.principalSignature,null); // Client cannot inject a signature.
    await a(endpoint,'POST',tc,409);
    assert.deepEqual(await b(endpoint),[]);
    const backup = await a('school-backup');
    assert.equal(backup.archive.data.transfer_certificates.length,1);
    console.log('PASS TC date validation, school isolation, duplicate issue and backup');
    if (process.env.RF_SECOND_DATABASE) await require('./restore.cjs')(backup, pass);
    await b('school-restore', 'POST', backup, 400);
    await a('school-restore', 'POST', { ...backup, archive: { ...backup.archive, created: 'changed' } }, 400);
    await a('school-records', 'PUT', { version: 1, payload: { cards: [], templates: {}, classes: ['UKG'] } });
    await a('school-records', 'PUT', { version: 1, payload: { cards: [], templates: {}, classes: [] } }, 409);
    assert.equal((await a('school-restore', 'POST', backup)).added, 1);
    assert.equal((await a('school-records')).payload.cards.length, 1);
    const restore = () => a('school-restore', 'POST', backup);
    assert.equal((await restore()).added, 0);
    await a(manual + '/' + entry.id, 'DELETE', { version: 1 });
    await a('students/' + id, 'DELETE');
    const history = (await a(manual)).entries.filter((row) => row.source === 'fee');
    assert.equal(history.length, 2);
    assert(history.every((row) => row.name === 'Uma' && row.className === '5TH' && row.admission === '004'));
    assert.equal((await restore()).added, 2);
    assert.equal((await restore()).added, 0);
    assert.deepEqual(canonical(await a(fee)), canonical(exported));
    console.log('PASS Nia amounts, date boundaries, snapshots, two schools, signed restore twice');
    const noID = { payments: [payment, payment] };
    assert.equal((await imp(noID)).added, 2);
    assert.equal((await imp(noID)).skipped, 2);
    const concurrent = await Promise.all([
        imp({ payments: [{ ...payment, receiptNo: 'Race' }] }),
        imp({ payments: [{ ...payment, receiptNo: 'Race' }] }),
    ]);
    assert.equal(
        concurrent.reduce((n, x) => n + x.added, 0),
        1,
    );
    const plain = {
        ...entry,
        name: '  Nia    Rao  ',
        id: randomUUID(),
        payKind: '',
        purpose: 'Travel',
        staffRef: 'A',
    };
    for (const staffRef of ['A', 'A', 'B']) await a(manual, 'POST', { ...plain, staffRef, id: randomUUID() });
    const people = (await a(manual)).entries.filter((r) => r.name === 'Nia Rao');
    assert.equal(people.length, 3);
    assert.equal(new Set(people.map((r) => r.staffRef)).size, 2);
    const income = { ...plain, id: randomUUID(), direction: 'in', amount: 150, purpose: 'Return' };
    await a(manual, 'POST', income);
    await b(manual + '/' + income.id, 'DELETE', { version: 1 }, 409);
    assert((await a(manual)).entries.some((r) => r.id === income.id && r.direction === 'in'));
    console.log('PASS concurrent and legacy imports, separate IDs and schools, manual cash, stale writes');
    if (process.env.RF_MOCK_EMAIL) {
        await a('auth/forgot-password', 'POST', { email });
        const token = fs.readFileSync(process.env.RF_MOCK_EMAIL, 'utf8').match(/token=([a-zA-Z0-9_-]+)/)[1];
        const reset = { token, newPassword: randomUUID() };
        await a('auth/reset-password', 'POST', reset);
        await a('auth/login', 'POST', { email, pass: reset.newPassword });
        await a('auth/reset-password', 'POST', reset, 400);
        console.log('PASS mock reset message, password change, single-use link');
    }
    if (process.env.CHROME) await require('./browser.cjs')({ school, base, pass, randomUUID });
}
run().catch((e) => {
    console.error(e);
    process.exitCode = 1;
});
