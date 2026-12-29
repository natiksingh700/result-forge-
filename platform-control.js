'use strict';
const crypto=require('node:crypto'),bcrypt=require('bcrypt'),schoolDeletion=require('./school-deletion'),studentQuota=require('./student-quota'),staffQuota=require('./staff-quota'),platformAccess=require('./platform-access'),platformActivity=require('./platform-activity');
const whiteLabel=require('./white-label');
const apkBuilder=require('./apk-builder');
const features=Object.freeze({
 academics:'Student database, results & gate pass',admit_cards:'Admit cards',transfer_certificates:'Transfer certificates',
 student_attendance:'Student attendance',staff_management:'Staff database & staff attendance',staff_reports:'Staff daily reports',staff_marks:'Staff Marks & Results',
 homework:'Homework',regular_fee:'Regular school fee',transport_fee:'Transportation fee',uniform_fee:'Uniform fee',
 exam_fee:'Examination fee',material_fee:'Material fee',accounting:'Account section / View Report',profit_loss:'Loss & Profit',
 activity_history:'History & Activity',fee_qr:'School fee QR',student_portal:'Student login',staff_portal:'Staff login'
});
const feeFeatures={regular:'regular_fee',transport:'transport_fee',uniform:'uniform_fee',exam:'exam_fee',material:'material_fee'};
const schema=`
CREATE TABLE IF NOT EXISTS rf_platform_owner(
 singleton boolean PRIMARY KEY DEFAULT true CHECK(singleton),email text NOT NULL,password_hash text NOT NULL,created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS rf_platform_sessions(
 token_hash text PRIMARY KEY,expires_at timestamptz NOT NULL,password_hash text NOT NULL
);
CREATE TABLE IF NOT EXISTS rf_platform_attempts(
 attempt_key text PRIMARY KEY,attempts integer NOT NULL,until_at timestamptz NOT NULL
);
CREATE TABLE IF NOT EXISTS rf_school_feature_locks(
 user_email text NOT NULL,feature text NOT NULL,locked_at timestamptz NOT NULL DEFAULT now(),PRIMARY KEY(user_email,feature)
);
CREATE TABLE IF NOT EXISTS rf_platform_lock_history(
 id bigserial PRIMARY KEY,user_email text NOT NULL,feature text NOT NULL,locked boolean NOT NULL,changed_at timestamptz NOT NULL DEFAULT now()
);
`;
const hash=s=>crypto.createHash('sha256').update(s).digest('hex');
const normalize=s=>String(s||'').trim().toLowerCase();
const fail=(message,status=400)=>Object.assign(new Error(message),{status});
const lockedError=key=>fail((features[key]||'This feature')+' is locked by VidyaAxis Support. Contact the platform owner.',423);
async function locks(db,email){return new Set((await db.query('SELECT feature FROM rf_school_feature_locks WHERE user_email=$1',[email])).rows.map(r=>r.feature));}
async function assertUnlocked(db,email,...keys){if(!keys.length)return;const r=await db.query('SELECT feature FROM rf_school_feature_locks WHERE user_email=$1 AND feature=ANY($2::text[]) LIMIT 1',[email,keys]);if(r.rowCount)throw lockedError(r.rows[0].feature);}
function adminFeature(url,method){
 const p=url.toLowerCase(),match=(prefix)=>p===prefix||p.startsWith(prefix+'/');
 if(match('/api/portal-admin/student-attendance')||match('/api/portal-admin/class-teacher'))return 'student_attendance';
 if(match('/api/portal-admin/staff-marks'))return 'staff_marks';
 if(match('/api/portal-admin/daily-reports'))return 'staff_reports';
 if(match('/api/portal-admin/assignment'))return 'homework';
 if(match('/api/portal-admin/qr'))return 'fee_qr';
 if(match('/api/portal-admin/staff-view'))return 'staff_portal';
 if(match('/api/staff-attendance'))return 'staff_management';
 if(match('/api/fee-ledger'))return 'regular_fee';
 if(match('/api/transport-ledger'))return 'transport_fee';
 if(match('/api/extra-fees')||match('/api/supply'))return feeFeatures[p.split('/')[3]];
 if(match('/api/money-report')||match('/api/report-folders')||match('/api/salary'))return 'accounting';
 if(match('/api/profit-loss'))return 'profit_loss';
 if(match('/api/audit-events'))return 'activity_history';
 if(match('/api/transfer-certificates'))return 'transfer_certificates';
 if((match('/api/students')&&method!=='GET')||match('/api/migrate'))return 'academics';
 return null;
}
function memberFeature(path){if(path.startsWith('/supply/'))return feeFeatures[path.split('/')[2]];if(path==='/staff-marks')return 'staff_marks';if(['/class-attendance','/student-attendance'].includes(path))return 'student_attendance';if(path.startsWith('/daily-reports'))return 'staff_reports';if(path.startsWith('/homework'))return 'homework';if(path==='/profile')return 'academics';return null;}
const roleFeature=role=>role==='staff'?'staff_portal':'student_portal';
async function checkSchoolRecordChange(db,email,before,after){
 const l=await locks(db,email),eq=require('node:util').isDeepStrictEqual;
 const groups={admit_cards:['cards','templates'],academics:['classes','subjects','policy'],regular_fee:['fees','admissionFees']};
 for(const [key,fields] of Object.entries(groups))if(l.has(key)&&fields.some(f=>!eq(before?.[f]??(f==='cards'||f==='classes'?[]:{}),after?.[f]??(f==='cards'||f==='classes'?[]:{}))))throw lockedError(key);
}
function sameSecret(a,b){const x=Buffer.from(a||''),y=Buffer.from(b||'');return x.length===y.length&&crypto.timingSafeEqual(x,y);}
function install(app,{pool,dbReady,requireAuth,secret}){
 const ownerEmail=normalize(process.env.RF_PLATFORM_OWNER_EMAIL),setupHash=process.env.RF_PLATFORM_SETUP_HASH||'',setupExpires=process.env.RF_PLATFORM_SETUP_EXPIRES||'';
 const cookieName='rf_platform_session';
 const secure=process.env.RENDER==='true'||process.env.NODE_ENV==='production';
 const cookieOpts={httpOnly:true,secure,sameSite:'strict',path:'/api/platform-control'};
 const cookie=req=>{const match=(req.headers.cookie||'').match(/(?:^|;\s*)rf_platform_session=([A-Za-z0-9_-]{43})(?:;|$)/);return match?.[1]||'';};
 const wrap=fn=>async(req,res)=>{res.set({'Cache-Control':'no-store','X-Robots-Tag':'noindex, nofollow'});try{await dbReady;if(!ownerEmail)throw fail('Platform access has not been configured.',503);
  if(req.method!=='GET'&&req.headers.origin){const origin=new URL(req.headers.origin);if(origin.host!==req.get('host'))throw fail('Invalid request origin.',403);}
  await fn(req,res);
 }catch(e){if(!e.status)console.error('Platform control error',e.code||e.message);res.status(e.status||503).json({error:e.status?e.message:'Platform control temporarily unavailable.'});}};
 const getOwner=async()=> (await pool.query('SELECT email,password_hash FROM rf_platform_owner WHERE singleton=true')).rows[0];
 const rateKey=(req,type)=>hash(type+'|'+ownerEmail+'|'+(req.ip||'unknown'));
 const clearRate=(req,type)=>pool.query('DELETE FROM rf_platform_attempts WHERE attempt_key=$1',[rateKey(req,type)]);
 async function rate(req,type){
  const key=rateKey(req,type);
  const r=(await pool.query(`INSERT INTO rf_platform_attempts(attempt_key,attempts,until_at) VALUES($1,1,now()+interval '15 minutes')
    ON CONFLICT(attempt_key) DO UPDATE SET attempts=CASE WHEN rf_platform_attempts.until_at<=now() THEN 1 ELSE rf_platform_attempts.attempts+1 END,
    until_at=CASE WHEN rf_platform_attempts.until_at<=now() THEN now()+interval '15 minutes' ELSE rf_platform_attempts.until_at END RETURNING attempts,until_at::text AS window`,[key])).rows[0];if(r.attempts>10)throw fail('Too many attempts. Try again in 15 minutes.',429);return {key,window:r.window};
 }
 async function issue(res,passwordHash,normalEntry=false){const token=crypto.randomBytes(32).toString('base64url');await pool.query('DELETE FROM rf_platform_sessions WHERE expires_at<=now()');await pool.query("INSERT INTO rf_platform_sessions(token_hash,expires_at,password_hash) VALUES($1,now()+interval '8 hours',$2)",[hash(token),passwordHash]);res.cookie(cookieName,token,{...cookieOpts,maxAge:8*60*60*1000});res.json(normalEntry?{ok:true,platformOwner:true,redirect:'/platform-control'}:{ok:true});}
 async function authorize(req){const token=cookie(req);if(!token)throw fail('Sign in to Platform Control.',401);const x=await pool.query('SELECT 1 FROM rf_platform_sessions s JOIN rf_platform_owner o ON o.singleton AND o.password_hash=s.password_hash WHERE s.token_hash=$1 AND s.expires_at>now() AND o.email=$2',[hash(token),ownerEmail]);if(!x.rowCount)throw fail('Sign in to Platform Control.',401);}
 // The regular Admin form can authenticate the private owner, but only the
 // verified owner password produces a separate owner cookie and redirect.
 app.locals.tryPlatformOwnerLogin=async(req,res,email,password)=>{
  if(!ownerEmail||email!==ownerEmail)return false;
  if(req.headers.origin&&new URL(req.headers.origin).host!==req.get('host'))throw fail('Invalid request origin.',403);
  const o=await getOwner();if(!o||o.email!==ownerEmail)return false;
  const attempt=await rate(req,'login');if(typeof password!=='string'||Buffer.byteLength(password)>72||!await bcrypt.compare(password,o.password_hash)){req.rfOwnerProbe=attempt;return false;}
  await clearRate(req,'login');require('./device-sessions').clear(res,'admin');await issue(res,o.password_hash,true);return true;
 };
 // A successful ordinary school password is not a failed owner guess.
 // Undo only this request's probe (never reset unrelated failures).
 app.locals.undoOrdinaryOwnerProbe=async req=>{
  const p=req.rfOwnerProbe;if(!p)return;
  req.rfOwnerProbe=null;
  await pool.query('UPDATE rf_platform_attempts SET attempts=GREATEST(0,attempts-1) WHERE attempt_key=$1 AND until_at=$2::timestamptz AND until_at>now()',[p.key,p.window]);
 };
 app.get('/api/platform-control/status',wrap(async(req,res)=>{const o=await getOwner();res.json({setupRequired:!o,configured:true});}));
 app.post('/api/platform-control/setup',wrap(async(req,res)=>{
  await rate(req,'setup');const {code,password,email}=req.body||{};
  if(setupExpires&&(!Number.isFinite(Date.parse(setupExpires))||Date.parse(setupExpires)<=Date.now()))throw fail('This setup code has expired. Contact the platform owner.',401);
  if(normalize(email)!==ownerEmail||typeof code!=='string'||code.length!==43||!/^[a-f0-9]{64}$/.test(setupHash)||!sameSecret(hash(code),setupHash))throw fail('Invalid setup code or email.',401);
  if(typeof password!=='string'||password.length<14||Buffer.byteLength(password)>72)throw fail('Choose a password of at least 14 characters (maximum 72 bytes).');
  const p=await bcrypt.hash(password,12);const r=await pool.query('INSERT INTO rf_platform_owner(singleton,email,password_hash) VALUES(true,$1,$2) ON CONFLICT DO NOTHING',[ownerEmail,p]);if(!r.rowCount)throw fail('Platform owner is already set up. Sign in instead.',409);await issue(res,p);
 }));
 app.post('/api/platform-control/login',wrap(async(req,res)=>{await rate(req,'login');const {email,password}=req.body||{},o=await getOwner();if(!o||normalize(email)!==ownerEmail||o.email!==ownerEmail||typeof password!=='string'||Buffer.byteLength(password)>72||!await bcrypt.compare(password,o.password_hash))throw fail('Invalid email or password.',401);await clearRate(req,'login');await issue(res,o.password_hash);}));
 app.post('/api/platform-control/logout',wrap(async(req,res)=>{const t=cookie(req);if(t)await pool.query('DELETE FROM rf_platform_sessions WHERE token_hash=$1',[hash(t)]);res.clearCookie(cookieName,cookieOpts);res.json({ok:true});}));
 app.get('/api/platform-control/schools',wrap(async(req,res)=>{await authorize(req);const r=await pool.query(`SELECT u.id AS id,lower(u.email) AS email,coalesce(nullif(s.school_name,''),u.email) AS name,
 rf_active_student_count(lower(u.email)) AS student_count,(SELECT student_limit FROM rf_school_student_limits WHERE user_email=lower(u.email)) AS student_limit,
 (SELECT staff_limit FROM rf_school_staff_limits WHERE user_email=lower(u.email)) AS staff_limit,
 ${platformActivity.sqlColumns},${platformAccess.schoolColumns},COALESCE(s.academic_start_month,4) AS academic_start_month,COALESCE(s.regular_fee_modes,'{}'::jsonb) AS regular_fee_modes,
 (SELECT jsonb_build_object('enabled',b.enabled,'slug',b.slug,'display_name',b.display_name,'primary_color',b.primary_color,'accent_color',b.accent_color,'custom_domain',b.custom_domain,'has_logo',b.logo IS NOT NULL,'apk_download_url',b.apk_download_url,'apk_version',b.apk_version,'generated_apk',${apkBuilder.metadataSQL('b')}) FROM rf_school_branding b WHERE b.user_email=lower(u.email)) AS branding,
 coalesce((SELECT jsonb_agg(jsonb_build_object('feature',l.feature,'locked_at',l.locked_at) ORDER BY l.feature) FROM rf_school_feature_locks l WHERE l.user_email=lower(u.email)),'[]'::jsonb) AS locked
 FROM users u LEFT JOIN user_settings s ON lower(s.email)=lower(u.email) LEFT JOIN rf_school_access_policy p ON p.user_email=lower(u.email) WHERE lower(u.email)<>'demo@school.com' ORDER BY name,email`);res.json({features,schools:r.rows.map(whiteLabel.ownerSummary),plans:await platformAccess.plans(pool)});}));
 app.put('/api/platform-control/fee-mode',wrap(async(req,res)=>{await authorize(req);const {email,schoolId,mode,effective}=req.body||{};if(!['monthly','annual'].includes(mode)||!['current','next'].includes(effective))throw fail('Choose a fee mode and effective session.');
  const result=await platformAccess.txn(pool,async c=>{const school=await platformAccess.target(c,email,schoolId),calendar=require('./school-calendar'),m=await calendar.read(c,school),current=calendar.startYear(require('./school-data').todayInIndia(),m),year=current+(effective==='next'?1:0),modes=await calendar.readModes(c,school),old=calendar.feeMode(year,modes);
   if(old!==mode&&year===current){
    // Never reinterpret an existing charge, allocation, discount, archive or late-fee policy.
    const recorded=(await c.query(`SELECT EXISTS(SELECT 1 FROM fee_ledger_payments WHERE user_email=$1 AND left(academic_year,4)=$2::text)
      OR EXISTS(SELECT 1 FROM fee_ledger_month_discounts WHERE user_email=$1 AND left(academic_year,4)=$2::text)
      OR EXISTS(SELECT 1 FROM rf_receipt_archive WHERE user_email=$1 AND kind='school' AND left(academic_year,4)=$2::text)
      OR EXISTS(SELECT 1 FROM regular_late_fee_rules WHERE user_email=$1 AND start_year=$2::int)
      OR EXISTS(SELECT 1 FROM regular_class_late_fee_rules WHERE user_email=$1 AND start_year<=$2::int AND amount>0) AS recorded`,[school,year])).rows[0].recorded;
    if(recorded)throw fail('This session already has fee records or late fee rules. Choose Next academic session to preserve every existing receipt and allocation.',409);
   }
   if(old!==mode){modes[String(year)]=mode;await c.query("INSERT INTO user_settings(email,regular_fee_modes) VALUES($1,$2::jsonb) ON CONFLICT(email) DO UPDATE SET regular_fee_modes=excluded.regular_fee_modes",[school,JSON.stringify(modes)]);await c.query("INSERT INTO rf_platform_lock_history(user_email,feature,locked) VALUES($1,$2,false)",[school,'regular_fee_'+mode+'_'+year]);}
   // Selecting this mode explicitly unlocks Regular Fee, leaving other feature locks alone.
   const unlocked=await c.query("DELETE FROM rf_school_feature_locks WHERE user_email=$1 AND feature='regular_fee'",[school]);if(unlocked.rowCount)await c.query("INSERT INTO rf_platform_lock_history(user_email,feature,locked) VALUES($1,'regular_fee',false)",[school]);
   return {ok:true,mode,year,modes};
  });res.json(result);
 }));
 app.post('/api/platform-control/build-apk',wrap(async(req,res)=>{await authorize(req);res.status(202).json(await apkBuilder.start(pool,req.body));}));
 app.put('/api/platform-control/branding',wrap(async(req,res)=>{await authorize(req);const saved=await whiteLabel.save(pool,req.body);if(process.env.RF_DISPOSABLE!=='yes'&&!req.body?.deferAutomaticBuild)apkBuilder.startAutoUpdater(pool).kick();res.json(saved);}));
 app.put('/api/platform-control/lock',wrap(async(req,res)=>{await authorize(req);const {email,feature,locked}=req.body||{},school=normalize(email);
  if(!Object.hasOwn(features,feature)||typeof locked!=='boolean'||!school||school==='demo@school.com')throw fail('Select a valid school and feature.');
  const c=await pool.connect();try{await c.query('BEGIN');await c.query('SELECT pg_advisory_xact_lock(hashtext($1))',[school]);const exists=await c.query('SELECT 1 FROM users WHERE lower(email)=$1',[school]);if(!exists.rowCount)throw fail('School not found.',404);
   const result=locked?await c.query('INSERT INTO rf_school_feature_locks(user_email,feature) VALUES($1,$2) ON CONFLICT DO NOTHING',[school,feature]):await c.query('DELETE FROM rf_school_feature_locks WHERE user_email=$1 AND feature=$2',[school,feature]);
   if(result.rowCount)await c.query('INSERT INTO rf_platform_lock_history(user_email,feature,locked) VALUES($1,$2,$3)',[school,feature,locked]);
   await c.query('COMMIT');res.json({ok:true,locked});}catch(e){await c.query('ROLLBACK');throw e;}finally{c.release();}
 }));
 app.put('/api/platform-control/student-limit',wrap(async(req,res)=>{
  await authorize(req);const {email,schoolId,studentLimit}=req.body||{},school=normalize(email);
  if(!school||school==='demo@school.com'||!Number.isSafeInteger(schoolId)||schoolId<1||!(studentLimit===null||Number.isSafeInteger(studentLimit)&&studentLimit>=0&&studentLimit<=1000000))throw fail('Choose a school and a whole-number student limit from 0 to 1,000,000, or Unlimited.');
  const c=await pool.connect();try{await c.query('BEGIN');await c.query('SELECT pg_advisory_xact_lock(hashtext($1))',[school]);const account=await c.query('SELECT id FROM users WHERE lower(btrim(email))=$1',[school]);if(account.rows.length!==1||Number(account.rows[0].id)!==schoolId)throw fail('School account changed. Refresh the list.',409);
   const before=(await studentQuota.usage(c,school)).student_limit;
   if(studentLimit===null)await c.query('DELETE FROM rf_school_student_limits WHERE user_email=$1',[school]);
   else await c.query('INSERT INTO rf_school_student_limits(user_email,student_limit) VALUES($1,$2) ON CONFLICT(user_email) DO UPDATE SET student_limit=excluded.student_limit,updated_at=now()',[school,studentLimit]);
   if(before!==studentLimit)await c.query('INSERT INTO rf_school_student_limit_history(user_email,previous_limit,student_limit) VALUES($1,$2,$3)',[school,before,studentLimit]);
   const quota=await studentQuota.usage(c,school);await c.query('COMMIT');res.json({ok:true,...quota});
  }catch(e){await c.query('ROLLBACK');throw e;}finally{c.release();}
 }));
 app.put('/api/platform-control/staff-limit',wrap(async(req,res)=>{
  await authorize(req);const {email,schoolId,staffLimit}=req.body||{};
  if(!platformAccess.validLimit(staffLimit))throw fail('Choose a whole-number staff limit from 0 to 1,000,000, or Unlimited.');
  res.json(await platformAccess.txn(pool,async c=>{const school=await platformAccess.target(c,email,schoolId);await c.query('SELECT pg_advisory_xact_lock(hashtext($1))',['attendance:'+school]);await platformAccess.setLimit(c,school,'staff',staffLimit);return {ok:true,...await staffQuota.usage(c,school)};}));
 }));
 app.put('/api/platform-control/school-access',wrap(async(req,res)=>{await authorize(req);const saved=await platformAccess.updateAccess(pool,req.body);if(process.env.RF_DISPOSABLE!=='yes')apkBuilder.startAutoUpdater(pool).kick();res.json(saved);}));
 app.put('/api/platform-control/plan-template',wrap(async(req,res)=>{await authorize(req);res.json(await platformAccess.saveTemplate(pool,req.body,features));}));
 app.put('/api/platform-control/school-plan',wrap(async(req,res)=>{await authorize(req);res.json(await platformAccess.applyPlan(pool,req.body,features));}));
 // Owner-assisted recovery never reads or returns the current school password.
 app.post('/api/platform-control/school-password',wrap(async(req,res)=>{
  await authorize(req);await rate(req,'school-password');
  const {email,schoolId,confirmEmail,ownerPassword,newPassword}=req.body||{},target=normalize(email);
  if(!target||target==='demo@school.com'||confirmEmail!==target||!Number.isSafeInteger(schoolId)||schoolId<1)throw fail('Confirm the exact school email.');
  if(typeof newPassword!=='string'||newPassword.length<8||Buffer.byteLength(newPassword)>72||!newPassword.trim())throw fail('Choose a school password of at least 8 characters (maximum 72 bytes).');
  const owner=await getOwner();
  if(!owner||typeof ownerPassword!=='string'||Buffer.byteLength(ownerPassword)>72||!await bcrypt.compare(ownerPassword,owner.password_hash))throw fail('Incorrect Super Admin password.',403);
  if(await bcrypt.compare(newPassword,owner.password_hash))throw fail('Choose a password different from your Super Admin password.');
  const passwordHash=await bcrypt.hash(newPassword,12);
  await platformAccess.txn(pool,async c=>{
   const school=await platformAccess.target(c,target,schoolId);
   const updated=await c.query('UPDATE users SET password_hash=$1,must_change_password=true WHERE id=$2 AND LOWER(BTRIM(email))=$3',[passwordHash,schoolId,school]);
   if(updated.rowCount!==1)throw fail('School account changed. Refresh the list.',409);
   await c.query('UPDATE password_resets SET used=TRUE WHERE LOWER(BTRIM(email))=$1',[school]);
   await c.query('DELETE FROM admin_device_sessions WHERE user_email=$1',[school]);
   await c.query('INSERT INTO rf_school_access_history(user_email,action,details) VALUES($1,$2,$3)',[school,'password_reset','School Admin temporary password issued by Super Admin']);
  });
  await clearRate(req,'school-password');
  res.json({ok:true});
 }));
 app.post('/api/platform-control/school-logout',wrap(async(req,res)=>{
  await authorize(req);await rate(req,'school-logout');
  const {email,schoolId,confirmEmail,ownerPassword}=req.body||{},target=normalize(email);
  if(!target||target==='demo@school.com'||confirmEmail!==target||!Number.isSafeInteger(schoolId)||schoolId<1)throw fail('Confirm the exact school email.');
  const owner=await getOwner();
  if(!owner||typeof ownerPassword!=='string'||Buffer.byteLength(ownerPassword)>72||!await bcrypt.compare(ownerPassword,owner.password_hash))throw fail('Incorrect Super Admin password.',403);
  const revoked=await platformAccess.txn(pool,async c=>{
   const school=await platformAccess.target(c,target,schoolId);
   const deleted=await c.query('DELETE FROM admin_device_sessions WHERE user_email=$1',[school]);
   await c.query('INSERT INTO rf_school_access_history(user_email,action,details) VALUES($1,$2,$3)',[school,'admin_logout_all','School Admin sessions revoked by Super Admin ('+deleted.rowCount+' sessions)']);
   return deleted.rowCount;
  });
  await clearRate(req,'school-logout');res.json({ok:true,revoked});
 }));
 app.delete('/api/platform-control/school',wrap(async(req,res)=>{
  await authorize(req);await rate(req,'school-delete');
  const {email,schoolId,confirmEmail,password,permanent}=req.body||{},target=normalize(email);
  if(!target||target==='demo@school.com'||confirmEmail!==target||permanent!==true||!Number.isSafeInteger(schoolId)||schoolId<1)throw fail('Type the exact school email and confirm permanent deletion.');
  const owner=await getOwner();if(!owner||typeof password!=='string'||Buffer.byteLength(password)>72||!await bcrypt.compare(password,owner.password_hash))throw fail('Incorrect Super Admin password.',403);
  res.json(await schoolDeletion.purge(pool,target,schoolId));
 }));
 app.get('/api/platform-control/history',wrap(async(req,res)=>{await authorize(req);res.json({history:(await pool.query('SELECT user_email,feature,locked,changed_at FROM rf_platform_lock_history ORDER BY id DESC LIMIT 200')).rows,limitHistory:(await pool.query('SELECT user_email,previous_limit,student_limit,changed_at FROM rf_school_student_limit_history ORDER BY id DESC LIMIT 200')).rows,staffLimitHistory:(await pool.query('SELECT user_email,previous_limit,staff_limit,changed_at FROM rf_school_staff_limit_history ORDER BY id DESC LIMIT 200')).rows,accessHistory:(await pool.query('SELECT user_email,action,details,changed_at FROM rf_school_access_history ORDER BY id DESC LIMIT 200')).rows});}));
 app.get('/api/feature-access',requireAuth,async(req,res)=>{try{await dbReady;res.set('Cache-Control','no-store').json({locked:[...await locks(pool,req.user.email)],quota:await studentQuota.usage(pool,req.user.email),staffQuota:await staffQuota.usage(pool,req.user.email),access:await platformAccess.status(pool,req.user.email)});}catch(e){res.status(503).json({error:'Feature access could not be checked.'});}});
}
module.exports={features,feeFeatures,schema,locks,assertUnlocked,adminFeature,memberFeature,roleFeature,lockedError,checkSchoolRecordChange,install};
