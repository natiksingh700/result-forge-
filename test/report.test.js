'use strict';

// Run with node --test test/report.test.js on Node 22.13+.
// Exercise the routes with disposable rows. SQLite stands in for PostgreSQL
// here, so this checks query results and rollback, not concurrent row locks.
const {test} = require('node:test');
const assert = require('node:assert/strict');
const {randomUUID} = require('node:crypto');
const {DatabaseSync} = require('node:sqlite');
const installReport = require('../report-api');

function setup(t) {
    const db = new DatabaseSync(':memory:');
    t.after(() => db.close());
    db.function('to_char', (value, format) => format==='FMMonth YYYY'?new Date(value+'T12:00:00Z').toLocaleDateString('en-GB',{month:'long',year:'numeric',timeZone:'UTC'}):value);
    // Real historical-class resolution is covered by disposable PostgreSQL tests.
    db.function('rf_fee_class', (owner, pupil, session, snapshot) => snapshot || null);
    // SQLite cannot test PostgreSQL advisory locks; the disposable PG integration tests do.
    db.function('hashtext', value => value);
    db.function('jsonb_array_length', value => value ? JSON.parse(value).length : 0);
    db.function('pg_advisory_xact_lock', value => null);
    db.exec(`
        CREATE TABLE students(id TEXT, user_email TEXT, "studentName" TEXT, "classSection" TEXT);
        CREATE TABLE fee_ledger_payments(id INTEGER, user_email TEXT, student_id TEXT,
            payment_date TEXT, payment_time TEXT, amount REAL, payment_mode TEXT, transaction_id TEXT,
            remarks TEXT, receipt_no TEXT, academic_year TEXT, created_at TEXT);
        INSERT INTO students VALUES ('s1','one','Pupil 1','5TH'), ('s2','two','Pupil 2','4TH');
        ALTER TABLE students ADD COLUMN "resultData" TEXT;
        CREATE TABLE school_salaries(user_email TEXT,name TEXT,staff_ref TEXT,period TEXT,amount REAL);
        CREATE TABLE staff_attendance_people(user_email TEXT,id TEXT,name TEXT,staff_code TEXT,role TEXT,archived INTEGER DEFAULT 0,directory_category TEXT DEFAULT '');
        CREATE TABLE staff_directory_categories(user_email TEXT,category_key TEXT,label TEXT);
        INSERT INTO fee_ledger_payments VALUES
          (1,'one','s1','2026-12-01','09:00',100,'Cash',NULL,NULL,'R1','2026-27','2026-12-01'),
          (2,'one','s1','2026-12-01','09:00',120,'UPI','abc',NULL,'R2','2026-27','2026-12-01'),
          (3,'two','s2','2026-12-01','10:15',500,'Cash',NULL,NULL,'R3','2026-27','2026-12-01');`);
    db.exec("ALTER TABLE fee_ledger_payments ADD COLUMN student_snapshot TEXT");
    db.exec("ALTER TABLE fee_ledger_payments ADD COLUMN request_key TEXT");
    db.exec("ALTER TABLE fee_ledger_payments ADD COLUMN payment_component TEXT NOT NULL DEFAULT 'regular'");
    db.exec("ALTER TABLE fee_ledger_payments ADD COLUMN billing_month TEXT");
    db.exec("ALTER TABLE fee_ledger_payments ADD COLUMN receipt_versions TEXT");
    db.exec("ALTER TABLE fee_ledger_payments ADD COLUMN manual_allocations TEXT");
    db.exec("CREATE TABLE transport_ledger_payments AS SELECT * FROM fee_ledger_payments WHERE 1=0");
    db.exec("CREATE TABLE extra_fee_payments AS SELECT *, 'uniform' AS fee_type, 28 AS uniform_size, 1 AS quantity, NULL AS exam_term, NULL AS material_category, NULL AS material_item FROM fee_ledger_payments WHERE 1=0");
    db.exec(require('../school-data').folderArchiveSchema.replace('DEFAULT NOW()','DEFAULT CURRENT_TIMESTAMP'));
    db.exec(require('../school-data').cashbookNameSchema);
    const pool = {
        connect: async () => pool,
        release() {},
        async query(sql, args = []) {
            const query = sql.replace('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY','BEGIN').replaceAll('::jsonb', '').replaceAll('::text','').replaceAll('::date','').replace('DEFAULT NOW()', 'DEFAULT CURRENT_TIMESTAMP').replace(' FOR UPDATE', '').replace(' FOR SHARE', '');
            const params = Object.fromEntries(args.map((v, i) => ['$' + (i + 1), v]));
            const rows = db.prepare(query).all(params);
            return {rows, rowCount: rows.length};
        }
    };
    const audit = [];
    const routes = {};
    const app = {};
    for (const verb of ['get','post','put','delete']) {
        app[verb] = (path, auth, setup, handle) => { routes[verb] = [setup, handle]; };
    }
    installReport(app, {
        pool,
        writeAuditEvent: async (req, event, connection) => {
            assert.equal(connection, pool);
            audit.push(event);
        }
    });
    async function call(verb, body = {}, email = 'one', query = {}) {
        const req = {method: verb.toUpperCase(), user: {email}, params: {id:body.id}, body, query};
        const res = {code:200, set(){return this;}, status(code){this.code=code;return this;}, json(data){this.data=data;}};
        const [prepare, handle] = routes[verb];
        let pending;
        await prepare(req, res, () => { pending = handle(req, res); });
        await pending;
        return res;
    }
    return {db, call, audit};
}
const entry = () => ({id: randomUUID(), direction:'out', name:'Book store', purpose:'Books',
    date:'2026-12-26', time:'15:20', amount:'21.75', mode:'UPI'});

