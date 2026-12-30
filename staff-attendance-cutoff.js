'use strict';
// Staff attendance closes at 14:30 Asia/Kolkata. The date and cutoff are
// server-controlled; a disposable automated test may use a fixed test clock.
const TZ='Asia/Kolkata';
const shifts=require('./staff-attendance-shifts');
function clock(){if(process.env.RF_DISPOSABLE==='yes'){let value=process.env.RF_STAFF_TEST_NOW;if(process.env.RF_STAFF_TEST_CLOCK_FILE){try{value=require('node:fs').readFileSync(process.env.RF_STAFF_TEST_CLOCK_FILE,'utf8').trim();}catch{}}if(value){const d=new Date(value);if(Number.isFinite(+d))return d;}}return new Date();}
const today=(n=clock())=>new Intl.DateTimeFormat('en-CA',{timeZone:TZ,year:'numeric',month:'2-digit',day:'2-digit'}).format(n);
const cutoffAt=(n=clock(),rules=shifts.DEFAULT)=>shifts.at(today(n),rules.entryCutoff);
const closed=(n=clock(),rules=shifts.DEFAULT)=>+n>=+cutoffAt(n,rules);
const dueDay=(n=clock())=>closed(n)?today(n):new Date(Date.parse(today(n)+'T00:00:00Z')-86400000).toISOString().slice(0,10);
async function setup(c){await shifts.setup(c);await c.query(`
 ALTER TABLE staff_attendance_people ADD COLUMN IF NOT EXISTS archived_at timestamptz;
 DO $$ BEGIN
  IF EXISTS(SELECT 1 FROM pg_constraint WHERE conrelid='staff_attendance_days'::regclass AND conname='staff_attendance_days_method_check' AND pg_get_constraintdef(oid) NOT LIKE '%automatic%') THEN
   ALTER TABLE staff_attendance_days DROP CONSTRAINT staff_attendance_days_method_check;
   ALTER TABLE staff_attendance_days ADD CONSTRAINT staff_attendance_days_method_check CHECK(method IN ('camera','manual','automatic'));
  END IF;
 END $$;
 CREATE TABLE IF NOT EXISTS staff_attendance_rules(user_email text PRIMARY KEY,effective_from date NOT NULL,finalized_through date NOT NULL);
 ALTER TABLE staff_attendance_rules ADD COLUMN IF NOT EXISTS attendance_enabled boolean NOT NULL DEFAULT true;
 ALTER TABLE staff_attendance_rules ADD COLUMN IF NOT EXISTS attendance_generation integer NOT NULL DEFAULT 0;
 ALTER TABLE staff_attendance_rules ADD COLUMN IF NOT EXISTS auto_resume_from date;
 CREATE OR REPLACE FUNCTION rf_staff_enabled(p_email text) RETURNS boolean LANGUAGE sql STABLE AS $$ SELECT coalesce((SELECT attendance_enabled FROM staff_attendance_rules WHERE user_email=p_email),true) $$;
 CREATE TABLE IF NOT EXISTS staff_attendance_workdays(user_email text NOT NULL,work_date date NOT NULL,is_working boolean NOT NULL,automatic boolean NOT NULL DEFAULT false,PRIMARY KEY(user_email,work_date));
 ALTER TABLE staff_attendance_workdays ADD COLUMN IF NOT EXISTS automatic boolean NOT NULL DEFAULT false;
 CREATE INDEX IF NOT EXISTS staff_attendance_present_by_date ON staff_attendance_days(user_email,attendance_date) WHERE status='Present';
 INSERT INTO staff_attendance_rules(user_email,effective_from,finalized_through)
 SELECT DISTINCT user_email,(now() AT TIME ZONE 'Asia/Kolkata')::date,((now() AT TIME ZONE 'Asia/Kolkata')::date-1) FROM staff_attendance_people WHERE user_email<>'demo@school.com' AND NOT archived ON CONFLICT(user_email) DO NOTHING;
 CREATE OR REPLACE FUNCTION rf_staff_auto_range(p_email text,p_from date,p_to date) RETURNS integer LANGUAGE plpgsql AS $$
 DECLARE v_total integer;
 BEGIN
  IF p_from IS NULL OR p_to<p_from OR p_email='demo@school.com' OR NOT rf_staff_enabled(p_email) THEN RETURN 0; END IF;
  WITH dates AS (SELECT g::date AS day FROM generate_series(p_from::timestamp,p_to::timestamp,interval '1 day') g),
   added AS (INSERT INTO staff_attendance_days(user_email,staff_id,attendance_date,status,method,note,recorded_at)
    SELECT p_email,p.id,d.day,'Absent','automatic','No entry before cutoff ('||left(rf_staff_entry_cutoff(p_email,d.day)::text,5)||' IST)',(d.day+rf_staff_entry_cutoff(p_email,d.day)) AT TIME ZONE 'Asia/Kolkata'
    FROM dates d JOIN staff_attendance_people p ON p.user_email=p_email
    LEFT JOIN staff_attendance_workdays w ON w.user_email=p_email AND w.work_date=d.day
    WHERE coalesce(w.is_working,extract(isodow from d.day)<>7) AND p.created_at<((d.day+rf_staff_entry_cutoff(p_email,d.day)) AT TIME ZONE 'Asia/Kolkata')
     AND NOT EXISTS(SELECT 1 FROM staff_attendance_review_requests q WHERE q.user_email=p_email AND q.staff_id=p.id AND q.attendance_date=d.day AND q.phase='entry' AND q.status='pending')
     AND (NOT p.archived OR (p.archived_at IS NOT NULL AND p.archived_at>((d.day+rf_staff_entry_cutoff(p_email,d.day)) AT TIME ZONE 'Asia/Kolkata')))
    ON CONFLICT(user_email,staff_id,attendance_date) DO NOTHING RETURNING staff_id,attendance_date),
   logged AS (INSERT INTO audit_events(user_email,actor_email,category,action,entity_type,entity_id,summary)
    SELECT p_email,p_email,'staff-attendance','added','staff_attendance',a.staff_id,'Automatic absence at school entry cutoff: '||p.name||' · '||a.attendance_date::text FROM added a JOIN staff_attendance_people p ON p.user_email=p_email AND p.id=a.staff_id RETURNING 1)
  SELECT count(*)::int INTO v_total FROM logged;
  RETURN v_total;
 END; $$;
 -- Classify only dates that the cutoff has reached, without overriding explicit
 -- calendar choices. Sunday is a pre-cutoff default, not evidence of closure.
 CREATE OR REPLACE FUNCTION rf_staff_infer_range(p_email text,p_from date,p_to date) RETURNS void LANGUAGE plpgsql AS $$
 BEGIN
  IF p_from IS NULL OR p_to<p_from OR p_email='demo@school.com' OR NOT rf_staff_enabled(p_email) THEN RETURN; END IF;
  WITH inferred AS (
   INSERT INTO staff_attendance_workdays(user_email,work_date,is_working,automatic)
   SELECT p_email,d.day::date,EXISTS(SELECT 1 FROM staff_attendance_days a
     WHERE a.user_email=p_email AND a.attendance_date=d.day::date AND a.status='Present'),true
   FROM generate_series(p_from::timestamp,p_to::timestamp,interval '1 day') d(day)
   ON CONFLICT(user_email,work_date) DO NOTHING RETURNING work_date,is_working
  )
  INSERT INTO audit_events(user_email,actor_email,category,action,entity_type,entity_id,summary)
   SELECT p_email,p_email,'staff-attendance','added','staff_calendar',work_date::text,
    'Automatic school calendar at entry cutoff: '||work_date::text||CASE WHEN is_working THEN ' · working day (staff Present)' ELSE ' · holiday (no staff Present)' END FROM inferred;
 END; $$;
 -- A later manual correction can change a day inferred by this rule only.
 -- Explicit choices and historical days predating this rule are never rewritten.
 CREATE OR REPLACE FUNCTION rf_staff_reconcile_inferred_day(p_email text,p_day date,p_now timestamptz) RETURNS void LANGUAGE plpgsql AS $$
 DECLARE v_now timestamp;v_due date;v_start date;v_old boolean;v_working boolean;
 BEGIN
  IF p_email='demo@school.com' THEN RETURN; END IF;
  PERFORM pg_advisory_xact_lock(hashtext('attendance:'||p_email));
  IF NOT rf_staff_enabled(p_email) THEN RETURN; END IF;
  v_now:=p_now AT TIME ZONE 'Asia/Kolkata';v_due:=rf_staff_due_day(p_email,p_now);
  SELECT effective_from INTO v_start FROM staff_attendance_rules WHERE user_email=p_email;
  IF v_start IS NULL OR p_day<v_start OR p_day>v_due THEN RETURN; END IF;
  SELECT is_working INTO v_old FROM staff_attendance_workdays WHERE user_email=p_email AND work_date=p_day AND automatic;
  IF NOT FOUND THEN RETURN; END IF;
  SELECT EXISTS(SELECT 1 FROM staff_attendance_days WHERE user_email=p_email AND attendance_date=p_day AND status='Present') INTO v_working;
  IF v_old IS NOT DISTINCT FROM v_working THEN RETURN; END IF;
  UPDATE staff_attendance_workdays SET is_working=v_working WHERE user_email=p_email AND work_date=p_day AND automatic;
  IF v_working THEN
   PERFORM rf_staff_auto_range(p_email,p_day,p_day);
  ELSE
   DELETE FROM staff_attendance_days WHERE user_email=p_email AND attendance_date=p_day AND method='automatic' AND status='Absent';
  END IF;
  INSERT INTO audit_events(user_email,actor_email,category,action,entity_type,entity_id,summary)
   VALUES(p_email,p_email,'staff-attendance','edited','staff_calendar',p_day::text,
    'Automatic school calendar recalculated after attendance correction: '||p_day::text||CASE WHEN v_working THEN ' · working day (staff Present)' ELSE ' · holiday (no staff Present)' END);
 END; $$;
 CREATE OR REPLACE FUNCTION rf_staff_finalize(p_email text,p_now timestamptz) RETURNS integer LANGUAGE plpgsql AS $$
 DECLARE local_time timestamp; v_today date; v_due date; v_rule staff_attendance_rules%ROWTYPE; v_total integer;
 BEGIN
  IF p_email='demo@school.com' OR NOT rf_staff_enabled(p_email) THEN RETURN 0; END IF;
  local_time:=p_now AT TIME ZONE 'Asia/Kolkata';v_today:=local_time::date;v_due:=rf_staff_due_day(p_email,p_now);
  IF EXISTS(SELECT 1 FROM staff_attendance_rules WHERE user_email=p_email AND finalized_through>=v_due) AND (v_due<>v_today OR EXISTS(SELECT 1 FROM staff_attendance_workdays WHERE user_email=p_email AND work_date=v_due)) THEN RETURN 0; END IF;
  PERFORM pg_advisory_xact_lock(hashtext('attendance:'||p_email));
  INSERT INTO staff_attendance_rules(user_email,effective_from,finalized_through) SELECT p_email,v_today,v_today-1 WHERE EXISTS(SELECT 1 FROM staff_attendance_people WHERE user_email=p_email AND NOT archived) ON CONFLICT(user_email) DO NOTHING;
  SELECT * INTO v_rule FROM staff_attendance_rules WHERE user_email=p_email;
  IF NOT FOUND OR NOT v_rule.attendance_enabled THEN RETURN 0; END IF;
  -- On the activation/release day only, apply the new rule to a day that
  -- the old cutoff had already finalized without an explicit calendar choice.
  -- Do not reclassify historical days or overwrite a saved calendar override.
  IF v_rule.finalized_through>=v_due THEN
   IF v_due=v_today AND greatest(v_rule.effective_from,coalesce(v_rule.auto_resume_from,v_rule.effective_from))<=v_due AND NOT EXISTS(SELECT 1 FROM staff_attendance_workdays WHERE user_email=p_email AND work_date=v_due) THEN
    PERFORM rf_staff_infer_range(p_email,v_due,v_due);
    IF EXISTS(SELECT 1 FROM staff_attendance_workdays WHERE user_email=p_email AND work_date=v_due AND is_working) THEN RETURN rf_staff_auto_range(p_email,v_due,v_due); END IF;
    DELETE FROM staff_attendance_days WHERE user_email=p_email AND attendance_date=v_due AND status='Absent' AND method='automatic';
   END IF;
   RETURN 0;
  END IF;
  PERFORM rf_staff_infer_range(p_email,greatest(v_rule.effective_from,coalesce(v_rule.auto_resume_from,v_rule.effective_from),v_rule.finalized_through+1),v_due);
  v_total:=rf_staff_auto_range(p_email,greatest(v_rule.effective_from,coalesce(v_rule.auto_resume_from,v_rule.effective_from),v_rule.finalized_through+1),v_due);
  UPDATE staff_attendance_rules SET finalized_through=v_due WHERE user_email=p_email;
  RETURN v_total;
 END; $$;
 CREATE OR REPLACE FUNCTION rf_staff_set_workday(p_email text,p_day date,p_working boolean,p_now timestamptz) RETURNS jsonb LANGUAGE plpgsql AS $$
 DECLARE v_now timestamp;v_due date;v_start date;v_changed integer:=0;
 BEGIN
  IF p_email='demo@school.com' THEN RETURN jsonb_build_object('error','Shared demo is read-only.','status',403); END IF;
  PERFORM pg_advisory_xact_lock(hashtext('attendance:'||p_email));
  IF NOT rf_staff_enabled(p_email) THEN RETURN jsonb_build_object('error','Staff attendance is switched OFF for this school.','status',423); END IF;
  v_now:=p_now AT TIME ZONE 'Asia/Kolkata';v_due:=rf_staff_due_day(p_email,p_now);
  -- Set the holiday before finalizing, so a new holiday never creates erroneous absences.
  INSERT INTO staff_attendance_workdays(user_email,work_date,is_working,automatic) VALUES(p_email,p_day,p_working,false) ON CONFLICT(user_email,work_date) DO UPDATE SET is_working=excluded.is_working,automatic=false;
  PERFORM rf_staff_finalize(p_email,p_now);
  IF NOT p_working THEN
   DELETE FROM staff_attendance_days WHERE user_email=p_email AND attendance_date=p_day AND method='automatic' AND status='Absent'; GET DIAGNOSTICS v_changed=ROW_COUNT;
  ELSE
   SELECT effective_from INTO v_start FROM staff_attendance_rules WHERE user_email=p_email;
   IF p_day>=v_start AND p_day<=v_due THEN v_changed:=rf_staff_auto_range(p_email,p_day,p_day); END IF;
  END IF;
  INSERT INTO audit_events(user_email,actor_email,category,action,entity_type,entity_id,summary) VALUES(p_email,p_email,'staff-attendance','edited','staff_calendar',p_day::text,'School calendar: '||p_day::text||CASE WHEN p_working THEN ' · working day' ELSE ' · holiday' END);
  RETURN jsonb_build_object('working',p_working,'date',p_day,'automaticChanged',v_changed);
 END; $$;
 CREATE OR REPLACE FUNCTION rf_staff_snapshot(p_email text,p_month date,p_now timestamptz) RETURNS jsonb LANGUAGE plpgsql AS $$
 DECLARE result jsonb;
 BEGIN
  PERFORM rf_staff_finalize(p_email,p_now);
  SELECT jsonb_build_object('attendanceEnabled',rf_staff_enabled(p_email),'staff',
   (SELECT coalesce(jsonb_agg(to_jsonb(p) ORDER BY p.archived,p.name,p.staff_code),'[]'::jsonb) FROM (SELECT p.id,p.name,p.staff_code,p.role,p.secondary_role,p.directory_category,p.record_modules,p.archived,p.created_at,p.archived_at,r.roll_number,(pc.member_id IS NOT NULL AND NOT COALESCE(r.login_disabled,true)) AS portal_enabled,(pc.member_id IS NOT NULL AND NOT COALESCE(r.login_disabled,true)) AS initial_available,(f.staff_id IS NOT NULL) AS enrolled,(SELECT count(*)::int FROM staff_attendance_days d WHERE d.user_email=p.user_email AND d.staff_id=p.id) AS attendance_count FROM staff_attendance_people p LEFT JOIN portal_roll_numbers r ON r.user_email=p.user_email AND r.role='staff' AND r.member_id=p.id LEFT JOIN portal_credentials pc ON pc.user_email=p.user_email AND pc.role='staff' AND pc.member_id=p.id LEFT JOIN staff_attendance_faces f ON f.user_email=p.user_email AND f.staff_id=p.id WHERE p.user_email=p_email) p),
   'directoryCategories',(SELECT coalesce(jsonb_agg(jsonb_build_object('category_key',category_key,'label',label) ORDER BY label),'[]'::jsonb) FROM staff_directory_categories WHERE user_email=p_email),
   'records',(SELECT coalesce(jsonb_agg(to_jsonb(d) ORDER BY d.attendance_date DESC,d.recorded_at DESC),'[]'::jsonb) FROM (SELECT staff_id,attendance_date,status,method,recorded_at,note,entry_at,departure_at,departure_method,shift_rules,day_override FROM staff_attendance_days WHERE user_email=p_email AND attendance_date>=p_month AND attendance_date<p_month+interval '1 month') d),
    'todayRecords',(SELECT coalesce(jsonb_agg(to_jsonb(d)),'[]'::jsonb) FROM (SELECT staff_id,attendance_date,status,method,recorded_at,note,entry_at,departure_at,departure_method,shift_rules,day_override FROM staff_attendance_days WHERE user_email=p_email AND attendance_date=(p_now AT TIME ZONE 'Asia/Kolkata')::date) d),
   'schedule',rf_staff_schedule_for(p_email,(p_now AT TIME ZONE 'Asia/Kolkata')::date),
   'futureSchedule',(SELECT rf_staff_schedule_for(p_email,effective_from) FROM staff_attendance_schedules WHERE user_email=p_email AND effective_from>(p_now AT TIME ZONE 'Asia/Kolkata')::date ORDER BY effective_from LIMIT 1),
   'workdays',(SELECT coalesce(jsonb_object_agg(work_date::text,is_working),'{}'::jsonb) FROM staff_attendance_workdays WHERE user_email=p_email AND work_date>=p_month AND work_date<p_month+interval '1 month'),
   'automaticWorkdays',(SELECT coalesce(jsonb_object_agg(work_date::text,is_working),'{}'::jsonb) FROM staff_attendance_workdays WHERE user_email=p_email AND automatic AND work_date>=p_month AND work_date<p_month+interval '1 month')) INTO result;
  RETURN result;
 END; $$;
 `);}
