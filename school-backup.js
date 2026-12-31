'use strict';
const { createHmac } = require('node:crypto');
const {collectBackupReceiptConflicts,reconcileBackupReceipt,isReceiptTable}=require('./backup-receipts');
// Explicit allowlist. Never back up passwords, sessions, or reset tokens.
const tables = {
    portal_roll_numbers: ['role','member_id'],
    students: ['id'],
    rf_student_merges: ['source_id'],
    student_session_profiles: ['student_id'],
    student_session_history: ['student_id','start_year'],
    user_settings: ['email'],
    school_payment_preferences: ['user_email'],
    transfer_certificates: ['serial'],
    school_records: ['user_email'],
    regular_class_late_fee_rules: ['class_key','start_year','effective_month'],
    regular_late_fee_rules: ['student_id','start_year','effective_month'],
    fee_ledger_years: ['student_id', 'academic_year'],
    family_fee_groups: ['id'],
    family_fee_members: ['student_id','academic_year'],
    family_fee_extra_payments: ['payment_id'],
    fee_ledger_month_discounts: ['student_id', 'academic_year', 'month'],
    rf_receipt_assets: ['asset_key'],
    rf_receipt_archive: ['kind','receipt_no'],
    fee_ledger_payments: ['receipt_no'],
    transport_route_rates: ['route_key','start_year'],
    transport_route_changes: ['id'],
    transport_ledger_years: ['student_id','academic_year'],
    transport_ledger_month_discounts: ['student_id','academic_year','month'],
    transport_ledger_month_charges: ['student_id','academic_year','month'],
    transport_ledger_payments: ['receipt_no'],
    material_fee_catalog: ['category_key','item_key'],
    material_fee_balances: ['student_id','academic_year'],
    extra_fee_payments: ['receipt_no'],
    exam_fee_amounts: ['student_id','academic_year','exam_term'],
    former_due_accounts: ['id'],
    report_entries: ['id'],
    report_folder_archives: ['folder_key'],
    report_cashbook_names: ['user_email'],
    school_salaries: ['party', 'period'],
    portal_school_config: ['user_email'],
    portal_assignments: ['id'],
    portal_homework: ['id'],
    portal_notices: ['id'],
    portal_result_ptm: ['class_key','result_key'],
    portal_exam_marks: ['session_year','class_key','exam_key','term_key','student_id','subject_key'],
    portal_daily_reports: ['staff_id','report_date','class_key','subject_key'],
    portal_class_teachers: ['class_key'],
    portal_student_attendance: ['student_id','attendance_date'],
    portal_homework_batches: ['staff_id','request_id'],
    staff_directory_categories: ['category_key'],
    school_supply_stock_removals: ['id'],
    school_supply_stock: ['id'],
    school_supply_issues: ['id'],
    staff_attendance_people: ['id'],
    staff_attendance_rules: ['user_email'],
    staff_attendance_schedules: ['effective_from'],
    staff_attendance_workdays: ['work_date'],
    staff_attendance_days: ['staff_id','attendance_date'],
    staff_attendance_review_requests: ['staff_id','attendance_date','phase'],
    rf_session_closures: ['start_year'],
    audit_events: ['archive_key'],
};
const owner = (t) => (t === 'user_settings' ? 'email' : 'user_email');
const invalid = (msg) => Object.assign(new Error(msg), { status: 400 });
// A manual income converted into a student receipt is one cash movement,
// represented exactly once even when an older signed backup is merged later.
const conversionSource = row => /^report-conversion:([0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12})$/i
    .exec(String(row.request_key || ''))?.[1]?.toLowerCase();