test('inclusive dates, account boundaries and same-day receipts stay in sync', async t => {
    const {db, call} = setup(t);
    const get = async query => (await call('get', {}, 'one', query)).data.entries;
    assert.equal((await call('post', entry())).code, 201);
    assert.equal((await get({from:'2026-12-01', to:'2026-12-31'})).length, 3);
    assert.equal((await get({from:'2026-12-01', to:'2026-12-01'})).length, 2);
    assert.equal((await call('get', {}, 'two')).data.entries.length, 1);
    db.exec("DELETE FROM fee_ledger_payments WHERE id=1; UPDATE fee_ledger_payments SET payment_mode='Card' WHERE id=2");
    const rows = await get();
    assert.equal(rows.length, 2);
    assert.equal(rows[1].name, 'Pupil 1');
    assert.equal(rows[1].mode, 'Card');
    assert.equal(rows[1].direction, 'in');
    assert.equal((await call('delete',{id:'2',version:1})).code, 400);
});

test('manual entries reject invalid amounts, stale edits and duplicate requests and retain an audit trail', async t => {
    const {call, audit} = setup(t);
    const row = entry();
    for (const amount of ['0','-1','1.002','NaN','2e4']) {
        assert.equal((await call('post',{...row,amount})).code, 400);
    }
    assert.equal((await call('post',{...row,date:'2026-02-29'})).code, 400);
    assert.equal((await call('post',row)).code, 201);
    assert.equal((await call('post',row)).code, 409);
    assert.equal((await call('delete',{...row,version:1},'two')).code, 409);
    assert.equal((await call('put',{...row,direction:'in',version:1})).code, 200);
    assert.equal((await call('delete',{...row,version:1})).code, 409);
    assert.equal((await call('delete',{...row,version:2})).code, 200);
    assert.equal((await call('get')).data.entries.length, 2);
    assert.deepEqual(audit.map(event=>event.action),['added','edited','deleted']);
    assert.equal(audit[1].beforeData.direction, 'out');
    assert.equal(audit[1].afterData.direction, 'in');
});

test('registered staff ID and name are canonical and scoped to their school',async t=>{const {db,call}=setup(t);db.exec("INSERT INTO staff_attendance_people VALUES ('one','s-a','QA Staff','01','Teacher',0,'office'),('two','s-b','Other Staff','01','Teacher',0,'office'); INSERT INTO staff_directory_categories VALUES ('one','office','Office Team'),('two','office','Other School Team')");const data=(await call('get')).data;assert.equal(data.registeredStaff.length,1);assert.equal(data.registeredStaff[0].staffRef,'01');assert.equal(data.registeredStaff[0].directoryCategoryLabel,'Office Team');const saved=await call('post',{...entry(),partyType:'staff',name:'QA Staff',staffRef:'incorrect',registeredStaffId:'s-a'});assert.equal(saved.code,201);assert.equal(saved.data.entry.staffRef,'01');assert.equal((await call('post',{...entry(),partyType:'staff',name:'Other Staff',registeredStaffId:'s-b'})).code,404);});

test('retrying a converted manual entry never duplicates income and remains school-scoped',async t=>{const {db,call}=setup(t);const row=entry();db.prepare('UPDATE fee_ledger_payments SET request_key=? WHERE id=1').run('report-conversion:'+row.id);assert.equal((await call('post',row,'one')).code,409);assert.equal((await call('post',row,'two')).code,201);});