// An awake Render service finalizes at the daily cutoff. A sleeping/restarted
// service catches up every eligible workday on the next authenticated read or write.
function start(pool,dbReady){if(process.env.RF_DISPOSABLE==='yes')return;let running=false;async function run(){if(running)return;running=true;try{await dbReady;const now=clock();for(let offset=0;offset<10;offset++){const {rows}=await pool.query(`SELECT r.user_email FROM staff_attendance_rules r
 CROSS JOIN LATERAL (SELECT rf_staff_due_day(r.user_email,$1::timestamptz) AS due) d
 WHERE r.attendance_enabled AND (r.finalized_through<d.due OR (d.due=$2::date AND greatest(r.effective_from,coalesce(r.auto_resume_from,r.effective_from))<=d.due AND NOT EXISTS(SELECT 1 FROM staff_attendance_workdays w WHERE w.user_email=r.user_email AND w.work_date=d.due)))
 ORDER BY r.user_email LIMIT 100`,[now.toISOString(),today(now)]);if(!rows.length)break;for(const row of rows)await pool.query('SELECT rf_staff_finalize($1,$2)',[row.user_email,now.toISOString()]);if(rows.length<100)break;}}catch(e){console.error('Staff cutoff reconciliation:',e.code||e.message);}finally{running=false;setTimeout(run,Math.max(1000,60000-Date.now()%60000+100)).unref();}}setTimeout(run,1000).unref();}
module.exports={clock,today,cutoffAt,closed,dueDay,setup,start};
