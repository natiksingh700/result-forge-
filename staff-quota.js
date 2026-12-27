'use strict';
const schema=`
CREATE TABLE IF NOT EXISTS rf_school_staff_limits(
 user_email text PRIMARY KEY, staff_limit integer NOT NULL CHECK(staff_limit BETWEEN 0 AND 1000000), updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS rf_school_staff_limit_history(
 id bigserial PRIMARY KEY, user_email text NOT NULL, previous_limit integer, staff_limit integer, changed_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS rf_school_staff_limit_history_owner ON rf_school_staff_limit_history(user_email,changed_at DESC);
CREATE INDEX IF NOT EXISTS rf_staff_quota_active_owner ON staff_attendance_people(user_email) WHERE NOT archived;
CREATE OR REPLACE FUNCTION rf_active_staff_count(owner_email text) RETURNS integer LANGUAGE sql STABLE AS $$
 SELECT count(*)::integer FROM staff_attendance_people p
 WHERE p.user_email=owner_email AND NOT p.archived
$$;
CREATE OR REPLACE FUNCTION rf_enforce_staff_quota() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE cap integer; used integer;
BEGIN
 -- Existing archived rows consume no seat. Existing active rows may still be
 -- edited even when the current school cap is lower than current usage.
 IF NEW.archived THEN RETURN NEW; END IF;
 IF TG_OP='UPDATE' THEN
  IF NOT OLD.archived AND OLD.user_email=NEW.user_email THEN RETURN NEW; END IF;
 END IF;
 -- Staff registration already takes this attendance lock. Quota edits and
 -- restore use exactly the same lock, avoiding concurrent over-allocation.
 PERFORM pg_advisory_xact_lock(hashtext('attendance:'||NEW.user_email));
 IF TG_OP='INSERT' THEN
  -- An idempotent INSERT ... ON CONFLICT can preserve/edit an existing row.
  -- The UPDATE trigger checks any actual archived -> active transition.
  IF EXISTS(SELECT 1 FROM staff_attendance_people p WHERE p.user_email=NEW.user_email AND p.id=NEW.id) THEN RETURN NEW; END IF;
 END IF;
 SELECT staff_limit INTO cap FROM rf_school_staff_limits WHERE user_email=NEW.user_email;
 IF cap IS NULL THEN RETURN NEW; END IF;
 SELECT rf_active_staff_count(NEW.user_email) INTO used;
 IF used>=cap THEN
  RAISE EXCEPTION USING ERRCODE='RF002', MESSAGE='Staff limit reached ('||used||' / '||cap||'). Contact ResultForge Support to increase your staff limit.';
 END IF;
 RETURN NEW;
END $$;
`;
async function setup(db){
 await db.query(schema);
 const installed=await db.query("SELECT 1 FROM pg_trigger t JOIN pg_class c ON c.oid=t.tgrelid JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='public' AND c.relname='staff_attendance_people' AND t.tgname='rf_staff_quota_guard'");
 if(!installed.rowCount)await db.query('CREATE TRIGGER rf_staff_quota_guard BEFORE INSERT OR UPDATE OF archived,user_email ON staff_attendance_people FOR EACH ROW EXECUTE FUNCTION rf_enforce_staff_quota()');
}
async function usage(db,email){
 const r=(await db.query('SELECT rf_active_staff_count($1) AS used,(SELECT staff_limit FROM rf_school_staff_limits WHERE user_email=$1) AS staff_limit',[email])).rows[0];
 return {used:r.used,staff_limit:r.staff_limit};
}
const isQuotaError=e=>e?.code==='RF002';
module.exports={setup,usage,isQuotaError};
