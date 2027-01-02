'use strict';
const calendar=require('./school-calendar');
const staffFinance=require('./staff-finance');
const crypto = require('node:crypto');
const receiptIdentity=require('./receipt-identity');
const dateOK = (s) =>
    typeof s === 'string' &&
    /^[1-9]\d{3}-\d\d-\d\d$/.test(s) &&
    Number.isFinite(Date.parse(s)) &&
    new Date(s).toISOString().slice(0, 10) === s;
const normalizedDob = value=>String(value??'').trim().replace(/^(\d\d)[/. -](\d\d)[/. -](\d{4})$/,'$3-$2-$1');
const dobOK = value=>!value||(dateOK(normalizedDob(value))&&normalizedDob(value)<=todayInIndia());
const birthBeforeAdmission=(dob,admission,precision='day')=>!dob||!admission||!dateOK(normalizedDob(dob))||!dateOK(admission)||normalizedDob(dob)<(precision==='month'?new Date(Date.UTC(Number(admission.slice(0,4)),Number(admission.slice(5,7)),0)).toISOString().slice(0,10):admission);
const yearOK = (y) => {
    if(typeof y!=='string')return false;
    const parts = /^(\d{4})\s*[-–/]\s*(\d{2}|\d{4})$/.exec(y);
    return !!parts && Number(parts[1])>=1000 && Number(parts[1])<9999 && String(Number(parts[1]) + 1).endsWith(parts[2]);
};
const academicYearForDate = (date) => {
    if (!dateOK(date)) throw bad('Choose a valid payment date.');
    const start = calendar.startYear(date);
    return start + '-' + (start + 1);
};
// Cash receipts use the school's India calendar, independent of the server or browser timezone.
const todayInIndia = (now = new Date()) => new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Kolkata', year: 'numeric', month: '2-digit', day: '2-digit'
}).format(now);
const currentAcademicYear = () => academicYearForDate(todayInIndia());
// Caller holds the school advisory transaction lock. Preserve any existing short/full year label and opening balance.
async function ensureAcademicYear(c, email, sid, year) {
    if (!yearOK(year)) throw bad('Choose a valid academic year.');
    const existing = await c.query(
        'SELECT academic_year FROM fee_ledger_years WHERE user_email=$1 AND student_id=$2 AND left(academic_year,4)=$3 ORDER BY id LIMIT 1',
        [email, sid, year.slice(0,4)]
    );
    if (existing.rowCount) return existing.rows[0].academic_year;
    await c.query('INSERT INTO fee_ledger_years(user_email,student_id,academic_year,opening_balance) VALUES($1,$2,$3,0) ON CONFLICT DO NOTHING',[email,sid,year]);
    return year;
}
const onOrAfterSessionStart = (date, year) =>
    dateOK(date) &&
    yearOK(year) &&
    date >= calendar.startDate(year.slice(0,4)); // Late receipts may settle an earlier session.
const money = (x) => ['string','number'].includes(typeof x) && /^\d{1,10}(\.\d{1,2})?$/.test(String(x));
const tidy = (s) =>
    String(s || '')
        .normalize('NFC')
        .trim()
        .replace(/\s+/gu, ' ');
const reportFolderKey=(kind,name,ref='')=>JSON.stringify([kind,tidy(name).toLowerCase(),kind==='person'?tidy(ref).toLowerCase():'']);
const folderArchiveSchema=`CREATE TABLE IF NOT EXISTS report_folder_archives (
    user_email TEXT NOT NULL, folder_key TEXT NOT NULL, kind TEXT NOT NULL CHECK(kind IN ('person','expense')),
    name TEXT NOT NULL, staff_ref TEXT NOT NULL DEFAULT '', archived_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    PRIMARY KEY(user_email,folder_key))`;
const bad = (message) => Object.assign(new Error(message), { status: 400 });
// A completed student's last actual enrollment comes from immutable session
// history, not profile.start_year (which advances each April even after graduation).
async function feeAdmissionProfile(c,email,sid) {
    return (await c.query(`SELECT p.admission_year,p.admission_date::text,p.completed,
        CASE WHEN p.completed THEN (SELECT MAX(h.start_year) FROM student_session_history h
        WHERE h.user_email=p.user_email AND h.student_id=p.student_id) END AS last_enrolled_year
        FROM student_session_profiles p WHERE p.user_email=$1 AND p.student_id=$2`,[email,sid])).rows[0];
}
function assertEnrolledSession(profile,year) {
    if(!profile?.completed)return;
    const last=profile.last_enrolled_year;
    const start=Number(year.slice(0,4));
    // An old imported profile may lack former-year history. Do not guess its last
    // session, but completed pupils cannot newly owe fees in today's session.
    if(last!=null?start>Number(last):start>=Number(currentAcademicYear().slice(0,4)))
        throw bad('Student has completed school. Choose a session when this student was enrolled.');
}

// Enforce at the insertion boundary, not when reading/comparing saved receipts.
// That preserves pre-existing records, identical import replay and signed backups.
async function validateStudentReceipt(c, email, sid, date, year, monthly=false) {
    if (!dateOK(date) || date > todayInIndia()) throw bad('Actual payment date cannot be in the future.');
    const profile = await feeAdmissionProfile(c,email,sid);
    assertEnrolledSession(profile,year);
    if(profile?.admission_date && ((monthly?date.slice(0,7)<profile.admission_date.slice(0,7):date<profile.admission_date) || Number(year.slice(0,4))<Number(academicYearForDate(profile.admission_date).slice(0,4))))
        throw bad('Payment cannot be recorded before this student’s admission date.');
    if (profile?.admission_year != null && Number(year.slice(0, 4)) < Number(profile.admission_year))
        throw bad('Payment cannot be recorded for a session before this student was admitted.');
}

// Fee configuration allocates liability/discount to a session, not to a cash date.
// A pupil with no known admission boundary may have legitimate older records.
async function validateFeeAllocation(c,email,sid,year,month=null) {
    if(!yearOK(year)||month!==null&&!/^(0[1-9]|1[012])$/.test(month))throw bad('Choose a valid academic year and month.');
    const start=Number(year.slice(0,4));
    if(start>Number(currentAcademicYear().slice(0,4)))throw bad('Choose the current or a previous academic year.');
    const profile=await feeAdmissionProfile(c,email,sid);
    assertEnrolledSession(profile,year);
    if(profile?.admission_year!=null&&start<Number(profile.admission_year)||
       profile?.admission_date&&start<Number(academicYearForDate(profile.admission_date).slice(0,4)))
        throw bad('Fees and discounts cannot be configured for a session before this student was admitted.');
    if(month!==null&&profile?.admission_date&&(start+(Number(month)<calendar.month()?1:0))+'-'+month<profile.admission_date.slice(0,7))
        throw bad('Discount cannot be configured for a month before this student was admitted.');
}

