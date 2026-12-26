const express = require('express');
const { Pool } = require('pg');
const cors = require('cors');
const bcrypt = require('bcrypt');
const nodemailer = require('nodemailer');
const path = require('path');
const crypto = require('crypto');
const dns = require('dns');
// Prefer IPv4 because some hosting environments cannot route Gmail's IPv6 SMTP endpoints.
if (typeof dns.setDefaultResultOrder === 'function') dns.setDefaultResultOrder('ipv4first');
require('dotenv').config();

const app = express();
const PORT = process.env.PORT || 8080;

app.use(cors());
app.use(express.json({ limit: '50mb' }));
// Serve static frontend files
app.use(express.static(__dirname, {
    setHeaders: (res, filePath) => {
        res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, proxy-revalidate');
        res.setHeader('Pragma', 'no-cache');
        res.setHeader('Expires', '0');
    }
}));

// Initialize Neon PostgreSQL Connection Pool
const pool = new Pool({
    connectionString: process.env.DATABASE_URL,
    ssl: { rejectUnauthorized: false }
});

// Initialize Database Tables
async function initDb() {
    try {
        await pool.query(`
            CREATE TABLE IF NOT EXISTS users (
                id SERIAL PRIMARY KEY,
                email TEXT UNIQUE NOT NULL,
                password_hash TEXT NOT NULL
            )
        `);
        
        await pool.query(`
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
        await pool.query(`
            DO $$ BEGIN
                ALTER TABLE students ADD COLUMN IF NOT EXISTS "resultData" TEXT;
            EXCEPTION WHEN duplicate_column THEN NULL;
            END $$;
        `);

        // Student fee ledger: academic-year folders and immutable individual payment entries.
        await pool.query(`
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
        await pool.query(`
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
        await pool.query(`
            CREATE TABLE IF NOT EXISTS fee_ledger_month_discounts (
                id BIGSERIAL PRIMARY KEY, user_email TEXT NOT NULL, student_id TEXT NOT NULL,
                academic_year TEXT NOT NULL,
                month TEXT NOT NULL CHECK (month IN ('04','05','06','07','08','09','10','11','12','01','02','03')),
                amount NUMERIC(12,2) NOT NULL DEFAULT 0 CHECK (amount >= 0),
                updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
                UNIQUE (user_email, student_id, academic_year, month)
            )
        `);
        await pool.query(`
            CREATE TABLE IF NOT EXISTS audit_events (
                id BIGSERIAL PRIMARY KEY, user_email TEXT NOT NULL, actor_email TEXT NOT NULL,
                category TEXT NOT NULL, action TEXT NOT NULL, entity_type TEXT NOT NULL,
                entity_id TEXT, student_id TEXT, student_name TEXT, class_section TEXT,
                summary TEXT NOT NULL, before_data JSONB, after_data JSONB,
                created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
            )
        `);
        await pool.query(`CREATE INDEX IF NOT EXISTS idx_audit_events_account_created ON audit_events (user_email, created_at DESC)`);
        await pool.query(`CREATE INDEX IF NOT EXISTS idx_audit_events_student ON audit_events (user_email, student_id, created_at DESC)`);

        // Automatic DB audit: every row-level insert/update/delete is recorded.
        await pool.query(`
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
              o := CASE WHEN o IS NULL THEN NULL ELSE (o-'logo_img'-'watermark_img'-'principal_sig_img') || jsonb_build_object('has_logo',COALESCE((o->>'logo_img')<>'',false),'has_watermark',COALESCE((o->>'watermark_img')<>'',false),'has_principal_signature',COALESCE((o->>'principal_sig_img')<>'',false)) END;
              n := CASE WHEN n IS NULL THEN NULL ELSE (n-'logo_img'-'watermark_img'-'principal_sig_img') || jsonb_build_object('has_logo',COALESCE((n->>'logo_img')<>'',false),'has_watermark',COALESCE((n->>'watermark_img')<>'',false),'has_principal_signature',COALESCE((n->>'principal_sig_img')<>'',false)) END;
            ELSIF TG_TABLE_NAME = 'students' THEN
              owner_email := COALESCE(r->>'user_email',''); sid := r->>'id'; sname := r->>'studentName'; sclass := r->>'classSection';
              cat := 'student'; ent := 'student'; eid := sid; summary_text := 'Student record changed: '||COALESCE(sname,sid,'');
            ELSE
              owner_email := COALESCE(r->>'user_email',''); sid := r->>'student_id'; eid := COALESCE(r->>'id',r->>'academic_year');
              IF TG_TABLE_NAME = 'fee_ledger_payments' THEN
                cat := 'fee'; ent := 'payment';
                o := CASE WHEN o IS NULL THEN NULL ELSE o-'voucher_data' END;
                n := CASE WHEN n IS NULL THEN NULL ELSE n-'voucher_data' END;
                summary_text := 'Fee payment ₹'||COALESCE(r->>'amount','0')||' ('||COALESCE(r->>'payment_mode','')||')';
              ELSIF TG_TABLE_NAME = 'fee_ledger_years' THEN
                cat := 'fee'; ent := 'opening_balance';
                summary_text := 'Opening balance ₹'||COALESCE(r->>'opening_balance','0')||' · '||COALESCE(r->>'academic_year','');
              ELSE
                cat := 'fee'; ent := 'monthly_discount'; eid := COALESCE(r->>'academic_year','')||'-'||COALESCE(r->>'month','');
                summary_text := 'Monthly discount ₹'||COALESCE(r->>'amount','0')||' · '||COALESCE(r->>'academic_year','')||' · '||COALESCE(r->>'month','');
              END IF;
              IF sid IS NOT NULL THEN
                SELECT "studentName","classSection" INTO sname,sclass FROM students WHERE id=sid AND user_email=owner_email LIMIT 1;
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
        await pool.query(`
          CREATE OR REPLACE FUNCTION rf_prevent_audit_mutation() RETURNS trigger AS $$
          BEGIN IF TG_OP = 'DELETE' AND current_setting('app.audit_clear', true) = 'on' THEN RETURN OLD; END IF; RAISE EXCEPTION 'Audit history is append-only and cannot be edited or deleted'; END;
          $$ LANGUAGE plpgsql
        `);
        await pool.query('DROP TRIGGER IF EXISTS rf_audit_events_append_only ON audit_events');
        await pool.query('CREATE TRIGGER rf_audit_events_append_only BEFORE UPDATE OR DELETE ON audit_events FOR EACH ROW EXECUTE FUNCTION rf_prevent_audit_mutation()');
        for (const table of ['users','students','user_settings','fee_ledger_years','fee_ledger_payments','fee_ledger_month_discounts']) {
          await pool.query('DROP TRIGGER IF EXISTS rf_auto_audit_change ON '+table);
          await pool.query('CREATE TRIGGER rf_auto_audit_change AFTER INSERT OR UPDATE OR DELETE ON '+table+' FOR EACH ROW EXECUTE FUNCTION rf_capture_audit_change()');
        }

        await pool.query(`CREATE INDEX IF NOT EXISTS idx_fee_ledger_payments_student_year ON fee_ledger_payments (user_email, student_id, academic_year, payment_date, payment_time)`);

        // Create user_settings table
        await pool.query(`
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
        await pool.query(`
            DO $$ BEGIN
                ALTER TABLE user_settings ADD COLUMN IF NOT EXISTS principal_sig_img TEXT;
            EXCEPTION WHEN duplicate_column THEN NULL;
            END $$;
        `);
        
        console.log('✅ Database tables initialized successfully');

        // Seed demo account unconditionally (create or update password to 'demo')
        const demoEmail = 'demo@school.com';
        const demoHash = await bcrypt.hash('demo', 10);
        
        await pool.query(
            `INSERT INTO users (email, password_hash) 
             VALUES ($1, $2)
             ON CONFLICT (email) DO UPDATE SET password_hash = $2`,
            [demoEmail, demoHash]
        );
        console.log('✅ Demo account user created/updated with password "demo"');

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

        // Clear any old/custom demo students that are not the official ones
        await pool.query(
            `DELETE FROM students WHERE user_email = $1 AND id NOT LIKE 'demo-student-%'`,
            [demoEmail]
        );

        for (const s of dummyStudents) {
            await pool.query(
                `INSERT INTO students (id, user_email, "studentName", "classSection", "fatherName", "motherName", address, dob, subjects, "resultData") 
                 VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)
                 ON CONFLICT (id) DO NOTHING`,
                [s.id, demoEmail, s.studentName, s.classSection, s.fatherName, s.motherName, s.address, s.dob, s.subjects, s.resultData]
            );
        }
        console.log('✅ Demo account check and seeding completed');

        // One-time data repair: fix Term I exams (TA-I / TA-IST / TARM-IST / TARN-IST / TERM-IST)
        // that were mistakenly saved with termName = "TERM II" so they are permanently "Term - 1".
        try {
            const fixedRows = await pool.query(`
                UPDATE students
                SET "resultData" = jsonb_set(
                    "resultData"::jsonb,
                    '{termName}',
                    '"Term - 1"'::jsonb,
                    true
                )::text
                WHERE user_email != 'demo@school.com'
                  AND "resultData" IS NOT NULL
                  AND "resultData" LIKE '{%'
                  AND UPPER(COALESCE("resultData"::jsonb->>'termName', '')) IN ('TERM II', 'TERM 2', 'TERM-2', '2ND TERM')
                  AND BTRIM(REGEXP_REPLACE(UPPER(COALESCE("resultData"::jsonb->>'examName', '')), '[.\\-_\\/\\s]+', ' ', 'g'))
                      ~ '^(TA|TARM|TARN|TERM) (I|IST|1ST) EXAM( MARKS STATEMENT)?$'
            `);
            if (fixedRows.rowCount > 0) {
                console.log(`✅ Fixed ${fixedRows.rowCount} mis-tagged Term I student result(s) to "Term - 1"`);
            }
        } catch (fixErr) {
            console.error('⚠️ Non-fatal termName repair warning:', fixErr.message);
        }
    } catch (err) {
        console.error('❌ Database initialization error:', err);
        // Do not silently continue: authentication depends on these tables and demo seeding.
        throw err;
    }
}

const dbReady = initDb();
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

// Configure Email Transporter from Render environment variables.
const smtpOptions = {
    // Use explicit Gmail SMTP settings instead of Nodemailer's Gmail service
    // defaults (which may select port 465 / IPv6 on some hosts).
    host: process.env.SMTP_HOST || 'smtp.gmail.com',
    port: Number(process.env.SMTP_PORT || 587),
    secure: String(process.env.SMTP_SECURE || 'false').toLowerCase() === 'true',
    auth: {
        user: process.env.SMTP_USER,
        pass: String(process.env.SMTP_PASS || '').replace(/\\s+/g, '')
    }
};
async function createPasswordResetTransporter() {
    // Nodemailer performs its own A/AAAA DNS resolution, so Node's
    // setDefaultResultOrder() does not reliably prevent IPv6 selection.
    // Resolve an IPv4 address explicitly and retain the SMTP hostname for TLS SNI.
    const smtpHost = smtpOptions.host;
    const ipv4Addresses = await dns.promises.resolve4(smtpHost);
    if (!ipv4Addresses || !ipv4Addresses.length) {
        throw new Error('No IPv4 address found for SMTP host');
    }

    return nodemailer.createTransport({
        ...smtpOptions,
        host: ipv4Addresses[0],
        tls: { servername: smtpHost },
        // Fail fast instead of leaving password-reset requests pending indefinitely.
        connectionTimeout: 15000,
        greetingTimeout: 10000,
        socketTimeout: 20000,
        dnsTimeout: 10000
    });
}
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

function createAuthToken(email) {
    const payload = Buffer.from(JSON.stringify({
        email,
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


require('./report-api')(app, { pool, dbReady, requireAuth, writeAuditEvent });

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

app.delete('/api/audit-events', requireAuth, async (req, res) => {
    const client = await pool.connect();
    try {
        await client.query('BEGIN');
        await client.query("SELECT set_config('app.audit_clear', 'on', true)");
        const result = await client.query('DELETE FROM audit_events WHERE user_email = $1', [req.user.email]);
        await client.query('COMMIT');
        res.json({ success: true, deleted: result.rowCount || 0 });
    } catch (err) {
        await client.query('ROLLBACK').catch(() => {});
        console.error('Audit history clear error:', err);
        res.status(500).json({ error: 'Unable to clear activity history.' });
    } finally {
        client.release();
    }
});

app.get('/api/audit-events', requireAuth, async (req, res) => {
    const limit = Math.min(1000, Math.max(1, Number(req.query.limit) || 500));
    const offset = Math.max(0, Math.min(10000000, Number(req.query.offset) || 0));
    const category = String(req.query.category || '').trim();
    const classSection = String(req.query.classSection || '').trim();
    const studentId = String(req.query.studentId || '').trim();
    try {
        const [result, count] = await Promise.all([
            pool.query(
                `SELECT id, category, action, entity_type, entity_id, student_id, student_name,
                        class_section, summary, before_data, after_data, actor_email, created_at
                 FROM audit_events
                 WHERE user_email = $1 AND ($2 = '' OR category = $2)
                   AND ($3 = '' OR class_section = $3) AND ($4 = '' OR student_id = $4)
                 ORDER BY created_at DESC, id DESC LIMIT $5 OFFSET $6`,
                [req.user.email, category, classSection, studentId, limit, offset]
            ),
            pool.query(
                `SELECT COUNT(*)::int AS total FROM audit_events
                 WHERE user_email = $1 AND ($2 = '' OR category = $2)
                   AND ($3 = '' OR class_section = $3) AND ($4 = '' OR student_id = $4)`,
                [req.user.email, category, classSection, studentId]
            )
        ]);
        res.json({ events: result.rows, total: count.rows[0]?.total || 0, limit, offset });
    } catch (err) {
        console.error('Audit history fetch error:', err);
        res.status(500).json({ error: 'Unable to load activity history.' });
    }
});

function requireAuth(req, res, next) {
    const header = req.headers.authorization || '';
    const token = header.startsWith('Bearer ') ? header.slice(7) : '';
    const parts = token.split('.');
    if (parts.length !== 2) return res.status(401).json({ error: 'Session expired. Please log in again.' });

    const expected = crypto.createHmac('sha256', AUTH_TOKEN_SECRET).update(parts[0]).digest();
    let supplied;
    try { supplied = Buffer.from(parts[1], 'base64url'); } catch (_) {
        return res.status(401).json({ error: 'Invalid session. Please log in again.' });
    }
    if (supplied.length !== expected.length || !crypto.timingSafeEqual(supplied, expected)) {
        return res.status(401).json({ error: 'Invalid session. Please log in again.' });
    }

    try {
        const payload = JSON.parse(Buffer.from(parts[0], 'base64url').toString('utf8'));
        if (!payload.email || !payload.exp || payload.exp <= Math.floor(Date.now() / 1000)) {
            return res.status(401).json({ error: 'Session expired. Please log in again.' });
        }
        req.user = { email: String(payload.email).toLowerCase() };
        next();
    } catch (_) {
        return res.status(401).json({ error: 'Invalid session. Please log in again.' });
    }
}

// ---------------- AUTHENTICATION ENDPOINTS ---------------- //

app.post('/api/auth/signup', async (req, res) => {
    try {
        await dbReady;
    } catch (err) {
        console.error('Signup database initialization error:', err);
        return res.status(503).json({ error: 'Database is temporarily unavailable. Please try again later.' });
    }
    const { email, pass, inviteCode } = req.body;
    if (!email || !pass || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return res.status(400).json({ error: "A valid email and password are required." });
    if (pass.length < 8) return res.status(400).json({ error: "Password must be at least 8 characters long." });
    
    // Check invite code
    const requiredCode = process.env.SIGNUP_CODE;
    if (!requiredCode || inviteCode !== requiredCode) {
        return res.status(403).json({ error: "Invalid Invite/Access Code! You cannot create an account directly. Please use the Demo account or contact the admin for a valid code." });
    }
    
    try {
        const hash = await bcrypt.hash(pass, 10);
        await pool.query(
            `INSERT INTO users (email, password_hash) VALUES ($1, $2)`,
            [email, hash]
        );
        res.json({ message: "Signup successful" });
    } catch(err) {
        if (err.code === '23505') { // PostgreSQL unique violation
            return res.status(400).json({ error: "Email already exists" });
        }
        res.status(500).json({ error: err.message });
    }
});

app.post('/api/auth/login', async (req, res) => {
    const email = String(req.body?.email || '').trim().toLowerCase();
    const pass = typeof req.body?.pass === 'string' ? req.body.pass : '';

    if (!email || !pass) {
        return res.status(400).json({ error: "Please enter both email and password." });
    }

    try {
        // Wait for first-start database setup and demo-account seeding to finish.
        await dbReady;
        const result = await pool.query(
            `SELECT * FROM users WHERE LOWER(BTRIM(email)) = $1 LIMIT 1`,
            [email]
        );
        const user = result.rows[0];

        if (!user) return res.status(401).json({ error: "Invalid email or password" });

        const match = await bcrypt.compare(pass, user.password_hash);
        if (!match) return res.status(401).json({ error: "Invalid email or password" });

        res.json({
            message: "Login successful",
            email: String(user.email).trim().toLowerCase(),
            token: createAuthToken(String(user.email).trim().toLowerCase())
        });
    } catch (err) {
        console.error("Login error:", err);
        res.status(503).json({ error: "Login service is temporarily unavailable. Please try again in a moment." });
    }
});

app.post('/api/auth/forgot-password', async (req, res) => {
    const email = String(req.body?.email || '').trim().toLowerCase();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
        return res.status(400).json({ error: 'Please enter a valid registered email address.' });
    }

    try {
        await dbReady;
        if (!passwordResetEmailConfigured) {
            console.error('Password reset email is not configured. Set RESEND_API_KEY in Render.');
            return res.status(503).json({ error: 'Password reset email service is not configured yet. Please contact the administrator.' });
        }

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
        await pool.query('DELETE FROM password_resets WHERE LOWER(email) = LOWER($1)', [accountEmail]);
        await pool.query(
            'INSERT INTO password_resets (email, token, expires_at) VALUES ($1, $2, $3)',
            [accountEmail, tokenHash, expiresAt]
        );

        const configuredBase = String(process.env.APP_BASE_URL || process.env.RENDER_EXTERNAL_URL || '').trim().replace(/\/$/, '');
        const baseUrl = configuredBase || `${req.protocol}://${req.get('host')}`;
        const resetLink = `${baseUrl}/reset-password.html?token=${encodeURIComponent(rawToken)}`;
        const fromAddress = process.env.RESEND_FROM_EMAIL || 'onboarding@resend.dev';

        try {
            await sendPasswordResetEmail({
                from: fromAddress,
                to: accountEmail,
                subject: 'Result Forge - Password Reset',
                text: `You requested a Result Forge password reset. Open this link within 1 hour to set a new password: ${resetLink}\n\nIf you did not request this, ignore this email.`,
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
app.post('/api/auth/reset-password', async (req, res) => {
    let { token, newPassword } = req.body;

    // Accept either the raw token or the complete reset URL pasted into the form.
    token = String(token || '').trim();
    if (token.includes('://')) {
        try { token = new URL(token).searchParams.get('token') || ''; } catch (_) {}
    }
    token = token.trim();

    if (!token || !newPassword) {
        return res.status(400).json({ error: "Reset token and new password are both required." });
    }

    if (newPassword.length < 8) {
        return res.status(400).json({ error: "Password must be at least 8 characters long." });
    }

    try {
        // Ensure the reset-token table exists even after a fresh deployment.
        await pool.query(`
            CREATE TABLE IF NOT EXISTS password_resets (
                id SERIAL PRIMARY KEY,
                email TEXT NOT NULL,
                token TEXT NOT NULL,
                expires_at TIMESTAMP NOT NULL,
                used BOOLEAN DEFAULT FALSE
            )
        `);

        // Find a matching, unused, unexpired token.
        const tokenHash = crypto.createHash('sha256').update(token).digest('hex');
        const result = await pool.query(
            `SELECT * FROM password_resets WHERE token = $1 AND used = FALSE AND expires_at > NOW() ORDER BY id DESC LIMIT 1`,
            [tokenHash]
        );
        
        const resetRecord = result.rows[0];
        
        if (!resetRecord) {
            return res.status(400).json({ error: "This link has expired or has already been used. Please request a new password reset." });
        }
        
        // Hash new password
        const hash = await bcrypt.hash(newPassword, 10);
        
        // Update the existing account password; do not create or alter other accounts.
        const updateResult = await pool.query(
            `UPDATE users SET password_hash = $1 WHERE LOWER(email) = LOWER($2)`,
            [hash, resetRecord.email]
        );
        if (updateResult.rowCount !== 1) {
            return res.status(404).json({ error: "The account for this reset token no longer exists." });
        }

        // Consume this token only after the password update succeeds.
        await pool.query(`UPDATE password_resets SET used = TRUE WHERE id = $1`, [resetRecord.id]);
        
        res.json({ message: "Password changed successfully! You can now log in with your new password." });
    } catch(err) {
        console.error("Reset password error:", err);
        res.status(500).json({ error: err.message });
    }
});



// ---------------- USER SETTINGS ENDPOINTS ---------------- //

app.get('/api/settings', requireAuth, async (req, res) => {
    const email = req.user.email;
    if(!email) return res.status(400).json({ error: "Email required" });
    
    try {
        const result = await pool.query(
            `SELECT * FROM user_settings WHERE email = $1`,
            [email]
        );
        if (result.rows.length === 0) {
            return res.json({});
        }
        res.json(result.rows[0]);
    } catch(err) {
        res.status(500).json({ error: err.message });
    }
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
        const previousResult = await pool.query(
            `SELECT school_name, school_tagline, school_affiliation, school_board,
                    result_theme, remove_logo_bg, logo_settings,
                    (logo_img IS NOT NULL AND logo_img <> '') AS has_logo,
                    (watermark_img IS NOT NULL AND watermark_img <> '') AS has_watermark,
                    (principal_sig_img IS NOT NULL AND principal_sig_img <> '') AS has_principal_signature
             FROM user_settings WHERE email = $1`,
            [email]
        );
        const previous = previousResult.rows[0] || null;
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
        ;
        res.json({ message: "Settings saved successfully" });
    } catch(err) {
        res.status(500).json({ error: err.message });
    }
});



// ---------------- STUDENTS ENDPOINTS ---------------- //


async function deduplicateStudentsForAccount(userEmail) {
    const client = await pool.connect();
    try {
        await client.query('BEGIN');
        const locked = await client.query('SELECT * FROM students WHERE user_email = $1 ORDER BY id FOR UPDATE', [userEmail]);
        const normalize = value => String(value || '').trim().replace(/\\s+/g, ' ').toLocaleLowerCase();
        const groups = new Map();
        for (const row of locked.rows) {
            const fields = [row.studentName, row.classSection, row.fatherName, row.motherName].map(normalize);
            if (fields.some(value => !value)) continue;
            const key = JSON.stringify(fields);
            if (!groups.has(key)) groups.set(key, []);
            groups.get(key).push(row);
        }
        let removed = 0;
        for (const group of groups.values()) {
            if (group.length < 2) continue;
            const completeness = row => [row.studentName,row.classSection,row.fatherName,row.motherName,row.dob,row.address,row.subjects,row.resultData].filter(v => String(v || '').trim()).length * 1000 + String(row.resultData || '').length;
            group.sort((a,b) => completeness(b)-completeness(a) || String(a.id).localeCompare(String(b.id)));
            const keeper = group[0];
            const duplicates = group.slice(1);
            let resultData = {};
            try { resultData = keeper.resultData ? JSON.parse(keeper.resultData) : {}; } catch (_) {}
            let subjects = [];
            try { subjects = JSON.parse(keeper.subjects || '[]'); } catch (_) {}
            let address = keeper.address || '';
            let dob = keeper.dob || '';
            for (const duplicate of duplicates) {
                let extra = {};
                try { extra = duplicate.resultData ? JSON.parse(duplicate.resultData) : {}; } catch (_) {}
                for (const [key,value] of Object.entries(extra)) if (resultData[key] == null || resultData[key] === '') resultData[key] = value;
                try { const list = JSON.parse(duplicate.subjects || '[]'); if (Array.isArray(list)) subjects = [...new Set([...subjects,...list])]; } catch (_) {}
                if (!address) address = duplicate.address || '';
                if (!dob) dob = duplicate.dob || '';
                await client.query(
                    `INSERT INTO fee_ledger_years (user_email, student_id, academic_year, opening_balance)
                     SELECT user_email, $1, academic_year, opening_balance FROM fee_ledger_years
                     WHERE user_email=$2 AND student_id=$3
                     ON CONFLICT (user_email,student_id,academic_year)
                     DO UPDATE SET opening_balance=GREATEST(fee_ledger_years.opening_balance,EXCLUDED.opening_balance)`,
                    [keeper.id,userEmail,duplicate.id]
                );
                await client.query('DELETE FROM fee_ledger_years WHERE user_email=$1 AND student_id=$2',[userEmail,duplicate.id]);
                await client.query('UPDATE fee_ledger_payments SET student_id=$1 WHERE user_email=$2 AND student_id=$3',[keeper.id,userEmail,duplicate.id]);
                await client.query(
                    `INSERT INTO fee_ledger_month_discounts (user_email,student_id,academic_year,month,amount,updated_at)
                     SELECT user_email,$1,academic_year,month,amount,updated_at FROM fee_ledger_month_discounts
                     WHERE user_email=$2 AND student_id=$3
                     ON CONFLICT (user_email,student_id,academic_year,month)
                     DO UPDATE SET amount=GREATEST(fee_ledger_month_discounts.amount,EXCLUDED.amount),
                                   updated_at=GREATEST(fee_ledger_month_discounts.updated_at,EXCLUDED.updated_at)`,
                    [keeper.id,userEmail,duplicate.id]
                );
                await client.query('DELETE FROM fee_ledger_month_discounts WHERE user_email=$1 AND student_id=$2',[userEmail,duplicate.id]);
                await client.query('DELETE FROM students WHERE id=$1 AND user_email=$2',[duplicate.id,userEmail]);
                removed++;
            }
            await client.query(
                `UPDATE students SET address=$1,dob=$2,subjects=$3,"resultData"=$4 WHERE id=$5 AND user_email=$6`,
                [address,dob,JSON.stringify(subjects),JSON.stringify(resultData),keeper.id,userEmail]
            );
        }
        await client.query('COMMIT');
        return removed;
    } catch (error) {
        await client.query('ROLLBACK').catch(() => {});
        throw error;
    } finally { client.release(); }
}

app.get('/api/students', requireAuth, async (req, res) => {
    const user_email = req.user.email;
    if(!user_email) return res.status(400).json({ error: "Email required" });
    
    try {
        await deduplicateStudentsForAccount(user_email);
        let result = await pool.query(
            `SELECT * FROM students WHERE user_email = $1`,
            [user_email]
        );
        
        // Self-healing: If demo account has 0 students, seed/restore the 10 demo students automatically
        if (user_email === 'demo@school.com' && result.rows.length === 0) {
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

            for (const s of dummyStudents) {
                await pool.query(
                    `INSERT INTO students (id, user_email, "studentName", "classSection", "fatherName", "motherName", address, dob, subjects, "resultData") 
                     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)
                     ON CONFLICT (id) DO NOTHING`,
                    [s.id, user_email, s.studentName, s.classSection, s.fatherName, s.motherName, s.address, s.dob, s.subjects, s.resultData]
                );
            }

            // Re-fetch
            result = await pool.query(
                `SELECT * FROM students WHERE user_email = $1`,
                [user_email]
            );
        }

        const students = result.rows.map(r => {
            const parsedResultData = r.resultData ? JSON.parse(r.resultData) : {};
            return {
                ...r,
                subjects: JSON.parse(r.subjects || '[]'),
                ...parsedResultData
            };
        });
        res.json(students);
    } catch(err) {
        res.status(500).json({ error: err.message });
    }
});

// Demo account reset on logout - clears all demo students
app.post('/api/demo/reset', requireAuth, async (req, res) => {
    if (req.user.email !== 'demo@school.com') return res.status(403).json({ error: 'Forbidden.' });
    try {
        const previous = await pool.query(`SELECT id, "studentName", "classSection" FROM students WHERE user_email = 'demo@school.com'`);
        await pool.query(`DELETE FROM students WHERE user_email = 'demo@school.com'`);
        await writeAuditEvent(req, {
            category:'student', action:'reset', entityType:'demo_account',
            entityId:'demo@school.com', summary:'Demo account student data reset ('+previous.rows.length+' student records removed)',
            beforeData:{students:previous.rows}
        });
        res.json({ message: 'Demo account reset successfully' });
    } catch(err) {
        res.status(500).json({ error: err.message });
    }
});

// Update only editable student identity/details; preserve saved marks and result data.
app.patch('/api/students/:id', requireAuth, async (req, res) => {
    const user_email = req.user.email;
    const studentId = req.params.id;
    const { studentName, classSection, fatherName, motherName, dob, panId } = req.body || {};

    if (!studentName || !classSection) {
        return res.status(400).json({ error: "Student name and class are required." });
    }
    if (user_email === 'demo@school.com') {
        return res.status(403).json({ error: "Editing students is not available in the Demo account." });
    }

    try {
        const beforeResult = await pool.query('SELECT * FROM students WHERE id = $1 AND user_email = $2', [studentId, user_email]);
        const result = await pool.query(
            `UPDATE students
             SET "studentName" = $1,
                 "classSection" = $2,
                 "fatherName" = $3,
                 "motherName" = $4,
                 dob = $5,
                 "resultData" = COALESCE("resultData"::jsonb, '{}'::jsonb) || jsonb_build_object('panId', $6::text, 'studentPen', $6::text)
             WHERE id = $7 AND user_email = $8
             RETURNING id`,
            [studentName.trim(), classSection, (fatherName || '').trim(), (motherName || '').trim(), dob || '', (panId || '').trim().toUpperCase(), studentId, user_email]
        );

        if (result.rowCount === 0) {
            return res.status(404).json({ error: "Student not found in this account." });
        }
        const before = beforeResult.rows[0] || {};
        ;
        return res.json({ message: "Student details updated successfully.", id: result.rows[0].id });
    } catch (err) {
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
        const previous = await pool.query('SELECT * FROM students WHERE id = $1 AND user_email = $2', [studentId, user_email]);
        const result = await pool.query(
            'DELETE FROM students WHERE id = $1 AND user_email = $2 RETURNING id',
            [studentId, user_email]
        );

        if (result.rowCount === 0) {
            return res.status(404).json({ error: "Student not found in this account. Please refresh the database and try again." });
        }

        const old = previous.rows[0] || {};
        ;
        return res.json({ message: "Student deleted successfully.", id: result.rows[0].id });
    } catch (err) {
        console.error("Student deletion error:", err);
        return res.status(500).json({ error: "Unable to delete student right now. Please try again." });
    }
});

app.post('/api/students', requireAuth, async (req, res) => {
    const user_email = req.user.email;
    const { students } = req.body;
    if(!user_email || !students) return res.status(400).json({ error: "Email and students data required" });
    
    // Validate demo account limits
    if (user_email === 'demo@school.com') {
        // Check current count in DB
        const existing = await pool.query(`SELECT COUNT(*) FROM students WHERE user_email = $1`, [user_email]);
        const currentCount = parseInt(existing.rows[0].count);
        
        // Block delete: if incoming list is smaller than current count = someone is trying to delete
        if (students.length < currentCount) {
            return res.status(400).json({ error: "🚫 Deleting students is not allowed in the Demo account. Please Sign Up to create your own account with full control!" });
        }
        
        // Block add if already at 10
        if (currentCount >= 10) {
            return res.status(400).json({ error: "🚫 Demo account has reached the 10 student limit! Please Sign Up for unlimited students." });
        }
        
        // Block adding more than 10
        if (students.length > 10) {
            return res.status(400).json({ error: "🚫 Demo account allows a maximum of 10 students only. Please Sign Up for unlimited students." });
        }
    }
    
    const client = await pool.connect();
    try {
        await client.query('BEGIN');
        await client.query("SET LOCAL app.audit_suppress = 'on'");
        const oldRowsResult = await client.query('SELECT * FROM students WHERE user_email = $1 FOR UPDATE', [user_email]);
        const oldStudents = new Map(oldRowsResult.rows.map(r => [String(r.id), r]));
        
        // Delete existing students for this user
        await client.query(`DELETE FROM students WHERE user_email = $1`, [user_email]);
        
        // Prepare all student rows and insert them in one PostgreSQL round-trip.
        // This is substantially faster than awaiting one INSERT per student.
        const rows = students.map(s => {
            const {
                id, user_email: ignoredEmail, studentName, classSection,
                fatherName, motherName, address, dob, subjects, ...resultData
            } = s;
            return {
                id: String(id || crypto.randomUUID()),
                studentName: studentName || '',
                classSection: classSection || '',
                fatherName: fatherName || '',
                motherName: motherName || '',
                address: address || '',
                dob: dob || '',
                subjects: JSON.stringify(subjects || []),
                resultData: JSON.stringify(resultData)
            };
        });

        if (rows.length) {
            await client.query(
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
                )`,
                [JSON.stringify(rows), user_email]
            );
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
            const current = { studentName:row.studentName, classSection:row.classSection, fatherName:row.fatherName, motherName:row.motherName, dob:row.dob, address:row.address, subjects:row.subjects, resultData:row.resultData };
            if (!old) {
                await auditInsert({category:'student',action:'added',entityType:'student',studentId:row.id,studentName:row.studentName,classSection:row.classSection,summary:'New student added: '+(row.studentName||row.id),afterData:current});
                continue;
            }
            const oldResult = (()=>{try{return JSON.parse(old.resultData||'{}')}catch(_){return {}}})();
            const newResult = (()=>{try{return JSON.parse(row.resultData||'{}')}catch(_){return {}}})();
            const oldStudent = {studentName:old.studentName,classSection:old.classSection,fatherName:old.fatherName,motherName:old.motherName,dob:old.dob,address:old.address,subjects:old.subjects};
            const newStudent = {studentName:row.studentName,classSection:row.classSection,fatherName:row.fatherName,motherName:row.motherName,dob:row.dob,address:row.address,subjects:row.subjects};
            if (JSON.stringify(oldStudent)!==JSON.stringify(newStudent)) {
                await auditInsert({category:'student',action:'edited',entityType:'student',studentId:row.id,studentName:row.studentName,classSection:row.classSection,summary:'Student details changed: '+(row.studentName||row.id),beforeData:oldStudent,afterData:newStudent});
            }
            const keys = new Set([...Object.keys(oldResult),...Object.keys(newResult)]);
            const feeKeys = ['feeAmount','feeDiscount','feePaid','feeStructure','fee'];
            const feeBefore={}, feeAfter={}, resultBefore={}, resultAfter={}, admitBefore={}, admitAfter={};
            let feeChanged=false, resultChanged=false, admitChanged=false;
            for (const key of keys) {
                if (JSON.stringify(oldResult[key])===JSON.stringify(newResult[key])) continue;
                if (feeKeys.includes(key)) {feeChanged=true;feeBefore[key]=oldResult[key]??null;feeAfter[key]=newResult[key]??null;}
                else if (/admit|admission|hall.?ticket/i.test(key)) {admitChanged=true;admitBefore[key]=oldResult[key]??null;admitAfter[key]=newResult[key]??null;}
                else {resultChanged=true;resultBefore[key]=oldResult[key]??null;resultAfter[key]=newResult[key]??null;}
            }
            if (feeChanged) await auditInsert({category:'fee',action:'edited',entityType:'fee_record',studentId:row.id,studentName:row.studentName,classSection:row.classSection,summary:'Fee details changed for '+(row.studentName||row.id),beforeData:feeBefore,afterData:feeAfter});
            if (resultChanged) await auditInsert({category:'result',action:'edited',entityType:'result',studentId:row.id,studentName:row.studentName,classSection:row.classSection,summary:'Result / academic details changed for '+(row.studentName||row.id),beforeData:resultBefore,afterData:resultAfter});
            if (admitChanged) await auditInsert({category:'admit',action:'edited',entityType:'admit_card',studentId:row.id,studentName:row.studentName,classSection:row.classSection,summary:'Admit card details changed for '+(row.studentName||row.id),beforeData:admitBefore,afterData:admitAfter});
        }
        for (const [id, old] of oldStudents) {
            if (!newIds.has(id)) await auditInsert({category:'student',action:'deleted',entityType:'student',studentId:id,studentName:old.studentName,classSection:old.classSection,summary:'Student record removed: '+(old.studentName||id),beforeData:old});
        }
        await client.query('COMMIT');
        res.json({ message: "Database saved successfully" });
    } catch(err) {
        await client.query('ROLLBACK');
        res.status(500).json({ error: err.message });
    } finally {
        client.release();
    }
});

// ---------------- DATA MIGRATION ENDPOINT ---------------- //
app.post('/api/migrate', requireAuth, async (req, res) => {
    const email = req.user.email;
    const { students } = req.body;
    if(!email || !students || students.length === 0) return res.json({ message: "No data to migrate" });
    
    // Block migration for demo account
    if (email === 'demo@school.com') {
        return res.status(403).json({ error: "Migration is disabled for the Demo account. Please sign up to import your own data." });
    }
    
    try {
        let migrated = 0;
        for (const s of students) {
            const { id, user_email: ue, studentName, classSection, fatherName, motherName, address, dob, subjects, ...resultData } = s;
            const inserted = await pool.query(
                `INSERT INTO students (id, user_email, "studentName", "classSection", "fatherName", "motherName", address, dob, subjects, "resultData") 
                 VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)
                 ON CONFLICT (id) DO NOTHING RETURNING id`,
                [s.id, email, s.studentName, s.classSection, s.fatherName, s.motherName, s.address, s.dob, JSON.stringify(s.subjects || []), JSON.stringify(resultData)]
            );
            migrated += inserted.rowCount;
        }
        await writeAuditEvent(req, {
            category:'import', action:'imported', entityType:'student_migration',
            entityId:email, summary:'Migrated '+migrated+' student record(s)',
            afterData:{recordsReceived:students.length,recordsCreated:migrated}
        });
        res.json({ message: "Migration completed", migrated });
    } catch(err) {
        res.status(500).json({ error: err.message });
    }
});




app.post('/api/fee-ledger/:studentId/import', requireAuth, async (req, res) => {
    const email = req.user.email;
    const studentId = String(req.params.studentId || '');
    const rows = Array.isArray(req.body?.payments) ? req.body.payments : [];
    const importedYears = Array.isArray(req.body?.years) ? req.body.years : [];
    if ((!rows.length && !importedYears.length) || rows.length > 5000 || importedYears.length > 100) return res.status(400).json({ error: 'Provide payment rows and/or academic-year opening balances within the import limits.' });
    const owned = await pool.query('SELECT id FROM students WHERE id = $1 AND user_email = $2 LIMIT 1', [studentId, email]);
    if (!owned.rows.length) return res.status(404).json({ error: 'Student not found in this account.' });
    const client = await pool.connect();
    let imported = 0;
    try {
        await client.query('BEGIN');
        for (const y of importedYears) {
            const label = String(y.academic_year || y.academicYear || '').trim();
            const opening = Number(y.opening_balance ?? y.openingBalance ?? 0);
            if (!/^\d{4}\s*[-–/]\s*\d{2,4}$/.test(label) || !Number.isFinite(opening) || opening < 0 || opening > 100000000) {
                throw new Error('Invalid academic year or opening balance in import file.');
            }
            await client.query(
                'INSERT INTO fee_ledger_years (user_email, student_id, academic_year, opening_balance) VALUES ($1,$2,$3,$4) ON CONFLICT (user_email, student_id, academic_year) DO NOTHING',
                [email, studentId, label, opening]
            );
        }
        for (const row of rows) {
            const academicYear = String(row.academicYear || row.academic_year || '').trim();
            const paymentDate = String(row.paymentDate || row.payment_date || '').slice(0, 10);
            const paymentTime = String(row.paymentTime || row.payment_time || '12:00').slice(0, 5);
            const amount = Number(row.amount);
            const mode = String(row.paymentMode || row.payment_mode || 'Other').trim();
            const transactionId = String(row.transactionId || row.transaction_id || '').slice(0, 120);
            const remarks = String(row.remarks || '').slice(0, 500);
            if (!/^\d{4}\s*[-–/]\s*\d{2,4}$/.test(academicYear) || !/^\d{4}-\d{2}-\d{2}$/.test(paymentDate) || !/^([01]\d|2[0-3]):[0-5]\d$/.test(paymentTime) || !Number.isFinite(amount) || amount <= 0 || amount > 100000000 || !['Cash','UPI','Bank Transfer','Cheque','Card','Other'].includes(mode)) {
                throw new Error('Invalid payment row found. Check academic year, date, time, amount and mode.');
            }
            await client.query(
                'INSERT INTO fee_ledger_years (user_email, student_id, academic_year, opening_balance) VALUES ($1,$2,$3,0) ON CONFLICT (user_email, student_id, academic_year) DO NOTHING',
                [email, studentId, academicYear]
            );
            const voucherData = typeof row.voucherData === 'string' ? row.voucherData : (typeof row.voucher_data === 'string' ? row.voucher_data : null);
            if (voucherData && (!/^data:(image\/(png|jpeg|jpg|webp)|application\/pdf);base64,/.test(voucherData) || voucherData.length > 12 * 1024 * 1024)) {
                throw new Error('An imported voucher is invalid or exceeds the 9 MB file limit.');
            }
            const inserted = await client.query(
                'INSERT INTO fee_ledger_payments (user_email, student_id, academic_year, payment_date, payment_time, amount, payment_mode, transaction_id, remarks, voucher_data) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) RETURNING id',
                [email, studentId, academicYear, paymentDate, paymentTime, amount, mode, transactionId || null, remarks || null, voucherData]
            );
            const receiptNo = 'RF-' + new Date().getFullYear() + '-' + String(inserted.rows[0].id).padStart(6, '0');
            await client.query('UPDATE fee_ledger_payments SET receipt_no = $1 WHERE id = $2', [receiptNo, inserted.rows[0].id]);
            imported++;
        }
        await client.query('COMMIT');
        const student = await pool.query('SELECT "studentName", "classSection" FROM students WHERE id = $1 AND user_email = $2', [studentId, email]);
        await writeAuditEvent(req, { category:'import', action:'imported', entityType:'fee_history', entityId:studentId, studentId, studentName:student.rows[0]?.studentName, classSection:student.rows[0]?.classSection, summary:'Imported '+imported+' fee payment(s) and '+importedYears.length+' academic-year record(s) for '+(student.rows[0]?.studentName||studentId), afterData:{paymentsImported:imported,yearsImported:importedYears.length} });
        res.status(201).json({ imported });
    } catch (err) {
        await client.query('ROLLBACK');
        console.error('Fee ledger import error:', err);
        res.status(400).json({ error: err.message || 'Unable to import fee payments.' });
    } finally {
        client.release();
    }
});

/* ---------------- STUDENT FEE LEDGER API ---------------- */
app.get('/api/fee-ledger/class-summary', requireAuth, async (req, res) => {
    const email = req.user.email;
    try {
        const result = await pool.query(`
            SELECT s.id AS student_id,
                (SELECT COALESCE(SUM(y.opening_balance), 0)
                 FROM fee_ledger_years y
                 WHERE y.user_email = s.user_email AND y.student_id = s.id) AS opening_balance_total,
                (SELECT COALESCE(SUM(p.amount), 0)
                 FROM fee_ledger_payments p
                 WHERE p.user_email = s.user_email AND p.student_id = s.id) AS payments_total,
                (SELECT MAX(p.id) FROM fee_ledger_payments p
                 WHERE p.user_email = s.user_email AND p.student_id = s.id) AS latest_payment_id,
                (SELECT COALESCE(SUM(md.amount),0) FROM fee_ledger_month_discounts md
                 WHERE md.user_email=s.user_email AND md.student_id=s.id
                   AND md.academic_year=(SELECT y.academic_year FROM fee_ledger_years y WHERE y.user_email=s.user_email AND y.student_id=s.id ORDER BY y.created_at DESC LIMIT 1)) AS discount_total,
                (SELECT COALESCE(json_agg(json_build_object('month',md.month,'amount',md.amount) ORDER BY
                    CASE md.month WHEN '04' THEN 1 WHEN '05' THEN 2 WHEN '06' THEN 3 WHEN '07' THEN 4 WHEN '08' THEN 5 WHEN '09' THEN 6 WHEN '10' THEN 7 WHEN '11' THEN 8 WHEN '12' THEN 9 WHEN '01' THEN 10 WHEN '02' THEN 11 WHEN '03' THEN 12 END),'[]'::json)
                 FROM fee_ledger_month_discounts md WHERE md.user_email=s.user_email AND md.student_id=s.id AND md.amount>0
                   AND md.academic_year=(SELECT y.academic_year FROM fee_ledger_years y WHERE y.user_email=s.user_email AND y.student_id=s.id ORDER BY y.created_at DESC LIMIT 1)) AS discount_months,
                EXISTS (
                    SELECT 1 FROM fee_ledger_years y
                    WHERE y.user_email = s.user_email AND y.student_id = s.id
                ) AS has_ledger
            FROM students s
            WHERE s.user_email = $1
        `, [email]);
        res.json({ students: result.rows });
    } catch (err) {
        console.error('Fee ledger class summary error:', err);
        res.status(500).json({ error: 'Unable to refresh class fee totals.' });
    }
});

app.get('/api/fee-ledger/:studentId', requireAuth, async (req, res) => {
    const email = req.user.email;
    const studentId = String(req.params.studentId || '');
    try {
        const owned = await pool.query('SELECT id FROM students WHERE id = $1 AND user_email = $2 LIMIT 1', [studentId, email]);
        if (!owned.rows.length) return res.status(404).json({ error: 'Student not found in this account.' });
        const [years, payments, discounts] = await Promise.all([
            pool.query('SELECT academic_year, opening_balance, created_at FROM fee_ledger_years WHERE user_email = $1 AND student_id = $2 ORDER BY created_at DESC', [email, studentId]),
            pool.query('SELECT id, academic_year, payment_date, payment_time, amount, payment_mode, transaction_id, remarks, voucher_data, receipt_no, created_at FROM fee_ledger_payments WHERE user_email = $1 AND student_id = $2 ORDER BY payment_date DESC, payment_time DESC, id DESC', [email, studentId]),
            pool.query('SELECT academic_year, month, amount, updated_at FROM fee_ledger_month_discounts WHERE user_email = $1 AND student_id = $2 ORDER BY academic_year DESC, month', [email, studentId])
        ]);
        res.json({ years: years.rows, payments: payments.rows, discounts: discounts.rows });
    } catch (err) {
        console.error('Fee ledger fetch error:', err);
        res.status(500).json({ error: 'Unable to load fee history right now.' });
    }
});

app.post('/api/fee-ledger/:studentId/years', requireAuth, async (req, res) => {
    const email = req.user.email;
    const studentId = String(req.params.studentId || '');
    const academicYear = String(req.body?.academicYear || '').trim();
    const openingBalance = Number(req.body?.openingBalance || 0);
    if (!/^\d{4}\s*[-–/]\s*\d{2,4}$/.test(academicYear) || !Number.isFinite(openingBalance) || openingBalance < 0 || openingBalance > 100000000) {
        return res.status(400).json({ error: 'Enter a valid academic year and opening balance.' });
    }
    try {
        const owned = await pool.query('SELECT id FROM students WHERE id = $1 AND user_email = $2 LIMIT 1', [studentId, email]);
        if (!owned.rows.length) return res.status(404).json({ error: 'Student not found in this account.' });
        const result = await pool.query(
            'INSERT INTO fee_ledger_years (user_email, student_id, academic_year, opening_balance) VALUES ($1, $2, $3, $4) ON CONFLICT (user_email, student_id, academic_year) DO NOTHING RETURNING academic_year, opening_balance, created_at',
            [email, studentId, academicYear, openingBalance]
        );
        if (!result.rows.length) return res.status(409).json({ error: 'This academic year folder already exists.' });
        const student = await pool.query('SELECT "studentName", "classSection" FROM students WHERE id = $1 AND user_email = $2', [studentId, email]);
        ;
        res.status(201).json({ year: result.rows[0] });
    } catch (err) {
        console.error('Fee ledger year create error:', err);
        res.status(500).json({ error: 'Unable to create academic year.' });
    }
});

app.patch('/api/fee-ledger/:studentId/years/:academicYear', requireAuth, async (req, res) => {
    const email = req.user.email;
    const studentId = String(req.params.studentId || '');
    const academicYear = decodeURIComponent(String(req.params.academicYear || '')).trim();
    const openingBalance = Number(req.body?.openingBalance);
    if (!/^\d{4}\s*[-–/]\s*\d{2,4}$/.test(academicYear) || !Number.isFinite(openingBalance) || openingBalance < 0 || openingBalance > 100000000) return res.status(400).json({ error: 'Enter a valid opening balance.' });
    try {
        const owned = await pool.query('SELECT id FROM students WHERE id = $1 AND user_email = $2 LIMIT 1', [studentId, email]);
        if (!owned.rows.length) return res.status(404).json({ error: 'Student not found in this account.' });
        const previous = await pool.query('SELECT academic_year, opening_balance FROM fee_ledger_years WHERE user_email = $1 AND student_id = $2 AND academic_year = $3', [email, studentId, academicYear]);
        const updated = await pool.query('UPDATE fee_ledger_years SET opening_balance = $1 WHERE user_email = $2 AND student_id = $3 AND academic_year = $4 RETURNING academic_year, opening_balance, created_at', [openingBalance, email, studentId, academicYear]);
        if (!updated.rows.length) return res.status(404).json({ error: 'Academic year folder not found.' });
        const student = await pool.query('SELECT "studentName", "classSection" FROM students WHERE id = $1 AND user_email = $2', [studentId, email]);
        ;
        res.json({ year: updated.rows[0] });
    } catch (err) {
        console.error('Fee ledger opening balance update error:', err);
        res.status(500).json({ error: 'Unable to update opening balance.' });
    }
});

app.patch('/api/fee-ledger/:studentId/paid-total', requireAuth, async (req, res) => {
    const email = req.user.email;
    const studentId = String(req.params.studentId || '');
    const paidTotal = Number(req.body?.paidTotal);
    if (!Number.isFinite(paidTotal) || paidTotal < 0 || paidTotal > 100000000) return res.status(400).json({ error: 'Enter a valid Fee Paid amount.' });
    const client = await pool.connect();
    try {
        await client.query('BEGIN');
        const owned = await client.query('SELECT id FROM students WHERE id = $1 AND user_email = $2 LIMIT 1', [studentId, email]);
        if (!owned.rows.length) { await client.query('ROLLBACK'); return res.status(404).json({ error: 'Student not found in this account.' }); }
        const years = await client.query('SELECT academic_year, opening_balance FROM fee_ledger_years WHERE user_email = $1 AND student_id = $2 ORDER BY created_at DESC, academic_year DESC FOR UPDATE', [email, studentId]);
        if (!years.rows.length) { await client.query('ROLLBACK'); return res.status(404).json({ error: 'No fee ledger found.' }); }
        const payments = await client.query('SELECT COALESCE(SUM(amount), 0) AS total FROM fee_ledger_payments WHERE user_email = $1 AND student_id = $2', [email, studentId]);
        const otherOpening = years.rows.slice(1).reduce((sum, row) => sum + Number(row.opening_balance || 0), 0);
        const requiredOpening = paidTotal - Number(payments.rows[0].total || 0) - otherOpening;
        if (requiredOpening < 0) { await client.query('ROLLBACK'); return res.status(400).json({ error: 'Fee Paid cannot be less than recorded Payment History plus other academic-year opening balances. Correct the history/opening balances first.' }); }
        await client.query('UPDATE fee_ledger_years SET opening_balance = $1 WHERE user_email = $2 AND student_id = $3 AND academic_year = $4', [requiredOpening, email, studentId, years.rows[0].academic_year]);
        const studentInfo = await client.query('SELECT "studentName", "classSection" FROM students WHERE id = $1 AND user_email = $2', [studentId, email]);
        await client.query(
            `INSERT INTO audit_events (user_email, actor_email, category, action, entity_type, entity_id, student_id, student_name, class_section, summary, before_data, after_data)
             VALUES ($1,$1,'fee','edited','fee_paid_total',$2,$2,$3,$4,$5,$6::jsonb,$7::jsonb)`,
            [email, studentId, studentInfo.rows[0]?.studentName || null, studentInfo.rows[0]?.classSection || null,
             'Fee Paid total changed to ₹'+paidTotal+' (Opening Balance adjusted)',
             JSON.stringify({openingBalance:Number(years.rows[0].opening_balance||0),paidTotalBefore:Number(years.rows.reduce((sum,row)=>sum+Number(row.opening_balance||0),0)+Number(payments.rows[0].total||0))}),
             JSON.stringify({openingBalance:requiredOpening,paidTotal})]
        );
        await client.query('COMMIT');
        res.json({ paidTotal });
    } catch (err) {
        await client.query('ROLLBACK').catch(() => {});
        console.error('Fee ledger paid total update error:', err);
        res.status(500).json({ error: 'Unable to update Fee Paid.' });
    } finally { client.release(); }
});

app.put('/api/fee-ledger/:studentId/discounts/:academicYear/:month', requireAuth, async (req, res) => {
    const email = req.user.email, studentId = String(req.params.studentId || '');
    const academicYear = decodeURIComponent(String(req.params.academicYear || '')).trim();
    const month = String(req.params.month || ''), amount = Number(req.body?.amount);
    if (!/^\d{4}\s*[-–/]\s*\d{2,4}$/.test(academicYear) || !['04','05','06','07','08','09','10','11','12','01','02','03'].includes(month) || !Number.isFinite(amount) || amount < 0 || amount > 100000000)
        return res.status(400).json({ error: 'Enter a valid academic year, month and non-negative discount.' });
    try {
        const owned = await pool.query('SELECT "studentName","classSection" FROM students WHERE id=$1 AND user_email=$2 LIMIT 1',[studentId,email]);
        if (!owned.rows.length) return res.status(404).json({ error: 'Student not found in this account.' });
        const yearExists = await pool.query('SELECT 1 FROM fee_ledger_years WHERE user_email=$1 AND student_id=$2 AND academic_year=$3',[email,studentId,academicYear]);
        if (!yearExists.rows.length) return res.status(404).json({ error: 'Create the academic-year folder first.' });
        const previous = await pool.query('SELECT amount FROM fee_ledger_month_discounts WHERE user_email=$1 AND student_id=$2 AND academic_year=$3 AND month=$4',[email,studentId,academicYear,month]);
        const saved = await pool.query(`INSERT INTO fee_ledger_month_discounts (user_email,student_id,academic_year,month,amount,updated_at)
            VALUES ($1,$2,$3,$4,$5,NOW()) ON CONFLICT (user_email,student_id,academic_year,month)
            DO UPDATE SET amount=EXCLUDED.amount,updated_at=NOW() RETURNING academic_year,month,amount,updated_at`,
            [email,studentId,academicYear,month,amount]);
        ;
        res.json({discount:saved.rows[0]});
    } catch(err) { console.error('Monthly discount save error:',err); res.status(500).json({error:'Unable to save this monthly discount.'}); }
});

app.post('/api/fee-ledger/:studentId/payments', requireAuth, async (req, res) => {
    const email = req.user.email;
    const studentId = String(req.params.studentId || '');
    const academicYear = String(req.body?.academicYear || '').trim();
    const paymentDate = String(req.body?.paymentDate || '');
    const paymentTime = String(req.body?.paymentTime || '');
    const amount = Number(req.body?.amount);
    const paymentMode = String(req.body?.paymentMode || '').trim();
    const transactionId = String(req.body?.transactionId || '').trim().slice(0, 120);
    const remarks = String(req.body?.remarks || '').trim().slice(0, 500);
    const voucherData = typeof req.body?.voucherData === 'string' ? req.body.voucherData : null;
    if (!/^\d{4}\s*[-–/]\s*\d{2,4}$/.test(academicYear) || !/^\d{4}-\d{2}-\d{2}$/.test(paymentDate) || !/^([01]\d|2[0-3]):[0-5]\d$/.test(paymentTime) || !Number.isFinite(amount) || amount <= 0 || amount > 100000000 || !['Cash','UPI','Bank Transfer','Cheque','Card','Other'].includes(paymentMode)) {
        return res.status(400).json({ error: 'Check payment date, time, amount and payment mode.' });
    }
    if (voucherData && (!/^data:(image\/(png|jpeg|jpg|webp)|application\/pdf);base64,/.test(voucherData) || voucherData.length > 12 * 1024 * 1024)) {
        return res.status(400).json({ error: 'Voucher must be a PNG, JPG, WEBP or PDF under 9 MB.' });
    }
    try {
        const owned = await pool.query('SELECT id FROM students WHERE id = $1 AND user_email = $2 LIMIT 1', [studentId, email]);
        if (!owned.rows.length) return res.status(404).json({ error: 'Student not found in this account.' });
        const yearExists = await pool.query('SELECT 1 FROM fee_ledger_years WHERE user_email = $1 AND student_id = $2 AND academic_year = $3', [email, studentId, academicYear]);
        if (!yearExists.rows.length) return res.status(404).json({ error: 'Create the academic-year folder first.' });
        const inserted = await pool.query(
            'INSERT INTO fee_ledger_payments (user_email, student_id, academic_year, payment_date, payment_time, amount, payment_mode, transaction_id, remarks, voucher_data) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) RETURNING id, academic_year, payment_date, payment_time, amount, payment_mode, transaction_id, remarks, voucher_data, created_at',
            [email, studentId, academicYear, paymentDate, paymentTime, amount, paymentMode, transactionId || null, remarks || null, voucherData]
        );
        const receiptNo = 'RF-' + new Date().getFullYear() + '-' + String(inserted.rows[0].id).padStart(6, '0');
        const saved = await pool.query('UPDATE fee_ledger_payments SET receipt_no = $1 WHERE id = $2 RETURNING id, academic_year, payment_date, payment_time, amount, payment_mode, transaction_id, remarks, voucher_data, receipt_no, created_at', [receiptNo, inserted.rows[0].id]);
        const student = await pool.query('SELECT "studentName", "classSection" FROM students WHERE id = $1 AND user_email = $2', [studentId, email]);
        ;
        res.status(201).json({ payment: saved.rows[0] });
    } catch (err) {
        console.error('Fee ledger payment save error:', err);
        res.status(500).json({ error: 'Unable to save this payment. Please try again.' });
    }
});

app.put('/api/fee-ledger/:studentId/payments/:paymentId/mode', requireAuth, async (req, res) => {
    const email = req.user.email;
    const studentId = String(req.params.studentId || '');
    const paymentId = String(req.params.paymentId || '');
    const paymentMode = String(req.body.paymentMode || '').trim();
    if (/^\d+$/.test(paymentId) === false) return res.status(400).json({ error: 'Invalid payment ID.' });
    if (!['Cash','UPI','Bank Transfer','Cheque','Card','Other'].includes(paymentMode)) {
        return res.status(400).json({ error: 'Select a valid payment mode.' });
    }
    try {
        const owned = await pool.query('SELECT id FROM students WHERE id = $1 AND user_email = $2 LIMIT 1', [studentId, email]);
        if (!owned.rows.length) return res.status(404).json({ error: 'Student not found in this account.' });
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

app.delete('/api/fee-ledger/:studentId/payments/:paymentId', requireAuth, async (req, res) => {
    const email = req.user.email;
    const studentId = String(req.params.studentId || '');
    const paymentId = String(req.params.paymentId || '');
    if (!/^\d+$/.test(paymentId)) return res.status(400).json({ error: 'Invalid payment ID.' });
    try {
        const owned = await pool.query('SELECT id FROM students WHERE id = $1 AND user_email = $2 LIMIT 1', [studentId, email]);
        if (!owned.rows.length) return res.status(404).json({ error: 'Student not found in this account.' });
        const previous = await pool.query('SELECT * FROM fee_ledger_payments WHERE id = $1 AND student_id = $2 AND user_email = $3', [paymentId, studentId, email]);
        const student = await pool.query('SELECT "studentName", "classSection" FROM students WHERE id = $1 AND user_email = $2', [studentId, email]);
        const deleted = await pool.query(
            'DELETE FROM fee_ledger_payments WHERE id = $1 AND student_id = $2 AND user_email = $3 RETURNING id',
            [paymentId, studentId, email]
        );
        if (!deleted.rows.length) return res.status(404).json({ error: 'Payment not found in this student account.' });
        ;
        res.json({ success: true, deletedPaymentId: deleted.rows[0].id });
    } catch (err) {
        console.error('Fee ledger payment delete error:', err);
        res.status(500).json({ error: 'Unable to delete this payment.' });
    }
});

// Keep the web service available so health checks and login can report database failures.
app.listen(PORT, () => {
    console.log(`Server is running on http://localhost:${PORT}`);
    console.log('Database initialization is running; authentication waits for it to finish.');
});
