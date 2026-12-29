const express = require('express');
const { Pool } = require('pg');
const cors = require('cors');
const compression = require('compression');
const bcrypt = require('bcrypt');
const path = require('path');
const crypto = require('crypto');
const fs = require('fs');
const dns = require('dns');
// Prefer IPv4 because some hosting environments cannot route Gmail's IPv6 SMTP endpoints.
if (typeof dns.setDefaultResultOrder === 'function') dns.setDefaultResultOrder('ipv4first');
require('dotenv').config();

const school = require('./school-data');
const paymentSettings=require('./payment-settings-api');
const feeReminders=require('./fee-reminders-api');
const portals=require('./school-portals-api');
const devices=require('./device-sessions');
const academic = require('./academic-session');
const calendar=require('./school-calendar');
const platform = require('./platform-control');
const schoolDeletion = require('./school-deletion');
const studentQuota = require('./student-quota');
const staffQuota = require('./staff-quota');
const platformAccess = require('./platform-access');
const platformActivity = require('./platform-activity');
const whiteLabel=require('./white-label');
const apkBuilder=require('./apk-builder');
const app = express();
const staffAttendance = require('./staff-attendance-api');
require('pg').types.setTypeParser(1082, value => value);
const PORT = process.env.PORT || 8080;

app.use(cors({exposedHeaders:['X-Roster-Version']}));
 // Compress public front-end assets and large read-only school responses.
 // Do not compress credential or recovery responses; never cache private data.
 app.use(compression({threshold:1024,filter:(req,res)=>req.method==='GET'&&
  (!req.path.startsWith('/api/')||/^\/api\/(?:students|settings|school-records|fee-ledger|transport-ledger|extra-fees|money-report|profit-loss|portal-admin|portal|staff-attendance|audit-events)(?:\/|$)/.test(req.path))&&compression.filter(req,res)}));
app.use(express.json({ limit: '50mb' }));
app.use(whiteLabel.middleware({query:(...args)=>pool.query(...args)},()=>dbReady));
app.get('/brand-logo',whiteLabel.logo);
app.get('/download/android.apk',(req,res)=>whiteLabel.download(req,res,pool));
app.get('/brand-manifest.json',whiteLabel.manifest);
app.get('/school-brand-ui.js',(req,res)=>res.sendFile(path.join(__dirname,'school-brand-ui.js')));
// Serve only the pinned on-device face model files, not the package tree.
app.get('/attendance-model/:asset',(req,res)=>{const asset=req.params.asset;if(!/^(?:human\.js|(?:blazeface|facemesh|faceres|antispoof|liveness)\.(?:json|bin))$/.test(asset))return res.sendStatus(404);const root=path.join(__dirname,'node_modules','@vladmandic','human',asset==='human.js'?'dist':'models');res.set('Cache-Control','public,max-age=86400');res.sendFile(asset,{root});});
// PDF text extraction runs locally in the browser. Only serve these two pinned
// library assets; the uploaded PDF never leaves the user's device.
app.get('/pdf-reader/:asset',(req,res)=>{
    if(!['pdf.mjs','pdf.worker.mjs'].includes(req.params.asset))return res.sendStatus(404);
    res.type('application/javascript').set('Cache-Control','public,max-age=86400');
    res.sendFile(req.params.asset,{root:path.join(__dirname,'node_modules','pdfjs-dist','legacy','build')});
});
// Publish an immutable build identifier for the installed app. It is embedded in
// the served HTML and compared with the latest release while the app is open.
const appManifest=fs.readFileSync(path.join(__dirname,'android','AndroidManifest.xml'),'utf8');
const apkVersion=appManifest.match(/android:versionName="([0-9.]+)"/)?.[1]||'1.0.0';
const appRevision=crypto.createHash('sha256').update(process.env.RENDER_GIT_COMMIT||'local').update(
    ['index.html','role-portal.html','role-portal.js','portal-admin.js','result-publication-ui.js','portal.css','premium.css','assets/campus-premium.webp','app-layout.js','app-layout.css','app-appearance.css','app-typography.css','fee-ledger.js','fee-category-edit-ui.js','professional-receipt.js','school.css','app-update.js','android-app.js','session-startup.js','session-startup.css','platform-owner.js','mobile-keyboard.js','mobile-keyboard.css','platform-owner.html','server.js'].map(file=>fs.readFileSync(path.join(__dirname,file))).reduce((a,b)=>Buffer.concat([a,b]),Buffer.alloc(0))
).digest('hex').slice(0,24);
app.get('/api/app-builder-ready',(_req,res)=>res.set('Cache-Control','no-store').json({ready:apkBuilder.ready()}));
app.get('/api/app-version',(req,res)=>{
    const release=req.schoolBrand?whiteLabel.release(req.schoolBrand):null;
    const generated=req.schoolBrand?.generated_apk;
    const {outdated,pending}=apkBuilder.updateStatus(generated);
    if(pending&&process.env.RF_DISPOSABLE!=='yes')apkBuilder.startAutoUpdater(pool).kick();
    res.set('Cache-Control','no-store').json(req.schoolBrand?{revision:appRevision,apkVersion:release?.version||'0.0.0',apkDownloadPath:release?(req.brandPrefix||'')+'/download/android.apk':null,nativeUpdatePending:pending,nativeUpdateUnavailable:outdated&&!pending}:{revision:appRevision,apkVersion});
});
app.get(['/', '/index.html'],(req,res)=>{
    res.set('Cache-Control','no-store').type('html').send(whiteLabel.render(fs.readFileSync(path.join(__dirname,'index.html'),'utf8').replace('__RF_APP_RELEASE__',appRevision),req));
});
app.get('/role-portal.html',(req,res)=>{
    res.set('Cache-Control','no-store').type('html').send(whiteLabel.render(fs.readFileSync(path.join(__dirname,'role-portal.html'),'utf8').replace('__RF_APP_RELEASE__',appRevision),req));
});
// The signed public Android installer is the only exposed file from android/.
app.get('/download/resultforge.apk',(req,res)=>{
    if(req.schoolBrand)return whiteLabel.download(req,res,pool);
    res.set('Content-Type','application/vnd.android.package-archive');
    res.set('Cache-Control','public, max-age=300');
    res.set('X-Content-Type-Options','nosniff');
    res.download(path.join(__dirname,'android','releases','ResultForge.apk'),'ResultForge.apk');
});
app.get('/download/fee-reminders-n8n.json',(_req,res)=>res.download(path.join(__dirname,'workflows','resultforge-whatsapp-fee-reminders.json'),'resultforge-whatsapp-fee-reminders.json'));
// Private owner workspace: deliberately no links from any login screen.
app.get('/platform-control',(req,res)=>res.set({'Cache-Control':'no-store','X-Robots-Tag':'noindex, nofollow','Referrer-Policy':'no-referrer','Content-Security-Policy':"default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self'; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'"}).type('html').send(fs.readFileSync(path.join(__dirname,'platform-owner.html'),'utf8').replace('__RF_APP_RELEASE__',appRevision)));
// Only publish browser assets. Keep tests and server modules private.
app.use((req,res,next)=>{
    if(['/platform-owner.html','/platform-owner.js'].includes(req.path))return res.sendStatus(404);
    if(req.path==='/platform-ui.js')return res.set('Cache-Control','no-cache, must-revalidate').sendFile(path.join(__dirname,'platform-owner.js'));
    if(req.path==='/feature-access.js')return res.sendFile(path.join(__dirname,'feature-access.js'));
    if(req.path==='/'||req.path.startsWith('/api/')||/^\/(?:assets\/[\w.-]+|[\w.-]+\.(?:html|css|png|webp|svg|ico|csv)|(?:student-merge-ui|academic-calendar-ui|result-publication-ui|self-attendance-ui|fee-reminders|staff-marks-ui|supply-ui|portal-admin|role-portal|payment-settings|app-layout|app-appearance|app-update|android-app|session-startup|mobile-keyboard|activity-history|document|fee-dashboard|fee-office-ui|fee-category-edit-ui|professional-receipt|fee-ledger|transport-register|extra-fee-register|fee-request|money-report|profit-loss|results|school|school-state|transfer-tools|transfer-preview|transfer-certificate|gate-pass|staff-attendance|script)\.js)$/.test(req.path))return next();
    res.sendStatus(404);
});
app.use(express.static(__dirname, {
    setHeaders: (res, filePath) => {
        // Revalidate static assets by ETag instead of redownloading every script.
        // HTML must always receive the current asset versions; APIs stay separate.
        res.setHeader('Cache-Control', filePath.endsWith('.html') ? 'no-store' : 'public, no-cache, must-revalidate');
        res.setHeader('Expires', '0');
    }
}));

// Initialize Neon PostgreSQL Connection Pool
const pool = new Pool({
    connectionString: process.env.DATABASE_URL,
    ssl: { rejectUnauthorized: false },
    // Reuse established TLS connections across active mobile polling and saves.
    idleTimeoutMillis: 60000,
    keepAlive: true
});