const cashbookNameSchema=`CREATE TABLE IF NOT EXISTS report_cashbook_names (user_email TEXT PRIMARY KEY, name TEXT NOT NULL CHECK(length(name) BETWEEN 1 AND 160))`;
const migration = `
CREATE TABLE IF NOT EXISTS transfer_certificates (
    user_email TEXT NOT NULL, serial INTEGER NOT NULL CHECK(serial>0),
    student_id TEXT NOT NULL, certificate JSONB NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    PRIMARY KEY(user_email,serial), UNIQUE(user_email,student_id)
);
${folderArchiveSchema};
${cashbookNameSchema};
CREATE TABLE IF NOT EXISTS school_records (
 user_email TEXT PRIMARY KEY, version INTEGER NOT NULL DEFAULT 1, payload JSONB NOT NULL);
CREATE TABLE IF NOT EXISTS school_salaries (
 user_email TEXT NOT NULL, party TEXT NOT NULL, name TEXT NOT NULL, staff_ref TEXT NOT NULL,
 period TEXT NOT NULL, amount NUMERIC(12,2) NOT NULL CHECK(amount>=0), PRIMARY KEY(user_email,party,period));
-- Preserve historical person identities on salary configuration rows, so a
-- signed backup made before a rename or staff link cannot recreate the old
-- obligation. These aliases survive ordinary activity-history clearing.
ALTER TABLE school_salaries ADD COLUMN IF NOT EXISTS former_parties TEXT[] NOT NULL DEFAULT '{}';
ALTER TABLE report_entries ADD COLUMN IF NOT EXISTS staff_ref TEXT NOT NULL DEFAULT '',
 ADD COLUMN IF NOT EXISTS pay_kind TEXT NOT NULL DEFAULT '', ADD COLUMN IF NOT EXISTS period TEXT NOT NULL DEFAULT '',
 ADD COLUMN IF NOT EXISTS party_type TEXT, ADD COLUMN IF NOT EXISTS expense_category TEXT, ADD COLUMN IF NOT EXISTS salary_excluded BOOLEAN NOT NULL DEFAULT FALSE;
ALTER TABLE fee_ledger_payments ADD COLUMN IF NOT EXISTS student_snapshot JSONB,
 ADD COLUMN IF NOT EXISTS request_key TEXT,
 ADD COLUMN IF NOT EXISTS archive_id UUID DEFAULT gen_random_uuid();
${require("./monthly-receipts").schema("fee_ledger_payments")}
CREATE UNIQUE INDEX IF NOT EXISTS rf_archive_receipt ON fee_ledger_payments(user_email,archive_id);
CREATE UNIQUE INDEX IF NOT EXISTS payment_requests ON fee_ledger_payments(user_email,student_id,request_key);
CREATE INDEX IF NOT EXISTS receipt_lookup ON fee_ledger_payments(user_email,receipt_no);
CREATE INDEX IF NOT EXISTS receipt_case_lookup ON fee_ledger_payments(user_email,lower(btrim(receipt_no)));
CREATE OR REPLACE FUNCTION rf_snapshot_student() RETURNS trigger AS $$
DECLARE st students%ROWTYPE;
BEGIN
 IF TG_OP='INSERT' THEN
  IF NEW.student_snapshot IS NULL THEN
   SELECT * INTO st FROM students WHERE id=NEW.student_id AND user_email=NEW.user_email;
   NEW.student_snapshot:=jsonb_build_object('name',st."studentName",'class',rf_fee_class(NEW.user_email,NEW.student_id,NEW.academic_year,NULL),'admission',st."resultData"::jsonb->>'admitCardNo');
  END IF;
  RETURN NEW;
 END IF;
 UPDATE fee_ledger_payments SET student_snapshot=jsonb_build_object('name',OLD."studentName",'class',rf_fee_class(OLD.user_email,OLD.id,fee_ledger_payments.academic_year,NULL),'admission',OLD."resultData"::jsonb->>'admitCardNo')
 WHERE user_email=OLD.user_email AND student_id=OLD.id AND student_snapshot IS NULL;
 RETURN OLD;
END; $$ LANGUAGE plpgsql;
DROP TRIGGER IF EXISTS rf_payment_snapshot ON fee_ledger_payments;
CREATE TRIGGER rf_payment_snapshot BEFORE INSERT ON fee_ledger_payments FOR EACH ROW EXECUTE FUNCTION rf_snapshot_student();
DROP TRIGGER IF EXISTS rf_student_snapshot ON students;
CREATE TRIGGER rf_student_snapshot BEFORE DELETE ON students FOR EACH ROW EXECUTE FUNCTION rf_snapshot_student();
`;

async function transaction(pool, fn) {
    const c = await pool.connect();
    try {
        await c.query('BEGIN');
        const result = await fn(c);
        await c.query('COMMIT');
        return result;
    } catch (e) {
        await c.query('ROLLBACK');
        throw e;
    } finally {
        c.release();
    }
}
const hash = (obj) => crypto.createHash('sha256').update(JSON.stringify(obj)).digest('hex');

function normalize(row) {
    const rawYear = row.academicYear ?? row.academic_year;
    const year = typeof rawYear==='string'?tidy(rawYear):'';
    const date = row.paymentDate ?? row.payment_date ?? '';
    const time = row.paymentTime ?? row.payment_time ?? '12:00';
    const amount = typeof row.amount==='string'&&row.amount.includes(',')?require('./fee-accounts').cents(row.amount)/100:row.amount;
    const mode = row.paymentMode ?? row.payment_mode;
    const voucher = row.voucherData || row.voucher_data || null;
    const rawRef = row.transactionId ?? row.transaction_id ?? null, rawRemarks=row.remarks??null;
    const scalarText=x=>x===null||['string','number'].includes(typeof x);
    const ref = rawRef===null||rawRef===''?null:String(rawRef);
    const remarks = rawRemarks===null||rawRemarks===''?null:String(rawRemarks);
    if (
        !onOrAfterSessionStart(date, year) ||
        typeof time!=='string' || !/^([01]\d|2[0-3]):[0-5]\d$/.test(time) ||
        !scalarText(rawRef)||!scalarText(rawRemarks)||
        !money(amount) ||
        Number(amount) <= 0 ||
        !['Cash','UPI','PhonePe','Google Pay','Paytm', 'Bank Transfer', 'Cheque', 'Card', 'Other'].includes(mode) ||
        (voucher &&
            (typeof voucher!=='string'||!/^data:(image\/(png|jpeg|jpg|webp)|application\/pdf);base64,[A-Za-z0-9+/]+=*$/.test(voucher) ||
                voucher.length > 12 * 1024 * 1024)) ||
        [ref, remarks, mode, year].some((value) => String(value).includes('\0')) ||
        String(ref).length > 120 ||
        String(remarks).length > 500
    )
        throw bad('Check the academic year, calendar date, time, amount, mode and voucher.');
    return [year, date, time, Number(amount), mode, ref, remarks, voucher];
}

// Import an original receipt snapshot only from the matching student ledger.
function assertImportStudent(row,sid){
    if(!row||typeof row!=='object'||Array.isArray(row))throw bad('Invalid fee ledger row.');
    for(const source of [row.student_id,row.studentId,row.student?.id])
        if(source!=null&&source!==''&&(!['string','number'].includes(typeof source)||String(source)!==String(sid)))
            throw bad('Choose the matching student ledger.');
}
function importedStudentSnapshot(row,sid){
    assertImportStudent(row,sid);
    const snap=row.student_snapshot??row.studentSnapshot;
    const source=row.student_id??row.studentId;
    if(source!=null&&String(source)!==String(sid))throw bad('Choose the matching student ledger.');
    if(snap==null)return null;
    if(source==null||String(source)!==String(sid))throw bad('A saved receipt snapshot requires its matching student ID.');
    if(typeof snap!=='object'||Array.isArray(snap)||typeof snap.name!=='string'||!snap.name.trim()||
       !['string','number'].includes(typeof snap.admission)&&snap.admission!=null||
       snap.class!=null&&typeof snap.class!=='string'||
       [snap.name,snap.class,snap.admission].some(v=>String(v??'').length>1000||String(v??'').includes('\0')))
        throw bad('Invalid receipt student snapshot.');
    return {name:snap.name,class:snap.class??null,admission:snap.admission??null};
}

