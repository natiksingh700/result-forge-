'use strict';
// Voluntary, foreground-only driver sharing. This table is deliberately NOT
// part of school backups: there is no route history or retrospective tracking.
const {transaction}=require('./school-data');
const platform=require('./platform-control');
const motion=require('./driver-motion');
const fail=(message,status=400)=>Object.assign(Error(message),{status});
const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const isDriver=m=>[m?.designation,m?.secondary_designation].some(x=>/\bdriver\b/i.test(String(x||'')));
const driverSQL="(lower(p.role) ~ '(^|[^a-z0-9_])driver([^a-z0-9_]|$)' OR lower(p.secondary_role) ~ '(^|[^a-z0-9_])driver([^a-z0-9_]|$)')";
const schema=`
CREATE TABLE IF NOT EXISTS driver_live_locations(
 user_email text NOT NULL,staff_id text NOT NULL,token_hash text NOT NULL,share_id uuid NOT NULL,
 latitude double precision NOT NULL CHECK(latitude BETWEEN -90 AND 90),
 longitude double precision NOT NULL CHECK(longitude BETWEEN -180 AND 180),
 accuracy double precision NOT NULL CHECK(accuracy BETWEEN 0 AND 10000),
 captured_at timestamptz NOT NULL,started_at timestamptz NOT NULL DEFAULT now(),updated_at timestamptz NOT NULL DEFAULT now(),
 expires_at timestamptz NOT NULL,
 PRIMARY KEY(user_email,staff_id),
 FOREIGN KEY(user_email,staff_id) REFERENCES staff_attendance_people(user_email,id) ON DELETE CASCADE,
 FOREIGN KEY(token_hash) REFERENCES portal_sessions(token_hash) ON DELETE CASCADE
);
ALTER TABLE driver_live_locations ADD COLUMN IF NOT EXISTS motion text NOT NULL DEFAULT 'unknown' CHECK(motion IN ('unknown','moving','stopped'));
ALTER TABLE driver_live_locations ADD COLUMN IF NOT EXISTS speed_kmh double precision CHECK(speed_kmh IS NULL OR speed_kmh>=0);
ALTER TABLE driver_live_locations ADD COLUMN IF NOT EXISTS bearing double precision CHECK(bearing IS NULL OR bearing>=0 AND bearing<360);
CREATE INDEX IF NOT EXISTS driver_live_location_expiry ON driver_live_locations(expires_at);
`;
function location(body,now=Date.now()){
 const {shareId,latitude,longitude,accuracy,timestamp}=body||{};
 if(!UUID.test(shareId||'')||![latitude,longitude,accuracy,timestamp].every(x=>typeof x==='number'&&Number.isFinite(x))||
    Math.abs(latitude)>90||Math.abs(longitude)>180||accuracy<0||accuracy>10000||timestamp<now-45000||timestamp>now+10000)
  throw fail('Waiting for a fresh GPS reading. Enable precise location and try again.');
 return [shareId,latitude,longitude,accuracy,new Date(timestamp).toISOString()];
}
function assertDriver(i){if(i.role!=='staff'||!isDriver(i.member)||i.user_email==='demo@school.com')throw fail('Location sharing is available only to registered drivers.',403);}
function install({pool,admin,memberRoute}){
 const places=motion.createLookup();
 const cleanup=async()=>{await pool.query('DELETE FROM driver_live_locations WHERE expires_at<=now()');};
 const timer=setInterval(()=>cleanup().catch(()=>{}),60000);timer.unref?.();
 // All reads exclude expired locations immediately, even after hosting sleep.
 admin('get','/driver-location',async(email)=>{
  await platform.assertUnlocked(pool,email,'driver_location','staff_management');
  await pool.query('DELETE FROM driver_live_locations WHERE user_email=$1 AND expires_at<=now()',[email]);
  const rows=(await pool.query(`SELECT p.id,p.name,p.staff_code,p.role,p.secondary_role,
     l.latitude,l.longitude,l.accuracy,l.captured_at,l.updated_at,l.expires_at,l.motion,l.speed_kmh,l.bearing
   FROM staff_attendance_people p LEFT JOIN driver_live_locations l
    ON l.user_email=p.user_email AND l.staff_id=p.id AND l.expires_at>now()
    AND EXISTS(SELECT 1 FROM portal_sessions s WHERE s.token_hash=l.token_hash AND s.user_email=p.user_email AND s.role='staff' AND s.member_id=p.id AND s.expires_at>now())
   WHERE p.user_email=$1 AND NOT p.archived AND ${driverSQL}
   ORDER BY p.name,p.id`,[email])).rows;
  return {drivers:rows,serverTime:new Date().toISOString()};
 });
 admin('get','/driver-location/:id/place',async(email,req)=>{
  await platform.assertUnlocked(pool,email,'driver_location','staff_management');
  if(!UUID.test(req.params.id||''))throw fail('Choose an active driver.',400);
  const active=async()=> (await pool.query(`SELECT l.latitude,l.longitude,l.motion,l.bearing,l.captured_at,l.share_id
    FROM driver_live_locations l JOIN staff_attendance_people p ON p.user_email=l.user_email AND p.id=l.staff_id AND NOT p.archived
    JOIN portal_sessions s ON s.token_hash=l.token_hash AND s.user_email=l.user_email AND s.member_id=l.staff_id AND s.role='staff' AND s.expires_at>now()
    WHERE l.user_email=$1 AND l.staff_id=$2 AND l.expires_at>now() AND ${driverSQL}`,[email,req.params.id])).rows[0];
  const row=await active();if(!row)throw fail('Driver is not sharing live location.',404);
  const result=await motion.describe(row,places);
  await platform.assertUnlocked(pool,email,'driver_location','staff_management');
  const latest=await active();if(!latest||latest.share_id!==row.share_id)throw fail('Driver is not sharing live location.',404);
  // Label is for a rounded map cell, not for a different updated position.
  if(places.keyFor(latest)!==places.keyFor(row))return {place:null,road:null,area:null,direction:null,capturedAt:latest.captured_at,retry:true};
  if(latest.motion!=='moving'||Math.abs(((Number(latest.bearing)-Number(row.bearing)+540)%360)-180)>50)result.direction=null;
  return result;
 });
 memberRoute('post','/driver-location/start',async(i,req)=>{
  assertDriver(i);if(req.body?.consent!==true)throw fail('Tap Start sharing to consent to school-admin-only location sharing.');
  const v=location(req.body);
  return transaction(pool,async c=>{
   await c.query('SELECT pg_advisory_xact_lock(hashtext($1))',['driver-location:'+i.user_email+':'+i.member_id]);
   await platform.assertUnlocked(c,i.user_email,'staff_management','driver_location');
   const eligible=await c.query(`SELECT 1 FROM staff_attendance_people p JOIN portal_sessions s ON s.user_email=p.user_email AND s.member_id=p.id AND s.role='staff' WHERE p.user_email=$1 AND p.id=$2 AND s.token_hash=$3 AND s.expires_at>now() AND NOT p.archived AND ${driverSQL}`,[i.user_email,i.member_id,i.tokenHash]);
   if(!eligible.rowCount)throw fail('Your driver login is no longer active.',403);
   const row=(await c.query(`INSERT INTO driver_live_locations(user_email,staff_id,token_hash,share_id,latitude,longitude,accuracy,captured_at,expires_at)
      VALUES($1,$2,$3,$4,$5,$6,$7,$8,LEAST(now()+interval '90 seconds',$8::timestamptz+interval '90 seconds'))
      ON CONFLICT(user_email,staff_id) DO UPDATE SET token_hash=excluded.token_hash,share_id=excluded.share_id,latitude=excluded.latitude,longitude=excluded.longitude,
       accuracy=excluded.accuracy,captured_at=excluded.captured_at,motion='unknown',speed_kmh=NULL,bearing=NULL,started_at=now(),updated_at=now(),expires_at=excluded.expires_at
      RETURNING updated_at,expires_at`,[i.user_email,i.member_id,i.tokenHash,...v])).rows[0];
   return {success:true,...row};
  });
 });
 memberRoute('post','/driver-location/update',async(i,req)=>{
  assertDriver(i);const v=location(req.body);
  await platform.assertUnlocked(pool,i.user_email,'staff_management','driver_location');
  const args=[i.user_email,i.member_id,i.tokenHash,...v];
  const previous=(await pool.query('SELECT latitude,longitude,accuracy,captured_at,captured_at::text AS captured_at_lock FROM driver_live_locations WHERE user_email=$1 AND staff_id=$2 AND token_hash=$3 AND share_id=$4 AND expires_at>now()',args.slice(0,4))).rows[0];
  if(!previous)throw fail('Location sharing ended. Tap Start sharing again when on duty.',409);
  const estimate=motion.movement(previous,{latitude:v[1],longitude:v[2],accuracy:v[3],captured_at:v[4]});
  const row=(await pool.query(`UPDATE driver_live_locations SET latitude=$5,longitude=$6,accuracy=$7,captured_at=$8,updated_at=now(),motion=$10,speed_kmh=$11,bearing=$12,
    expires_at=LEAST(now()+interval '90 seconds',$8::timestamptz+interval '90 seconds',started_at+interval '8 hours')
    WHERE user_email=$1 AND staff_id=$2 AND token_hash=$3 AND share_id=$4 AND expires_at>now() AND started_at>now()-interval '8 hours'
     AND captured_at<$8::timestamptz AND captured_at=$9::timestamptz AND updated_at<=now()-interval '4 seconds'
    RETURNING updated_at,expires_at`,[...args,previous.captured_at_lock,estimate.motion,estimate.speed_kmh,estimate.bearing])).rows[0];
  if(row)return {success:true,...row};
  const existing=(await pool.query(`SELECT updated_at,expires_at FROM driver_live_locations WHERE user_email=$1 AND staff_id=$2 AND token_hash=$3 AND share_id=$4 AND expires_at>now() AND started_at>now()-interval '8 hours'`,args.slice(0,4))).rows[0];
  if(!existing)throw fail('Location sharing ended. Tap Start sharing again when on duty.',409);
  return {success:true,skipped:true,...existing};
 });
 // Stop must remain available even if the owner locks the feature or the
 // driver's designation changes while a share is active.
 memberRoute('post','/driver-location/stop',async(i,req)=>{
  if(i.role!=='staff'||!UUID.test(req.body?.shareId||''))throw fail('Invalid location sharing request.',403);
  await pool.query('DELETE FROM driver_live_locations WHERE user_email=$1 AND staff_id=$2 AND token_hash=$3 AND share_id=$4',[i.user_email,i.member_id,i.tokenHash,req.body.shareId]);
  return {success:true};
 });
}
module.exports={schema,install,isDriver,location};