// Initialize Database Tables
async function initDb() {
    const migration = await pool.connect();
    try {
        await migration.query('BEGIN');
        await migration.query("SET LOCAL lock_timeout = '5s'");
        await migration.query("SELECT pg_advisory_xact_lock(hashtext('rf-schema'))");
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
        await migration.query('COMMIT');
    } catch (error) {
        await migration.query('ROLLBACK');
        throw error;
    } finally { migration.release(); }
    try {
        console.log('✅ Database tables initialized successfully');

        // Only seed missing demo records.
        const demoEmail = 'demo@school.com';
        const demoHash = await bcrypt.hash('demo', 10);
        
        await pool.query(
            `INSERT INTO users (email, password_hash) 
             VALUES ($1, $2)
             ON CONFLICT (email) DO NOTHING`,
            [demoEmail, demoHash]
        );
        console.log('✅ Demo account checked');

        // Seed user settings for demo account if they don't exist
        await pool.query(
            `INSERT INTO user_settings (
                email, school_name, school_tagline, school_affiliation, school_board, result_theme, remove_logo_bg
             ) VALUES ($1, $2, $3, $4, $5, $6, $7)
             ON CONFLICT (email) DO NOTHING`,
            [
                demoEmail,
                'Demo Public School',
                'Knowledge is Power',
                'Affiliated to C.B.S.E. New Delhi',
                'Affiliated to C.B.S.E. New Delhi',
                'theme-blue',
                false
            ]
        );

        // Seed dummy students for demo account if they don't exist
        const dummyStudents = [
            {
                id: 'demo-student-1',
                studentName: 'Aarav Sharma',
                classSection: '5TH',
                fatherName: 'Rajesh Sharma',
                motherName: 'Sunita Sharma',
                address: '123, Sector 4, Rohini, Delhi',
                dob: '15-08-2015',
                subjects: JSON.stringify(['HINDI', 'ENGLISH', 'MATHEMATICS', 'ENVIRONMENTAL SCIENCE', 'COMPUTER', 'GENERAL KNOWLEDGE', 'ART and CRAFT']),
                resultData: JSON.stringify({
                    examName: "FINAL EXAM Marks Statement",
                    sessionYear: "2026-2027",
                    termName: "TERM II",
                    minMarksVal: 33,
                    subjectsData: "HINDI: 95 | ENGLISH: 88 | MATHEMATICS: 92 | ENVIRONMENTAL SCIENCE: 90 | COMPUTER: 85 | GENERAL KNOWLEDGE: 80 | ART and CRAFT: 90",
                    grandTotal: 620,
                    maxTotalMarks: 700,
                    percentage: "88.57",
                    overallGrade: "A2",
                    cgpa: "9.0",
                    resultStatus: "Passed",
                    autoRemark: "Excellent performance.",
                    reopenDate: "18th MARCH, 2024",
                    coScholasticData: "A+|A+|A+|A"
                })
            },
            {
                id: 'demo-student-2',
                studentName: 'Ananya Verma',
                classSection: '5TH',
                fatherName: 'Sanjay Verma',
                motherName: 'Kiran Verma',
                address: '456, Pocket C, Dwarka, Delhi',
                dob: '22-11-2015',
                subjects: JSON.stringify(['HINDI', 'ENGLISH', 'MATHEMATICS', 'ENVIRONMENTAL SCIENCE', 'COMPUTER', 'GENERAL KNOWLEDGE', 'ART and CRAFT']),
                resultData: JSON.stringify({
                    examName: "FINAL EXAM Marks Statement",
                    sessionYear: "2026-2027",
                    termName: "TERM II",
                    minMarksVal: 33,
                    subjectsData: "HINDI: 82 | ENGLISH: 78 | MATHEMATICS: 65 | ENVIRONMENTAL SCIENCE: 74 | COMPUTER: 88 | GENERAL KNOWLEDGE: 85 | ART and CRAFT: 80",
                    grandTotal: 552,
                    maxTotalMarks: 700,
                    percentage: "78.86",
                    overallGrade: "B1",
                    cgpa: "8.0",
                    resultStatus: "Passed",
                    autoRemark: "Very good performance.",
                    reopenDate: "18th MARCH, 2024",
                    coScholasticData: "A|A|A+|A"
                })
            },
            {
                id: 'demo-student-3',
                studentName: 'Vihaan Patel',
                classSection: '5TH',
                fatherName: 'Deepak Patel',
                motherName: 'Meena Patel',
                address: '789, Navrangpura, Ahmedabad',
                dob: '05-04-2015',
                subjects: JSON.stringify(['HINDI', 'ENGLISH', 'MATHEMATICS', 'ENVIRONMENTAL SCIENCE', 'COMPUTER', 'GENERAL KNOWLEDGE', 'ART and CRAFT']),
                resultData: JSON.stringify({
                    examName: "FINAL EXAM Marks Statement",
                    sessionYear: "2026-2027",
                    termName: "TERM II",
                    minMarksVal: 33,
                    subjectsData: "HINDI: 74 | ENGLISH: 80 | MATHEMATICS: 88 | ENVIRONMENTAL SCIENCE: 82 | COMPUTER: 90 | GENERAL KNOWLEDGE: 76 | ART and CRAFT: 85",
                    grandTotal: 575,
                    maxTotalMarks: 700,
                    percentage: "82.14",
                    overallGrade: "A2",
                    cgpa: "8.7",
                    resultStatus: "Passed",
                    autoRemark: "Very good progress.",
                    reopenDate: "18th MARCH, 2024",
                    coScholasticData: "A|A+|A|A"
                })
            },
            {
                id: 'demo-student-4',
                studentName: 'Diya Iyer',
                classSection: '5TH',
                fatherName: 'Ramakrishnan Iyer',
                motherName: 'Lakshmi Iyer',
                address: '12, Mylapore, Chennai',
                dob: '10-09-2015',
                subjects: JSON.stringify(['HINDI', 'ENGLISH', 'MATHEMATICS', 'ENVIRONMENTAL SCIENCE', 'COMPUTER', 'GENERAL KNOWLEDGE', 'ART and CRAFT']),
                resultData: JSON.stringify({
                    examName: "FINAL EXAM Marks Statement",
                    sessionYear: "2026-2027",
                    termName: "TERM II",
                    minMarksVal: 33,
                    subjectsData: "HINDI: 90 | ENGLISH: 96 | MATHEMATICS: 95 | ENVIRONMENTAL SCIENCE: 92 | COMPUTER: 98 | GENERAL KNOWLEDGE: 94 | ART and CRAFT: 88",
                    grandTotal: 653,
                    maxTotalMarks: 700,
                    percentage: "93.29",
                    overallGrade: "A1",
                    cgpa: "9.8",
                    resultStatus: "Passed",
                    autoRemark: "Outstanding academic performance!",
                    reopenDate: "18th MARCH, 2024",
                    coScholasticData: "A+|A+|A+|A+"
                })
            },
            {
                id: 'demo-student-5',
                studentName: 'Sai Reddy',
                classSection: '5TH',
                fatherName: 'Venkat Reddy',
                motherName: 'Latha Reddy',
                address: '56, Gachibowli, Hyderabad',
                dob: '12-01-2015',
                subjects: JSON.stringify(['HINDI', 'ENGLISH', 'MATHEMATICS', 'ENVIRONMENTAL SCIENCE', 'COMPUTER', 'GENERAL KNOWLEDGE', 'ART and CRAFT']),
                resultData: JSON.stringify({
                    examName: "FINAL EXAM Marks Statement",
                    sessionYear: "2026-2027",
                    termName: "TERM II",
                    minMarksVal: 33,
                    subjectsData: "HINDI: 65 | ENGLISH: 72 | MATHEMATICS: 58 | ENVIRONMENTAL SCIENCE: 64 | COMPUTER: 70 | GENERAL KNOWLEDGE: 68 | ART and CRAFT: 75",
                    grandTotal: 467,
                    maxTotalMarks: 700,
                    percentage: "66.71",
                    overallGrade: "B2",
                    cgpa: "7.0",
                    resultStatus: "Passed",
                    autoRemark: "Good effort. Can improve more.",
                    reopenDate: "18th MARCH, 2024",
                    coScholasticData: "B|B|A|B"
                })
            },
            {
                id: 'demo-student-6',
                studentName: 'Ishaan Nair',
                classSection: '5TH',
                fatherName: 'Madhavan Nair',
                motherName: 'Radha Nair',
                address: '101, Kadavanthra, Kochi',
                dob: '30-06-2015',
                subjects: JSON.stringify(['HINDI', 'ENGLISH', 'MATHEMATICS', 'ENVIRONMENTAL SCIENCE', 'COMPUTER', 'GENERAL KNOWLEDGE', 'ART and CRAFT']),
                resultData: JSON.stringify({
                    examName: "FINAL EXAM Marks Statement",
                    sessionYear: "2026-2027",
                    termName: "TERM II",
                    minMarksVal: 33,
                    subjectsData: "HINDI: 80 | ENGLISH: 85 | MATHEMATICS: 78 | ENVIRONMENTAL SCIENCE: 84 | COMPUTER: 82 | GENERAL KNOWLEDGE: 80 | ART and CRAFT: 85",
                    grandTotal: 574,
                    maxTotalMarks: 700,
                    percentage: "82.00",
                    overallGrade: "A2",
                    cgpa: "8.7",
                    resultStatus: "Passed",
                    autoRemark: "Consistent and active learner.",
                    reopenDate: "18th MARCH, 2024",
                    coScholasticData: "A|A|A|A"
                })
            },
            {
                id: 'demo-student-7',
                studentName: 'Kabir Gupta',
                classSection: '5TH',
                fatherName: 'Amit Gupta',
                motherName: 'Ritu Gupta',
                address: '88, Salt Lake, Kolkata',
                dob: '18-03-2015',
                subjects: JSON.stringify(['HINDI', 'ENGLISH', 'MATHEMATICS', 'ENVIRONMENTAL SCIENCE', 'COMPUTER', 'GENERAL KNOWLEDGE', 'ART and CRAFT']),
                resultData: JSON.stringify({
                    examName: "FINAL EXAM Marks Statement",
                    sessionYear: "2026-2027",
                    termName: "TERM II",
                    minMarksVal: 33,
                    subjectsData: "HINDI: 48 | ENGLISH: 52 | MATHEMATICS: 45 | ENVIRONMENTAL SCIENCE: 50 | COMPUTER: 55 | GENERAL KNOWLEDGE: 42 | ART and CRAFT: 60",
                    grandTotal: 352,
                    maxTotalMarks: 700,
                    percentage: "50.29",
                    overallGrade: "C2",
                    cgpa: "5.5",
                    resultStatus: "Passed",
                    autoRemark: "Needs to pay more attention in class.",
                    reopenDate: "18th MARCH, 2024",
                    coScholasticData: "B|C|B|B"
                })
            },
            {
                id: 'demo-student-8',
                studentName: 'Tanya Sen',
                classSection: '5TH',
                fatherName: 'Joydeep Sen',
                motherName: 'Mousumi Sen',
                address: '9, Ballygunge, Kolkata',
                dob: '25-10-2015',
                subjects: JSON.stringify(['HINDI', 'ENGLISH', 'MATHEMATICS', 'ENVIRONMENTAL SCIENCE', 'COMPUTER', 'GENERAL KNOWLEDGE', 'ART and CRAFT']),
                resultData: JSON.stringify({
                    examName: "FINAL EXAM Marks Statement",
                    sessionYear: "2026-2027",
                    termName: "TERM II",
                    minMarksVal: 33,
                    subjectsData: "HINDI: 88 | ENGLISH: 92 | MATHEMATICS: 90 | ENVIRONMENTAL SCIENCE: 86 | COMPUTER: 94 | GENERAL KNOWLEDGE: 88 | ART and CRAFT: 92",
                    grandTotal: 630,
                    maxTotalMarks: 700,
                    percentage: "90.00",
                    overallGrade: "A1",
                    cgpa: "9.5",
                    resultStatus: "Passed",
                    autoRemark: "Excellent academic performance.",
                    reopenDate: "18th MARCH, 2024",
                    coScholasticData: "A+|A|A+|A+"
                })
            },
            {
                id: 'demo-student-9',
                studentName: 'Arjun Rao',
                classSection: '5TH',
                fatherName: 'Prasanna Rao',
                motherName: 'Gayatri Rao',
                address: '45, Indiranagar, Bengaluru',
                dob: '02-12-2015',
                subjects: JSON.stringify(['HINDI', 'ENGLISH', 'MATHEMATICS', 'ENVIRONMENTAL SCIENCE', 'COMPUTER', 'GENERAL KNOWLEDGE', 'ART and CRAFT']),
                resultData: JSON.stringify({
                    examName: "FINAL EXAM Marks Statement",
                    sessionYear: "2026-2027",
                    termName: "TERM II",
                    minMarksVal: 33,
                    subjectsData: "HINDI: 55 | ENGLISH: 60 | MATHEMATICS: 52 | ENVIRONMENTAL SCIENCE: 58 | COMPUTER: 62 | GENERAL KNOWLEDGE: 50 | ART and CRAFT: 65",
                    grandTotal: 402,
                    maxTotalMarks: 700,
                    percentage: "57.43",
                    overallGrade: "C1",
                    cgpa: "6.0",
                    resultStatus: "Passed",
                    autoRemark: "Needs hard work in core subjects.",
                    reopenDate: "18th MARCH, 2024",
                    coScholasticData: "B|B|B|B"
                })
            },
            {
                id: 'demo-student-10',
                studentName: 'Meera Joshi',
                classSection: '5TH',
                fatherName: 'Harish Joshi',
                motherName: 'Alka Joshi',
                address: '102, Kothrud, Pune',
                dob: '14-07-2015',
                subjects: JSON.stringify(['HINDI', 'ENGLISH', 'MATHEMATICS', 'ENVIRONMENTAL SCIENCE', 'COMPUTER', 'GENERAL KNOWLEDGE', 'ART and CRAFT']),
                resultData: JSON.stringify({
                    examName: "FINAL EXAM Marks Statement",
                    sessionYear: "2026-2027",
                    termName: "TERM II",
                    minMarksVal: 33,
                    subjectsData: "HINDI: 92 | ENGLISH: 88 | MATHEMATICS: 96 | ENVIRONMENTAL SCIENCE: 94 | COMPUTER: 90 | GENERAL KNOWLEDGE: 86 | ART and CRAFT: 92",
                    grandTotal: 638,
                    maxTotalMarks: 700,
                    percentage: "91.14",
                    overallGrade: "A1",
                    cgpa: "9.6",
                    resultStatus: "Passed",
                    autoRemark: "Brilliant performance in all subjects.",
                    reopenDate: "18th MARCH, 2024",
                    coScholasticData: "A+|A+|A+|A+"
                })
            }
        ];

        if((await pool.query('SELECT 1 FROM students WHERE user_email=$1 LIMIT 1',[demoEmail])).rowCount)return;
        for (const s of dummyStudents) {
            await pool.query(
                `INSERT INTO students (id, user_email, "studentName", "classSection", "fatherName", "motherName", address, dob, subjects, "resultData") 
                 VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)
                 ON CONFLICT (id) DO NOTHING`,
                [s.id, demoEmail, s.studentName, s.classSection, s.fatherName, s.motherName, s.address, s.dob, s.subjects, s.resultData]
            );
        }
        console.log('✅ Demo account check and seeding completed');

    } catch (err) {
        console.error('❌ Database initialization error:', err);
        // Do not silently continue: authentication depends on these tables and demo seeding.
        throw err;
    }
}

const dbReady = require('./db-retry')(initDb);
// No automatic writes in disposable test environments unless a test explicitly
// starts the worker. Production deployments upgrade existing signed apps only.
if(process.env.RF_DISPOSABLE!=='yes')dbReady.then(()=>apkBuilder.startAutoUpdater(pool)).catch(()=>{});
let dbInitError = null;
dbReady.catch((err) => {
    dbInitError = err;
});

// Health endpoint reports service/database readiness without exposing credentials.
app.get('/api/health', async (req, res) => {
    try {
        await dbReady;
        await pool.query('SELECT 1');
        return res.json({ status: 'ok', database: 'connected' });
    } catch (err) {
        console.error('Health check database error:', dbInitError || err);
        return res.status(503).json({
            status: 'error',
            database: 'unavailable',
            message: 'Database is not ready. Check the Render service logs and DATABASE_URL configuration.'
        });
    }
});

const passwordResetEmailConfigured = Boolean(process.env.RESEND_API_KEY);

async function sendPasswordResetEmail({ from, to, subject, text, html }) {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 20000);
    try {
        const response = await fetch('https://api.resend.com/emails', {
            method: 'POST',
            headers: {
                'Authorization': `Bearer ${process.env.RESEND_API_KEY}`,
                'Content-Type': 'application/json'
            },
            body: JSON.stringify({
                from: process.env.RESEND_FROM_EMAIL || from,
                to: [to],
                subject,
                text,
                html
            }),
            signal: controller.signal
        });
        const payload = await response.json().catch(() => ({}));
        if (!response.ok) {
            const detail = payload?.message || payload?.name || `HTTP ${response.status}`;
            throw new Error(`Resend API error: ${detail}`);
        }
        return payload;
    } finally {
        clearTimeout(timeout);
    }
}


// Signed bearer tokens: API identity comes from the verified token, never a client-supplied email.
const AUTH_TOKEN_SECRET = process.env.AUTH_TOKEN_SECRET || process.env.DATABASE_URL || crypto.randomBytes(32).toString('hex');
const AUTH_TOKEN_TTL_SECONDS = 7 * 24 * 60 * 60;

function createAuthToken(email, sid) {
    const payload = Buffer.from(JSON.stringify({
        email, sid,
        exp: Math.floor(Date.now() / 1000) + AUTH_TOKEN_TTL_SECONDS
    })).toString('base64url');
    const signature = crypto.createHmac('sha256', AUTH_TOKEN_SECRET).update(payload).digest('base64url');
    return payload + '.' + signature;
}

async function writeAuditEvent(req, event, db = pool) {
    const account = req.user?.email;
    if (!account) return;
    const e = event || {};
    await db.query(
        `INSERT INTO audit_events
         (user_email, actor_email, category, action, entity_type, entity_id, student_id,
          student_name, class_section, summary, before_data, after_data)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11::jsonb,$12::jsonb)`,
        [account, account, String(e.category || 'other'), String(e.action || 'changed'),
         String(e.entityType || 'record'), e.entityId == null ? null : String(e.entityId),
         e.studentId == null ? null : String(e.studentId), e.studentName || null,
         e.classSection || null, String(e.summary || 'Record changed'),
         e.beforeData == null ? null : JSON.stringify(e.beforeData),
         e.afterData == null ? null : JSON.stringify(e.afterData)]
    );
}


school.install(app,{pool,dbReady,requireAuth,writeAuditEvent,secret:AUTH_TOKEN_SECRET});
require('./report-api')(app, { pool, dbReady, requireAuth, writeAuditEvent });
staffAttendance.install(app,{pool,dbReady,requireAuth,secret:AUTH_TOKEN_SECRET,writeAuditEvent});
portals.install(app,{pool,dbReady,requireAuth,secret:AUTH_TOKEN_SECRET});
platform.install(app,{pool,dbReady,requireAuth,secret:AUTH_TOKEN_SECRET});
feeReminders.install(app,{pool,dbReady,requireAuth});
// Payment collection was cancelled. Retain legacy preference table only for signed backup compatibility.
app.all('/api/payment-settings',requireAuth,(_req,res)=>res.status(410).json({error:'Online payment settings are no longer available.'}));

app.post('/api/client-audit', requireAuth, async (req, res) => {
    const key = String(req.body?.key || '').slice(0,180);
    const action = String(req.body?.action || '');
    if (!/^(resultForgeSavedAdmitCards_|resultForgeAdmitClassTemplates_|resultForgeClassFees_|resultForgeSubjectTemplatesV1$|resultForgeSubjectTemplateVersion$)/.test(key) ||
        !['created','edited','deleted'].includes(action)) return res.status(400).json({error:'Unsupported client audit event.'});
    const clean = value => {
        if (value == null) return null;
        let parsed=value;
        if (typeof value==='string') { try { parsed=JSON.parse(value); } catch (_) {} }
        const scrub=v=>{
            if(Array.isArray(v)) return v.slice(0,300).map(scrub);
            if(!v || typeof v!=='object') return typeof v==='string' && v.length>1500 ? v.slice(0,1500)+'…' : v;
            const out={};
            for(const [k,val] of Object.entries(v)) out[k]=/html|base64|photo|image|logo|signature|voucher|dataurl/i.test(k) ? (val?'[content omitted]':val) : scrub(val);
            return out;
        };
        const out=scrub(parsed), json=JSON.stringify(out);
        return json.length>12000 ? {truncated:true,preview:json.slice(0,12000)} : out;
    };
    const beforeData=clean(req.body?.before), afterData=clean(req.body?.after);
    const category=/Admit|SavedAdmit/.test(key)?'admit':(/ClassFees/.test(key)?'fee':'settings');
    const entityType=key.startsWith('resultForgeSavedAdmitCards_')?'saved_admit_cards':
      key.startsWith('resultForgeAdmitClassTemplates_')?'admit_class_templates':
      key.startsWith('resultForgeClassFees_')?'class_fee_defaults':'subject_templates';
    try {
      await pool.query(
        `INSERT INTO audit_events(user_email,actor_email,category,action,entity_type,entity_id,summary,before_data,after_data)
         VALUES($1,$1,$2,$3,$4,$5,$6,$7::jsonb,$8::jsonb)`,
        [req.user.email,category,action,entityType,key,'Browser-only data changed: '+key+' · '+action,
         beforeData==null?null:JSON.stringify(beforeData),afterData==null?null:JSON.stringify(afterData)]
      );
      res.status(201).json({success:true});
    } catch(err) { console.error('Client audit write error:',err); res.status(500).json({error:'Unable to record browser-side activity.'}); }
});

// Reset only the Activity History display. Keep the append-only audit rows
// used by accounting recovery and historical session reconciliation intact.
app.delete('/api/audit-events', requireAuth, async (req, res) => {
    const email=req.user.email;
    if(email==='demo@school.com')return res.status(403).json({error:'Shared demo history is read-only.'});
    if(req.body?.confirm!==true)return res.status(400).json({error:'Confirm that you want to clear this school’s activity history.'});
    try {
        const result=await school.transaction(pool,async c=>{
            await c.query('SELECT pg_advisory_xact_lock(hashtext($1))',[email]);
            await platformAccess.assertAdminSession(c,email,req.user.sid);
            await platform.assertUnlocked(c,email,'activity_history');
            const count=await c.query(`SELECT COUNT(*)::int AS total FROM audit_events WHERE user_email=$1
                AND id>COALESCE((SELECT MAX(id) FROM audit_events WHERE user_email=$1
                    AND category='settings' AND entity_type='activity_history_clear' AND action='reset'),0)`,[email]);
            await writeAuditEvent(req,{category:'settings',action:'reset',entityType:'activity_history_clear',
                summary:'History & Activity display cleared'},c);
            return count.rows[0].total;
        });
        res.set('Cache-Control','no-store').json({success:true,cleared:result});
    } catch(err) {
        if(err.status)return res.status(err.status).json({error:err.message});
        console.error('Audit history clear error:',err.code||err.message);
        res.status(500).json({error:'Unable to clear activity history.'});
    }
});

