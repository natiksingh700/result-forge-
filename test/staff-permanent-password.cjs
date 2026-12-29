'use strict';
const assert=require('node:assert/strict'),{randomUUID,createHash}=require('node:crypto'),bcrypt=require('bcrypt'),{Pool}=require('pg'),{chromium}=require('playwright-core');
assert.equal(process.env.RF_DISPOSABLE,'yes');assert.equal(new URL(process.env.DATABASE_URL).hostname,'127.0.0.1');
const origin='http://127.0.0.1:'+(process.env.PORT||5091)+'/',base=origin+'api/';
async function call(p,method='GET',body,token='',status=200,prefix=''){const r=await fetch(origin+prefix+'api/'+p,{method,headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},body:body===undefined?undefined:JSON.stringify(body)});const j=await r.json();assert.equal(r.status,status,p+' '+JSON.stringify(j));return j;}
async function school(n){const email=randomUUID()+'@example.invalid',pass=randomUUID();await call('auth/signup','POST',{email,pass,inviteCode:process.env.SIGNUP_CODE});const{token}=await call('auth/login','POST',{email,pass}),api=(p,m,b,s)=>call(p,m,b,token,s),staff=[];for(let i=0;i<n;i++)staff.push(await api('staff-attendance/staff','POST',{name:'Permanent Staff '+i,role:'Driver',code:'D'+i}));return {email,pass,token,api,staff,credential:(s,action)=>api('portal-admin/credential','POST',{role:'staff',memberId:s.id,action})};}
(async()=>{
 const a=await school(8),b=await school(1),[legacyPrivate,legacyRandom,legacySession,disabled,archived,ready,bulkLegacy,missing]=a.staff,db=new Pool({connectionString:process.env.DATABASE_URL,ssl:{rejectUnauthorized:false}});let browser;
 const login=(s,password=s.roll_number,status=200,prefix='')=>call('portal/login','POST',{role:'staff',rollNumber:s.roll_number,password},'',status,prefix);
 const row=async s=>(await db.query("SELECT password_hash,temporary_password,must_change FROM portal_credentials WHERE role='staff' AND member_id=$1",[s.id])).rows[0];
 try{
  // A legacy private hash and a legacy must-change random hash are treated as
  // stale even before admin bulk synchronization. Keep their actual data until login.
  const old='LegacyPrivatePassword123!',oldRandom='LegacyRandomStaff123!';
  await db.query("UPDATE portal_credentials SET password_hash=$1,must_change=false WHERE role='staff' AND member_id=$2",[await bcrypt.hash(old,10),legacyPrivate.id]);
  await db.query("UPDATE portal_credentials SET password_hash=$1,must_change=true,temporary_password='legacy-sealed-value' WHERE role='staff' AND member_id=$2",[await bcrypt.hash(oldRandom,10),legacyRandom.id]);
  const savedPrivate=await row(legacyPrivate);await a.api('portal-admin');assert.deepEqual(await row(legacyPrivate),savedPrivate);
  await login(legacyPrivate,old,401);await login(legacyRandom,oldRandom,401);
  const oldLogin=await login(legacySession);assert.equal(oldLogin.mustChange,false);
  // Simulate an already authenticated device from the previous release.
  await db.query("UPDATE portal_credentials SET must_change=true,temporary_password='legacy-sealed-value' WHERE role='staff' AND member_id=$1",[legacySession.id]);
  await call('portal/dashboard','GET',undefined,oldLogin.token);assert.equal((await row(legacySession)).must_change,false);
  await a.credential(disabled,'disable');await a.api('staff-attendance/staff/'+archived.id,'PATCH',{archived:true});
  await login(disabled,disabled.roll_number,401);await login(archived,archived.roll_number,401);
  await db.query("DELETE FROM portal_credentials WHERE role='staff' AND member_id=$1",[missing.id]);await login(missing,missing.roll_number,401);
  await a.api('portal-admin/credential','POST',{role:'staff',memberId:b.staff[0].id,action:'reveal'},404);
  await login(legacyPrivate,b.staff[0].roll_number,401);
  await db.query("INSERT INTO rf_school_branding(user_email,enabled,slug,display_name,primary_color,accent_color) VALUES($1,true,'permanent-alpha','Permanent A','#164080','#146666'),($2,true,'permanent-beta','Permanent B','#164080','#146666')",[a.email,b.email]);
  await login(b.staff[0],b.staff[0].roll_number,401,'school/permanent-alpha/');
  // Two real staff user interfaces accept original roll-number credentials
  // directly, including both kinds of old stored passwords.
  browser=await chromium.launch({executablePath:process.env.CHROME,args:[...(await import('@sparticuz/chromium')).default.args,'--no-sandbox']});
  for(const [mobile,staff] of [[false,legacyPrivate],[true,legacyRandom]]){
   const ctx=await browser.newContext(mobile?{viewport:{width:390,height:844},userAgent:'Mozilla/5.0 (Linux; Android 15) AppleWebKit/537.36 Chrome/131.0 Mobile Safari/537.36 ResultForgeAndroid/1.0.2'}:{viewport:{width:1366,height:900}});
   await ctx.route('**/*',r=>r.request().url().startsWith(origin)?r.continue():r.abort());const p=await ctx.newPage(),errors=[];p.on('pageerror',e=>errors.push(e.message));p.setDefaultTimeout(20000);
   await p.goto(origin+'school/permanent-alpha/role-portal.html?role=staff');await p.fill('#rpRollNumber',staff.roll_number);await p.fill('#rpPassword',staff.roll_number);await p.click('#rpLoginForm button[type=submit]');await p.waitForSelector(mobile?'#rpAppNav':'#rpDashboard');assert.equal(await p.locator('#rpChange,#rpChangePassword,#rpChangeForm').count(),0);
   if(mobile){await p.click('#rpAppNav [data-view=account]');assert(await p.locator('#rpAccountCard').isVisible());}
   const token=await p.evaluate(()=>sessionStorage.getItem('rfMemberSession:staff'));assert(token);await call('portal/password','POST',{password:'CannotBeChanged123!'},token,403);await call('portal/dashboard','GET',undefined,token);
   const stored=await row(staff);assert(await bcrypt.compare(staff.roll_number,stored.password_hash));assert.equal(stored.must_change,false);assert.equal(stored.temporary_password,null);
   const view=await a.credential(staff,'reveal');assert.equal(view.password,staff.roll_number);assert.equal(view.passwordIsRollNumber,true);await call('portal/dashboard','GET',undefined,token); // viewing never signs out
   await p.reload();await p.waitForSelector(mobile?'#rpAppNav':'#rpDashboard');assert.equal(await p.locator('#rpChangeForm').count(),0);
   assert.deepEqual(errors,[]);await ctx.close();
   console.log('PASS '+(mobile?'Android':'Desktop')+' branded staff direct roll login despite legacy hash, no change form, forbidden password API, view same roll repeatedly, retained device session');
  }
  // Explicit bulk keeps correct roll hashes and converts remaining old hashes.
  await db.query("UPDATE portal_credentials SET password_hash=$1,must_change=true WHERE role='staff' AND member_id=$2",[await bcrypt.hash('AnotherOldPrivate123!',10),bulkLegacy.id]);
  const beforeReady=await row(ready),otherBefore=await row(b.staff[0]);
  const batch=await a.api('portal-admin/staff-passwords/bulk','POST',{after:'',expectedSchool:a.email});assert.equal(batch.processed,7);assert.equal(batch.reset,1);assert.equal(batch.disabled,1);assert.equal(batch.pending+batch.reset+batch.generated+batch.disabled,7);
  assert.deepEqual(await row(ready),beforeReady);assert.deepEqual(await row(b.staff[0]),otherBefore);assert.equal(await row(disabled),undefined);assert.equal(await row(archived),undefined);assert(await bcrypt.compare(bulkLegacy.roll_number,(await row(bulkLegacy)).password_hash));
  const second=await a.api('portal-admin/staff-passwords/bulk','POST',{after:'',expectedSchool:a.email});assert.equal(second.generated+second.reset,0);
  const active=await login(ready),reset=await a.credential(ready,'reset');assert.equal(reset.password,ready.roll_number);await call('portal/dashboard','GET',undefined,active.token,401);const afterReset=await login(ready);assert.equal(afterReset.mustChange,false);
  await db.query("INSERT INTO rf_school_feature_locks(user_email,feature) VALUES($1,'staff_portal')",[a.email]);await login(ready,ready.roll_number,423);await a.api('portal-admin/staff-passwords/bulk','POST',{after:'',expectedSchool:a.email},423);
  // Student behavior and school Admin auth remain separate.
  const id=randomUUID();await b.api('students','POST',{students:[{id,studentName:'Permanent QA Pupil',fatherName:'QA Father',classSection:'5TH'}]});
  const pupil=await b.api('portal-admin/credential','POST',{role:'student',memberId:id,action:'issue'});const student=await call('portal/login','POST',{role:'student',studentName:'Permanent QA Pupil',fatherName:'QA Father',password:pupil.password});assert.equal(student.mustChange,false);await call('portal/password','POST',{password:'StudentChangeDenied123!'},student.token,403);await call('portal/dashboard','GET',undefined,student.token);await b.api('portal-admin');
  console.log('PASS disabled/archive/missing and branded isolation, legacy sessions, bulk canonical hash/no duplicate, explicit reset revokes, role locks, student/admin unchanged');
 }finally{if(browser)await browser.close();await db.end();}
})().catch(e=>{console.error(e);process.exitCode=1;});
