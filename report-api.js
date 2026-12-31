'use strict';

// Only manual transactions live here. Fee receipts are read directly so an
// import, mode correction or deletion never needs a second write to the report.
const { tidy, reportFolderKey } = require('./school-data');
const { readRefundState, checkEntryChange } = require('./salary-refunds');
const staffFinance=require('./staff-finance');
const {groupPayments}=require('./report-payment-groups');
const schema = `
    CREATE TABLE IF NOT EXISTS report_entries (
        user_email TEXT NOT NULL,
        id UUID NOT NULL,
        direction TEXT NOT NULL CHECK (direction IN ('in', 'out')),
        name TEXT NOT NULL,
        purpose TEXT NOT NULL,
        amount NUMERIC(12,2) NOT NULL CHECK (amount > 0),
        entry_date DATE NOT NULL,
        entry_time TEXT NOT NULL,
        mode TEXT NOT NULL,
        class_name TEXT NOT NULL,
        reference TEXT NOT NULL,
        notes TEXT NOT NULL,
        staff_ref TEXT NOT NULL DEFAULT '', pay_kind TEXT NOT NULL DEFAULT '', period TEXT NOT NULL DEFAULT '',
        party_type TEXT, expense_category TEXT, salary_excluded BOOLEAN NOT NULL DEFAULT FALSE,
        version INTEGER NOT NULL DEFAULT 1, former_due_year TEXT, former_due_account_id UUID,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        PRIMARY KEY (user_email, id)
    );
    ALTER TABLE report_entries ADD COLUMN IF NOT EXISTS former_due_year TEXT;
    ${require('./former-due-accounts').schema}`;
const columns = `id, direction, name, purpose, amount,
    to_char(entry_date, 'YYYY-MM-DD') AS date, entry_time AS time,
    mode, class_name AS "className", reference, notes, staff_ref AS "staffRef", pay_kind AS "payKind", period, version, party_type AS "partyType", expense_category AS "expenseCategory", salary_excluded AS "salaryExcluded", former_due_year AS "formerDueYear", former_due_account_id AS "formerDueAccountId"`;

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const modes = ['Cash','UPI','PhonePe','Google Pay','Paytm', 'Bank Transfer', 'Cheque', 'Card', 'Other'];
const validDate = (value) =>
    typeof value === 'string' &&
    /^[1-9]\d{3}-\d{2}-\d{2}$/.test(value) &&
    Number.isFinite(Date.parse(value)) &&
    new Date(value).toISOString().slice(0, 10) === value;

function parseEntry(body) {
    if (body.partyType != null && !['staff','other','former-due'].includes(body.partyType)) return null; // Student fees must use the fee receipt endpoint.
    const { direction, date, time, mode } = body;
    const amount = String(body.amount ?? '').trim();
    if (
        !['in', 'out'].includes(direction) ||
        !validDate(date) ||
        typeof time !== 'string' ||
        !/^([01]\d|2[0-3]):[0-5]\d$/.test(time) ||
        !modes.includes(mode) ||
        !['string', 'number'].includes(typeof body.amount) ||
        !/^\d{1,10}(?:\.\d{1,2})?$/.test(amount) ||
        Number(amount) <= 0
    )
        return null;
    const row = { direction, date, time, mode, amount };
    for (const [key, max] of Object.entries({
        name: 160,
        purpose: 160,
        className: 60,
        reference: 120,
        notes: 500,
    })) {
        const value = body[key] ?? '';
        if (typeof value !== 'string' || value.length > max || value.includes('\0')) return null;
        row[key] = value.trim();
    }
    row.name = tidy(row.name);
    row.staffRef = tidy(body.staffRef);
    row.payKind = body.payKind || '';
    row.period = row.payKind ? body.period : '';
    if (
        row.staffRef.length > 60 ||
        !['', 'advance', 'salary', 'refund', 'advance-refund'].includes(row.payKind) ||
        (row.payKind &&
            (!(validDate(row.period + '-01') || validDate(row.period)) || direction !== (row.payKind.endsWith('refund') ? 'in' : 'out')))
    )
        return null;
    const category=body.expenseCategory ?? '';
    if(typeof category!=='string'||category.length>160||category.includes('\0')) return null;
    if(body.salaryExcluded!=null&&typeof body.salaryExcluded!=='boolean')return null;
    row.salaryExcluded=!row.payKind&&direction==='out'&&body.salaryExcluded===true;
    row.formerDue=body.partyType==='former-due';
    if(row.formerDue&&(row.direction!=='in'||row.payKind||row.staffRef||row.purpose!=='Last Year Due'))return null;
    row.partyType=row.payKind?'staff':row.formerDue?'other':body.partyType||null;
    row.expenseCategory=direction==='out'||row.payKind ? (row.payKind&&(!tidy(category)||tidy(category).toLowerCase()==='expenses')?null:tidy(category)||'Expenses') : null;
    return row.name && row.purpose ? row : null;
}

