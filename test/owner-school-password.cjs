'use strict';
const assert=require('node:assert/strict'),{randomUUID}=require('node:crypto'),fs=require('node:fs'),{chromium}=require('playwright-core');
assert.equal(process.env.RF_DISPOSABLE,'yes');
const base='http://127.0.0.1:'+(process.env.PORT||5091)+'/',owner=process.env.RF_PLATFORM_OWNER_EMAIL,ownerPassword='OwnerTest-password-very-secure!';
let cookie='';
async function call(path,method='GET',body,expected=200,auth={}){
 const r=await fetch(base+'api/'+path,{method,headers:{'Content-Type':'application/json',...auth},body:body===undefined?undefined:JSON.stringify(body)});
 const j=await r.json();assert.equal(r.status,expected,path+' '+JSON.stringify(j));return {j,cookie:r.headers.get('set-cookie')?.split(';')[0]};
}
const control=(p,m='GET',b,s=200)=>call('platform-control/'+p,m,b,s,{Cookie:cookie}).then(x=>x.j);
const login=(email,pass,s=200)=>call('auth/login','POST',{email,pass},s);
async function school(){
 const email=randomUUID()+'@example.invalid',pass=randomUUID();
 await call('auth/signup','POST',{email,pass,inviteCode:process.env.SIGNUP_CODE});
 const a=await login(email,pass),auth={Authorization:'Bearer '+a.j.token};
 return {email,pass,auth,cookie:a.cookie};
}
(async()=>{
 const a=await school(),b=await school();
 cookie=(await call('platform-control/login','POST',{email:owner,password:ownerPassword})).cookie;
 const list=await control('schools'),id=list.schools.find(s=>s.email===a.email).id;
 const next='NewSchoolPassword-'+randomUUID(),payload={email:a.email,schoolId:id,confirmEmail:a.email,ownerPassword,newPassword:next};
 assert(!JSON.stringify(list).includes('password_hash'));
 await call('platform-control/school-password','POST',payload,401,a.auth);
 await control('school-password','POST',{...payload,confirmEmail:b.email},400);
 await control('school-password','POST',{...payload,schoolId:id+999999},409);
 await control('school-password','POST',{...payload,ownerPassword:'wrong'},403);
 await control('school-password','POST',{...payload,newPassword:ownerPassword},400);
 await control('school-password','POST',{...payload,email:'demo@school.com',confirmEmail:'demo@school.com'},400);
 await login(a.email,a.pass);
 await call('auth/forgot-password','POST',{email:a.email});
 const mail=JSON.parse(fs.readFileSync(process.env.RF_MOCK_EMAIL));const resetToken=mail.text.match(/token=([a-f0-9]{64})/)[1];
 await control('school-password','POST',payload);
 await login(a.email,a.pass,401);
 await call('students','GET',undefined,401,a.auth);
 await call('auth/resume','POST',{},401,{Cookie:a.cookie});
 await call('auth/reset-password','POST',{token:resetToken,newPassword:'Stale-reset-password'},400);
 const challenge=await login(a.email,next);assert.equal(challenge.j.mustChange,true);assert(!challenge.j.token&&!challenge.cookie);
 await call('auth/login','POST',{email:a.email,pass:next,newPassword:next},400);
 const personal='Personal-'+randomUUID();
 const newLogin=await call('auth/login','POST',{email:a.email,pass:next,newPassword:personal});
 await login(a.email,next,401);await login(a.email,personal);
 await call('students','GET',undefined,200,{Authorization:'Bearer '+newLogin.j.token});
 await call('students','GET',undefined,200,b.auth);await login(b.email,b.pass);
 const hist=await control('history');assert(hist.accessHistory.some(x=>x.user_email===a.email&&x.action==='password_reset'));assert(!JSON.stringify(hist).includes(next));
 const device2=await login(a.email,personal),logoutPayload={email:a.email,schoolId:id,confirmEmail:a.email,ownerPassword};
 await call('platform-control/school-logout','POST',logoutPayload,401,b.auth);
 await control('school-logout','POST',{...logoutPayload,confirmEmail:b.email},400);
 await control('school-logout','POST',{...logoutPayload,schoolId:id+99999},409);
 await control('school-logout','POST',{...logoutPayload,ownerPassword:'wrong'},403);
 await control('school-logout','POST',{...logoutPayload,email:'demo@school.com',confirmEmail:'demo@school.com'},400);
 const revoked=await control('school-logout','POST',logoutPayload);assert(revoked.revoked>=2);
 for(const dev of [newLogin,device2]){await call('students','GET',undefined,401,{Authorization:'Bearer '+dev.j.token});await call('auth/resume','POST',{},401,{Cookie:dev.cookie});}
 await call('students','GET',undefined,200,b.auth);await login(a.email,personal);
 assert((await control('history')).accessHistory.some(x=>x.user_email===a.email&&x.action==='admin_logout_all'));
 console.log('PASS remote logout of multiple Admin devices, password unchanged, other school unaffected, owner-only guard and audit');
 console.log('PASS owner-only reauthenticated reset, exact school ID/email, demo protected, no secret returned, old auth/device and recovery link revoked, second school unchanged, audit recorded');
 if(process.env.CHROME){
  const browser=await chromium.launch({executablePath:process.env.CHROME,args:[...(await import('@sparticuz/chromium')).default.args,'--no-sandbox']});
  try{
   const ctx=await browser.newContext({viewport:{width:390,height:844},userAgent:'Mozilla/5.0 (Linux; Android 15) AppleWebKit/537.36 Chrome/131.0 Mobile Safari/537.36 ResultForgeAndroid/1.0.2'});await ctx.route('**/*',r=>r.request().url().startsWith(base)?r.continue():r.abort());
   const p=await ctx.newPage();await p.goto(base+'platform-control');await p.fill('#form [name=email]',owner);await p.fill('#form [name=password]',ownerPassword);await p.click('#submit');await p.waitForSelector('#overviewStats .owner-stat');await p.click('[data-section=schools]');await p.fill('#search',a.email);await p.locator('#schools button').click();
   assert.equal(await p.inputValue('#schoolLoginEmail'),a.email);
   await p.click('#resetSchoolPassword');await p.waitForSelector('#schoolPasswordDialog[open]');const form=p.locator('#schoolPasswordForm'),newer='BrowserSchoolPassword-'+randomUUID();
   await form.locator('[name=confirmEmail]').fill(a.email);await form.locator('[name=newPassword]').fill(newer);await form.locator('[name=confirmPassword]').fill('mismatch');await form.locator('[name=ownerPassword]').fill(ownerPassword);assert(await p.locator('#confirmSchoolPassword').isDisabled());
   await form.locator('[name=confirmPassword]').fill(newer);assert(await p.locator('#confirmSchoolPassword').isEnabled());
   await p.setViewportSize({width:320,height:800});assert(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+2));await p.click('#confirmSchoolPassword');await p.waitForFunction(()=>!document.querySelector('#schoolPasswordDialog').open);assert.match(await p.locator('#status').textContent(),/password reset/i);assert.equal(await form.locator('[name=newPassword]').inputValue(),'');await login(a.email,personal,401);assert.equal((await login(a.email,newer)).j.mustChange,true);await login(b.email,b.pass);
   const schoolCtx=await browser.newContext({viewport:{width:390,height:844},userAgent:'Mozilla/5.0 (Linux; Android 15) AppleWebKit/537.36 Chrome/131.0 Mobile Safari/537.36 ResultForgeAndroid/1.0.2'});await schoolCtx.route('**/*',r=>r.request().url().startsWith(base)?r.continue():r.abort());
   const schoolPage=await schoolCtx.newPage();await schoolPage.goto(base+'?portal=admin');await schoolPage.fill('#loginEmail',a.email);await schoolPage.fill('#loginPassword',newer);await schoolPage.click('#loginForm button[type=submit]');await schoolPage.waitForSelector('#adminTemporaryPasswordFields:not(.hidden)');
   assert.equal(await schoolPage.evaluate(()=>sessionStorage.getItem('authToken')),null);
   const fresh='SchoolPersonal-'+randomUUID();await schoolPage.fill('#adminNewPassword',fresh);await schoolPage.fill('#adminConfirmPassword',fresh);await schoolPage.click('#loginForm button[type=submit]');await schoolPage.waitForSelector('#newStudent',{state:'attached',timeout:30000});await schoolPage.waitForFunction(()=>!!sessionStorage.getItem('authToken'));await login(a.email,newer,401);await login(a.email,fresh);
   await p.bringToFront();await p.click('#logoutSchoolDevices');await p.waitForSelector('#schoolLogoutDialog[open]');const logout=p.locator('#schoolLogoutForm');
   await logout.locator('[name=confirmEmail]').fill(b.email);await logout.locator('[name=ownerPassword]').fill(ownerPassword);assert(await p.locator('#confirmSchoolLogout').isDisabled());
   await logout.locator('[name=confirmEmail]').fill(a.email);await p.click('#confirmSchoolLogout');await p.waitForFunction(()=>!document.querySelector('#schoolLogoutDialog').open);assert.match(await p.locator('#status').textContent(),/devices logged out/i);
   await schoolPage.bringToFront();await schoolPage.waitForSelector('#loginForm',{state:'visible',timeout:30000});assert.equal(await schoolPage.evaluate(()=>sessionStorage.getItem('authToken')),null);
   await login(a.email,fresh);await login(b.email,b.pass);
   console.log('PASS mobile owner logout button and active school browser automatic sign-out, existing password still works');
   console.log('PASS mobile owner recovery form, mismatch guard, no overflow, successful reset, password fields cleared and login verified');
  }finally{await browser.close();}
 }
})().catch(e=>{console.error(e);process.exitCode=1;});
