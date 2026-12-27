'use strict';
const crypto=require('node:crypto'),bcrypt=require('bcrypt'),academic=require('./academic-session'),school=require('./school-data');
const fail=(message,status=400)=>Object.assign(Error(message),{status});
const clean=v=>String(v??'').trim(),norm=v=>clean(v).replace(/\s+/g,' ').toUpperCase();
const roleOK=r=>r==='staff'||r==='student';
const sessionHash=t=>crypto.createHash('sha256').update(t).digest('hex');
const randomPass=()=>crypto.randomBytes(15).toString('base64url');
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
async function setupTables(c){await c.query(schema);}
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
  if(role==='staff')return (await db.query(`SELECT p.id,p.name,p.staff_code,p.role AS designation,r.roll_number FROM staff_attendance_people p JOIN portal_roll_numbers r ON r.user_email=p.user_email AND r.role='staff' AND r.member_id=p.id WHERE p.user_email=$1 AND p.id=$2 AND NOT p.archived`,[email,id])).rows[0];
  return (await db.query(`SELECT s.id,s."studentName" AS name,s."fatherName" AS father,s."motherName" AS mother,s."classSection" AS class_section,s.dob,s.address,
   coalesce(s."resultData"::jsonb->>'mobileNumber','') AS phone,coalesce(s."resultData"::jsonb->>'admitCardNo','') AS admission,p.start_year
   FROM students s JOIN student_session_profiles p ON p.user_email=s.user_email AND p.student_id=s.id WHERE s.user_email=$1 AND s.id=$2 AND NOT p.completed`,[email,id])).rows[0];
 };
 async function staffPhoto(email,id){const r=(await pool.query('SELECT encrypted_data FROM staff_attendance_faces WHERE user_email=$1 AND staff_id=$2',[email,id])).rows[0];if(!r)return null;try{const photo=biometric.open(r.encrypted_data,email+':'+id).photo;return typeof photo==='string'&&photo.startsWith('data:image/jpeg;base64,')?photo:null;}catch{return null;}}
 const rollSync=email=>school.transaction(pool,async c=>{await c.query('SELECT pg_advisory_xact_lock(hashtext($1))',[email]);await academic.ensure(c,email);});
 async function credential(c,email,role,id,reset=false){
  const member=await getMember(c,email,role,id);if(email==='demo@school.com'||!member)throw fail('Active member not found.',404);if(role==='student'&&!clean(member.father))throw fail('Add the father name in Student Database before issuing a login.');
  const existing=(await c.query('SELECT password_hash FROM portal_credentials WHERE user_email=$1 AND role=$2 AND member_id=$3',[email,role,id])).rows[0];
  if(existing&&!reset)return;
  const pass=randomPass(),hash=await bcrypt.hash(pass,10),finger=role==='student'?lookup(pass):null;
  await c.query(`INSERT INTO portal_credentials(user_email,role,member_id,password_hash,student_lookup,temporary_password,must_change)
   VALUES($1,$2,$3,$4,$5,$6,$7) ON CONFLICT(user_email,role,member_id) ${reset?'DO UPDATE SET password_hash=excluded.password_hash,student_lookup=excluded.student_lookup,temporary_password=excluded.temporary_password,must_change=excluded.must_change,updated_at=now()':'DO NOTHING'}`,[email,role,id,hash,finger,seal(pass,email,role,id),role==='staff']);
  if(reset)await c.query('DELETE FROM portal_sessions WHERE user_email=$1 AND role=$2 AND member_id=$3',[email,role,id]);
 }
 async function ensureStaff(email,id){if(email==='demo@school.com')return;await dbReady;await credential(pool,email,'staff',id);}
 async function ensureExisting(email){if(email==='demo@school.com')return;const rows=(await pool.query(`SELECT p.id FROM staff_attendance_people p LEFT JOIN portal_credentials c ON c.user_email=p.user_email AND c.role='staff' AND c.member_id=p.id WHERE p.user_email=$1 AND NOT p.archived AND c.member_id IS NULL AND EXISTS(SELECT 1 FROM portal_roll_numbers r WHERE r.user_email=p.user_email AND r.role='staff' AND r.member_id=p.id AND NOT r.login_disabled)`,[email])).rows;for(const r of rows)await ensureStaff(email,r.id);}
 app.locals.portalEnsureStaff=ensureStaff; app.locals.portalEnsureExistingStaff=ensureExisting;
 const respond=(handler)=>async(req,res)=>{res.set('Cache-Control','no-store');try{await dbReady;res.json(await handler(req,res));}catch(e){if(!e.status)console.error('Portal error:',e.code||e.message);res.status(e.status||500).json({error:e.status?e.message:'Portal service unavailable. Try again.'});}};
 const admin=(method,path,handler)=>app[method]('/api/portal-admin'+path,requireAuth,respond(async(req,res)=>{
  const email=req.user.email;if(method!=='get'&&email==='demo@school.com')throw fail('Demo portal management is read-only.',403);return handler(email,req,res);
 }));
 const classes=async(email)=>(await pool.query(`SELECT DISTINCT upper(regexp_replace(btrim(s."classSection"),'\\s+',' ','g')) AS class_key FROM students s JOIN student_session_profiles p ON p.user_email=s.user_email AND p.student_id=s.id WHERE s.user_email=$1 AND NOT p.completed AND btrim(coalesce(s."classSection",''))<>'' ORDER BY 1`,[email])).rows.map(r=>r.class_key);
 admin('get','',async email=>{
  await rollSync(email);await ensureExisting(email);
  const [staff,students,assignments,qr,cls]=await Promise.all([
   pool.query(`SELECT p.id,p.name,p.staff_code,r.roll_number,(c.member_id IS NOT NULL) AS enabled,(c.temporary_password IS NOT NULL) AS initial_available FROM staff_attendance_people p JOIN portal_roll_numbers r ON r.user_email=p.user_email AND r.role='staff' AND r.member_id=p.id LEFT JOIN portal_credentials c ON c.user_email=p.user_email AND c.role='staff' AND c.member_id=p.id WHERE p.user_email=$1 AND NOT p.archived ORDER BY p.name`,[email]),
   pool.query(`SELECT s.id,s."studentName" AS name,s."fatherName" AS father,s."classSection" AS class_section,r.roll_number,(c.member_id IS NOT NULL) AS enabled,(c.temporary_password IS NOT NULL) AS initial_available FROM students s JOIN student_session_profiles p ON p.user_email=s.user_email AND p.student_id=s.id JOIN portal_roll_numbers r ON r.user_email=s.user_email AND r.role='student' AND r.member_id=s.id LEFT JOIN portal_credentials c ON c.user_email=s.user_email AND c.role='student' AND c.member_id=s.id WHERE s.user_email=$1 AND NOT p.completed ORDER BY s."classSection",s."studentName"`,[email]),
   pool.query(`SELECT a.*,p.name AS teacher_name FROM portal_assignments a JOIN staff_attendance_people p ON p.user_email=a.user_email AND p.id=a.staff_id AND NOT p.archived WHERE a.user_email=$1 AND a.session_year=$2 ORDER BY a.class_key,a.subject_name`,[email,academic.yearForDate()]),
   pool.query('SELECT qr_image FROM portal_school_config WHERE user_email=$1',[email]),classes(email)]);
  return {staff:staff.rows,students:students.rows,assignments:assignments.rows,qr:qr.rows[0]?.qr_image||null,classes:cls,demo:email==='demo@school.com',year:academic.yearLabel(academic.yearForDate())};
 });
 admin('post','/credential',async(email,req)=>{
  const {role,memberId,action}=req.body||{};if(!roleOK(role)||!memberId||!['issue','reveal','reset','disable'].includes(action))throw fail('Choose a member and credential action.');
  return school.transaction(pool,async c=>{
   await c.query('SELECT pg_advisory_xact_lock(hashtext($1))',['portal:'+email]);
   if(!await getMember(c,email,role,memberId))throw fail('Active member not found.',404);
   if(action==='disable'){await c.query('UPDATE portal_roll_numbers SET login_disabled=true WHERE user_email=$1 AND role=$2 AND member_id=$3',[email,role,memberId]);await c.query('DELETE FROM portal_credentials WHERE user_email=$1 AND role=$2 AND member_id=$3',[email,role,memberId]);return {disabled:true};}
   if(action==='issue'||action==='reset'){await c.query('UPDATE portal_roll_numbers SET login_disabled=false WHERE user_email=$1 AND role=$2 AND member_id=$3',[email,role,memberId]);await credential(c,email,role,memberId,action==='reset');}
   const r=(await c.query('SELECT temporary_password FROM portal_credentials WHERE user_email=$1 AND role=$2 AND member_id=$3 FOR UPDATE',[email,role,memberId])).rows[0];
   if(!r?.temporary_password)throw fail('Initial password is unavailable. Reset to issue a new one.',409);
   const password=open(r.temporary_password,email,role,memberId);
   await c.query('UPDATE portal_credentials SET temporary_password=NULL WHERE user_email=$1 AND role=$2 AND member_id=$3',[email,role,memberId]);
   const roll=(await c.query('SELECT roll_number FROM portal_roll_numbers WHERE user_email=$1 AND role=$2 AND member_id=$3',[email,role,memberId])).rows[0];
   return {password,rollNumber:role==='staff'?roll.roll_number:undefined};
  });
 });
 admin('get','/staff-view/:id',async(email,req)=>{
  const member=await getMember(pool,email,'staff',req.params.id);if(!member)throw fail('Staff not found.',404);
  const yr=academic.yearForDate(),[assignments,homework]=await Promise.all([pool.query('SELECT class_key,subject_name FROM portal_assignments WHERE user_email=$1 AND staff_id=$2 AND session_year=$3',[email,member.id,yr]),pool.query('SELECT id,class_key,subject_name,title,details,due_date FROM portal_homework WHERE user_email=$1 AND staff_id=$2 AND session_year=$3 ORDER BY created_at DESC',[email,member.id,yr])]);return {member,photo:await staffPhoto(email,member.id),assignments:assignments.rows,homework:homework.rows};
 });
 admin('put','/qr',async(email,req)=>{
  const qr=req.body?.qr;if(qr!==null){if(typeof qr!=='string'||qr.length>1400000||!/^data:image\/(png|jpeg);base64,[A-Za-z0-9+/=]+$/.test(qr))throw fail('Upload a PNG or JPEG QR image under 1 MB.');const b=Buffer.from(qr.split(',')[1],'base64');if(b.length>1024*1024||!(qr.startsWith('data:image/png')&&b.subarray(0,8).equals(Buffer.from([137,80,78,71,13,10,26,10]))||qr.startsWith('data:image/jpeg')&&b[0]===255&&b[1]===216))throw fail('Invalid QR image.');}
  await pool.query('INSERT INTO portal_school_config(user_email,qr_image) VALUES($1,$2) ON CONFLICT(user_email) DO UPDATE SET qr_image=excluded.qr_image',[email,qr]);return {saved:true};
 });
 admin('post','/assignment',async(email,req)=>{
  const staffId=clean(req.body?.staffId),classKey=norm(req.body?.classKey),subject=clean(req.body?.subject);
  if(!subject||subject.length>80||!await getMember(pool,email,'staff',staffId)||!(await classes(email)).includes(classKey))throw fail('Choose an active staff member, valid class and subject.');
  await pool.query('INSERT INTO portal_assignments(user_email,id,staff_id,session_year,class_key,subject_key,subject_name) VALUES($1,$2,$3,$4,$5,$6,$7) ON CONFLICT DO NOTHING',[email,crypto.randomUUID(),staffId,academic.yearForDate(),classKey,norm(subject),subject]);return {saved:true};
 });
 admin('delete','/assignment/:id',async(email,req)=>{await pool.query('DELETE FROM portal_assignments WHERE user_email=$1 AND id=$2',[email,req.params.id]);return {deleted:true};});
 const attempts=new Map();
 function limit(req){const k=(req.ip||'unknown')+'|'+(req.body?.role==='staff'?clean(req.body?.rollNumber).slice(0,20):norm(req.body?.studentName).slice(0,100)+'|'+norm(req.body?.fatherName).slice(0,100)),now=Date.now();if(attempts.size>10000)for(const [id,v] of attempts)if(v.until<now)attempts.delete(id);const r=attempts.get(k);if(!r||r.until<now){if(attempts.size>20000)throw fail('Try again later.',429);attempts.set(k,{n:1,until:now+60000});}else if(++r.n>12)throw fail('Too many login attempts. Wait one minute.',429);}
 app.post('/api/portal/login',respond(async req=>{
  limit(req);const {role,password}=req.body||{};if(!roleOK(role)||typeof password!=='string'||password.length<8||Buffer.byteLength(password)>72)throw fail('Invalid login details.',401);
  let row;
  if(role==='staff'){const roll=clean(req.body.rollNumber);if(!/^\d{12}$/.test(roll))throw fail('Invalid login details.',401);row=(await pool.query(`SELECT c.* FROM portal_roll_numbers r JOIN portal_credentials c USING(user_email,role,member_id) WHERE r.role='staff' AND r.roll_number=$1`,[roll])).rows[0];}
  else row=(await pool.query("SELECT * FROM portal_credentials WHERE role='student' AND student_lookup=$1",[lookup(password)])).rows[0];
  if(!row||row.user_email==='demo@school.com'||!await bcrypt.compare(password,row.password_hash))throw fail('Invalid login details.',401);
  await rollSync(row.user_email);const member=await getMember(pool,row.user_email,role,row.member_id);
  if(!member||role==='student'&&(norm(member.name)!==norm(req.body.studentName)||norm(member.father)!==norm(req.body.fatherName)))throw fail('Invalid login details.',401);
  const token=crypto.randomBytes(32).toString('base64url');
  await school.transaction(pool,async c=>{const current=(await c.query('SELECT password_hash FROM portal_credentials WHERE user_email=$1 AND role=$2 AND member_id=$3 FOR UPDATE',[row.user_email,role,row.member_id])).rows[0];if(current?.password_hash!==row.password_hash)throw fail('Credentials changed. Try again.',401);await c.query('UPDATE portal_credentials SET temporary_password=NULL WHERE user_email=$1 AND role=$2 AND member_id=$3',[row.user_email,role,row.member_id]);await c.query("DELETE FROM portal_sessions WHERE expires_at<=now()");await c.query("INSERT INTO portal_sessions(token_hash,user_email,role,member_id,expires_at) VALUES($1,$2,$3,$4,now()+interval '7 days')",[sessionHash(token),row.user_email,role,row.member_id]);});
  return {token,role,mustChange:row.must_change};
 }));
 async function identity(req){
  const token=String(req.headers.authorization||'').replace(/^Bearer /,'');if(!/^[A-Za-z0-9_-]{43}$/.test(token))throw fail('Sign in again.',401);
  const r=(await pool.query(`SELECT s.user_email,s.role,s.member_id,c.must_change,c.password_hash FROM portal_sessions s JOIN portal_credentials c USING(user_email,role,member_id) WHERE s.token_hash=$1 AND s.expires_at>now()`,[sessionHash(token)])).rows[0];if(!r)throw fail('Sign in again.',401);
  const member=await getMember(pool,r.user_email,r.role,r.member_id);if(!member)throw fail('Account is no longer active.',401);
  return {...r,member,tokenHash:sessionHash(token)};
 }
 const memberRoute=(method,path,handler,allowChange=false)=>app[method]('/api/portal'+path,respond(async req=>{const i=await identity(req);if(i.must_change&&!allowChange)throw fail('Change your temporary password first.',403);return handler(i,req);}));
 memberRoute('post','/logout',async i=>{await pool.query('DELETE FROM portal_sessions WHERE token_hash=$1',[i.tokenHash]);return {ok:true};},true);
 memberRoute('post','/password',async(i,req)=>{
  if(i.role!=='staff')throw fail('Ask your school admin to reset your password.',403);const p=req.body?.password;if(typeof p!=='string'||p.length<12||Buffer.byteLength(p)>72||!/[A-Za-z]/.test(p)||!/[0-9]/.test(p))throw fail('New password must be at least 12 characters, with letters and numbers.');
  if(await bcrypt.compare(p,i.password_hash))throw fail('Choose a different password.');
  const hash=await bcrypt.hash(p,10);await school.transaction(pool,async c=>{const r=await c.query('UPDATE portal_credentials SET password_hash=$4,must_change=false,temporary_password=NULL,updated_at=now() WHERE user_email=$1 AND role=$2 AND member_id=$3 AND password_hash=$5',[i.user_email,i.role,i.member_id,hash,i.password_hash]);if(!r.rowCount)throw fail('Credentials changed. Sign in again.',401);await c.query('DELETE FROM portal_sessions WHERE user_email=$1 AND role=$2 AND member_id=$3 AND token_hash<>$4',[i.user_email,i.role,i.member_id,i.tokenHash]);});return {ok:true};
 },true);
 memberRoute('get','/dashboard',async i=>{
  await rollSync(i.user_email);const member=await getMember(pool,i.user_email,i.role,i.member_id);if(!member)throw fail('Account no longer active.',401);
  const yr=academic.yearForDate(),profile=(await pool.query('SELECT school_name,school_address,school_phone,school_contact_email FROM user_settings WHERE email=$1',[i.user_email])).rows[0]||{};
  if(i.role==='student'){
   const [homework,qr]=await Promise.all([pool.query('SELECT id,subject_name,title,details,due_date,teacher_name,created_at FROM portal_homework WHERE user_email=$1 AND session_year=$2 AND class_key=$3 ORDER BY due_date DESC,created_at DESC LIMIT 500',[i.user_email,yr,norm(member.class_section)]),pool.query('SELECT qr_image FROM portal_school_config WHERE user_email=$1',[i.user_email])]);
   return {role:i.role,profile,member,year:academic.yearLabel(yr),homework:homework.rows,qr:qr.rows[0]?.qr_image||null};
  }
  const [assignments,homework]=await Promise.all([pool.query('SELECT id,class_key,subject_name FROM portal_assignments WHERE user_email=$1 AND staff_id=$2 AND session_year=$3 ORDER BY class_key,subject_name',[i.user_email,i.member_id,yr]),pool.query('SELECT id,class_key,subject_name,title,details,due_date,created_at FROM portal_homework WHERE user_email=$1 AND staff_id=$2 AND session_year=$3 ORDER BY created_at DESC LIMIT 500',[i.user_email,i.member_id,yr])]);
  return {role:i.role,profile,member,photo:await staffPhoto(i.user_email,i.member_id),year:academic.yearLabel(yr),assignments:assignments.rows,homework:homework.rows};
 });
 memberRoute('post','/homework',async(i,req)=>{
  if(i.role!=='staff')throw fail('Staff access required.',403);const {assignmentId}=req.body||{},title=clean(req.body?.title),details=clean(req.body?.details),due=clean(req.body?.dueDate),yr=academic.yearForDate();
  if(!title||title.length>150||!details||details.length>4000||!school.dateOK(due)||due<school.todayInIndia()||Number(due.slice(0,4))>yr+1)throw fail('Enter a valid homework title, details and due date.');
  const result=await pool.query(`INSERT INTO portal_homework(user_email,id,staff_id,session_year,class_key,subject_key,subject_name,teacher_name,title,details,due_date)
   SELECT a.user_email,$4,a.staff_id,a.session_year,a.class_key,a.subject_key,a.subject_name,p.name,$5,$6,$7 FROM portal_assignments a JOIN staff_attendance_people p ON p.user_email=a.user_email AND p.id=a.staff_id AND NOT p.archived
   WHERE a.user_email=$1 AND a.staff_id=$2 AND a.id=$3 AND a.session_year=$8 RETURNING id`,[i.user_email,i.member_id,assignmentId,crypto.randomUUID(),title,details,due,yr]);
  if(!result.rowCount)throw fail('This class and subject are not assigned to you.',403);return {id:result.rows[0].id};
 });
 memberRoute('delete','/homework/:id',async(i,req)=>{if(i.role!=='staff')throw fail('Staff access required.',403);const r=await pool.query('DELETE FROM portal_homework WHERE user_email=$1 AND staff_id=$2 AND id=$3 AND session_year=$4',[i.user_email,i.member_id,req.params.id,academic.yearForDate()]);if(!r.rowCount)throw fail('Homework not found.',404);return {deleted:true};});
}
module.exports={setupTables,setupTriggers,install};
