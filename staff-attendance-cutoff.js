'use strict';
// Staff attendance closes at 14:30 Asia/Kolkata. The date and cutoff are
// server-controlled; a disposable automated test may use a fixed test clock.
const TZ='Asia/Kolkata';
function clock(){if(process.env.RF_DISPOSABLE==='yes'&&process.env.RF_STAFF_TEST_NOW){const d=new Date(process.env.RF_STAFF_TEST_NOW);if(Number.isFinite(+d))return d;}return new Date();}
const today=(n=clock())=>new Intl.DateTimeFormat('en-CA',{timeZone:TZ,year:'numeric',month:'2-digit',day:'2-digit'}).format(n);
const cutoffAt=(n=clock())=>new Date(today(n)+'T14:30:00+05:30');
const closed=(n=clock())=>+n>=+cutoffAt(n);
const dueDay=(n=clock())=>closed(n)?today(n):new Date(Date.parse(today(n)+'T00:00:00Z')-86400000).toISOString().slice(0,10);
async function setup(c){await c.query(`
 ALTER TABLE staff_attendance_people ADD COLUMN IF NOT EXISTS archived_at timestamptz;
 DO $$ BEGIN
  IF EXISTS(SELECT 1 FROM pg_constraint WHERE conrelid='staff_attendance_days'::regclass AND conname='staff_attendance_days_method_check' AND pg_get_constraintdef(oid) NOT LIKE '%automatic%') THEN
   ALTER TABLE staff_attendance_days DROP CONSTRAINT staff_attendance_days_method_check;
   ALTER TABLE staff_attendance_days ADD CONSTRAINT staff_attendance_days_method_check CHECK(method IN ('camera','manual','automatic'));
  END IF;
 END $$;
 CREATE TABLE IF NOT EXISTS staff_attendance_rules(user_email text PRIMARY KEY,effective_from date NOT NULL,finalized_through date NOT NULL);
 CREATE TABLE IF NOT EXISTS staff_attendance_workdays(user_email text NOT NULL,work_date date NOT NULL,is_working boolean NOT NULL,PRIMARY KEY(user_email,work_date));
 INSERT INTO staff_attendance_rules(user_email,effective_from,finalized_through)
 SELECT DISTINCT user_email,(now() AT TIME ZONE 'Asia/Kolkata')::date,((now() AT TIME ZONE 'Asia/Kolkata')::date-1) FROM staff_attendance_people WHERE user_email<>'demo@school.com' AND NOT archived ON CONFLICT(user_email) DO NOTHING;
 CREATE OR REPLACE FUNCTION rf_staff_auto_range(p_email text,p_from date,p_to date) RETURNS integer LANGUAGE plpgsql AS $$
 DECLARE v_total integer;
 BEGIN
  IF p_from IS NULL OR p_to<p_from OR p_email='demo@school.com' THEN RETURN 0; END IF;
  WITH dates AS (SELECT g::date AS day FROM generate_series(p_from::timestamp,p_to::timestamp,interval '1 day') g),
   added AS (INSERT INTO staff_attendance_days(user_email,staff_id,attendance_date,status,method,note,recorded_at)
    SELECT p_email,p.id,d.day,'Absent','automatic','No attendance before 2:30 PM IST',(d.day+time '14:30') AT TIME ZONE 'Asia/Kolkata'
    FROM dates d JOIN staff_attendance_people p ON p.user_email=p_email
    LEFT JOIN staff_attendance_workdays w ON w.user_email=p_email AND w.work_date=d.day
    WHERE coalesce(w.is_working,extract(isodow from d.day)<>7) AND p.created_at<((d.day+time '14:30') AT TIME ZONE 'Asia/Kolkata')
     AND (NOT p.archived OR (p.archived_at IS NOT NULL AND p.archived_at>((d.day+time '14:30') AT TIME ZONE 'Asia/Kolkata')))
    ON CONFLICT(user_email,staff_id,attendance_date) DO NOTHING RETURNING staff_id,attendance_date),
   logged AS (INSERT INTO audit_events(user_email,actor_email,category,action,entity_type,entity_id,summary)
    SELECT p_email,p_email,'staff-attendance','added','staff_attendance',a.staff_id,'Automatic absence at 2:30 PM IST: '||p.name||' · '||a.attendance_date::text FROM added a JOIN staff_attendance_people p ON p.user_email=p_email AND p.id=a.staff_id RETURNING 1)
  SELECT count(*)::int INTO v_total FROM logged;
  RETURN v_total;
 END; $$;
 CREATE OR REPLACE FUNCTION rf_staff_finalize(p_email text,p_now timestamptz) RETURNS integer LANGUAGE plpgsql AS $$
 DECLARE local_time timestamp; v_today date; v_due date; v_rule staff_attendance_rules%ROWTYPE; v_total integer;
 BEGIN
  IF p_email='demo@school.com' THEN RETURN 0; END IF;
  local_time:=p_now AT TIME ZONE 'Asia/Kolkata';v_today:=local_time::date;v_due:=CASE WHEN local_time::time>=time '14:30' THEN v_today ELSE v_today-1 END;
  IF EXISTS(SELECT 1 FROM staff_attendance_rules WHERE user_email=p_email AND finalized_through>=v_due) THEN RETURN 0; END IF;
  PERFORM pg_advisory_xact_lock(hashtext('attendance:'||p_email));
  INSERT INTO staff_attendance_rules(user_email,effective_from,finalized_through) SELECT p_email,v_today,v_today-1 WHERE EXISTS(SELECT 1 FROM staff_attendance_people WHERE user_email=p_email AND NOT archived) ON CONFLICT(user_email) DO NOTHING;
  SELECT * INTO v_rule FROM staff_attendance_rules WHERE user_email=p_email;
  IF NOT FOUND OR v_rule.finalized_through>=v_due THEN RETURN 0; END IF;
  v_total:=rf_staff_auto_range(p_email,greatest(v_rule.effective_from,v_rule.finalized_through+1),v_due);
  UPDATE staff_attendance_rules SET finalized_through=v_due WHERE user_email=p_email;
  RETURN v_total;
 END; $$;
 CREATE OR REPLACE FUNCTION rf_staff_set_workday(p_email text,p_day date,p_working boolean,p_now timestamptz) RETURNS jsonb LANGUAGE plpgsql AS $$
 DECLARE v_now timestamp;v_due date;v_start date;v_changed integer:=0;
 BEGIN
  IF p_email='demo@school.com' THEN RETURN jsonb_build_object('error','Shared demo is read-only.','status',403); END IF;
  PERFORM pg_advisory_xact_lock(hashtext('attendance:'||p_email));
  v_now:=p_now AT TIME ZONE 'Asia/Kolkata';v_due:=CASE WHEN v_now::time>=time '14:30' THEN v_now::date ELSE v_now::date-1 END;
  -- Set the holiday before finalizing, so a new holiday never creates erroneous absences.
  INSERT INTO staff_attendance_workdays(user_email,work_date,is_working) VALUES(p_email,p_day,p_working) ON CONFLICT(user_email,work_date) DO UPDATE SET is_working=excluded.is_working;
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
  SELECT jsonb_build_object('staff',
   (SELECT coalesce(jsonb_agg(to_jsonb(p) ORDER BY p.archived,p.name,p.staff_code),'[]'::jsonb) FROM (SELECT p.id,p.name,p.staff_code,p.role,p.archived,p.created_at,p.archived_at,(f.staff_id IS NOT NULL) AS enrolled,(SELECT count(*)::int FROM staff_attendance_days d WHERE d.user_email=p.user_email AND d.staff_id=p.id) AS attendance_count FROM staff_attendance_people p LEFT JOIN staff_attendance_faces f ON f.user_email=p.user_email AND f.staff_id=p.id WHERE p.user_email=p_email) p),
   'records',(SELECT coalesce(jsonb_agg(to_jsonb(d) ORDER BY d.attendance_date DESC,d.recorded_at DESC),'[]'::jsonb) FROM (SELECT staff_id,attendance_date,status,method,recorded_at,note FROM staff_attendance_days WHERE user_email=p_email AND attendance_date>=p_month AND attendance_date<p_month+interval '1 month') d),
   'workdays',(SELECT coalesce(jsonb_object_agg(work_date::text,is_working),'{}'::jsonb) FROM staff_attendance_workdays WHERE user_email=p_email AND work_date>=p_month AND work_date<p_month+interval '1 month')) INTO result;
  RETURN result;
 END; $$;
 `);}
// An awake Render service finalizes at the daily cutoff. A sleeping/restarted
// service catches up every eligible workday on the next authenticated read or write.
function start(pool,dbReady){if(process.env.RF_DISPOSABLE==='yes')return;let running=false;async function run(){if(running)return;running=true;try{await dbReady;const now=clock(),due=dueDay(now);for(let offset=0;offset<10;offset++){const {rows}=await pool.query('SELECT user_email FROM staff_attendance_rules WHERE finalized_through<$1 ORDER BY user_email LIMIT 100',[due]);if(!rows.length)break;for(const row of rows){await pool.query('SELECT rf_staff_finalize($1,$2)',[row.user_email,now.toISOString()]);}if(rows.length<100)break;}}catch(e){console.error('Staff cutoff reconciliation:',e.code||e.message);}finally{running=false;const n=clock(),next=+cutoffAt(n)+(closed(n)?86400000:0);setTimeout(run,Math.max(1000,next-Date.now()+50)).unref();}}setTimeout(run,1000).unref();}
module.exports={clock,today,cutoffAt,closed,dueDay,setup,start};
