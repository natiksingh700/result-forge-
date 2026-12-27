'use strict';
const assert=require('node:assert/strict'),{randomUUID,createHash,randomBytes,createHmac}=require('crypto'),{Pool}=require('pg');
assert.equal(process.env.RF_DISPOSABLE,'yes');
const base='http://127.0.0.1:'+process.env.PORT,db=new Pool({connectionString:process.env.DATABASE_URL,ssl:false});
let cookie='';
async function call(p,method='GET',body,headers={}){
 const r=await fetch(base+p,{method,headers:{'Content-Type':'application/json',...headers},body:body===undefined?undefined:JSON.stringify(body)});
 const tx=await r.text();let data;try{data=JSON.parse(tx)}catch{data=tx}return {status:r.status,data,cookie:r.headers.get('set-cookie')};
}
const auth=t=>({Authorization:'Bearer '+t});
const owner=(p,m,b)=>call('/api/platform-control/'+p,m,b,{Cookie:cookie});
(async()=>{
 const email=randomUUID()+'@example.invalid',pass='OriginalPassword12345!',token=randomBytes(32).toString('hex'),hash=createHash('sha256').update(token).digest('hex');
 let c=await call('/api/auth/signup','POST',{email,pass,inviteCode:process.env.SIGNUP_CODE});assert.equal(c.status,200);
 const a=await call('/api/auth/login','POST',{email,pass});assert.equal(a.status,200);const admin=a.data.token,saved=a.cookie.split(';')[0];
 await db.query("INSERT INTO password_resets(email,token,expires_at) VALUES($1,$2,now()+interval '1 hour')",[email,hash]);
 const reset=await Promise.all([call('/api/auth/reset-password','POST',{token,newPassword:'ResetAlpha123!'}),call('/api/auth/reset-password','POST',{token,newPassword:'ResetBeta123!'})]);
 assert.deepEqual(reset.map(x=>x.status).sort(),[200,400],'single-use reset must succeed once under concurrent use');assert.equal((await call('/api/settings','GET',undefined,auth(admin))).status,401);assert.equal((await call('/api/auth/resume','POST',{}, {Cookie:saved})).status,401);
 const r=await call('/api/platform-control/setup','POST',{email:process.env.RF_PLATFORM_OWNER_EMAIL,password:'OwnerTest-password-very-secure!',code:process.env.RF_TEST_SETUP_CODE});assert.equal(r.status,200);cookie=r.cookie.split(';')[0];
 const school=(await owner('schools')).data.schools.find(s=>s.email===email);
 assert.equal((await owner('branding','PUT',{schoolId:school.id,email,enabled:true,slug:'edge-school',displayName:'Edge test school',primaryColor:'#123456',accentColor:'#234567'})).status,200);
 const br='/school/edge-school';
 for(const route of ['/api/auth/signup','/API/AUTH/SIGNUP','/api/auth/SIGNUP/?test=1']){const s=await call(br+route,'POST',{email:randomUUID()+'@example.invalid',pass,inviteCode:process.env.SIGNUP_CODE});assert.equal(s.status,404,'branded signup path '+route);}
 for(const route of ['/platform-control?test=1','/PLATFORM-CONTROL','/api/PLATFORM-CONTROL/schools']){const s=await call(br+route,'GET',undefined,{Cookie:cookie});assert.equal(s.status,404,'branded platform route '+route);}
 // A normal admin email behind another school's branded path must never consume its token.
 const other=randomUUID()+'@example.invalid';await call('/api/auth/signup','POST',{email:other,pass,inviteCode:process.env.SIGNUP_CODE});const otherToken=randomBytes(32).toString('hex');await db.query("INSERT INTO password_resets(email,token,expires_at) VALUES($1,$2,now()+interval '1 hour')",[other,createHash('sha256').update(otherToken).digest('hex')]);assert.equal((await call(br+'/api/auth/reset-password','POST',{token:otherToken,newPassword:'OtherReset12345!'})).status,401);assert.equal((await call('/api/auth/reset-password','POST',{token:otherToken,newPassword:'OtherReset12345!'})).status,200);
 const newOther=await call('/api/auth/login','POST',{email:other,pass:'OtherReset12345!'});assert.equal(newOther.status,200);assert.equal((await call('/api/auth/logout','POST',{},auth(newOther.data.token))).status,200);assert.equal((await call('/api/settings','GET',undefined,auth(newOther.data.token))).status,401);const legacyPayload=Buffer.from(JSON.stringify({email:other,exp:Math.floor(Date.now()/1000)+600})).toString('base64url'),legacy=legacyPayload+'.'+createHmac('sha256',process.env.AUTH_TOKEN_SECRET).update(legacyPayload).digest('base64url');assert.equal((await call('/api/settings','GET',undefined,auth(legacy))).status,401);
 const otherSchool=(await owner('schools')).data.schools.find(s=>s.email===other);
 assert.equal((await owner('branding','PUT',{schoolId:otherSchool.id,email:other,enabled:true,slug:'edge-beta',displayName:'Beta test school',primaryColor:'#123456',accentColor:'#234567'})).status,200);
 if(process.env.CHROME){
 const {chromium}=require('playwright-core');const browser=await chromium.launch({executablePath:process.env.CHROME,args:[...(await import('@sparticuz/chromium')).default.args,'--no-sandbox']});
 try{
  const ctx=await browser.newContext({viewport:{width:1280,height:900}});await ctx.route('**/*',r=>r.request().url().startsWith(base)?r.continue():r.abort());
  const page=await ctx.newPage();page.on('dialog',d=>d.accept());
  const login=async(slug,mail,password)=>{await page.goto(base+'/school/'+slug+'/?portal=admin');await page.fill('#loginEmail',mail);await page.fill('#loginPassword',password);await page.click('#loginForm button[type=submit]');await page.waitForSelector('#mainAppWrapper:not(.hidden)');};
  await login('edge-beta',other,'OtherReset12345!');
  const beta=await ctx.cookies();const betaCookie=beta.find(x=>x.name==='rf_device_admin_brand_edge_beta');assert(betaCookie);
  // Sign in on Alpha using a separate tab, then sign out there. This should not
  // mark Beta logged out or revoke its independent device cookie.
  const page2=await ctx.newPage();page2.on('dialog',d=>d.accept());
  await page2.goto(base+br+'/?portal=admin');await page2.fill('#loginEmail',email);const rr=await call('/api/auth/login','POST',{email,pass:'ResetAlpha123!'});await page2.fill('#loginPassword',rr.status===200?'ResetAlpha123!':'ResetBeta123!');await page2.click('#loginForm button[type=submit]');await page2.waitForSelector('#mainAppWrapper:not(.hidden)');
  await Promise.all([page2.waitForResponse(r=>r.url().endsWith('/api/auth/logout')),page2.evaluate(()=>document.getElementById('logoutBtn').click())]);await page2.close();
  const page3=await ctx.newPage();await page3.goto(base+'/school/edge-beta/?portal=admin');await page3.waitForTimeout(1000);await page3.waitForSelector('#mainAppWrapper:not(.hidden)');assert.equal(await page3.evaluate(()=>sessionStorage.currentUser),other);assert((await ctx.cookies()).some(c=>c.name==='rf_device_admin_brand_edge_beta'),'logging out the other branded school must not delete this device cookie');console.log('PASS independent branded admin device signout');
 }finally{await browser.close();}
 }
 console.log('PASS atomic concurrent password reset and all old device revocation, branded route deny, cross-school token guard, bearer-only logout and legacy nonrevocable token rejection');
})().catch(e=>{console.error(e);process.exitCode=1;}).finally(()=>db.end());