app.get('/api/audit-events', requireAuth, async (req, res) => {
    const limit = Math.min(1000, Math.max(1, Number(req.query.limit) || 500));
    const offset = Math.max(0, Math.min(10000000, Number(req.query.offset) || 0));
    const category = String(req.query.category || '').trim();
    const classSection = String(req.query.classSection || '').trim();
    const studentId = String(req.query.studentId || '').trim();
    const hideSettings = req.query.hideSettings === '1';
    try {
        const afterClear=`id > COALESCE((SELECT MAX(c.id) FROM audit_events c WHERE c.user_email=$1
            AND c.category='settings' AND c.entity_type='activity_history_clear' AND c.action='reset'),0)`;
        const resolvedStudent=`COALESCE((SELECT target_id FROM rf_student_merges m WHERE m.user_email=audit_events.user_email AND m.source_id=audit_events.student_id),student_id)`;
        const resolvedClass=`CASE WHEN category='fee' AND COALESCE(after_data->>'academic_year',before_data->>'academic_year') IS NOT NULL
              THEN rf_fee_class(user_email,${resolvedStudent},COALESCE(after_data->>'academic_year',before_data->>'academic_year'),COALESCE(after_data->'student_snapshot'->>'class',before_data->'student_snapshot'->>'class'))
              ELSE class_section END`;
        const [result, count] = await Promise.all([
            pool.query(
                `SELECT id, category, action, entity_type, entity_id, (${resolvedStudent}) AS student_id, student_id AS original_student_id, student_name,
                        (${resolvedClass}) AS class_section, summary, before_data, after_data, actor_email, created_at
                 FROM audit_events
                 WHERE user_email = $1 AND ${afterClear} AND ($2 = '' OR category = $2)
                   AND ($3 = '' OR COALESCE((${resolvedClass}),'Unknown historical class') = $3) AND ($4 = '' OR student_id = $4 OR (${resolvedStudent}) = $4)
                   AND (NOT $7::boolean OR lower(category) <> 'settings')
                 ORDER BY created_at DESC, id DESC LIMIT $5 OFFSET $6`,
                [req.user.email, category, classSection, studentId, limit, offset, hideSettings]
            ),
            pool.query(
                `SELECT COUNT(*)::int AS total FROM audit_events
                 WHERE user_email = $1 AND ${afterClear} AND ($2 = '' OR category = $2)
                   AND ($3 = '' OR COALESCE((${resolvedClass}),'Unknown historical class') = $3) AND ($4 = '' OR student_id = $4 OR (${resolvedStudent}) = $4)
                   AND (NOT $5::boolean OR lower(category) <> 'settings')`,
                [req.user.email, category, classSection, studentId, hideSettings]
            )
        ]);
        res.set('Cache-Control','no-store').json({ events: result.rows, total: count.rows[0]?.total || 0, limit, offset });
    } catch (err) {
        console.error('Audit history fetch error:', err);
        res.status(500).json({ error: 'Unable to load activity history.' });
    }
});

// A valid token must identify a revocable device session. Old bearer-only
// tokens cannot be safely revoked after a password reset or sign-out.
function readAdminBearer(req) {
    const header=req.headers.authorization||'';
    const parts=(header.startsWith('Bearer ')?header.slice(7):'').split('.');
    if(parts.length!==2)return null;
    try {
        const expected=crypto.createHmac('sha256',AUTH_TOKEN_SECRET).update(parts[0]).digest();
        const supplied=Buffer.from(parts[1],'base64url');
        if(supplied.length!==expected.length||!crypto.timingSafeEqual(supplied,expected))return null;
        const p=JSON.parse(Buffer.from(parts[0],'base64url').toString('utf8'));
        if(typeof p.email!=='string'||!p.email||!/^[a-f0-9]{64}$/.test(p.sid||'')||!Number.isFinite(p.exp)||p.exp<=Math.floor(Date.now()/1000))return null;
        return {email:p.email.toLowerCase(),sid:p.sid};
    }catch{return null;}
}

// Store reviewers use a separate, synthetic tenant, never the real school owner.
// Scope the exception to this immutable school identity and keep it read-only.
const STORE_REVIEW_EMAIL='indus-review-school-1@example.invalid';
function isStoreReviewBrand(req){
    return req.schoolBrand?.slug==='school-1' && Number(req.schoolBrand.school_id)===3;
}
function assertAdminSchool(req,email){
    if(email!==STORE_REVIEW_EMAIL)return whiteLabel.assertSchool(req,email);
    if(!isStoreReviewBrand(req))throw Object.assign(Error('Use the S. Tagore Academy school portal for this review account.'),{status:401});
}
function storeReviewAlternate(req){return isStoreReviewBrand(req)?STORE_REVIEW_EMAIL:null;}
async function requireAuth(req, res, next) {
    const payload=readAdminBearer(req);
    if(!payload)return res.status(401).json({error:'Session expired. Please log in again.'});
    try {
        req.user=payload;
        assertAdminSchool(req,req.user.email);
        if(req.user.email===STORE_REVIEW_EMAIL&&!['GET','HEAD'].includes(req.method))
            return res.status(403).json({error:'App store review account is read-only. All displayed records are fictional.'});
        await dbReady;
        const feature=platform.adminFeature(decodeURIComponent(req.path),req.method);
        const rolloverRead=req.method==='GET'&&(req.path==='/api/students'||req.path.startsWith('/api/fee-ledger/')||req.path==='/api/school-backup');
        const session=await platformAccess.readAdminSession(pool,payload.email,payload.sid,feature,rolloverRead?1:null);
        if(!session)return res.status(401).json({error:'Session ended. Please sign in again.'});
        try{
            platformAccess.assertPolicy(session);
            if(session.locked_feature)throw platform.lockedError(session.locked_feature);
            if(/^\/api\/(school-restore|migrate)\/?$/i.test(decodeURIComponent(req.path))&&req.method==='POST'){await dbReady;const l=await platform.locks(pool,req.user.email);if(l.size)throw platform.lockedError([...l][0]);}
        }catch(e){return res.status(e.status||503).json({error:e.status?e.message:'Feature access temporarily unavailable.',code:e.code==='SCHOOL_ACCESS_BLOCKED'?e.code:undefined});}
        return calendar.run(session.academic_start_month,()=>{
        if(rolloverRead&&session.rollover_pending){
            // Render can sleep through April 1. The first relevant authenticated read
            // applies each missed session exactly once before returning the roster.
            school.transaction(pool,async c=>{
                await c.query('SELECT pg_advisory_xact_lock(hashtext($1))',[req.user.email]);
                await platformAccess.assertAdminSession(c,req.user.email,req.user.sid);
                if(feature)await platform.assertUnlocked(c,req.user.email,feature);
                await academic.ensure(c,req.user.email);
            }).then(()=>next()).catch(err=>{if(err.status)return res.status(err.status).json({error:err.message,code:err.code==='SCHOOL_ACCESS_BLOCKED'?err.code:undefined});console.error('Academic rollover failed:',err.code||err.message);res.status(503).json({error:'Academic session could not be synchronized. Refresh and retry.'});});
            return;
        }
        next();
        },session.regular_fee_modes);
    } catch (e) {
        if(e.status)return res.status(e.status).json({error:e.message});
        if(e instanceof URIError)return res.status(400).json({error:'Invalid request path.'});
        console.error('Session verification temporarily unavailable:',e.code||e.message);
        return res.status(503).json({ error: 'Session service temporarily unavailable. Please retry.' });
    }
}

// ---------------- AUTHENTICATION ENDPOINTS ---------------- //

app.post('/api/auth/signup', async (req, res) => {
    if(req.schoolBrand)return res.status(404).json({error:'Not available on this school portal.'});
    try {
        await dbReady;
    } catch (err) {
        console.error('Signup database initialization error:', err);
        return res.status(503).json({ error: 'Database is temporarily unavailable. Please try again later.' });
    }
    const { pass, inviteCode } = req.body||{};
    const email=typeof req.body?.email==='string'?req.body.email.trim().toLowerCase():'';
    if (!email || typeof pass!=='string' || !pass || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return res.status(400).json({ error: "A valid email and password are required." });
    if (pass.length < 8 || Buffer.byteLength(pass)>72) return res.status(400).json({ error: "Password must be at least 8 characters and no more than 72 bytes." });
    
    // Check invite code
    const requiredCode = process.env.SIGNUP_CODE;
    if (!requiredCode || inviteCode !== requiredCode) {
        return res.status(403).json({ error: "Invalid Invite/Access Code! You cannot create an account directly. Please use the Demo account or contact the admin for a valid code." });
    }
    
    try {
        if(await schoolDeletion.isDeleted(pool,email))return res.status(403).json({error:'This school account was permanently deleted. Contact VidyaAxis Support.'});
        const hash = await bcrypt.hash(pass, 10);
        await pool.query(
            `INSERT INTO users (email, password_hash) VALUES ($1, $2)`,
            [email, hash]
        );
        res.json({ message: "Signup successful" });
    } catch(err) {
        if(err.code==='55000')return res.status(403).json({error:'School account is not available. Contact VidyaAxis Support.'});
        if (err.code === '23505') { // PostgreSQL unique violation
            return res.status(400).json({ error: "Email already exists" });
        }
        res.status(500).json({ error: err.message });
    }
});

// Bound ordinary school-password guessing and expensive bcrypt attempts.
// The owner has its own persistent rate limiter; valid school logins clear
// this short, per-account/client window and never accumulate failures.
const adminLoginAttempts=new Map();
function reserveAdminLogin(req,email){
    const now=Date.now(), key=(req.ip||'unknown')+'|'+email.slice(0,320);
    let entry=adminLoginAttempts.get(key);
    if(!entry||entry.until<=now){
        if(adminLoginAttempts.size>=10000){
            for(const [k,v] of adminLoginAttempts)if(v.until<=now)adminLoginAttempts.delete(k);
            if(adminLoginAttempts.size>=10000&&!adminLoginAttempts.has(key))return {retryAfter:60};
        }
        entry={count:0,until:now+60000};
        adminLoginAttempts.set(key,entry);
    }
    if(entry.count>=12)return {retryAfter:Math.max(1,Math.ceil((entry.until-now)/1000))};
    entry.count++;
    return {key,entry};
}
function clearAdminLogin(attempt){
    if(attempt?.key&&adminLoginAttempts.get(attempt.key)===attempt.entry)adminLoginAttempts.delete(attempt.key);
}
app.post('/api/auth/login', async (req, res) => {
    const email = String(req.body?.email || '').trim().toLowerCase();
    const pass = typeof req.body?.pass === 'string' ? req.body.pass : '';

    if (!email || !pass) {
        return res.status(400).json({ error: "Please enter both email and password." });
    }

    try {
        // Wait for first-start database setup and demo-account seeding to finish.
        await dbReady;
        assertAdminSchool(req,email);
        let ownerRateError;
        if(!req.schoolBrand){
            try{if(await app.locals.tryPlatformOwnerLogin?.(req,res,email,pass))return;}
            catch(e){if(e.status!==429)throw e;ownerRateError=e;}
        }
        const attempt=reserveAdminLogin(req,email);
        if(attempt.retryAfter)return res.set('Retry-After',String(attempt.retryAfter)).status(429).json({error:'Too many login attempts. Try again in a minute.'});
        const result = await pool.query(
            `SELECT * FROM users WHERE LOWER(BTRIM(email)) = $1 LIMIT 1`,
            [email]
        );
        const user = result.rows[0];

        if (!user){if(ownerRateError)throw ownerRateError;return res.status(401).json({error:'Invalid email or password'});}

        const match = await bcrypt.compare(pass, user.password_hash);
        if (!match){if(ownerRateError)throw ownerRateError;return res.status(401).json({error:'Invalid email or password'});}
        // A Super Admin reset is a temporary credential, not a full login.
        const newPassword=req.body?.newPassword;
        const account=String(user.email).trim().toLowerCase();
        await platformAccess.assertActive(pool,account);
        if(user.must_change_password && newPassword===undefined){
            clearAdminLogin(attempt);
            try{await app.locals.undoOrdinaryOwnerProbe?.(req);}catch{}
            return res.set('Cache-Control','no-store').json({mustChange:true});
        }
        if(newPassword!==undefined && !user.must_change_password)return res.status(409).json({error:'This temporary password is no longer active. Sign in again.'});
        if(user.must_change_password && (typeof newPassword!=='string'||newPassword.length<8||Buffer.byteLength(newPassword)>72||!newPassword.trim()||await bcrypt.compare(newPassword,user.password_hash)))
            return res.status(400).json({error:'Choose a different personal password of at least 8 characters (maximum 72 bytes).'});
        const newHash=user.must_change_password?await bcrypt.hash(newPassword,12):null;
        clearAdminLogin(attempt);
        try{await app.locals.undoOrdinaryOwnerProbe?.(req);}catch{}

        const device=devices.create(), sid=devices.hash(device), old=devices.read(req,'admin');
        await school.transaction(pool,async c=>{
            await c.query('SELECT pg_advisory_xact_lock(hashtext($1))',[account]);
            await platformAccess.assertActive(c,account);
            const latest=(await c.query('SELECT password_hash,must_change_password FROM users WHERE id=$1 AND LOWER(BTRIM(email))=$2',[user.id,account])).rows[0];
            if(!latest||latest.password_hash!==user.password_hash||latest.must_change_password!==user.must_change_password)
                throw Object.assign(Error('Credentials changed. Sign in again.'),{status:401});
            if(newHash){
                await c.query('UPDATE users SET password_hash=$1,must_change_password=false WHERE id=$2',[newHash,user.id]);
                await c.query('UPDATE password_resets SET used=TRUE WHERE LOWER(BTRIM(email))=$1',[account]);
                await c.query('DELETE FROM admin_device_sessions WHERE user_email=$1',[account]);
            }
            if(old)await c.query('DELETE FROM admin_device_sessions WHERE token_hash=$1 AND ($2::text IS NULL OR user_email=$2)',[devices.hash(old),account===STORE_REVIEW_EMAIL?account:null]);
            await c.query('DELETE FROM admin_device_sessions WHERE expires_at<=now()');
            await c.query("INSERT INTO admin_device_sessions(token_hash,user_email,password_hash,expires_at) VALUES($1,$2,$3,now()+interval '365 days')",[sid,account,newHash||user.password_hash]);
            await platformActivity.recordLogin(c,account,'admin');
        });
        devices.set(res,'admin',device);
        res.set('Cache-Control','no-store').json({message:"Login successful",email:account,token:createAuthToken(account,sid)});
    } catch (err) {
        if(err.status)return res.status(err.status).json({error:err.message,code:err.code==='SCHOOL_ACCESS_BLOCKED'?err.code:undefined});
        console.error("Login error:", err);
        res.status(503).json({ error: "Login service is temporarily unavailable. Please try again in a moment." });
    }
});

app.post('/api/auth/resume',async(req,res)=>{
    res.set('Cache-Control','no-store');
    const device=devices.read(req,'admin');
    if(!device)return res.status(401).json({error:'No saved session.'});
    try{
        await dbReady;
        const sid=devices.hash(device);
        const result=await pool.query(`UPDATE admin_device_sessions s SET expires_at=now()+interval '365 days'
            FROM users u WHERE s.token_hash=$1 AND s.user_email=LOWER(u.email) AND s.password_hash=u.password_hash
            AND s.expires_at>now() AND ($2::text IS NULL OR s.user_email=$2 OR s.user_email=$3)
            AND (s.user_email<>$4 OR $3::text=$4) RETURNING s.user_email`,[sid,req.schoolBrand?.user_email||null,storeReviewAlternate(req),STORE_REVIEW_EMAIL]);
        if(!result.rowCount){devices.clear(res,'admin');return res.status(401).json({error:'Session ended. Please sign in again.'});}
        assertAdminSchool(req,result.rows[0].user_email);
        await platformAccess.assertActive(pool,result.rows[0].user_email);
        devices.set(res,'admin',device);
        return res.json({email:result.rows[0].user_email,token:createAuthToken(result.rows[0].user_email,sid)});
    }catch(e){if(e.status===401){devices.clear(res,'admin');return res.status(401).json({error:e.message});}if(e.code==='SCHOOL_ACCESS_BLOCKED'){devices.clear(res,'admin');return res.status(423).json({error:e.message,code:e.code});}console.error('Resume error:',e.code||e.message);return res.status(503).json({error:'Session service temporarily unavailable.'});}
});
app.post('/api/auth/logout',async(req,res)=>{
    res.set('Cache-Control','no-store');
    const device=devices.read(req,'admin');
    try{
      await dbReady;
      const bearer=readAdminBearer(req),scope=req.schoolBrand?.user_email||null,alt=storeReviewAlternate(req);
      if(device)await pool.query('DELETE FROM admin_device_sessions WHERE token_hash=$1 AND ($2::text IS NULL OR user_email=$2 OR user_email=$3)',[devices.hash(device),scope,alt]);
      if(bearer&&(!scope||scope===bearer.email||alt===bearer.email))await pool.query('DELETE FROM admin_device_sessions WHERE token_hash=$1 AND user_email=$2',[bearer.sid,bearer.email]);
      devices.clear(res,'admin');res.json({ok:true});
    }
    catch(e){res.status(503).json({error:'Logout service temporarily unavailable.'});}
});

// Never build an emailed reset link from the caller-controlled Host header.
function passwordResetBaseURL(){
    const configured=String(process.env.APP_BASE_URL||process.env.RENDER_EXTERNAL_URL||'').trim();
    const candidate=configured||(process.env.RF_DISPOSABLE==='yes'?'http://127.0.0.1:'+PORT:'');
    try{
        const u=new URL(candidate),localTest=process.env.RF_DISPOSABLE==='yes'&&['127.0.0.1','localhost'].includes(u.hostname)&&u.protocol==='http:';
        if(!(u.protocol==='https:'||localTest)||u.username||u.password||u.search||u.hash)throw Error();
        return u.href.replace(/\/+$/,'');
    }catch{return null;}
}

app.post('/api/auth/forgot-password', async (req, res) => {
    const email = String(req.body?.email || '').trim().toLowerCase();
    if(email===STORE_REVIEW_EMAIL)return res.status(400).json({error:'Contact the app developer for reviewer credentials.'});
    if(req.schoolBrand&&req.schoolBrand.user_email!==email)return res.status(400).json({error:'Enter your school account email.'});
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
        return res.status(400).json({ error: 'Please enter a valid registered email address.' });
    }

    try {
        await dbReady;
        if (!passwordResetEmailConfigured) {
            console.error('Password reset email is not configured. Set RESEND_API_KEY in Render.');
            return res.status(503).json({ error: 'Password reset email service is not configured yet. Please contact the administrator.' });
        }

        const baseUrl=passwordResetBaseURL();
        if(!baseUrl)return res.status(503).json({error:'Password reset link service is not configured yet. Please contact the administrator.'});
        const result = await pool.query(
            'SELECT email FROM users WHERE LOWER(BTRIM(email)) = $1 LIMIT 1',
            [email]
        );
        // Use the same public response whether or not the account exists.
        if (!result.rows[0]) {
            return res.json({ message: 'If an account exists for this email, a password reset link will be sent shortly.' });
        }

        const accountEmail = result.rows[0].email;
        const rawToken = crypto.randomBytes(32).toString('hex');
        const tokenHash = crypto.createHash('sha256').update(rawToken).digest('hex');
        const expiresAt = new Date(Date.now() + 60 * 60 * 1000);

        await pool.query(`
            CREATE TABLE IF NOT EXISTS password_resets (
                id SERIAL PRIMARY KEY,
                email TEXT NOT NULL,
                token TEXT NOT NULL,
                expires_at TIMESTAMPTZ NOT NULL,
                used BOOLEAN DEFAULT FALSE
            )
        `);
        await school.transaction(pool,async c=>{
            await c.query('SELECT pg_advisory_xact_lock(hashtext($1))',[String(accountEmail).trim().toLowerCase()]);
            await c.query('DELETE FROM password_resets WHERE LOWER(email)=LOWER($1)',[accountEmail]);
            await c.query('INSERT INTO password_resets(email,token,expires_at) VALUES($1,$2,$3)',[accountEmail,tokenHash,expiresAt]);
        });

        const resetLink = `${baseUrl}/reset-password.html?token=${encodeURIComponent(rawToken)}`;
        const fromAddress = process.env.RESEND_FROM_EMAIL || 'onboarding@resend.dev';

        try {
            await sendPasswordResetEmail({
                from: fromAddress,
                to: accountEmail,
                subject: 'VidyaAxis - Password Reset',
                text: `You requested a VidyaAxis password reset. Open this link within 1 hour to set a new password: ${resetLink}\n\nIf you did not request this, ignore this email.`,
                html: `
                    <div style="font-family:Arial,sans-serif;max-width:520px;margin:0 auto;background:#1e293b;color:#e2e8f0;padding:30px;border-radius:12px">
                        <h1 style="color:#f97316;text-align:center">Result<span style="color:#38bdf8">Forge</span></h1>
                        <h2 style="text-align:center;font-size:19px">Password Reset Request</h2>
                        <p style="color:#cbd5e1;text-align:center">Click below to securely set a new password for your account.</p>
                        <p style="text-align:center;margin:28px 0"><a href="${resetLink}" style="background:#f97316;color:white;padding:14px 28px;text-decoration:none;border-radius:8px;font-weight:bold;display:inline-block">Set New Password</a></p>
                        <p style="color:#94a3b8;text-align:center;font-size:13px">This link expires in 1 hour and can be used only once.</p>
                        <p style="color:#64748b;text-align:center;font-size:12px">If you did not request this, you can safely ignore this email.</p>
                    </div>`
            });
        } catch (mailError) {
            console.error('Password reset email delivery failed:', mailError);
            await pool.query('DELETE FROM password_resets WHERE email = $1 AND token = $2', [accountEmail, tokenHash]);
            return res.status(503).json({ error: 'Unable to send the recovery email right now. Please check the email service configuration and try again.' });
        }

        return res.json({ message: 'If an account exists for this email, a password reset link will be sent shortly. Please check your inbox and spam folder.' });
    } catch (err) {
        console.error('Forgot password error:', err);
        return res.status(500).json({ error: 'Unable to process the password reset request right now.' });
    }
});

