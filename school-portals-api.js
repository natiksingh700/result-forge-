'use strict';
const whiteLabel=require('./white-label'),notices=require('./school-notices');
const crypto=require('node:crypto'),bcrypt=require('bcrypt'),academic=require('./academic-session'),school=require('./school-data');
const devices=require('./device-sessions');
const fail=(message,status=400)=>Object.assign(Error(message),{status});
const clean=v=>String(v??'').trim(),norm=v=>clean(v).replace(/\s+/g,' ').toUpperCase();
// Identity fields only: ignore all whitespace and letter case. Never apply
// this to passwords, roll numbers, stored names or academic class keys.
const loginName=v=>typeof v==='string'?v.replace(/\s+/gu,'').toUpperCase():'';
const roleOK=r=>r==='staff'||r==='student';
const sessionHash=t=>crypto.createHash('sha256').update(t).digest('hex');
const platform=require('./platform-control');
const platformAccess=require('./platform-access'),platformActivity=require('./platform-activity');
const schema=`
CREATE TABLE IF NOT EXISTS portal_roll_numbers(
 user_email text NOT NULL,role text NOT NULL CHECK(role IN ('staff','student')),member_id text NOT NULL,
 login_disabled boolean NOT NULL DEFAULT false,roll_number text NOT NULL UNIQUE CHECK(roll_number ~ '^[0-9]{12}$'),
 PRIMARY KEY(user_email,role,member_id));
CREATE TABLE IF NOT EXISTS portal_credentials(
 user_email text NOT NULL,role text NOT NULL,member_id text NOT NULL,password_hash text NOT NULL,
 student_lookup text UNIQUE,temporary_password text,must_change boolean NOT NULL DEFAULT false,updated_at timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY(user_email,role,member_id),FOREIGN KEY(user_email,role,member_id) REFERENCES portal_roll_numbers(user_email,role,member_id));
CREATE TABLE IF NOT EXISTS portal_sessions(
 token_hash text PRIMARY KEY,user_email text NOT NULL,role text NOT NULL,member_id text NOT NULL,expires_at timestamptz NOT NULL,
 FOREIGN KEY(user_email,role,member_id) REFERENCES portal_credentials(user_email,role,member_id) ON DELETE CASCADE);
-- Each confirmed bulk regeneration page is recorded atomically with its
-- credential writes. Replays return counts only, never password material.
CREATE TABLE IF NOT EXISTS portal_staff_password_runs(
 user_email text NOT NULL,operation_id uuid NOT NULL,cursor text NOT NULL,
 sequence bigserial NOT NULL,result jsonb NOT NULL,created_at timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY(user_email,operation_id,cursor));
CREATE INDEX IF NOT EXISTS portal_staff_password_run_latest ON portal_staff_password_runs(user_email,sequence DESC) WHERE cursor='';
CREATE TABLE IF NOT EXISTS portal_school_config(user_email text PRIMARY KEY,qr_image text);
CREATE TABLE IF NOT EXISTS portal_assignments(
 user_email text NOT NULL,id text NOT NULL,staff_id text NOT NULL,session_year integer NOT NULL,
 class_key text NOT NULL,subject_key text NOT NULL,subject_name text NOT NULL,
 PRIMARY KEY(user_email,id),UNIQUE(user_email,staff_id,session_year,class_key,subject_key));
CREATE TABLE IF NOT EXISTS portal_homework(
 user_email text NOT NULL,id text NOT NULL,staff_id text NOT NULL,session_year integer NOT NULL,class_key text NOT NULL,
 subject_key text NOT NULL,subject_name text NOT NULL,teacher_name text NOT NULL,title text NOT NULL,details text NOT NULL,due_date date NOT NULL,
 created_at timestamptz DEFAULT now(),updated_at timestamptz DEFAULT now(),PRIMARY KEY(user_email,id));
CREATE INDEX IF NOT EXISTS portal_homework_class ON portal_homework(user_email,session_year,class_key,due_date);
CREATE TABLE IF NOT EXISTS portal_homework_batches(
 user_email text NOT NULL,staff_id text NOT NULL,request_id text NOT NULL,payload_hash text NOT NULL,entry_count integer NOT NULL,
 PRIMARY KEY(user_email,staff_id,request_id));

CREATE TABLE IF NOT EXISTS portal_daily_reports(
 user_email text NOT NULL,staff_id text NOT NULL,report_date date NOT NULL,
 class_key text NOT NULL,subject_key text NOT NULL,subject_name text NOT NULL,teacher_name text NOT NULL,
 details text NOT NULL,created_at timestamptz NOT NULL DEFAULT now(),updated_at timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY(user_email,staff_id,report_date,class_key,subject_key));
CREATE INDEX IF NOT EXISTS portal_daily_reports_date ON portal_daily_reports(user_email,report_date,staff_id);

CREATE TABLE IF NOT EXISTS portal_class_teachers(
 user_email text NOT NULL,class_key text NOT NULL,staff_id text NOT NULL,updated_at timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY(user_email,class_key));
CREATE INDEX IF NOT EXISTS portal_class_teachers_staff ON portal_class_teachers(user_email,staff_id);
CREATE TABLE IF NOT EXISTS portal_student_attendance(
 user_email text NOT NULL,student_id text NOT NULL,attendance_date date NOT NULL,class_key text NOT NULL,
 student_name text NOT NULL,staff_id text NOT NULL,teacher_name text NOT NULL,status text NOT NULL CHECK(status IN ('Present','Absent','Not marked')),
 created_at timestamptz NOT NULL DEFAULT now(),updated_at timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY(user_email,student_id,attendance_date));
ALTER TABLE portal_student_attendance DROP CONSTRAINT IF EXISTS portal_student_attendance_status_check;
ALTER TABLE portal_student_attendance ADD CONSTRAINT portal_student_attendance_status_check CHECK(status IN ('Present','Absent','Not marked'));
CREATE INDEX IF NOT EXISTS portal_student_attendance_class_date ON portal_student_attendance(user_email,class_key,attendance_date);

CREATE OR REPLACE FUNCTION rf_portal_roll(p_email text,p_role text,p_id text) RETURNS text LANGUAGE plpgsql AS $$
DECLARE v_roll text;
BEGIN
 LOOP
  SELECT roll_number INTO v_roll FROM portal_roll_numbers WHERE user_email=p_email AND role=p_role AND member_id=p_id;
  IF FOUND THEN RETURN v_roll; END IF;
  INSERT INTO portal_roll_numbers(user_email,role,member_id,roll_number)
   VALUES(p_email,p_role,p_id,floor(100000000000+random()*900000000000)::bigint::text)
   ON CONFLICT DO NOTHING RETURNING roll_number INTO v_roll;
  IF FOUND THEN RETURN v_roll; END IF;
 END LOOP;
END $$;
CREATE OR REPLACE FUNCTION rf_portal_member_trigger() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE v_role text;
BEGIN
 v_role:=CASE WHEN TG_TABLE_NAME='students' THEN 'student' ELSE 'staff' END;
 IF TG_OP='INSERT' THEN
   PERFORM rf_portal_roll(NEW.user_email,v_role,NEW.id);
   RETURN NEW;
 END IF;
 IF TG_OP='DELETE' THEN
   UPDATE portal_roll_numbers SET login_disabled=true WHERE user_email=OLD.user_email AND role=v_role AND member_id=OLD.id;
   DELETE FROM portal_credentials WHERE user_email=OLD.user_email AND role=v_role AND member_id=OLD.id;
   RETURN OLD;
 END IF;
 IF v_role='staff' AND NEW.archived AND NOT OLD.archived THEN
   UPDATE portal_roll_numbers SET login_disabled=true WHERE user_email=NEW.user_email AND role=v_role AND member_id=NEW.id;
   DELETE FROM portal_credentials WHERE user_email=NEW.user_email AND role=v_role AND member_id=NEW.id;
 END IF;
 RETURN NEW;
END $$;
`;
async function setupTables(c){await c.query(schema);await c.query(notices.schema);await c.query(require("./staff-marks").schema);await c.query(require("./result-publication").schema);}
async function setupTriggers(c){await c.query(`
DROP TRIGGER IF EXISTS rf_student_portal_roll ON students;
CREATE TRIGGER rf_student_portal_roll AFTER INSERT OR DELETE ON students FOR EACH ROW EXECUTE FUNCTION rf_portal_member_trigger();
DROP TRIGGER IF EXISTS rf_staff_portal_roll ON staff_attendance_people;
CREATE TRIGGER rf_staff_portal_roll AFTER INSERT OR DELETE OR UPDATE OF archived ON staff_attendance_people FOR EACH ROW EXECUTE FUNCTION rf_portal_member_trigger();
SELECT rf_portal_roll(user_email,'student',id) FROM students;
SELECT rf_portal_roll(user_email,'staff',id) FROM staff_attendance_people;
`);}
function install(app,{pool,dbReady,requireAuth,secret}){
 const biometric=require("./staff-attendance-api").cipherFor(secret);
 const key=crypto.createHash('sha256').update('rf-portal-v1:'+secret).digest();
 const lookup=p=>crypto.createHmac('sha256',key).update('student:'+p).digest('hex');
 const aad=(email,role,id)=>email+'|'+role+'|'+id;
 function seal(pass,email,role,id){const iv=crypto.randomBytes(12),c=crypto.createCipheriv('aes-256-gcm',key,iv);c.setAAD(Buffer.from(aad(email,role,id)));return [iv,c.update(pass,'utf8'),c.final(),c.getAuthTag()].map(b=>b.toString('base64url')).join('.');}
 function open(payload,email,role,id){const [iv,a,b,tag]=payload.split('.').map(x=>Buffer.from(x,'base64url')),d=crypto.createDecipheriv('aes-256-gcm',key,iv);d.setAAD(Buffer.from(aad(email,role,id)));d.setAuthTag(tag);return Buffer.concat([d.update(Buffer.concat([a,b])),d.final()]).toString('utf8');}
 const getMember=async(db,email,role,id)=>{
  if(role==='staff')return (await db.query(`SELECT p.id,p.name,p.staff_code,p.role AS designation,p.secondary_role AS secondary_designation,p.record_modules,r.roll_number FROM staff_attendance_people p JOIN portal_roll_numbers r ON r.user_email=p.user_email AND r.role='staff' AND r.member_id=p.id WHERE p.user_email=$1 AND p.id=$2 AND NOT p.archived`,[email,id])).rows[0];
  return (await db.query(`SELECT s.id,s."studentName" AS name,s."fatherName" AS father,s."motherName" AS mother,s."classSection" AS class_section,s.dob,s.address,
   coalesce(NULLIF(btrim(s."resultData"::jsonb->>'mobileNumber'),''),NULLIF(btrim(s."resultData"::jsonb->>'mobile'),''),NULLIF(btrim(s."resultData"::jsonb->>'mobileNo'),''),NULLIF(btrim(s."resultData"::jsonb->>'phone'),''),NULLIF(btrim(s."resultData"::jsonb->>'phoneNumber'),''),NULLIF(btrim(s."resultData"::jsonb->>'contactNumber'),''),NULLIF(btrim(s."resultData"::jsonb->>'parentMobileNumber'),''),'') AS phone,coalesce(s."resultData"::jsonb->>'admitCardNo','') AS admission,p.start_year
   FROM students s JOIN student_session_profiles p ON p.user_email=s.user_email AND p.student_id=s.id WHERE s.user_email=$1 AND s.id=$2 AND NOT p.completed`,[email,id])).rows[0];
 };
 async function staffPhoto(email,id){const r=(await pool.query('SELECT encrypted_data FROM staff_attendance_faces WHERE user_email=$1 AND staff_id=$2',[email,id])).rows[0];if(!r)return null;try{const photo=biometric.open(r.encrypted_data,email+':'+id).photo;return typeof photo==='string'&&photo.startsWith('data:image/jpeg;base64,')?photo:null;}catch{return null;}}
 const calendar=require('./school-calendar');
 const rollSync=async email=>calendar.runFor(pool,email,async()=>{if(!await academic.needsSync(pool,email))return false;await school.transaction(pool,async c=>{await c.query('SELECT pg_advisory_xact_lock(hashtext($1))',[email]);await academic.ensure(c,email);});return true;});
 async function credential(c,email,role,id,reset=false){
  const member=await getMember(c,email,role,id);if(email==='demo@school.com'||!member)throw fail('Active member not found.',404);if(role==='student'&&!clean(member.father))throw fail('Add the father name in Student Database before issuing a login.');
  const existing=(await c.query('SELECT password_hash FROM portal_credentials WHERE user_email=$1 AND role=$2 AND member_id=$3',[email,role,id])).rows[0];
  if(existing&&!reset)return;
  // Staff use the assigned roll number permanently. Student issue/reset
  // retains its existing one-time reveal behavior; staff need no temporary secret.
  const roll=(await c.query('SELECT roll_number FROM portal_roll_numbers WHERE user_email=$1 AND role=$2 AND member_id=$3',[email,role,id])).rows[0]?.roll_number;
  if(!/^\d{12}$/.test(roll||''))throw fail((role==='staff'?'Staff':'Student')+' roll number is unavailable. Refresh the database and try again.');
  const pass=roll,hash=await bcrypt.hash(pass,10),finger=role==='student'?lookup(pass):null;
  await c.query(`INSERT INTO portal_credentials(user_email,role,member_id,password_hash,student_lookup,temporary_password,must_change)
   VALUES($1,$2,$3,$4,$5,$6,$7) ON CONFLICT(user_email,role,member_id) ${reset?'DO UPDATE SET password_hash=excluded.password_hash,student_lookup=excluded.student_lookup,temporary_password=excluded.temporary_password,must_change=excluded.must_change,updated_at=now()':'DO NOTHING'}`,[email,role,id,hash,finger,role==='student'?seal(pass,email,role,id):null,false]);
  if(reset)await c.query('DELETE FROM portal_sessions WHERE user_email=$1 AND role=$2 AND member_id=$3',[email,role,id]);
 }
 async function ensureStaff(email,id){if(email==='demo@school.com')return;await dbReady;await credential(pool,email,'staff',id);}
 async function ensureExisting(email){if(email==='demo@school.com')return;const rows=(await pool.query(`SELECT p.id FROM staff_attendance_people p LEFT JOIN portal_credentials c ON c.user_email=p.user_email AND c.role='staff' AND c.member_id=p.id WHERE p.user_email=$1 AND NOT p.archived AND c.member_id IS NULL AND EXISTS(SELECT 1 FROM portal_roll_numbers r WHERE r.user_email=p.user_email AND r.role='staff' AND r.member_id=p.id AND NOT r.login_disabled)`,[email])).rows;for(const r of rows)await ensureStaff(email,r.id);}
 app.locals.portalEnsureStaff=ensureStaff; app.locals.portalEnsureExistingStaff=ensureExisting;
 const respond=(handler)=>async(req,res)=>{res.set('Cache-Control','no-store');try{await dbReady;res.json(await handler(req,res));}catch(e){if(!e.status)console.error('Portal error:',e.code||e.message);res.status(e.status||500).json({error:e.status?e.message:'Portal service unavailable. Try again.',code:['SCHOOL_ACCESS_BLOCKED','ATTENDANCE_LOCATION_RETRY','ATTENDANCE_FACE_RETRY'].includes(e.code)?e.code:undefined});}};
 const admin=(method,path,handler)=>app[method]('/api/portal-admin'+path,requireAuth,respond(async(req,res)=>{
  const email=req.user.email;if(method!=='get'&&email==='demo@school.com')throw fail('Demo portal management is read-only.',403);return handler(email,req,res);
 }));
 notices.install({admin,pool});
 const standardClasses=['PG','LKG','UKG','1ST','2ND','3RD','4TH','5TH','6TH','7TH','8TH','9TH','10TH','11TH','12TH'];
 const classes=async(email,db=pool)=>{
  const [roster,settings]=await Promise.all([db.query(`SELECT DISTINCT s."classSection" AS class_key FROM students s JOIN student_session_profiles p ON p.user_email=s.user_email AND p.student_id=s.id WHERE s.user_email=$1 AND NOT p.completed AND btrim(coalesce(s."classSection",''))<>''`,[email]),db.query('SELECT payload FROM school_records WHERE user_email=$1',[email])]);
  const configured=settings.rows[0]?.payload?.classes;
  const extra=[...roster.rows.map(r=>r.class_key),...(Array.isArray(configured)?configured:[])].map(norm).filter(x=>x&&x.length<=80);
  return [...new Set([...standardClasses,...extra.sort((a,b)=>a.localeCompare(b,undefined,{numeric:true}))])];
 };
 // Match Generate Results' school-specific, per-class subject templates.
 const EARLY_SUBJECTS=['HINDI','ENGLISH','MATH','RHYMES / CONVERSATION','ART & CRAFT'];
 const PRIMARY_SUBJECTS=['HINDI','ENGLISH','MATH','ENVIRONMENTAL STUDIES','COMPUTER','GK','ART & CRAFT'];
 const OLD_DEFAULTS=['HINDI','ENGLISH','MATHEMATICS','ENVIRONMENTAL SCIENCE','COMPUTER','GENERAL KNOWLEDGE','ART AND CRAFT'];
 const UPDATED_DEFAULTS=['HINDI','ENGLISH','MATHEMATICS','S.S.T','SCIENCE','COMPUTER','SANSKRIT','GK','ART & CRAFT'];
 async function subjectsFor(email,classKey,db=pool){
  const payload=(await db.query('SELECT payload FROM school_records WHERE user_email=$1',[email])).rows[0]?.payload||{},saved=payload.subjects||{};
  const exact=Object.keys(saved).find(k=>norm(k)===norm(classKey)),base=academic.normalizeClass(classKey),baseKey=Object.keys(saved).find(k=>norm(k)===base);
  const found=exact!==undefined?saved[exact]:baseKey!==undefined?saved[baseKey]:null;
  let list=Array.isArray(found)&&found.length?found:['PG','LKG','UKG'].includes(base)?EARLY_SUBJECTS:PRIMARY_SUBJECTS;
  if(list.length===OLD_DEFAULTS.length&&list.every((v,i)=>norm(v)===OLD_DEFAULTS[i]))list=UPDATED_DEFAULTS;
  const seen=new Set();return list.filter(v=>typeof v==='string').map(clean).filter(v=>{const k=norm(v);if(!k||v.length>80||seen.has(k))return false;seen.add(k);return true;});
 }
 const classTeacherList=async(email,db=pool)=>(await db.query(`SELECT a.class_key,a.staff_id,p.name AS teacher_name
  FROM portal_class_teachers a JOIN staff_attendance_people p ON p.user_email=a.user_email AND p.id=a.staff_id AND NOT p.archived
  WHERE a.user_email=$1 ORDER BY a.class_key`,[email])).rows;
 const teacherClasses=async(email,id,db=pool)=>(await classTeacherList(email,db)).filter(x=>x.staff_id===id).map(x=>x.class_key);
 const classTeacherLock=(c,email)=>c.query('SELECT pg_advisory_xact_lock(hashtext($1))',['class-attendance:'+email]);
 const activeClassTeacher=async(c,email,classKey)=>(await c.query(`SELECT a.staff_id FROM portal_class_teachers a
  JOIN staff_attendance_people p ON p.user_email=a.user_email AND p.id=a.staff_id AND NOT p.archived
  WHERE a.user_email=$1 AND a.class_key=$2`,[email,classKey])).rows[0]?.staff_id||null;
 const changedTeacher=()=>fail('The class teacher assignment changed. Refresh and confirm the current teacher again.',409);
 const attendanceDate=value=>{const date=clean(value)||school.todayInIndia();if(!school.dateOK(date)||date>school.todayInIndia())throw fail('Choose a valid attendance date, not a future date.');return date;};
 const attendanceColumns="student_id AS id,student_name AS name,attendance_date::text AS attendance_date,class_key,status,teacher_name,updated_at";
 async function classRoster(email,classKey,date,db=pool){
  // Resolve membership for the selected academic session, not today's class.
  // Existing daily snapshots take precedence; never reassign a saved pupil to
  // a different class or include a pupil before their known admission.
  const year=Number(school.academicYearForDate(date).slice(0,4));
  const rows=(await db.query(`SELECT s.id,s."studentName" AS name,COALESCE(change.old_class,
       CASE WHEN p.start_year=$2 AND NOT p.completed THEN s."classSection" ELSE h.class_section END) AS class_section
    FROM students s JOIN student_session_profiles p ON p.user_email=s.user_email AND p.student_id=s.id
    LEFT JOIN student_session_history h ON h.user_email=s.user_email AND h.student_id=s.id AND h.start_year=$2
    LEFT JOIN LATERAL (
      SELECT a.before_data->>'classSection' AS old_class FROM audit_events a
      WHERE a.user_email=s.user_email AND a.student_id=s.id AND a.entity_type='student' AND a.action='edited'
       AND a.before_data->>'classSection' IS NOT NULL AND a.after_data->>'classSection' IS NOT NULL
       AND a.before_data->>'classSection'<>a.after_data->>'classSection'
       AND a.created_at >= (($3::date+1)::timestamp AT TIME ZONE 'Asia/Kolkata')
       AND a.created_at < (make_date($2+1,4,1)::timestamp AT TIME ZONE 'Asia/Kolkata')
      ORDER BY a.created_at,a.id LIMIT 1
    ) change ON true
    WHERE s.user_email=$1 AND ((p.start_year=$2 AND NOT p.completed) OR h.student_id IS NOT NULL)
      AND (p.admission_year IS NULL OR p.admission_year<=$2)
      AND (p.admission_date IS NULL OR p.admission_date<=$3)
      AND ($4::text IS NULL OR NOT EXISTS(SELECT 1 FROM portal_student_attendance r WHERE r.user_email=s.user_email
       AND r.student_id=s.id AND r.attendance_date=$3 AND r.class_key<>$4))
    ORDER BY s."studentName",s.id`,[email,year,date,classKey])).rows;
  // Passing null is used only by the school admin to discover historical
  // class options; class-specific teacher reads still use the exact class.
  return rows.filter(x=>classKey==null||norm(x.class_section)===classKey).map(({id,name,class_section})=>({id,name,class_key:norm(class_section),status:null,teacher_name:null,updated_at:null}));
 }
 async function attendanceRows(email,classKey,date,db=pool,includeArchived=true){
  const [active,marked]=await Promise.all([classRoster(email,classKey,date,db),db.query('SELECT '+attendanceColumns+' FROM portal_student_attendance WHERE user_email=$1 AND class_key=$2 AND attendance_date=$3 ORDER BY student_name,student_id',[email,classKey,date])]);
  const saved=new Map(marked.rows.map(r=>[r.id,r]));
  const result=active.map(row=>saved.get(row.id)||row);
  if(includeArchived){const ids=new Set(active.map(x=>x.id));for(const row of marked.rows)if(!ids.has(row.id))result.push(row);}
  return result.sort((a,b)=>a.name.localeCompare(b.name)||a.id.localeCompare(b.id));
 }
 admin('get','/class-teacher',async email=>{
  await rollSync(email);
  const [staff,cls,teachers]=await Promise.all([pool.query('SELECT id,name,staff_code FROM staff_attendance_people WHERE user_email=$1 AND NOT archived ORDER BY name,staff_code',[email]),classes(email),classTeacherList(email)]);
  return {staff:staff.rows,classes:cls,classTeachers:teachers,demo:email==='demo@school.com'};
 });
 admin('post','/class-teacher',async(email,req)=>{
  const classKey=norm(req.body?.classKey),staffId=clean(req.body?.staffId),expected=req.body?.expectedStaffId;
  if(!classKey||classKey.length>80||!staffId||staffId.length>256)throw fail('Choose a class and active teacher.');
  if(expected!==undefined&&expected!==null&&(typeof expected!=='string'||!expected||expected.length>256))throw fail('Invalid expected teacher assignment.');
  return school.transaction(pool,async c=>{
   await classTeacherLock(c,email);
   if(!(await classes(email,c)).includes(classKey)||!await getMember(c,email,'staff',staffId))throw fail('Choose a valid class and active staff member in your school.');
   // Compare against the active assignment the admin actually reviewed. Old
   // clients may omit this token; identical successful retries do not rewrite.
   const current=await activeClassTeacher(c,email,classKey);
   if(current===staffId)return {saved:true};
   if(expected!==undefined&&expected!==current)throw changedTeacher();
   await c.query(`INSERT INTO portal_class_teachers(user_email,class_key,staff_id) VALUES($1,$2,$3)
    ON CONFLICT(user_email,class_key) DO UPDATE SET staff_id=excluded.staff_id,updated_at=now()`,[email,classKey,staffId]);
   return {saved:true};
  });
 });
 admin('delete','/class-teacher',async(email,req)=>{
  const classKey=norm(req.query.classKey),expected=req.query.expectedStaffId;if(!classKey||classKey.length>80)throw fail('Choose a class.');
  if(expected!==undefined&&(typeof expected!=='string'||!expected||expected.length>256))throw fail('Invalid expected teacher assignment.');
  return school.transaction(pool,async c=>{
   await classTeacherLock(c,email);
   if(expected!==undefined){
    const current=await activeClassTeacher(c,email,classKey);
    if(current===null)return {deleted:false};
    if(current!==expected)throw changedTeacher();
   }
   const r=await c.query('DELETE FROM portal_class_teachers WHERE user_email=$1 AND class_key=$2',[email,classKey]);return {deleted:r.rowCount>0};
  });
 });
 admin('get','/student-attendance',async(email,req)=>{
  await rollSync(email);const date=attendanceDate(req.query.date),today=school.todayInIndia();
  const [current,recorded,assigned,historical]=await Promise.all([classes(email),pool.query('SELECT DISTINCT class_key FROM portal_student_attendance WHERE user_email=$1 AND attendance_date=$2',[email,date]),classTeacherList(email),date===today?Promise.resolve([]):classRoster(email,null,date)]);
  // A formerly offered custom class with no saved attendance on the selected
  // date must remain discoverable when its historical roster is reconstructable.
  const available=[...new Set([...current,...recorded.rows.map(x=>x.class_key),...historical.map(x=>x.class_key).filter(Boolean),...assigned.map(x=>x.class_key)])];
  const classKey=norm(req.query.classKey)||assigned[0]?.class_key||recorded.rows[0]?.class_key||available[0]||'';
  if(classKey&&!available.includes(classKey))throw fail('Choose a valid class.');
  const students=classKey?await attendanceRows(email,classKey,date):[];
  const recordedTeachers=[...new Set(students.map(x=>x.teacher_name).filter(Boolean))];
  const teacher_name=recordedTeachers.join(', ')||(date===today?assigned.find(x=>x.class_key===classKey)?.teacher_name:'')||null;
  return {date,today,classes:available,classKey,teacher_name,students,demo:email==='demo@school.com'};
 });
 // Admin corrections update the same day's canonical attendance row that both
 // member portals read. A class teacher need not have been assigned.
 // Accept a whole class in one atomic transaction. The prior single-row
 // request stays compatible with older installed clients and API tests.
 admin('post','/student-attendance',async(email,req)=>{
  const body=req.body||{},{date,editPast}=body,classKey=norm(body.classKey);
  const statuses=['Present','Absent','Not marked'],entries=Object.hasOwn(body,'entries')?body.entries:[{studentId:body.studentId,status:body.status,expectedStatus:body.expectedStatus,expectedUpdatedAt:body.expectedUpdatedAt}];
  if(!date||attendanceDate(date)!==date||!classKey||classKey.length>80||!Array.isArray(entries)||entries.length<1||entries.length>1000)throw fail('Choose a valid class, date and attendance entries.');
  const seen=new Set();
  for(const e of entries){
   if(!e||typeof e.studentId!=='string'||!e.studentId||e.studentId.length>256||seen.has(e.studentId)||!statuses.includes(e.status)||!(e.expectedStatus===null||statuses.includes(e.expectedStatus))||!(e.expectedUpdatedAt===null||typeof e.expectedUpdatedAt==='string'&&Number.isFinite(Date.parse(e.expectedUpdatedAt))))throw fail('Choose a valid student and attendance status. Duplicate students are not allowed.');
   seen.add(e.studentId);
  }
  if(date!==school.todayInIndia()&&editPast!==true)throw fail('Enable Past Attendance Changes before saving a previous date.',403);
  return school.transaction(pool,async c=>{
   await c.query('SELECT pg_advisory_xact_lock(hashtext($1))',[email]);
   await platformAccess.assertAdminSession(c,email,req.user.sid);
   await platform.assertUnlocked(c,email,'student_attendance');
   await academic.ensure(c,email);
   await classTeacherLock(c,email);
   const roster=new Map((await attendanceRows(email,classKey,date,c)).map(row=>[row.id,row]));
   const changed=[],unchanged=[];
   // Validate every selected row before writing any. A stale or wrong-class
   // entry rejects the entire batch; identical retries never duplicate audits.
   for(const e of entries){
    const old=roster.get(e.studentId);
    if(!old)throw fail('Student not found in this class on the selected date. Refresh and choose the correct student.',403);
    if(old.status===e.status){unchanged.push(old);continue;}
    const previousTime=old.updated_at?new Date(old.updated_at).toISOString():null;
    const expectedTime=e.expectedUpdatedAt===null?null:new Date(e.expectedUpdatedAt).toISOString();
    if(old.status!==e.expectedStatus||previousTime!==expectedTime)throw fail('Attendance changed while you were editing. Refresh and try again.',409);
    changed.push({old,status:e.status});
   }
   if(!changed.length)return {saved:0,updates:unchanged};
   const studentIds=changed.map(x=>x.old.id);
   const existing=(await c.query('SELECT student_id,class_key FROM portal_student_attendance WHERE user_email=$1 AND attendance_date=$2 AND student_id=ANY($3::text[]) FOR UPDATE',[email,date,studentIds])).rows;
   if(existing.some(r=>r.class_key!==classKey))throw fail('Student attendance belongs to another class on this date. Refresh and try again.',409);
   const priorIds=new Set(existing.map(r=>r.student_id));
   const current=await c.query(`INSERT INTO portal_student_attendance(user_email,student_id,attendance_date,class_key,student_name,staff_id,teacher_name,status)
    SELECT $1,x.id,$2,$3,x.name,'','School Admin',x.status FROM unnest($4::text[],$5::text[],$6::text[]) x(id,name,status)
    ON CONFLICT(user_email,student_id,attendance_date) DO UPDATE SET status=excluded.status,staff_id=excluded.staff_id,teacher_name=excluded.teacher_name,updated_at=now()
    WHERE portal_student_attendance.class_key=excluded.class_key RETURNING ${attendanceColumns}`,[email,date,classKey,studentIds,changed.map(x=>x.old.name),changed.map(x=>x.status)]);
   if(current.rowCount!==changed.length)throw fail('Attendance changed. Refresh and try again.',409);
   const snapshot=await c.query(`INSERT INTO portal_student_attendance(user_email,student_id,attendance_date,class_key,student_name,staff_id,teacher_name,status)
    SELECT $1,x.id,$2,$3,x.name,'','','Not marked' FROM unnest($4::text[],$5::text[]) x(id,name)
    ON CONFLICT(user_email,student_id,attendance_date) DO NOTHING RETURNING ${attendanceColumns}`,[email,date,classKey,[...roster.keys()],[...roster.values()].map(x=>x.name)]);
   const audit=changed.map(({old,status})=>({action:priorIds.has(old.id)?'edited':'added',entity_id:old.id+':'+date,student_id:old.id,student_name:old.name,summary:'Student attendance · '+old.name+' · '+date+' · '+(old.status||'Not marked')+' → '+status,
    before_data:{attendance_date:date,status:old.status,recorded_by:old.teacher_name},after_data:{attendance_date:date,status,recorded_by:'School Admin'}}));
   await c.query(`INSERT INTO audit_events(user_email,actor_email,category,action,entity_type,entity_id,student_id,student_name,class_section,summary,before_data,after_data)
    SELECT $1,$1,'student',x.action,'student_attendance',x.entity_id,x.student_id,x.student_name,$2,x.summary,x.before_data,x.after_data
    FROM jsonb_to_recordset($3::jsonb) x(action text,entity_id text,student_id text,student_name text,summary text,before_data jsonb,after_data jsonb)`,[email,classKey,JSON.stringify(audit)]);
   return {saved:current.rowCount,updates:[...current.rows,...snapshot.rows,...unchanged]};
  });
 });
 admin('get','',async email=>{
  await rollSync(email);await ensureExisting(email);
  const [staff,students,assignments,qr,cls,classTeachers]=await Promise.all([
   pool.query(`SELECT p.id,p.name,p.staff_code,r.roll_number,(c.member_id IS NOT NULL AND NOT r.login_disabled) AS enabled,(c.member_id IS NOT NULL AND NOT r.login_disabled) AS initial_available FROM staff_attendance_people p JOIN portal_roll_numbers r ON r.user_email=p.user_email AND r.role='staff' AND r.member_id=p.id LEFT JOIN portal_credentials c ON c.user_email=p.user_email AND c.role='staff' AND c.member_id=p.id WHERE p.user_email=$1 AND NOT p.archived ORDER BY p.name`,[email]),
   pool.query(`SELECT s.id,s."studentName" AS name,s."fatherName" AS father,s."classSection" AS class_section,r.roll_number,(c.member_id IS NOT NULL) AS enabled,(c.temporary_password IS NOT NULL) AS initial_available FROM students s JOIN student_session_profiles p ON p.user_email=s.user_email AND p.student_id=s.id JOIN portal_roll_numbers r ON r.user_email=s.user_email AND r.role='student' AND r.member_id=s.id LEFT JOIN portal_credentials c ON c.user_email=s.user_email AND c.role='student' AND c.member_id=s.id WHERE s.user_email=$1 AND NOT p.completed ORDER BY s."classSection",s."studentName"`,[email]),
   pool.query(`SELECT a.*,p.name AS teacher_name FROM portal_assignments a JOIN staff_attendance_people p ON p.user_email=a.user_email AND p.id=a.staff_id AND NOT p.archived WHERE a.user_email=$1 AND a.session_year=$2 ORDER BY a.class_key,a.subject_name`,[email,academic.yearForDate()]),
   pool.query('SELECT qr_image FROM portal_school_config WHERE user_email=$1',[email]),classes(email),classTeacherList(email)]);
  const l=await platform.locks(pool,email);return {schoolEmail:email,staff:staff.rows,students:students.rows,assignments:l.has('homework')?[]:assignments.rows,classTeachers:l.has('student_attendance')?[]:classTeachers,qr:l.has('fee_qr')?null:qr.rows[0]?.qr_image||null,classes:cls,locked:[...l],demo:email==='demo@school.com',year:academic.yearLabel(academic.yearForDate())};
 });
 admin('post','/credential',async(email,req)=>{
  const {role,memberId,action}=req.body||{};if(!roleOK(role)||!memberId||!['issue','reveal','reset','disable'].includes(action))throw fail('Choose a member and credential action.');
  await platform.assertUnlocked(pool,email,platform.roleFeature(role));
  return school.transaction(pool,async c=>{
   await c.query('SELECT pg_advisory_xact_lock(hashtext($1))',['portal:'+email]);
   if(!await getMember(c,email,role,memberId))throw fail('Active member not found.',404);
   if(action==='disable'){await c.query('UPDATE portal_roll_numbers SET login_disabled=true WHERE user_email=$1 AND role=$2 AND member_id=$3',[email,role,memberId]);await c.query('DELETE FROM portal_credentials WHERE user_email=$1 AND role=$2 AND member_id=$3',[email,role,memberId]);return {disabled:true};}
   if(action==='issue'||action==='reset'){await c.query('UPDATE portal_roll_numbers SET login_disabled=false WHERE user_email=$1 AND role=$2 AND member_id=$3',[email,role,memberId]);await credential(c,email,role,memberId,action==='reset');}
   const roll=(await c.query('SELECT roll_number,login_disabled FROM portal_roll_numbers WHERE user_email=$1 AND role=$2 AND member_id=$3',[email,role,memberId])).rows[0];
   if(role==='staff'){
    const active=(await c.query('SELECT 1 FROM portal_credentials WHERE user_email=$1 AND role=$2 AND member_id=$3',[email,role,memberId])).rowCount;
    if(!active||roll.login_disabled)throw fail('Staff login is disabled. Generate its password to enable access.',409);
    // A staff password is the assigned roll by policy, not a recoverable
    // private or temporary secret. Viewing that value never resets sessions.
    return {password:roll.roll_number,rollNumber:roll.roll_number,passwordIsRollNumber:true};
   }
   const r=(await c.query('SELECT temporary_password FROM portal_credentials WHERE user_email=$1 AND role=$2 AND member_id=$3 FOR UPDATE',[email,role,memberId])).rows[0];
   if(!r?.temporary_password)throw fail('Initial password is unavailable. Reset to issue a new one.',409);
   const password=open(r.temporary_password,email,role,memberId);
   await c.query('UPDATE portal_credentials SET temporary_password=NULL WHERE user_email=$1 AND role=$2 AND member_id=$3',[email,role,memberId]);
   return {password,rollNumber:roll.roll_number,passwordIsRollNumber:password===roll.roll_number};
  });
 });
 // Cursor batches finish within ordinary HTTP timeouts even for large schools.
 // Already-converted credentials remain active; intentionally disabled accounts stay disabled.
 admin('post','/student-passwords/bulk',async(email,req)=>{
  await platform.assertUnlocked(pool,email,'student_portal');
  const after=req.body?.after??'';if(typeof after!=='string'||after.length>256)throw fail('Invalid student cursor.');
  if(!after)await rollSync(email);
  return school.transaction(pool,async c=>{
   await c.query('SELECT pg_advisory_xact_lock(hashtext($1))',['portal:'+email]);
   const rows=(await c.query(`SELECT s.id,s."fatherName" AS father,r.roll_number,r.login_disabled,
       pcreds.member_id AS credential_id,pcreds.student_lookup,pcreds.must_change
       FROM students s JOIN student_session_profiles p ON p.user_email=s.user_email AND p.student_id=s.id
       JOIN portal_roll_numbers r ON r.user_email=s.user_email AND r.role='student' AND r.member_id=s.id
       LEFT JOIN portal_credentials pcreds ON pcreds.user_email=s.user_email AND pcreds.role='student' AND pcreds.member_id=s.id
       WHERE s.user_email=$1 AND NOT p.completed AND s.id>$2 ORDER BY s.id LIMIT 21`,[email,after])).rows;
   const batch=rows.slice(0,20),counts={generated:0,converted:0,already:0,disabled:0,missingFather:0,processed:batch.length};
   const changes=[];
   for(const row of batch){
    if(row.login_disabled){counts.disabled++;continue;}
    if(!clean(row.father)){counts.missingFather++;continue;}
    const fingerprint=lookup(row.roll_number);
    if(row.credential_id&&row.student_lookup===fingerprint&&!row.must_change){counts.already++;continue;}
    changes.push({...row,fingerprint});
    if(row.credential_id)counts.converted++;else counts.generated++;
   }
   if(changes.length){
    // Preserve bcrypt work factor while hashing in the worker pool. A single
    // parameterised write and one revocation replace per-student DB round trips.
    const hashes=await Promise.all(changes.map(row=>bcrypt.hash(row.roll_number,10)));
    const ids=changes.map(row=>row.id),fingerprints=changes.map(row=>row.fingerprint);
    await c.query(`INSERT INTO portal_credentials(user_email,role,member_id,password_hash,student_lookup,temporary_password,must_change)
     SELECT $1,'student',x.id,x.hash,x.fingerprint,NULL,false FROM unnest($2::text[],$3::text[],$4::text[]) AS x(id,hash,fingerprint)
     ON CONFLICT(user_email,role,member_id) DO UPDATE SET password_hash=excluded.password_hash,
      student_lookup=excluded.student_lookup,temporary_password=NULL,must_change=false,updated_at=now()`,[email,ids,hashes,fingerprints]);
    await c.query("DELETE FROM portal_sessions WHERE user_email=$1 AND role='student' AND member_id=ANY($2::text[])",[email,ids]);
   }
   return {...counts,next:rows.length>20?batch[batch.length-1].id:null};
  });
 });
 // Normal bulk checks permanent roll hashes and converts stale legacy
 // hashes. Force explicitly reissues the same roll value and revokes sessions.
 // Every force page is journaled so replay cannot reset accounts twice.
 admin('post','/staff-passwords/bulk',async(email,req)=>{
  await platform.assertUnlocked(pool,email,'staff_portal');
  // A browser may renew its bearer during a multi-page reset. The
  // requested school must still match the authenticated account on every page.
  if(req.body?.expectedSchool!==undefined&&req.body.expectedSchool!==email)throw fail('The school account changed. Return to the original school to resume this operation.',409);
  const after=req.body?.after??'',mode=req.body?.mode??'generate',regenerate=mode==='regenerate',operationId=req.body?.operationId;
  if(typeof after!=='string'||after.length>256||after.includes('\0')||!['generate','regenerate'].includes(mode))throw fail('Invalid staff password request.');
  if(regenerate&&(req.body?.confirm!==true||typeof operationId!=='string'||!/^([a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12})$/i.test(operationId)))throw fail('Confirm regeneration of all active staff passwords.');
  return school.transaction(pool,async c=>{
   // Serialize school access, staff archive/creation and portal credential management.
   await c.query('SELECT pg_advisory_xact_lock(hashtext($1))',[email]);
   await c.query('SELECT pg_advisory_xact_lock(hashtext($1))',['attendance:'+email]);
   await c.query('SELECT pg_advisory_xact_lock(hashtext($1))',['portal:'+email]);
   await platformAccess.assertAdminSession(c,email,req.user.sid);
   await platform.assertUnlocked(c,email,'staff_portal');
   if(regenerate){
    const latest=(await c.query("SELECT operation_id FROM portal_staff_password_runs WHERE user_email=$1 AND cursor='' ORDER BY sequence DESC LIMIT 1",[email])).rows[0];
    const started=(await c.query("SELECT 1 FROM portal_staff_password_runs WHERE user_email=$1 AND operation_id=$2 AND cursor=''",[email,operationId])).rowCount;
    if(started){
     if(latest?.operation_id!==operationId.toLowerCase())throw fail('This regeneration was superseded by a newer one. Refresh Staff Login Accounts.',409);
     const previous=(await c.query('SELECT result FROM portal_staff_password_runs WHERE user_email=$1 AND operation_id=$2 AND cursor=$3',[email,operationId,after])).rows[0]?.result;
     if(previous)return previous;
     const last=(await c.query('SELECT result FROM portal_staff_password_runs WHERE user_email=$1 AND operation_id=$2 ORDER BY sequence DESC LIMIT 1',[email,operationId])).rows[0]?.result;
     if(!last?.next||last.next!==after)throw fail('Invalid regeneration cursor. Resume the same operation from its beginning.',409);
    }else if(after)throw fail('Regeneration has not started. Resume the same operation from its beginning.',409);
   }
   const rows=(await c.query(`SELECT p.id,r.login_disabled,r.roll_number FROM staff_attendance_people p
    JOIN portal_roll_numbers r ON r.user_email=p.user_email AND r.role='staff' AND r.member_id=p.id
    WHERE p.user_email=$1 AND NOT p.archived AND p.id>$2 ORDER BY p.id LIMIT 21 FOR UPDATE OF p,r`,[email,after])).rows;
   const batch=rows.slice(0,20),counts={generated:0,reset:0,pending:0,disabled:0,processed:batch.length};
   const credentials=new Map((await c.query(`SELECT member_id,password_hash,temporary_password,must_change FROM portal_credentials
    WHERE user_email=$1 AND role='staff' AND member_id=ANY($2::text[]) FOR UPDATE`,[email,batch.map(r=>r.id)])).rows.map(r=>[r.member_id,r]));
   const changes=[];
   // Password hashes remain one-way; never persist a recoverable staff secret.
   const already=new Set(regenerate?[]:(await Promise.all(batch.filter(r=>!r.login_disabled).map(async row=>{
    const current=credentials.get(row.id);
    return current&&!current.must_change&&!current.temporary_password&&await bcrypt.compare(row.roll_number,current.password_hash)?row.id:null;
   }))).filter(Boolean));
   for(const row of batch){
    if(row.login_disabled){counts.disabled++;continue;}
    const current=credentials.get(row.id);
    if(already.has(row.id)){counts.pending++;continue;}
    if(!/^\d{12}$/.test(row.roll_number||''))throw fail('Staff roll number is unavailable. Refresh Staff Database and try again.');
    changes.push({id:row.id,pass:row.roll_number,existing:!!current});
   }
   if(changes.length){
    const hashes=await Promise.all(changes.map(row=>bcrypt.hash(row.pass,10)));
    // Staff roll numbers are already available to the authorized school;
    // the bulk endpoint never returns individual credentials.
    const written=(await c.query(`INSERT INTO portal_credentials(user_email,role,member_id,password_hash,student_lookup,temporary_password,must_change)
     SELECT $1,'staff',x.id,x.hash,NULL,NULL,false FROM unnest($2::text[],$3::text[]) x(id,hash)
     ON CONFLICT(user_email,role,member_id) DO UPDATE SET password_hash=excluded.password_hash,student_lookup=NULL,
      temporary_password=NULL,must_change=false,updated_at=now()
      WHERE $4::boolean OR portal_credentials.member_id=ANY($5::text[])
     RETURNING member_id`,[email,changes.map(r=>r.id),hashes,regenerate,changes.filter(r=>r.existing).map(r=>r.id)])).rows;
    const writtenIds=new Set(written.map(r=>r.member_id));
    for(const row of changes){if(!writtenIds.has(row.id))counts.pending++;else if(row.existing)counts.reset++;else counts.generated++;}
    if(writtenIds.size)await c.query("DELETE FROM portal_sessions WHERE user_email=$1 AND role='staff' AND member_id=ANY($2::text[])",[email,[...writtenIds]]);
   }
   const result={...counts,next:rows.length>20?batch[batch.length-1].id:null};
   if(regenerate)await c.query('INSERT INTO portal_staff_password_runs(user_email,operation_id,cursor,result) VALUES($1,$2,$3,$4::jsonb)',[email,operationId,after,JSON.stringify(result)]);
   return result;
  });
 });
 function reportDate(value){const date=clean(value)||school.todayInIndia();if(!school.dateOK(date)||date>school.todayInIndia())throw fail('Choose a valid report date, not a future date.');return date;}
 const reportColumns="staff_id,report_date::text AS report_date,class_key,subject_name,teacher_name,details,created_at,updated_at";
 admin('get','/daily-reports',async(email,req)=>{
  const date=reportDate(req.query.date);
  const [staff,reports]=await Promise.all([
   pool.query("SELECT id,name,staff_code,archived FROM staff_attendance_people WHERE user_email=$1 AND NOT archived ORDER BY name,staff_code",[email]),
   pool.query('SELECT '+reportColumns+' FROM portal_daily_reports WHERE user_email=$1 AND report_date=$2 ORDER BY teacher_name,class_key,subject_name',[email,date])
  ]);
  const people=new Map(staff.rows.map(p=>[p.id,{...p,reports:[]}]));
  for(const report of reports.rows){
   if(!people.has(report.staff_id))people.set(report.staff_id,{id:report.staff_id,name:report.teacher_name,staff_code:'',archived:true,reports:[]});
   people.get(report.staff_id).reports.push(report);
  }
  return {date,today:school.todayInIndia(),staff:[...people.values()].sort((a,b)=>a.name.localeCompare(b.name)||a.id.localeCompare(b.id))};
 });
 // Admin-only read of canonical homework. Filter by publication day in IST,
 // not the student's due date. No change to staff/student homework publishing.
 admin('get','/class-homework',async(email,req)=>{
  await platform.assertUnlocked(pool,email,'homework');
  const date=reportDate(req.query.date),yr=calendar.startYear(date),whole=req.query.scope==='session';
  if(req.query.scope!==undefined&&!['day','session'].includes(req.query.scope))throw fail('Choose a valid homework period.');
  const [current,historical]=await Promise.all([classes(email),pool.query('SELECT DISTINCT class_key FROM portal_homework WHERE user_email=$1 AND session_year=$2 ORDER BY class_key',[email,yr])]);
  const available=[...new Set([...current,...historical.rows.map(r=>r.class_key)])],classKey=norm(req.query.classKey);
  if(classKey&&!available.includes(classKey))throw fail('Choose a valid class.');
  const year=academic.yearLabel(yr),base={date,today:school.todayInIndia(),year,classes:available,classKey,scope:whole?'session':'day'};
  if(!classKey)return {...base,subjects:[],homework:[]};
  const [configured,rows,assignments]=await Promise.all([
   subjectsFor(email,classKey),
   pool.query(`SELECT id,staff_id,subject_key,subject_name,teacher_name,title,details,due_date::text AS due_date,
    (created_at AT TIME ZONE 'Asia/Kolkata')::date::text AS published_date,created_at
    FROM portal_homework WHERE user_email=$1 AND session_year=$2 AND class_key=$3
    AND ($4::boolean OR (created_at>=($5::date::timestamp AT TIME ZONE 'Asia/Kolkata') AND created_at<(($5::date+1)::timestamp AT TIME ZONE 'Asia/Kolkata')))
    ORDER BY subject_key,created_at DESC,id`,[email,yr,classKey,whole,date]),
   pool.query(`SELECT a.subject_key,p.name AS teacher_name FROM portal_assignments a JOIN staff_attendance_people p
    ON p.user_email=a.user_email AND p.id=a.staff_id AND NOT p.archived
    WHERE a.user_email=$1 AND a.session_year=$2 AND a.class_key=$3 ORDER BY p.name,p.id`,[email,yr,classKey])
  ]);
  const subjects=configured.map(name=>({key:norm(name),name,configured:true,assignedStaff:assignments.rows.filter(a=>a.subject_key===norm(name)).map(a=>a.teacher_name)}));
  // Retired subjects remain visible if they have an actual saved entry.
  // Do not treat them as pending, or fabricate a staff assignment.
  const keys=new Set(subjects.map(s=>s.key));
  for(const h of rows.rows)if(!keys.has(h.subject_key)){keys.add(h.subject_key);subjects.push({key:h.subject_key,name:h.subject_name,configured:false,assignedStaff:[]});}
  return {...base,subjects,homework:rows.rows};
 });
 admin('get','/staff-view/:id',async(email,req)=>{
  const member=await getMember(pool,email,'staff',req.params.id);if(!member)throw fail('Staff not found.',404);
  const yr=academic.yearForDate(),[assignments,homework]=await Promise.all([pool.query('SELECT class_key,subject_name FROM portal_assignments WHERE user_email=$1 AND staff_id=$2 AND session_year=$3',[email,member.id,yr]),pool.query('SELECT id,class_key,subject_name,title,details,due_date FROM portal_homework WHERE user_email=$1 AND staff_id=$2 AND session_year=$3 ORDER BY created_at DESC',[email,member.id,yr])]);const l=await platform.locks(pool,email);return {member,photo:await staffPhoto(email,member.id),assignments:l.has('homework')?[]:assignments.rows,classTeacherClasses:l.has('student_attendance')?[]:await teacherClasses(email,member.id),homework:l.has('homework')?[]:homework.rows};
 });
 admin('put','/qr',async(email,req)=>{
  const qr=req.body?.qr;if(qr!==null){if(typeof qr!=='string'||qr.length>1400000||!/^data:image\/(png|jpeg);base64,[A-Za-z0-9+/=]+$/.test(qr))throw fail('Upload a PNG or JPEG QR image under 1 MB.');const b=Buffer.from(qr.split(',')[1],'base64');if(b.length>1024*1024||!(qr.startsWith('data:image/png')&&b.subarray(0,8).equals(Buffer.from([137,80,78,71,13,10,26,10]))||qr.startsWith('data:image/jpeg')&&b[0]===255&&b[1]===216))throw fail('Invalid QR image.');}
  await pool.query('INSERT INTO portal_school_config(user_email,qr_image) VALUES($1,$2) ON CONFLICT(user_email) DO UPDATE SET qr_image=excluded.qr_image',[email,qr]);return {saved:true};
 });
 admin('post','/assignment',async(email,req)=>{
  const staffId=clean(req.body?.staffId),classKey=norm(req.body?.classKey),subject=clean(req.body?.subject);
  if(!subject||subject.length>80||!await getMember(pool,email,'staff',staffId)||!(await classes(email)).includes(classKey))throw fail('Choose an active staff member, valid class and subject.');
  const allowed=(await subjectsFor(email,classKey)).find(x=>norm(x)===norm(subject));
  if(!allowed)throw fail('Choose a subject configured for this class.');
  await pool.query('INSERT INTO portal_assignments(user_email,id,staff_id,session_year,class_key,subject_key,subject_name) VALUES($1,$2,$3,$4,$5,$6,$7) ON CONFLICT DO NOTHING',[email,crypto.randomUUID(),staffId,academic.yearForDate(),classKey,norm(allowed),allowed]);return {saved:true};
 });
 admin('delete','/assignment/:id',async(email,req)=>{await pool.query('DELETE FROM portal_assignments WHERE user_email=$1 AND id=$2',[email,req.params.id]);return {deleted:true};});
 const attempts=new Map();
 function limit(req){const k=(req.ip||'unknown')+'|'+(req.body?.role==='staff'?clean(req.body?.rollNumber).slice(0,20):loginName(req.body?.studentName).slice(0,100)+'|'+loginName(req.body?.fatherName).slice(0,100)),now=Date.now();if(attempts.size>10000)for(const [id,v] of attempts)if(v.until<now)attempts.delete(id);const r=attempts.get(k);if(!r||r.until<now){if(attempts.size>20000)throw fail('Try again later.',429);attempts.set(k,{n:1,until:now+60000});}else if(++r.n>12)throw fail('Too many login attempts. Wait one minute.',429);}
 app.post('/api/portal/login',respond(async(req,res)=>{
  limit(req);const {role,password}=req.body||{};if(!roleOK(role)||typeof password!=='string'||password.length<8||Buffer.byteLength(password)>72)throw fail('Invalid login details.',401);
  let row,roll;
  if(role==='staff'){
   roll=clean(req.body.rollNumber);
   // The assigned roll is the staff credential by policy. Old private/random
   // password values must never authenticate, even before explicit bulk reset.
   if(!/^\d{12}$/.test(roll)||password!==roll)throw fail('Invalid login details.',401);
   row=(await pool.query(`SELECT c.* FROM portal_roll_numbers r JOIN portal_credentials c USING(user_email,role,member_id)
    JOIN staff_attendance_people p ON p.user_email=r.user_email AND p.id=r.member_id AND NOT p.archived
    WHERE r.role='staff' AND r.roll_number=$1 AND NOT r.login_disabled`,[roll])).rows[0];
  }else row=(await pool.query("SELECT * FROM portal_credentials WHERE role='student' AND student_lookup=$1",[lookup(password)])).rows[0];
  if(!row||row.user_email==='demo@school.com'||role==='student'&&!await bcrypt.compare(password,row.password_hash))throw fail('Invalid login details.',401);
  whiteLabel.assertSchool(req,row.user_email);
  await platformAccess.assertActive(pool,row.user_email);
  await platform.assertUnlocked(pool,row.user_email,platform.roleFeature(role));
  await rollSync(row.user_email);const member=await getMember(pool,row.user_email,role,row.member_id);
  if(!member||role==='student'&&(loginName(member.name)!==loginName(req.body.studentName)||loginName(member.father)!==loginName(req.body.fatherName)))throw fail('Invalid login details.',401);
  // Normalize a legacy staff hash only on an authenticated roll login. No
  // mass credential reset on deploy and no old private-password login path.
  const replacement=role==='staff'&&!await bcrypt.compare(roll,row.password_hash)?await bcrypt.hash(roll,10):null;
  const token=crypto.randomBytes(32).toString('base64url');
  await school.transaction(pool,async c=>{
   if(role==='staff'){
    await c.query('SELECT pg_advisory_xact_lock(hashtext($1))',[row.user_email]);
    await c.query('SELECT pg_advisory_xact_lock(hashtext($1))',['attendance:'+row.user_email]);
    await c.query('SELECT pg_advisory_xact_lock(hashtext($1))',['portal:'+row.user_email]);
    await platform.assertUnlocked(c,row.user_email,'staff_portal');
    const enabled=await c.query(`SELECT 1 FROM portal_roll_numbers r JOIN staff_attendance_people p ON p.user_email=r.user_email AND p.id=r.member_id AND NOT p.archived
     WHERE r.user_email=$1 AND r.role='staff' AND r.member_id=$2 AND r.roll_number=$3 AND NOT r.login_disabled FOR UPDATE OF r,p`,[row.user_email,row.member_id,roll]);
    if(!enabled.rowCount)throw fail('Staff login is no longer active.',401);
   }
   await platformAccess.assertActive(c,row.user_email);
   const current=(await c.query('SELECT password_hash FROM portal_credentials WHERE user_email=$1 AND role=$2 AND member_id=$3 FOR UPDATE',[row.user_email,role,row.member_id])).rows[0];
   if(current?.password_hash!==row.password_hash)throw fail('Credentials changed. Try again.',401);
   if(role==='staff'){
    await c.query('UPDATE portal_credentials SET password_hash=COALESCE($4,password_hash),temporary_password=NULL,must_change=false WHERE user_email=$1 AND role=$2 AND member_id=$3',[row.user_email,role,row.member_id,replacement]);
    if(replacement)await c.query("DELETE FROM portal_sessions WHERE user_email=$1 AND role='staff' AND member_id=$2",[row.user_email,row.member_id]);
   }else await c.query('UPDATE portal_credentials SET temporary_password=NULL WHERE user_email=$1 AND role=$2 AND member_id=$3',[row.user_email,role,row.member_id]);
   await c.query("DELETE FROM portal_sessions WHERE expires_at<=now()");
   await c.query("INSERT INTO portal_sessions(token_hash,user_email,role,member_id,expires_at) VALUES($1,$2,$3,$4,now()+interval '365 days')",[sessionHash(token),row.user_email,role,row.member_id]);await platformActivity.recordLogin(c,row.user_email,role);
  });
  const previous=devices.read(req,role);if(previous)await pool.query('DELETE FROM portal_sessions WHERE token_hash=$1 AND role=$2',[sessionHash(previous),role]);
  devices.set(res,role,token);return {token,role,mustChange:role==='staff'?false:row.must_change};
 }));
 async function identity(req,feature=null){
  const token=String(req.headers.authorization||'').replace(/^Bearer /,'');if(!/^[A-Za-z0-9_-]{43}$/.test(token))throw fail('Sign in again.',401);
  const tokenHash=sessionHash(token);
  const r=(await pool.query(`SELECT s.user_email,s.role,s.member_id,c.must_change,c.password_hash,COALESCE(us.academic_start_month,4) AS academic_start_month,COALESCE(us.regular_fee_modes,'{}'::jsonb) AS regular_fee_modes,${platformAccess.schoolColumns},
    ARRAY(SELECT l.feature FROM rf_school_feature_locks l WHERE l.user_email=s.user_email) AS locked
    FROM portal_sessions s JOIN portal_credentials c USING(user_email,role,member_id)
    LEFT JOIN rf_school_access_policy p ON p.user_email=s.user_email LEFT JOIN user_settings us ON us.email=s.user_email
    WHERE s.token_hash=$1 AND s.expires_at>now() AND (s.role<>'staff' OR EXISTS(SELECT 1 FROM portal_roll_numbers rn WHERE rn.user_email=s.user_email AND rn.role='staff' AND rn.member_id=s.member_id AND NOT rn.login_disabled))`,[tokenHash])).rows[0];if(!r)throw fail('Sign in again.',401);
  whiteLabel.assertSchool(req,r.user_email);
  platformAccess.assertPolicy(r);
  if(r.locked.includes(platform.roleFeature(r.role)))throw platform.lockedError(platform.roleFeature(r.role));
  const member=await getMember(pool,r.user_email,r.role,r.member_id);if(!member)throw fail('Account is no longer active.',401);
  // A previously authenticated staff device can continue without the former
  // first-login gate. Clear only this member's obsolete temporary state.
  if(r.role==='staff'&&r.must_change){
   const normalized=await pool.query("UPDATE portal_credentials SET must_change=false,temporary_password=NULL WHERE user_email=$1 AND role='staff' AND member_id=$2 AND password_hash=$3",[r.user_email,r.member_id,r.password_hash]);
   if(!normalized.rowCount)throw fail('Credentials changed. Sign in again.',401);
  }
  return {...r,must_change:r.role==='staff'?false:r.must_change,member,tokenHash};
 }
 const driverOnly=i=>i.role==='staff'&&require('./driver-location').isDriver(i.member);
 const memberRoute=(method,path,handler,allowChange=false)=>app[method]('/api/portal'+path,respond(async req=>{const i=await identity(req);if(i.must_change&&!allowChange)throw fail('Change your temporary password first.',403);if(driverOnly(i)&&path!=='/dashboard'&&!path.startsWith('/driver-location/')&&!['/driver-records/attendance','/driver-records/salary'].includes(path))throw fail('This section is unavailable to driver accounts.',403);const feature=platform.memberFeature(path);if(feature&&i.locked.includes(feature))throw platform.lockedError(feature);return calendar.run(i.academic_start_month,()=>handler(i,req),i.regular_fee_modes);}));
 require('./driver-location').install({pool,admin,memberRoute});
 require('./driver-records').install({pool,memberRoute});
 require('./fee-staff').install({admin,memberRoute,pool,platform,getMember});
 require('./staff-marks').install({pool,admin,memberRoute,classes,subjectsFor,rollSync});
 require('./school-supply').installMember({pool,memberRoute,service:app.locals.supplyRecords});
 require('./result-publication').install({pool,admin,memberRoute,classes,rollSync});
 app.post('/api/portal/resume',respond(async(req,res)=>{
  const role=req.body?.role;if(!roleOK(role))throw fail('Invalid portal role.');
  const token=devices.read(req,role);if(!token)throw fail('No saved session.',401);
  let i;try{i=await identity({schoolBrand:req.schoolBrand,headers:{authorization:'Bearer '+token}});if(i.role!==role)throw fail('Sign in again.',401);}catch(e){if(e.status===401||e.code==='SCHOOL_ACCESS_BLOCKED')devices.clear(res,role);throw e;}
  const result=await pool.query("UPDATE portal_sessions SET expires_at=now()+interval '365 days' WHERE token_hash=$1 AND expires_at>now()",[i.tokenHash]);
  if(!result.rowCount)throw fail('Sign in again.',401);
  devices.set(res,role,token);return {token,role,mustChange:i.must_change};
 }));
 app.post('/api/portal/logout',respond(async(req,res)=>{
  const role=req.body?.role, bearer=String(req.headers.authorization||'').replace(/^Bearer /,'');
  const scope=req.schoolBrand?.user_email||null;
  if(devices.valid(bearer)){
   const hash=sessionHash(bearer);
   const session=(await pool.query('SELECT user_email,role FROM portal_sessions WHERE token_hash=$1',[hash])).rows[0];
   if(session){whiteLabel.assertSchool(req,session.user_email);if(roleOK(role)&&session.role!==role)throw fail('Sign in again.',401);}
   const targetRole=roleOK(role)?role:session?.role;
   if(roleOK(targetRole)){
    await pool.query('DELETE FROM portal_sessions WHERE token_hash=$1 AND role=$2 AND ($3::text IS NULL OR user_email=$3)',[hash,targetRole,scope]);
    // A stale tab's token must not revoke a newer different member's cookie.
    const device=devices.read(req,targetRole);if(!device||device===bearer)devices.clear(res,targetRole);
   }
  }else if(roleOK(role)){
   const device=devices.read(req,role);
   if(device)await pool.query('DELETE FROM portal_sessions WHERE token_hash=$1 AND role=$2 AND ($3::text IS NULL OR user_email=$3)',[sessionHash(device),role,scope]);
   devices.clear(res,role);
  }
  return {ok:true};
 }));
 memberRoute('post','/password',async(i)=>{
  if(i.role==='staff')throw fail('Staff passwords are fixed to the assigned roll number and cannot be changed.',403);
  throw fail('Ask your school admin to reset your password.',403);
 },true);
 memberRoute('patch','/profile',async(i,req)=>{
  if(i.role!=='student')throw fail('Student access required.',403);
  const input=req.body;if(!input||typeof input!=='object'||Array.isArray(input))throw fail('Enter missing profile details.');
  const allowed=['motherName','mobileNumber','dob','address'],keys=Object.keys(input);
  if(!keys.length||keys.some(k=>!allowed.includes(k)))throw fail('Only blank contact, mother name and date of birth fields may be filled.',403);
  const limits={motherName:100,mobileNumber:30,dob:10,address:500},values={};
  for(const k of keys){if(typeof input[k]!=='string')throw fail('Enter valid profile details.');const v=input[k].trim();if(!v||v.length>limits[k]||v.includes('\0'))throw fail('Enter a valid '+k+'.');values[k]=v;}
  if([values.motherName,values.address].some(v=>v&&/^[=+@-]/.test(v)))throw fail('Enter plain text for your name and address.');
  if(values.mobileNumber&&(!/^\+?[0-9 ()-]+$/.test(values.mobileNumber)||values.mobileNumber.replace(/\D/g,'').length<7||values.mobileNumber.replace(/\D/g,'').length>15))throw fail('Enter a valid mobile number.');
  if(values.dob&&(!school.dateOK(values.dob)||values.dob>school.todayInIndia()))throw fail('Enter a valid date of birth, not a future date.');
  return school.transaction(pool,async c=>{
   await c.query('SELECT pg_advisory_xact_lock(hashtext($1))',[i.user_email]);await academic.ensure(c,i.user_email);
   const currentSession=await c.query("SELECT 1 FROM portal_sessions WHERE token_hash=$1 AND user_email=$2 AND role='student' AND member_id=$3 AND expires_at>now()",[i.tokenHash,i.user_email,i.member_id]);if(!currentSession.rowCount)throw fail('Sign in again.',401);
   const old=(await c.query('SELECT s.*,p.start_year,p.completed,p.admission_date::text,p.admission_date_precision FROM students s JOIN student_session_profiles p ON p.user_email=s.user_email AND p.student_id=s.id WHERE s.user_email=$1 AND s.id=$2 AND NOT p.completed FOR UPDATE OF s',[i.user_email,i.member_id])).rows[0];
   if(!old)throw fail('Student record is no longer active.',404);
   const meta=JSON.parse(old.resultData||'{}')||{},currentMobile=['mobileNumber','mobile','mobileNo','phone','phoneNumber','contactNumber','parentMobileNumber'].map(k=>clean(meta[k])).find(Boolean)||'';
   for(const k of keys){const prior=k==='mobileNumber'?currentMobile:clean(old[k]);if(prior)throw fail('A submitted field is already filled. Refresh and ask your school admin to change it.',409);}
   if(values.dob&&!school.birthBeforeAdmission(values.dob,old.admission_date,old.admission_date_precision))throw fail('Date of birth must be before the actual admission date.');
   const next={...old,motherName:values.motherName??old.motherName,dob:values.dob??old.dob,address:values.address??old.address,resultData:JSON.stringify({...meta,...(values.mobileNumber?{mobileNumber:values.mobileNumber}:{})})};
   if(values.motherName){const previous=new Map((await c.query('SELECT id,"studentName","classSection","fatherName","motherName","resultData" FROM students WHERE user_email=$1',[i.user_email])).rows.map(r=>[r.id,r]));try{require('./student-validation').validateRoster([...previous.values()].map(r=>r.id===old.id?next:r),previous,{strictId:old.id});}catch(e){throw fail(e.message);}}
   await c.query("SET LOCAL app.audit_suppress = 'on'");
   await c.query('UPDATE students SET "motherName"=$3,dob=$4,address=$5,"resultData"=$6 WHERE user_email=$1 AND id=$2',[i.user_email,i.member_id,next.motherName,next.dob,next.address,next.resultData]);
   if(values.address)await require('./transport-data').recordRouteChange(c,i.user_email,old,next,old.start_year);
   await c.query("INSERT INTO audit_events(user_email,actor_email,category,action,entity_type,entity_id,student_id,student_name,class_section,summary) VALUES($1,$2,'student','edited','student_profile',$3,$3,$4,$5,$6)",[i.user_email,'student-portal:'+old.id,old.id,old.studentName,old.classSection,'Student filled previously blank profile fields: '+keys.join(', ')]);
   return {saved:keys};
  });
 });
 memberRoute('get','/self-attendance',async(i,req)=>{if(Object.keys(req.query||{}).length)throw fail('Self attendance is available only for your own account.',400);return app.locals.staffSelfAttendance(i,'status');});
 memberRoute('post','/self-attendance/challenge',async(i,req)=>app.locals.staffSelfAttendance(i,'challenge',req.body||{}));
 memberRoute('post','/self-attendance/scan',async(i,req)=>app.locals.staffSelfAttendance(i,'scan',req.body||{}));
 memberRoute('get','/class-attendance',async(i,req)=>{
  if(i.role!=='staff')throw fail('Staff access required.',403);
  await rollSync(i.user_email);const date=attendanceDate(req.query.date),classKey=norm(req.query.classKey);
  if(!(await teacherClasses(i.user_email,i.member_id)).includes(classKey))throw fail('You are not assigned as class teacher for this class.',403);
  return {date,classKey,today:school.todayInIndia(),students:await attendanceRows(i.user_email,classKey,date)};
 });
 memberRoute('post','/class-attendance',async(i,req)=>{
  if(i.role!=='staff')throw fail('Staff access required.',403);
  const {date,entries}=req.body||{},classKey=norm(req.body?.classKey),today=school.todayInIndia();
  if(!date||attendanceDate(date)!==date||!classKey||classKey.length>80||!Array.isArray(entries)||entries.length<1||entries.length>1000)throw fail('Choose a valid date and the students to save.');
  if(date!==today&&req.body?.editPast!==true)throw fail('Enable Past Attendance Changes before editing a previous date.',403);
  const seen=new Set();for(const e of entries){if(!e||typeof e.studentId!=='string'||!e.studentId||e.studentId.length>256||!['Present','Absent','Not marked'].includes(e.status)||seen.has(e.studentId))throw fail('Choose Present, Absent or Not marked for each student.');seen.add(e.studentId);}
  await rollSync(i.user_email);
  return school.transaction(pool,async c=>{
   await classTeacherLock(c,i.user_email);
   const session=await c.query("SELECT 1 FROM portal_sessions s JOIN portal_credentials p USING(user_email,role,member_id) WHERE s.token_hash=$1 AND s.user_email=$2 AND s.member_id=$3 AND s.role='staff' AND s.expires_at>now() AND NOT p.must_change",[i.tokenHash,i.user_email,i.member_id]);
   const current=await getMember(c,i.user_email,'staff',i.member_id);
   if(!session.rowCount||!current)throw fail('Sign in again.',401);
   if(!(await teacherClasses(i.user_email,i.member_id,c)).includes(classKey))throw fail('You are not assigned as class teacher for this class.',403);
   // The first attendance save snapshots the day's roster. A pupil transferred
   // or removed afterwards still belongs to that day's recorded class, including
   // today. Read and write the same snapshot plus eligible unsaved students.
   // classRoster excludes saved pupils belonging to a different class.
   const roster=new Map((await attendanceRows(i.user_email,classKey,date,c)).map(x=>[x.id,x.name]));
   if(entries.some(e=>!roster.has(e.studentId)))throw fail('A student is not in your assigned class. Refresh the roster.',403);
   const previous=(await c.query('SELECT student_id,class_key FROM portal_student_attendance WHERE user_email=$1 AND attendance_date=$2 AND student_id=ANY($3::text[])',[i.user_email,date,[...seen]])).rows;
   if(previous.some(x=>x.class_key!==classKey))throw fail('A student already has attendance recorded for another class on that date. Contact the school admin.',409);
   const result=await c.query(`INSERT INTO portal_student_attendance(user_email,student_id,attendance_date,class_key,student_name,staff_id,teacher_name,status)
    SELECT $1,x.id,$2,$3,x.name,$4,$5,x.status FROM unnest($6::text[],$7::text[],$8::text[]) x(id,name,status)
    ON CONFLICT(user_email,student_id,attendance_date) DO UPDATE SET status=excluded.status,staff_id=excluded.staff_id,teacher_name=excluded.teacher_name,updated_at=now()
    WHERE portal_student_attendance.class_key=excluded.class_key RETURNING ${attendanceColumns}`,[i.user_email,date,classKey,i.member_id,current.name,entries.map(x=>x.studentId),entries.map(x=>roster.get(x.studentId)),entries.map(x=>x.status)]);
   // Preserve the whole roster for historical corrections, including pupils
   // who were left unmarked. Do not overwrite existing records or another class.
   const snapshot=roster.size?await c.query(`INSERT INTO portal_student_attendance(user_email,student_id,attendance_date,class_key,student_name,staff_id,teacher_name,status)
    SELECT $1,x.id,$2,$3,x.name,$4,$5,'Not marked' FROM unnest($6::text[],$7::text[]) x(id,name)
    ON CONFLICT(user_email,student_id,attendance_date) DO NOTHING RETURNING ${attendanceColumns}`,[i.user_email,date,classKey,i.member_id,current.name,[...roster.keys()],[...roster.values()]]):{rows:[]};
   return {saved:result.rowCount,updates:[...result.rows,...snapshot.rows]};
  });
 });
 memberRoute('get','/student-attendance',async(i,req)=>{
  if(i.role!=='student')throw fail('Student access required.',403);
  const today=school.todayInIndia(),month=clean(req.query.month)||today.slice(0,7);
  if(!/^\d{4}-\d{2}$/.test(month)||!school.dateOK(month+'-01')||month>today.slice(0,7))throw fail('Choose a valid attendance month.');
  const [records,profile]=await Promise.all([
   pool.query(`SELECT attendance_date::text AS attendance_date,class_key,status,teacher_name,updated_at FROM portal_student_attendance
    WHERE user_email=$1 AND student_id=$2 AND attendance_date >= $3::date AND attendance_date < $3::date+interval '1 month' ORDER BY attendance_date DESC`,[i.user_email,i.member_id,month+'-01']),
   pool.query('SELECT admission_date::text,admission_year FROM student_session_profiles WHERE user_email=$1 AND student_id=$2',[i.user_email,i.member_id])
  ]);
  const p=profile.rows[0],bounds=[p?.admission_date,p?.admission_year!=null?calendar.startDate(p.admission_year):null].filter(school.dateOK);
  // Provide only the student's own known enrollment boundary. Never invent
  // one for continuing legacy pupils; all previously recorded rows are retained.
  return {month,today,enrollmentStart:bounds.sort().at(-1)||null,records:records.rows};
 });
 memberRoute('get','/dashboard',async i=>{
  const rolled=await rollSync(i.user_email);const member=rolled?await getMember(pool,i.user_email,i.role,i.member_id):i.member;if(!member)throw fail('Account no longer active.',401);
  const locked=new Set(i.locked),yr=academic.yearForDate(),profile=(await pool.query('SELECT school_name,school_address,school_phone,school_contact_email FROM user_settings WHERE email=$1',[i.user_email])).rows[0]||{};
  if(driverOnly({...i,member}))return {role:i.role,driverOnly:true,profile:{school_name:profile.school_name},member:{id:member.id,name:member.name,designation:member.designation,secondary_designation:member.secondary_designation},locked:[...locked],homework:[],notices:[],classes:[],assignments:[],classTeacherClasses:[],today:school.todayInIndia(),year:academic.yearLabel(yr),academicStartMonth:calendar.month()};
  if(i.role==='student'){
   const [homework,qr,todayAttendance,schoolNotices]=await Promise.all([pool.query('SELECT id,subject_name,title,details,due_date,teacher_name,created_at FROM portal_homework WHERE user_email=$1 AND session_year=$2 AND class_key=$3 ORDER BY due_date DESC,created_at DESC LIMIT 500',[i.user_email,yr,norm(member.class_section)]),pool.query('SELECT qr_image FROM portal_school_config WHERE user_email=$1',[i.user_email]),pool.query('SELECT attendance_date::text AS attendance_date,class_key,status,teacher_name,updated_at FROM portal_student_attendance WHERE user_email=$1 AND student_id=$2 AND attendance_date=$3',[i.user_email,i.member_id,school.todayInIndia()]),notices.active(pool,i.user_email)]);
   return {role:i.role,profile,member,notices:schoolNotices,year:academic.yearLabel(yr),academicStartMonth:calendar.month(),today:school.todayInIndia(),locked:[...locked],todayAttendance:locked.has('student_attendance')?null:todayAttendance.rows[0]||null,homework:locked.has('homework')?[]:homework.rows,qr:locked.has('fee_qr')?null:qr.rows[0]?.qr_image||null};
  }
  const [assignments,homework,schoolClasses,classTeacherClasses,photo,schoolNotices]=await Promise.all([pool.query('SELECT id,class_key,subject_name FROM portal_assignments WHERE user_email=$1 AND staff_id=$2 AND session_year=$3 ORDER BY class_key,subject_name',[i.user_email,i.member_id,yr]),pool.query('SELECT id,class_key,subject_name,title,details,due_date,created_at FROM portal_homework WHERE user_email=$1 AND staff_id=$2 AND session_year=$3 ORDER BY created_at DESC LIMIT 500',[i.user_email,i.member_id,yr]),classes(i.user_email),locked.has('student_attendance')?Promise.resolve([]):teacherClasses(i.user_email,i.member_id),staffPhoto(i.user_email,i.member_id),notices.active(pool,i.user_email)]);
  return {role:i.role,profile,member,notices:schoolNotices,classes:schoolClasses,locked:[...locked],classTeacherClasses,today:school.todayInIndia(),photo,year:academic.yearLabel(yr),academicStartMonth:calendar.month(),assignments:locked.has('homework')?[]:assignments.rows,homework:locked.has('homework')?[]:homework.rows};
 });
 async function regularFeeBalances(email,id,payments){
  const params=[email,id],current=academic.yearForDate();
  const [profile,history,settings,discounts,ledgerYears,lateRules,monthDiscounts,familyMemberships]=await Promise.all([
   pool.query(`SELECT p.*,s."classSection",s."resultData" FROM student_session_profiles p JOIN students s
     ON s.user_email=p.user_email AND s.id=p.student_id WHERE p.user_email=$1 AND p.student_id=$2`,params),
   pool.query('SELECT start_year,base_fee,admission_fee,legacy_discount,admission_prorated FROM student_session_history WHERE user_email=$1 AND student_id=$2',params),
   pool.query("SELECT jsonb_build_object('fees',payload->'fees','admissionFees',payload->'admissionFees') AS payload FROM school_records WHERE user_email=$1",[email]),
   pool.query('SELECT left(academic_year,4)::integer AS session,SUM(amount) AS amount FROM fee_ledger_month_discounts WHERE user_email=$1 AND student_id=$2 GROUP BY left(academic_year,4)',params),
   pool.query(`SELECT left(academic_year,4)::integer AS session,SUM(opening_balance) AS opening_balance,BOOL_OR(opening_balance_source='manual' OR opening_balance<>0) AS manual FROM fee_ledger_years WHERE user_email=$1 AND student_id=$2 GROUP BY left(academic_year,4)`,params),
   require('./regular-late-fee').rulesFor(pool,email,id),
   pool.query('SELECT academic_year,month,amount FROM fee_ledger_month_discounts WHERE user_email=$1 AND student_id=$2',params),
   pool.query('SELECT m.academic_year,m.net_share,g.mode FROM family_fee_members m JOIN family_fee_groups g ON g.user_email=m.user_email AND g.id=m.group_id WHERE m.user_email=$1 AND m.student_id=$2',params)
  ]);
  const p=profile.rows[0],rows=payments.filter(r=>r.category==='regular'),start=r=>Number(r.academic_year.slice(0,4)),hist=new Map(history.rows.map(r=>[r.start_year,r]));
  const dueYears=new Set([...hist.keys(),...discounts.rows.map(r=>r.session),...ledgerYears.rows.map(r=>r.session),...rows.map(start)]);if(p&&!p.completed)dueYears.add(current);
  const cents=n=>Math.round(Number(n||0)*100),out=[];
  for(const y of [...dueYears].sort((a,b)=>b-a)){
   const h=hist.get(y),paid=rows.filter(r=>start(r)===y&&r.item!=='Late Fee').reduce((n,r)=>n+cents(r.amount),0),d=discounts.rows.find(r=>r.session===y);
   const hasLedger=rows.some(r=>start(r)===y)||!!d||ledgerYears.rows.some(r=>r.session===y);
   const info=y===current&&p&&!p.completed?academic.feeForProfile(p.classSection,JSON.parse(p.resultData||'{}'),settings.rows[0]?.payload||{},p.admission_year===p.start_year,{year:y,admissionDate:p.admission_date,recordedDiscount:d?.amount,hasLedger}):h?{base:h.base_fee,admission:h.admission_fee,discount:h.legacy_discount,prorated:!!h.admission_prorated}:null;
   const discount=hasLedger?cents(d?.amount):cents(info?.discount);
   const openingRow=ledgerYears.rows.find(r=>r.session===y),opening=require('./regular-late-fee').openingAmount(openingRow?.opening_balance,openingRow?.manual,info);
   const late=require('./regular-late-fee').calculate({year:y,base:opening.automatic?info?.base:opening.amount,admission:opening.automatic?info?.admission:0,admissionFirst:opening.automatic&&!!info?.prorated,admissionDate:p?.admission_date?new Date(p.admission_date).toISOString().slice(0,10):null,rules:lateRules.filter(r=>r.start_year===y),payments:rows.filter(r=>start(r)===y).map(r=>({...r,date:new Date(r.payment_date).toISOString().slice(0,10),payment_component:r.item==='Late Fee'?'late_fee':'regular'})),discounts:monthDiscounts.rows.filter(r=>start(r)===y),legacyDiscount:hasLedger?0:info?.discount});
   const total=info||openingRow?cents(opening.amount)+cents(late.total):null,configured=total!==null&&total>0,net=configured?Math.max(0,total-discount):null;
   const memberFamily=familyMemberships.rows.find(r=>Number(r.academic_year.slice(0,4))===y);
   out.push({academic_year:academic.yearLabel(y),fee_mode:calendar.feeMode(y),family_fee:memberFamily?{mode:memberFamily.mode,agreed_share:Number(memberFamily.net_share)}:null,opening_balance:opening.amount,opening_balance_automatic:opening.automatic,fee:configured?total/100:null,annualBalance:late.annual||null,late_fee:late.total,late_fee_paid:late.paid,late_fee_due:late.due,late_fee_months:late.months,discount:discount/100,paid:paid/100,due:net==null?null:late.annual?late.annual.total_due:Math.max(0,total-cents(late.total)-discount-paid)/100+late.due});
  }
  return out;
 }
 // Read-only student payments; never accept another student's identifier.
 // The same live payment rows power the school's Fee Management registers.
 memberRoute('get','/receipt-document',async(i,req)=>{
  if(i.role!=='student')throw fail('Student access required.',403);
  const versions=require('./receipt-versions'),{type,id,receipt}=req.query;
  await platform.assertUnlocked(pool,i.user_email,versions.feature(type));
  const r=await versions.get(pool,i.user_email,type,id,receipt,i.member_id);
  return {...r,versions:r.versions.map(v=>({...v,reason:null,fields:{...v.fields,remarks:null},correctedBy:null})),cancellation:r.cancellation?{date:r.cancellation.date}:null};
 });
 memberRoute('get','/fees',async(i,req)=>{
  if(i.role!=='student')throw fail('Student access required.',403);
  if(Object.keys(req.query||{}).length)throw fail('Payment history is available only for your own account.',400);
  const params=[i.user_email,i.member_id];
  const [payments,transport,examFees,transportMonths,materialFees,uniformFees,materialIssues]=await Promise.all([
   pool.query(`SELECT 'regular' AS category,CAST(id AS text) AS id,academic_year,payment_date,payment_time,amount,payment_mode,receipt_no,
        CASE WHEN payment_component='late_fee' THEN 'Late Fee' ELSE NULL END::text AS item,created_at,NULL::numeric AS uniform_size,NULL::integer AS uniform_quantity,NULL::jsonb AS uniform_purchase,billing_month,manual_allocations FROM fee_ledger_payments WHERE user_email=$1 AND student_id=$2
     UNION ALL SELECT 'transport',CAST(id AS text),academic_year,payment_date,payment_time,amount,payment_mode,receipt_no,
        NULL::text,created_at,NULL::numeric,NULL::integer,NULL::jsonb,billing_month,manual_allocations FROM transport_ledger_payments WHERE user_email=$1 AND student_id=$2
     UNION ALL SELECT p.fee_type,CAST(p.id AS text),p.academic_year,p.payment_date,p.payment_time,p.amount,p.payment_mode,p.receipt_no,
        CASE p.fee_type WHEN 'uniform' THEN concat('Size ',p.uniform_size,' · Qty ',p.quantity)
        WHEN 'material' THEN concat_ws(' · ',p.material_category,p.material_item,concat('Qty ',p.quantity))
        WHEN 'exam' THEN CASE p.exam_term WHEN 'half-yearly' THEN 'Half Yearly' WHEN 'yearly' THEN 'Yearly' END END,p.created_at,
        CASE WHEN p.fee_type='uniform' THEN p.uniform_size END,CASE WHEN p.fee_type='uniform' THEN p.quantity END,
        CASE WHEN si.id IS NOT NULL THEN jsonb_build_object('item',si.item,'size',si.size,'unit_price',si.issued_unit_price,'quantity',si.quantity,'amount',si.amount) END,NULL::text,NULL::jsonb
        FROM extra_fee_payments p LEFT JOIN school_supply_issues si ON p.fee_type='uniform' AND si.fee_type='uniform' AND si.voided_at IS NULL
        AND si.user_email=p.user_email AND si.student_id=p.student_id AND si.academic_year=p.academic_year AND (p.supply_issue_id=si.id OR (p.supply_issue_id IS NULL AND p.request_key='supply-issue:'||si.id::text))
        WHERE p.user_email=$1 AND p.student_id=$2
     ORDER BY payment_date DESC,payment_time DESC,created_at DESC,id DESC`,params),
   pool.query(`SELECT COALESCE("resultData"::jsonb->>'usesTransport','false')='true' AS enabled
     FROM students WHERE user_email=$1 AND id=$2`,params),
   pool.query(`SELECT f.academic_year,f.exam_term,f.amount,
      COALESCE(SUM(p.amount),0) AS paid,GREATEST(f.amount-COALESCE(SUM(p.amount),0),0) AS due
      FROM exam_fee_amounts f LEFT JOIN extra_fee_payments p ON p.user_email=f.user_email AND p.student_id=f.student_id
      AND p.fee_type='exam' AND p.academic_year=f.academic_year AND p.exam_term=f.exam_term
      WHERE f.user_email=$1 AND f.student_id=$2 GROUP BY f.academic_year,f.exam_term,f.amount
      ORDER BY f.academic_year DESC,f.exam_term`,params),
   require('./transport-data').studentMonthlyBalances(pool,i.user_email,i.member_id),
   pool.query(`SELECT f.academic_year,f.amount,COALESCE(SUM(p.amount),0) AS paid,
      GREATEST(f.amount-COALESCE(SUM(p.amount),0),0) AS due
      FROM material_fee_balances f LEFT JOIN extra_fee_payments p ON p.user_email=f.user_email AND p.student_id=f.student_id
      AND p.fee_type='material' AND p.academic_year=f.academic_year WHERE f.user_email=$1 AND f.student_id=$2
      GROUP BY f.academic_year,f.amount ORDER BY f.academic_year DESC`,params),require('./school-supply').uniformBalances(pool,i.user_email,i.member_id),require('./school-supply').materialIssues(pool,i.user_email,i.member_id)
  ]);
  const regularFees=await regularFeeBalances(i.user_email,i.member_id,payments.rows);
  const l=await platform.locks(pool,i.user_email);
  const allocation=require('./receipt-allocations'),safeRows=payments.rows.filter(r=>!l.has(platform.feeFeatures[r.category])).map(({created_at,...row})=>row);
  const annualYears=regularFees.filter(y=>y.fee_mode==='annual'||y.family_fee).map(y=>y.academic_year.slice(0,4)),annualRows=!l.has('regular_fee')&&annualYears.length?(await pool.query("SELECT id,academic_year,payment_date::text,payment_time,amount,payment_mode,receipt_no,request_key,payment_component,receipt_versions->0->'batch' AS original_batch FROM fee_ledger_payments WHERE user_email=$1 AND student_id=$2 AND left(academic_year,4)=ANY($3::text[]) ORDER BY payment_date DESC,payment_time DESC,id DESC",[i.user_email,i.member_id,annualYears])).rows:[];
  const transportAnnualYears=transportMonths.filter(y=>y.fee_mode==='annual').map(y=>y.academic_year.slice(0,4)),annualTransportRows=!l.has('transport_fee')&&transportAnnualYears.length?(await pool.query("SELECT id,academic_year,payment_date::text,payment_time,amount,payment_mode,receipt_no,request_key,receipt_versions->0->'batch' AS original_batch FROM transport_ledger_payments WHERE user_email=$1 AND student_id=$2 AND left(academic_year,4)=ANY($3::text[]) ORDER BY payment_date DESC,payment_time DESC,id DESC",[i.user_email,i.member_id,transportAnnualYears])).rows:[];
  const annualTransportCashGroups=require('./payment-history').groups(annualTransportRows,[],'transport');
  const annualCashGroups=require('./payment-history').groups(annualRows,[],'school').map(g=>({...g,late:annualRows.filter(p=>g.receipts.some(r=>r.id===String(p.id))&&p.payment_component==='late_fee').reduce((n,p)=>n+Math.round(Number(p.amount)*100),0)/100}));
  const monthlyReceipts=[...allocation.byYears(regularFees.filter(y=>!y.family_fee),safeRows.filter(r=>r.category==='regular'),'school'),...allocation.byYears(transportMonths.map(y=>({...y,monthly_balances:y})),safeRows.filter(r=>r.category==='transport'),'transport')];
  return {monthlyReceipts,annualCashGroups,annualTransportCashGroups,locked:[...l],transportEnabled:!l.has('transport_fee')&&!!transport.rows[0]?.enabled,payments:payments.rows.filter(r=>!l.has(platform.feeFeatures[r.category])).map(({created_at,...row})=>row),examFees:l.has('exam_fee')?[]:examFees.rows,regularFees:l.has('regular_fee')?[]:regularFees,transportMonths:l.has('transport_fee')?[]:transportMonths,materialFees:l.has('material_fee')?[]:materialFees.rows,uniformFees:l.has('uniform_fee')?[]:uniformFees,uniformIssues:[],materialIssues:l.has('material_fee')?[]:materialIssues,asOf:new Date().toISOString()};
 });
 memberRoute('get','/subjects',async(i,req)=>{
  if(i.role!=='staff')throw fail('Staff access required.',403);
  const classKey=norm(req.query.classKey);if(!(await classes(i.user_email)).includes(classKey))throw fail('Choose a valid class.',400);
  return {classKey,subjects:await subjectsFor(i.user_email,classKey)};
 });
 memberRoute('get','/daily-reports',async(i,req)=>{
  if(i.role!=='staff')throw fail('Staff access required.',403);
  const date=reportDate(req.query.date);
  const reports=await pool.query('SELECT '+reportColumns+' FROM portal_daily_reports WHERE user_email=$1 AND staff_id=$2 AND report_date=$3 ORDER BY class_key,subject_name',[i.user_email,i.member_id,date]);
  return {date,today:school.todayInIndia(),reports:reports.rows};
 });
 memberRoute('post','/daily-reports',async(i,req)=>{
  if(i.role!=='staff')throw fail('Staff access required.',403);
  const date=reportDate(req.body?.date),classKey=norm(req.body?.classKey),subject=clean(req.body?.subject),details=clean(req.body?.details);
  if(typeof req.body?.details!=='string'||!details||details.length>4000||details.includes('\0')||!subject||subject.length>80||!classKey||classKey.length>80)throw fail('Choose a class and subject and enter what you taught (up to 4000 characters).');
  return school.transaction(pool,async c=>{
   const current=await getMember(c,i.user_email,'staff',i.member_id);
   const session=await c.query("SELECT 1 FROM portal_sessions s JOIN portal_credentials p USING(user_email,role,member_id) WHERE s.token_hash=$1 AND s.user_email=$2 AND s.member_id=$3 AND s.role='staff' AND s.expires_at>now() AND NOT p.must_change",[i.tokenHash,i.user_email,i.member_id]);
   if(!current||!session.rowCount)throw fail('Sign in again.',401);
   // A correction to this teacher's exact saved report must remain possible
   // after its class/subject is retired. Update only the saved row; preserve
   // its original class, subject and teacher snapshots. New reports still
   // require currently configured classes and subjects.
   const existing=await c.query(`UPDATE portal_daily_reports SET details=$6,updated_at=now()
    WHERE user_email=$1 AND staff_id=$2 AND report_date=$3 AND class_key=$4 AND subject_key=$5
    RETURNING ${reportColumns}`,[i.user_email,i.member_id,date,classKey,norm(subject),details]);
   if(existing.rowCount)return {report:existing.rows[0]};
   if(!(await classes(i.user_email,c)).includes(classKey))throw fail('Choose a valid class for your school.');
   const allowed=(await subjectsFor(i.user_email,classKey,c)).find(x=>norm(x)===norm(subject));
   if(!allowed)throw fail('Choose a subject configured for this class.');
   const r=await c.query(`INSERT INTO portal_daily_reports(user_email,staff_id,report_date,class_key,subject_key,subject_name,teacher_name,details)
    VALUES($1,$2,$3,$4,$5,$6,$7,$8)
    ON CONFLICT(user_email,staff_id,report_date,class_key,subject_key) DO UPDATE SET details=excluded.details,subject_name=excluded.subject_name,teacher_name=excluded.teacher_name,updated_at=now()
    RETURNING ${reportColumns}`,[i.user_email,i.member_id,date,classKey,norm(allowed),allowed,current.name,details]);
   return {report:r.rows[0]};
  });
 });
 memberRoute('delete','/daily-reports',async(i,req)=>{
  if(i.role!=='staff')throw fail('Staff access required.',403);
  const b=req.body||{};
  if(typeof b.date!=='string'||!b.date||typeof b.classKey!=='string'||typeof b.subject!=='string'||Object.keys(b).some(k=>!['date','classKey','subject'].includes(k)))throw fail('Choose a specific saved report.');
  const date=reportDate(b.date),classKey=norm(b.classKey),subjectKey=norm(b.subject);
  if(!classKey||classKey.length>80||!subjectKey||subjectKey.length>80||classKey.includes('\0')||subjectKey.includes('\0'))throw fail('Choose a specific saved report.');
  // Ownership comes exclusively from the authenticated staff session. Historical
  // reports remain deletable even if the class or its subjects were renamed.
  return school.transaction(pool,async c=>{
   const session=await c.query("SELECT 1 FROM portal_sessions s JOIN portal_credentials p USING(user_email,role,member_id) WHERE s.token_hash=$1 AND s.user_email=$2 AND s.member_id=$3 AND s.role='staff' AND s.expires_at>now() AND NOT p.must_change",[i.tokenHash,i.user_email,i.member_id]);
   if(!session.rowCount||!await getMember(c,i.user_email,'staff',i.member_id))throw fail('Sign in again.',401);
   const result=await c.query('DELETE FROM portal_daily_reports WHERE user_email=$1 AND staff_id=$2 AND report_date=$3 AND class_key=$4 AND subject_key=$5',[i.user_email,i.member_id,date,classKey,subjectKey]);
   return {deleted:result.rowCount>0};
  });
 });
 memberRoute('post','/homework/batch',async(i,req)=>{
  if(i.role!=='staff')throw fail('Staff access required.',403);
  const classKey=norm(req.body?.classKey),entries=req.body?.entries,requestId=clean(req.body?.requestId);
  if(!classKey||!Array.isArray(entries)||entries.length<1||entries.length>20||!/^[-a-zA-Z0-9]{16,80}$/.test(requestId))throw fail('Choose a class and add between 1 and 20 subjects.');
  const seen=new Set();
  const cleanEntries=entries.map((e,index)=>{
   if(!e||typeof e.subject!=='string'||typeof e.details!=='string'||typeof e.dueDate!=='string')throw fail('Enter subject and homework details in row '+(index+1)+'.');
   const subject=clean(e.subject),details=clean(e.details),title=clean(e.title)||subject+' homework',due=clean(e.dueDate),key=norm(subject);
   if(!subject||subject.length>80||!details||details.length>4000||title.length>150||[subject,title,details].some(x=>x.includes('\0'))||!school.dateOK(due))throw fail('Enter a valid subject, homework and due date in row '+(index+1)+'.');
   if(seen.has(key))throw fail('Each subject should appear only once in this batch. Combine its homework in one row.');
   seen.add(key);return {subject,key,title,details,due};
  });
  // Valid homework never extends beyond its publication academic session.
  // Derive that session from the saved due date for the request hash so
  // an identical committed request remains replayable even after midnight or April 1.
  const yr=Number(school.academicYearForDate(cleanEntries[0].due).slice(0,4));
  const payloadHash=crypto.createHash('sha256').update(JSON.stringify({classKey,yr,entries:cleanEntries})).digest('hex');
  return school.transaction(pool,async c=>{
   // Single transaction: all subjects save together, or no subject saves.
   await c.query('SELECT pg_advisory_xact_lock(hashtext($1))',['portal-homework:'+i.user_email+':'+i.member_id]);
   const current=await getMember(c,i.user_email,'staff',i.member_id);if(!current)throw fail('Staff account no longer active.',401);
   const session=(await c.query(`SELECT 1 FROM portal_sessions s JOIN portal_credentials p USING(user_email,role,member_id) WHERE s.token_hash=$1 AND s.user_email=$2 AND s.member_id=$3 AND s.role='staff' AND s.expires_at>now() AND NOT p.must_change`,[i.tokenHash,i.user_email,i.member_id])).rowCount;
   if(!session)throw fail('Sign in again.',401);
   const prior=(await c.query('SELECT payload_hash,entry_count FROM portal_homework_batches WHERE user_email=$1 AND staff_id=$2 AND request_id=$3',[i.user_email,i.member_id,requestId])).rows[0];
   if(prior){if(prior.payload_hash!==payloadHash)throw fail('This request was already used for different homework.',409);return {saved:prior.entry_count,already:true};}
   const today=school.todayInIndia(),activeYear=Number(school.academicYearForDate(today).slice(0,4));
   if(yr!==activeYear||cleanEntries.some(e=>e.due<today||e.due>calendar.endDate(activeYear)))
    throw fail('Homework due dates must be today or later in the current academic session.');
   if(!(await classes(i.user_email,c)).includes(classKey))throw fail('Choose a valid class for your school.',400);
   const allowedSubjects=new Map((await subjectsFor(i.user_email,classKey,c)).map(x=>[norm(x),x]));
   for(const item of cleanEntries){if(!allowedSubjects.has(item.key))throw fail('Subject '+item.subject+' is not set for '+classKey+' in Generate Results. Refresh the class subject list.');item.subject=allowedSubjects.get(item.key);}
   for(const item of cleanEntries)await c.query('INSERT INTO portal_homework(user_email,id,staff_id,session_year,class_key,subject_key,subject_name,teacher_name,title,details,due_date) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)',[i.user_email,crypto.randomUUID(),i.member_id,yr,classKey,item.key,item.subject,current.name,item.title,item.details,item.due]);
   await c.query('INSERT INTO portal_homework_batches(user_email,staff_id,request_id,payload_hash,entry_count) VALUES($1,$2,$3,$4,$5)',[i.user_email,i.member_id,requestId,payloadHash,cleanEntries.length]);
   return {saved:cleanEntries.length,already:false};
  });
 });
 memberRoute('post','/homework',async(i,req)=>{
  if(i.role!=='staff')throw fail('Staff access required.',403);const {assignmentId}=req.body||{},title=clean(req.body?.title),details=clean(req.body?.details),due=clean(req.body?.dueDate),yr=academic.yearForDate();
  if(!title||title.length>150||!details||details.length>4000||!school.dateOK(due)||due<school.todayInIndia()||due>calendar.endDate(yr))throw fail('Enter a valid homework title, details and due date.');
  return school.transaction(pool,async c=>{
   const current=await getMember(c,i.user_email,'staff',i.member_id);
   const session=await c.query("SELECT 1 FROM portal_sessions s JOIN portal_credentials p USING(user_email,role,member_id) WHERE s.token_hash=$1 AND s.user_email=$2 AND s.member_id=$3 AND s.role='staff' AND s.expires_at>now() AND NOT p.must_change",[i.tokenHash,i.user_email,i.member_id]);
   if(!current||!session.rowCount)throw fail('Sign in again.',401);
   const assignment=(await c.query('SELECT class_key,subject_key FROM portal_assignments WHERE user_email=$1 AND staff_id=$2 AND id=$3 AND session_year=$4 FOR SHARE',[i.user_email,i.member_id,assignmentId,yr])).rows[0];
   if(!assignment)throw fail('This class and subject are not assigned to you.',403);
   // A legacy preset is not permission to publish new homework against a
   // removed class or subject; apply the same configuration rule as batches.
   if(!(await classes(i.user_email,c)).includes(assignment.class_key))throw fail('Choose a current class for your school.');
   const allowed=(await subjectsFor(i.user_email,assignment.class_key,c)).find(x=>norm(x)===assignment.subject_key);
   if(!allowed)throw fail('Choose a subject configured for this class.');
   const result=await c.query('INSERT INTO portal_homework(user_email,id,staff_id,session_year,class_key,subject_key,subject_name,teacher_name,title,details,due_date) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) RETURNING id',[i.user_email,crypto.randomUUID(),i.member_id,yr,assignment.class_key,norm(allowed),allowed,current.name,title,details,due]);
   return {id:result.rows[0].id};
  });
 });
 memberRoute('delete','/homework/:id',async(i,req)=>{if(i.role!=='staff')throw fail('Staff access required.',403);const r=await pool.query('DELETE FROM portal_homework WHERE user_email=$1 AND staff_id=$2 AND id=$3 AND session_year=$4',[i.user_email,i.member_id,req.params.id,academic.yearForDate()]);if(!r.rowCount)throw fail('Homework not found.',404);return {deleted:true};});
}
module.exports={setupTables,setupTriggers,install};
