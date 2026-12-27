'use strict';
const crypto=require('node:crypto');
const jpeg=require('jpeg-js');
const MODEL='human-3.3.6-faceres';
const fail=(message,status=400)=>Object.assign(new Error(message),{status});
const today=()=>new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Kolkata',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date());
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
`);}
function install(app,{pool,dbReady,requireAuth,secret,writeAuditEvent}){
 const crypt=cipherFor(secret);
 const route=(method,path,handler)=>app[method]('/api/staff-attendance'+path,requireAuth,async(req,res)=>{res.set('Cache-Control','no-store');let c;try{await dbReady;c=await pool.connect();await c.query('BEGIN');const email=req.user.email;if(method!=='get'){
 if(email==='demo@school.com')throw fail('Shared demo is read-only for staff attendance. Use your private school account to enroll a consenting staff member.',403);
 await c.query('SELECT pg_advisory_xact_lock(hashtext($1))',['attendance:'+email]);}
 const result=await handler(c,email,req);await c.query('COMMIT');res.json(result);
 }catch(e){if(c)await c.query('ROLLBACK').catch(()=>{});if(e.code==='23505')return res.status(409).json({error:'That staff code is already in use.'});if(!e.status)console.error('Staff attendance error:',e.code||e.message);res.status(e.status||500).json({error:e.status?e.message:'Unable to complete staff attendance request.'});}finally{c?.release();}});
 const person=async(c,email,id)=>{const p=(await c.query('SELECT * FROM staff_attendance_people WHERE user_email=$1 AND id=$2',[email,id])).rows[0];if(!p)throw fail('Staff member not found.',404);return p;};
 const saveFace=(c,email,id,value)=>c.query(`INSERT INTO staff_attendance_faces(user_email,staff_id,encrypted_data) VALUES($1,$2,$3) ON CONFLICT(user_email,staff_id) DO UPDATE SET encrypted_data=excluded.encrypted_data,enrolled_at=now()`,[email,id,crypt.seal(value,email+':'+id)]);
 const audit=(c,req,action,id,summary)=>writeAuditEvent(req,{category:'staff-attendance',entityType:'staff_attendance',action,entityId:id,summary},c);
 route('get','',async(c,email,req)=>{const date=req.query.date||today();if(!validDate(date))throw fail('Choose a valid attendance date.');const month=date.slice(0,7)+'-01';const staff=(await c.query(`SELECT p.id,p.name,p.staff_code,p.role,p.archived,p.created_at, (f.staff_id IS NOT NULL) AS enrolled, (SELECT count(*)::int FROM staff_attendance_days d WHERE d.user_email=p.user_email AND d.staff_id=p.id) AS attendance_count FROM staff_attendance_people p LEFT JOIN staff_attendance_faces f ON f.user_email=p.user_email AND f.staff_id=p.id WHERE p.user_email=$1 ORDER BY p.archived,p.name,p.staff_code`,[email])).rows;const records=(await c.query(`SELECT staff_id,attendance_date,status,method,recorded_at,note FROM staff_attendance_days WHERE user_email=$1 AND attendance_date >= $2::date AND attendance_date < $2::date + interval '1 month' ORDER BY attendance_date DESC,recorded_at DESC`,[email,month])).rows;return {today:today(),date,staff,records,demo:email==='demo@school.com'};});
 route('post','/staff',async(c,email,req)=>{const name=String(req.body?.name||'').trim(),role=String(req.body?.role||'').trim(),code=String(req.body?.code||'').trim().toUpperCase();if(!name||name.length>100||role.length>100||!/^[A-Z0-9_-]{1,30}$/.test(code))throw fail('Enter a staff name and unique staff ID (letters, numbers, hyphens or underscores).');const value=enrollment(req.body);const id=crypto.randomUUID();await c.query('INSERT INTO staff_attendance_people(user_email,id,name,staff_code,role) VALUES($1,$2,$3,$4,$5)',[email,id,name,code,role]);await saveFace(c,email,id,value);await audit(c,req,'added',id,'Staff added with consented face enrollment: '+name);return {id,enrolled:true};});
 route('put','/staff/:id/face',async(c,email,req)=>{const p=await person(c,email,req.params.id);if(p.archived)throw fail('Archived staff cannot be enrolled.');await saveFace(c,email,p.id,enrollment(req.body));await audit(c,req,'edited',p.id,'Consented face enrollment updated: '+p.name);return {enrolled:true};});
 route('delete','/staff/:id/face',async(c,email,req)=>{const p=await person(c,email,req.params.id);await c.query('DELETE FROM staff_attendance_faces WHERE user_email=$1 AND staff_id=$2',[email,p.id]);await audit(c,req,'deleted',p.id,'Face enrollment removed: '+p.name);return {enrolled:false};});
 // Permanent deletion is distinct from archive. A typed staff ID and the displayed
 // all-time attendance count must still match before deleting any records.
 route('delete','/staff/:id',async(c,email,req)=>{const p=await person(c,email,req.params.id);if(typeof req.body?.confirmCode!=='string'||req.body.confirmCode.trim().toUpperCase()!==p.staff_code)throw fail('Type the exact staff ID to confirm permanent deletion.');const count=(await c.query('SELECT count(*)::int AS total FROM staff_attendance_days WHERE user_email=$1 AND staff_id=$2',[email,p.id])).rows[0].total;if(!Number.isInteger(req.body?.expectedRecordCount)||req.body.expectedRecordCount!==count)throw fail('Attendance has changed. Refresh the register and confirm again.',409);await c.query('DELETE FROM staff_attendance_days WHERE user_email=$1 AND staff_id=$2',[email,p.id]);await c.query('DELETE FROM staff_attendance_people WHERE user_email=$1 AND id=$2',[email,p.id]);await audit(c,req,'deleted',p.id,'Staff permanently deleted: '+p.name+' · '+p.staff_code+' · '+count+' attendance records removed');return {deleted:true,removedAttendance:count};});
 route('patch','/staff/:id',async(c,email,req)=>{const p=await person(c,email,req.params.id);if(req.body?.archived!==true)throw fail('Only archive is supported.');await c.query('UPDATE staff_attendance_people SET archived=true WHERE user_email=$1 AND id=$2',[email,p.id]);await c.query('DELETE FROM staff_attendance_faces WHERE user_email=$1 AND staff_id=$2',[email,p.id]);await audit(c,req,'edited',p.id,'Staff archived: '+p.name);return {archived:true};});
 route('post','/scan',async(c,email,req)=>{const p=await person(c,email,req.body?.staffId);if(p.archived)throw fail('Staff is archived.');const date=today();const existing=(await c.query('SELECT status,recorded_at FROM staff_attendance_days WHERE user_email=$1 AND staff_id=$2 AND attendance_date=$3',[email,p.id,date])).rows[0];if(existing?.status==='Present')return {already:true,date,recordedAt:existing.recorded_at};if(existing)throw fail('An attendance status already exists today. Ask the admin to review it.',409);
 const f=(await c.query('SELECT encrypted_data FROM staff_attendance_faces WHERE user_email=$1 AND staff_id=$2',[email,p.id])).rows[0];if(!f)throw fail('Face enrollment is missing.');const body=req.body||{};if(body.model!==MODEL||typeof body.real!=='number'||typeof body.live!=='number'||body.real<0.65||body.live<0.65||body.real>1||body.live>1)throw fail('Live face check was inconclusive. Try again or use supervised manual attendance.');const v=vector(body.embedding);let ref;try{ref=crypt.open(f.encrypted_data,email+':'+p.id);}catch{throw fail('Face enrollment cannot be read. Re-enroll with staff consent.',409);}if(ref.model!==MODEL||similarity(ref.embedding,v)<0.65)throw fail('Face did not match the selected staff member. Try again or request manual attendance.',422);
 const record=(await c.query(`INSERT INTO staff_attendance_days(user_email,staff_id,attendance_date,status,method) VALUES($1,$2,$3,'Present','camera') RETURNING recorded_at`,[email,p.id,date])).rows[0];await audit(c,req,'added',p.id,'Staff attendance recorded: '+p.name+' · '+date);return {already:false,date,recordedAt:record.recorded_at};});
 route('put','/manual',async(c,email,req)=>{const p=await person(c,email,req.body?.staffId);const {date,status,note}=req.body||{};if(!validDate(date)||date>today()||!['Present','Absent','Leave'].includes(status)||typeof note!=='string'||!note.trim()||note.length>500)throw fail('Choose a valid date, status and reason.');if(p.archived&&!(await c.query('SELECT 1 FROM staff_attendance_days WHERE user_email=$1 AND staff_id=$2 AND attendance_date=$3',[email,p.id,date])).rowCount)throw fail('Cannot add new attendance for archived staff.');await c.query(`INSERT INTO staff_attendance_days(user_email,staff_id,attendance_date,status,method,note) VALUES($1,$2,$3,$4,'manual',$5) ON CONFLICT(user_email,staff_id,attendance_date) DO UPDATE SET status=excluded.status,method='manual',note=excluded.note,recorded_at=now()`,[email,p.id,date,status,note.trim()]);await audit(c,req,'edited',p.id,'Staff attendance manually recorded: '+p.name+' · '+date+' · '+status);return {ok:true};});
}
module.exports={setup,install,vector,similarity,cipherFor,validDate,today,enrollment};