// Reset Password - verify token & update password
app.post('/api/auth/reset-password', async (req,res) => {
    let {token,newPassword}=req.body||{};
    // Accept either the raw token or the complete reset URL pasted into the form.
    token=typeof token==='string'?token.trim():'';
    if(token.includes('://')){try{token=(new URL(token).searchParams.get('token')||'').trim();}catch{token='';}}
    if(!/^[a-f0-9]{64}$/.test(token)||typeof newPassword!=='string'||newPassword.length<8||Buffer.byteLength(newPassword)>72)
        return res.status(400).json({error:'Enter a valid reset token and a password of at least 8 characters (maximum 72 bytes).'});
    const expired='This link has expired or has already been used. Please request a new password reset.';
    try {
        await dbReady;
        const tokenHash=crypto.createHash('sha256').update(token).digest('hex');
        const candidate=(await pool.query("SELECT email FROM password_resets WHERE token=$1 AND NOT used AND expires_at>now() ORDER BY id DESC LIMIT 1",[tokenHash])).rows[0];
        if(!candidate)return res.status(400).json({error:expired});
        const email=String(candidate.email).trim().toLowerCase();
        if(email===STORE_REVIEW_EMAIL)return res.status(400).json({error:expired});
        whiteLabel.assertSchool(req,email);
        const passwordHash=await bcrypt.hash(newPassword,10);
        await school.transaction(pool,async c=>{
            // Serialize the account reset with concurrent requests. Consume
            // exactly once, update the password, invalidate all its reset
            // links, and revoke all old devices in one transaction.
            await c.query('SELECT pg_advisory_xact_lock(hashtext($1))',[email]);
            const consumed=await c.query(`UPDATE password_resets SET used=TRUE WHERE id=(
                SELECT id FROM password_resets WHERE token=$1 AND LOWER(BTRIM(email))=$2 AND used=FALSE AND expires_at>now() ORDER BY id DESC LIMIT 1
            ) AND used=FALSE RETURNING id`,[tokenHash,email]);
            if(consumed.rowCount!==1)throw Object.assign(Error(expired),{status:400});
            const updated=await c.query('UPDATE users SET password_hash=$1,must_change_password=false WHERE LOWER(BTRIM(email))=$2',[passwordHash,email]);
            if(updated.rowCount!==1)throw Object.assign(Error('The account for this reset token no longer exists.'),{status:404});
            await c.query('UPDATE password_resets SET used=TRUE WHERE LOWER(BTRIM(email))=$1',[email]);
            await c.query('DELETE FROM admin_device_sessions WHERE user_email=$1',[email]);
        });
        res.json({message:'Password changed successfully! You can now log in with your new password.'});
    } catch(err){
        if(err.status)return res.status(err.status).json({error:err.message});
        console.error('Reset password error:',err.code||err.message);
        res.status(500).json({error:'Unable to reset the password right now.'});
    }
});



// ---------------- USER SETTINGS ENDPOINTS ---------------- //

app.get('/api/settings', requireAuth, async (req, res) => {
    const email = req.user.email;
    if(!email) return res.status(400).json({ error: "Email required" });
    
    try {
        const result = await pool.query(
            `SELECT email,logo_img,watermark_img,principal_sig_img,logo_settings,school_name,school_tagline,school_affiliation,school_board,result_theme,remove_logo_bg,school_address,school_phone,school_contact_email,academic_start_month,regular_fee_modes FROM user_settings WHERE email = $1`,
            [email]
        );
        if (result.rows.length === 0) {
            return res.json({academic_start_month:calendar.month(),regular_fee_modes:calendar.feeModes()});
        }
        res.json(result.rows[0]);
    } catch(err) {
        res.status(500).json({ error: err.message });
    }
});

const profileFields=['school_name','school_tagline','school_address','school_pan','school_affiliation','school_board','school_phone','school_contact_email'];
const profileColumns=profileFields.join(',');
app.get('/api/school-profile',requireAuth,async(req,res)=>{
    res.set('Cache-Control','no-store');
    try{await dbReady;const email=req.user.email;const row=(await pool.query('SELECT '+profileColumns+' FROM user_settings WHERE email=$1',[email])).rows[0]||{};res.json({...Object.fromEntries(profileFields.map(k=>[k,row[k]??''])),demo:email==='demo@school.com'});}
    catch(e){res.status(500).json({error:'Unable to load school details.'});}
});
// Session dates define the identity of historical records; never reinterpret an existing ledger.
const calendarHistoryTables=['students','student_session_profiles','student_session_history','fee_ledger_years','fee_ledger_payments','transport_ledger_years','transport_route_rates','transport_route_changes','regular_class_late_fee_rules','portal_exam_marks','portal_result_ptm','portal_homework','portal_assignments','portal_student_attendance','portal_daily_reports','portal_homework_batches','extra_fee_payments','material_fee_balances','exam_fee_amounts','report_entries','former_due_accounts','school_supply_issues','school_supply_stock_removals','fee_ledger_month_discounts','transport_ledger_month_discounts','transport_ledger_month_charges','transport_ledger_payments','regular_late_fee_rules','transfer_certificates'];
async function calendarSettings(db,email){
    const row=(await db.query('SELECT '+calendarHistoryTables.map(t=>'EXISTS(SELECT 1 FROM '+t+' WHERE user_email=$1)').join(' OR ')+" OR EXISTS(SELECT 1 FROM audit_events WHERE user_email=$1 AND category IN ('student','fee')) AS locked",[email])).rows[0];
    return {startMonth:await calendar.read(db,email),feeModes:await calendar.readModes(db,email),locked:row.locked||email==='demo@school.com'};
}
app.get('/api/school-calendar',requireAuth,async(req,res)=>{
    res.set('Cache-Control','no-store');
    try{res.json(await calendarSettings(pool,req.user.email));}catch(e){console.error('Calendar read:',e.code);res.status(503).json({error:'Unable to load academic calendar.'});}
});
app.put('/api/school-calendar',requireAuth,async(req,res)=>{
    res.set('Cache-Control','no-store');const email=req.user.email,startMonth=req.body?.startMonth;
    if(!Number.isInteger(startMonth)||startMonth<1||startMonth>12)return res.status(400).json({error:'Choose a valid session start month.'});
    if(email==='demo@school.com')return res.status(403).json({error:'Shared demo calendar cannot change.'});
    try{const result=await school.transaction(pool,async c=>{
      await c.query('SELECT pg_advisory_xact_lock(hashtext($1))',[email]);await platformAccess.assertAdminSession(c,email,req.user.sid);
      const state=await calendarSettings(c,email);
      if(startMonth!==state.startMonth&&state.locked)throw Object.assign(Error('Academic records already exist. The calendar is locked to protect historical results, fees and promotions.'),{status:409});
      if(startMonth!==state.startMonth){
        // A brand new school can change its calendar after the owner picks
        // a mode. Preserve the current/next-session selection relative to
        // the new session start, without changing any recorded fee year.
        const shift=calendar.startYear(school.todayInIndia(),startMonth)-calendar.startYear(school.todayInIndia(),state.startMonth);
        if(shift)state.feeModes=Object.fromEntries(Object.entries(state.feeModes).map(([y,mode])=>[(y.startsWith("transport:")?"transport:":"")+String(Number(y.slice(-4))+shift),mode]));
        await c.query('INSERT INTO user_settings(email,academic_start_month,regular_fee_modes) VALUES($1,$2,$3::jsonb) ON CONFLICT(email) DO UPDATE SET academic_start_month=excluded.academic_start_month,regular_fee_modes=excluded.regular_fee_modes',[email,startMonth,JSON.stringify(state.feeModes)]);
      }
      return {...state,startMonth};
    });res.json(result);}catch(e){console.error('Calendar update:',e.code||e.status);res.status(e.status||503).json({error:e.status?e.message:'Unable to save academic calendar.'});}
});
app.put('/api/school-profile',requireAuth,async(req,res)=>{
    res.set('Cache-Control','no-store');const email=req.user.email;
    if(email==='demo@school.com')return res.status(403).json({error:'Shared demo is read-only for school details.'});
    const limits=[200,200,500,10,100,100,40,200],values=[];
    for(let i=0;i<profileFields.length;i++){const v=req.body?.[profileFields[i]];if(typeof v!=='string'||v.trim().length>limits[i])return res.status(400).json({error:'Enter valid school details.'});values.push(v.trim());}
    values[3]=values[3].toUpperCase();
    if(!values[0]||(values[3]&&!/^[A-Z]{5}[0-9]{4}[A-Z]$/.test(values[3])))return res.status(400).json({error:'Enter a school name and valid optional PAN.'});
    if(!['none','Affiliated to C.B.S.E. New Delhi','Affiliated to I.C.S.E. New Delhi','Affiliated to U.P. Board','Affiliated to State Board'].includes(values[5]))return res.status(400).json({error:'Choose a valid board.'});
    if(values[7]&&!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(values[7]))return res.status(400).json({error:'Enter a valid school email.'});
    try{await dbReady;const row=(await pool.query('INSERT INTO user_settings(email,'+profileColumns+') VALUES($1,'+profileFields.map((_,i)=>'$'+(i+2)).join(',')+') ON CONFLICT(email) DO UPDATE SET '+profileFields.map(k=>k+'=excluded.'+k).join(',')+' RETURNING '+profileColumns,[email,...values])).rows[0];res.json({...row,demo:false});}
    catch(e){res.status(500).json({error:'Unable to save school details.'});}
});

