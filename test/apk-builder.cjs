'use strict';
const assert=require('node:assert/strict'),{randomUUID,createHash}=require('node:crypto'),fs=require('node:fs'),path=require('node:path'),{execFileSync}=require('node:child_process'),{Pool}=require('pg');
assert.equal(process.env.RF_DISPOSABLE,'yes');const base='http://127.0.0.1:'+(process.env.PORT||5091),owner=process.env.RF_PLATFORM_OWNER_EMAIL,password='OwnerTest-password-very-secure!';let cookie='';
async function req(p,m='GET',b,t='',status=200,own=false){const r=await fetch(base+p,{method:m,headers:{'Content-Type':'application/json',Authorization:'Bearer '+t,...(own?{Cookie:cookie}:{})},body:b===undefined?undefined:JSON.stringify(b)});const j=await r.json();assert.equal(r.status,status,p+' '+JSON.stringify(j));if(own&&r.headers.get('set-cookie'))cookie=r.headers.get('set-cookie').match(/rf_platform_session=[^;,]+/)[0];return j;}
const control=(p,m='GET',b,status=200)=>req('/api/platform-control/'+p,m,b,'',status,true);
(async()=>{
 assert((await req('/api/app-builder-ready')).ready);
 if((await control('status')).setupRequired)await control('setup','POST',{email:owner,password,code:process.env.RF_TEST_SETUP_CODE});else await control('login','POST',{email:owner,password});
 const email=randomUUID()+'@example.invalid',pass=randomUUID();await req('/api/auth/signup','POST',{email,pass,inviteCode:process.env.SIGNUP_CODE});const {token}=await req('/api/auth/login','POST',{email,pass});
 let school=(await control('schools')).schools.find(x=>x.email===email);const schoolId=school.id,slug='auto-apk-test-'+schoolId,body={email,schoolId,enabled:true,slug,displayName:'Test Auto School',primaryColor:'#15365f',accentColor:'#235fe2'};
 await control('branding','PUT',body);
 await req('/api/platform-control/build-apk','POST',{email,schoolId},token,401);
 await control('build-apk','POST',{email,schoolId:schoolId+1},409);
 const poll=async()=>{for(let i=0;i<100;i++){const s=(await control('schools')).schools.find(x=>x.id===schoolId);if(s.branding.generated_apk?.status==='ready')return s.branding;if(s.branding.generated_apk?.status==='failed')throw Error(s.branding.generated_apk.error);await new Promise(r=>setTimeout(r,1000));}throw Error('Build did not finish');};
 const download=async filename=>{const r=await fetch(base+'/school/'+slug+'/download/android.apk');assert.equal(r.status,200);const bytes=Buffer.from(await r.arrayBuffer());assert.equal(r.headers.get('content-type'),'application/vnd.android.package-archive');fs.writeFileSync(filename,bytes);const sdk=process.env.RF_APK_SDK_DIR,cert=execFileSync(path.join(sdk,'tools/android-15/apksigner'),['verify','--print-certs',filename],{encoding:'utf8'}).match(/certificate SHA-256 digest: ([a-f0-9]+)/)[1];const badging=execFileSync(path.join(sdk,'tools/android-15/aapt2'),['dump','badging',filename],{encoding:'utf8'});assert(badging.includes('com.resultforge.school.s'+schoolId));
 const dir=fs.mkdtempSync('/tmp/rf-capture-check-');try{const dex=path.join(dir,'classes.dex');fs.writeFileSync(dex,execFileSync('unzip',['-p',filename,'classes.dex']));const dump=execFileSync(path.join(sdk,'tools/android-15/dexdump'),['-d',dex],{encoding:'utf8',maxBuffer:8*1024*1024});assert(/const(?:\/16|\/high16)?[^\n]*#int 8192[^\n]*\n(?:[^\n]*\n){0,3}[^\n]*Landroid\/view\/Window;\.addFlags/.test(dump),'compiled school activity must set FLAG_SECURE');}finally{fs.rmSync(dir,{recursive:true,force:true});}return {cert,badging};};
 await control('build-apk','POST',{email,schoolId},202);await control('build-apk','POST',{email,schoolId},409);let b=await poll();assert(b.apk_ready&&b.apk_hosted);assert.equal(b.generated_apk.version,'1.0.0');
 const one=await download('/tmp/qa-auto-school-first.apk');assert(one.badging.includes("application-label:'Test Auto School'"));assert(one.badging.includes("versionCode='1'"));
 await control('branding','PUT',{...body,displayName:'Test Auto Academy'});await control('build-apk','POST',{email,schoolId},202);b=await poll();const two=await download('/tmp/qa-auto-school-second.apk');assert.equal(two.cert,one.cert);assert(two.badging.includes("application-label:'Test Auto Academy'"));assert(two.badging.includes("versionCode='2'"));assert.equal(b.generated_apk.version,'1.0.1');
 if(process.env.CHROME){const {chromium}=require('playwright-core'),browser=await chromium.launch({executablePath:process.env.CHROME,args:[...(await import('@sparticuz/chromium')).default.args,'--no-sandbox']});try{const ctx=await browser.newContext({viewport:{width:390,height:844},userAgent:'Mozilla/5.0 Chrome/131.0 Mobile Safari/537.36'});await ctx.route('**/*',r=>r.request().url().startsWith(base)?r.continue():r.abort());const p=await ctx.newPage();await p.goto(base+'/');await p.fill('#loginEmail',owner);await p.fill('#loginPassword',password);await p.click('#loginForm button[type=submit]');await p.waitForURL('**/platform-control');await p.click('[data-section=schools]');await p.fill('#search',email);await p.locator('#schools button').click();await p.click('[data-detail=branding]');await p.waitForSelector('#brandBuildAPK:enabled');await p.fill('#brandName','Test Auto Combined');p.once('dialog',d=>d.accept());await p.click('#saveAndBuildAPK');await p.waitForFunction(()=>document.querySelector('#brandAPKStatus').textContent.includes('1.0.2'),{},{timeout:150000});assert.equal(await p.locator('#brandAPKLink').getAttribute('href'),base+'/school/'+slug+'/download/android.apk');const three=await download('/tmp/qa-auto-school-ui.apk');assert.equal(three.cert,one.cert);assert(three.badging.includes("application-label:'Test Auto Combined'"));console.log('PASS phone Super Admin Generate APK button, live progress and automatically activated download link');}finally{await browser.close();}}
 assert((await fetch(base+'/school/'+slug+'/')).status===200);const db=new Pool({connectionString:process.env.DATABASE_URL,ssl:false}),builder=require('../apk-builder');let worker;
 try{
  const r=(await db.query('SELECT sealed_key,apk,sha256,version_code,native_revision FROM rf_school_apk_builds WHERE user_email=$1',[email])).rows[0];assert(r.sealed_key&&!r.sealed_key.includes('keystore'));assert.equal(createHash('sha256').update(r.apk).digest('hex'),r.sha256);assert.equal(r.native_revision,builder.revision);
  assert.equal(await builder.nextNativeUpdate(db),undefined,'web-only release must not rebuild native app');
  // Simulate a school whose already published APK predates the native change.
  await db.query("UPDATE rf_school_apk_builds SET native_revision=NULL WHERE user_email=$1",[email]);
  await db.query('INSERT INTO rf_school_access_policy(user_email,suspended) VALUES($1,true) ON CONFLICT(user_email) DO UPDATE SET suspended=true',[email]);
  assert.equal(await builder.nextNativeUpdate(db),undefined,'suspended school should not build automatically');
  await db.query('UPDATE rf_school_access_policy SET suspended=false WHERE user_email=$1',[email]);
  assert.equal((await builder.nextNativeUpdate(db)).email,email);
  const beforeVersion=await req('/school/'+slug+'/api/app-version');assert.equal(beforeVersion.nativeUpdatePending,true);
  worker=builder.startAutoUpdater(db,{retryMs:500,maxRetries:10});
  let next;
  for(let i=0;i<150;i++){next=(await db.query('SELECT version_code,native_revision,status,auto_attempts,sealed_key FROM rf_school_apk_builds WHERE user_email=$1',[email])).rows[0];if(next.version_code===r.version_code+1&&next.status==='ready')break;if(next.status==='failed')throw Error('Automatic test build failed');await new Promise(resolve=>setTimeout(resolve,1000));}
  assert.equal(next.version_code,r.version_code+1);assert.equal(next.native_revision,builder.revision);assert.equal(next.auto_attempts,1);assert.equal(next.sealed_key,r.sealed_key);
  const auto=await download('/tmp/qa-auto-native-upgrade.apk');assert.equal(auto.cert,one.cert);assert(auto.badging.includes('android.permission.ACCESS_FINE_LOCATION'));assert(auto.badging.includes('android.permission.ACCESS_COARSE_LOCATION'));
  const afterVersion=await req('/school/'+slug+'/api/app-version');assert.equal(afterVersion.nativeUpdatePending,false);assert.equal(afterVersion.apkVersion,'1.0.'+r.version_code);
  assert.equal(await builder.nextNativeUpdate(db),undefined,'same native revision does not create another APK');
  console.log('PASS automatic native rebuild: stable signing identity, same package, new version, location permissions, no web-only rebuild, suspended school skipped');
  // Publish a second school app, then modify only the first school's native
  // label and logo. A branding-only change must not rebuild the other school.
  const secondEmail=randomUUID()+'@example.invalid';await req('/api/auth/signup','POST',{email:secondEmail,pass:randomUUID(),inviteCode:process.env.SIGNUP_CODE});
  const secondId=(await control('schools')).schools.find(x=>x.email===secondEmail).id;
  await control('branding','PUT',{email:secondEmail,schoolId:secondId,enabled:true,slug:'brand-other-'+secondId,displayName:'Unchanged Academy',primaryColor:'#15365f',accentColor:'#235fe2'});
  await control('build-apk','POST',{email:secondEmail,schoolId:secondId},202);
  let second;
  for(let i=0;i<150;i++){second=(await db.query('SELECT version_code,status,sha256 FROM rf_school_apk_builds WHERE user_email=$1',[secondEmail])).rows[0];if(second?.status==='ready')break;if(second?.status==='failed')throw Error('Second school build failed');await new Promise(resolve=>setTimeout(resolve,1000));}
  assert.equal(second.version_code,1);assert.equal(await builder.nextNativeUpdate(db),undefined);
  const logo='data:image/jpeg;base64,'+require('jpeg-js').encode({width:24,height:24,data:Buffer.alloc(24*24*4,190)},80).data.toString('base64');
  const changed={...body,displayName:'Automatically Renamed Academy',logo};
  await control('branding','PUT',changed);
  assert.equal((await builder.nextNativeUpdate(db)).email,email);
  assert.equal((await req('/school/'+slug+'/api/app-version')).nativeUpdatePending,true);
  worker.kick();
  let renamed;
  for(let i=0;i<150;i++){renamed=(await db.query('SELECT version_code,status,branding_revision FROM rf_school_apk_builds WHERE user_email=$1',[email])).rows[0];if(renamed.version_code===next.version_code+1&&renamed.status==='ready')break;if(renamed.status==='failed')throw Error('Automatic branding build failed');await new Promise(resolve=>setTimeout(resolve,1000));}
  assert.equal(renamed.version_code,next.version_code+1);
  const updated=await download('/tmp/qa-auto-brand-upgrade.apk');assert.equal(updated.cert,one.cert);assert(updated.badging.includes("application-label:'Automatically Renamed Academy'"));
  const untouched=(await db.query('SELECT version_code,sha256 FROM rf_school_apk_builds WHERE user_email=$1',[secondEmail])).rows[0];assert.equal(untouched.version_code,1);assert.equal(untouched.sha256,second.sha256);
  await control('branding','PUT',{...changed,customDomain:'brand-unchanged.example.com'});assert.equal(await builder.nextNativeUpdate(db),undefined,'web-only domain update cannot unnecessarily rebuild APK');
  console.log('PASS branding name/logo changes upgrade only selected school, same certificate, second school unchanged; domain-only save no APK rebuild');
 }finally{worker?.stop();await db.end();}
 console.log('PASS actual APK build, owner authorization, one-build-at-a-time, package/label/version, same signing certificate on regeneration, automatic public download, encrypted persisted key and valid signature');
})().catch(e=>{console.error(e);process.exitCode=1;});
