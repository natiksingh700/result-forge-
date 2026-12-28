'use strict';
const fs=require('node:fs'),path=require('node:path'),os=require('node:os'),crypto=require('node:crypto'),{execFile}=require('node:child_process'),{promisify}=require('node:util'),access=require('./platform-access');
const run=promisify(execFile);
const brandFingerprintSQL=(b='b')=>`md5(jsonb_build_array(${b}.display_name,${b}.logo,${b}.primary_color,${b}.accent_color)::text)`;
const schema=`
CREATE TABLE IF NOT EXISTS rf_school_apk_builds (
 user_email text PRIMARY KEY, school_id integer NOT NULL, status text NOT NULL DEFAULT 'idle',
 job_id uuid, sealed_key text, apk bytea, sha256 text, version_code integer NOT NULL DEFAULT 0,
 version_name text, package_id text, error text, updated_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE rf_school_apk_builds ADD COLUMN IF NOT EXISTS native_revision text;
ALTER TABLE rf_school_apk_builds ADD COLUMN IF NOT EXISTS branding_revision text;
-- Existing native-fingerprinted releases were published only if the saved
-- branding timestamp still matched. Backfill unchanged released branding.
UPDATE rf_school_apk_builds a SET branding_revision=${brandFingerprintSQL('b')}
 FROM rf_school_branding b WHERE a.user_email=b.user_email AND a.branding_revision IS NULL
 AND a.native_revision IS NOT NULL AND a.status='ready' AND a.apk IS NOT NULL AND b.updated_at<=a.updated_at;
ALTER TABLE rf_school_apk_builds ADD COLUMN IF NOT EXISTS auto_attempt_revision text;
ALTER TABLE rf_school_apk_builds ADD COLUMN IF NOT EXISTS auto_attempts integer NOT NULL DEFAULT 0;
CREATE TABLE IF NOT EXISTS rf_apk_build_reservation(
 singleton boolean PRIMARY KEY DEFAULT true CHECK(singleton),job_id uuid,lease_until timestamptz
);
`;
const fail=(message,status=400)=>Object.assign(Error(message),{status});
const sdk=()=>process.env.RF_APK_SDK_DIR||path.join(__dirname,'android','.builder-sdk');
function master(){const v=process.env.RF_APK_SIGNING_MASTER_KEY||'';if(!/^[a-f0-9]{64}$/.test(v))throw fail('Android signing service is not configured.',503);return Buffer.from(v,'hex');}
function ready(){try{master();const root=sdk();return (process.env.RF_DISPOSABLE==='yes'||fs.existsSync(path.join(root,'ready')))&&['tools/android-15/aapt2','tools/android-15/apksigner','platform/android-35/android.jar','ecj.jar'].every(x=>fs.existsSync(path.join(root,x)));}catch{return false;}}
function seal(email,id,value){const iv=crypto.randomBytes(12),c=crypto.createCipheriv('aes-256-gcm',master(),iv);c.setAAD(Buffer.from(email+':'+id));return Buffer.concat([iv,c.update(JSON.stringify(value)),c.final(),c.getAuthTag()]).toString('base64');}
function open(email,id,value){const b=Buffer.from(value,'base64'),d=crypto.createDecipheriv('aes-256-gcm',master(),b.subarray(0,12));d.setAAD(Buffer.from(email+':'+id));d.setAuthTag(b.subarray(-16));return JSON.parse(Buffer.concat([d.update(b.subarray(12,-16)),d.final()]));}
const hash=b=>crypto.createHash('sha256').update(b).digest('hex');
// Rebuild only when the native shell or its build inputs change, not on every
// website deployment. Paths and bytes are hashed in a deterministic order.
function nativeRevision(root=path.join(__dirname,'android')){
 const digest=crypto.createHash('sha256');
 function add(rel){const full=path.join(root,rel),stat=fs.statSync(full);if(stat.isDirectory()){for(const n of fs.readdirSync(full).sort())add(path.join(rel,n));}else{digest.update(rel);digest.update('\0');// Branded builds overwrite these three generic manifest values. Normalize
 // them to the historical template so a generic-only rebrand does not
 // force a new APK for every school. All native behavior remains hashed.
 const bytes=fs.readFileSync(full);digest.update(rel==='AndroidManifest.xml'?bytes.toString().replace(/android:versionCode="\d+"/,'android:versionCode="1"').replace(/android:versionName="[\d.]+"/,'android:versionName="1.0.0"').replace(/android:label="[^"]+"/,'android:label="ResultForge"'):bytes);digest.update('\0');}}
 for(const rel of ['AndroidManifest.xml','build-apk.sh','build-branded-apk.sh','res','src'])add(rel);
 return digest.digest('hex');
}
const revision=nativeRevision();
const autoWorkers=new WeakMap();
const minEnv=(work,pass)=>{const root=sdk(),java=path.join(root,'java','bin');return {PATH:(fs.existsSync(java)?java+':':'')+(process.env.PATH||'/usr/bin:/bin'),HOME:work,TMPDIR:work,LANG:'C.UTF-8',JAVA_TOOL_OPTIONS:'-Xmx160m -XX:ActiveProcessorCount=1',RF_ANDROID_KEY_PASS:pass,RF_ANDROID_KEYSTORE:path.join(work,'key.p12'),ANDROID_BUILD_TOOLS:path.join(root,'tools/android-15'),ANDROID_PLATFORM_JAR:path.join(root,'platform/android-35/android.jar'),ECJ_JAR:path.join(root,'ecj.jar')};};
const opts=(work,env)=>({cwd:work,env,timeout:240000,maxBuffer:1024*1024,killSignal:'SIGKILL'});
async function build(c,brand,job){
 let work;const email=brand.user_email,id=Number(brand.school_id);
 try{
  work=fs.mkdtempSync(path.join(os.tmpdir(),'rf-school-apk-'));fs.chmodSync(work,0o700);
  const keypath=path.join(work,'key.p12');
  let row=(await c.query('SELECT sealed_key,version_code,apk IS NOT NULL AS has_apk FROM rf_school_apk_builds WHERE user_email=$1 AND job_id=$2',[email,job])).rows[0];
  if(!row)throw fail('School account changed.');
  let credentials;
  if(row.sealed_key)credentials=open(email,id,row.sealed_key);
  else{
   // Never replace an existing published app's signing identity.
   const existing=require('./white-label').release(brand);
   if(existing||row.has_apk)throw fail('Existing published app needs its original signing key before rebuilding.');
   const pass=crypto.randomBytes(32).toString('hex'),env=minEnv(work,pass);
   await run('keytool',['-genkeypair','-keystore',keypath,'-storetype','PKCS12','-storepass:env','RF_ANDROID_KEY_PASS','-keypass:env','RF_ANDROID_KEY_PASS','-alias','resultforge','-keyalg','RSA','-keysize','2048','-validity','10000','-dname','CN=ResultForge School '+id],opts(work,env));
   credentials={pass,keystore:fs.readFileSync(keypath).toString('base64')};
   // Persist the key before publishing anything, so later updates retain identity.
   const saved=await c.query('UPDATE rf_school_apk_builds SET sealed_key=$3 WHERE user_email=$1 AND job_id=$2 AND sealed_key IS NULL',[email,job,seal(email,id,credentials)]);
   if(!saved.rowCount)throw fail('School signing state changed. Try again.');
  }
  fs.writeFileSync(keypath,Buffer.from(credentials.keystore,'base64'),{mode:0o600});const env=minEnv(work,credentials.pass);
  const template=path.join(__dirname,'android');
  for(const name of ['AndroidManifest.xml','build-apk.sh','build-branded-apk.sh','res','src'])fs.cpSync(path.join(template,name),path.join(work,name),{recursive:true});
  const code=Number(row.version_code||0)+1,version='1.0.'+(code-1),manifest=path.join(work,'AndroidManifest.xml');
  fs.writeFileSync(manifest,fs.readFileSync(manifest,'utf8').replace(/android:versionCode="\d+"/,'android:versionCode="'+code+'"').replace(/android:versionName="[\d.]+"/,'android:versionName="'+version+'"'));
  const cfg={name:brand.display_name,slug:brand.slug,packageId:'com.resultforge.school.s'+id,homeUrl:'https://result-forge.onrender.com/school/'+brand.slug+'/',primaryColor:brand.primary_color,accentColor:brand.accent_color,...(brand.logo?{logo:brand.logo}:{})};
  const config=path.join(work,'branding.json');fs.writeFileSync(config,JSON.stringify(cfg),{mode:0o600});
  await run('bash',['build-branded-apk.sh',config],opts(work,env));
  const artifact=path.join(work,'releases','branded',brand.slug+'.apk'),bytes=fs.readFileSync(artifact);
  if(bytes.length<1000||bytes.length>2*1024*1024)throw fail('Generated app size is invalid.');
  // Check the school data and enabled state again. A concurrent edit or deletion
  // must not publish an outdated installer or resurrect a deleted account.
  const result=await c.query(`UPDATE rf_school_apk_builds a SET status='ready',apk=$4,sha256=$5,version_code=$6,version_name=$7,package_id=$8,native_revision=$10,branding_revision=$11,error=NULL,updated_at=now()
   WHERE a.user_email=$1 AND a.job_id=$2 AND a.school_id=$3 AND EXISTS(SELECT 1 FROM rf_apk_build_reservation z WHERE z.singleton AND z.job_id=$2 AND z.lease_until>now()) AND EXISTS(SELECT 1 FROM rf_school_branding b JOIN users u ON lower(u.email)=b.user_email WHERE b.user_email=a.user_email AND u.id=a.school_id AND b.enabled AND b.updated_at=$9::timestamptz)`,
   [email,job,id,bytes,hash(bytes),code,version,cfg.packageId,brand.brand_revision,revision,brand.app_brand_revision]);
  if(!result.rowCount)throw fail('School branding changed during the build. Save and generate again.');
 }catch(e){const message=e.status?e.message:'Android build failed. Please try again after the builder is ready.';console.error('School APK build failed:',e.status?message:(e.code||'BUILD_FAILED'));try{await c.query("UPDATE rf_school_apk_builds SET status='failed',error=$3,updated_at=now() WHERE user_email=$1 AND job_id=$2",[email,job,message]);}catch{}}
 finally{try{if(work)fs.rmSync(work,{recursive:true,force:true});}finally{try{await c.query('UPDATE rf_apk_build_reservation SET job_id=NULL,lease_until=NULL WHERE singleton AND job_id=$1',[job]);}catch{}}}
}
async function start(pool,body,{automatic=false}={}){
 if(!ready())throw fail('Android build tools are not ready. Please try later.',503);
 const c=await pool.connect();let brand,job;
 try{
  await c.query('BEGIN');
  // Neon pooled connections do not guarantee a dedicated backend between
  // transactions. Serialize the short reservation transaction, then rely on
  // the durable job row (rather than a session-level advisory lock held while
  // Java runs). A crashed worker's reservation expires after ten minutes;
  // compiler/keytool timeouts are bounded below this lease.
  const locked=(await c.query("SELECT pg_try_advisory_xact_lock(hashtext('rf:apk-build')) AS ok")).rows[0].ok;
  if(!locked)throw fail('Another school app is building. Please wait for it to finish.',409);
  const busy=(await c.query("SELECT 1 FROM rf_school_apk_builds WHERE status='building' AND updated_at>=now()-interval '10 minutes' LIMIT 1")).rowCount;
  if(busy)throw fail('Another school app is building. Please wait for it to finish.',409);
  const email=await access.target(c,body?.email,body?.schoolId);
  brand=(await c.query(`SELECT b.*,b.updated_at::text AS brand_revision,${brandFingerprintSQL('b')} AS app_brand_revision,u.id AS school_id FROM rf_school_branding b JOIN users u ON lower(u.email)=b.user_email WHERE b.user_email=$1 AND b.enabled`,[email])).rows[0];
  if(!brand)throw fail('Enable and save the school branding first.');
  const previous=(await c.query('SELECT sealed_key,apk IS NOT NULL AS has_apk,native_revision,branding_revision,auto_attempt_revision,auto_attempts FROM rf_school_apk_builds WHERE user_email=$1',[email])).rows[0];
  const targetRevision=revision+':'+brand.app_brand_revision;
  if(automatic){
   await access.assertActive(c,email);
   if(!previous?.has_apk||!previous?.sealed_key||(previous.native_revision===revision&&previous.branding_revision===brand.app_brand_revision)||
     (previous.auto_attempt_revision===targetRevision&&previous.auto_attempts>=2))throw fail('No automatic native update needed.',409);
  }
  if((require('./white-label').release(brand)||previous?.has_apk)&&!previous?.sealed_key)throw fail('The published app needs its original signing key before rebuilding.',409);
  job=crypto.randomUUID();
  // Keep the global reservation independent from the school's row, so a
  // concurrent school deletion cannot accidentally release a running job.
  const lease=await c.query(`INSERT INTO rf_apk_build_reservation(singleton,job_id,lease_until) VALUES(true,$1,now()+interval '10 minutes')
   ON CONFLICT(singleton) DO UPDATE SET job_id=excluded.job_id,lease_until=excluded.lease_until
   WHERE rf_apk_build_reservation.job_id IS NULL OR rf_apk_build_reservation.lease_until<now()`,[job]);
  if(!lease.rowCount)throw fail('Another school app is building. Please wait for it to finish.',409);
  const reserved=await c.query(`INSERT INTO rf_school_apk_builds(user_email,school_id,status,job_id) VALUES($1,$2,'building',$3)
   ON CONFLICT(user_email) DO UPDATE SET status='building',job_id=excluded.job_id,error=NULL,updated_at=now() WHERE rf_school_apk_builds.school_id=excluded.school_id`,[email,brand.school_id,job]);
  if(!reserved.rowCount)throw fail('School account changed. Refresh the school list.',409);
  if(automatic)await c.query(`UPDATE rf_school_apk_builds SET auto_attempts=CASE WHEN auto_attempt_revision=$3 THEN auto_attempts+1 ELSE 1 END,auto_attempt_revision=$3 WHERE user_email=$1 AND job_id=$2`,[email,job,targetRevision]);
  await c.query('COMMIT');
 }catch(e){try{await c.query('ROLLBACK');}catch{}throw e;}
 finally{c.release();}
 setImmediate(()=>{build(pool,brand,job).catch(()=>{}).finally(()=>autoWorkers.get(pool)?.kick(1000));});
 return {ok:true,status:'building',jobId:job};
}
// Only previously signed, published school apps are eligible. Always use
// the existing encrypted signing key, same immutable package and build lease.
async function nextNativeUpdate(pool){
 return (await pool.query(`SELECT a.user_email AS email,a.school_id AS "schoolId" FROM rf_school_apk_builds a
  JOIN rf_school_branding b ON b.user_email=a.user_email AND b.enabled
  JOIN users u ON lower(u.email)=a.user_email AND u.id=a.school_id
  LEFT JOIN rf_school_access_policy p ON p.user_email=a.user_email
  WHERE a.apk IS NOT NULL AND a.sealed_key IS NOT NULL AND (a.native_revision IS DISTINCT FROM $1 OR a.branding_revision IS DISTINCT FROM ${brandFingerprintSQL('b')})
   AND (a.auto_attempt_revision IS DISTINCT FROM ($1||':'||${brandFingerprintSQL('b')}) OR a.auto_attempts<2)
   AND NOT coalesce(p.suspended,false) AND (p.expires_on IS NULL OR p.expires_on >= (now() AT TIME ZONE 'Asia/Kolkata')::date)
   AND (a.status<>'building' OR a.updated_at<now()-interval '10 minutes')
  ORDER BY a.updated_at,a.school_id LIMIT 1`,[revision])).rows[0];
}
function startAutoUpdater(pool,{retryMs=30000,maxRetries=22}={}){
 if(autoWorkers.has(pool))return autoWorkers.get(pool);
 let timer=null,running=false,retries=0,stopped=false;
 const worker={kick(delay=0){if(stopped||timer)return;timer=setTimeout(pump,delay);timer.unref?.();},stop(){stopped=true;clearTimeout(timer);timer=null;autoWorkers.delete(pool);}};
 async function pump(){
  timer=null;if(stopped||running)return;if(!ready())return;
  running=true;
  try{
   const candidate=await nextNativeUpdate(pool);
   if(!candidate){
    // A deployment can replace a worker mid-build. Wait for the old lease
    // to clear only while an outdated, previously published app is building.
    const blocked=(await pool.query(`SELECT 1 FROM rf_school_apk_builds a JOIN rf_school_branding b ON b.user_email=a.user_email AND b.enabled WHERE a.status='building' AND a.apk IS NOT NULL AND (a.native_revision IS DISTINCT FROM $1 OR a.branding_revision IS DISTINCT FROM ${brandFingerprintSQL('b')}) LIMIT 1`,[revision])).rowCount;
    if(blocked&&retries++<maxRetries)worker.kick(retryMs);else retries=0;
    return;
   }
   await start(pool,candidate,{automatic:true});retries=0;
  }catch(e){if(retries++<maxRetries)worker.kick(retryMs);else console.error('Automatic Android update deferred:',e.status||e.code||'BUILD_FAILED');}
  finally{running=false;}
 }
 autoWorkers.set(pool,worker);worker.kick();return worker;
}
const metadataSQL=(alias='b')=>`(SELECT jsonb_build_object('status',CASE WHEN a.status='building' AND a.updated_at<now()-interval '10 minutes' THEN 'failed' ELSE a.status END,'error',CASE WHEN a.status='building' AND a.updated_at<now()-interval '10 minutes' THEN 'Previous build interrupted. Generate again.' ELSE a.error END,'school_id',a.school_id,'version',a.version_name,'sha256',a.sha256,'has_apk',a.apk IS NOT NULL,'can_auto_update',a.sealed_key IS NOT NULL,'native_revision',a.native_revision,'branding_revision',a.branding_revision,'target_branding_revision',${brandFingerprintSQL(alias)},'auto_attempt_revision',a.auto_attempt_revision,'auto_attempts',a.auto_attempts) FROM rf_school_apk_builds a WHERE a.user_email=${alias}.user_email)`;
function updateStatus(generated){
 const outdated=!!(generated?.has_apk&&(generated.native_revision!==revision||generated.branding_revision!==generated.target_branding_revision));
 const target=revision+':'+generated?.target_branding_revision;
 const pending=!!(outdated&&generated.can_auto_update&&ready()&&
  (generated.auto_attempt_revision!==target||generated.auto_attempts<2||generated.status==='building'));
 return {outdated,pending};
}
module.exports={schema,ready,start,seal,metadataSQL,hash,nativeRevision,revision,nextNativeUpdate,startAutoUpdater,updateStatus};