app.post('/api/settings', requireAuth, async (req, res) => {
    const email = req.user.email;
    const { 
        logo_img, 
        watermark_img, 
        principal_sig_img,
        logo_settings, 
        school_name, 
        school_tagline, 
        school_affiliation, 
        school_board, 
        result_theme, 
        remove_logo_bg 
    } = req.body;
    
    if(!email) return res.status(400).json({ error: "Email required" });
    
    try {
        await pool.query(
            `INSERT INTO user_settings (
                email, logo_img, watermark_img, principal_sig_img, logo_settings, 
                school_name, school_tagline, school_affiliation, 
                school_board, result_theme, remove_logo_bg
             ) 
             VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)
             ON CONFLICT (email) DO UPDATE SET 
                logo_img = $2,
                watermark_img = $3,
                principal_sig_img = $4,
                logo_settings = $5,
                school_name = $6,
                school_tagline = $7,
                school_affiliation = $8,
                school_board = $9,
                result_theme = $10,
                remove_logo_bg = $11`,
            [
                email, logo_img, watermark_img, principal_sig_img || null, logo_settings, 
                school_name, school_tagline, school_affiliation, 
                school_board, result_theme, remove_logo_bg
            ]
        );
        res.json({ message: "Settings saved successfully" });
    } catch(err) {
        res.status(500).json({ error: err.message });
    }
});



// ---------------- STUDENTS ENDPOINTS ---------------- //


const rosterSQL=`SELECT s.*,p.start_year AS "academicYearStart",p.admission_year AS "admissionYearStart",p.admission_date::text AS "admissionDate",p.admission_date_precision AS "admissionDatePrecision",p.completed AS "academicCompleted",r.roll_number AS "portalRollNumber",(pc.member_id IS NOT NULL) AS "portalEnabled",(pc.temporary_password IS NOT NULL) AS "portalInitialAvailable" FROM students s JOIN student_session_profiles p ON p.user_email=s.user_email AND p.student_id=s.id LEFT JOIN portal_roll_numbers r ON r.user_email=s.user_email AND r.role='student' AND r.member_id=s.id LEFT JOIN portal_credentials pc ON pc.user_email=s.user_email AND pc.role='student' AND pc.member_id=s.id WHERE s.user_email=$1 ORDER BY s.id`;
const rosterVersion=rows=>crypto.createHash('sha256').update(JSON.stringify(rows.map(({portalRollNumber,portalEnabled,portalInitialAvailable,...row})=>row))).digest('hex');
const rosterView=rows=>rows.map(r=>({
    ...r,resultData:undefined,subjects:JSON.parse(r.subjects||'[]'),...JSON.parse(r.resultData||'{}'),
    academicYearStart:r.academicYearStart,admissionYearStart:r.admissionYearStart,admissionDate:r.admissionDate,admissionDatePrecision:r.admissionDate?r.admissionDatePrecision:null,academicCompleted:r.academicCompleted,portalRollNumber:r.portalRollNumber,portalEnabled:r.portalEnabled,portalInitialAvailable:r.portalInitialAvailable
}));
async function rosterSnapshot(c,email){
    const rows=(await c.query(rosterSQL,[email])).rows;
    return {rosterVersion:rosterVersion(rows),students:rosterView(rows)};
}
const staleRoster=()=>Object.assign(Error('Student records changed in another browser. Refresh the roster and retry; your changes were not saved.'),{status:409,rosterConflict:true});
function checkRosterVersion(req,rows){
    const supplied=req.get('X-Roster-Version')??req.body?.rosterVersion;
    // Old API callers remain compatible; updated browser always sends the loaded token.
    if(supplied!==undefined&&supplied!==rosterVersion(rows))throw staleRoster();
}
app.get('/api/students', requireAuth, async (req, res) => {
    const email=req.user.email;
    try{
        const snapshot=await rosterSnapshot(pool,email);
        res.set('X-Roster-Version',snapshot.rosterVersion).set('Cache-Control','no-store').json(snapshot.students);
    }catch(err){res.status(500).json({error:err.message});}
});

// Read-only duplicate review; this route never changes a pupil or ledger.
const studentMerge=require('./student-merge');
app.get('/api/students/duplicates',requireAuth,async(req,res)=>{
 try{await platform.assertUnlocked(pool,req.user.email,'academics');res.set('Cache-Control','no-store').json({groups:await studentMerge.list(pool,req.user.email)});}
 catch(e){res.status(e.status||500).json({error:e.status?e.message:'Unable to review duplicates.'});}
});
app.post('/api/students/duplicates/preview',requireAuth,async(req,res)=>{
 const email=req.user.email,{targetId,sourceId}=req.body||{};
 try{
  const data=await school.transaction(pool,async c=>{
   await c.query('SET TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY');
   await platform.assertUnlocked(c,email,'academics','regular_fee','transport_fee','uniform_fee','exam_fee','material_fee','staff_marks','student_attendance','admit_cards','transfer_certificates','student_portal');
   return studentMerge.publicPlan(await studentMerge.plan(c,email,targetId,sourceId));
  });
  res.set('Cache-Control','no-store').json(data);
 }catch(e){res.status(e.status||500).json({error:e.status?e.message:'Unable to review linked student records.'});}
});
// Only explicit, fresh administrator confirmation enables a merge.
app.post('/api/students/duplicates/merge',requireAuth,async(req,res)=>{
    const email=req.user.email;
    if(email==='demo@school.com')return res.status(403).json({error:'Duplicate merge is not available on the demo account.'});
    try{
        const result=await school.transaction(pool,async c=>{
            await c.query('SELECT pg_advisory_xact_lock(hashtext($1))',[email]);
            await c.query('SELECT pg_advisory_xact_lock(hashtext($1))',['portal:'+email]);
            await c.query('SELECT pg_advisory_xact_lock(hashtext($1))',['class-attendance:'+email]);
            await c.query("SELECT pg_advisory_xact_lock(hashtextextended('rf:student:merge:'||$1,0))",[email]);
            await platformAccess.assertAdminSession(c,email,req.user.sid);
            await platform.assertUnlocked(c,email,'academics','regular_fee','transport_fee','uniform_fee','exam_fee','material_fee','staff_marks','student_attendance','admit_cards','transfer_certificates','student_portal');
            const {targetId,sourceId,confirmation,confirm}=req.body||{};
            const p=await studentMerge.plan(c,email,targetId,sourceId);
            if(confirm!==true||typeof confirmation!=='string'||confirmation!==p.proof)
                throw Object.assign(Error('Student records changed or the merge was not confirmed. Review again.'),{status:409});
            await studentMerge.apply(c,email,p);
            await writeAuditEvent(req,{category:'student',action:'edited',entityType:'student_merge',entityId:sourceId,studentId:targetId,
               studentName:p.target.studentName,classSection:p.target.classSection,
               summary:'Merged duplicate student '+p.source.studentName+' into retained record; receipt amounts and numbers unchanged.',
               beforeData:{sourceId,targetId},afterData:{targetId,linkedRecords:p.counts}},c);
            return {merged:true,...await rosterSnapshot(c,email)};
        });
        res.set('Cache-Control','no-store').json(result);
    }catch(e){
        console.error('Confirmed duplicate merge:',e.code||e.status||e.message);
        res.status(e.status||(['23505','23514','55000','40P01'].includes(e.code)?409:500)).json({error:e.status?e.message:e.code==='23505'?'A linked record conflicts. No changes were saved.':'Unable to merge safely. No changes were saved.'});
    }
});

// Optional student details. Keep phone values as strings so leading zeroes and
// international prefixes survive exports. Never infer an unset category.
function studentContact(body){
    const out={};
    for(const [field,max] of Object.entries({address:1000,mobileNumber:30,category:100})){
        if(body[field]===undefined)continue;
        if(body[field]===null){out[field]='';continue;}
        if(typeof body[field]!=='string'&&!(field==='mobileNumber'&&Number.isSafeInteger(body[field])))
            throw Error('Enter a valid '+(field==='mobileNumber'?'mobile number':field)+'.');
        const value=String(body[field]).trim();
        if(value.length>max||value.includes('\0'))throw Error('Enter a valid '+(field==='mobileNumber'?'mobile number':field)+'.');
        out[field]=value;
    }
    return out;
}

const studentValidation=require('./student-validation');

app.patch('/api/students/:id', requireAuth, async (req, res) => {
    const user_email = req.user.email;
    const studentId = req.params.id;
    const { studentName, classSection, fatherName, motherName, dob, panId, usesTransport } = req.body || {};
    if(usesTransport!==undefined&&typeof usesTransport!=='boolean')return res.status(400).json({error:'Choose Yes or No for transport.'});
    let contact;try{contact=studentContact(req.body||{});}catch(err){return res.status(400).json({error:err.message});}
    const {address:contactAddress,...contactMeta}=contact;
    if(Object.hasOwn(req.body||{},'admitCardNo')){
        try{contactMeta.admitCardNo=studentValidation.admissionNumber(req.body.admitCardNo);}catch(err){return res.status(400).json({error:err.message});}
    }

    if (typeof studentName!=='string'||!studentName.trim()||typeof classSection!=='string'||!classSection.trim()) {
        return res.status(400).json({ error: "Student name and class are required." });
    }
    if (user_email === 'demo@school.com') {
        return res.status(403).json({ error: "Editing students is not available in the Demo account." });
    }

    try {
        const result = await school.transaction(pool,async c=>{
            await c.query('SELECT pg_advisory_xact_lock(hashtext($1))',[user_email]);
            await academic.ensure(c,user_email);
            checkRosterVersion(req,(await c.query(rosterSQL,[user_email])).rows);
            const profile=(await c.query('SELECT start_year,admission_year,admission_date::text,admission_date_precision,completed FROM student_session_profiles WHERE user_email=$1 AND student_id=$2',[user_email,studentId])).rows[0];
            if(!profile)return {rowCount:0,rows:[]};
            if(req.body.academicYearStart!=null&&Number(req.body.academicYearStart)!==profile.start_year)return {stale:true};
            const previous=new Map((await c.query('SELECT id,"studentName","classSection","fatherName","motherName",address,dob,"resultData" FROM students WHERE user_email=$1',[user_email])).rows.map(row=>[String(row.id),row]));
            const old=previous.get(String(studentId));
            if(!old)return {rowCount:0,rows:[]};
            const nextDob=dob===undefined?old.dob:dob||'',dobChanged=nextDob!==old.dob;
            if(dobChanged&&!school.dobOK(nextDob))throw Object.assign(Error('Enter a valid date of birth, not a future date.'),{studentValidation:true});
            const proposed={...old,studentName,classSection,fatherName:fatherName||'',motherName:motherName||'',
                resultData:JSON.stringify({...JSON.parse(old.resultData||'{}'),...contactMeta})};
            try{studentValidation.validateRoster([...previous.values()].map(row=>row.id===studentId?proposed:row),previous,{strictId:String(studentId)});}
            catch(err){throw Object.assign(err,{studentValidation:true});}
            const updated=await c.query(
            `UPDATE students
             SET "studentName" = $1,
                 "classSection" = $2,
                 "fatherName" = $3,
                 "motherName" = $4,
                 dob = $5,
                 address = COALESCE($10::text,address),
                 "resultData" = COALESCE("resultData"::jsonb, '{}'::jsonb) || jsonb_build_object('panId', $6::text, 'studentPen', $6::text) || CASE WHEN $9::boolean IS NULL THEN '{}'::jsonb ELSE jsonb_build_object('usesTransport',$9::boolean) END || $11::jsonb
             WHERE id = $7 AND user_email = $8
             RETURNING id,address,"classSection","resultData"`,
            [studentName.trim(), classSection, (fatherName || '').trim(), (motherName || '').trim(), nextDob, (panId || '').trim().toUpperCase(), studentId, user_email, usesTransport??null,contactAddress??null,JSON.stringify(contactMeta)]
            );
            if(updated.rowCount){
                if(req.body.transportStartMonth!==undefined)await platform.assertUnlocked(c,user_email,'transport_fee');
                await academic.setAdmission(c,user_email,studentId,req.body.newAdmission,req.body.admissionDate,req.body.admissionDatePrecision);
                await require('./transport-data').recordRouteChange(c,user_email,{...old,completed:profile.completed},{...updated.rows[0],completed:profile.completed},profile.start_year,new Date(),req.body.transportStartMonth);
            }
            updated.profile=(await c.query('SELECT start_year AS "academicYearStart",admission_year AS "admissionYearStart",admission_date::text AS "admissionDate",admission_date_precision AS "admissionDatePrecision",completed AS "academicCompleted" FROM student_session_profiles WHERE user_email=$1 AND student_id=$2',[user_email,studentId])).rows[0];
            if((dobChanged||updated.profile?.admissionDate!==profile.admission_date||updated.profile?.admissionDatePrecision!==profile.admission_date_precision)&&!school.birthBeforeAdmission(nextDob,updated.profile?.admissionDate,updated.profile?.admissionDatePrecision))throw Object.assign(Error('Date of birth must be before the actual admission date.'),{studentValidation:true});
            if(updated.profile?.admissionYearStart!==profile.admission_year||updated.profile?.admissionDate!==profile.admission_date||updated.profile?.admissionDatePrecision!==profile.admission_date_precision)await writeAuditEvent(req,{category:'fee',action:'edited',entityType:'admission_status',entityId:studentId,studentId,studentName,classSection,summary:'Admission status changed · '+studentName,beforeData:{admissionYear:profile.admission_year,admissionDate:profile.admission_date,admissionDatePrecision:profile.admission_date_precision},afterData:{admissionYear:updated.profile.admissionYearStart,admissionDate:updated.profile.admissionDate,admissionDatePrecision:updated.profile.admissionDatePrecision}},c);
            updated.snapshot=await rosterSnapshot(c,user_email);
            return updated;
        });
        if(result.stale)return res.status(409).json({error:'Academic session changed. Refresh the roster before saving.'});

        if (result.rowCount === 0) {
            return res.status(404).json({ error: "Student not found in this account." });
        }
        return res.json({ message: "Student details updated successfully.", id: result.rows[0].id,...result.profile,...result.snapshot });
    } catch (err) {
        if(err.rosterConflict)return res.status(409).json({error:err.message,rosterConflict:true});
        if(err.studentValidation)return res.status(400).json({error:err.message});
        if(err.transportBillingConflict)return res.status(409).json({error:err.message});
        if([400,403,409].includes(err.status))return res.status(err.status).json({error:err.message});
        console.error("Student update error:", err);
        return res.status(500).json({ error: "Unable to update student details right now. Please try again." });
    }
});

// Delete exactly one student for the signed-in account.
app.delete('/api/students/:id', requireAuth, async (req, res) => {
    const user_email = req.user.email;
    const studentId = req.params.id;

    if (!user_email || !studentId) {
        return res.status(400).json({ error: "Email and student ID are required." });
    }

    // Demo account remains protected by the existing no-delete rule.
    if (user_email === 'demo@school.com') {
        return res.status(403).json({
            error: "Deleting students is not allowed in the Demo account. Please use a registered account."
        });
    }

    try {
        const result = await school.transaction(pool,async c=>{
            await c.query('SELECT pg_advisory_xact_lock(hashtext($1))',[user_email]);
            await academic.ensure(c,user_email);
            checkRosterVersion(req,(await c.query(rosterSQL,[user_email])).rows);
            const deleted=await c.query('DELETE FROM students WHERE id=$1 AND user_email=$2 RETURNING id',[studentId,user_email]);
            deleted.snapshot=await rosterSnapshot(c,user_email);
            return deleted;
        });

        if (result.rowCount === 0) {
            return res.status(404).json({ error: "Student not found in this account. Please refresh the database and try again." });
        }

        return res.json({ message: "Student deleted successfully.", id: result.rows[0].id,...result.snapshot });
    } catch (err) {
        if(err.rosterConflict)return res.status(409).json({error:err.message,rosterConflict:true});
        console.error("Student deletion error:", err);
        return res.status(500).json({ error: "Unable to delete student right now. Please try again." });
    }
});

