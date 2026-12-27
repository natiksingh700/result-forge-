'use strict';
const schema=`
CREATE TABLE IF NOT EXISTS rf_school_student_limits(
 user_email text PRIMARY KEY, student_limit integer NOT NULL CHECK(student_limit BETWEEN 0 AND 1000000), updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS rf_school_student_limit_history(
 id bigserial PRIMARY KEY, user_email text NOT NULL, previous_limit integer, student_limit integer, changed_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS rf_school_student_limit_history_owner ON rf_school_student_limit_history(user_email,changed_at DESC);
CREATE INDEX IF NOT EXISTS rf_student_quota_owner ON students(user_email);
CREATE OR REPLACE FUNCTION rf_active_student_count(owner_email text) RETURNS integer LANGUAGE sql STABLE AS $$
 SELECT count(*)::integer FROM students s LEFT JOIN student_session_profiles p ON p.user_email=s.user_email AND p.student_id=s.id
 WHERE s.user_email=owner_email AND NOT coalesce(p.completed,false)
$$;
CREATE OR REPLACE FUNCTION rf_enforce_student_quota() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE cap integer; used integer;
BEGIN
 -- Serialize new seats with the same school lock used by roster imports and
 -- limit edits. Existing records remain editable even above a lowered cap.
 IF TG_TABLE_NAME='students' THEN
  IF EXISTS(SELECT 1 FROM students WHERE id=NEW.id AND user_email=NEW.user_email) THEN RETURN NEW; END IF;
 ELSE
  IF NEW.completed THEN RETURN NEW; END IF;
  IF NOT OLD.completed THEN RETURN NEW; END IF;
  IF NOT EXISTS(SELECT 1 FROM students WHERE user_email=NEW.user_email AND id=NEW.student_id) THEN RETURN NEW; END IF;
 END IF;
 PERFORM pg_advisory_xact_lock(hashtext(NEW.user_email));
 SELECT student_limit INTO cap FROM rf_school_student_limits WHERE user_email=NEW.user_email;
 IF cap IS NULL THEN RETURN NEW; END IF;
 SELECT rf_active_student_count(NEW.user_email) INTO used;
 IF used>=cap THEN
  RAISE EXCEPTION USING ERRCODE='RF001',MESSAGE='Student limit reached ('||used||' / '||cap||'). Contact ResultForge Support to increase your student limit.';
 END IF;
 RETURN NEW;
END $$;
`;
async function setup(db){
 await db.query(schema);
 const installed=new Set((await db.query("SELECT c.relname FROM pg_trigger t JOIN pg_class c ON c.oid=t.tgrelid JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='public' AND t.tgname='rf_student_quota_guard'")).rows.map(r=>r.relname));
 if(!installed.has('students'))await db.query('CREATE TRIGGER rf_student_quota_guard BEFORE INSERT ON students FOR EACH ROW EXECUTE FUNCTION rf_enforce_student_quota()');
 if(!installed.has('student_session_profiles'))await db.query('CREATE TRIGGER rf_student_quota_guard BEFORE UPDATE OF completed ON student_session_profiles FOR EACH ROW EXECUTE FUNCTION rf_enforce_student_quota()');
}
async function usage(db,email){
 const r=(await db.query('SELECT rf_active_student_count($1) AS used,(SELECT student_limit FROM rf_school_student_limits WHERE user_email=$1) AS student_limit',[email])).rows[0];
 return {used:r.used,student_limit:r.student_limit};
}
const isQuotaError=e=>e?.code==='RF001';
module.exports={setup,usage,isQuotaError};
