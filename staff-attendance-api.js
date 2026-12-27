'use strict';
const crypto=require('node:crypto');
const jpeg=require('jpeg-js');
const cutoff=require('./staff-attendance-cutoff');
const MODEL='human-3.3.6-faceres';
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
 if(consent!==true)throw fail('Staff consent is required before saving the teacher.');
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
function scanFrames(body){
 if(body?.model!==MODEL)throw fail('Unsupported face model. Reload the page.');
 const frames=body.frames===undefined?[body]:body.frames;
 if(!Array.isArray(frames)||(body.frames!==undefined&&frames.length<2)||frames.length>4||!frames.length)throw fail('Capture at least two live face frames. Please try again.');
 return frames.map(f=>{if(typeof f?.real!=='number'||typeof f?.live!=='number'||!Number.isFinite(f.real)||!Number.isFinite(f.live)||f.real<0.65||f.live<0.65||f.real>1||f.live>1)throw fail('Live face check was inconclusive. Try again or use supervised manual attendance.');return vector(f.embedding);});
}
function cipherFor(secret){const key=crypto.createHmac('sha256',secret).update('ResultForge staff biometric v1').digest();return {
 seal(value,aad){const iv=crypto.randomBytes(12),c=crypto.createCipheriv('aes-256-gcm',key,iv);c.setAAD(Buffer.from(aad));const data=Buffer.concat([c.update(JSON.stringify(value),'utf8'),c.final()]);return Buffer.concat([iv,c.getAuthTag(),data]).toString('base64');},
 open(value,aad){const b=Buffer.from(value,'base64'),c=crypto.createDecipheriv('aes-256-gcm',key,b.subarray(0,12));c.setAAD(Buffer.from(aad));c.setAuthTag(b.subarray(12,28));return JSON.parse(Buffer.concat([c.update(b.subarray(28)),c.final()]).toString('utf8'));}
};}
async function setup(c){await c.query(`
 CREATE TABLE IF NOT EXISTS staff_attendance_people (
 user_email text NOT NULL, id text NOT NULL, name text NOT NULL, staff_code text NOT NULL, role text NOT NULL DEFAULT '', created_at timestamptz NOT NULL DEFAULT now(), archived boolean NOT NULL DEFAULT false,
 PRIMARY KEY(user_email,id), UNIQUE(user_email,staff_code));
 CREATE TABLE IF NOT EXISTS staff_attendance_faces (
 user_email text NOT NULL, staff_id text NOT NULL, encrypted_data text NOT NULL, enrolled_at timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY(user_email,staff_id), FOREIGN KEY(user_email,staff_id) REFERENCES staff_attendance_people(user_email,id) ON DELETE CASCADE);
 CREATE TABLE IF NOT EXISTS staff_attendance_days (
 user_email text NOT NULL, staff_id text NOT NULL, attendance_date date NOT NULL, status text NOT NULL CHECK(status IN ('Present','Absent','Leave')), method text NOT NULL CHECK(method IN ('camera','manual')), recorded_at timestamptz NOT NULL DEFAULT now(), note text NOT NULL DEFAULT '',
 PRIMARY KEY(user_email,staff_id,attendance_date), FOREIGN KEY(user_email,staff_id) REFERENCES staff_attendance_people(user_email,id) ON DELETE RESTRICT);
 CREATE INDEX IF NOT EXISTS staff_attendance_by_date ON staff_attendance_days(user_email,attendance_date);
`);await cutoff.setup(c);await c.query(`
 -- Each authorized simple operation uses one implicit transaction and one database
 -- round trip, with the same school lock, audit event and rollback guarantees.
 CREATE OR REPLACE FUNCTION rf_staff_mutation(p_email text,p_action text,p_id text,p_payload jsonb) RETURNS jsonb LANGUAGE plpgsql AS $$
 DECLARE v_staff staff_attendance_people%ROWTYPE; v_day staff_attendance_days%ROWTYPE; v_count int; v_result jsonb; v_action text; v_summary text; v_date date; v_now timestamptz; v_today date;
 BEGIN
  PERFORM pg_advisory_xact_lock(hashtext('attendance:'||p_email));
  v_now:=coalesce((p_payload->>'_now')::timestamptz,clock_timestamp());v_today:=(v_now AT TIME ZONE 'Asia/Kolkata')::date;
  IF p_email='demo@school.com' THEN RETURN jsonb_build_object('error','Shared demo is read-only for staff attendance.','status',403); END IF;
  PERFORM rf_staff_finalize(p_email,v_now);
  IF p_action='create' THEN
   INSERT INTO staff_attendance_people(user_email,id,name,staff_code,role,created_at) VALUES(p_email,p_id,p_payload->>'name',p_payload->>'code',p_payload->>'role',v_now) RETURNING * INTO v_staff;
   INSERT INTO staff_attendance_rules(user_email,effective_from,finalized_through) VALUES(p_email,v_today,v_today-1) ON CONFLICT(user_email) DO NOTHING;
   INSERT INTO staff_attendance_faces(user_email,staff_id,encrypted_data) VALUES(p_email,p_id,p_payload->>'encrypted');
   v_result:=jsonb_build_object('id',p_id,'enrolled',true); v_action:='added'; v_summary:='Staff added with consented face enrollment: '||v_staff.name;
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
    INSERT INTO staff_attendance_days(user_email,staff_id,attendance_date,status,method,note) VALUES(p_email,p_id,v_date,p_payload->>'status','manual',p_payload->>'note') ON CONFLICT(user_email,staff_id,attendance_date) DO UPDATE SET status=excluded.status,method='manual',note=excluded.note,recorded_at=now() RETURNING * INTO v_day;
    PERFORM rf_staff_reconcile_inferred_day(p_email,v_date,v_now);
    SELECT count(*)::int INTO v_count FROM staff_attendance_days WHERE user_email=p_email AND staff_id=p_id;
    v_result:=jsonb_build_object('ok',true,'record',to_jsonb(v_day)-'user_email','attendanceCount',v_count);v_action:='edited';v_summary:='Staff attendance manually recorded: '||v_staff.name||' · '||v_date||' · '||v_day.status;
   ELSE RETURN jsonb_build_object('error','Unsupported staff action.','status',400); END IF;
  END IF;
  INSERT INTO audit_events(user_email,actor_email,category,action,entity_type,entity_id,summary) VALUES(p_email,p_email,'staff-attendance',v_action,'staff_attendance',p_id,v_summary);
  RETURN v_result;
 END; $$;
`);}
function install(app,{pool,dbReady,requireAuth,secret,writeAuditEvent}){
 const crypt=cipherFor(secret);
 cutoff.start(pool,dbReady);
 const route=(method,path,handler)=>app[method]('/api/staff-attendance'+path,requireAuth,async(req,res)=>{res.set('Cache-Control','no-store');let c;try{await dbReady;const email=req.user.email;if(method==='post'&&path==='/scan'&&email!=='demo@school.com'){const now=cutoff.clock();if(cutoff.closed(now)){await pool.query('SELECT rf_staff_finalize($1,$2)',[email,now.toISOString()]);throw fail('Camera attendance closed at 2:30 PM IST. Ask the admin for a manual correction.',409);}}c=await pool.connect();await c.query('BEGIN');if(method!=='get'){
 if(email==='demo@school.com')throw fail('Shared demo is read-only for staff attendance. Use your private school account to enroll a consenting staff member.',403);
 await c.query('SELECT pg_advisory_xact_lock(hashtext($1))',['attendance:'+email]);}
 const result=await handler(c,email,req);await c.query('COMMIT');res.json(result);
 }catch(e){if(c)await c.query('ROLLBACK').catch(()=>{});if(e.code==='23505')return res.status(409).json({error:'That staff code is already in use.'});if(!e.status)console.error('Staff attendance error:',e.code||e.message);res.status(e.status||500).json({error:e.status?e.message:'Unable to complete staff attendance request.'});}finally{c?.release();}});
 const audit=(c,req,action,id,summary)=>writeAuditEvent(req,{category:'staff-attendance',entityType:'staff_attendance',action,entityId:id,summary},c);
 const fast=(method,path,handler)=>app[method]('/api/staff-attendance'+path,requireAuth,async(req,res)=>{res.set('Cache-Control','no-store');try{await dbReady;const email=req.user.email;if(method!=='get'&&email==='demo@school.com')throw fail('Shared demo is read-only for staff attendance. Use your private school account to enroll a consenting staff member.',403);res.json(await handler(email,req));}catch(e){if(e.code==='23505')return res.status(409).json({error:'That staff code is already in use.'});if(!e.status)console.error('Staff attendance error:',e.code||e.message);res.status(e.status||500).json({error:e.status?e.message:'Unable to complete staff attendance request.'});}});
 const mutate=async(email,action,id,payload)=>{const result=(await pool.query('SELECT rf_staff_mutation($1,$2,$3,$4::jsonb) AS result',[email,action,id||'',JSON.stringify({...payload,_now:cutoff.clock().toISOString()})])).rows[0].result;if(result.error)throw fail(result.error,result.status);return result;};
 // A single, consistent snapshot rather than two reads inside a client-side transaction.
 fast('get','',async(email,req)=>{const now=cutoff.clock(),day=cutoff.today(now),date=req.query.date||day;if(!validDate(date))throw fail('Choose a valid attendance date.');const month=date.slice(0,7)+'-01';const row=(await pool.query('SELECT rf_staff_snapshot($1,$2::date,$3::timestamptz) AS result',[email,month,now.toISOString()])).rows[0].result;return {today:day,date,...row,cutoffClosed:cutoff.closed(now),cutoffAt:cutoff.cutoffAt(now).toISOString(),serverNow:now.toISOString(),demo:email==='demo@school.com'};});
 fast('put','/calendar',async(email,req)=>{const {date,working}=req.body||{};if(!validDate(date)||typeof working!=='boolean')throw fail('Choose a valid date and school day setting.');const result=(await pool.query('SELECT rf_staff_set_workday($1,$2::date,$3,$4::timestamptz) AS result',[email,date,working,cutoff.clock().toISOString()])).rows[0].result;if(result.error)throw fail(result.error,result.status);return result;});
 fast('post','/staff',async(email,req)=>{const name=String(req.body?.name||'').trim(),role=String(req.body?.role||'').trim(),code=String(req.body?.code||'').trim().toUpperCase();if(!name||name.length>100||role.length>100||!/^[A-Z0-9_-]{1,30}$/.test(code))throw fail('Enter a staff name and unique staff ID (letters, numbers, hyphens or underscores).');const value=enrollment(req.body),id=crypto.randomUUID();return mutate(email,'create',id,{name,role,code,encrypted:crypt.seal(value,email+':'+id)});});
 fast('put','/staff/:id/face',async(email,req)=>{const id=req.params.id;return mutate(email,'replace',id,{encrypted:crypt.seal(enrollment(req.body),email+':'+id)});});
 fast('delete','/staff/:id/face',async(email,req)=>mutate(email,'revoke',req.params.id,{}));
 fast('delete','/staff/:id',async(email,req)=>{if(typeof req.body?.confirmCode!=='string')throw fail('Type the exact staff ID to confirm permanent deletion.');const count=req.body.expectedRecordCount;if(!Number.isInteger(count)||count<0||count>2147483647)throw fail('Attendance has changed. Refresh the register and confirm again.',409);return mutate(email,'delete',req.params.id,{code:req.body.confirmCode.trim().toUpperCase(),count});});
 fast('patch','/staff/:id',async(email,req)=>{if(req.body?.archived!==true)throw fail('Only archive is supported.');return mutate(email,'archive',req.params.id,{});});
 route('post','/scan',async(c,email,req)=>{const scanTime=cutoff.clock(),date=cutoff.today(scanTime);if(cutoff.closed(scanTime))throw fail('Camera attendance closed at 2:30 PM IST. Ask the admin for a manual correction.',409);await c.query('SELECT rf_staff_finalize($1,$2)',[email,scanTime.toISOString()]);const p=(await c.query(`SELECT p.id,p.name,p.archived,f.encrypted_data,d.status,d.method,d.note,d.recorded_at,(SELECT count(*)::int FROM staff_attendance_days x WHERE x.user_email=p.user_email AND x.staff_id=p.id) AS attendance_count FROM staff_attendance_people p LEFT JOIN staff_attendance_faces f ON f.user_email=p.user_email AND f.staff_id=p.id LEFT JOIN staff_attendance_days d ON d.user_email=p.user_email AND d.staff_id=p.id AND d.attendance_date=$3 WHERE p.user_email=$1 AND p.id=$2`,[email,req.body?.staffId,date])).rows[0];if(!p)throw fail('Staff member not found.',404);if(p.archived)throw fail('Staff is archived.');if(p.status==='Present')return {already:true,date,recordedAt:p.recorded_at,record:{staff_id:p.id,attendance_date:date,status:p.status,method:p.method,note:p.note,recorded_at:p.recorded_at},attendanceCount:p.attendance_count};if(p.status)throw fail('An attendance status already exists today. Ask the admin to review it.',409);if(!p.encrypted_data)throw fail('Face enrollment is missing.');const frames=scanFrames(req.body||{});let ref;try{ref=crypt.open(p.encrypted_data,email+':'+p.id);}catch{throw fail('Face enrollment cannot be read. Re-enroll with staff consent.',409);}if(ref.model!==MODEL||!matchFrames(ref.embedding,frames))throw fail('Face did not match the selected staff member. Try again in good light. If this is the same person, update their reference photo using the camera.',422);
 const record=(await c.query(`INSERT INTO staff_attendance_days(user_email,staff_id,attendance_date,status,method,recorded_at) VALUES($1,$2,$3,'Present','camera',$4) RETURNING recorded_at`,[email,p.id,date,scanTime.toISOString()])).rows[0];await audit(c,req,'added',p.id,'Staff attendance recorded: '+p.name+' · '+date);return {already:false,date,recordedAt:record.recorded_at,record:{staff_id:p.id,attendance_date:date,status:'Present',method:'camera',note:'',recorded_at:record.recorded_at},attendanceCount:p.attendance_count+1};});
 fast('put','/manual',async(email,req)=>{const {staffId,date,status,note}=req.body||{};if(!validDate(date)||date>today()||!['Present','Absent','Leave'].includes(status)||typeof note!=='string'||!note.trim()||note.length>500)throw fail('Choose a valid date, status and reason.');return mutate(email,'manual',staffId,{date,status,note:note.trim()});});
}
module.exports={setup,install,vector,similarity,cipherFor,validDate,today,enrollment,matchFrames,scanFrames};