app.post('/api/students', requireAuth, async (req, res) => {
    const user_email = req.user.email;
    const { students } = req.body;
    if(!user_email || !students) return res.status(400).json({ error: "Email and students data required" });
    
    if (!Array.isArray(students) || students.some(s=>!s || typeof s!=='object'||Array.isArray(s)||(s.usesTransport!==undefined&&typeof s.usesTransport!=='boolean'))) return res.status(400).json({error:'Enter valid student records.'});
    const appendOnly=req.body.appendOnly===true;
    if(appendOnly&&req.body.replaceRoster===true)return res.status(400).json({error:'Cannot append and replace the roster together.'});
    const client = await pool.connect();
    try {
        await client.query('BEGIN');
        await client.query("SET LOCAL app.audit_suppress = 'on'");
        await client.query('SELECT pg_advisory_xact_lock(hashtext($1))',[user_email]);
        // Do not suppress the rollover's audit trail; the bulk-save audit is handled below.
        await academic.ensure(client,user_email);
        const oldRowsResult=await client.query(rosterSQL+" FOR UPDATE OF s,p",[user_email]);
        const oldStudents = new Map(oldRowsResult.rows.map(r => [String(r.id), r]));
        if(!appendOnly)checkRosterVersion(req,oldRowsResult.rows);
        else if(students.some(row=>row.id==null||oldStudents.has(String(row.id))))throw staleRoster();
        if(user_email==='demo@school.com'){
            const count=appendOnly?oldStudents.size+students.length:students.length;
            if(count<oldStudents.size||count>10||(!appendOnly&&oldStudents.size>=10)){
                await client.query('ROLLBACK');
                return res.status(400).json({error:'Demo account allows up to 10 students and cannot delete pupils. Please sign up to manage your roster.'});
            }
        }

        const promotedIds=new Set((await client.query('SELECT DISTINCT student_id FROM student_session_history WHERE user_email=$1',[user_email])).rows.map(r=>String(r.student_id)));
        if(students.some(row=>{
            const old=oldStudents.get(String(row.id));
            return old&&(row.academicYearStart!=null&&Number(row.academicYearStart)!==old.academicYearStart||
                row.academicYearStart==null&&promotedIds.has(String(row.id))&&row.classSection!==old.classSection);
        })){
            await client.query('ROLLBACK');return res.status(409).json({error:'Academic session changed. Refresh your roster before saving.'});
        }
        const providedIds=students.filter(row=>row.id!=null).map(row=>String(row.id));
        if(providedIds.some(id=>!id.trim()||id.includes('\0'))||new Set(providedIds).size!==providedIds.length){
            await client.query('ROLLBACK');
            return res.status(400).json({error:'Duplicate student ID in this file.'});
        }
        
        // Preserve unchanged student rows. Only explicit removal may shrink a roster.
        const incomingIds=new Set(students.map(row=>String(row.id)));
        if(!appendOnly&&[...oldStudents.keys()].some(id=>!incomingIds.has(id))){
            if(req.body.replaceRoster!==true||user_email==='demo@school.com'){
                await client.query('ROLLBACK');
                return res.status(409).json({error:'Roster changed. Refresh before saving.'});
            }
            await client.query('DELETE FROM students WHERE user_email=$1 AND NOT(id=ANY($2::text[]))',[user_email,students.map(s=>String(s.id))]);
        }
        try{
            for(const student of students){
                const priorStudent=oldStudents.get(String(student.id));
                if(student.dob===undefined&&priorStudent)student.dob=priorStudent.dob;
                if(student.dob!==priorStudent?.dob&&!school.dobOK(student.dob))throw Error('Enter a valid date of birth, not a future date.');
                const proposedAdmission=academic.admissionInput(student.admissionDate,student.admissionDatePrecision,priorStudent);
                if((!priorStudent||student.dob!==priorStudent.dob||proposedAdmission.date!==priorStudent.admissionDate||proposedAdmission.precision!==priorStudent.admissionDatePrecision)&&!school.birthBeforeAdmission(student.dob,proposedAdmission.date,proposedAdmission.precision))
                    throw Error('Date of birth must be before the actual admission date.');
                const old=JSON.parse(priorStudent?.resultData||'{}');
                const changedContact={};
                for(const field of ['address','mobileNumber','category'])if(student[field]!==undefined&&student[field]!== (field==='address'?priorStudent?.address:old[field]))changedContact[field]=student[field];
                Object.assign(student,studentContact(changedContact));
                for(const [key,result] of Object.entries({'':student,...student.savedResults})){
                    const previous=key?old.savedResults?.[key]:old;
                    if(!result?.subjectsData)continue;
                    if(['subjectsData','cgpa','grandTotal','maxTotalMarks','percentage','overallGrade','passingPolicy','minMarksVal','resultStatus'].every(k=>JSON.stringify(result[k])===JSON.stringify(previous?.[k])))continue;
                    const {rows,...grades}=require('./results')(result.subjectsData,result.passingPolicy||{min:result.minMarksVal??33});
                    Object.assign(result,grades);
                }
            }
        }catch(e){await client.query('ROLLBACK');return res.status(400).json({error:e.message});}
        
        // Prepare all student rows and insert them in one PostgreSQL round-trip.
        // This is substantially faster than awaiting one INSERT per student.
        const rows = students.map(s => {
            const {
                id, user_email: ignoredEmail, studentName, classSection,
                fatherName, motherName, address, dob, subjects, resultData: ignoredRaw, academicYearStart, admissionYearStart, admissionDate, admissionDatePrecision, academicCompleted, newAdmission, transportStartMonth, ...resultData
            } = s;
            const prior=oldStudents.get(String(id)),priorResult=JSON.parse(prior?.resultData||'{}');
            for(const k of ['usesTransport','mobileNumber','category','admitCardNo'])if(resultData[k]===undefined&&priorResult[k]!==undefined)resultData[k]=priorResult[k];
            return {
                id: String(id ?? crypto.randomUUID()),
                newAdmission: newAdmission!==false,
                admissionDate,admissionDatePrecision,admissionYearStart,transportStartMonth,
                studentName: studentName || '',
                classSection: classSection || '',
                fatherName: fatherName || '',
                motherName: motherName || '',
                address: address===undefined?prior?.address||'':address||'',
                dob: dob || '',
                subjects: JSON.stringify(subjects || []),
                resultData: JSON.stringify(resultData)
            };
        });

        // The ordinary roster API also stores legacy fee configuration.
        // A school cannot change locked fee values by bypassing Fee Management.
        const featureLocks=await platform.locks(client,user_email);
        if(featureLocks.has('regular_fee')){
            const feeKeys=['feeAmount','feeDiscount','feePaid','feeStructure','fee'],eq=require('node:util').isDeepStrictEqual;
            for(const row of rows){
                const old=JSON.parse(oldStudents.get(row.id)?.resultData||'{}'),next=JSON.parse(row.resultData||'{}');
                if(feeKeys.some(key=>!eq(old[key],next[key])))throw platform.lockedError('regular_fee');
            }
        }
        try{studentValidation.validateRoster(appendOnly?[...oldStudents.values(),...rows]:rows,oldStudents);}
        catch(err){await client.query('ROLLBACK');return res.status(400).json({error:err.message});}

        if (rows.length) {
            const upserted=await client.query(
                `INSERT INTO students (
                    id, user_email, "studentName", "classSection", "fatherName",
                    "motherName", address, dob, subjects, "resultData"
                )
                SELECT
                    x.id, $2, x."studentName", x."classSection", x."fatherName",
                    x."motherName", x.address, x.dob, x.subjects, x."resultData"
                FROM jsonb_to_recordset($1::jsonb) AS x(
                    id text, "studentName" text, "classSection" text,
                    "fatherName" text, "motherName" text, address text,
                    dob text, subjects text, "resultData" text
                ) ON CONFLICT (id) DO UPDATE SET "studentName"=excluded."studentName",
                  "classSection"=excluded."classSection","fatherName"=excluded."fatherName","motherName"=excluded."motherName",
                  address=excluded.address,dob=excluded.dob,subjects=excluded.subjects,"resultData"=excluded."resultData"
                  WHERE students.user_email=excluded.user_email`,
                [JSON.stringify(rows), user_email]
            );
            if(upserted.rowCount!==rows.length){
                await client.query('ROLLBACK');
                return res.status(409).json({error:'Student ID already in use. Review the imported file.'});
            }
        }
        for(const row of rows){
            if(!oldStudents.has(String(row.id)))await academic.enroll(client,user_email,row.id,row.newAdmission,academic.yearForDate(),row.admissionDate,row.admissionYearStart,row.admissionDatePrecision);
            else if(row.admissionDate!==undefined&&(row.admissionDate!==(oldStudents.get(String(row.id)).admissionDate??null)||row.admissionDatePrecision&&row.admissionDatePrecision!==oldStudents.get(String(row.id)).admissionDatePrecision))
                await academic.setAdmission(client,user_email,row.id,undefined,row.admissionDate,row.admissionDatePrecision);
        }
        // Capture adds, removals and meaningful edits from the bulk-save path (results, fee fields and student details).
        const newIds = new Set(rows.map(r => String(r.id)));
        const auditInsert = async (event) => client.query(
            `INSERT INTO audit_events (user_email, actor_email, category, action, entity_type, entity_id, student_id, student_name, class_section, summary, before_data, after_data)
             VALUES ($1,$1,$2,$3,$4,$5,$6,$7,$8,$9,$10::jsonb,$11::jsonb)`,
            [user_email, event.category, event.action, event.entityType, event.studentId, event.studentId,
             event.studentName, event.classSection, event.summary,
             event.beforeData == null ? null : JSON.stringify(event.beforeData),
             event.afterData == null ? null : JSON.stringify(event.afterData)]
        );
        for (const row of rows) {
            const old = oldStudents.get(String(row.id));
            if(row.transportStartMonth!==undefined)await platform.assertUnlocked(client,user_email,'transport_fee');
            if(old)await require('./transport-data').recordRouteChange(client,user_email,{...old,completed:old.academicCompleted},{...row,completed:old.academicCompleted},old.academicYearStart,new Date(),row.transportStartMonth);
            else if(row.transportStartMonth!==undefined)await require('./transport-data').recordRouteChange(client,user_email,{...row,resultData:JSON.stringify({usesTransport:false}),completed:false},{...row,completed:false},academic.yearForDate(),new Date(),row.transportStartMonth);
            const current = { studentName:row.studentName, classSection:row.classSection, fatherName:row.fatherName, motherName:row.motherName, dob:row.dob, address:row.address, subjects:row.subjects, resultData:row.resultData };
            if (!old) {
                await auditInsert({category:'student',action:'added',entityType:'student',studentId:row.id,studentName:row.studentName,classSection:row.classSection,summary:'New student added: '+(row.studentName||row.id),afterData:current});
                continue;
            }
            const oldResult = (()=>{try{return JSON.parse(old.resultData||'{}')}catch(_){return {}}})();
            const newResult = (()=>{try{return JSON.parse(row.resultData||'{}')}catch(_){return {}}})();
            const oldStudent = {studentName:old.studentName,classSection:old.classSection,fatherName:old.fatherName,motherName:old.motherName,dob:old.dob,address:old.address,subjects:old.subjects,mobileNumber:oldResult.mobileNumber,category:oldResult.category,usesTransport:oldResult.usesTransport};
            const newStudent = {studentName:row.studentName,classSection:row.classSection,fatherName:row.fatherName,motherName:row.motherName,dob:row.dob,address:row.address,subjects:row.subjects,mobileNumber:newResult.mobileNumber,category:newResult.category,usesTransport:newResult.usesTransport};
            if (JSON.stringify(oldStudent)!==JSON.stringify(newStudent)) {
                await auditInsert({category:'student',action:'edited',entityType:'student',studentId:row.id,studentName:row.studentName,classSection:row.classSection,summary:'Student details changed: '+(row.studentName||row.id),beforeData:oldStudent,afterData:newStudent});
            }
            const keys = new Set([...Object.keys(oldResult),...Object.keys(newResult)]);
            const feeKeys = ['feeAmount','feeDiscount','feePaid','feeStructure','fee'];
            const feeBefore={}, feeAfter={}, resultBefore={}, resultAfter={}, admitBefore={}, admitAfter={};
            let feeChanged=false, resultChanged=false, admitChanged=false;
            for (const key of keys) {
                if (['mobileNumber','category','usesTransport'].includes(key)||JSON.stringify(oldResult[key])===JSON.stringify(newResult[key])) continue;
                if (feeKeys.includes(key)) {feeChanged=true;feeBefore[key]=oldResult[key]??null;feeAfter[key]=newResult[key]??null;}
                else if (/admit|admission|hall.?ticket/i.test(key)) {admitChanged=true;admitBefore[key]=oldResult[key]??null;admitAfter[key]=newResult[key]??null;}
                else {resultChanged=true;resultBefore[key]=oldResult[key]??null;resultAfter[key]=newResult[key]??null;}
            }
            if (feeChanged) await auditInsert({category:'fee',action:'edited',entityType:'fee_record',studentId:row.id,studentName:row.studentName,classSection:row.classSection,summary:'Fee details changed for '+(row.studentName||row.id),beforeData:feeBefore,afterData:feeAfter});
            if (resultChanged) await auditInsert({category:'result',action:'edited',entityType:'result',studentId:row.id,studentName:row.studentName,classSection:row.classSection,summary:'Result / academic details changed for '+(row.studentName||row.id),beforeData:resultBefore,afterData:resultAfter});
            if (admitChanged) await auditInsert({category:'admit',action:'edited',entityType:'admit_card',studentId:row.id,studentName:row.studentName,classSection:row.classSection,summary:'Admit card details changed for '+(row.studentName||row.id),beforeData:admitBefore,afterData:admitAfter});
        }
        for (const [id, old] of oldStudents) {
            if (!appendOnly&&!newIds.has(id)) await auditInsert({category:'student',action:'deleted',entityType:'student',studentId:id,studentName:old.studentName,classSection:old.classSection,summary:'Student record removed: '+(old.studentName||id),beforeData:old});
        }
        const profiles=(await client.query('SELECT p.student_id AS id,p.start_year AS "academicYearStart",p.admission_year AS "admissionYearStart",p.admission_date::text AS "admissionDate",p.admission_date_precision AS "admissionDatePrecision",p.completed AS "academicCompleted" FROM student_session_profiles p JOIN students s ON s.user_email=p.user_email AND s.id=p.student_id WHERE p.user_email=$1',[user_email])).rows;
        const snapshot=await rosterSnapshot(client,user_email);
        await client.query('COMMIT');
        res.json({ message: "Database saved successfully",sessions:profiles,...snapshot });
    } catch(err) {
        await client.query('ROLLBACK');
        if(err.rosterConflict)return res.status(409).json({error:err.message,rosterConflict:true});
        if(err.transportBillingConflict)return res.status(409).json({error:err.message});
        res.status(studentQuota.isQuotaError(err)?409:err.status||(err.studentValidation?400:500)).json({ error: err.message });
    } finally {
        client.release();
    }
});

