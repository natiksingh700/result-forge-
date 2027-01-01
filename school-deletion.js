'use strict';
const crypto=require('node:crypto');
const tombstoneSchema=`
CREATE TABLE IF NOT EXISTS rf_deleted_school_accounts (
 email_hash text PRIMARY KEY, deletion_id uuid NOT NULL UNIQUE, deleted_at timestamptz NOT NULL DEFAULT now()
);
CREATE OR REPLACE FUNCTION rf_guard_deleted_school() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE owner_email text; code text;
BEGIN
 IF TG_ARGV[0]='email' THEN owner_email:=lower(btrim(NEW.email)); ELSE owner_email:=lower(btrim(NEW.user_email)); END IF;
 IF owner_email IS NULL OR owner_email='' THEN RETURN NEW; END IF;
 IF current_setting('app.school_purge',true)=owner_email THEN RETURN NEW; END IF;
 -- A purge acquires the exclusive version of this per-account lock. Normal
 -- writes either finish before it, or fail without leaving orphaned data.
 IF NOT pg_try_advisory_xact_lock_shared(hashtextextended('rf:school:delete:'||owner_email,0)) THEN
  RAISE EXCEPTION USING ERRCODE='55000',MESSAGE='School account deletion is in progress.';
 END IF;
 code:=encode(sha256(convert_to(owner_email,'UTF8')),'hex');
 IF EXISTS(SELECT 1 FROM rf_deleted_school_accounts WHERE email_hash=code) THEN
  RAISE EXCEPTION USING ERRCODE='55000',MESSAGE='School account was permanently deleted.';
 END IF;
 RETURN NEW;
END $$;
`;
// Explicit dependency order. Never delete owner credentials or any unscoped
// table. The schema inventory must match before permanent deletion is allowed.
const order=[
 'driver_live_locations','portal_result_ptm','portal_exam_marks','rf_fee_reminder_jobs','rf_fee_reminder_consents','rf_fee_reminder_settings','fee_ledger_payments','family_fee_extra_payments','family_fee_members','family_fee_groups','staff_attendance_review_requests','staff_attendance_days','staff_attendance_faces','students','staff_attendance_people','staff_directory_categories','school_supply_issues','school_supply_stock','school_supply_stock_removals',
 'portal_staff_password_runs','portal_sessions','portal_credentials','portal_roll_numbers',
 'portal_assignments','portal_class_teachers','portal_daily_reports','portal_notices','portal_homework','portal_homework_batches','portal_school_config','portal_student_attendance',
 'student_session_history','student_session_profiles','fee_ledger_month_discounts','fee_ledger_years','regular_class_late_fee_rules','regular_late_fee_rules',
 'rf_student_merges','rf_fee_staff','rf_session_closures','rf_fee_notices','rf_receipt_archive','transport_ledger_month_charges','transport_ledger_month_discounts','transport_ledger_payments','transport_ledger_years','transport_route_changes','transport_route_rates',
 'exam_fee_amounts','extra_fee_payments','rf_receipt_assets','material_fee_balances','material_fee_catalog','report_cashbook_names','report_entries','former_due_accounts','report_folder_archives','school_salaries',
 'school_payment_preferences','school_records','staff_attendance_rules','staff_attendance_schedules','staff_attendance_workdays','transfer_certificates',
 'rf_school_feature_locks','rf_platform_lock_history','rf_school_student_limits','rf_school_student_limit_history','rf_school_staff_limits','rf_school_staff_limit_history','rf_school_access_policy','rf_school_access_history','rf_school_login_activity','rf_school_apk_builds','rf_school_branding','admin_device_sessions','password_resets','user_settings','audit_events','users'
];
const emailColumn=t=>['users','user_settings','password_resets'].includes(t)?'email':'user_email';
const fail=(message,status=400)=>Object.assign(Error(message),{status});
const normalized=s=>String(s||'').trim().toLowerCase();
const emailHash=s=>crypto.createHash('sha256').update(normalized(s)).digest('hex');
async function inventory(db){
 const rows=(await db.query(`SELECT c.table_name,c.column_name FROM information_schema.columns c JOIN information_schema.tables t
 ON t.table_schema=c.table_schema AND t.table_name=c.table_name WHERE c.table_schema='public' AND t.table_type='BASE TABLE'
 AND c.column_name IN ('user_email','email') AND c.table_name<>'rf_platform_owner'`)).rows;
 const expected=new Map(order.map(t=>[t,emailColumn(t)]));
 if(rows.length!==expected.size||rows.some(r=>expected.get(r.table_name)!==r.column_name))throw fail('School deletion is temporarily unavailable because the data schema needs a safety review.',503);
}
async function setup(db){
 await db.query(tombstoneSchema);
 // Install once per table; subsequent deploys do not take unnecessary DDL locks.
 const installed=new Set((await db.query("SELECT c.relname FROM pg_trigger t JOIN pg_class c ON c.oid=t.tgrelid JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='public' AND t.tgname='rf_guard_deleted_school_write'")).rows.map(r=>r.relname));
 for(const table of order)if(!installed.has(table)){
  await db.query(`CREATE TRIGGER rf_guard_deleted_school_write BEFORE INSERT OR UPDATE ON public."${table}" FOR EACH ROW EXECUTE FUNCTION rf_guard_deleted_school('${emailColumn(table)}')`);
 }
}
async function isDeleted(db,email){const r=await db.query('SELECT 1 FROM rf_deleted_school_accounts WHERE email_hash=$1',[emailHash(email)]);return r.rowCount>0;}
async function purge(pool,email,schoolId){
 email=normalized(email);if(!email||email==='demo@school.com'||!Number.isSafeInteger(schoolId)||schoolId<1)throw fail('Choose a valid school account.');
 const db=await pool.connect(),deletionId=crypto.randomUUID();
 try{
  await db.query('BEGIN');
  await db.query("SET LOCAL lock_timeout='8s'");
  await db.query("SELECT pg_advisory_xact_lock(hashtextextended('rf:school:delete:'||$1,0))",[email]);
  const account=(await db.query('SELECT id FROM users WHERE lower(btrim(email))=$1 FOR UPDATE',[email])).rows;
  if(account.length!==1||Number(account[0].id)!==schoolId)throw fail('School account changed or was already deleted. Refresh the list.',409);
  await inventory(db);
  await db.query("SELECT set_config('app.school_purge',$1,true),set_config('app.audit_suppress','on',true),set_config('app.audit_clear','on',true)",[email]);
  await db.query('INSERT INTO rf_deleted_school_accounts(email_hash,deletion_id) VALUES($1,$2)',[emailHash(email),deletionId]);
  let deletedRows=0;
  for(const table of order){
   const r=await db.query(`DELETE FROM public."${table}" WHERE lower(btrim("${emailColumn(table)}"))=$1`,[email]);deletedRows+=r.rowCount;
  }
  // Verify before commit, not just that the user row disappeared.
  const remains=await db.query('SELECT '+order.map((t,i)=>`EXISTS(SELECT 1 FROM public."${t}" WHERE lower(btrim("${emailColumn(t)}"))=$1) AS t${i}`).join(','),[email]);
  if(Object.values(remains.rows[0]).some(Boolean))throw fail('School deletion verification failed. No changes committed.',503);
  await db.query('COMMIT');return {deleted:true,deletionId,deletedRows};
 }catch(e){await db.query('ROLLBACK').catch(()=>{});if(e.code==='55P03'||e.code==='40P01')throw fail('School is busy. No changes committed. Try deleting again in a moment.',409);throw e;}
 finally{db.release();}
}
module.exports={setup,purge,isDeleted,inventory,order,emailColumn,emailHash};
