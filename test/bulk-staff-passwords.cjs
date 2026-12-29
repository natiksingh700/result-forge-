'use strict';
const assert=require('node:assert/strict'),{randomUUID}=require('node:crypto'),{Pool}=require('pg'),{chromium}=require('playwright-core');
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
 const a=await school(25),b=await school(1);
 const [privateStaff,revealed,disabled,archived,pending,missing]=a.staff;
 const login=(s,password,status=200)=>call('portal/login','POST',{role:'staff',rollNumber:s.roll_number,password},'',status);
 const first=await a.credential(privateStaff.id,'reveal'),firstLogin=await login(privateStaff,first.password);
 assert(firstLogin.mustChange);
 await call('portal/password','POST',{password:'StaffPrivatePassword123!'},firstLogin.token);
 await call('portal/dashboard','GET',undefined,firstLogin.token);
 const consumed=await a.credential(revealed.id,'reveal'),disabledOld=await a.credential(disabled.id,'reveal');
 await a.credential(disabled.id,'disable');await a.api('staff-attendance/staff/'+archived.id,'PATCH',{archived:true});
 const other=await b.credential(b.staff[0].id,'reveal'),otherLogin=await login(b.staff[0],other.password);
 await call('portal/password','POST',{password:'IndependentPrivate123!'},otherLogin.token);
 const db=new Pool({connectionString:process.env.DATABASE_URL,ssl:{rejectUnauthorized:false}});
 let browser;
 try{
  const row=async id=>(await db.query("SELECT password_hash,temporary_password,must_change FROM portal_credentials WHERE role='staff' AND member_id=$1",[id])).rows[0];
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
   assert(summary.includes('Reveal password'));
   await page.click('#rfPortalDialogClose');await page.waitForFunction(()=>rfPortalStaff.textContent.includes('Reveal password'));
   assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1));
   assert.deepEqual(errors,[]);
   await ctx.close();
   console.log('PASS '+(mobile?'Android app retry':'Desktop bulk action')+' confirmation, all active staff, counts, reveal row and no page errors');
  }
  assert.deepEqual(await row(pending.id),pendingBefore);assert.deepEqual(await row(b.staff[0].id),otherBefore);
  assert.equal(await row(disabled.id),undefined);assert.equal(await row(archived.id),undefined);
  await login(privateStaff,'StaffPrivatePassword123!',401);
  await login(revealed,consumed.password,401);await login(disabled,disabledOld.password,401);
  await call('portal/dashboard','GET',undefined,firstLogin.token,401);
  await call('portal/dashboard','GET',undefined,otherLogin.token);
  const credentials=await Promise.all([privateStaff,revealed,missing].map(s=>a.credential(s.id,'reveal')));
  assert.equal(new Set(credentials.map(c=>c.password)).size,3);
  for(const c of credentials)assert(c.password.length>=12&&!/^\d{12}$/.test(c.password));
  const next=await login(privateStaff,credentials[0].password);assert(next.mustChange);
  await call('portal/dashboard','GET',undefined,next.token,403);
  await call('portal/password','POST',{password:'AnotherStaffPrivate123!'},next.token);
  await call('portal/dashboard','GET',undefined,next.token);
  await call('portal-admin/staff-passwords/bulk','POST',{after:''},next.token,401);
  await call('portal-admin/staff-passwords/bulk','POST',{after:''},'',401);
  await a.api('portal-admin/staff-passwords/bulk','POST',{after:123},400);
  await db.query("INSERT INTO rf_school_feature_locks(user_email,feature) VALUES($1,'staff_portal')",[a.email]);
  await a.api('portal-admin/staff-passwords/bulk','POST',{after:''},423);
  console.log('PASS distinct random temporary passwords, first-login change, revoked old sessions, disabled/archive preservation, tenant separation, feature lock and staff/unauthenticated denial');
 }finally{if(browser)await browser.close();await db.end();}
})().catch(e=>{console.error(e);process.exitCode=1;});