async function addPayment(c, email, sid, row, importing, occurrences) {
    receiptIdentity.assertFeeType(row,'school');
    // A payment entered directly from View Report need not have a pre-created year.
    if (!importing) {
        const year = row.academicYear ?? row.academic_year ?? academicYearForDate(row.paymentDate ?? row.payment_date);
        normalize({...row, academicYear:year}); // validate before creating anything
        row = {...row, academicYear:await ensureAcademicYear(c,email,sid,year)};
    }
    const values = normalize(row);
    const annual=require('./school-calendar').annual(values[0]);
    const billingMonth=annual&&!importing?null:require("./monthly-receipts").monthFor(row,values[0]);
    const component=row.paymentComponent??row.payment_component??'regular';
    const manual=importing?require('./payment-history').importedAllocations(row,values[0],values[3]):null;
    if(manual&&component==='late_fee')throw bad('Late fee receipts cannot have manual fee allocations.');
    if(billingMonth&&component==='late_fee')throw bad('Late fee receipts are separate.');
    if(!['regular','late_fee'].includes(component))throw bad('Choose Regular Fee or Late Fee.');
    const snapshot=importing?importedStudentSnapshot(row,sid):null;
    let receipt = importing ? receiptIdentity.importedReceiptNumber(row,'school') : '';
    let key = null;
    if (importing && !receipt) {
        // Occurrence count preserves two identical rows in the same legacy file.
        const base = hash(component==='regular'?[sid,...values]:[sid,...values,component]);
        const n = (occurrences.get(base) || 0) + 1;
        occurrences.set(base, n);
        receipt = 'LEG-' + base + '-' + n;
    }
    if (!importing && row.requestId) key = String(row.requestId);
    if (key && key.length > 120) throw bad('Invalid payment request.');
    if(key?.startsWith('family:') && (await c.query("SELECT current_setting('app.rf_family_mutation',true) AS flag")).rows[0].flag!=='on')throw bad('Use Family Fee to record a family payment.');
    const prior = importing
        ? await receiptIdentity.findImportedReceipt(c,email,'school',receipt)
        : key ? (await c.query('SELECT * FROM fee_ledger_payments WHERE user_email=$1 AND student_id=$2 AND request_key=$3',[email,sid,key])).rows[0] : null;
    if (prior) {
        if (prior.student_id !== sid || (prior.payment_component||'regular')!==component || (prior.billing_month||null)!==billingMonth || manual&&JSON.stringify(prior.manual_allocations)!==JSON.stringify(manual) || JSON.stringify(normalize(prior)) !== JSON.stringify(values))
            throw bad('That receipt already exists with different details.');
        return { payment: prior, skipped: true };
    }
    if(annual&&(billingMonth||manual))throw bad('New annual school fee receipts cannot contain monthly allocations.');
    await validateStudentReceipt(c, email, sid, values[1], values[0],!!billingMonth&&component==='regular');
    if(billingMonth)await validateFeeAllocation(c,email,sid,values[0],billingMonth.slice(5));
    if(manual)for(const a of manual)await validateFeeAllocation(c,email,sid,values[0],a.month.slice(5));
    require('./payment-datetime').assertActualPaymentTime(values[1],values[2]);
    const lateBalance=!importing?await require('./regular-late-fee').enforcePayment(c,email,sid,values[0],values[1],values[3],component):null;
    if (!receipt) receipt = 'RF-' + values[1].slice(0, 4) + '-' + crypto.randomUUID().toUpperCase();
    if (importing)
        await c.query(
            'INSERT INTO fee_ledger_years(user_email,student_id,academic_year) VALUES($1,$2,$3) ON CONFLICT DO NOTHING',
            [email, sid, values[0]],
        );

    if(!importing)await require('./receipt-versions').markIssue(c,email,sid,values[0],'school',{component});
    // A standalone penalty receipt also snapshots its paid months. Do not
    // replace the full original split breakdown supplied by the bulk engine.
    let ownBatch=false;
    if(!importing&&component==='late_fee'&&!(await c.query("SELECT NULLIF(current_setting('app.rf_receipt_batch',true),'') AS batch")).rows[0].batch){
        const parts=require('./monthly-receipts').lateParts(values[3],lateBalance);
        await c.query("SELECT set_config('app.rf_receipt_batch',$1,true)",[JSON.stringify({reference:receipt.slice(-12),date:values[1],time:values[2],total:values[3],lateFee:parts.late,lateMonths:parts.items,parts:[{month:null,amount:values[3],component:'late_fee'}]})]);
        ownBatch=true;
    }
    let payment;
    try{payment = (
        await c.query(
            `INSERT INTO fee_ledger_payments
        (user_email,student_id,academic_year,payment_date,payment_time,amount,payment_mode,transaction_id,remarks,voucher_data,receipt_no,request_key,student_snapshot,payment_component,billing_month,manual_allocations)
        VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16) RETURNING *`,
            [email, sid, ...values, receipt, key,snapshot,component,billingMonth,manual?JSON.stringify(manual):null],
        )
    ).rows[0];}finally{if(ownBatch)await c.query("SELECT set_config('app.rf_receipt_batch','',true)").catch(()=>{});}
    return { payment };
}

async function importFees(c, email, sid, body) {
    receiptIdentity.assertFeeType(body,'school');
    assertImportStudent(body,sid);
    const { payments = [], years = [], discounts = [] } = body;
    if (
        ![payments, years, discounts].every(Array.isArray) ||
        payments.length > 5000 ||
        years.length > 100 ||
        discounts.length > 1200 ||
        !(payments.length + years.length + discounts.length)
    )
        throw bad('Choose a valid fee file.');
    const counts = { added: 0, skipped: 0, rejected: 0, years: 0, discounts: 0, errors: [] };
    const occurrences = new Map(),automaticYears=new Set();
    const labels = new Map(
        (
            await c.query('SELECT academic_year FROM fee_ledger_years WHERE user_email=$1 AND student_id=$2', [
                email,
                sid,
            ])
        ).rows.map((r) => [r.academic_year.slice(0, 4), r.academic_year]),
    );
    for (const [kind, list] of Object.entries({ years, discounts, payments })) {
        for (const [i, row] of list.entries()) {
            try {
                assertImportStudent(row,sid);
                receiptIdentity.assertFeeType(row,'school');
                const rawLabel=row.academicYear??row.academic_year;
                const label=typeof rawLabel==='string'?tidy(rawLabel):'';
                const existing = labels.get(label.slice(0, 4));
                if (existing && label !== existing) throw bad('Match the existing year label ' + existing + '.');
                if (kind === 'payments') {
                    const result = await addPayment(c, email, sid, row, true, occurrences);
                    counts[result.skipped ? 'skipped' : 'added']++;
                    labels.set(label.slice(0, 4), label);
                    continue;
                }
                const y=label;
                const opening = kind === 'years';
                const automatic=opening&&(row.opening_balance_automatic===true||row.openingBalanceSource==='automatic');
                const amount = opening ? (row.opening_balance ?? row.openingBalance) : row.amount;
                if (!yearOK(y) || !money(amount) || (!opening && (typeof row.month!=='string'||!/^(0[1-9]|1[012])$/.test(row.month))))
                    throw bad('Invalid year, month or amount.');
                // Automatic opening values are derived from configured fees, not a
                // manual balance. A real exported automatic year may still contain
                // discounts; retain the marker without writing the amount itself.
                if(automatic){automaticYears.add(y);continue;}
                if (!opening && !existing && !automaticYears.has(y)) throw bad('Create the academic year before importing discounts.');
                const args = [email, sid, y, amount];
                // An identical legacy configuration can be replayed without changing it.
                const old = opening
                    ? await c.query('SELECT opening_balance AS amount FROM fee_ledger_years WHERE user_email=$1 AND student_id=$2 AND academic_year=$3',args.slice(0,3))
                    : await c.query('SELECT amount FROM fee_ledger_month_discounts WHERE user_email=$1 AND student_id=$2 AND academic_year=$3 AND month=$4',[email,sid,y,row.month]);
                if(old.rowCount){
                    if(Number(old.rows[0].amount)!==Number(amount))throw bad('Existing value differs. Review manually.');
                    continue;
                }
                const annual=require('./school-calendar').annual(y);
                if(!opening&&annual&&row.month!==require('./school-calendar').months(Number(y.slice(0,4)))[0].slice(5))throw bad('Annual discount belongs to the entire session, not a fee month.');
                await validateFeeAllocation(c,email,sid,y,opening||annual?null:row.month);
                if(!opening&&!existing){
                    await ensureAcademicYear(c,email,sid,y);
                    labels.set(y.slice(0,4),y);
                }
                const saved = opening
                    ? await c.query(
                          `INSERT INTO fee_ledger_years(user_email,student_id,academic_year,opening_balance,opening_balance_source)
                    VALUES($1,$2,$3,$4,'manual') ON CONFLICT DO NOTHING`,
                          args,
                      )
                    : await c.query(
                          `INSERT INTO fee_ledger_month_discounts(user_email,student_id,academic_year,amount,month)
                    VALUES($1,$2,$3,$4,$5) ON CONFLICT DO NOTHING`,
                          [...args, row.month],
                      );
                if (saved.rowCount) {
                    counts[kind]++;
                    labels.set(y.slice(0,4),y);
                }
            } catch (e) {
                if (e.status !== 400) throw e;
                counts.rejected++;
                counts.errors.push(kind + ' row ' + (i + 1) + ': ' + e.message);
            }
        }
    }
    if (counts.errors.length && !counts.added && !counts.skipped && !counts.years && !counts.discounts)
        throw Object.assign(bad(counts.errors[0]), { counts });
    return { ...counts, imported: counts.added };
}

