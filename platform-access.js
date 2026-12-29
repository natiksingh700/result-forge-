'use strict';
const schema=`
CREATE TABLE IF NOT EXISTS rf_school_access_policy(
 user_email text PRIMARY KEY, suspended boolean NOT NULL DEFAULT false, expires_on date,
 plan_key text CHECK(plan_key IN ('basic','standard','premium')), updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS rf_school_access_history(
 id bigserial PRIMARY KEY,user_email text NOT NULL,action text NOT NULL,details text NOT NULL,changed_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS rf_platform_plan_templates(
 plan_key text PRIMARY KEY CHECK(plan_key IN ('basic','standard','premium')),
 student_limit integer CHECK(student_limit BETWEEN 0 AND 1000000),
 staff_limit integer CHECK(staff_limit BETWEEN 0 AND 1000000),
 locked_features text[] NOT NULL DEFAULT '{}', updated_at timestamptz NOT NULL DEFAULT now()
);
-- These are editable starter templates only; no school is assigned on migration.
INSERT INTO rf_platform_plan_templates(plan_key,student_limit,staff_limit,locked_features) VALUES
 ('basic',100,10,ARRAY['transport_fee','uniform_fee','exam_fee','material_fee','accounting','profit_loss','staff_reports','homework','student_attendance','staff_portal','student_portal','fee_qr']),
 ('standard',500,50,ARRAY['profit_loss','staff_reports']),
 ('premium',NULL,NULL,ARRAY[]::text[])
ON CONFLICT DO NOTHING;
`;
const fail=(message,status=400,code)=>Object.assign(Error(message),{status,code});
const statusSql="CASE WHEN p.suspended THEN 'suspended' WHEN p.expires_on < (now() AT TIME ZONE 'Asia/Kolkata')::date THEN 'expired' ELSE 'active' END";
const schoolColumns=`coalesce(p.suspended,false) AS suspended,p.expires_on::text AS expires_on,p.plan_key,${statusSql} AS access_status`;
async function status(db,email){
 const r=(await db.query(`SELECT ${schoolColumns} FROM (SELECT $1::text AS email) u LEFT JOIN rf_school_access_policy p ON p.user_email=u.email`,[email])).rows[0];
 return r;
}
async function assertActive(db,email){
 return assertPolicy(await status(db,email));
}
function assertPolicy(p){
 if(p.access_status==='suspended')throw fail('Your school account is suspended. Contact VidyaAxis Support to reactivate it.',423,'SCHOOL_ACCESS_BLOCKED');
 if(p.access_status==='expired')throw fail('Your school subscription has expired. Contact VidyaAxis Support to renew it.',423,'SCHOOL_ACCESS_BLOCKED');
 return p;
}
// Revalidate authenticated mutations that waited for the school lock: a
// password reset, suspension or account deletion can commit while waiting.
async function readAdminSession(db,email,sid,feature=null,sessionYear=null){
 // One database round trip, fresh on every request; never cache access or
 // session validity, so revocations and plan locks still take effect immediately.
 return (await db.query(`SELECT ${schoolColumns}, COALESCE(us.academic_start_month,4) AS academic_start_month, COALESCE(us.regular_fee_modes,'{}'::jsonb) AS regular_fee_modes, (SELECT l.feature FROM rf_school_feature_locks l
  WHERE l.user_email=s.user_email AND l.feature=$3 LIMIT 1) AS locked_feature,
  CASE WHEN $4::integer IS NULL THEN false ELSE EXISTS(SELECT 1 FROM students st
   LEFT JOIN student_session_profiles sp ON sp.user_email=st.user_email AND sp.student_id=st.id
   WHERE st.user_email=s.user_email AND (sp.student_id IS NULL OR sp.start_year<EXTRACT(YEAR FROM (NOW() AT TIME ZONE 'Asia/Kolkata' - make_interval(months=>COALESCE(us.academic_start_month,4)-1)))::integer)) END AS rollover_pending
  FROM admin_device_sessions s JOIN users u ON LOWER(u.email)=s.user_email
  LEFT JOIN rf_school_access_policy p ON p.user_email=s.user_email
  LEFT JOIN user_settings us ON us.email=s.user_email
  WHERE s.token_hash=$1 AND s.user_email=$2 AND s.expires_at>now() AND s.password_hash=u.password_hash`,[sid,email,feature,sessionYear])).rows[0];
}
async function assertAdminSession(db,email,sid){
 const r=await readAdminSession(db,email,sid);
 if(!r)throw fail('Session ended. Please sign in again.',401);
 const cal=require('./school-calendar');
 if(cal.active() && (Number(r.academic_start_month)!==cal.month()||!require('node:util').isDeepStrictEqual(r.regular_fee_modes||{},cal.feeModes())))throw fail('Academic session changed. Refresh and try again.',409);
 return assertPolicy(r);
}
const validLimit=x=>x===null||Number.isSafeInteger(x)&&x>=0&&x<=1000000;
const planKeys=['basic','standard','premium'];
const validDate=x=>x===null||typeof x==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(x)&&!isNaN(Date.parse(x+'T00:00:00Z'))&&new Date(x+'T00:00:00Z').toISOString().slice(0,10)===x&&x>='2000-01-01';
async function plans(db){return (await db.query("SELECT plan_key,student_limit,staff_limit,locked_features FROM rf_platform_plan_templates ORDER BY CASE plan_key WHEN 'basic' THEN 1 WHEN 'standard' THEN 2 ELSE 3 END")).rows;}
async function saveTemplate(db,body,features){
 const {planKey,studentLimit,staffLimit,lockedFeatures}=body||{};
 if(!planKeys.includes(planKey)||!validLimit(studentLimit)||!validLimit(staffLimit)||!Array.isArray(lockedFeatures)||lockedFeatures.some(x=>typeof x!=='string'||!Object.hasOwn(features,x))||new Set(lockedFeatures).size!==lockedFeatures.length)throw fail('Choose a valid plan, limits and features.');
 await db.query('UPDATE rf_platform_plan_templates SET student_limit=$2,staff_limit=$3,locked_features=$4,updated_at=now() WHERE plan_key=$1',[planKey,studentLimit,staffLimit,lockedFeatures]);return {ok:true,plans:await plans(db)};
}
async function target(c,email,schoolId){
 if(typeof email!=='string'||!email.trim()||email==='demo@school.com'||!Number.isSafeInteger(schoolId)||schoolId<1)throw fail('Choose a valid school account.');
 const school=email.trim().toLowerCase();if(school==='demo@school.com')throw fail('The shared demo cannot be changed.');
 await c.query('SELECT pg_advisory_xact_lock(hashtext($1))',[school]);const r=await c.query('SELECT id FROM users WHERE lower(btrim(email))=$1',[school]);
 if(r.rows.length!==1||Number(r.rows[0].id)!==schoolId)throw fail('School account changed. Refresh the list.',409);
 return school;
}
async function txn(pool,fn){let c=await pool.connect();try{await c.query('BEGIN');const r=await fn(c);await c.query('COMMIT');return r;}catch(e){await c.query('ROLLBACK');throw e;}finally{c.release();}}
async function updateAccess(pool,body){
 const {email,schoolId,suspended,expiresOn}=body||{};
 if(typeof suspended!=='boolean'||!validDate(expiresOn))throw fail('Choose an expiry date or No expiry, and an access status.');
 return txn(pool,async c=>{
  const school=await target(c,email,schoolId),before=await status(c,school);
  await c.query('INSERT INTO rf_school_access_policy(user_email,suspended,expires_on) VALUES($1,$2,$3) ON CONFLICT(user_email) DO UPDATE SET suspended=excluded.suspended,expires_on=excluded.expires_on,updated_at=now()',[school,suspended,expiresOn]);
  const after=await status(c,school);
  if(before.suspended!==after.suspended)await c.query('INSERT INTO rf_school_access_history(user_email,action,details) VALUES($1,$2,$3)',[school,suspended?'suspended':'reactivated',suspended?'School access suspended':'Manual suspension removed']);
  if(before.expires_on!==after.expires_on)await c.query('INSERT INTO rf_school_access_history(user_email,action,details) VALUES($1,$2,$3)',[school,'expiry',expiresOn?'Subscription valid through '+expiresOn+' (IST)':'Subscription expiry removed']);
  return {ok:true,...after};
 });
}
async function setLimit(c,school,kind,value){
 const prefix='rf_school_'+kind+'_limit',table=prefix+'s',field=kind+'_limit';
 const prior=(await c.query(`SELECT ${field} AS value FROM ${table} WHERE user_email=$1`,[school])).rows[0]?.value??null;
 if(value===null)await c.query(`DELETE FROM ${table} WHERE user_email=$1`,[school]);else await c.query(`INSERT INTO ${table}(user_email,${field}) VALUES($1,$2) ON CONFLICT(user_email) DO UPDATE SET ${field}=excluded.${field},updated_at=now()`,[school,value]);
 if(prior!==value)await c.query(`INSERT INTO ${prefix}_history(user_email,previous_limit,${field}) VALUES($1,$2,$3)`,[school,prior,value]);
}
async function applyPlan(pool,body,features){
 const {email,schoolId,planKey,applyTemplate}=body||{};
 if(!(planKey===null||planKeys.includes(planKey))||typeof applyTemplate!=='boolean'||(planKey!==null&&!applyTemplate)||(planKey===null&&applyTemplate))throw fail('Choose a plan and confirm applying its template, or choose Custom.');
 return txn(pool,async c=>{
  const school=await target(c,email,schoolId);let template=null;
  if(planKey!==null){template=(await c.query('SELECT * FROM rf_platform_plan_templates WHERE plan_key=$1',[planKey])).rows[0];
    if(!template||template.locked_features.some(x=>!Object.hasOwn(features,x)))throw fail('Plan template is not valid. Edit the template and retry.');
    // Match the staff roster mutation/seat guard lock ordering as well.
    await c.query('SELECT pg_advisory_xact_lock(hashtext($1))',['attendance:'+school]);
    await setLimit(c,school,'student',template.student_limit);await setLimit(c,school,'staff',template.staff_limit);
    const old=new Set((await c.query('SELECT feature FROM rf_school_feature_locks WHERE user_email=$1',[school])).rows.map(r=>r.feature)),next=new Set(template.locked_features);
    for(const f of old)if(!next.has(f)){await c.query('DELETE FROM rf_school_feature_locks WHERE user_email=$1 AND feature=$2',[school,f]);await c.query('INSERT INTO rf_platform_lock_history(user_email,feature,locked) VALUES($1,$2,false)',[school,f]);}
    for(const f of next)if(!old.has(f)){await c.query('INSERT INTO rf_school_feature_locks(user_email,feature) VALUES($1,$2) ON CONFLICT DO NOTHING',[school,f]);await c.query('INSERT INTO rf_platform_lock_history(user_email,feature,locked) VALUES($1,$2,true)',[school,f]);}
  }
  await c.query('INSERT INTO rf_school_access_policy(user_email,plan_key) VALUES($1,$2) ON CONFLICT(user_email) DO UPDATE SET plan_key=excluded.plan_key,updated_at=now()',[school,planKey]);
  await c.query('INSERT INTO rf_school_access_history(user_email,action,details) VALUES($1,$2,$3)',[school,'plan',planKey?'Applied '+planKey+' plan template':'Custom plan (existing restrictions retained)']);
  return {ok:true,planKey};
 });
}
module.exports={schema,status,schoolColumns,assertActive,assertPolicy,readAdminSession,assertAdminSession,plans,saveTemplate,updateAccess,applyPlan,setLimit,target,txn,validLimit};
