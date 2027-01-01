'use strict';
const crypto=require('node:crypto');
const school=require('./school-data'), paymentSettings=require('./payment-settings-api'), feeReminders=require('./fee-reminders-api'), portals=require('./school-portals-api'), academic=require('./academic-session'), calendar=require('./school-calendar'), platform=require('./platform-control'), schoolDeletion=require('./school-deletion'), studentQuota=require('./student-quota'), staffQuota=require('./staff-quota'), platformAccess=require('./platform-access'), platformActivity=require('./platform-activity'), whiteLabel=require('./white-label'), apkBuilder=require('./apk-builder'), staffAttendance=require('./staff-attendance-api');

// The complete, existing migration sequence is the schema plan. Recording
// its SQL against an empty catalog makes the version sensitive to SQL changes,
// including conditional trigger creation, but not ordinary web/UI changes.
async function applySchema(migration){
        await migration.query(`
            CREATE TABLE IF NOT EXISTS users (
                id SERIAL PRIMARY KEY,
                email TEXT UNIQUE NOT NULL,
                password_hash TEXT NOT NULL
            )
        `);
        
        await migration.query('ALTER TABLE users ADD COLUMN IF NOT EXISTS must_change_password boolean NOT NULL DEFAULT false');
        await migration.query(`
            CREATE TABLE IF NOT EXISTS admin_device_sessions (
                token_hash TEXT PRIMARY KEY, user_email TEXT NOT NULL, password_hash TEXT NOT NULL,
                expires_at TIMESTAMPTZ NOT NULL
            );
            CREATE INDEX IF NOT EXISTS admin_device_email ON admin_device_sessions(user_email);
        `);
        await migration.query(`
            CREATE TABLE IF NOT EXISTS students (
                id TEXT PRIMARY KEY,
                user_email TEXT NOT NULL,
                "studentName" TEXT,
                "classSection" TEXT,
                "fatherName" TEXT,
                "motherName" TEXT,
                address TEXT,
                dob TEXT,
                subjects TEXT,
                "resultData" TEXT
            )
        `);
        
        // Add resultData column if it doesn't exist (for older databases)
        await migration.query(`
            DO $$ BEGIN
                ALTER TABLE students ADD COLUMN IF NOT EXISTS "resultData" TEXT;
            EXCEPTION WHEN duplicate_column THEN NULL;
            END $$;
        `);

        // Student fee ledger: academic-year folders and immutable individual payment entries.
        await migration.query(`
            CREATE TABLE IF NOT EXISTS fee_ledger_years (
                id BIGSERIAL PRIMARY KEY,
                user_email TEXT NOT NULL,
                student_id TEXT NOT NULL,
                academic_year TEXT NOT NULL,
                opening_balance NUMERIC(12,2) NOT NULL DEFAULT 0,
                created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
                UNIQUE (user_email, student_id, academic_year)
            )
        `);
        await migration.query(`
            CREATE TABLE IF NOT EXISTS fee_ledger_payments (
                id BIGSERIAL PRIMARY KEY,
                user_email TEXT NOT NULL,
                student_id TEXT NOT NULL,
                academic_year TEXT NOT NULL,
                payment_date DATE NOT NULL,
                payment_time TEXT NOT NULL,
                amount NUMERIC(12,2) NOT NULL CHECK (amount > 0),
                payment_mode TEXT NOT NULL,
                transaction_id TEXT,
                remarks TEXT,
                voucher_data TEXT,
                receipt_no TEXT,
                created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
            )
        `);
        await migration.query(`
            CREATE TABLE IF NOT EXISTS fee_ledger_month_discounts (
                id BIGSERIAL PRIMARY KEY, user_email TEXT NOT NULL, student_id TEXT NOT NULL,
                academic_year TEXT NOT NULL,
                month TEXT NOT NULL CHECK (month IN ('04','05','06','07','08','09','10','11','12','01','02','03')),
                amount NUMERIC(12,2) NOT NULL DEFAULT 0 CHECK (amount >= 0),
                updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
                UNIQUE (user_email, student_id, academic_year, month)
            )
        `);
        await migration.query(`
            CREATE TABLE IF NOT EXISTS audit_events (
                id BIGSERIAL PRIMARY KEY, user_email TEXT NOT NULL, actor_email TEXT NOT NULL,
                category TEXT NOT NULL, action TEXT NOT NULL, entity_type TEXT NOT NULL,
                entity_id TEXT, student_id TEXT, student_name TEXT, class_section TEXT,
                summary TEXT NOT NULL, before_data JSONB, after_data JSONB,
                created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
            )
        `);
        // Create user_settings table
        await migration.query(`
            CREATE TABLE IF NOT EXISTS user_settings (
                email TEXT PRIMARY KEY,
                logo_img TEXT,
                watermark_img TEXT,
                principal_sig_img TEXT,
                logo_settings TEXT,
                school_name TEXT,
                school_tagline TEXT,
                school_affiliation TEXT,
                school_board TEXT,
                result_theme TEXT,
                remove_logo_bg BOOLEAN
            )
        `);

        // Add principal_sig_img column if it doesn't exist (for older databases)
        await migration.query(`
            DO $$ BEGIN
                ALTER TABLE user_settings ADD COLUMN IF NOT EXISTS principal_sig_img TEXT;
                ALTER TABLE user_settings ADD COLUMN IF NOT EXISTS school_address TEXT;
                ALTER TABLE user_settings ADD COLUMN IF NOT EXISTS school_pan TEXT;
                ALTER TABLE user_settings ADD COLUMN IF NOT EXISTS school_phone TEXT;
                ALTER TABLE user_settings ADD COLUMN IF NOT EXISTS school_contact_email TEXT;
            EXCEPTION WHEN duplicate_column THEN NULL;
            END $$;
        `);

        await migration.query(`CREATE TABLE IF NOT EXISTS password_resets (
          id SERIAL PRIMARY KEY,email TEXT NOT NULL,token TEXT NOT NULL,expires_at TIMESTAMPTZ NOT NULL,used BOOLEAN DEFAULT FALSE)`);
        await migration.query(require('./report-api').schema);
        await migration.query(calendar.schema);
        await migration.query(academic.schema);
        await migration.query(platform.schema);
        await migration.query(school.migration);
        await migration.query(require('./transport-data').schema);
        await migration.query(require('./fee-accounts').schema);
        await migration.query(require('./fee-notices').schema);
        await migration.query(require('./fee-session-close').schema);
        await migration.query(require('./regular-late-fee').schema);
        await migration.query(require('./family-fee').schema);
        await migration.query(require('./extra-fee-data').schema);
        await migration.query(require('./school-supply').schema);
        // A receipt's class belongs to its allocated session, not the date cash
        // arrived or the pupil's current class. Existing snapshots stay immutable.
        await migration.query(`
          CREATE OR REPLACE FUNCTION rf_fee_class(owner TEXT, pupil TEXT, session TEXT, snapshot_class TEXT)
          RETURNS TEXT LANGUAGE sql STABLE AS $$
            SELECT COALESCE(NULLIF(btrim(snapshot_class),''),
              (SELECT NULLIF(btrim(h.class_section),'') FROM student_session_history h
                WHERE h.user_email=owner AND h.student_id=pupil AND h.start_year::text=left(session,4)),
              (SELECT NULLIF(btrim(s."classSection"),'') FROM students s JOIN student_session_profiles p
                ON p.user_email=s.user_email AND p.student_id=s.id
                WHERE s.user_email=owner AND s.id=pupil AND p.start_year::text=left(session,4)),
              (SELECT CASE WHEN COUNT(DISTINCT cls)=1 THEN MIN(cls) END FROM (
                SELECT NULLIF(btrim(student_snapshot->>'class'),'') AS cls FROM fee_ledger_payments WHERE user_email=owner AND student_id=pupil AND academic_year=session
                UNION ALL SELECT NULLIF(btrim(student_snapshot->>'class'),'') FROM transport_ledger_payments WHERE user_email=owner AND student_id=pupil AND academic_year=session
                UNION ALL SELECT NULLIF(btrim(student_snapshot->>'class'),'') FROM extra_fee_payments WHERE user_email=owner AND student_id=pupil AND academic_year=session
              ) known))
          $$;
        `);

        await migration.query(`ALTER TABLE audit_events ADD COLUMN IF NOT EXISTS archive_key UUID DEFAULT gen_random_uuid();
            CREATE UNIQUE INDEX IF NOT EXISTS audit_archive_id ON audit_events(user_email,archive_key)`);
        await migration.query(`CREATE INDEX IF NOT EXISTS idx_audit_events_account_created ON audit_events (user_email, created_at DESC)`);
        await migration.query(`CREATE INDEX IF NOT EXISTS idx_audit_events_student ON audit_events (user_email, student_id, created_at DESC)`);

        // Automatic DB audit: every row-level insert/update/delete is recorded.
        await migration.query(`
          CREATE OR REPLACE FUNCTION rf_capture_audit_change() RETURNS trigger AS $$
          DECLARE o JSONB; n JSONB; r JSONB; owner_email TEXT; sid TEXT; sname TEXT; sclass TEXT;
                  cat TEXT; ent TEXT; eid TEXT; act TEXT; summary_text TEXT;
          BEGIN
            IF current_setting('app.audit_suppress', true) = 'on' THEN
              IF TG_OP = 'DELETE' THEN RETURN OLD; ELSE RETURN NEW; END IF;
            END IF;
            o := CASE WHEN TG_OP IN ('UPDATE','DELETE') THEN to_jsonb(OLD) ELSE NULL END;
            n := CASE WHEN TG_OP IN ('INSERT','UPDATE') THEN to_jsonb(NEW) ELSE NULL END;
            r := COALESCE(n,o);
            IF TG_TABLE_NAME = 'users' THEN
              owner_email := COALESCE(r->>'email',''); cat := 'settings'; ent := 'user_account'; eid := owner_email;
              summary_text := 'Account credentials or account record changed';
              o := CASE WHEN o IS NULL THEN NULL ELSE o-'password_hash' END;
              n := CASE WHEN n IS NULL THEN NULL ELSE n-'password_hash' END;
            ELSIF TG_TABLE_NAME = 'user_settings' THEN
              owner_email := COALESCE(r->>'email',''); cat := 'settings'; ent := 'school_settings'; eid := owner_email;
              summary_text := 'School settings changed';
              o := CASE WHEN o IS NULL THEN NULL ELSE (o-'logo_img'-'watermark_img'-'principal_sig_img'-'school_pan') || jsonb_build_object('has_logo',COALESCE((o->>'logo_img')<>'',false),'has_watermark',COALESCE((o->>'watermark_img')<>'',false),'has_principal_signature',COALESCE((o->>'principal_sig_img')<>'',false)) END;
              n := CASE WHEN n IS NULL THEN NULL ELSE (n-'logo_img'-'watermark_img'-'principal_sig_img'-'school_pan') || jsonb_build_object('has_logo',COALESCE((n->>'logo_img')<>'',false),'has_watermark',COALESCE((n->>'watermark_img')<>'',false),'has_principal_signature',COALESCE((n->>'principal_sig_img')<>'',false)) END;
            ELSIF TG_TABLE_NAME = 'students' THEN
              owner_email := COALESCE(r->>'user_email',''); sid := r->>'id'; sname := r->>'studentName'; sclass := r->>'classSection';
              cat := 'student'; ent := 'student'; eid := sid; summary_text := 'Student record changed: '||COALESCE(sname,sid,'');
            ELSE
              owner_email := COALESCE(r->>'user_email',''); sid := r->>'student_id'; eid := COALESCE(r->>'id',r->>'academic_year');
              IF TG_TABLE_NAME = 'fee_ledger_payments' THEN
                IF TG_OP='UPDATE' AND (n-'student_snapshot'-'receipt_no')=(o-'student_snapshot'-'receipt_no') THEN RETURN NEW; END IF;
                cat := 'fee'; ent := 'payment';
                o := CASE WHEN o IS NULL THEN NULL ELSE o-'voucher_data' END;
                n := CASE WHEN n IS NULL THEN NULL ELSE n-'voucher_data' END;
                summary_text := COALESCE(r->>'receipt_no','Receipt')||CASE WHEN r->>'payment_component'='late_fee' THEN ' · Late fee payment ₹' ELSE ' · Regular fee payment ₹' END||COALESCE(r->>'amount','0')||' ('||COALESCE(r->>'payment_mode','')||')';
              ELSIF TG_TABLE_NAME = 'fee_ledger_years' THEN
                cat := 'fee'; ent := 'opening_balance';
                summary_text := 'Opening balance ₹'||COALESCE(r->>'opening_balance','0')||' · '||COALESCE(r->>'academic_year','');
              ELSE
                cat := 'fee'; ent := 'monthly_discount'; eid := COALESCE(r->>'academic_year','')||'-'||COALESCE(r->>'month','');
                summary_text := 'Monthly discount ₹'||COALESCE(r->>'amount','0')||' · '||COALESCE(r->>'academic_year','')||' · '||COALESCE(r->>'month','');
              END IF;
              IF sid IS NOT NULL THEN
                SELECT "studentName","classSection" INTO sname,sclass FROM students WHERE id=sid AND user_email=owner_email LIMIT 1;
                sname := COALESCE(sname,r->'student_snapshot'->>'name');
                sclass := rf_fee_class(owner_email,sid,r->>'academic_year',r->'student_snapshot'->>'class');
              END IF;
            END IF;
            act := CASE TG_OP WHEN 'INSERT' THEN 'added' WHEN 'UPDATE' THEN 'edited' ELSE 'deleted' END;
            IF TG_TABLE_NAME IN ('fee_ledger_years','fee_ledger_month_discounts') AND TG_OP='INSERT' THEN act := 'created'; END IF;
            IF owner_email <> '' THEN
              INSERT INTO audit_events(user_email,actor_email,category,action,entity_type,entity_id,student_id,student_name,class_section,summary,before_data,after_data)
              VALUES(owner_email,owner_email,cat,act,ent,eid,sid,sname,sclass,summary_text||' · '||act,o,n);
            END IF;
            IF TG_OP='DELETE' THEN RETURN OLD; ELSE RETURN NEW; END IF;
          END;
          $$ LANGUAGE plpgsql
        `);
        await migration.query(`
          CREATE OR REPLACE FUNCTION rf_prevent_audit_mutation() RETURNS trigger AS $$
          BEGIN IF TG_OP = 'DELETE' AND current_setting('app.audit_clear', true) = 'on' THEN RETURN OLD; END IF; RAISE EXCEPTION 'Audit history is append-only and cannot be edited or deleted'; END;
          $$ LANGUAGE plpgsql
        `);
        await migration.query('DROP TRIGGER IF EXISTS rf_audit_events_append_only ON audit_events');
        await migration.query('CREATE TRIGGER rf_audit_events_append_only BEFORE UPDATE OR DELETE ON audit_events FOR EACH ROW EXECUTE FUNCTION rf_prevent_audit_mutation()');
        for (const table of ['users','students','user_settings','fee_ledger_years','fee_ledger_payments','fee_ledger_month_discounts']) {
          await migration.query('DROP TRIGGER IF EXISTS rf_auto_audit_change ON '+table);
          await migration.query('CREATE TRIGGER rf_auto_audit_change AFTER INSERT OR UPDATE OR DELETE ON '+table+' FOR EACH ROW EXECUTE FUNCTION rf_capture_audit_change()');
        }

        await migration.query(`CREATE INDEX IF NOT EXISTS idx_fee_ledger_payments_student_year ON fee_ledger_payments (user_email, student_id, academic_year, payment_date, payment_time)`);

        await portals.setupTables(migration);
        await staffAttendance.setup(migration);
        await portals.setupTriggers(migration);
        await migration.query(require('./driver-location').schema);
        await migration.query(require('./fee-staff').schema);
        await paymentSettings.setup(migration);
        await feeReminders.setup(migration);
        await studentQuota.setup(migration);
        await staffQuota.setup(migration);
        await migration.query(platformAccess.schema);
        await migration.query(platformActivity.schema);
        await migration.query(whiteLabel.schema);
        await migration.query(apkBuilder.schema);
        await migration.query(require('./receipt-versions').schema);
        await migration.query(require('./student-merge').schema);
        await schoolDeletion.setup(migration);
}
async function planInfo(plan=applySchema){
 const statements=[];
 await plan({query:async(sql,values)=>{if(typeof sql!=='string')throw Error('Invalid schema statement');statements.push([sql,values??null]);return {rows:[],rowCount:0};}});
 const digest=crypto.createHash('sha256').update(JSON.stringify(statements)).digest('hex');
 const tables=[...new Set(statements.flatMap(([sql])=>[...sql.matchAll(/CREATE\s+TABLE\s+IF\s+NOT\s+EXISTS\s+(?:public\.)?"?([a-z_][a-z0-9_]*)"?/gi)].map(m=>m[1].toLowerCase())))].sort();
 return {digest,tables,statements:statements.length};
}
// Catalog only: no school records are read or modified by this check.
// The baseline is generated from a disposable DB after the full plan runs.
// A change to the plan's SQL invalidates the baseline and forces migration.
const CATALOG_QUERY="SELECT kind,object_name,signature FROM (\n SELECT 'table' AS kind,c.relname AS object_name,c.relkind::text AS signature\n FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='public' AND c.relkind IN ('r','p') AND c.relname<>'rf_schema_revision'\n UNION ALL\n SELECT 'column',c.relname||'.'||a.attname,format_type(a.atttypid,a.atttypmod)||'|'||a.attnotnull::text\n FROM pg_attribute a JOIN pg_class c ON c.oid=a.attrelid JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='public' AND c.relkind IN ('r','p') AND c.relname<>'rf_schema_revision' AND a.attnum>0 AND NOT a.attisdropped\n UNION ALL\n SELECT 'trigger',c.relname||'.'||t.tgname,md5(pg_get_triggerdef(t.oid,true))||'|'||t.tgenabled::text\n FROM pg_trigger t JOIN pg_class c ON c.oid=t.tgrelid JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='public' AND NOT t.tgisinternal\n UNION ALL\n SELECT 'function',p.proname||'('||pg_get_function_identity_arguments(p.oid)||')',md5(p.prosrc)||'|'||p.provolatile::text||'|'||format_type(p.prorettype,null)\n FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='public' AND p.proname LIKE 'rf\\_%'\n UNION ALL\n SELECT 'index',c.relname||'.'||i.relname,md5(pg_get_indexdef(i.oid))\n FROM pg_index x JOIN pg_class i ON i.oid=x.indexrelid JOIN pg_class c ON c.oid=x.indrelid JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='public' AND c.relname<>'rf_schema_revision'\n) s ORDER BY kind,object_name;\n";
const baseline=require('./schema-catalog-baseline.json');
function catalogMatches(actual,expected){
 const keys=new Set(actual.map(x=>JSON.stringify([x.kind,x.object_name,x.signature])));
 return expected.every(x=>keys.has(JSON.stringify([x.kind,x.object_name,x.signature]))||
  // Legacy installations used a timezone-less password reset expiry.
  // CREATE TABLE IF NOT EXISTS intentionally preserves that legacy field.
  x.kind==='column'&&x.object_name==='password_resets.expires_at'&&x.signature==='timestamp with time zone|true'&&
  keys.has(JSON.stringify(['column','password_resets.expires_at','timestamp without time zone|true'])));
}
async function ensureSchema(pool,plan=applySchema,{catalogBaseline=baseline}={}){
 const {digest,tables}=await planInfo(plan);
 const db=await pool.connect();
 try{
  await db.query('BEGIN');
  await db.query("SET LOCAL lock_timeout = '5s'");
  await db.query("SELECT pg_advisory_xact_lock(hashtext('rf-schema'))");
  if(catalogBaseline.digest===digest&&catalogMatches((await db.query(CATALOG_QUERY)).rows,catalogBaseline.entries)){
   await db.query('COMMIT');
   return {digest,changed:false};
  }
  // On real schema changes, fail fast if an existing reader/writer holds any
  // affected table. Avoid a long partial lock chain during a rolling deploy.
  const existing=(await db.query("SELECT relname FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='public' AND c.relkind IN ('r','p') AND c.relname=ANY($1::text[]) ORDER BY relname",[tables])).rows.map(r=>r.relname);
  if(existing.length)await db.query('LOCK TABLE '+existing.map(n=>'public."'+n.replace(/"/g,'""')+'"').join(', ')+' IN ACCESS EXCLUSIVE MODE NOWAIT');
  await plan(db);
  await db.query('COMMIT');
  return {digest,changed:true};
 }catch(error){await db.query('ROLLBACK').catch(()=>{});throw error;}
 finally{db.release();}
}
module.exports={applySchema,planInfo,ensureSchema,catalogMatches,CATALOG_QUERY};