function install(app, { pool, requireAuth, dbReady, writeAuditEvent, secret }) {
    const route = (method, path, fn) =>
        app[method]('/api/' + path, requireAuth, async (req, res) => {
            try {
                await dbReady;
                const email = req.user.email;
                const out = await transaction(pool, async (c) => {
                    await c.query('SELECT pg_advisory_xact_lock(hashtext($1))', [email]);
                    await require('./platform-access').assertAdminSession(c,email,req.user.sid);
                    const platform=require('./platform-control'),feature=platform.adminFeature(decodeURIComponent(req.path),req.method);
                    if(feature)await platform.assertUnlocked(c,email,feature);
                    if(method!=='get'&&(path.startsWith('fee-ledger/')||path.startsWith('transport-ledger/')))
                        await require('./academic-session').ensure(c,email);
                    return fn(c, email, req.body || {}, req);
                });
                res.set('Cache-Control', 'no-store')
                    .status(method === 'post' ? 201 : 200)
                    .json(out);
            } catch (e) {
                if(e.code==='P0001'&&e.message.includes('Family Fee'))return res.status(409).json({error:e.message});
                if(e.code==='P0001'&&e.message.includes('closed fee session'))return res.status(409).json({error:'Reopen the closed fee session before making changes.'});
                if(require('./student-quota').isQuotaError(e)||require('./staff-quota').isQuotaError(e))return res.status(409).json({error:e.message});
                if (!e.status) console.error('School operation failed', e.code || e.message);
                res.status(e.status || 500).json({
                    error: e.status ? e.message : 'Operation failed. No changes committed.',
                    ...(e.code==='SCHOOL_ACCESS_BLOCKED'?{code:e.code}:{}),
                    ...e.counts,
                });
            }
        });
    // The school lock above serializes allocation, including concurrent issue requests.
    route('get', 'transfer-certificates', async (c,email) => (
        await c.query('SELECT serial,student_id,certificate FROM transfer_certificates WHERE user_email=$1 ORDER BY serial DESC',[email])
    ).rows);
    route('post', 'transfer-certificates', async (c,email,body,req) => {
        const id = body.studentId;
        if (typeof id !== 'string' || !id || id.includes('\0')) throw bad('Choose a student.');
        const student = (await c.query(
            `SELECT s."studentName",s."classSection",s.dob,p.admission_date::text AS actual_admission,p.admission_date_precision FROM students s LEFT JOIN student_session_profiles p ON p.user_email=s.user_email AND p.student_id=s.id WHERE s.user_email=$1 AND s.id=$2 FOR SHARE OF s`,[email,id]
        )).rows[0];
        if (!student) throw bad('Student not found in this school.');
        const data = {layout:2};
        for (const key of ['school','address','phone','email','board','pen','apaar','guardian','nationality','religion','category','birthplace','subjects','failed','attendance','boardExam','dues','outstanding','discipline','activities','sports','medium','migration','character','name','father','mother','admission','dob','joined','firstClass','lastClass','result','conduct','reason','left','issued','remarks']) {
            const value = body[key] ?? '';
            if (typeof value !== 'string' || value.includes('\0') || value.length > 160) throw bad('Check the certificate fields.');
            data[key] = tidy(value);
        }
        if (!data.school || !data.name || !data.lastClass || !data.reason) throw bad('Enter the school, student, class and reason for leaving.');
        if (data.name !== tidy(student.studentName) || data.lastClass !== tidy(student.classSection))
            throw bad('Student details changed. Reopen Transfer Certificate.');
        if(student.actual_admission&&student.admission_date_precision==='month'){
            if(!dateOK(data.joined)||data.joined.slice(0,7)!==student.actual_admission.slice(0,7))throw bad('Only the admission month is recorded. Enter the verified actual date within that month before issuing this certificate.');
        }else if(student.actual_admission){
            if(data.joined&&data.joined!==student.actual_admission)throw bad('The admission date differs from the student record. Correct Student Database before issuing this certificate.');
            data.joined=student.actual_admission;
        }
        const knownBirth=normalizedDob(student.dob);
        if(dateOK(knownBirth)&&dobOK(knownBirth)){
            if(data.left&&data.left<=knownBirth)throw bad('The leaving date must be after the student’s recorded birth date.');
            if(data.dob&&data.dob!==knownBirth)throw bad('The birth date differs from the student record. Correct Student Database before issuing this certificate.');
            data.dob=knownBirth;
        }
        if (![data.left,data.issued].every(dateOK) || data.left > data.issued || data.issued > todayInIndia()
            || (data.joined && (!dateOK(data.joined) || data.joined > data.left))
            || (data.dob && (!dateOK(data.dob) || data.dob >= (data.joined || data.left))))
            throw bad('Check the birth, admission, leaving and issue dates. Future issue dates are not allowed.');
        // Snapshot the trusted, school-scoped settings image, not client-supplied data.
        const branding = (await c.query('SELECT principal_sig_img,logo_img FROM user_settings WHERE email=$1',[email])).rows[0]||{};
        const trustedImage=value=>/^data:image\/(png|jpeg|jpg|webp|gif);base64,/i.test(value)?value:null;
        data.principalSignature = trustedImage(branding.principal_sig_img);
        data.schoolLogo = trustedImage(branding.logo_img);
        const row = (await c.query(
            `INSERT INTO transfer_certificates(user_email,serial,student_id,certificate)
             SELECT $1,COALESCE(MAX(serial),0)+1,$2,$3 FROM transfer_certificates WHERE user_email=$1
             ON CONFLICT DO NOTHING RETURNING serial,student_id,certificate`,[email,id,data]
        )).rows[0];
        if (!row) throw Object.assign(bad('A TC already exists. Open Saved TCs to reprint it.'),{status:409});
        await writeAuditEvent(req,{category:'student',action:'added',entityType:'transfer_certificate',
            entityId:String(row.serial),studentId:id,studentName:data.name,classSection:data.lastClass,
            summary:'Transfer certificate issued · TC-'+String(row.serial).padStart(6,'0')+' · '+data.name,afterData:{issued:data.issued,left:data.left}},c);
        return row;
    });
    for (const action of ['import', 'payments'])
        route('post', 'fee-ledger/:studentId/' + action, async (c, email, body, req) => {
            const sid = req.params.studentId;
            if (
                !(
                    await c.query('SELECT id FROM students WHERE id=$1 AND user_email=$2 FOR KEY SHARE', [
                        sid,
                        email,
                    ])
                ).rowCount
            )
                throw Object.assign(bad('Student not found.'), { status: 404 });
            if(action==='import')return importFees(c,email,sid,body);
            const monthly=require("./monthly-receipts");
            const result=await monthly.save(c,email,sid,body,"school",b=>addPayment(c,email,sid,b,false),async y=>(await require("./regular-late-fee").studentBalance(c,email,sid,y,undefined,true))?.months.map(m=>({month:m.month,due:m.regular_due})));
            if(req.query.compact==='1')return monthly.compact(result);
            return result;
        });
    // Correct an existing manually recorded student fee without counting it twice.
    route('post','fee-ledger/:studentId/convert-report',async(c,email,body,req)=>{
        // This operation changes both accounting and regular fees atomically.
        // Check both locks under the shared school transaction lock so a
        // platform owner cannot lock accounting between check and conversion.
        await require('./platform-control').assertUnlocked(c,email,'accounting','regular_fee');
        const sid=String(req.params.studentId), id=String(body.reportEntryId||'');
        if(!/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(id) || !Number.isSafeInteger(body.version) || body.version<1)
            throw bad('Choose a valid manual entry.');
        const student=(await c.query('SELECT id,"studentName","classSection" FROM students WHERE id=$1 AND user_email=$2 FOR KEY SHARE',[sid,email])).rows[0];
        if(!student) throw Object.assign(bad('Student not found.'),{status:404});
        const requestId='report-conversion:'+id;
        const prior=(await c.query('SELECT * FROM fee_ledger_payments WHERE user_email=$1 AND request_key=$2',[email,requestId])).rows[0];
        if(prior) {
            if(prior.student_id!==sid || (body.academicYear && prior.academic_year.slice(0,4)!==String(body.academicYear).slice(0,4))) throw Object.assign(bad('This entry was already converted for a different student or academic year.'),{status:409});
            return {success:true,payment:prior,skipped:true};
        }
        const old=(await c.query('SELECT * FROM report_entries WHERE user_email=$1 AND id=$2 FOR UPDATE',[email,id])).rows[0];
        if(!old || old.version!==body.version) throw Object.assign(bad('This manual entry changed. Refresh the report.'),{status:409});
        if(old.direction!=='in'||old.pay_kind||old.former_due_year) throw bad('Only general received entries can be converted into student fees. Former-student receipts stay in Last Year Due.');
        const remarks=[old.purpose,old.notes].filter(Boolean).join(' · ');
        if(remarks.length>500) throw bad('The original purpose and notes exceed the fee remarks limit. Shorten them before converting.');
        const payment=await addPayment(c,email,sid,{requestId, academicYear:body.academicYear, paymentDate:String(old.entry_date).slice(0,10),paymentTime:old.entry_time,amount:old.amount,paymentMode:old.mode,transactionId:old.reference,remarks,paymentComponent:body.paymentComponent},false);
        await c.query('DELETE FROM report_entries WHERE user_email=$1 AND id=$2',[email,id]);
        await writeAuditEvent(req,{category:'report',action:'deleted',entityType:'report_entry',entityId:id, studentId:sid,studentName:student.studentName,classSection:student.classSection,summary:'Manual income converted to fee receipt '+payment.payment.receipt_no,beforeData:old,afterData:{receipt_no:payment.payment.receipt_no,student_id:sid}},c);
        return {success:true,...payment};
    });
    route(
        'get',
        'school-records',
        async (c, email) =>
            (await c.query('SELECT version,payload FROM school_records WHERE user_email=$1', [email])).rows[0] || {
                version: 0,
                payload: {},
            },
    );
    route('put', 'school-records', async (c, email, { version, payload, feeApplication }, req) => {
        if (
            !payload ||
            !Array.isArray(payload.cards) ||
            payload.cards.some((card) => !card?.id) ||
            !Array.isArray(payload.classes) ||
            payload.classes.some((cls) => typeof cls !== 'string' || !cls.trim()) ||
            !payload.templates ||
            typeof payload.templates !== 'object' ||
            Array.isArray(payload.templates)
        )
            throw bad('Invalid school records.');
        if(payload.admissionFees!==undefined&&(!payload.admissionFees||typeof payload.admissionFees!=='object'||Array.isArray(payload.admissionFees)||
            Object.values(payload.admissionFees).some(amount=>!money(amount))))throw bad('Enter valid admission fees.');
        if(payload.fees&&Object.values(payload.fees).some(x=>!money(x)))throw bad('Enter valid annual fees.');
        for(const [cls,items] of Object.entries(payload.feeHeads||{})){
            if(!Array.isArray(items)||items.some(h=>!h||typeof h.name!=='string'||!h.name.trim()||h.name.length>80||!money(h.amount)||!['Monthly','Annual','One-time'].includes(h.basis))||
                new Set(items.map(h=>h.name.trim().toLowerCase())).size!==items.length||
                items.reduce((n,h)=>n+Math.round(Number(h.amount)*100)*(h.basis==='Monthly'?12:1),0)!==Math.round(Number(payload.fees?.[cls])*100))
                throw bad('Review fee heads and the annual total.');
        }
        for (const template of Object.values(payload.templates)) {
            if (!template || !Array.isArray(template.schedule || [])) throw bad('Invalid admit template.');
            const dates = [template.startDate, template.endDate, ...(template.schedule || []).map((r) => r?.[1])];
            if (dates.some((x) => x && !dateOK(x)) || (dates[0] && dates[1] && dates[0] > dates[1]))
                throw bad('Enter valid examination dates.');
        }
        if (payload.policy)
            try {
                require('./results')('Example: 100', payload.policy);
            } catch (e) {
                throw bad(e.message);
            }
        if(feeApplication!==undefined)await require('./academic-session').ensure(c,email);
        const before = (await c.query('SELECT * FROM school_records WHERE user_email=$1 FOR UPDATE', [email]))
            .rows[0];
        if ((before?.version || 0) !== version)
            throw Object.assign(bad('Records changed on another device. Refresh before saving.'), { status: 409 });
        await require('./platform-control').checkSchoolRecordChange(c,email,before?.payload,payload);
        const feeInfo=data=>({fees:data?.fees||{},admissionFees:data?.admissionFees||{},heads:data?.feeHeads||{}});
        if(!require('node:util').isDeepStrictEqual(feeInfo(before?.payload),feeInfo(payload))){
            await require('./platform-control').assertUnlocked(c,email,'regular_fee');
            for(const cls of new Set([...Object.keys(before?.payload?.fees||{}),...Object.keys(payload.fees||{}),...Object.keys(payload.admissionFees||{})])){
                const info=data=>({tuition:data?.fees?.[cls]||0,admission:data?.admissionFees?.[cls]||0,heads:data?.feeHeads?.[cls]||[]});
                const previous=info(before?.payload),next=info(payload);
                if(!require('node:util').isDeepStrictEqual(previous,next))await writeAuditEvent(req,{category:'fee',action:'edited',entityType:'class_fee',entityId:cls,classSection:cls,summary:'Class '+cls+' annual fee changed from ₹'+previous.tuition+' to ₹'+next.tuition+' · admission ₹'+next.admission,beforeData:previous,afterData:next},c);
            }
        }
        // Class default and student inheritance changes commit together. Do not
        // overwrite the entire roster or leave a new default with stale overrides
        // when a second device changes records between saves.
        let applied=null;
        if(feeApplication!==undefined){
            await require('./platform-control').assertUnlocked(c,email,'regular_fee');
            const {classKey,mode,members,year}=feeApplication||{},academic=require('./academic-session');
            if(typeof classKey!=='string'||!classKey||classKey.length>80||academic.normalizeClass(classKey)!==classKey||
                !['all','keep'].includes(mode)||year!==academic.yearForDate()||!Array.isArray(members)||
                !Object.hasOwn(payload.fees||{},classKey))throw bad('Choose a valid current-session class fee and review the students.');
            if((await c.query('SELECT 1 FROM rf_session_closures WHERE user_email=$1 AND start_year=$2',[email,year])).rowCount)
                throw Object.assign(bad('Reopen the closed fee session before changing its class fees.'),{status:409});
            const current=(await c.query(`SELECT s.id,s."studentName" AS name,s."classSection" AS class,s."resultData"::jsonb AS data
                FROM students s JOIN student_session_profiles p ON p.user_email=s.user_email AND p.student_id=s.id
                WHERE s.user_email=$1 AND p.start_year=$2 AND NOT p.completed ORDER BY s.id FOR UPDATE OF s`,[email,year])).rows
                .filter(r=>academic.normalizeClass(r.class)===classKey);
            const val=x=>x===undefined||x===null||x===''?null:Number(x);
            const snapshot=current.map(r=>[r.id,val(r.data.feeAmount)]).sort((a,b)=>a[0].localeCompare(b[0]));
            if(!require('node:util').isDeepStrictEqual(snapshot,members))
                throw Object.assign(bad('Class fee records changed. Refresh the student list and review before applying.'),{status:409});
            const overrides=current.filter(r=>val(r.data.feeAmount)!==null);
            let reset=0,legacy=0;
            if(mode==='all'){
                if(overrides.length){
                    await c.query(`UPDATE students SET "resultData"=("resultData"::jsonb-'feeAmount')::text
                        WHERE user_email=$1 AND id=ANY($2::text[])`,[email,overrides.map(r=>r.id)]);
                    reset=overrides.length;
                    for(const r of overrides)await writeAuditEvent(req,{category:'fee',action:'edited',entityType:'class_fee_sync',entityId:r.id,studentId:r.id,studentName:r.name,classSection:r.class,summary:'Student now follows saved class fee · '+classKey,beforeData:{feeAmount:r.data.feeAmount},afterData:{feeAmount:null,annualClassFee:payload.fees[classKey]}},c);
                }
                // A positive legacy opening without an explicit manual flag is
                // eligible only if it equals the previous saved class tuition.
                // Preserve all explicit manual amounts and other historical cash.
                const old=Number(before?.payload?.fees?.[classKey]);
                if(Number.isFinite(old)&&old>0&&current.length){
                    const rows=(await c.query(`UPDATE fee_ledger_years SET opening_balance=0
                      WHERE user_email=$1 AND student_id=ANY($2::text[]) AND left(academic_year,4)=$3
                        AND opening_balance_source IS NULL AND opening_balance=$4
                      RETURNING student_id,academic_year`,[email,current.map(r=>r.id),String(year),old])).rows;
                    legacy=rows.length;
                    const byId=new Map(current.map(r=>[r.id,r]));
                    for(const r of rows){const pupil=byId.get(r.student_id);await writeAuditEvent(req,{category:'fee',action:'edited',entityType:'class_fee_sync',entityId:r.student_id,studentId:r.student_id,studentName:pupil.name,classSection:pupil.class,summary:'Legacy default opening now follows current class fee · '+classKey,beforeData:{openingBalance:old,academicYear:r.academic_year},afterData:{automatic:true,annualClassFee:payload.fees[classKey],academicYear:r.academic_year}},c);}
                }
            }
            applied={students:current.length,resetOverrides:reset,legacyOpenings:legacy,retainedOverrides:overrides.length-reset};
        }
        if (before && require('node:util').isDeepStrictEqual(before.payload, payload))
            return { version: before.version,...(applied?{applied}:{}) };
        const saved = await c.query(
            `INSERT INTO school_records(user_email,payload) VALUES($1,$2)
            ON CONFLICT(user_email) DO UPDATE SET payload=excluded.payload,version=school_records.version+1 RETURNING version`,
            [email, payload],
        );
        await writeAuditEvent(
            req,
            {
                category: 'admit',
                action: 'edited',
                entityType: 'school_records',
                summary:
                    'School records saved · ' +
                    payload.cards.length +
                    ' admit cards · ' +
                    payload.classes.length +
                    ' custom classes',
            },
            c,
        );
        return {...saved.rows[0],...(applied?{applied}:{})};
    });
    // Retain visibility/restore for historical archived folders; permanent deletion is a separate operation.
    route('put','report-folders/visibility',async(c,email,body,req)=>{
        const kind=body.kind,name=tidy(body.name),ref=kind==='person'?tidy(body.staffRef):'';
        if(!['person','expense'].includes(kind)||typeof body.archived!=='boolean'||!name||name.length>160||ref.length>60||name.includes('\0')||ref.includes('\0'))
            throw bad('Choose a valid folder.');
        if(kind==='expense'&&name.toLowerCase()==='expenses')throw bad('The main Expenses summary cannot be removed.');
        const key=reportFolderKey(kind,name,ref);
        let changed;
        if(body.archived){
            const directory=kind==='person'?
                (await c.query(`SELECT DISTINCT name,staff_ref FROM report_entries WHERE user_email=$1 AND former_due_year IS NULL
                   UNION SELECT DISTINCT name,staff_ref FROM school_salaries WHERE user_email=$1`,[email])).rows:
                (await c.query(`SELECT DISTINCT expense_category AS name,'' AS staff_ref FROM report_entries
                   WHERE user_email=$1 AND (direction='out' OR pay_kind<>'') AND expense_category IS NOT NULL`,[email])).rows;
            if(!directory.some(row=>reportFolderKey(kind,row.name,row.staff_ref)===key))
                throw Object.assign(bad('Folder not found in this school.'),{status:404});
            changed=await c.query(`INSERT INTO report_folder_archives(user_email,folder_key,kind,name,staff_ref)
                VALUES($1,$2,$3,$4,$5) ON CONFLICT DO NOTHING RETURNING folder_key`,[email,key,kind,name,ref]);
        }else{
            changed=await c.query('DELETE FROM report_folder_archives WHERE user_email=$1 AND folder_key=$2 RETURNING folder_key',[email,key]);
        }
        if(changed.rowCount)await writeAuditEvent(req,{
            category:'report',action:body.archived?'archived':'restored',entityType:'report_folder',entityId:key,
            summary:(body.archived?'Folder archived · ':'Folder restored · ')+name+' · All transactions kept',
            afterData:{kind,name,staffRef:ref,archived:body.archived}
        },c);
        return {success:true,archived:body.archived};
    });
    // Permanent deletion is explicit, account-scoped and independent of the active date filter.
    // A preview fingerprint prevents a confirmation from removing newly added or edited records.
    route('post','report-folders/delete',async(c,email,body,req)=>{
        const kind=body.kind,name=tidy(body.name),ref=kind==='person'?tidy(body.staffRef):'';
        if(!['person','expense'].includes(kind)||!name||name.length>160||ref.length>60||[name,ref].some(x=>x.includes('\0'))||
            (kind==='expense'&&name.toLowerCase()==='expenses'))throw bad('Choose a custom folder. The main cash book and payment modes cannot be deleted.');
        const folderKey=reportFolderKey(kind,name,ref);
        const entryMeta=(await c.query('SELECT id,name,staff_ref,expense_category,direction,pay_kind,amount,version FROM report_entries WHERE user_email=$1 AND former_due_year IS NULL ORDER BY id',[email])).rows;
        const rows=entryMeta.filter(r=>kind==='person'?reportFolderKey(kind,r.name,r.staff_ref)===folderKey:
            (r.direction==='out'||r.pay_kind)&&r.expense_category&&reportFolderKey(kind,r.expense_category)===folderKey);
        const settings=kind==='person'?(await c.query('SELECT * FROM school_salaries WHERE user_email=$1 AND party=$2 ORDER BY period',[email,JSON.stringify([name.toLowerCase(),ref.toLowerCase()])])).rows:[];
        const archive=(await c.query('SELECT folder_key FROM report_folder_archives WHERE user_email=$1 AND folder_key=$2',[email,folderKey])).rows[0];
        if(!rows.length&&!settings.length&&!archive)throw Object.assign(bad('Folder not found in this school.'),{status:404});
        const sums=rows.reduce((acc,r)=>{acc[r.direction]+=Math.round(Number(r.amount)*100);return acc;},{in:0,out:0});
        const preview={entries:rows.length,salaries:settings.length,received:sums.in/100,paid:sums.out/100,
            confirmation:hash([email,folderKey,rows,settings,!!archive])};
        if(body.preview===true)return preview;
        if(typeof body.confirmation!=='string'||body.confirmation!==preview.confirmation)
            throw Object.assign(bad('Folder contents changed or deletion was not confirmed. Open the folder and try again.'),{status:409});
        const refundState = await require('./salary-refunds').readRefundState(c,email);
        require('./salary-refunds').checkFolderDelete(refundState,rows,settings);
        const removed=(await c.query('DELETE FROM report_entries WHERE user_email=$1 AND id=ANY($2::uuid[]) RETURNING *',[email,rows.map(r=>r.id)])).rows;
        if(removed.length!==rows.length)throw Object.assign(bad('Folder contents changed. Try again.'),{status:409});
        if(settings.length)await c.query('DELETE FROM school_salaries WHERE user_email=$1 AND party=$2',[email,settings[0].party]);
        await c.query('DELETE FROM report_folder_archives WHERE user_email=$1 AND folder_key=$2',[email,folderKey]);
        for(const row of removed)await writeAuditEvent(req,{category:'report',action:'deleted',entityType:'report_entry',entityId:row.id,classSection:row.class_name,
            summary:'Entry deleted with folder · ₹'+row.amount+' '+(row.direction==='out'?'paid to ':'received from ')+row.name+' · '+row.purpose,beforeData:row},c);
        for(const row of settings)await writeAuditEvent(req,{category:'report',action:'deleted',entityType:'salary',entityId:row.party+' / '+row.period,summary:'Salary setting deleted with folder · '+row.name+' · '+row.period,beforeData:row},c);
        await writeAuditEvent(req,{category:'report',action:'deleted',entityType:'report_folder',entityId:folderKey,
            summary:'Folder deleted · '+name+' · '+rows.length+' entries and '+settings.length+' salary settings removed',
            beforeData:{kind,name,staffRef:ref,entries:rows.length,salaries:settings.length,received:preview.received,paid:preview.paid}},c);
        return {success:true,deletedEntries:removed.length,deletedSalaries:settings.length};
    });
    // Rename a custom folder across every linked transaction and salary period.
    // Do not merge two existing ledgers or change monetary data.
    route('put','report-folders/rename',async(c,email,body,req)=>{
        const kind=body.kind, name=tidy(body.name), ref=kind==='person'?tidy(body.staffRef):'', newName=tidy(body.newName);
        if(!['person','expense','cashbook'].includes(kind)||typeof body.newName!=='string'||!name||!newName||name.length>160||newName.length>160||ref.length>60||[name,newName,ref].some(x=>x.includes('\0')))
            throw bad('Choose a valid folder name.');
        // The school cashbook is a fixed identity, not a category. Only its display name changes.
        if(kind==='cashbook'){
            const current=(await c.query('SELECT name FROM report_cashbook_names WHERE user_email=$1',[email])).rows[0]?.name||'Expenses';
            if(current!==name)throw Object.assign(bad('The folder name changed on another device. Refresh before renaming.'),{status:409});
            if(current===newName)return {success:true,name:current};
            const categories=(await c.query("SELECT DISTINCT expense_category AS name FROM report_entries WHERE user_email=$1 AND expense_category IS NOT NULL UNION SELECT name FROM report_folder_archives WHERE user_email=$1 AND kind='expense'",[email])).rows;
            if(newName.toLowerCase()!=='expenses'&&categories.some(r=>tidy(r.name).toLowerCase()===newName.toLowerCase()))
                throw Object.assign(bad('A folder with this name already exists. Choose another name.'),{status:409});
            await c.query('INSERT INTO report_cashbook_names(user_email,name) VALUES($1,$2) ON CONFLICT(user_email) DO UPDATE SET name=excluded.name',[email,newName]);
            await writeAuditEvent(req,{category:'report',action:'edited',entityType:'report_folder',entityId:'school-cashbook',summary:'School cash book renamed · '+current+' → '+newName,beforeData:{kind,name:current},afterData:{kind,name:newName}},c);
            return {success:true,name:newName};
        }
        if(kind==='person'&&ref&&(await staffFinance.directory(c,email)).some(p=>staffFinance.same(p,{name,staffRef:ref})))throw bad('Registered staff name and ID come from Staff Database. This folder cannot be renamed independently.');
        const oldKey=reportFolderKey(kind,name,ref), newKey=reportFolderKey(kind,newName,ref);
        if(kind==='expense'&&[name,newName].some(x=>x.toLowerCase()==='expenses'))
            throw bad('The main cash book has its own rename option and cannot be replaced.');
        if(kind==='expense'){
            const cashbook=(await c.query('SELECT name FROM report_cashbook_names WHERE user_email=$1',[email])).rows[0]?.name||'Expenses';
            if(tidy(cashbook).toLowerCase()===newName.toLowerCase())throw Object.assign(bad('A folder with this name already exists. Choose another name.'),{status:409});
        }
        const rows=(await c.query(kind==='person'?
            'SELECT DISTINCT name,staff_ref FROM report_entries WHERE user_email=$1 AND former_due_year IS NULL UNION SELECT DISTINCT name,staff_ref FROM school_salaries WHERE user_email=$1':
            "SELECT DISTINCT expense_category AS name,'' AS staff_ref FROM report_entries WHERE user_email=$1 AND expense_category IS NOT NULL AND (direction='out' OR pay_kind<>'')",[email])).rows;
        const matching=rows.filter(row=>reportFolderKey(kind,row.name,row.staff_ref)===oldKey);
        const archives=(await c.query('SELECT folder_key FROM report_folder_archives WHERE user_email=$1 AND folder_key IN ($2,$3)',[email,oldKey,newKey])).rows;
        if(!matching.length)throw Object.assign(bad('Folder not found in this school.'),{status:404});
        if(oldKey!==newKey&&(rows.some(row=>reportFolderKey(kind,row.name,row.staff_ref)===newKey)||archives.some(row=>row.folder_key===newKey)))
            throw Object.assign(bad('A folder with this name already exists. Choose another name.'),{status:409});
        if(kind==='person'){
            const updatedParty=JSON.stringify([newName.toLowerCase(),ref.toLowerCase()]);
            for(const row of matching){
                await c.query('UPDATE report_entries SET name=$4,version=version+1 WHERE user_email=$1 AND name=$2 AND staff_ref=$3 AND former_due_year IS NULL AND name<>$4',[email,row.name,row.staff_ref,newName]);
            }
            // Salary primary keys use normalized names; preserve every period and amount.
            await c.query('UPDATE school_salaries SET party=$3,name=$4,former_parties=CASE WHEN party=$3 OR party=ANY(former_parties) THEN former_parties ELSE array_append(former_parties,party) END WHERE user_email=$1 AND party=$2',[email,JSON.stringify([name.toLowerCase(),ref.toLowerCase()]),updatedParty,newName]);
        }else{
            for(const row of matching)await c.query('UPDATE report_entries SET expense_category=$3,version=version+1 WHERE user_email=$1 AND expense_category=$2 AND expense_category<>$3',[email,row.name,newName]);
        }
        await c.query('UPDATE report_folder_archives SET folder_key=$3,name=$4 WHERE user_email=$1 AND folder_key=$2',[email,oldKey,newKey,newName]);
        await writeAuditEvent(req,{category:'report',action:'edited',entityType:'report_folder',entityId:newKey,summary:'Folder renamed · '+name+' → '+newName,beforeData:{kind,name,staffRef:ref},afterData:{kind,name:newName,staffRef:ref}},c);
        return {success:true,name:newName};
    });
    // Link a historical unregistered staff folder as a whole. Refuse collisions
    // rather than automatically merging two financial ledgers or salary histories.
    route('put','report-folders/link-staff',async(c,email,body,req)=>{
        const source={name:tidy(body.name),staffRef:tidy(body.staffRef)},target=await staffFinance.byId(c,email,body.registeredStaffId);
        if(body.confirm!==true||!source.name||source.name.length>160||source.staffRef.length>60)throw bad('Confirm the existing staff folder to link.');
        if(target.archived)throw bad('Choose an active registered staff member.');
        if(staffFinance.norm(source.name)!==staffFinance.norm(target.name))throw bad('Select a registered staff member with the same name.');
        if(staffFinance.same(source,target))return {success:true,name:target.name,staffRef:target.staffRef};
        const registry=await staffFinance.directory(c,email);
        if(source.staffRef&&registry.some(p=>staffFinance.norm(p.staffRef)===staffFinance.norm(source.staffRef)&&p.id!==target.id))throw bad('This ID belongs to a different registered staff member.');
        const oldParty=JSON.stringify([staffFinance.norm(source.name),staffFinance.norm(source.staffRef)]),newParty=JSON.stringify([staffFinance.norm(target.name),staffFinance.norm(target.staffRef)]),oldKey=reportFolderKey('person',source.name,source.staffRef),newKey=reportFolderKey('person',target.name,target.staffRef);
        if(await staffFinance.ledgerExists(c,email,target)||(await c.query('SELECT 1 FROM report_folder_archives WHERE user_email=$1 AND folder_key=$2',[email,newKey])).rowCount)throw staffFinance.error('The registered staff already has a separate finance folder. Review both ledgers before linking; no records were changed.',409);
        const rows=(await c.query('SELECT DISTINCT name,staff_ref AS "staffRef" FROM report_entries WHERE user_email=$1 AND former_due_year IS NULL',[email])).rows.filter(r=>staffFinance.same(r,source));
        const salaryCount=(await c.query('SELECT count(*)::int AS n FROM school_salaries WHERE user_email=$1 AND party=$2',[email,oldParty])).rows[0].n;
        if(!rows.length&&!salaryCount)throw staffFinance.error('The existing folder was not found.',404);
        let changed=0;for(const row of rows)changed+=(await c.query("UPDATE report_entries SET name=$4,staff_ref=$5,party_type='staff',version=version+1 WHERE user_email=$1 AND name=$2 AND staff_ref=$3 AND former_due_year IS NULL",[email,row.name,row.staffRef,target.name,target.staffRef])).rowCount;
        await c.query('UPDATE school_salaries SET party=$3,name=$4,staff_ref=$5,former_parties=CASE WHEN party=$3 OR party=ANY(former_parties) THEN former_parties ELSE array_append(former_parties,party) END WHERE user_email=$1 AND party=$2',[email,oldParty,newParty,target.name,target.staffRef]);
        await c.query('UPDATE report_folder_archives SET folder_key=$3,name=$4,staff_ref=$5 WHERE user_email=$1 AND folder_key=$2',[email,oldKey,newKey,target.name,target.staffRef]);
        await writeAuditEvent(req,{category:'report',action:'edited',entityType:'report_folder',entityId:newKey,summary:'Staff folder linked to registered ID '+target.staffRef,beforeData:source,afterData:{name:target.name,staffRef:target.staffRef,entries:changed,salaries:salaryCount}},c);
        return {success:true,name:target.name,staffRef:target.staffRef,entries:changed,salaries:salaryCount};
    });
    route('put', 'salary', async (c, email, body, req) => {
        const person=await staffFinance.resolve(c,email,body,{name:body.name,staffRef:body.staffRef},{legacy:body.legacyFolder===true});
        const name = tidy(person.name),
            ref = tidy(person.staffRef),
            salaryType = body.salaryType ?? 'monthly',
            month = body.period ?? (salaryType==='datewise'&&dateOK(body.date)?body.date.slice(0,7):'');
        if (!name || name.length > 160 || ref.length > 60 || name.includes('\0') || ref.includes('\0') ||
            !['monthly','datewise'].includes(salaryType) || !dateOK(month + '-01') || !money(body.amount))
            throw bad('Choose a staff member, salary type, month and valid salary.');
        if(salaryType==='datewise' && (!dateOK(body.date)||body.date.slice(0,7)!==month))
            throw bad('Choose a valid work date in the selected month.');
        // Keep the existing backup identity and primary key: YYYY-MM is a recurring
        // salary setting; YYYY-MM-DD is a one-time amount for that work date.
        // In one month a staff member can use only one of these salary schemes.
        const period=salaryType==='datewise'?body.date:month;
        const party = JSON.stringify([name.toLowerCase(), ref.toLowerCase()]);
        const overlapping=(await c.query('SELECT period FROM school_salaries WHERE user_email=$1 AND party=$2 AND left(period,7)=$3',[email,party,month])).rows;
        if(overlapping.some(r=>(r.period.length===7)!==(salaryType==='monthly')))
            throw bad('This staff member already has '+(salaryType==='monthly'?'date-wise':'monthly')+' salary set for this month. Edit that setup or choose a different month.');
        const args = [email, party, period];
        const before = (
            await c.query('SELECT * FROM school_salaries WHERE user_email=$1 AND party=$2 AND period=$3', args)
        ).rows[0];
        await c.query('DELETE FROM report_folder_archives WHERE user_email=$1 AND folder_key=$2',[email,reportFolderKey('person',name,ref)]);
        if (before && Number(before.amount) === Number(body.amount)) return before;
        const after = (
            await c.query(
                `INSERT INTO school_salaries(user_email,party,period,name,staff_ref,amount)
            VALUES($1,$2,$3,$4,$5,$6) ON CONFLICT(user_email,party,period) DO UPDATE SET amount=excluded.amount RETURNING *`,
                [...args, name, ref, body.amount],
            )
        ).rows[0];
        await writeAuditEvent(
            req,
            {
                category: 'report',
                action: before ? 'edited' : 'added',
                entityType: 'salary',
                summary: name + ' · ' + period + ' · '+(salaryType==='datewise'?'Date-wise salary':'Monthly salary')+' set to ₹' + after.amount,
                beforeData: before,
                afterData: after,
            },
            c,
        );
        return after;
    });
    require('./fee-notices').install(route);
    require('./fee-accounts').install(route,writeAuditEvent);
    require('./family-fee').install(route,writeAuditEvent);
    require('./payment-history').install(route,writeAuditEvent);
    require('./receipt-versions').install(route);
    const transportFees=require('./transport-data').install(route,writeAuditEvent);
    require('./regular-late-fee').install(route,writeAuditEvent);
    const extraFees=require('./extra-fee-data').install(route,writeAuditEvent);
    require('./fee-category-edit').install(route,writeAuditEvent,transportFees,extraFees);
    require('./report-fee-mode').install(route,writeAuditEvent,transportFees);
    app.locals.supplyRecords=require('./school-supply').service(extraFees.recordPayment,writeAuditEvent);
    require('./school-supply').installAdmin(route,app.locals.supplyRecords);
    require('./school-backup')(route, secret, writeAuditEvent);
}
module.exports = { addPayment,assertImportStudent, importedStudentSnapshot,migration, install, normalizeFeePayment:normalize, money, dateOK, dobOK, birthBeforeAdmission, yearOK, tidy, transaction, ensureAcademicYear, currentAcademicYear, academicYearForDate, todayInIndia, validateStudentReceipt, validateFeeAllocation, reportFolderKey, folderArchiveSchema, cashbookNameSchema };