async function conversionConflict(c,email,table,row){
    if(table==='report_entries'){
        const converted = await c.query(
            'SELECT receipt_no FROM fee_ledger_payments WHERE user_email=$1 AND lower(request_key)=$2 LIMIT 1',
            [email,'report-conversion:'+String(row.id).toLowerCase()]);
        if(converted.rowCount)return 'report_entries '+row.id+' (already converted to a fee receipt; manual income not restored)';
    }else if(table==='fee_ledger_payments'){
        const source=conversionSource(row);
        if(!source)return null;
        if((await c.query('SELECT 1 FROM report_entries WHERE user_email=$1 AND id=$2',[email,source])).rowCount)
            return 'fee_ledger_payments '+row.receipt_no+' (original manual income still exists; convert it from Daily Reports & Entry instead)';
        const prior=await c.query(
            'SELECT receipt_no FROM fee_ledger_payments WHERE user_email=$1 AND lower(request_key)=$2 LIMIT 1',
            [email,'report-conversion:'+source]);
        if(prior.rowCount&&String(prior.rows[0].receipt_no||'').toLowerCase()!==String(row.receipt_no||'').toLowerCase())
            return 'fee_ledger_payments '+row.receipt_no+' (original income was already converted to another receipt)';
    }
    return null;
}
module.exports = (route, secret, audit) => {
    // Match the original v2 JSON.stringify signature byte-for-byte, but
    // serialize large table arrays one row at a time instead of duplicating the
    // entire archive just to calculate its HMAC.
    const sign = data => {
        const mac=createHmac('sha256',secret).update('ResultForge backup v2\n');
        const emit=(v,depth=0)=>{
            if(depth<3&&Array.isArray(v)){
                mac.update('[');v.forEach((item,i)=>{if(i)mac.update(',');emit(item===undefined?null:item,depth+1);});mac.update(']');
            }else if(depth<2&&v!==null&&typeof v==='object'){
                mac.update('{');let first=true;
                for(const k of Object.keys(v)){
                    if(v[k]===undefined)continue;
                    if(!first)mac.update(',');first=false;
                    mac.update(JSON.stringify(k)).update(':');emit(v[k],depth+1);
                }
                mac.update('}');
            }else mac.update(JSON.stringify(v)??'null');
        };
        emit(data);return mac.digest('hex');
    };
    route('get', 'school-backup', async (c, email) => {
        const data = {};
        // One statement so all sections observe the same committed snapshot.
        const parts = Object.keys(tables).map(
            (t) => `(SELECT coalesce(jsonb_agg(to_jsonb(r)), '[]') FROM ${t} r WHERE ${owner(t)}=$1) AS ${t}`,
        );
        Object.assign(data, (await c.query('SELECT ' + parts.join(','), [email])).rows[0]);
        const archive = {
            type: 'result-forge-complete-school-backup',
            version: 2,
            email,
            created: new Date().toISOString(),
            data,
        };
        return { archive, signature: sign(archive) };
    });
    const restore = async (c, email, { archive, signature } = {}, req) => {
        // Apply the same owner locks to direct and chunked restore inside the
        // school transaction. A lock can be added after an upload starts.
        const platform = require('./platform-control');
        const featureLocks = await platform.locks(c, email);
        if (featureLocks.size) throw platform.lockedError([...featureLocks][0]);
        if (archive?.version !== 2 || archive.email !== email || sign(archive) !== signature)
            throw invalid('Use an unmodified backup from this school.');
        const backupStart=Number(archive.data?.user_settings?.[0]?.academic_start_month||4);
        if(backupStart!==await require('./school-calendar').read(c,email))throw invalid('Backup academic session differs from this school calendar. Restore cannot reinterpret historical records.');
        const currentModes=await require('./school-calendar').readModes(c,email);
        // A signed receipt remains valid after the owner changes fee mode.
        // Restore the immutable originals, never restore owner configuration.
        const retainedMerges=(await c.query('SELECT source_id,target_id FROM rf_student_merges WHERE user_email=$1',[email])).rows;
        const incomingMerges=Array.isArray(archive.data?.rf_student_merges)?archive.data.rf_student_merges:[];
        const sources=new Set([...retainedMerges,...incomingMerges].map(r=>r.source_id));
        if((archive.data?.students||[]).some(r=>sources.has(r.id)))throw invalid('This backup predates a student merge. Restoring it could recreate duplicate fees or students. Use a newer backup.');
        if(incomingMerges.length&&(await c.query('SELECT 1 FROM students WHERE user_email=$1 AND id=ANY($2::text[]) LIMIT 1',[email,incomingMerges.map(r=>r.source_id)])).rowCount)throw invalid('This backup includes a merge that conflicts with existing students. Review Duplicate Students before restoring.');
        await c.query("SET LOCAL app.audit_suppress = 'on'");
        // A merge can skip a changed supporting payout while restoring its
        // historical refund. Check the final merged ledger, including all
        // restored wage settings, before committing any changes.
        const refunds = require('./salary-refunds');
        const incomingRefund = Array.isArray(archive.data?.report_entries) &&
            archive.data.report_entries.some(r => ['refund','advance-refund'].includes(r?.pay_kind));
        const refundBefore = await refunds.readRefundState(c,email,incomingRefund);
        const archiveReceiptConflicts=collectBackupReceiptConflicts(archive.data);
        // A salary setup is keyed by person + period. Renaming/linking a
        // person changes that key, not the underlying obligation. Durable
        // aliases handle new backups, and old rename/link activity provides
        // evidence for legacy backups made before aliases were introduced.
        let historicalSalaryAliases;
        async function salaryAliases(){
            if(historicalSalaryAliases)return historicalSalaryAliases;
            const events=(await c.query(`SELECT before_data,after_data FROM audit_events
                WHERE user_email=$1 AND entity_type='report_folder' AND action='edited'`,[email])).rows
                .concat((archive.data.audit_events||[]).filter(e=>e.entity_type==='report_folder'&&e.action==='edited'));
            const graph=new Map();
            const partyKey=value=>value&&typeof value.name==='string'&&(!value.kind||value.kind==='person')
                ?JSON.stringify([require('./staff-finance').norm(value.name),require('./staff-finance').norm(value.staffRef)]):null;
            for(const e of events){
                const a=partyKey(e.before_data),b=partyKey(e.after_data);
                if(!a||!b||a===b)continue;
                if(!graph.has(a))graph.set(a,new Set());
                if(!graph.has(b))graph.set(b,new Set());
                graph.get(a).add(b);graph.get(b).add(a);
            }
            return historicalSalaryAliases=graph;
        }
        async function matchingSalaryAliases(row){
            const samePeriod=(await c.query('SELECT party,name,staff_ref,former_parties FROM school_salaries WHERE user_email=$1 AND period=$2',[email,row.period])).rows;
            // An exact current identity takes precedence. A name may have been
            // reused for a new person after an earlier rename.
            const exact=samePeriod.find(current=>current.party===row.party);
            if(exact)return [exact];
            if(!samePeriod.length)return [];
            const known=new Set([row.party,...(row.former_parties||[])]);
            const graph=await salaryAliases(),pending=[...known];
            while(pending.length){
                for(const sibling of graph.get(pending.pop())||[])if(!known.has(sibling)){known.add(sibling);pending.push(sibling);}
            }
            return samePeriod.filter(current=>known.has(current.party)||(current.former_parties||[]).some(alias=>known.has(alias)));
        }
        async function movedSalary(row){
            return (await matchingSalaryAliases(row)).some(current=>current.party!==row.party);
        }
        async function restorePayrollIdentity(row){
            const explicit=['salary','advance','refund','advance-refund'].includes(row.pay_kind);
            const automatic=!row.pay_kind&&row.direction==='out'&&!row.salary_excluded;
            if(!explicit&&!automatic)return row;
            const period=explicit?row.period:row.entry_date;
            const norm=require('./staff-finance').norm;
            const party=JSON.stringify([norm(row.name),norm(row.staff_ref)]);
            // The signed archive itself must identify this payout's original
            // obligation; do not guess a person's identity from similar names.
            const original=(archive.data.school_salaries||[]).find(s=>s.party===party&&s.period===period);
            if(!original)return row;
            const matches=await matchingSalaryAliases(original);
            if(matches.length>1)throw invalid('A historical payroll payment matches multiple renamed salary folders. Review those folders before restoring this backup.');
            const current=matches[0];
            if(!current||current.party===party)return row;
            return {...row,name:current.name,staff_ref:current.staff_ref,party_type:explicit?'staff':row.party_type,version:Number(row.version||1)+1};
        }
        let added = 0,
            skipped = 0;
        const conflicts = [];
        for (const [t, identity] of Object.entries(tables)) {
            const generated = [
                'fee_ledger_years',
                'fee_ledger_month_discounts',
                'fee_ledger_payments',
                'transport_ledger_payments',
                'audit_events',
            ].includes(t);
            const rows = ['family_fee_groups','family_fee_members','family_fee_extra_payments','former_due_accounts','rf_student_merges','rf_session_closures','rf_receipt_assets','rf_receipt_archive','regular_class_late_fee_rules','regular_late_fee_rules','portal_roll_numbers','portal_school_config','portal_assignments','portal_homework','portal_notices','portal_exam_marks','portal_result_ptm','portal_daily_reports','portal_class_teachers','portal_student_attendance','portal_homework_batches','school_payment_preferences','transfer_certificates','report_folder_archives','report_cashbook_names','student_session_profiles','student_session_history','transport_route_rates','transport_route_changes','transport_ledger_years','transport_ledger_month_discounts','transport_ledger_month_charges','transport_ledger_payments','extra_fee_payments','exam_fee_amounts','material_fee_catalog','material_fee_balances','school_supply_stock_removals','school_supply_stock','school_supply_issues','staff_directory_categories','staff_attendance_people','staff_attendance_days','staff_attendance_review_requests','staff_attendance_rules','staff_attendance_schedules','staff_attendance_workdays'].includes(t) && !Object.hasOwn(archive.data,t) ? [] : archive.data[t];
            if (!Array.isArray(rows)) throw invalid('Incomplete backup.');
            const cols = (await c.query('SELECT * FROM ' + t + ' LIMIT 0')).fields
                .map((x) => x.name)
                .filter((x) => !generated || x !== 'id');
            const names = cols.map((k) => '"' + k + '"').join(',');
            for (const savedRow of rows) {
                const row=t==='family_fee_groups'?{...savedRow,extra_due:savedRow.extra_due??null}:t==='family_fee_members'?{...savedRow,family_discount:savedRow.family_discount??0}:t==='user_settings'?{...savedRow,regular_fee_modes:currentModes}:t==='regular_late_fee_rules'?{...savedRow,forward_rule:savedRow.forward_rule??true,month_override:savedRow.month_override??null}:t==='student_session_profiles'?{...savedRow,admission_date_precision:savedRow.admission_date_precision??'day'}:t==='school_salaries'?{...savedRow,former_parties:savedRow.former_parties??[]}:t==='report_entries'?{...savedRow,salary_excluded:savedRow.salary_excluded??false}:t==='extra_fee_payments'?{...savedRow,material_category:savedRow.material_category??null,material_item:savedRow.material_item??null,supply_issue_id:savedRow.supply_issue_id??null,uniform_item:savedRow.uniform_item??null}:t==='student_session_history'?{...savedRow,admission_prorated:savedRow.admission_prorated??false}:t==='fee_ledger_years'?{...savedRow,opening_balance_source:savedRow.opening_balance_source??null}:t==='fee_ledger_payments'?{...savedRow,payment_component:savedRow.payment_component??'regular'}:t==='transport_route_rates'?{...savedRow,auto_opening:savedRow.auto_opening??true,annual_split_months:savedRow.annual_split_months??null}:t==='transport_ledger_years'?{...savedRow,billing_months:savedRow.billing_months??null,opening_balance_source:savedRow.opening_balance_source??null,route_auto_split:savedRow.route_auto_split??false}:t==='school_supply_stock'?{...savedRow,rate_pending:savedRow.rate_pending??false,purchase_lots:savedRow.purchase_lots??[],archived_at:savedRow.archived_at??null}:t==='school_supply_issues'?{...savedRow,issued_unit_price:savedRow.issued_unit_price??null,purchase_cost:savedRow.purchase_cost??null,costed_quantity:savedRow.costed_quantity??null,voided_at:savedRow.voided_at??null,voided_receipts:savedRow.voided_receipts??[]}:t==='staff_attendance_people'?{...savedRow,secondary_role:savedRow.secondary_role??'',directory_category:savedRow.directory_category??'',record_modules:savedRow.record_modules??[]}:t==='staff_attendance_rules'?{...savedRow,attendance_enabled:savedRow.attendance_enabled??true,attendance_generation:savedRow.attendance_generation??0,auto_resume_from:savedRow.auto_resume_from??null}:t==='staff_attendance_workdays'?{...savedRow,automatic:savedRow.automatic??false}:t==='staff_attendance_days'?{...savedRow,entry_at:savedRow.entry_at??null,departure_at:savedRow.departure_at??null,departure_method:savedRow.departure_method??null,shift_rules:savedRow.shift_rules??null,day_override:savedRow.day_override??null}:savedRow;
                if (row[owner(t)] !== email) throw invalid('School mismatch.');
                if(t==='report_entries'&&(await c.query('SELECT 1 FROM family_fee_extra_payments WHERE user_email=$1 AND payment_id=$2 AND cancelled_at IS NOT NULL',[email,row.id])).rowCount){skipped++;conflicts.push('Cancelled family payment '+row.id+' was not restored.');continue;}
                if(t==='rf_receipt_archive'||t==='fee_ledger_payments'||t==='transport_ledger_payments'||t==='extra_fee_payments'){
                    const opposite=t==='rf_receipt_archive'?(row.kind==='transport'?'transport_ledger_payments':row.kind==='school'?'fee_ledger_payments':'extra_fee_payments'):'rf_receipt_archive';
                    if((await c.query('SELECT 1 FROM '+opposite+' WHERE user_email=$1 AND lower(trim(receipt_no))=lower(trim($2))',[email,row.receipt_no])).rowCount){
                        skipped++;conflicts.push('Reversal status differs for '+row.receipt_no);continue;
                    }
                }
                if(t==='school_supply_stock'&&(await c.query('SELECT 1 FROM school_supply_stock_removals WHERE user_email=$1 AND id=$2',[email,row.id])).rowCount){conflicts.push('Stock '+row.item+' was permanently deleted; not restored.');skipped++;continue;}
                if(t==='school_supply_stock_removals'&&(await c.query('SELECT 1 FROM school_supply_stock WHERE user_email=$1 AND id=$2',[email,row.id])).rowCount){conflicts.push('Stock '+row.item+' is currently active; removal history not restored.');skipped++;continue;}
                const converted = await conversionConflict(c,email,t,row);
                if(converted){conflicts.push(converted);skipped++;continue;}
                if(t==='extra_fee_payments'&&row.fee_type==='uniform'&&await require('./school-supply').isVoidedUniformReceipt(c,email,row)){conflicts.push('Uniform receipt '+row.receipt_no+' (sale was deleted; not restored)');skipped++;continue;}
                const receiptMatch=await reconcileBackupReceipt(c,email,t,row,archiveReceiptConflicts);
                if(receiptMatch){
                    if(receiptMatch.conflict)conflicts.push(receiptMatch.conflict);
                    skipped++;
                    continue;
                }
                const keys = t === 'fee_ledger_payments' && !row.receipt_no ? ['archive_id'] : identity;
                const where = [owner(t), ...keys]
                    .map((k, i) => '"' + k + '" IS NOT DISTINCT FROM $' + (i + 1))
                    .join(' AND ');
                const old = await c.query(`SELECT to_jsonb(r) AS item FROM ${t} r WHERE ${where}`, [
                    email,
                    ...keys.map((k) => row[k]),
                ]);
                if (old.rowCount) {
                    if (t === 'school_records') {
                        const current = old.rows[0].item.payload;
                        const source = row.payload;
                        const original = JSON.stringify(current);
                        const byId = new Map(current.cards.map((card) => [card.id, card]));
                        for (const card of source.cards) {
                            if (!byId.has(card.id)) current.cards.push(card);
                            else if (JSON.stringify(byId.get(card.id)) !== JSON.stringify(card))
                                conflicts.push('Card ' + card.id);
                        }
                        current.classes = [...new Set([...current.classes, ...source.classes])];
                        for (const field of ['templates', 'fees', 'subjects', 'admissionFees', 'feeHeads']) {
                            for (const [k, v] of Object.entries(source[field] || {})) {
                                current[field] ??= {};
                                if (!Object.hasOwn(current[field], k)) current[field][k] = v;
                                else if (JSON.stringify(current[field][k]) !== JSON.stringify(v))
                                    conflicts.push(field + ' ' + k);
                            }
                        }
                        if (!current.policy && source.policy) current.policy = source.policy;
                        else if (source.policy && JSON.stringify(current.policy) !== JSON.stringify(source.policy))
                            conflicts.push('School passing rules');
                        if (original !== JSON.stringify(current)) {
                            await c.query(
                                'UPDATE school_records SET version=version+1,payload=$1 WHERE user_email=$2',
                                [current, email],
                            );
                            added++;
                        } else skipped++;
                        continue;
                    }
                    if (
                        !old.rows.some(({ item }) =>
                            cols.every((k) => {
                                // Old signed archives predate optional expense metadata. Treat absence as null.
                                if(t==='user_settings'&&['school_address','school_pan','school_phone','school_contact_email','academic_start_month','regular_fee_modes'].includes(k)&&!Object.hasOwn(row,k))return true;
                                if(t==='staff_attendance_rules'&&['school_location','attendance_enabled','attendance_generation','auto_resume_from'].includes(k)&&!Object.hasOwn(savedRow,k))return true;
                                if(t==='extra_fee_payments'&&k==='uniform_item'&&!Object.hasOwn(savedRow,k))return true;
                                if(t==='school_supply_issues'&&['issued_unit_price','purchase_cost','costed_quantity','voided_at','voided_receipts'].includes(k)&&!Object.hasOwn(savedRow,k))return true;
                                if(t==='extra_fee_payments'&&k==='supply_issue_id'&&!Object.hasOwn(savedRow,k))return savedRow.supply_issue_id==null;
                                if(t==='school_supply_stock'&&['rate_pending','purchase_lots','archived_at'].includes(k)&&!Object.hasOwn(savedRow,k))return true;
                                if(t==='staff_attendance_people'&&['secondary_role','directory_category','record_modules'].includes(k)&&!Object.hasOwn(savedRow,k))return true;
                                if(t==='student_session_profiles'&&k==='admission_date_precision'&&!Object.hasOwn(savedRow,k))return item[k]==='day';
                                if(t==='staff_attendance_people'&&k==='archived_at'||t==='student_session_profiles'&&k==='admission_date'||t==='report_entries' && ['party_type','expense_category','former_due_year','former_due_account_id'].includes(k))
                                    return (item[k]??null)===(row[k]??null);
                                return JSON.stringify(item[k]) === JSON.stringify(row[k]);
                            }),
                        )
                    )
                        conflicts.push(t + ' ' + keys.map((k) => row[k]).join(' / '));
                    skipped++;
                    continue;
                }
                if(t==='school_salaries'){
                    if(await movedSalary(row)){
                        conflicts.push('school_salaries '+row.party+' / '+row.period+' (salary setup was renamed or linked; existing obligation preserved)');
                        skipped++;
                        continue;
                    }
                    // A signed backup can come from an earlier salary scheme. Do not
                    // insert a monthly record alongside date-wise wages for the same month.
                    const month=String(row.period).slice(0,7);
                    const existing=(await c.query(
                        'SELECT period FROM school_salaries WHERE user_email=$1 AND party=$2 AND left(period,7)=$3',
                        [email,row.party,month])).rows;
                    if(existing.some(x=>(x.period.length===7)!==(String(row.period).length===7))){
                        conflicts.push('school_salaries '+row.party+' / '+month+' (monthly / date-wise conflict)');
                        skipped++;
                        continue;
                    }
                }
                if(t==='report_entries'&&row.former_due_account_id){
                    try{
                        const a=await require('./former-due-accounts').cap(c,email,row.former_due_account_id,row.amount,null);
                        if(a.academicYear!==row.former_due_year||a.name!==row.name||row.direction!=='in'||row.purpose!=='Last Year Due')throw invalid('Former student payment identity differs.');
                    }catch(e){
                        if(!e.status)throw e;
                        conflicts.push('Former student payment '+row.id+' (account missing, changed or remaining due exceeded)');skipped++;continue;
                    }
                }
                const inserted = await c.query(
                    `INSERT INTO ${t} (${names}) SELECT ${names} FROM jsonb_populate_record(NULL::${t},$1::jsonb) ON CONFLICT DO NOTHING`,
                    [t==='report_entries'?await restorePayrollIdentity(row):row],
                );
                if (!inserted.rowCount) {
                    if(isReceiptTable(t)){
                        // A stable row UUID, archive ID or request key can already
                        // exist even if the receipt number was changed historically.
                        conflicts.push(t+' '+(row.receipt_no||row.archive_id||row.id)+' (existing receipt record has another identifier; review manually)');
                        skipped++;
                        continue;
                    }
                    throw invalid('Conflicting record in ' + t + '. Restore cancelled.');
                }
                added++;
            }
        }
        if (refundBefore)
            refunds.assertNoNewRefundDeficit(refundBefore, await refunds.readRefundState(c,email,true));
        if (added)
            await audit(
                req,
                {
                    category: 'import',
                    action: 'imported',
                    entityType: 'school_backup',
                    summary: 'School backup restored · ' + added + ' records added',
                },
                c,
            );
        // A restored ledger changes the basis for fee reminders; require the
        // school to review it and explicitly re-enable before sending again.
        if (added) await c.query('UPDATE rf_fee_reminder_settings SET enabled=false,updated_at=now() WHERE user_email=$1 AND enabled',[email]);
        return { added, skipped, conflicts };
    };
    route('post','school-restore',restore);
    require('./backup-upload').install(route,restore);
};
