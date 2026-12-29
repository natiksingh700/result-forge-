'use strict';
const assert=require('node:assert/strict'),{randomUUID,randomBytes,createHash,createCipheriv}=require('node:crypto'),bcrypt=require('bcrypt'),{Pool}=require('pg'),{chromium}=require('playwright-core');
assert.equal(process.env.RF_DISPOSABLE,'yes');
const origin='http://127.0.0.1:'+(process.env.PORT||5091)+'/',base=origin+'api/';
async function call(path,method='GET',body,token='',status=200){
 const res=await fetch(base+path,{method,headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},body:body===undefined?undefined:JSON.stringify(body)});
 const data=await res.json();assert.equal(res.status,status,path+' '+JSON.stringify(data));if(path.endsWith('passwords/bulk')&&status===200)assert.equal(res.headers.get('cache-control'),'no-store');return data;
}
async function school(n){
 const email=randomUUID()+'@example.invalid',pass=randomUUID();
 await call('auth/signup','POST',{email,pass,inviteCode:process.env.SIGNUP_CODE});
 const {token}=await call('auth/login','POST',{email,pass}),api=(p,m,b,s)=>call(p,m,b,token,s),staff=[];
 for(let i=0;i<n;i++)staff.push(await api('staff-attendance/staff','POST',{name:'QA Staff '+i,role:'Driver',code:'S'+i}));
 return {email,pass,token,api,staff,credential:(id,action)=>api('portal-admin/credential','POST',{role:'staff',memberId:id,action})};
}
(async()=>{
 const a=await school(25),b=await school(2);
 const [privateStaff,revealed,disabled,archived,pending,missing,legacy]=a.staff;
 const login=(s,password,status=200)=>call('portal/login','POST',{role:'staff',rollNumber:s.roll_number,password},'',status);
 const first=await a.credential(privateStaff.id,'reveal'),firstLogin=await login(privateStaff,first.password);
 assert.equal(firstLogin.mustChange,false);
 await call('portal/password','POST',{password:'StaffPrivatePassword123!'},firstLogin.token,403);
 await call('portal/dashboard','GET',undefined,firstLogin.token);
 const consumed=await a.credential(revealed.id,'reveal');assert.equal(consumed.password,revealed.roll_number);const disabledOld=await a.credential(disabled.id,'reveal');
 await a.credential(disabled.id,'disable');await a.api('staff-attendance/staff/'+archived.id,'PATCH',{archived:true});
 const other=await b.credential(b.staff[0].id,'reveal'),otherLogin=await login(b.staff[0],other.password);
 await call('portal/password','POST',{password:'IndependentPrivate123!'},otherLogin.token,403);
 const db=new Pool({connectionString:process.env.DATABASE_URL,ssl:{rejectUnauthorized:false}});
 let browser;
 try{
  const row=async id=>(await db.query("SELECT password_hash,temporary_password,must_change FROM portal_credentials WHERE role='staff' AND member_id=$1",[id])).rows[0];
  // Install authentic sealed legacy random temporary credentials in the
  // isolated DB. Merely reading the roster must not change them.
  const legacyPassword='LegacyStaffRandom123!',key=createHash('sha256').update('rf-portal-v1:'+process.env.AUTH_TOKEN_SECRET).digest();
  async function installLegacy(s,item,password){const iv=randomBytes(12),cipher=createCipheriv('aes-256-gcm',key,iv);cipher.setAAD(Buffer.from(s.email+'|staff|'+item.id));const encrypted=[iv,cipher.update(password,'utf8'),cipher.final(),cipher.getAuthTag()].map(b=>b.toString('base64url')).join('.');await db.query("UPDATE portal_credentials SET password_hash=$1,temporary_password=$2,must_change=true WHERE user_email=$3 AND role='staff' AND member_id=$4",[await bcrypt.hash(password,10),encrypted,s.email,item.id]);}
  await db.query("UPDATE portal_credentials SET password_hash=$1,temporary_password=NULL,must_change=false WHERE role='staff' AND member_id=$2",[await bcrypt.hash('StaffPrivatePassword123!',10),privateStaff.id]);
  await installLegacy(a,legacy,legacyPassword);const oldLegacy=await row(legacy.id);await a.api('portal-admin');assert.deepEqual(await row(legacy.id),oldLegacy);
  const oneLegacy='OtherLegacyStaff123!';await installLegacy(b,b.staff[1],oneLegacy);
  const individual=await b.credential(b.staff[1].id,'reveal');assert.equal(individual.password,b.staff[1].roll_number);assert.equal(individual.passwordIsRollNumber,true);await login(b.staff[1],oneLegacy,401);assert.equal((await login(b.staff[1],individual.password)).mustChange,false);
  const pendingBefore=await row(pending.id),privateBefore=await row(privateStaff.id),otherBefore=await row(b.staff[0].id);
  browser=await chromium.launch({executablePath:process.env.CHROME,args:[...(await import('@sparticuz/chromium')).default.args,'--no-sandbox']});
  for(const mobile of [false,true]){
   const ctx=await browser.newContext(mobile?{viewport:{width:390,height:844},userAgent:'Mozilla/5.0 (Linux; Android 15) AppleWebKit/537.36 Chrome/131.0 Mobile Safari/537.36 ResultForgeAndroid/1.0.2'}:{viewport:{width:1366,height:900}});
   await ctx.route('**/*',r=>r.request().url().startsWith(origin)?r.continue():r.abort());
   const page=await ctx.newPage(),errors=[];page.on('pageerror',e=>errors.push(e.message));
   await page.goto(origin);await page.fill('#loginEmail',a.email);await page.fill('#loginPassword',a.pass);await page.click('#loginForm button[type=submit]');
   if(mobile){await page.waitForSelector('#rfAppHub');await page.locator('.rf-app-update-secondary').click({timeout:2500}).catch(()=>{});await page.getByRole('button',{name:'More tools',exact:true}).click();await page.getByRole('button',{name:'School Admin account settings',exact:true}).click();}
   else{await page.waitForSelector('#newStudent');await page.click('#userProfileWidget');}
   await page.locator('#rfPortalAdmin summary').click();await page.waitForFunction(()=>rfStaffAccountCount.textContent==='24');
   assert(!await page.locator('#rfBulkStaffPasswords').isVisible());
   await page.click('#rfStaffAccountsTab');assert(await page.locator('#rfBulkStaffPasswords').isVisible());assert(!await page.locator('#rfBulkStudentPasswords').isVisible());
   await page.fill('#rfPortalAccountSearch','QA Staff 0');assert.equal(await page.locator('#rfPortalStaff .rf-portal-admin-row').count(),1);
   // Cancel leaves all credentials untouched. Bulk applies to all staff, not just search matches.
   page.once('dialog',async d=>{assert(d.message().includes('outside the current search')&&d.message().includes('sessions will be signed out'));await d.dismiss();});
   await page.click('#rfBulkStaffPasswords');
   assert(!await page.locator('#rfPortalDialog').isVisible());
   if(!mobile){
    assert.deepEqual(await row(privateStaff.id),privateBefore);
    // Missing legacy entry after page fetch simulates one account needing creation.
    await db.query("DELETE FROM portal_credentials WHERE role='staff' AND member_id=$1",[missing.id]);
   }
   page.once('dialog',d=>d.accept());
   await page.click('#rfBulkStaffPasswords');
   await page.waitForFunction(()=>document.querySelector('#rfPortalDialogBody').textContent.includes('Completed · 24 staff checked'),{},{timeout:60000});
   const summary=await page.locator('#rfPortalDialogBody').innerText();
   const expected=mobile?[0,0,23,1]:[1,2,20,1];
   for(const [i,label] of ['New passwords','Passwords reset','Already ready (unchanged)','Disabled logins skipped'].entries())assert(new RegExp(label.replace(/[()]/g,'\\$&')+'\\s+'+expected[i]).test(summary),summary);
   assert(summary.includes('View password'));
   await page.click('#rfPortalDialogClose');await page.waitForFunction(()=>rfPortalStaff.textContent.includes('View password'));
   assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1));
   assert.deepEqual(errors,[]);
   await ctx.close();
   console.log('PASS '+(mobile?'Android app retry':'Desktop bulk action')+' confirmation, all active staff, counts, reveal row and no page errors');
  }
  assert.deepEqual(await row(pending.id),pendingBefore);assert.deepEqual(await row(b.staff[0].id),otherBefore);
  assert.equal(await row(disabled.id),undefined);assert.equal(await row(archived.id),undefined);
  await login(privateStaff,'StaffPrivatePassword123!',401);
  await login(legacy,legacyPassword,401);await login(disabled,disabledOld.password,401);
  await call('portal/dashboard','GET',undefined,firstLogin.token,401);
  await call('portal/dashboard','GET',undefined,otherLogin.token);
  const members=[privateStaff,revealed,missing,legacy],credentials=await Promise.all(members.map(s=>a.credential(s.id,'reveal')));
  assert.equal(new Set(credentials.map(c=>c.password)).size,4);
  for(const [i,c] of credentials.entries()){assert.equal(c.password,members[i].roll_number);assert.equal(c.passwordIsRollNumber,true);}
  const next=await login(privateStaff,credentials[0].password);assert.equal(next.mustChange,false);
  await call('portal/dashboard','GET',undefined,next.token);
  await call('portal/password','POST',{password:'AnotherStaffPrivate123!'},next.token,403);
  await call('portal/dashboard','GET',undefined,next.token);
  await call('portal-admin/staff-passwords/bulk','POST',{after:''},next.token,401);
  await call('portal-admin/staff-passwords/bulk','POST',{after:''},'',401);
  await a.api('portal-admin/staff-passwords/bulk','POST',{after:123},400);
  await db.query("INSERT INTO rf_school_feature_locks(user_email,feature) VALUES($1,'staff_portal')",[a.email]);
  await a.api('portal-admin/staff-passwords/bulk','POST',{after:''},423);
  console.log('PASS own distinct 12-digit roll numbers, legacy random conversion via bulk and roll login, permanent password, revoked old sessions, disabled/archive preservation, tenant separation, feature lock and staff/unauthenticated denial');
 }finally{if(browser)await browser.close();await db.end();}
})().catch(e=>{console.error(e);process.exitCode=1;});
