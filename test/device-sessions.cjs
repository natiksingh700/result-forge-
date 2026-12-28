'use strict';
const assert=require('node:assert/strict'),{randomUUID}=require('node:crypto'),jpeg=require('jpeg-js'),{chromium}=require('playwright-core');
assert.equal(process.env.RF_DISPOSABLE,'yes');
const base='http://127.0.0.1:'+(process.env.PORT||5091)+'/',email=randomUUID()+'@example.invalid',pass=randomUUID(),pupil=randomUUID();
const photo='data:image/jpeg;base64,'+jpeg.encode({width:100,height:100,data:Buffer.alloc(40000,220)},80).data.toString('base64');
async function call(path,method='GET',body,token,expected=200){const r=await fetch(base+'api/'+path,{method,headers:{Authorization:'Bearer '+(token||''),'Content-Type':'application/json'},body:body===undefined?undefined:JSON.stringify(body)});const j=await r.json();assert.equal(r.status,expected,path+' '+JSON.stringify(j));return j;}
(async()=>{
 await call('auth/signup','POST',{email,pass,inviteCode:process.env.SIGNUP_CODE});
 const a=await call('auth/login','POST',{email,pass}),api=(p,m,b)=>call(p,m,b,a.token);
 await api('students','POST',{students:[{id:pupil,studentName:'Session Student',fatherName:'Session Father',classSection:'5TH'}]});
 const staff=await api('staff-attendance/staff','POST',{name:'Session Staff',code:'01',role:'Teacher',photo,consent:true,embedding:Array(1024).fill(.5),model:'human-3.3.6-faceres'});
 const studentCred=await api('portal-admin/credential','POST',{role:'student',memberId:pupil,action:'issue'});
 const staffCred=await api('portal-admin/credential','POST',{role:'staff',memberId:staff.id,action:'reveal'});
 const browser=await chromium.launch({executablePath:process.env.CHROME,args:[...(await import('@sparticuz/chromium')).default.args,'--no-sandbox']});
 const opts={viewport:{width:390,height:844},userAgent:'Mozilla/5.0 (Linux; Android 15) AppleWebKit/537.36 Chrome/131.0 Mobile Safari/537.36 ResultForgeAndroid/1.0.2'};
 async function context(state){const ctx=await browser.newContext({...opts,storageState:state});await ctx.route('**/*',r=>r.request().url().startsWith(base)?r.continue():r.abort());return ctx;}
 async function restoredContext(state,delay=1200){
  const ctx=await context(state);
  for(const path of ['auth/resume','portal/resume','portal/dashboard'])await ctx.route('**/api/'+path,async route=>{await new Promise(r=>setTimeout(r,delay));await route.continue();});
  await ctx.addInitScript(()=>{function frame(){
   const auth=document.getElementById('authWrapper');
   if(auth&&!auth.hidden&&getComputedStyle(auth).display!=='none'&&auth.getClientRects().length)console.log('RF_AUTH_FLASH');
   requestAnimationFrame(frame);
  }requestAnimationFrame(frame);});
  return ctx;
 }
 function monitor(page){const flashes=[];page.on('console',m=>{if(m.text()==='RF_AUTH_FLASH')flashes.push(m.text());});return flashes;}
 async function openRoot(page){try{await page.goto(base,{waitUntil:'domcontentloaded'});}catch(e){if(!String(e).includes('ERR_ABORTED'))throw e;}}
 async function verifyNoFlash(page,flashes,destination){
  await page.waitForSelector('#rfSessionSplash',{state:'visible',timeout:10000});
  assert(!await page.locator('#authWrapper').isVisible());
  await page.waitForSelector(destination,{state:'visible'});
  assert(!await page.locator('#rfSessionSplash').isVisible());assert(!await page.locator('#authWrapper').isVisible());
  assert.equal(flashes.length,0,'Login page flashed during session restore');
 }

 try{
  let ctx=await context(),p=await ctx.newPage();await p.goto(base);
  await p.fill('#loginEmail',email);await p.fill('#loginPassword',pass);await p.click('#loginForm button[type=submit]');await p.waitForSelector('#rfAppHub');
  const adminToken=await p.evaluate(()=>sessionStorage.authToken);
  let state=await ctx.storageState();assert(state.cookies.find(c=>c.name==='rf_device_admin'&&c.httpOnly&&c.sameSite==='Strict'&&c.expires>Date.now()/1000+300*86400));await ctx.close();
  ctx=await restoredContext(state);p=await ctx.newPage();let flashes=monitor(p);await openRoot(p);await verifyNoFlash(p,flashes,'#rfAppHub');assert.equal(await p.evaluate(()=>sessionStorage.currentUser),email);
  console.log('PASS Android Admin login survives browser/application restart');
  // Cookies can outlive localStorage or a remembered-role hint. No login flash
  // even when a regular browser has only the persistent session cookie.
  const cookieOnly=await browser.newContext({storageState:{cookies:state.cookies,origins:[]}});
  await cookieOnly.route('**/*',r=>r.request().url().startsWith(base)?r.continue():r.abort());
  await cookieOnly.route('**/api/auth/resume',async r=>{await new Promise(done=>setTimeout(done,1200));await r.continue();});
  await cookieOnly.addInitScript(()=>{function frame(){const a=document.getElementById('authWrapper');if(a&&!a.hidden&&getComputedStyle(a).display!=='none'&&a.getClientRects().length)console.log('RF_AUTH_FLASH');requestAnimationFrame(frame);}requestAnimationFrame(frame);});
  const cp=await cookieOnly.newPage(),cf=monitor(cp);await cp.goto(base);await verifyNoFlash(cp,cf,'#mainAppWrapper:not(.hidden)');await cookieOnly.close();
  console.log('PASS Cookie-only browser restores without login flash');
  await p.goto(base+'role-portal.html?role=staff');await p.fill('[name=rollNumber]',staff.roll_number);await p.fill('#rpPassword',staffCred.password);await p.click('#rpLoginForm button[type=submit]');await p.waitForSelector('#rpChange');await p.fill('#rpNewPassword','SessionPrivate123!');await p.fill('#rpConfirmPassword','SessionPrivate123!');await p.click('#rpChangeForm button[type=submit]');await p.waitForSelector('#rpDashboard');
  state=await ctx.storageState();assert(state.cookies.some(c=>c.name==='rf_device_staff'&&c.httpOnly));await ctx.close();ctx=await restoredContext(state);p=await ctx.newPage();flashes=monitor(p);await openRoot(p);await p.waitForURL(/role=staff/);await verifyNoFlash(p,flashes,'#rpDashboard');assert(p.url().includes('role=staff'));assert((await p.locator('#rpName').innerText()).includes('Session Staff'));
  await p.locator('#rpAppNav [data-view=account]').click();const staffDetails=await p.locator('#rpStaffProfile').innerText();assert(staffDetails.includes('Session Staff')&&staffDetails.includes(staff.roll_number)&&staffDetails.includes('Teacher')&&staffDetails.includes('Staff ID'));
  console.log('PASS Android root launch restores Staff portal, including changed password');
  await p.goto(base+'role-portal.html?role=student');await p.fill('[name=studentName]','Session Student');await p.fill('[name=fatherName]','Session Father');await p.fill('#rpPassword',studentCred.password);await p.click('#rpLoginForm button[type=submit]');await p.waitForSelector('#rpDashboard');
  state=await ctx.storageState();assert.equal(state.cookies.filter(c=>c.name.startsWith('rf_device_')).length,3);await ctx.close();ctx=await restoredContext(state);p=await ctx.newPage();flashes=monitor(p);await openRoot(p);await p.waitForURL(/role=student/);await verifyNoFlash(p,flashes,'#rpDashboard');assert(p.url().includes('role=student'));assert((await p.locator('#rpName').innerText()).includes('Session Student'));
  // The actual in-app "Update now" action reloads the current portal.
 await p.route('**/api/app-version',r=>r.fulfill({status:200,contentType:'application/json',body:JSON.stringify({revision:'different-release-for-test',apkVersion:'1.0.2'})}));
 await p.evaluate(()=>window.RFCheckAppUpdate());await p.getByRole('button',{name:'Update now'}).waitFor();await p.unroute('**/api/app-version');
 p.once('dialog',d=>d.accept());const nav=p.waitForEvent('framenavigated',{predicate:f=>f===p.mainFrame()});await p.getByRole('button',{name:'Update now'}).click();await nav;
 await verifyNoFlash(p,flashes,'#rpDashboard');
 console.log('PASS Android root restores Student portal and actual update reload without login flash; all three role cookies separate');
 // Stop sampling expected login screens after intentional sign out.

  const studentToken=await p.evaluate(()=>sessionStorage.getItem('rfMemberSession:student'));await Promise.all([p.waitForResponse(r=>r.url().endsWith('/api/portal/logout')),p.click('#rpLogout')]);await p.goto(base+'role-portal.html?role=student');await p.waitForSelector('#rpLoginForm');await call('portal/dashboard','GET',undefined,studentToken,401);
  await p.goto(base+'role-portal.html?role=staff');await p.waitForSelector('#rpDashboard');
  await api('portal-admin/credential','POST',{role:'staff',memberId:staff.id,action:'reset'});await p.close();p=await ctx.newPage();await p.goto(base+'role-portal.html?role=staff');await p.waitForSelector('#rpLoginForm');const r=await ctx.request.post(base+'api/portal/resume',{data:{role:'staff'}});assert.equal(r.status(),401);
  console.log('PASS Student explicit signout revokes only Student; Staff password reset revokes saved Staff session');
  await p.goto(base+'?portal=admin');await p.waitForSelector('#rfAppHub');
  const adminCookie=state.cookies.find(c=>c.name==='rf_device_admin');
  await Promise.all([p.waitForResponse(r=>r.url().endsWith('/api/auth/logout')),p.evaluate(()=>document.getElementById('logoutBtn').click())]);await p.waitForSelector('#loginForm');await call('settings','GET',undefined,adminToken,401);
  const replay=await context({cookies:[adminCookie],origins:[]});assert.equal((await replay.request.post(base+'api/auth/resume')).status(),401);await replay.close();
  const fresh=await context();const f=await fresh.newPage();await f.goto(base);await f.waitForSelector('#loginForm');assert(!await f.locator('#rfAppHub').isVisible());await fresh.close();
  console.log('PASS Admin logout revokes bearer and saved cookie; separate device has no access');
 }finally{await browser.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