// ---------------- DATA MIGRATION ENDPOINT ---------------- //
app.post('/api/migrate', requireAuth, async (req, res) => {
    const email = req.user.email;
    const { students } = req.body;
    if(!email || !students || students.length === 0) return res.json({ message: "No data to migrate" });
    
    if(!Array.isArray(students))return res.status(400).json({error:'Students must be a list.'});
    try{
        for(const student of students){
            if(!student||typeof student!=='object'||Array.isArray(student))throw Error('Every student must be a valid record.');
            if(!school.dobOK(student.dob))throw Error('Enter a valid date of birth, not a future date.');
            const input=academic.admissionInput(student.admissionDate,student.admissionDatePrecision);
            if(!school.birthBeforeAdmission(student.dob,input.date,input.precision))throw Error('Date of birth must be before the actual admission date.');
            for(const record of [student,...Object.values(student.savedResults||{})])if(record.subjectsData){
                const {rows,...grades}=require('./results')(record.subjectsData,record.passingPolicy||{min:record.minMarksVal??33});
                Object.assign(record,grades);
            }
        }
    }catch(e){return res.status(400).json({error:e.message});}
    // Block migration for demo account
    if (email === 'demo@school.com') {
        return res.status(403).json({ error: "Migration is disabled for the Demo account. Please sign up to import your own data." });
    }
    
    try {
        const migrated=await school.transaction(pool,async client=>{
            await client.query('SELECT pg_advisory_xact_lock(hashtext($1))',[email]);
            await platformAccess.assertAdminSession(client,email,req.user.sid);
            const locked=await platform.locks(client,email);if(locked.size)throw platform.lockedError([...locked][0]);
            const previous=new Map((await client.query('SELECT id,"studentName","classSection","fatherName","motherName","resultData" FROM students WHERE user_email=$1',[email])).rows.map(row=>[String(row.id),row]));
            const seen=new Set(), incoming=[];
            for(const s of students){
                const id=String(s.id??crypto.randomUUID());
                if(!id.trim()||id.includes('\0')||seen.has(id))throw Object.assign(Error('Duplicate or invalid student ID in this file.'),{studentValidation:true});
                seen.add(id);
                if(previous.has(id))continue; // migration is replay-safe
                incoming.push({...s,id});
            }
            try{studentValidation.validateRoster([...previous.values(),...incoming],previous);}
            catch(err){throw Object.assign(err,{studentValidation:true});}
            let count=0;
            for (const s of incoming) {
                const { id, user_email: ue, studentName, classSection, fatherName, motherName, address, dob, subjects, resultData: ignoredRaw, academicYearStart, admissionYearStart, admissionDate, admissionDatePrecision, academicCompleted,newAdmission, ...resultData } = s;
                const inserted = await client.query(
                    `INSERT INTO students (id, user_email, "studentName", "classSection", "fatherName", "motherName", address, dob, subjects, "resultData")
                     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)
                     ON CONFLICT (id) DO NOTHING RETURNING id`,
                    [id,email,studentName,classSection,fatherName,motherName,address,dob,JSON.stringify(subjects||[]),JSON.stringify(resultData)]
                );
                if(!inserted.rowCount)throw Object.assign(Error('Student ID already in use. Review the imported file.'),{studentValidation:true});
                await academic.enroll(client,email,id,false,academic.yearForDate(),admissionDate,admissionYearStart,admissionDatePrecision);
                count++;
            }
            await writeAuditEvent(req, {
                category:'import', action:'imported', entityType:'student_migration',
                entityId:email, summary:'Migrated '+count+' student record(s)',
                afterData:{recordsReceived:students.length,recordsCreated:count}
            },client);
            return count;
        });
        res.json({message:'Migration completed',migrated});
    } catch(err) {
        if(err.status)return res.status(err.status).json({error:err.message,code:err.code==='SCHOOL_ACCESS_BLOCKED'?err.code:undefined});
        if(studentQuota.isQuotaError(err))return res.status(409).json({error:err.message});
        if(err.studentValidation)return res.status(err.status||400).json({error:err.message});
        res.status(500).json({error:err.message});
    }
});




/* ---------------- STUDENT FEE LEDGER API ---------------- */
app.get('/api/fee-ledger/class-summary', requireAuth, async (req, res) => {
    const email = req.user.email;
    const current=academic.yearForDate();
    const year=req.query.year==null?null:Number(req.query.year);
    if(year!==null&&(!Number.isInteger(year)||year<1000||year>current))return res.status(400).json({error:'Choose a valid academic year.'});
    try {
        const [result,archivedResult,historyResult] = await Promise.all([pool.query(`
            SELECT s.id AS student_id,s."classSection" AS current_class,p.start_year,p.admission_year,p.completed,p.admission_date::text AS admission_date, jsonb_build_object('feeAmount',s."resultData"::jsonb->'feeAmount','feeDiscount',s."resultData"::jsonb->'feeDiscount')::text AS fee_data,
                (SELECT COALESCE(SUM(y.opening_balance), 0) FROM fee_ledger_years y
                 WHERE y.user_email=s.user_email AND y.student_id=s.id AND ($2::text IS NULL OR left(y.academic_year,4)=$2)) AS opening_balance_total,
                EXISTS(SELECT 1 FROM fee_ledger_years y WHERE y.user_email=s.user_email AND y.student_id=s.id AND ($2::text IS NULL OR left(y.academic_year,4)=$2) AND (y.opening_balance_source='manual' OR y.opening_balance<>0)) AS opening_balance_manual,
                (SELECT COALESCE(SUM(pmt.amount), 0) FROM fee_ledger_payments pmt
                 WHERE pmt.user_email=s.user_email AND pmt.student_id=s.id AND ($2::text IS NULL OR left(pmt.academic_year,4)=$2) AND pmt.payment_component='regular') AS payments_total,
                (SELECT COALESCE(SUM(pmt.amount), 0) FROM fee_ledger_payments pmt WHERE pmt.user_email=s.user_email AND pmt.student_id=s.id AND ($2::text IS NULL OR left(pmt.academic_year,4)=$2) AND pmt.payment_component='late_fee') AS late_payment_total,
                (SELECT MAX(pmt.id) FROM fee_ledger_payments pmt WHERE pmt.user_email=s.user_email AND pmt.student_id=s.id AND ($2::text IS NULL OR left(pmt.academic_year,4)=$2)) AS latest_payment_id,
                (SELECT COALESCE(SUM(md.amount),0) FROM fee_ledger_month_discounts md WHERE md.user_email=s.user_email AND md.student_id=s.id AND ($2::text IS NULL OR left(md.academic_year,4)=$2)) AS discount_total,
                (SELECT COALESCE(json_agg(json_build_object('year',md.academic_year,'month',md.month,'amount',md.amount) ORDER BY
                    left(md.academic_year,4), MOD(md.month::int-COALESCE((SELECT academic_start_month FROM user_settings WHERE email=md.user_email),4)+12,12)),'[]'::json)
                 FROM fee_ledger_month_discounts md WHERE md.user_email=s.user_email AND md.student_id=s.id AND md.amount>0 AND ($2::text IS NULL OR left(md.academic_year,4)=$2)) AS discount_months,
                (EXISTS(SELECT 1 FROM fee_ledger_years y WHERE y.user_email=s.user_email AND y.student_id=s.id AND ($2::text IS NULL OR left(y.academic_year,4)=$2))
                  OR EXISTS(SELECT 1 FROM fee_ledger_payments y WHERE y.user_email=s.user_email AND y.student_id=s.id AND ($2::text IS NULL OR left(y.academic_year,4)=$2))
                  OR EXISTS(SELECT 1 FROM fee_ledger_month_discounts y WHERE y.user_email=s.user_email AND y.student_id=s.id AND ($2::text IS NULL OR left(y.academic_year,4)=$2))) AS has_ledger,
                rf_fee_class(s.user_email,s.id,$3::text||'-'||($3::integer+1)::text,NULLIF(h.class_section,'')) AS historical_class,
                h.start_year IS NOT NULL AS historical_fee_known,h.base_fee,h.admission_fee,h.new_admission,h.legacy_discount,h.admission_prorated
            FROM students s JOIN student_session_profiles p ON p.user_email=s.user_email AND p.student_id=s.id
            LEFT JOIN student_session_history h ON h.user_email=s.user_email AND h.student_id=s.id AND h.start_year=$3
            LEFT JOIN LATERAL (SELECT NULLIF(y.student_snapshot->>'class','') AS class FROM fee_ledger_payments y
              WHERE y.user_email=s.user_email AND y.student_id=s.id AND left(y.academic_year,4)=$2
              AND NULLIF(y.student_snapshot->>'class','') IS NOT NULL ORDER BY y.payment_date DESC,y.id DESC LIMIT 1) receipt ON TRUE
            WHERE s.user_email=$1
            AND ($3::integer IS NULL OR ($3=p.start_year AND NOT p.completed) OR h.start_year IS NOT NULL
              OR ($3<p.start_year AND (EXISTS(SELECT 1 FROM fee_ledger_years y WHERE y.user_email=s.user_email AND y.student_id=s.id AND left(y.academic_year,4)=$2)
                OR EXISTS(SELECT 1 FROM fee_ledger_payments y WHERE y.user_email=s.user_email AND y.student_id=s.id AND left(y.academic_year,4)=$2)
                OR EXISTS(SELECT 1 FROM fee_ledger_month_discounts y WHERE y.user_email=s.user_email AND y.student_id=s.id AND left(y.academic_year,4)=$2))))
        `, [email,year===null?null:String(year),year]),
        // Financial history survives removal from the live roster. Only the
        // student's own school can discover these archived ledger IDs.
        pool.query(`
          WITH ids AS (
            SELECT student_id FROM fee_ledger_years WHERE user_email=$1 AND ($2::text IS NULL OR left(academic_year,4)=$2)
            UNION SELECT student_id FROM fee_ledger_payments WHERE user_email=$1 AND ($2::text IS NULL OR left(academic_year,4)=$2)
            UNION SELECT student_id FROM fee_ledger_month_discounts WHERE user_email=$1 AND ($2::text IS NULL OR left(academic_year,4)=$2)
          )
          SELECT ids.student_id, COALESCE(r.student_snapshot->>'name','Deleted student · '||ids.student_id) AS name,
             COALESCE(rf_fee_class($1,ids.student_id,CASE WHEN $3::integer IS NULL THEN r.academic_year ELSE $3::text||'-'||($3::integer+1)::text END,COALESCE(NULLIF(h.class_section,''),CASE WHEN $2::text IS NULL OR left(r.academic_year,4)=$2 THEN r.student_snapshot->>'class' END)),'') AS class,
             COALESCE(r.student_snapshot->>'admission','') AS admission,
             (SELECT COALESCE(SUM(p.amount),0) FROM fee_ledger_payments p WHERE p.user_email=$1 AND p.student_id=ids.student_id
                 AND ($2::text IS NULL OR left(p.academic_year,4)=$2)) AS payments_total
          FROM ids
          LEFT JOIN LATERAL (SELECT student_snapshot,academic_year FROM fee_ledger_payments p WHERE p.user_email=$1 AND p.student_id=ids.student_id
              AND p.student_snapshot IS NOT NULL ORDER BY (left(p.academic_year,4)=$2) DESC NULLS LAST,p.payment_date DESC,p.id DESC LIMIT 1) r ON TRUE
          LEFT JOIN student_session_history h ON h.user_email=$1 AND h.student_id=ids.student_id AND h.start_year=$3
          WHERE NOT EXISTS(SELECT 1 FROM students s WHERE s.user_email=$1 AND s.id=ids.student_id)
          ORDER BY name,ids.student_id
        `,[email,year===null?null:String(year),year]),
        pool.query(`SELECT start_year FROM student_session_history WHERE user_email=$1
          UNION SELECT left(academic_year,4)::integer FROM fee_ledger_years WHERE user_email=$1
          UNION SELECT left(academic_year,4)::integer FROM fee_ledger_payments WHERE user_email=$1
          UNION SELECT left(academic_year,4)::integer FROM fee_ledger_month_discounts WHERE user_email=$1
          ORDER BY 1 DESC`,[email])]);
        await require('./fee-notices').counts(pool,email,'school',result.rows,year);
        const carry=await require('./fee-session-close').previous(pool,email,year);
        for(const r of result.rows)r.schoolCarry=(carry.get(r.student_id)?.school||0)/100;
        const classLateRules=await require('./regular-late-fee').classData(pool,email,year,result.rows)||[];
        for(const row of result.rows){delete row.fee_data;delete row.admission_date;}
        const archived=archivedResult.rows,history=historyResult.rows.map(x=>x.start_year);
        res.json({students:result.rows,archived,classLateRules,feeMode:calendar.feeMode(year??current),feeModes:calendar.feeModes(),currentYear:current,years:[current,...history.filter(y=>y>=1000&&y<current)]});
    }catch(err){console.error('Fee ledger class summary error:',err);res.status(500).json({error:'Unable to refresh class fee totals.'});}
});

// Minimal, school-scoped roster for recording a receipt in View Report.
app.get('/api/fee-ledger/student-picker', requireAuth, async (req,res)=>{
    try {
        const result=await pool.query(`SELECT s.id,s."studentName" AS name,s."classSection" AS class,
            COALESCE(s."fatherName",'') AS father,COALESCE(s."resultData"::jsonb->>'admitCardNo','') AS admission,
            (COALESCE(s."resultData"::jsonb->>'usesTransport','false')='true' AND NOT COALESCE(p.completed,false)) AS "usesTransport",
            ARRAY(SELECT DISTINCT h.start_year FROM (
                SELECT left(academic_year,4)::integer AS start_year FROM transport_ledger_years WHERE user_email=s.user_email AND student_id=s.id
                UNION SELECT left(academic_year,4)::integer FROM transport_ledger_payments WHERE user_email=s.user_email AND student_id=s.id
                UNION SELECT left(academic_year,4)::integer FROM transport_ledger_month_discounts WHERE user_email=s.user_email AND student_id=s.id
            ) h ORDER BY h.start_year DESC) AS "transportHistoryYears"
            FROM students s LEFT JOIN student_session_profiles p ON p.user_email=s.user_email AND p.student_id=s.id
            WHERE s.user_email=$1 ORDER BY s."classSection",s."studentName",s.id`,[req.user.email]);
        res.set('Cache-Control','no-store').json({students:result.rows});
    } catch(err){console.error('Fee student picker error:',err);res.status(500).json({error:'Unable to load students.'});}
});