function installReport(app, { pool, dbReady, requireAuth, writeAuditEvent }) {
    // Initialize on first use so a report setup failure cannot block login.
    let ready;
    async function prepare() {
        await dbReady;
        await pool.query(schema);
        await pool.query(
            'CREATE INDEX IF NOT EXISTS report_entries_by_date ON report_entries (user_email, entry_date)',
        );
        await pool.query(
            'CREATE INDEX IF NOT EXISTS report_receipts_by_date ON fee_ledger_payments (user_email, payment_date)',
        );
    }
    async function ensureReport(req, res, next) {
        try {
            ready ||= prepare();
            await ready;
            next();
        } catch (err) {
            ready = null;
            console.error('Report setup failed', err.code);
            res.status(503).json({ error: 'Report unavailable. Please try again shortly.' });
        }
    }

    // Cash-basis analytics use the same canonical tables as View Report.
    // Aggregate on the server and never expose student/person identities here.
    app.get('/api/profit-loss', requireAuth, ensureReport, async (req,res)=>{
        const {from,to}=req.query;
        if(!validDate(from)||!validDate(to)||from>to||(Date.parse(to)-Date.parse(from))/86400000>365)
            return res.status(400).json({error:'Choose a valid monthly or yearly date range.'});
        try{
            const result=await pool.query(`
                SELECT 'manual' AS source,to_char(entry_date,'YYYY-MM-DD') AS date,direction,mode,pay_kind AS "payKind",
                       expense_category AS "expenseCategory",purpose,SUM(amount) AS amount,COUNT(*) AS count
                FROM report_entries WHERE user_email=$1 AND entry_date BETWEEN $2 AND $3
                GROUP BY entry_date,direction,mode,pay_kind,expense_category,purpose
                UNION ALL
                SELECT 'fee',to_char(payment_date,'YYYY-MM-DD'),'in',payment_mode,'',NULL,'Student fees',SUM(amount),COUNT(*)
                FROM fee_ledger_payments WHERE user_email=$1 AND payment_date BETWEEN $2 AND $3 GROUP BY payment_date,payment_mode
                UNION ALL
                SELECT 'transport',to_char(payment_date,'YYYY-MM-DD'),'in',payment_mode,'',NULL,'Transportation fees',SUM(amount),COUNT(*)
                FROM transport_ledger_payments WHERE user_email=$1 AND payment_date BETWEEN $2 AND $3 GROUP BY payment_date,payment_mode
                UNION ALL
                SELECT fee_type,to_char(payment_date,'YYYY-MM-DD'),'in',payment_mode,'',NULL,
                    CASE fee_type WHEN 'uniform' THEN 'Uniform fees' WHEN 'material' THEN 'Material fees' ELSE 'Examination fees' END,SUM(amount),COUNT(*)
                FROM extra_fee_payments WHERE user_email=$1 AND payment_date BETWEEN $2 AND $3 GROUP BY fee_type,payment_date,payment_mode
                ORDER BY date
            `,[req.user.email,from,to]);
            res.set('Cache-Control','no-store').json({from,to,rows:result.rows});
        }catch(err){console.error('Profit and loss read failed',err.code);res.status(500).json({error:'Could not load Loss & Profit. Please try again.'});}
    });

    const path = '/api/money-report';
    app.get(path, requireAuth, ensureReport, async (req, res) => {
        const { from = '1000-01-01', to = '9999-12-31', feeMonth } = req.query;
        // Billing-month report is deliberately separate from cash-basis totals.
        if(feeMonth!==undefined){
            if(typeof feeMonth!=='string'||!validDate(feeMonth+'-01'))return res.status(400).json({error:'Choose a valid fee month.'});
            try{
                const year=require('./school-calendar').startYear(feeMonth+'-01');
                const records=await pool.query(`SELECT 'school' AS kind,id::text,student_id,academic_year,receipt_no,billing_month,
                    to_char(payment_date,'YYYY-MM-DD') AS payment_date,payment_time,payment_mode,amount,
                    COALESCE(student_snapshot->>'name','Student '||student_id) AS name,rf_fee_class(user_email,student_id,academic_year,student_snapshot->>'class') AS class,
                    payment_component,request_key,receipt_versions->0->'batch' AS batch,transaction_id,remarks,manual_allocations,NULL::text AS route_at_payment
                    FROM fee_ledger_payments WHERE user_email=$1 AND left(academic_year,4)=$2
                    UNION ALL SELECT 'transport',id::text,student_id,academic_year,receipt_no,billing_month,to_char(payment_date,'YYYY-MM-DD'),payment_time,payment_mode,amount,
                    COALESCE(student_snapshot->>'name','Student '||student_id),rf_fee_class(user_email,student_id,academic_year,student_snapshot->>'class'),
                    'regular',request_key,receipt_versions->0->'batch',transaction_id,remarks,manual_allocations,student_snapshot->>'route'
                    FROM transport_ledger_payments WHERE user_email=$1 AND left(academic_year,4)=$2
                    ORDER BY class,name,payment_date,receipt_no`,[req.user.email,String(year)]);
                const grouped=new Map();for(const row of records.rows.filter(r=>r.payment_component!=='late_fee')){const key=row.kind+'|'+row.student_id;if(!grouped.has(key))grouped.set(key,[]);grouped.get(key).push(row);}
                const groups=[...grouped.values()],entries=[],allViews=[],allocation=require('./receipt-allocations'),regularCalc=require('./regular-late-fee'),academic=require('./academic-session');
                const regularGroups=groups.filter(rows=>rows[0].kind==='school'),transportGroups=groups.filter(rows=>rows[0].kind==='transport');
                const append=(rows,balances,purpose)=>{const views=allocation.views(year,balances,rows).map(({request_key,batch,transaction_id,remarks,...r})=>({...r,date:r.payment_date,purpose}));allViews.push(...views);entries.push(...views.filter(r=>r.allocated_month===feeMonth));};
                if(regularGroups.length&&!require('./school-calendar').annual(year)){
                    const ids=regularGroups.map(rows=>rows[0].student_id),args=[req.user.email,ids,String(year)];
                    const [profiles,history,settings,discounts]=await Promise.all([
                        pool.query('SELECT p.student_id,p.start_year,p.admission_year,p.admission_date::text AS date,p.completed,s."classSection",s."resultData" FROM student_session_profiles p JOIN students s ON s.user_email=p.user_email AND s.id=p.student_id WHERE p.user_email=$1 AND p.student_id=ANY($2::text[])',args.slice(0,2)),
                        pool.query('SELECT coalesce(h.student_id,y.student_id) AS student_id,h.base_fee,h.admission_fee,h.legacy_discount,h.admission_prorated,y.opening_balance,y.opening_balance_source FROM (SELECT * FROM student_session_history WHERE user_email=$1 AND student_id=ANY($2::text[]) AND start_year=$3::int) h FULL JOIN (SELECT * FROM fee_ledger_years WHERE user_email=$1 AND student_id=ANY($2::text[]) AND left(academic_year,4)=$3::int::text) y USING(student_id)',args),
                        pool.query("SELECT jsonb_build_object('fees',payload->'fees','admissionFees',payload->'admissionFees') AS payload FROM school_records WHERE user_email=$1",[req.user.email]),
                        pool.query('SELECT student_id,month,amount FROM fee_ledger_month_discounts WHERE user_email=$1 AND student_id=ANY($2::text[]) AND left(academic_year,4)=$3',args)
                    ]);
                    const ps=new Map(profiles.rows.map(r=>[r.student_id,r])),hs=new Map(history.rows.map(r=>[r.student_id,r])),ds=new Map();
                    for(const d of discounts.rows){if(!ds.has(d.student_id))ds.set(d.student_id,[]);ds.get(d.student_id).push(d);}
                    for(const rows of regularGroups){
                        const id=rows[0].student_id,p=ps.get(id),h=hs.get(id);
                        const info=p&&p.start_year===year&&!p.completed?academic.feeForProfile(p.classSection,JSON.parse(p.resultData||'{}'),settings.rows[0]?.payload||{},p.admission_year===year,{year,admissionDate:p.date,recordedDiscount:(ds.get(id)||[]).reduce((n,d)=>n+Math.round(Number(d.amount)*100),0)/100,hasLedger:true}):h?{base:h.base_fee,admission:h.admission_fee,discount:h.legacy_discount,prorated:!!h.admission_prorated}:null;
                        const opening=regularCalc.openingAmount(h?.opening_balance,h?.opening_balance_source==='manual',info);
                        append(rows,regularCalc.calculate({year,base:opening.automatic?info?.base:opening.amount,admission:opening.automatic?info?.admission:0,admissionFirst:opening.automatic&&!!info?.prorated,admissionDate:p?.date,payments:rows,discounts:ds.get(id)||[]}).months,'School fee');
                    }
                }
                // Bounded parallel reads for route-specific historical transport charges.
                for(let i=0;!require('./school-calendar').annual(year,'transport')&&i<transportGroups.length;i+=6)await Promise.all(transportGroups.slice(i,i+6).map(async rows=>{
                    const p=rows[0],balances=(await require('./transport-data').studentMonthlyBalances(pool,req.user.email,p.student_id)).find(y=>Number(y.academic_year.slice(0,4))===year)?.months;
                    append(rows,balances,'Transportation fee');
                }));
                entries.sort((a,b)=>String(a.class).localeCompare(String(b.class))||a.name.localeCompare(b.name)||a.date.localeCompare(b.date));
                // The selected fee month is a filter on allocations, not an incoming
                // cash amount. Show the complete original payment, once, even
                // when its allocation covers several months.
                const allocated=new Map(),byReceipt=new Map();
                for(const r of allViews){
                    const k=r.kind+'|'+r.student_id+'|'+r.receipt_no;
                    if(!byReceipt.has(k))byReceipt.set(k,r.allocation_breakdown);
                    if(r.allocated_month===feeMonth)allocated.set(k,Math.round(Number(r.amount)*100));
                }
                const payments=groupPayments(records.rows.map(r=>({
                    source:'fee',id:r.id,studentId:r.student_id,year:r.academic_year,
                    name:r.name,className:r.class,purpose:r.kind==='transport'?'Transportation fee':r.payment_component==='late_fee'?'Late fee':'School fee',
                    date:r.payment_date,time:r.payment_time,mode:r.payment_mode,amount:r.amount,receipt:r.receipt_no,reference:r.transaction_id||'',notes:r.remarks||'',
                    requestKey:r.request_key,billingMonth:r.billing_month,batch:r.batch,routeAtPayment:r.route_at_payment
                }))).map(p=>{
                    const kind=p.purpose==='Transportation fee'?'transport':'school';
                    const monthAllocatedAmount=p.receiptNumbers.reduce((n,r)=>n+(allocated.get(kind+'|'+p.studentId+'|'+r)||0),0)/100;
                    const allocations=p.allocations.flatMap(a=>{
                        const parts=a.component==='regular'&&byReceipt.get(kind+'|'+p.studentId+'|'+a.receipt);
                        return parts?parts.map(part=>({...part,component:a.component,receipt:a.receipt})): [a];
                    });
                    // A regular receipt can have several recorded parts only
                    // in the derived view; replace it once, not once per month.
                    if(p.feeMode==='annual')return {...p,allocations:[],monthAllocatedAmount:0,annualReceiptInMonth:p.date.slice(0,7)===feeMonth};
                    return {...p,allocations,monthAllocatedAmount};
                }).filter(p=>p.monthAllocatedAmount>0||p.annualReceiptInMonth);
                return res.set('Cache-Control','no-store').json({feeMonth,entries,cashEntries:payments});
            }catch(err){console.error('Fee month report read failed',err.code);return res.status(500).json({error:'Could not load fee month report.'});}
        }
        if (!validDate(from) || !validDate(to) || from > to) {
            return res.status(400).json({ error: 'Choose a valid date range.' });
        }
        let client;
        try {
            client = await pool.connect();
            // The cash ledger, salary settlements, folder directory and archive
            // metadata must all describe one committed state. A second admin
            // can edit/delete entries while we read these separate queries.
            // Read-only MVCC does not lock writers or retain the snapshot past
            // this response.
            await client.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
            const result = await client.query(
                `
                SELECT 'manual' AS source, CAST(id AS TEXT) AS id, direction, name, purpose, amount,
                       to_char(entry_date, 'YYYY-MM-DD') AS date, entry_time AS time,
                       mode, class_name AS "className", reference, notes, staff_ref AS "staffRef", pay_kind AS "payKind", period, version, party_type AS "partyType", expense_category AS "expenseCategory", salary_excluded AS "salaryExcluded",
                       '' AS receipt, COALESCE(former_due_year,'') AS year, '' AS "studentId", '' AS admission, created_at, NULL::text AS "requestKey", NULL::text AS "billingMonth", NULL::jsonb AS batch, NULL::jsonb AS "manualAllocations", NULL::text AS "routeAtPayment", former_due_year AS "formerDueYear", CAST(former_due_account_id AS TEXT) AS "formerDueAccountId"
                FROM report_entries
                WHERE user_email = $1 AND entry_date BETWEEN $2 AND $3
                UNION ALL
                SELECT 'fee', CAST(p.id AS TEXT), 'in',
                       COALESCE(NULLIF(p.student_snapshot->>'name',''),NULLIF(s."studentName", ''), 'Student ' || p.student_id),
                       CASE WHEN p.payment_component='late_fee' THEN 'Late fee' ELSE 'School fee' END, p.amount, to_char(p.payment_date, 'YYYY-MM-DD'), p.payment_time,
                       p.payment_mode, COALESCE(rf_fee_class(p.user_email,p.student_id,p.academic_year,p.student_snapshot->>'class'),'Unknown historical class'), COALESCE(p.transaction_id, ''),
                       COALESCE(p.remarks,''), '', '', '', COALESCE(jsonb_array_length(p.receipt_versions),0), NULL, NULL, FALSE, COALESCE(p.receipt_no, ''),
                       p.academic_year, p.student_id, COALESCE(p.student_snapshot->>'admission',s."resultData"::jsonb->>'admitCardNo',''), p.created_at, p.request_key, p.billing_month, p.receipt_versions->0->'batch',p.manual_allocations,NULL::text,NULL::text,NULL::text
                FROM fee_ledger_payments p
                LEFT JOIN students s ON s.id = p.student_id AND s.user_email = p.user_email
                WHERE p.user_email = $1 AND p.payment_date BETWEEN $2 AND $3
                UNION ALL
                SELECT 'fee', 'transport:' || CAST(p.id AS TEXT), 'in',
                       COALESCE(NULLIF(p.student_snapshot->>'name',''),NULLIF(s."studentName", ''), 'Student ' || p.student_id),
                       'Transportation fee', p.amount, to_char(p.payment_date, 'YYYY-MM-DD'), p.payment_time,
                       p.payment_mode, COALESCE(rf_fee_class(p.user_email,p.student_id,p.academic_year,p.student_snapshot->>'class'),'Unknown historical class'), COALESCE(p.transaction_id, ''),
                       COALESCE(p.remarks,''), '', '', '', COALESCE(jsonb_array_length(p.receipt_versions),0), NULL, NULL, FALSE, p.receipt_no,
                       p.academic_year,p.student_id,COALESCE(p.student_snapshot->>'admission',s."resultData"::jsonb->>'admitCardNo',''),p.created_at, p.request_key, p.billing_month, p.receipt_versions->0->'batch',p.manual_allocations,p.student_snapshot->>'route',NULL::text,NULL::text
                FROM transport_ledger_payments p LEFT JOIN students s ON s.id=p.student_id AND s.user_email=p.user_email
                WHERE p.user_email=$1 AND p.payment_date BETWEEN $2 AND $3
                UNION ALL
                SELECT 'fee',p.fee_type || ':' || CAST(p.id AS TEXT),'in',
                    COALESCE(NULLIF(p.student_snapshot->>'name',''),'Student '||p.student_id),
                    CASE p.fee_type WHEN 'uniform' THEN 'Uniform fee' WHEN 'material' THEN 'Material fee' ELSE 'Examination fee' END,p.amount,to_char(p.payment_date,'YYYY-MM-DD'),p.payment_time,
                    p.payment_mode,COALESCE(rf_fee_class(p.user_email,p.student_id,p.academic_year,p.student_snapshot->>'class'),'Unknown historical class'),COALESCE(p.transaction_id,''),
                    concat_ws(' · ',CASE WHEN p.fee_type='uniform' THEN 'Size '||p.uniform_size||' × '||p.quantity WHEN p.fee_type='material' THEN p.material_category||' · '||p.material_item||' × '||p.quantity ELSE CASE WHEN p.exam_term='half-yearly' THEN 'Half Yearly' ELSE 'Yearly' END END,NULLIF(p.remarks,'')),
                    '','','',COALESCE(jsonb_array_length(p.receipt_versions),0),NULL,NULL,FALSE,p.receipt_no,p.academic_year,p.student_id,COALESCE(p.student_snapshot->>'admission',''),p.created_at,NULL::text,NULL::text,NULL::jsonb,NULL::jsonb,NULL::text,NULL::text,NULL::text
                FROM extra_fee_payments p WHERE p.user_email=$1 AND p.payment_date BETWEEN $2 AND $3
                ORDER BY date DESC, time DESC, created_at DESC, id DESC
            `,
                [req.user.email, from, to],
            );
            // A family-only extra remains a canonical cashbook entry so profit
            // and loss includes it once. Project it into the original family
            // payment only when the immutable school-scoped link exists.
            const familyExtraIds=result.rows.filter(r=>r.source==='manual'&&r.purpose==='Family fee extra').map(r=>r.id);
            if(familyExtraIds.length){
                const extras=(await client.query(`SELECT x.payment_id,x.amount,x.original_total,x.member_count,g.id AS family_id,g.name,g.mode,g.academic_year
                  FROM family_fee_extra_payments x JOIN family_fee_groups g ON g.user_email=x.user_email AND g.id=x.group_id
                  WHERE x.user_email=$1 AND x.payment_id=ANY($2::uuid[]) AND x.cancelled_at IS NULL`,[req.user.email,familyExtraIds])).rows;
                for(const x of extras){
                    const row=result.rows.find(r=>r.source==='manual'&&r.id===x.payment_id);if(!row)continue;
                    Object.assign(row,{source:'fee',purpose:'School fee',year:x.academic_year,requestKey:'family:'+x.family_id+':'+x.payment_id+':999:0',batch:{family:{id:x.family_id,name:x.name,mode:x.mode,total:Number(x.original_total),memberCount:x.member_count,share:Number(x.amount),paymentId:x.payment_id,allocation:'class-fee',extra:true}}});
                }
            }
            const salaries = await client.query(
                'SELECT name,staff_ref AS "staffRef",period,amount FROM school_salaries WHERE user_email=$1',
                [req.user.email],
            );
            const payroll = await client.query(
                `SELECT ${columns} FROM report_entries WHERE user_email=$1 AND pay_kind<>'' ORDER BY entry_date DESC,entry_time DESC`,
                [req.user.email],
            );
            // General payments to the exact person on a configured work date also
            // settle that day's wage. Keep them as their original cash entries,
            // and allow explicitly unrelated expenses to opt out.
            const workDates=new Set(salaries.rows.filter(r=>r.period.length===10)
                .map(r=>reportFolderKey('person',r.name,r.staffRef)+r.period));
            const general=workDates.size?(await client.query(
                `SELECT ${columns} FROM report_entries WHERE user_email=$1 AND direction='out' AND pay_kind='' AND salary_excluded=FALSE
                 AND to_char(entry_date,'YYYY-MM-DD') IN (SELECT period FROM school_salaries WHERE user_email=$1 AND length(period)=10)
                 ORDER BY entry_date DESC,entry_time DESC`,[req.user.email])).rows:[];
            const automaticSalaryPayments=general.filter(r=>workDates.has(reportFolderKey('person',r.name,r.staffRef)+r.date));
            // Directory is independent of the cash-report date filter. Only manual entries create person/item folders.
            const directory=await client.query(
                `SELECT DISTINCT name,staff_ref AS "staffRef",party_type AS "partyType",pay_kind AS "payKind",direction,expense_category AS "expenseCategory"
                 FROM report_entries WHERE user_email=$1 AND former_due_year IS NULL`,[req.user.email]
            );
            const archives=await client.query('SELECT folder_key AS key,kind,name,staff_ref AS "staffRef" FROM report_folder_archives WHERE user_email=$1 ORDER BY archived_at DESC',[req.user.email]);
            const cashbookResult=await client.query('SELECT name FROM report_cashbook_names WHERE user_email=$1',[req.user.email]);
            const registeredStaff=await staffFinance.directory(client,req.user.email);
            const cashbook=cashbookResult.rows[0];
            await client.query('COMMIT');
            res.set('Cache-Control', 'no-store').json({
                cashbookName:cashbook?.name||'Expenses',
                archivedFolders:archives.rows,
                directory:directory.rows,
                registeredStaff,
                entries: groupPayments(result.rows,true),
                salaries: salaries.rows,
                payroll: payroll.rows,
                automaticSalaryPayments,
            });
        } catch (err) {
            if (client) await client.query('ROLLBACK').catch(() => {});
            console.error('Report read failed', err.code);
            res.status(500).json({ error: 'Could not load the report. Please retry.' });
        } finally {
            if (client) client.release();
        }
    });

    async function change(req, res) {
        const email = req.user.email;
        const body = req.body || {};
        const adding = req.method === 'POST';
        const deleting = req.method === 'DELETE';
        const id = adding ? body.id : req.params.id;
        const entry = deleting ? null : parseEntry(body);
        if (
            typeof id !== 'string' ||
            !uuid.test(id) ||
            (!deleting && !entry) ||
            (!adding && (!Number.isSafeInteger(body.version) || body.version < 1))
        ) {
            return res
                .status(400)
                .json({ error: 'Check the name, purpose, amount, date, time and payment mode.' });
        }

        let client;
        try {
            client = await pool.connect();
            await client.query('BEGIN');
            await client.query('SELECT pg_advisory_xact_lock(hashtext($1))',[email]);
            let before = null;
            if (adding && (await client.query(
                'SELECT 1 FROM fee_ledger_payments WHERE user_email=$1 AND lower(request_key)=$2 LIMIT 1',
                [email,'report-conversion:'+id.toLowerCase()]
            )).rowCount)
                throw Object.assign(new Error('This manual entry was already converted to a student fee receipt. Refresh the report.'),{status:409});
            if (!adding) {
                const current = await client.query(
                    `SELECT ${columns} FROM report_entries WHERE user_email = $1 AND id = $2 FOR UPDATE`,
                    [email, id],
                );
                before = current.rows[0];
                if (!before || before.version !== body.version) {
                    await client.query('ROLLBACK');
                    return res
                        .status(409)
                        .json({
                            error: 'This entry changed or was removed. Close this window and refresh the report.',
                        });
                }
            }
            const former=!!entry?.formerDue||!!before?.formerDueYear;
            let formerYear=null;
            if(former){
                await require('./platform-control').assertUnlocked(client,email,'accounting','regular_fee');
                if(!deleting&&!!before?.formerDueYear!==!!entry.formerDue&&!adding)
                    throw Object.assign(new Error('A former-student receipt cannot be changed into another entry type.'),{status:409});
                formerYear=before?.formerDueYear||require('./academic-session').yearLabel(require('./academic-session').yearForDate()-1);
                if(before?.formerDueAccountId&&!deleting){
                    const a=await require('./former-due-accounts').cap(client,email,before.formerDueAccountId,entry.amount,id);
                    if(entry.name!==a.name)throw Object.assign(new Error('This payment belongs to the selected former student account. Edit the payment amount, not its identity.'),{status:409});
                }
                if(entry&&entry.date<require('./school-calendar').startDate(Number(formerYear.slice(0,4))))
                    throw Object.assign(new Error('Actual payment date cannot precede the previous academic session.'),{status:400});
                if(adding){
                    const existing=(await client.query(`SELECT ${columns} FROM report_entries WHERE user_email=$1 AND id=$2 FOR UPDATE`,[email,id])).rows[0];
                    if(existing){
                        if(existing.formerDueYear&&existing.name===entry.name&&existing.date===entry.date&&existing.time===entry.time&&existing.mode===entry.mode&&Number(existing.amount)===Number(entry.amount)&&existing.reference===entry.reference&&existing.notes===entry.notes&&existing.className===entry.className){
                            await client.query('COMMIT');return res.status(200).json({success:true,entry:existing,skipped:true});
                        }
                        throw Object.assign(new Error('This entry request was already saved with different details. Refresh the report.'),{status:409});
                    }
                    if((await client.query("SELECT 1 FROM audit_events WHERE user_email=$1 AND entity_type='report_entry' AND entity_id=$2 AND action='deleted' LIMIT 1",[email,id])).rowCount)
                        throw Object.assign(new Error('This receipt was deleted. Create a new payment only if cash was actually received.'),{status:409});
                }
            }
            if(entry?.expenseCategory && reportFolderKey('expense',entry.expenseCategory)!==reportFolderKey('expense','Expenses')
                && (!before || reportFolderKey('expense',before.expenseCategory)!==reportFolderKey('expense',entry.expenseCategory))){
                const cashbook=(await client.query('SELECT name FROM report_cashbook_names WHERE user_email=$1',[email])).rows[0]?.name||'Expenses';
                if(reportFolderKey('expense',cashbook)===reportFolderKey('expense',entry.expenseCategory))
                    throw Object.assign(new Error('This name is already the main school cash book. Choose a different expense category, or Expenses for general payments.'),{status:409});
            }
            if(entry&&entry.partyType==='staff'){const person=await staffFinance.resolve(client,email,body,entry,{before,legacy:body.legacyFolder===true});entry.name=person.name;entry.staffRef=person.staffRef;}else if(entry&&body.registeredStaffId)throw staffFinance.error('Choose Staff as the entry type.');
            // Legacy future-dated records remain editable for non-date corrections;
            // newly created or changed timestamps must represent cash already moved.
            if(entry && (!before || entry.date!==before.date || entry.time!==before.time))
                require('./payment-datetime').assertActualPaymentTime(entry.date,entry.time);
            const refundState = await readRefundState(client,email,entry?.payKind?.endsWith('refund'));
            let after = null;
            if (deleting) {
                await client.query('DELETE FROM report_entries WHERE user_email = $1 AND id = $2', [email, id]);
            } else {
                const values = [
                    email,
                    id,
                    entry.direction,
                    entry.name,
                    entry.purpose,
                    entry.amount,
                    entry.date,
                    entry.time,
                    entry.mode,
                    entry.className,
                    entry.reference,
                    entry.notes,
                    entry.staffRef,
                    entry.payKind,
                    entry.period,
                    entry.partyType,
                    entry.expenseCategory,
                    entry.salaryExcluded?1:0,
                    formerYear,
                ];
                const saved = await client.query(
                    adding
                        ? `
                    INSERT INTO report_entries (user_email, id, direction, name, purpose, amount,
                        entry_date, entry_time, mode, class_name, reference, notes,staff_ref,pay_kind,period,party_type,expense_category,salary_excluded,former_due_year)
                    VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19)
                    ON CONFLICT (user_email, id) DO NOTHING RETURNING ${columns}`
                        : `
                    UPDATE report_entries SET direction=$3, name=$4, purpose=$5, amount=$6,
                        entry_date=$7, entry_time=$8, mode=$9, class_name=$10, reference=$11, notes=$12,staff_ref=$13,pay_kind=$14,period=$15,party_type=$16,expense_category=$17,salary_excluded=$18,former_due_year=$19,
                        version=version+1 WHERE user_email=$1 AND id=$2 RETURNING ${columns}`,
                    values,
                );
                after = saved.rows[0];
                if (!after) {
                    await client.query('ROLLBACK');
                    return res
                        .status(409)
                        .json({
                            error: 'This entry was already saved. Close this window and refresh the report.',
                        });
                }
            }
            checkEntryChange(refundState,id,after);
            if(after&&!after.formerDueYear){
                const person=reportFolderKey('person',after.name,after.staffRef);
                const oldPerson=before&&reportFolderKey('person',before.name,before.staffRef);
                if(adding||person!==oldPerson)
                    await client.query('DELETE FROM report_folder_archives WHERE user_email=$1 AND folder_key=$2',[email,person]);
                if((after.direction==='out'||after.payKind)&&after.expenseCategory){
                    const category=reportFolderKey('expense',after.expenseCategory);
                    const oldCategory=before&&reportFolderKey('expense',before.expenseCategory);
                    if(adding||category!==oldCategory)
                        await client.query('DELETE FROM report_folder_archives WHERE user_email=$1 AND folder_key=$2',[email,category]);
                }
            }
            const row = after || before;
            const action = adding ? 'added' : deleting ? 'deleted' : 'edited';
            const detail = row.direction === 'in' ? 'received from' : 'paid to';
            await writeAuditEvent(
                req,
                {
                    category: 'report',
                    action,
                    entityType: 'report_entry',
                    entityId: id,
                    classSection: row.className,
                    summary: `Entry ${action} · ₹${row.amount} ${detail} ${row.name} · ${row.purpose}`,
                    beforeData: before,
                    afterData: after,
                },
                client,
            );
            await client.query('COMMIT');
            res.status(adding ? 201 : 200).json({ success: true,entry:after });
        } catch (err) {
            if (client) await client.query('ROLLBACK').catch(() => {});
            if ([400,403,404,409].includes(err.status)) return res.status(err.status).json({error:err.message});
            console.error('Report change failed', err.code);
            res.status(500).json({ error: 'Could not save the change. Refresh the report before trying again.' });
        } finally {
            if (client) client.release();
        }
    }
    app.post(path, requireAuth, ensureReport, change);
    app.put(path + '/:id', requireAuth, ensureReport, change);
    app.delete(path + '/:id', requireAuth, ensureReport, change);
}

module.exports = installReport;

module.exports.schema = schema;
