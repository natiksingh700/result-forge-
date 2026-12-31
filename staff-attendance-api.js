'use strict';
const crypto=require('node:crypto');
const jpeg=require('jpeg-js');
const cutoff=require('./staff-attendance-cutoff');
const shifts=require('./staff-attendance-shifts');
const location=require('./staff-attendance-location');
const MODEL='human-3.3.6-faceres';
const recordModuleKeys=new Set(['material','uniform']);
function recordModules(value){if(value==null)return [];if(!Array.isArray(value)||value.some(v=>!recordModuleKeys.has(v)))throw fail('Choose valid assigned record modules.');return [...new Set(value)].sort();}
const directoryBuiltins=new Set(['teacher','driver','peon','receptionist','other']);
function directoryLabel(value){if(typeof value!=='string')throw fail('Enter a valid category name.');const label=value.normalize('NFC').trim().replace(/\s+/g,' ');if(!label||label.length>40||/[\x00-\x1f\x7f]/.test(label))throw fail('Enter a category name of 1 to 40 characters.');return {label,key:label.toLowerCase()};}
function secondRole(value){if(value==null)return '';if(typeof value!=='string'||value.trim().length>100||/[\x00-\x1f\x7f]/.test(value))throw fail('Second designation must be 100 characters or fewer.');return value.trim();}
async function directoryCategory(db,email,value){if(value==null||value==='')return '';const {key}=directoryLabel(value);if(directoryBuiltins.has(key))return key;if(!(await db.query('SELECT 1 FROM staff_directory_categories WHERE user_email=$1 AND category_key=$2',[email,key])).rowCount)throw fail('Choose a category created for this school.');return key;}
const fail=(message,status=400)=>Object.assign(new Error(message),{status});
const today=()=>cutoff.today();
const validDate=s=>typeof s==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(s)&&Number.isFinite(Date.parse(s))&&new Date(s).toISOString().slice(0,10)===s;
function vector(v){if(!Array.isArray(v)||v.length<64||v.length>2048||v.some(x=>typeof x!=='number'||!Number.isFinite(x)||Math.abs(x)>1000)||!v.some(x=>Math.abs(x)>1e-8))throw fail('A valid single-face scan is required.');return v;}
// Human's documented embedding similarity; conservative threshold for supervised check-in.
function similarity(a,b){if(a.length!==b.length)return 0;const sum=a.reduce((s,x,i)=>s+(x-b[i])**2,0);return Math.max(0,Math.min(1,(1-Math.sqrt(25*sum)/100-0.2)/0.6));}
// The upload and its template must validate before any staff row is inserted.
// Decode and re-encode a bounded JPEG to remove malformed images and EXIF metadata.
function enrollment(body){
 const {photo,embedding,consent,model}=body||{};
 if(consent!==true)throw fail('Staff consent is required before saving a face photo.');
 if(model!==MODEL)throw fail('Upload and verify a staff face photo before saving.');
 const v=vector(embedding);
 if(typeof photo!=='string'||photo.length>750000||!/^data:image\/jpeg;base64,[A-Za-z0-9+/]+={0,2}$/.test(photo))throw fail('A valid staff photo is required.');
 try{const bytes=Buffer.from(photo.split(',')[1],'base64');
  if(bytes.length<100||bytes[0]!==255||bytes[1]!==216||bytes.at(-2)!==255||bytes.at(-1)!==217)throw Error('Invalid JPEG');
  const img=jpeg.decode(bytes,{useTArray:true,tolerantDecoding:false,maxResolutionInMP:1,maxMemoryUsageInMB:24});
  if(img.width<64||img.height<64||img.width>640||img.height>640)throw Error('Invalid dimensions');
  const clean=jpeg.encode({data:img.data,width:img.width,height:img.height},83).data;
  return {photo:'data:image/jpeg;base64,'+clean.toString('base64'),embedding:v,model};
 }catch{throw fail('Upload a clear, valid staff photo (at least 64 × 64 pixels).');}
}
// Human FaceRes recommends 0.50 for a match. Keep the old stricter 0.65
// single-frame path, and allow the conservative 0.55 floor only for two
// consistent, liveness-verified captures. Never accept on liveness alone.
function matchFrames(reference,frames){
 if(!Array.isArray(frames)||!frames.length)return false;
 if(frames.length===1)return similarity(reference,frames[0])>=0.65;
 const candidates=frames.filter(frame=>similarity(reference,frame)>=0.55);
 for(let i=0;i<candidates.length;i++)for(let j=i+1;j<candidates.length;j++)if(similarity(candidates[i],candidates[j])>=0.65)return true;
 return false;
}
// For staff self-attendance, one live frame must match the enrolled photo
// at FaceRes's 0.50 identity threshold. A second independently live frame
// must show the same face (pair similarity >=.65), but does not need to
// independently match the older portrait. This accommodates pose/lighting
// variation without allowing a lone match or an arbitrary second face.
// Supervised/admin face checks and both liveness and GPS remain unchanged.
function matchSelfFrames(reference,frames,alternates=[]){
 if(!Array.isArray(frames)||frames.length<2)return false;
 // Every group is one independently captured live frame. A normalized or
 // mirrored alternative never counts as an additional live capture.
 const groups=frames.map((f,i)=>alternates[i]?[f,alternates[i]]:[f]);
 for(let i=0;i<groups.length;i++)for(let j=i+1;j<groups.length;j++){
  for(const x of groups[i])for(const y of groups[j]){
   if(Math.max(similarity(reference,x),similarity(reference,y))>=.50&&similarity(x,y)>=.65)return true;
  }
 }
 return false;
}
function scanAlternates(body,frames,{selfAttendance=false}={}){
 if(!selfAttendance)return [];
 return frames.map((f,i)=>{
  const sample=body.frames[i]?.alternate;
  if(sample==null)return null;
  if(typeof sample.real!=='number'||typeof sample.live!=='number'||!Number.isFinite(sample.real)||!Number.isFinite(sample.live)||sample.real<.50||sample.live<.50||sample.real>1||sample.live>1)throw fail('Alternate face capture did not pass live verification.');
  const v=vector(sample.embedding);
  if(v.length!==f.length)throw fail('Alternate face capture has an incompatible template.');
  return v;
 });
}
function scanFrames(body,{selfAttendance=false}={}){
 const minimum=selfAttendance?0.50:0.65;
 if(body?.model!==MODEL)throw fail('Unsupported face model. Reload the page.');
 const frames=body.frames===undefined?[body]:body.frames;
 if(!Array.isArray(frames)||((selfAttendance||body.frames!==undefined)&&frames.length<2)||frames.length>4||!frames.length)throw fail('Capture at least two live face frames. Please try again.');
 return frames.map(f=>{if(typeof f?.real!=='number'||typeof f?.live!=='number'||!Number.isFinite(f.real)||!Number.isFinite(f.live)||f.real<minimum||f.live<minimum||f.real>1||f.live>1)throw fail('Live face check was inconclusive. Try again or use supervised manual attendance.');return vector(f.embedding);});
}
function cipherFor(secret){const key=crypto.createHmac('sha256',secret).update('ResultForge staff biometric v1').digest();return {
 seal(value,aad){const iv=crypto.randomBytes(12),c=crypto.createCipheriv('aes-256-gcm',key,iv);c.setAAD(Buffer.from(aad));const data=Buffer.concat([c.update(JSON.stringify(value),'utf8'),c.final()]);return Buffer.concat([iv,c.getAuthTag(),data]).toString('base64');},
 open(value,aad){const b=Buffer.from(value,'base64'),c=crypto.createDecipheriv('aes-256-gcm',key,b.subarray(0,12));c.setAAD(Buffer.from(aad));c.setAuthTag(b.subarray(12,28));return JSON.parse(Buffer.concat([c.update(b.subarray(28)),c.final()]).toString('utf8'));}
};}
async function setup(c){await c.query(`
 CREATE TABLE IF NOT EXISTS staff_attendance_people (
 user_email text NOT NULL, id text NOT NULL, name text NOT NULL, staff_code text NOT NULL, role text NOT NULL DEFAULT '', created_at timestamptz NOT NULL DEFAULT now(), archived boolean NOT NULL DEFAULT false,
 PRIMARY KEY(user_email,id), UNIQUE(user_email,staff_code));
 ALTER TABLE staff_attendance_people ADD COLUMN IF NOT EXISTS secondary_role text NOT NULL DEFAULT '';
 ALTER TABLE staff_attendance_people ADD COLUMN IF NOT EXISTS directory_category text NOT NULL DEFAULT '';
 ALTER TABLE staff_attendance_people ADD COLUMN IF NOT EXISTS record_modules jsonb NOT NULL DEFAULT '[]'::jsonb;
 CREATE TABLE IF NOT EXISTS staff_directory_categories (
   user_email text NOT NULL, category_key text NOT NULL, label text NOT NULL,
   PRIMARY KEY(user_email,category_key));
 CREATE TABLE IF NOT EXISTS staff_attendance_faces (
 user_email text NOT NULL, staff_id text NOT NULL, encrypted_data text NOT NULL, enrolled_at timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY(user_email,staff_id), FOREIGN KEY(user_email,staff_id) REFERENCES staff_attendance_people(user_email,id) ON DELETE CASCADE);
 CREATE TABLE IF NOT EXISTS staff_attendance_days (
 user_email text NOT NULL, staff_id text NOT NULL, attendance_date date NOT NULL, status text NOT NULL CHECK(status IN ('Present','Absent','Leave')), method text NOT NULL CHECK(method IN ('camera','manual')), recorded_at timestamptz NOT NULL DEFAULT now(), note text NOT NULL DEFAULT '',
 PRIMARY KEY(user_email,staff_id,attendance_date), FOREIGN KEY(user_email,staff_id) REFERENCES staff_attendance_people(user_email,id) ON DELETE RESTRICT);
 CREATE TABLE IF NOT EXISTS staff_attendance_review_requests (
 user_email text NOT NULL, staff_id text NOT NULL, attendance_date date NOT NULL, phase text NOT NULL CHECK(phase IN ('entry','departure')),
 requested_at timestamptz NOT NULL, status text NOT NULL DEFAULT 'pending' CHECK(status IN ('pending','approved','rejected','superseded')),
 generation integer NOT NULL, reviewed_at timestamptz,
 PRIMARY KEY(user_email,staff_id,attendance_date,phase),
 FOREIGN KEY(user_email,staff_id) REFERENCES staff_attendance_people(user_email,id) ON DELETE CASCADE);
 CREATE INDEX IF NOT EXISTS staff_attendance_review_pending ON staff_attendance_review_requests(user_email,attendance_date) WHERE status='pending';
 CREATE INDEX IF NOT EXISTS staff_attendance_by_date ON staff_attendance_days(user_email,attendance_date);
`);await cutoff.setup(c);await c.query(`
 ALTER TABLE staff_attendance_rules ADD COLUMN IF NOT EXISTS school_location jsonb;
 -- Each authorized simple operation uses one implicit transaction and one database
 -- round trip, with the same school lock, audit event and rollback guarantees.
 CREATE OR REPLACE FUNCTION rf_staff_mutation(p_email text,p_action text,p_id text,p_payload jsonb) RETURNS jsonb LANGUAGE plpgsql AS $$
 DECLARE v_staff staff_attendance_people%ROWTYPE; v_day staff_attendance_days%ROWTYPE; v_previous staff_attendance_days%ROWTYPE; v_entry timestamptz; v_departure timestamptz; v_shift jsonb; v_count int; v_result jsonb; v_action text; v_summary text; v_date date; v_now timestamptz; v_today date;
 BEGIN
  PERFORM pg_advisory_xact_lock(hashtext('attendance:'||p_email));
  v_now:=coalesce((p_payload->>'_now')::timestamptz,clock_timestamp());v_today:=(v_now AT TIME ZONE 'Asia/Kolkata')::date;
  IF p_email='demo@school.com' THEN RETURN jsonb_build_object('error','Shared demo is read-only for staff attendance.','status',403); END IF;
  IF p_action='manual' AND NOT rf_staff_enabled(p_email) THEN RETURN jsonb_build_object('error','Staff attendance is switched OFF for this school.','status',423); END IF;
  PERFORM rf_staff_finalize(p_email,v_now);
  IF p_action='create' THEN
   INSERT INTO staff_attendance_people(user_email,id,name,staff_code,role,secondary_role,directory_category,record_modules,created_at) VALUES(p_email,p_id,p_payload->>'name',p_payload->>'code',p_payload->>'role',coalesce(p_payload->>'secondaryRole',''),coalesce(p_payload->>'directoryCategory',''),coalesce(p_payload->'recordModules','[]'::jsonb),v_now) RETURNING * INTO v_staff;
   INSERT INTO staff_attendance_rules(user_email,effective_from,finalized_through) VALUES(p_email,v_today,v_today-1) ON CONFLICT(user_email) DO NOTHING;
   IF p_payload->>'encrypted' IS NOT NULL THEN
    INSERT INTO staff_attendance_faces(user_email,staff_id,encrypted_data) VALUES(p_email,p_id,p_payload->>'encrypted');
    v_result:=jsonb_build_object('id',p_id,'enrolled',true); v_summary:='Staff added with consented face enrollment: '||v_staff.name;
   ELSE
    IF lower(btrim(v_staff.role)) NOT IN ('driver','peon') THEN RAISE EXCEPTION 'Only drivers and peons may be added without a face enrollment'; END IF;
    v_result:=jsonb_build_object('id',p_id,'enrolled',false); v_summary:='Staff added without face enrollment: '||v_staff.name;
   END IF;
   v_action:='added';
  ELSE
   SELECT * INTO v_staff FROM staff_attendance_people WHERE user_email=p_email AND id=p_id;
   IF NOT FOUND THEN RETURN jsonb_build_object('error','Staff member not found.','status',404); END IF;
   IF p_action='replace' THEN
    IF v_staff.archived THEN RETURN jsonb_build_object('error','Archived staff cannot be enrolled.','status',400); END IF;
    INSERT INTO staff_attendance_faces(user_email,staff_id,encrypted_data) VALUES(p_email,p_id,p_payload->>'encrypted') ON CONFLICT(user_email,staff_id) DO UPDATE SET encrypted_data=excluded.encrypted_data,enrolled_at=now();
    v_result:=jsonb_build_object('enrolled',true); v_action:='edited'; v_summary:='Consented face enrollment updated: '||v_staff.name;
   ELSIF p_action='revoke' THEN
    DELETE FROM staff_attendance_faces WHERE user_email=p_email AND staff_id=p_id;
    v_result:=jsonb_build_object('enrolled',false);v_action:='deleted';v_summary:='Face enrollment removed: '||v_staff.name;
   ELSIF p_action='archive' THEN
    UPDATE staff_attendance_people SET archived=true,archived_at=coalesce(archived_at,v_now) WHERE user_email=p_email AND id=p_id;
    DELETE FROM staff_attendance_faces WHERE user_email=p_email AND staff_id=p_id;
    v_result:=jsonb_build_object('archived',true); v_action:='edited';v_summary:='Staff archived: '||v_staff.name;
   ELSIF p_action='delete' THEN
    IF (p_payload->>'code') IS DISTINCT FROM v_staff.staff_code THEN RETURN jsonb_build_object('error','Type the exact staff ID to confirm permanent deletion.','status',400); END IF;
    SELECT count(*)::int INTO v_count FROM staff_attendance_days WHERE user_email=p_email AND staff_id=p_id;
    IF (p_payload->>'count')::int IS DISTINCT FROM v_count THEN RETURN jsonb_build_object('error','Attendance has changed. Refresh the register and confirm again.','status',409); END IF;
    DELETE FROM staff_attendance_days WHERE user_email=p_email AND staff_id=p_id;
    DELETE FROM staff_attendance_people WHERE user_email=p_email AND id=p_id;
    v_result:=jsonb_build_object('deleted',true,'removedAttendance',v_count);v_action:='deleted';v_summary:='Staff permanently deleted: '||v_staff.name||' · '||v_staff.staff_code||' · '||v_count||' attendance records removed';
   ELSIF p_action='manual' THEN
    v_date:=(p_payload->>'date')::date;
    IF v_staff.archived AND NOT EXISTS(SELECT 1 FROM staff_attendance_days WHERE user_email=p_email AND staff_id=p_id AND attendance_date=v_date) THEN RETURN jsonb_build_object('error','Cannot add new attendance for archived staff.','status',400); END IF;
    SELECT * INTO v_previous FROM staff_attendance_days WHERE user_email=p_email AND staff_id=p_id AND attendance_date=v_date;
    -- Absence/leave corrections invalidate erroneous punches, not just their
    -- status badge. Keep the before/after timestamps in the audit summary below.
    -- Present-to-present time corrections still preserve omitted punch values.
    IF p_payload->>'status'='Present' THEN
     v_entry:=coalesce((p_payload->>'entryAt')::timestamptz,CASE WHEN v_previous.status='Present' THEN v_previous.entry_at END);
     v_departure:=coalesce((p_payload->>'departureAt')::timestamptz,CASE WHEN v_previous.status='Present' THEN v_previous.departure_at END);
     v_shift:=coalesce(CASE WHEN v_previous.status='Present' THEN v_previous.shift_rules END,CASE WHEN v_entry IS NOT NULL THEN rf_staff_schedule_for(p_email,v_date) ELSE NULL END);
    ELSE
     v_entry:=NULL;v_departure:=NULL;v_shift:=NULL;
    END IF;
    IF (v_departure IS NOT NULL AND (v_entry IS NULL OR v_departure<v_entry)) THEN RETURN jsonb_build_object('error','Departure must be at or after the recorded entry.','status',400); END IF;
    INSERT INTO staff_attendance_days(user_email,staff_id,attendance_date,status,method,note,recorded_at,entry_at,departure_at,departure_method,shift_rules,day_override)
    VALUES(p_email,p_id,v_date,p_payload->>'status','manual',p_payload->>'note',v_now,v_entry,v_departure,CASE WHEN v_departure IS NULL THEN NULL WHEN p_payload->>'departureAt' IS NOT NULL THEN 'manual' ELSE v_previous.departure_method END,v_shift,p_payload->>'dayOverride')
    ON CONFLICT(user_email,staff_id,attendance_date) DO UPDATE SET status=excluded.status,method='manual',note=excluded.note,recorded_at=excluded.recorded_at,entry_at=excluded.entry_at,departure_at=excluded.departure_at,departure_method=excluded.departure_method,shift_rules=excluded.shift_rules,day_override=excluded.day_override RETURNING * INTO v_day;
    PERFORM rf_staff_reconcile_inferred_day(p_email,v_date,v_now);
    SELECT count(*)::int INTO v_count FROM staff_attendance_days WHERE user_email=p_email AND staff_id=p_id;
    v_result:=jsonb_build_object('ok',true,'record',to_jsonb(v_day)-'user_email','attendanceCount',v_count);v_action:='edited';v_summary:='Staff attendance manually recorded: '||v_staff.name||' · '||v_date||' · '||coalesce(v_day.day_override,v_day.status)||
     ' · entry '||coalesce(to_char(v_previous.entry_at AT TIME ZONE 'Asia/Kolkata','HH24:MI'),'—')||' → '||coalesce(to_char(v_day.entry_at AT TIME ZONE 'Asia/Kolkata','HH24:MI'),'—')||
     ' · departure '||coalesce(to_char(v_previous.departure_at AT TIME ZONE 'Asia/Kolkata','HH24:MI'),'—')||' → '||coalesce(to_char(v_day.departure_at AT TIME ZONE 'Asia/Kolkata','HH24:MI'),'—');
   ELSE RETURN jsonb_build_object('error','Unsupported staff action.','status',400); END IF;
  END IF;
  INSERT INTO audit_events(user_email,actor_email,category,action,entity_type,entity_id,summary) VALUES(p_email,p_email,'staff-attendance',v_action,'staff_attendance',p_id,v_summary);
  RETURN v_result;
 END; $$;
`);}
function install(app,{pool,dbReady,requireAuth,secret,writeAuditEvent}){
 const crypt=cipherFor(secret);
 cutoff.start(pool,dbReady);
 const route=(method,path,handler)=>app[method]('/api/staff-attendance'+path,requireAuth,async(req,res)=>{res.set('Cache-Control','no-store');let c;try{await dbReady;const email=req.user.email;if(method==='post'&&path==='/scan'&&email!=='demo@school.com'&&(req.body?.phase===undefined||req.body?.phase==='entry')){const now=cutoff.clock(),rules=(await pool.query('SELECT rf_staff_schedule_for($1,$2) AS rules,rf_staff_enabled($1) AS enabled',[email,cutoff.today(now)])).rows[0];if(!rules.enabled)throw fail('Staff attendance is switched OFF for this school.',423);if(cutoff.closed(now,rules.rules)){await pool.query('SELECT rf_staff_finalize($1,$2)',[email,now.toISOString()]);throw fail('Entry attendance closed at '+shifts.label(rules.rules.entryCutoff)+' IST. Departure remains available for staff who entered. Ask the admin for a manual correction.',409);}}c=await pool.connect();await c.query('BEGIN');if(method!=='get'){
 if(email==='demo@school.com')throw fail('Shared demo is read-only for staff attendance. Use your private school account to enroll a consenting staff member.',403);
 await c.query('SELECT pg_advisory_xact_lock(hashtext($1))',['attendance:'+email]);}
 const result=await handler(c,email,req);await c.query('COMMIT');res.json(result);
 }catch(e){if(c)await c.query('ROLLBACK').catch(()=>{});if(require('./staff-quota').isQuotaError(e))return res.status(409).json({error:e.message});if(e.code==='23505')return res.status(409).json({error:'That staff code is already in use.'});if(!e.status)console.error('Staff attendance error:',e.code||e.message);res.status(e.status||500).json({error:e.status?e.message:'Unable to complete staff attendance request.'});}finally{c?.release();}});
 const audit=(c,req,action,id,summary)=>writeAuditEvent(req,{category:'staff-attendance',entityType:'staff_attendance',action,entityId:id,summary},c);
 const fast=(method,path,handler)=>app[method]('/api/staff-attendance'+path,requireAuth,async(req,res)=>{res.set('Cache-Control','no-store');try{await dbReady;const email=req.user.email;if(method!=='get'&&email==='demo@school.com')throw fail('Shared demo is read-only for staff attendance. Use your private school account to enroll a consenting staff member.',403);res.json(await handler(email,req));}catch(e){if(require('./staff-quota').isQuotaError(e))return res.status(409).json({error:e.message});if(e.code==='23505')return res.status(409).json({error:'That staff code is already in use.'});if(!e.status)console.error('Staff attendance error:',e.code||e.message);res.status(e.status||500).json({error:e.status?e.message:'Unable to complete staff attendance request.'});}});
 // Public place search, authenticated admin only; no location changes.
 fast('post','/location-search',async(email,req)=>{
  const {cleanQuery,savedCampusMatch,searchCampus}=require('./campus-search'),query=cleanQuery(req.body?.query);
  const school=(await pool.query(`SELECT s.school_name,s.school_address,b.display_name,r.school_location
   FROM users u LEFT JOIN user_settings s ON s.email=u.email
   LEFT JOIN rf_school_branding b ON b.user_email=u.email AND b.enabled
   LEFT JOIN staff_attendance_rules r ON r.user_email=u.email WHERE u.email=$1`,[email])).rows[0];
  const saved=savedCampusMatch(query,school);
  return {results:saved?[saved]:await searchCampus(query)};
 });
 const mutate=async(email,action,id,payload)=>{const result=(await pool.query('SELECT rf_staff_mutation($1,$2,$3,$4::jsonb) AS result',[email,action,id||'',JSON.stringify({...payload,_now:cutoff.clock().toISOString()})])).rows[0].result;if(result.error)throw fail(result.error,result.status);return result;};
 // A single, consistent snapshot rather than two reads inside a client-side transaction.
 fast('get','',async(email,req)=>{const now=cutoff.clock(),day=cutoff.today(now),date=req.query.date||day;await app.locals.portalEnsureExistingStaff?.(email);if(!validDate(date))throw fail('Choose a valid attendance date.');const month=date.slice(0,7)+'-01';const row=(await pool.query('SELECT rf_staff_snapshot($1,$2::date,$3::timestamptz) AS result',[email,month,now.toISOString()])).rows[0].result;const pending=(await pool.query(`SELECT q.staff_id,q.attendance_date::text AS date,q.phase,q.requested_at,p.name,p.staff_code FROM staff_attendance_review_requests q JOIN staff_attendance_people p ON p.user_email=q.user_email AND p.id=q.staff_id WHERE q.user_email=$1 AND q.status='pending' ORDER BY q.requested_at LIMIT 200`,[email])).rows;return {today:day,date,pendingReviews:pending,schoolLocation:await campus(pool,email),...row,records:row.records.map(r=>shifts.decorate(r,now)),todayRecords:row.todayRecords.map(r=>shifts.decorate(r,now)),cutoffClosed:cutoff.closed(now,row.schedule),cutoffAt:cutoff.cutoffAt(now,row.schedule).toISOString(),closingAt:shifts.at(day,row.schedule.closing).toISOString(),serverNow:now.toISOString(),demo:email==='demo@school.com'};});
 // Per-school switch, persisted and serialized with the same attendance lock.
 // A fresh challenge is required even after OFF/ON on the same date.
 const attendanceMode=async(c,email)=>(await c.query('SELECT attendance_enabled,attendance_generation FROM staff_attendance_rules WHERE user_email=$1',[email])).rows[0]||{attendance_enabled:true,attendance_generation:0};
 const requireEnabled=async(c,email)=>{const mode=await attendanceMode(c,email);if(!mode.attendance_enabled)throw fail('Staff attendance is switched OFF for this school. Ask your administrator.',423);return mode;};
 route('put','/enabled',async(c,email,req)=>{
  if(typeof req.body?.enabled!=='boolean')throw fail('Choose ON or OFF.');
  await require('./platform-access').assertAdminSession(c,email,req.user.sid);
  await require('./platform-control').assertUnlocked(c,email,'staff_management');
  const enabled=req.body.enabled,old=await attendanceMode(c,email),now=cutoff.clock(),day=cutoff.today(now);
  if(old.attendance_enabled===enabled)return {attendanceEnabled:enabled};
  const rule=(await c.query('SELECT rf_staff_schedule_for($1,$2) AS rules',[email,day])).rows[0].rules;
  // Resume at today's cutoff only if it has not passed. A paused interval
  // is never automatically backfilled with holiday or absence records.
  const resume=enabled?(cutoff.closed(now,rule)?shifts.nextDay(day):day):null;
  await c.query(`INSERT INTO staff_attendance_rules(user_email,effective_from,finalized_through,attendance_enabled,attendance_generation,auto_resume_from)
   VALUES($1,$2,$2::date-1,$3,1,$4)
   ON CONFLICT(user_email) DO UPDATE SET attendance_enabled=excluded.attendance_enabled,attendance_generation=staff_attendance_rules.attendance_generation+1,
    auto_resume_from=CASE WHEN excluded.attendance_enabled THEN excluded.auto_resume_from ELSE staff_attendance_rules.auto_resume_from END,
    finalized_through=CASE WHEN excluded.attendance_enabled THEN greatest(staff_attendance_rules.finalized_through,excluded.auto_resume_from-1) ELSE staff_attendance_rules.finalized_through END`,[email,day,enabled,resume]);
  await audit(c,req,'edited',email,'Staff attendance switched '+(enabled?'ON':'OFF')+' · '+day);
  return {attendanceEnabled:enabled};
 });
 route('put','/schedule',async(c,email,req)=>{
  const rule=shifts.validate(req.body),now=cutoff.clock(),day=cutoff.today(now);
  // Existing punches and finalized days keep their original rules. New settings
  // apply today only if attendance hasn't started or been finalized yet.
  await c.query('SELECT rf_staff_finalize($1,$2)',[email,now.toISOString()]);
  const locked=(await c.query(`SELECT EXISTS(SELECT 1 FROM staff_attendance_days WHERE user_email=$1 AND attendance_date=$2) OR EXISTS(SELECT 1 FROM staff_attendance_review_requests WHERE user_email=$1 AND attendance_date=$2 AND status='pending') OR EXISTS(SELECT 1 FROM staff_attendance_rules WHERE user_email=$1 AND finalized_through>=$2) OR $3::timestamptz>= (($2::date+rf_staff_entry_cutoff($1,$2::date)) AT TIME ZONE 'Asia/Kolkata') AS locked`,[email,day,now.toISOString()])).rows[0].locked;
  let effective=locked?shifts.nextDay(day):day;
  // A new earlier cutoff must not retroactively mark the current day closed.
  if(+now>=+shifts.at(day,rule.entryCutoff))effective=shifts.nextDay(day);
  await c.query(`INSERT INTO staff_attendance_schedules(user_email,effective_from,opening,half_arrival,full_departure,closing,entry_cutoff) VALUES($1,$2,$3,$4,$5,$6,$7)
    ON CONFLICT(user_email,effective_from) DO UPDATE SET opening=excluded.opening,half_arrival=excluded.half_arrival,full_departure=excluded.full_departure,closing=excluded.closing,entry_cutoff=excluded.entry_cutoff`,[email,effective,rule.opening,rule.halfArrival,rule.fullDeparture,rule.closing,rule.entryCutoff]);
  await audit(c,req,'edited',effective,'Attendance rules effective '+effective+' · opening '+rule.opening+', half-day after '+rule.halfArrival+', full departure from '+rule.fullDeparture+', closing '+rule.closing+', entry cutoff '+rule.entryCutoff);
  return {schedule:{...rule,effectiveFrom:effective},effectiveFrom:effective};
 });
 fast('put','/calendar',async(email,req)=>{const {date,working}=req.body||{};if(!validDate(date)||typeof working!=='boolean')throw fail('Choose a valid date and school day setting.');const result=(await pool.query('SELECT rf_staff_set_workday($1,$2::date,$3,$4::timestamptz) AS result',[email,date,working,cutoff.clock().toISOString()])).rows[0].result;if(result.error)throw fail(result.error,result.status);return result;});
 // Directory metadata deliberately never modifies punches, attendance rules, salary or login identity.
 route('post','/directory-categories',async(c,email,req)=>{
  const {key,label}=directoryLabel(req.body?.label);
  if(key==='all'||key==='auto'||directoryBuiltins.has(key))throw fail('That category already exists or is reserved.',409);
  if((await c.query('SELECT 1 FROM staff_directory_categories WHERE user_email=$1 AND category_key=$2',[email,key])).rowCount)throw fail('That category already exists.',409);
  if(Number((await c.query('SELECT count(*) FROM staff_directory_categories WHERE user_email=$1',[email])).rows[0].count)>=50)throw fail('You can create up to 50 custom categories.');
  await c.query('INSERT INTO staff_directory_categories(user_email,category_key,label) VALUES($1,$2,$3)',[email,key,label]);
  await audit(c,req,'added',key,'Staff directory category added: '+label);
  return {category_key:key,label};
 });
 route('put','/staff/:id/directory-profile',async(c,email,req)=>{
  const role=secondRole(req.body?.secondaryRole),category=await directoryCategory(c,email,req.body?.directoryCategory),modules=req.body?.recordModules===undefined?null:recordModules(req.body.recordModules);
  const row=(await c.query('UPDATE staff_attendance_people SET secondary_role=$3,directory_category=$4,record_modules=coalesce($5::jsonb,record_modules) WHERE user_email=$1 AND id=$2 AND NOT archived RETURNING id,name,role,secondary_role,directory_category,record_modules',[email,req.params.id,role,category,modules===null?null:JSON.stringify(modules)])).rows[0];
  if(!row)throw fail('Active staff member not found.',404);
  await audit(c,req,'edited',row.id,'Staff directory details updated: '+row.name+' · Records: '+(row.record_modules.join(', ')||'None'));
  return row;
 });
 fast('post','/staff',async(email,req)=>{const name=String(req.body?.name||'').trim(),code=String(req.body?.code||'').trim().toUpperCase();let role=String(req.body?.role||'').trim(),secondaryRoleValue=secondRole(req.body?.secondaryRole);if(!role&&secondaryRoleValue){role=secondaryRoleValue;secondaryRoleValue='';}const directoryCategoryValue=await directoryCategory(pool,email,req.body?.directoryCategory),modules=recordModules(req.body?.recordModules);if(!name||name.length>100||role.length>100||!/^[A-Z0-9_-]{1,30}$/.test(code))throw fail('Enter a staff name and unique staff ID (letters, numbers, hyphens or underscores).');const optionalPhoto=['driver','peon'].includes(String(req.body?.role||'').trim().toLowerCase()),hasFace=['photo','embedding','model'].some(key=>req.body?.[key]!=null&&req.body[key]!=='')||req.body?.consent===true;const value=optionalPhoto&&!hasFace?null:enrollment(req.body),id=crypto.randomUUID();const result=await mutate(email,'create',id,{name,role,code,secondaryRole:secondaryRoleValue,directoryCategory:directoryCategoryValue,recordModules:modules,encrypted:value?crypt.seal(value,email+':'+id):null});await app.locals.portalEnsureStaff?.(email,id);const roll=(await pool.query("SELECT roll_number FROM portal_roll_numbers WHERE user_email=$1 AND role='staff' AND member_id=$2",[email,id])).rows[0];return {...result,role,secondary_role:secondaryRoleValue,directory_category:directoryCategoryValue,record_modules:modules,roll_number:roll?.roll_number,portal_enabled:true,initial_available:true};});
 fast('put','/staff/:id/face',async(email,req)=>{const id=req.params.id;return mutate(email,'replace',id,{encrypted:crypt.seal(enrollment(req.body),email+':'+id)});});
 fast('delete','/staff/:id/face',async(email,req)=>mutate(email,'revoke',req.params.id,{}));
 fast('delete','/staff/:id',async(email,req)=>{if(typeof req.body?.confirmCode!=='string')throw fail('Type the exact staff ID to confirm permanent deletion.');const count=req.body.expectedRecordCount;if(!Number.isInteger(count)||count<0||count>2147483647)throw fail('Attendance has changed. Refresh the register and confirm again.',409);return mutate(email,'delete',req.params.id,{code:req.body.confirmCode.trim().toUpperCase(),count});});
 fast('patch','/staff/:id',async(email,req)=>{if(req.body?.archived!==true)throw fail('Only archive is supported.');return mutate(email,'archive',req.params.id,{});});
 async function recordScan(c,email,staffId,body,onAudit,options={}){
  const scanTime=cutoff.clock(),date=cutoff.today(scanTime),phase=body?.phase??'entry';
  if(!['entry','departure'].includes(phase))throw fail('Select Entry or Departure.');
  await requireEnabled(c,email);
  const rules=(await c.query('SELECT rf_staff_schedule_for($1,$2) AS rules',[email,date])).rows[0].rules;
  if(phase==='entry'&&cutoff.closed(scanTime,rules))throw fail('Entry attendance closed at '+shifts.label(rules.entryCutoff)+' IST. Ask the admin for a manual correction.',409);
  await c.query('SELECT rf_staff_finalize($1,$2)',[email,scanTime.toISOString()]);
  const p=(await c.query(`SELECT p.id,p.name,p.archived,f.encrypted_data,to_jsonb(d)-'user_email' AS record,(SELECT count(*)::int FROM staff_attendance_days x WHERE x.user_email=p.user_email AND x.staff_id=p.id) AS attendance_count
   FROM staff_attendance_people p LEFT JOIN staff_attendance_faces f ON f.user_email=p.user_email AND f.staff_id=p.id LEFT JOIN staff_attendance_days d ON d.user_email=p.user_email AND d.staff_id=p.id AND d.attendance_date=$3 WHERE p.user_email=$1 AND p.id=$2`,[email,staffId,date])).rows[0];
  if(!p)throw fail('Staff member not found.',404);if(p.archived)throw fail('Staff is archived.');
  const existing=p.record;
  if(phase==='entry'&&existing?.status==='Present')return {already:true,phase,date,recordedAt:existing.entry_at||existing.recorded_at,record:shifts.decorate(existing,scanTime),attendanceCount:p.attendance_count};
  if(phase==='entry'&&existing?.status)throw fail('An attendance status already exists today. Ask the admin to review it.',409);
  if(phase==='departure'){
   if(existing?.status!=='Present'||!existing.entry_at)throw fail('Mark Entry first, or ask the admin to correct the entry time.',409);
   if(existing.departure_at)return {already:true,phase,date,recordedAt:existing.departure_at,record:shifts.decorate(existing,scanTime),attendanceCount:p.attendance_count};
   if(existing.day_override)throw fail('This attendance was finalized manually. Ask the admin to review it.',409);
   if(+scanTime<Date.parse(existing.entry_at))throw fail('Departure cannot be earlier than entry.',409);
  }
  if(!p.encrypted_data)throw fail('Face enrollment is missing.');
  const frames=scanFrames(body||{},options),alternates=scanAlternates(body||{},frames,options);let ref;try{ref=crypt.open(p.encrypted_data,email+':'+p.id);}catch{throw fail('Face enrollment cannot be read. Re-enroll with staff consent.',409);}const ordinaryMatch=ref.model===MODEL&&matchFrames(ref.embedding,frames),multiMatch=ref.model===MODEL&&options.selfAttendance===true&&!ordinaryMatch&&matchSelfFrames(ref.embedding,frames),alternateMatch=ref.model===MODEL&&options.selfAttendance===true&&!ordinaryMatch&&!multiMatch&&matchSelfFrames(ref.embedding,frames,alternates);
  if(!ordinaryMatch&&!multiMatch&&!alternateMatch){
   const mismatch=message=>Object.assign(fail(message,422),{code:'ATTENDANCE_FACE_RETRY'});
   if(options.selfAttendance===true&&ref.model===MODEL&&[...frames,...alternates.filter(Boolean)].some(f=>similarity(ref.embedding,f)>=.50))throw mismatch('A live face matched the saved photo for '+p.name+', but the additional live captures did not consistently show the same face. Keep only your face centred in the camera and retry. Attendance was not marked.');
   throw mismatch('Face did not match the saved staff photo for '+p.name+'. Check that this is your account. If this keeps happening, ask your admin to use Change photo → Use camera for photo with your consent. Attendance was not marked.');
  }
  if(body.review===true)return {faceChecked:true,multiMatch,alternateMatch};
  const gpsNote=options.flexibleUncertainty?'Flexible GPS '+phase+': estimated point inside approved radius; location uncertainty crosses boundary.':'';
  const record=phase==='entry'
   ?(await c.query(`INSERT INTO staff_attendance_days(user_email,staff_id,attendance_date,status,method,recorded_at,entry_at,shift_rules,note)
     VALUES($1,$2,$3,'Present','camera',$4,$4,$5,$6) RETURNING to_jsonb(staff_attendance_days)-'user_email' AS record`,[email,p.id,date,scanTime.toISOString(),rules,gpsNote])).rows[0].record
   :(await c.query(`UPDATE staff_attendance_days SET departure_at=$4,departure_method='camera',note=concat_ws(' · ',nullif(note,''),nullif($5,'')) WHERE user_email=$1 AND staff_id=$2 AND attendance_date=$3 RETURNING to_jsonb(staff_attendance_days)-'user_email' AS record`,[email,p.id,date,scanTime.toISOString(),gpsNote])).rows[0].record;
  await c.query("UPDATE staff_attendance_review_requests SET status='superseded',reviewed_at=$5 WHERE user_email=$1 AND staff_id=$2 AND attendance_date=$3 AND phase=$4 AND status='pending'",[email,p.id,date,phase,scanTime.toISOString()]);
  const decorated=shifts.decorate(record,scanTime);
  await onAudit(phase==='entry'?'added':'edited',p.id,'Staff '+phase+' recorded: '+p.name+' · '+date+' · '+(phase==='entry'?'Entry recorded':decorated.day_result)+(multiMatch?' · Standard reference match with consistent additional live capture':alternateMatch?' · Normalized mirrored face match with consistent live capture':''));
  return {already:false,phase,date,recordedAt:phase==='entry'?record.entry_at:record.departure_at,record:decorated,attendanceCount:p.attendance_count+(phase==='entry'?1:0)};
 }
 route('post','/scan',async(c,email,req)=>recordScan(c,email,req.body?.staffId,{...req.body,review:false},(action,id,summary)=>audit(c,req,action,id,summary)));
 // Campus coordinates are managed only by school admin. Staff members are
 // given their own attendance status and whether a location is configured,
 // not the stored campus coordinates or anyone else's attendance.
 async function campus(c,email){
  return (await c.query('SELECT school_location FROM staff_attendance_rules WHERE user_email=$1',[email])).rows[0]?.school_location||null;
 }
 route('put','/location',async(c,email,req)=>{
  const previous=await campus(c,email),config=location.validateSetup({...req.body,verificationMode:req.body?.verificationMode??previous?.verificationMode,maxAccuracy:req.body?.maxAccuracy===undefined?previous?.maxAccuracy:req.body.maxAccuracy}),today=cutoff.today();
  await c.query(`INSERT INTO staff_attendance_rules(user_email,effective_from,finalized_through,school_location)
    VALUES($1,$2,$2::date-1,$3) ON CONFLICT(user_email) DO UPDATE SET school_location=excluded.school_location`,[email,today,JSON.stringify(config)]);
  await audit(c,req,'edited',email,'School self-attendance location configured · radius '+config.radius+' m · '+(config.verificationMode==='flexible'?'Flexible GPS (estimated point; accuracy limit '+location.accuracyLimit(config)+' m)':'Strict GPS (entire estimated area)'));
  return {schoolLocation:config};
 });
 const challenge=location.challenges(secret);
 const getSelfStatus=async(c,email,id)=>{
  const now=cutoff.clock(),date=cutoff.today(now);
  await c.query('SELECT rf_staff_finalize($1,$2)',[email,now.toISOString()]);
  const row=(await c.query(`SELECT p.name,p.staff_code,(f.staff_id IS NOT NULL) AS enrolled,to_jsonb(d)-'user_email' AS record,rf_staff_schedule_for($1,$3) AS rules
    FROM staff_attendance_people p LEFT JOIN staff_attendance_faces f ON f.user_email=p.user_email AND f.staff_id=p.id
    LEFT JOIN staff_attendance_days d ON d.user_email=p.user_email AND d.staff_id=p.id AND d.attendance_date=$3
    WHERE p.user_email=$1 AND p.id=$2 AND NOT p.archived`,[email,id,date])).rows[0];
  if(!row)throw fail('Staff member is no longer active.',401);
  const record=row.record?shifts.decorate(row.record,now):null,config=await campus(c,email),mode=await attendanceMode(c,email),locationNeedsCorrection=location.sameCoordinates(config),configured=!!config&&!locationNeedsCorrection;
  const reviews=(await c.query('SELECT phase,status,requested_at,reviewed_at FROM staff_attendance_review_requests WHERE user_email=$1 AND staff_id=$2 AND attendance_date=$3 ORDER BY requested_at',[email,id,date])).rows;
  return {reviews,today:date,name:row.name,staffCode:row.staff_code,attendanceEnabled:mode.attendance_enabled,enrolled:row.enrolled,configured,locationNeedsCorrection,locationAccuracyLimit:configured?location.accuracyLimit(location.validateConfig(config)):null,locationRadius:configured?config.radius:null,locationVerificationMode:config?.verificationMode==='flexible'?'flexible':'strict',record,cutoffClosed:cutoff.closed(now,row.rules),entryAllowed:mode.attendance_enabled&&configured&&row.enrolled&&!record?.status&&!cutoff.closed(now,row.rules),departureAllowed:mode.attendance_enabled&&configured&&row.enrolled&&record?.status==='Present'&&!!record.entry_at&&!record.departure_at&&!record.day_override};
 };
 app.locals.staffSelfAttendance=async(i,operation,body={})=>{
  if(i.role!=='staff')throw fail('Staff access required.',403);
  const email=i.user_email,id=i.member_id,platform=require('./platform-control');
  if(email==='demo@school.com')throw fail('Shared demo is read-only.',403);
  return require('./school-data').transaction(pool,async c=>{
   // Recheck the bearer session inside this mutation, not just on request
   // entry; school-wide feature/access locks and archived/revoked staff fail.
   await require('./platform-access').assertActive(c,email);await platform.assertUnlocked(c,email,'staff_management','staff_portal');
   await c.query('SELECT pg_advisory_xact_lock(hashtext($1))',['attendance:'+email]);
   const session=(await c.query(`SELECT 1 FROM portal_sessions s JOIN portal_credentials p USING(user_email,role,member_id)
     WHERE s.token_hash=$1 AND s.user_email=$2 AND s.role='staff' AND s.member_id=$3 AND s.expires_at>now() AND NOT p.must_change`,[i.tokenHash,email,id])).rowCount;
   if(!session)throw fail('Sign in again.',401);
   if(operation==='status')return getSelfStatus(c,email,id);
   if(body.staffId!==undefined||body.memberId!==undefined||body.date!==undefined)throw fail('Self attendance is available only for your own account and today.',400);
   const phase=body.phase;if(!['entry','departure'].includes(phase))throw fail('Select Entry or Departure.');
   const mode=await requireEnabled(c,email),config=await campus(c,email),review=body.review===true,date=cutoff.today();
   if(review&&operation==='challenge')location.checkReviewLocation(config,body.location);
   else if(!review)location.checkLocation(config,body.location);
   const context=[email,id,i.tokenHash,phase,config,mode.attendance_generation,...(review?['admin-review',date]:[])];
   if(operation==='challenge'){
    const current=await getSelfStatus(c,email,id);
    if(!current[phase+'Allowed'])throw fail('This attendance action is not available. Check your enrollment, school timings and today’s attendance.',409);
    if(review&&current.reviews.some(r=>r.phase===phase))throw fail('A review request already exists for this action. Check its status or mark normally with precise GPS.',409);
    return {challenge:challenge.issue(context)};
   }
   if(operation!=='scan')throw fail('Unsupported attendance action.');
   challenge.verify(body.challenge,context);
   if(!Array.isArray(body.frames)||body.frames.length<2)throw fail('Capture at least two live face frames.');
   if(review){
    const existing=(await c.query('SELECT status FROM staff_attendance_review_requests WHERE user_email=$1 AND staff_id=$2 AND attendance_date=$3 AND phase=$4',[email,id,date,phase])).rows[0];
    if(existing)return {reviewRequested:true,already:true,selfAttendance:await getSelfStatus(c,email,id)};
    const result=await recordScan(c,email,id,{...body,review:true},()=>{},{selfAttendance:true});
    if(!result.faceChecked)throw fail('Attendance is already recorded. Refresh status.',409);
    const stamp=cutoff.clock().toISOString();
    await c.query('INSERT INTO staff_attendance_review_requests(user_email,staff_id,attendance_date,phase,requested_at,generation) VALUES($1,$2,$3,$4,$5,$6)',[email,id,date,phase,stamp,mode.attendance_generation]);
    await c.query('INSERT INTO audit_events(user_email,actor_email,category,action,entity_type,entity_id,summary) VALUES($1,$2,$3,$4,$5,$6,$7)',[email,'staff-portal:'+id,'staff-attendance','added','staff_attendance',id,'GPS uncertain: '+phase+' requested for admin review · '+date+(result.multiMatch?' · Standard reference match with consistent additional live capture':result.alternateMatch?' · Normalized mirrored face match with consistent live capture':'')]);
    return {reviewRequested:true,recordedAt:stamp,selfAttendance:await getSelfStatus(c,email,id)};
   }
   const lowerLiveConfidence=body.frames.some(f=>f?.real<0.65||f?.live<0.65);
   const flexibleUncertainty=config.verificationMode==='flexible'&&location.distance(config,body.location)+body.location.accuracy>config.radius;
   const result=await recordScan(c,email,id,{...body,review:false},(action,staffId,summary)=>c.query(
     'INSERT INTO audit_events(user_email,actor_email,category,action,entity_type,entity_id,summary) VALUES($1,$2,$3,$4,$5,$6,$7)',
     [email,'staff-portal:'+id,'staff-attendance',action,'staff_attendance',staffId,summary+(flexibleUncertainty?' · Flexible GPS: estimated point inside approved radius; uncertainty crosses boundary':' · Staff self-attendance (reported GPS area inside radius)')+(lowerLiveConfidence?' · Matching live frames, reduced live-check confidence':'')]),{flexibleUncertainty,selfAttendance:true});
   return {...result,flexibleUncertainty,selfAttendance:await getSelfStatus(c,email,id)};
  });
 };
 // Pending requests are metadata only: no staff coordinates, images or live embeddings.
 route('post','/review',async(c,email,req)=>{
  const {staffId,date,phase,decision,confirmPresence}=req.body||{},now=cutoff.clock();
  if(typeof staffId!=='string'||!validDate(date)||!['entry','departure'].includes(phase)||!['approve','reject'].includes(decision))throw fail('Select a valid attendance review.');
  const mode=await requireEnabled(c,email);
  const row=(await c.query(`SELECT q.*,p.name,p.archived,to_jsonb(d)-'user_email' AS record
    FROM staff_attendance_review_requests q JOIN staff_attendance_people p ON p.user_email=q.user_email AND p.id=q.staff_id
    LEFT JOIN staff_attendance_days d ON d.user_email=q.user_email AND d.staff_id=q.staff_id AND d.attendance_date=q.attendance_date
    WHERE q.user_email=$1 AND q.staff_id=$2 AND q.attendance_date=$3 AND q.phase=$4 FOR UPDATE OF q`,[email,staffId,date,phase])).rows[0];
  if(!row)throw fail('Review request not found.',404);
  if(row.status!=='pending')throw fail('This request has already been reviewed. Refresh the register.',409);
  const finish=async status=>{await c.query('UPDATE staff_attendance_review_requests SET status=$5,reviewed_at=$6 WHERE user_email=$1 AND staff_id=$2 AND attendance_date=$3 AND phase=$4',[email,staffId,date,phase,status,now.toISOString()]);await audit(c,req,'edited',staffId,'GPS review '+status+': '+row.name+' · '+phase+' · '+date);};
  if(decision==='reject'){
   await finish('rejected');
   // A rejected pending entry is no longer exempt from normal cutoff rules.
   if(phase==='entry'){
    await c.query('SELECT rf_staff_finalize($1,$2)',[email,now.toISOString()]);
    await c.query('SELECT rf_staff_auto_range($1,$2::date,$2::date) WHERE $2::date<=rf_staff_due_day($1,$3::timestamptz) AND EXISTS(SELECT 1 FROM staff_attendance_workdays WHERE user_email=$1 AND work_date=$2 AND is_working)',[email,date,now.toISOString()]);
   }
   return {status:'rejected'};
  }
  if(confirmPresence!==true)throw fail('Confirm that you personally verified this staff member at the school.',400);
  if(row.archived||row.generation!==mode.attendance_generation)throw fail('Staff or attendance settings changed. Reject the request and use supervised manual attendance.',409);
  const old=row.record,timestamp=new Date(row.requested_at).toISOString();
  if(phase==='entry'&&old?.status&&!(old.status==='Absent'&&old.method==='automatic'))throw fail('A recorded attendance status already exists. Reject this request or use manual correction.',409);
  if(phase==='departure'&&(old?.status!=='Present'||!old.entry_at||old.departure_at||old.day_override||Date.parse(old.entry_at)>Date.parse(timestamp)))throw fail('Entry/departure changed. Reject this request or use manual correction.',409);
  if(phase==='departure'){
   const record=(await c.query(`UPDATE staff_attendance_days SET departure_at=$4,departure_method='manual' WHERE user_email=$1 AND staff_id=$2 AND attendance_date=$3 RETURNING to_jsonb(staff_attendance_days)-'user_email' AS record`,[email,staffId,date,timestamp])).rows[0].record;
   await finish('approved');return {status:'approved',record:shifts.decorate(record,now)};
  }
  const payload={date,status:'Present',dayOverride:null,note:'GPS uncertain; school administrator verified presence and approved '+phase,entryAt:phase==='entry'?timestamp:null,departureAt:phase==='departure'?timestamp:null,_now:now.toISOString()};
  const result=(await c.query('SELECT rf_staff_mutation($1,$2,$3,$4::jsonb) AS result',[email,'manual',staffId,JSON.stringify(payload)])).rows[0].result;
  if(result.error)throw fail(result.error,result.status);
  await finish('approved');return {...result,status:'approved',record:shifts.decorate(result.record,now)};
 });
 fast('put','/manual',async(email,req)=>{
  const {staffId,date,status,note,entryTime,departureTime}=req.body||{},now=cutoff.clock();
  if(!validDate(date)||date>cutoff.today(now)||!['Present','Absent','Leave','Full Day','Half Day'].includes(status)||typeof note!=='string'||!note.trim()||note.length>500)throw fail('Choose a valid date, status and reason.');
  const present=!['Absent','Leave'].includes(status);
  if(!present&&(entryTime||departureTime))throw fail('Entry and departure times apply to present staff only.');
  const parse=value=>{if(value===undefined||value==='')return null;if(!shifts.validTime(value))throw fail('Enter a valid time.');const result=shifts.at(date,value);if(+result>+now)throw fail('Attendance time cannot be in the future.');return result.toISOString();};
  const result=await mutate(email,'manual',staffId,{date,status:present?'Present':status,dayOverride:['Full Day','Half Day'].includes(status)?status:null,note:note.trim(),entryAt:parse(entryTime),departureAt:parse(departureTime)});
  result.record=shifts.decorate(result.record,now);return result;
 });

}
module.exports={setup,install,vector,similarity,cipherFor,validDate,today,enrollment,matchFrames,matchSelfFrames,scanFrames,scanAlternates};