// Fetch a single voucher on demand, scoped to the authenticated school and receipt.
for(const [routeName,table] of [['fee-ledger','fee_ledger_payments'],['transport-ledger','transport_ledger_payments']]) {
    app.get('/api/'+routeName+'/:studentId/payments/:paymentId/voucher', requireAuth, async (req,res)=>{
        if(!/^\d+$/.test(req.params.paymentId))return res.status(400).json({error:'Invalid payment ID.'});
        try {
            const result=await pool.query('SELECT voucher_data FROM '+table+' WHERE user_email=$1 AND student_id=$2 AND id=$3',[req.user.email,req.params.studentId,req.params.paymentId]);
            const voucher=result.rows[0]?.voucher_data;
            if(!voucher)return res.status(404).json({error:'Voucher not found.'});
            res.set('Cache-Control','no-store').json({voucher});
        }catch(err){console.error('Voucher fetch error:',err);res.status(500).json({error:'Unable to load voucher.'});}
    });
}
app.get('/api/fee-ledger/:studentId', requireAuth, async (req, res) => {
    const email = req.user.email;
    const studentId = String(req.params.studentId || '');
    try {
        // Screen requests omit large attachment bodies; full exports remain unchanged.
        const voucherField = req.query.compact === '1' ? `voucher_data IS NOT NULL AND voucher_data <> '' AS "hasVoucher"` : 'voucher_data';
        const [owned, years, payments, discounts, profileResult, historiesResult, settingsResult] = await Promise.all([
            pool.query('SELECT id FROM students WHERE id = $1 AND user_email = $2 LIMIT 1', [studentId, email]),
            pool.query('SELECT academic_year, opening_balance, opening_balance_source, created_at FROM fee_ledger_years WHERE user_email = $1 AND student_id = $2 ORDER BY created_at DESC', [email, studentId]),
            pool.query(`SELECT id, student_id, academic_year, payment_date, payment_time, amount, payment_mode, transaction_id, remarks, ${voucherField}, receipt_no, student_snapshot, created_at,payment_component,billing_month,manual_allocations,request_key,receipt_versions->0->'batch' AS original_batch,rf_fee_class(user_email,student_id,academic_year,student_snapshot->>'class') AS resolved_class FROM fee_ledger_payments WHERE user_email = $1 AND student_id = $2 ORDER BY payment_date DESC, payment_time DESC, id DESC`, [email, studentId]),
            pool.query('SELECT academic_year, month, amount, updated_at,approval FROM fee_ledger_month_discounts WHERE user_email = $1 AND student_id = $2 ORDER BY academic_year DESC, month', [email, studentId]),
            pool.query(`SELECT p.*,s."classSection",jsonb_build_object('feeAmount',s."resultData"::jsonb->'feeAmount','feeDiscount',s."resultData"::jsonb->'feeDiscount')::text AS "resultData" FROM student_session_profiles p JOIN students s ON s.user_email=p.user_email AND s.id=p.student_id WHERE p.user_email=$1 AND p.student_id=$2`,[email,studentId]),
            pool.query('SELECT * FROM student_session_history WHERE user_email=$1 AND student_id=$2 ORDER BY start_year DESC',[email,studentId]),
            pool.query(`SELECT jsonb_build_object('fees',payload->'fees','admissionFees',payload->'admissionFees') AS payload FROM school_records WHERE user_email=$1`,[email])
        ]);
        const archived=!owned.rows.length;
        if(archived&&!years.rowCount&&!payments.rowCount&&!discounts.rowCount)return res.status(404).json({error:'Student fee history not found in this account.'});
        const current=school.currentAcademicYear();
        const profile=profileResult.rows[0];
        const histories=historiesResult.rows;
        for(const h of histories){
            let y=years.rows.find(r=>Number(r.academic_year.slice(0,4))===h.start_year);
            if(!y){y={academic_year:academic.yearLabel(h.start_year),opening_balance:0,automatic:true};years.rows.push(y);}
            Object.assign(y,{class_section:h.class_section,base_fee:h.base_fee,admission_fee:h.admission_fee,new_admission:h.new_admission,admission_prorated:h.admission_prorated});
        }
        // Older records may have a receipt or discount without a persisted
        // year. Reconstruct its read-only calendar from existing records.
        for(const p of [...payments.rows,...discounts.rows]){
            let y=years.rows.find(r=>r.academic_year===p.academic_year);
            if(!y){y={academic_year:p.academic_year,opening_balance:0,automatic:true};years.rows.push(y);}
            if(!y.class_section&&p.resolved_class)y.class_section=p.resolved_class;
        }
        // Show the current calendar automatically for every student. Persist it on first use,
        // so viewing a student does not create financial history or block a later backup restore.
        if(profile&&!profile.completed){
            let y=years.rows.find(r=>r.academic_year.slice(0,4)===current.slice(0,4));
            if(!y){y={academic_year:current,opening_balance:0,created_at:null,automatic:true};years.rows.unshift(y);}
            const settings=settingsResult.rows[0]?.payload||{};
            const isNew=profile.admission_year===profile.start_year,sy=Number(current.slice(0,4)),ds=discounts.rows.filter(d=>Number(d.academic_year.slice(0,4))===sy),ps=payments.rows.filter(p=>Number(p.academic_year.slice(0,4))===sy);
            const f=academic.feeForProfile(profile.classSection,JSON.parse(profile.resultData||'{}'),settings,isNew,{year:sy,admissionDate:profile.admission_date,recordedDiscount:ds.reduce((n,d)=>n+Math.round(Number(d.amount)*100),0)/100,hasLedger:ds.length||ps.length||!!y.created_at});
            Object.assign(y,{class_section:profile.classSection,base_fee:f.base,admission_fee:f.admission,new_admission:isNew,admission_prorated:!!f.prorated,admission_proration:f.eligibleMonths!=null?f:null});
        }
        const late=require('./regular-late-fee'),rules=await late.rulesFor(pool,email,studentId);
        for(const y of years.rows){
            const start=Number(y.academic_year.slice(0,4)),h=histories.find(x=>x.start_year===start),d=discounts.rows.filter(x=>Number(x.academic_year.slice(0,4))===start),pays=payments.rows.filter(x=>Number(x.academic_year.slice(0,4))===start);
            const opts=rules.filter(r=>r.start_year===start);
            const admissionDate=profile?.admission_date?new Date(profile.admission_date).toISOString().slice(0,10):null;
            y.admission_date=admissionDate;
            y.admission_date_precision=profile?.admission_date_precision||'day';
            const opening=late.openingAmount(y.opening_balance,y.opening_balance_source==='manual',y.base_fee==null?null:{base:y.base_fee,admission:y.admission_fee});
            y.opening_balance=opening.amount;y.opening_balance_automatic=opening.automatic;if(!opening.automatic)y.admission_proration=null;
            const calc=late.calculate({year:start,base:opening.automatic?y.base_fee:opening.amount,admission:opening.automatic?y.admission_fee:0,admissionFirst:opening.automatic&&!!y.admission_prorated,admissionDate,rules:opts,payments:pays.map(p=>({...p,date:new Date(p.payment_date).toISOString().slice(0,10)})),discounts:d,legacyDiscount:!d.length&&!pays.length&&!y.created_at?(h?.legacy_discount??JSON.parse(profile?.resultData||'{}').feeDiscount):0});
            y.fee_mode=calendar.feeMode(start);y.annual_balance=calc.annual||null;y.late_fee=calc.total;y.late_fee_paid=calc.paid;y.late_fee_due=calc.due;y.late_fee_months=calc.months;y.late_fee_rules=calc.rules;
        }
        const monthly_receipts=require('./receipt-allocations').byYears(years.rows,payments.rows,'school');
        res.json({ notices:await require('./fee-notices').list(pool,email,'school',studentId),years: years.rows, payments: payments.rows, monthly_receipts,cash_groups:require('./payment-history').groups(payments.rows,monthly_receipts,'school'), discounts: discounts.rows,archived });
    } catch (err) {
        console.error('Fee ledger fetch error:', err);
        res.status(500).json({ error: 'Unable to load fee history right now.' });
    }
});

app.post('/api/fee-ledger/:studentId/years', requireAuth, async (req, res) => {
    const email = req.user.email;
    const studentId = String(req.params.studentId || '');
    const academicYear = String(req.body?.academicYear || '').trim();
    if(!school.yearOK(academicYear)) return res.status(400).json({error:'Use consecutive academic years.'});
    const rawBalance=req.body?.openingBalance===undefined?0:req.body.openingBalance;
    const openingBalance = Number(rawBalance);
    if (!school.yearOK(academicYear) || !['number','string'].includes(typeof rawBalance) || !school.money(String(rawBalance).trim()) || !school.money(openingBalance) || openingBalance < 0 || openingBalance > 100000000) {
        return res.status(400).json({ error: 'Enter a valid academic year and opening balance.' });
    }
    try {
        const owned = await pool.query('SELECT id FROM students WHERE id = $1 AND user_email = $2 LIMIT 1', [studentId, email]);
        if (!owned.rows.length) return res.status(404).json({ error: 'Student not found in this account.' });
        const result=await school.transaction(pool,async c=>{
            await c.query('SELECT pg_advisory_xact_lock(hashtext($1))',[email]);
            await academic.ensure(c,email);
            if(!(await c.query('SELECT id FROM students WHERE id=$1 AND user_email=$2 FOR KEY SHARE',[studentId,email])).rowCount) return {rows:[]};
            if((await c.query('SELECT 1 FROM fee_ledger_years WHERE user_email=$1 AND student_id=$2 AND left(academic_year,4)=$3',[email,studentId,academicYear.slice(0,4)])).rowCount) return {rows:[]};
            await school.validateFeeAllocation(c,email,studentId,academicYear);
            const automatic=req.body?.automatic===true;
            if(automatic&&openingBalance!==0)throw Object.assign(Error('An automatic session cannot have a separate manual fee amount.'),{status:400});
            return c.query(`INSERT INTO fee_ledger_years (user_email, student_id, academic_year, opening_balance,opening_balance_source) VALUES ($1,$2,$3,$4,$5) ON CONFLICT DO NOTHING RETURNING academic_year,opening_balance,opening_balance_source,created_at`,[email,studentId,academicYear,openingBalance,automatic?null:'manual']);
        });
        if (!result.rows.length) return res.status(409).json({ error: 'This academic year folder already exists.' });
        res.status(201).json({ year: result.rows[0] });
    } catch (err) {
        if(err.status===400)return res.status(400).json({error:err.message});
        console.error('Fee ledger year create error:', err);
        res.status(500).json({ error: 'Unable to create academic year.' });
    }
});

app.patch('/api/fee-ledger/:studentId/years/:academicYear', requireAuth, async (req, res) => {
    const email = req.user.email;
    const studentId = String(req.params.studentId || '');
    const academicYear = String(req.params.academicYear || '').trim();
    const rawBalance=req.body?.openingBalance;
    const openingBalance = Number(rawBalance);
    if (!school.yearOK(academicYear) || !['number','string'].includes(typeof rawBalance) || !school.money(String(rawBalance).trim()) || !school.money(openingBalance) || openingBalance < 0 || openingBalance > 100000000) return res.status(400).json({ error: 'Enter a valid non-negative opening balance (up to two decimal places).' });
    try {
        const owned = await pool.query('SELECT id FROM students WHERE id = $1 AND user_email = $2 LIMIT 1', [studentId, email]);
        if (!owned.rows.length) return res.status(404).json({ error: 'Student not found in this account.' });

        const updated=await school.transaction(pool,async c=>{
            await c.query('SELECT pg_advisory_xact_lock(hashtext($1))',[email]);
            await academic.ensure(c,email);
            const owned=await c.query('SELECT id FROM students WHERE id=$1 AND user_email=$2 FOR KEY SHARE',[studentId,email]);
            if(!owned.rowCount) return {rows:[]};
            const existing=await c.query('SELECT academic_year,opening_balance FROM fee_ledger_years WHERE user_email=$1 AND student_id=$2 AND left(academic_year,4)=$3',[email,studentId,academicYear.slice(0,4)]);
            if(!existing.rowCount || (openingBalance!==0&&Number(existing.rows[0].opening_balance)!==openingBalance)) await school.validateFeeAllocation(c,email,studentId,academicYear);
            let year=existing.rows[0]?.academic_year;
            if(!year){
                // The ledger shows automatic historical folders even when no
                // financial year row has been saved yet. Materialise those
                // folders on the first edit, not only the current year.
                const start=Number(academicYear.slice(0,4)),current=academic.yearForDate();
                const shown=start===current||start<current&&(await c.query(`SELECT 1 WHERE EXISTS(
                    SELECT 1 FROM student_session_history WHERE user_email=$1 AND student_id=$2 AND start_year=$3::integer
                ) OR EXISTS(SELECT 1 FROM fee_ledger_payments WHERE user_email=$1 AND student_id=$2 AND left(academic_year,4)=($3::integer)::text)
                  OR EXISTS(SELECT 1 FROM fee_ledger_month_discounts WHERE user_email=$1 AND student_id=$2 AND left(academic_year,4)=($3::integer)::text)`,[email,studentId,start])).rowCount>0;
                if(!shown)return {rows:[]};
                year=await school.ensureAcademicYear(c,email,studentId,academicYear);
            }
            return c.query(`UPDATE fee_ledger_years SET opening_balance=$1,opening_balance_source='manual' WHERE user_email=$2 AND student_id=$3 AND academic_year=$4 RETURNING academic_year,opening_balance,opening_balance_source,created_at`,[openingBalance,email,studentId,year]);
        });
        if (!updated.rows.length) return res.status(404).json({ error: 'Academic year folder not found.' });
        res.json({ year: updated.rows[0] });
    } catch (err) {
        if(err.status===400)return res.status(400).json({error:err.message});
        console.error('Fee ledger opening balance update error:', err);
        res.status(500).json({ error: 'Unable to update opening balance.' });
    }
});

// Legacy clients must never reconcile receipts by altering an opening balance.
app.patch('/api/fee-ledger/:studentId/paid-total', requireAuth, (req,res) =>
    res.status(409).json({error:'Fee Paid is calculated from receipts. Edit payment history instead.'}));

app.put('/api/fee-ledger/:studentId/discounts/:academicYear/:month', requireAuth, async (req, res) => {
    const email = req.user.email, studentId = String(req.params.studentId || '');
    const academicYear = decodeURIComponent(String(req.params.academicYear || '')).trim();
    const month = String(req.params.month || ''), rawAmount=req.body?.amount, amount = Number(rawAmount);
    if (!school.yearOK(academicYear) || !['04','05','06','07','08','09','10','11','12','01','02','03'].includes(month) || !['number','string'].includes(typeof rawAmount) || !school.money(String(rawAmount).trim()) || !school.money(amount) || amount < 0 || amount > 100000000)
        return res.status(400).json({ error: 'Enter a valid academic year, month and non-negative discount.' });
    try {
        const owned = await pool.query('SELECT "studentName","classSection" FROM students WHERE id=$1 AND user_email=$2 LIMIT 1',[studentId,email]);
        if (!owned.rows.length) return res.status(404).json({ error: 'Student not found in this account.' });
        const saved=await school.transaction(pool,async c=>{
            await c.query('SELECT pg_advisory_xact_lock(hashtext($1))',[email]);
            await academic.ensure(c,email);
            if(!(await c.query('SELECT id FROM students WHERE id=$1 AND user_email=$2 FOR KEY SHARE',[studentId,email])).rowCount) return {rows:[]};
            const existing=await c.query('SELECT academic_year FROM fee_ledger_years WHERE user_email=$1 AND student_id=$2 AND left(academic_year,4)=$3',[email,studentId,academicYear.slice(0,4)]);
            const prior=existing.rowCount?(await c.query('SELECT amount FROM fee_ledger_month_discounts WHERE user_email=$1 AND student_id=$2 AND academic_year=$3 AND month=$4',[email,studentId,existing.rows[0].academic_year,month])).rows[0]:null;
            const annual=calendar.annual(academicYear);
            if(annual&&month!==calendar.months(Number(academicYear.slice(0,4)))[0].slice(5))throw Object.assign(Error('Set annual discount once for the full session.'),{status:400});
            if(!prior||(amount!==0&&Number(prior.amount)!==amount))await school.validateFeeAllocation(c,email,studentId,academicYear,annual?null:month);
            const year=existing.rows[0]?.academic_year || (academicYear===school.currentAcademicYear() ? await school.ensureAcademicYear(c,email,studentId,academicYear):null);
            if(!year) return {rows:[]};
            if(amount>Number(prior?.amount||0)){
                const balance=await require('./regular-late-fee').studentBalance(c,email,studentId,Number(year.slice(0,4)),undefined,true);
                const other=await c.query('SELECT COALESCE(sum(amount),0) AS total FROM fee_ledger_month_discounts WHERE user_email=$1 AND student_id=$2 AND academic_year=$3 AND month<>$4',[email,studentId,year,month]);
                if(Math.round(amount*100)+Math.round(Number(other.rows[0].total)*100)>balance.eligibleCents)
                    throw Object.assign(Error('Discounts cannot exceed the school opening balance.'),{status:400});
            }
            return c.query(`INSERT INTO fee_ledger_month_discounts (user_email,student_id,academic_year,month,amount,updated_at,approval)
                 VALUES ($1,$2,$3,$4,$5,NOW(),$6) ON CONFLICT (user_email,student_id,academic_year,month)
                 DO UPDATE SET amount=EXCLUDED.amount,updated_at=NOW(),approval=EXCLUDED.approval RETURNING academic_year,month,amount,updated_at,approval`,[email,studentId,year,month,amount,require('./fee-accounts').approval(req.body,email)]);
        });
        if(!saved.rows.length) return res.status(404).json({error:'Academic year not found.'});
        res.json({discount:saved.rows[0]});
    } catch(err) { if(err.status===400)return res.status(400).json({error:err.message}); console.error('Monthly discount save error:',err); res.status(500).json({error:'Unable to save this monthly discount.'}); }
});

app.put('/api/fee-ledger/:studentId/payments/:paymentId/mode', requireAuth, async (req, res) => {
    const email = req.user.email;
    const studentId = String(req.params.studentId || '');
    const paymentId = String(req.params.paymentId || '');
    const paymentMode = String(req.body.paymentMode || '').trim();
    if (/^\d+$/.test(paymentId) === false) return res.status(400).json({ error: 'Invalid payment ID.' });
    if (!['Cash','UPI','PhonePe','Google Pay','Paytm','Bank Transfer','Cheque','Card','Other'].includes(paymentMode)) {
        return res.status(400).json({ error: 'Select a valid payment mode.' });
    }
    try {
        // The exact receipt's school, student and payment identifiers are the
        // authorization boundary, even after the roster entry is deleted.
        const updated = await pool.query(
            'UPDATE fee_ledger_payments SET payment_mode = $1 WHERE id = $2 AND student_id = $3 AND user_email = $4 RETURNING id, academic_year, payment_date, payment_time, amount, payment_mode, transaction_id, remarks, voucher_data, receipt_no, created_at',
            [paymentMode, paymentId, studentId, email]
        );
        if (!updated.rows.length) return res.status(404).json({ error: 'Payment not found in this student account.' });
        res.json({ success: true, payment: updated.rows[0] });
    } catch (err) {
        console.error('Fee payment mode update error:', err);
        res.status(500).json({ error: 'Unable to update payment mode.' });
    }
});

// Keep the web service available so health checks and login can report database failures.
app.listen(PORT, () => {
    console.log(`Server is running on http://localhost:${PORT}`);
    console.log('Database initialization is running; authentication waits for it to finish.');
});
