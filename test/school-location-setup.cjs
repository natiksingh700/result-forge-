'use strict';
const assert=require('node:assert/strict'),{randomUUID}=require('node:crypto'),{chromium}=require('playwright-core');
assert.equal(process.env.RF_DISPOSABLE,'yes');
const base='http://127.0.0.1:'+(process.env.PORT||5091)+'/';
async function call(path,method='GET',body,auth={},expected=200){const r=await fetch(base+'api/'+path,{method,headers:{'Content-Type':'application/json',...auth},body:body===undefined?undefined:JSON.stringify(body)});const j=await r.json();assert.equal(r.status,expected,path+' '+JSON.stringify(j));return {j,cookie:r.headers.get('set-cookie')?.split(';')[0]};}
async function createSchool(){
 const email=randomUUID()+'@example.invalid',pass=randomUUID();
 await call('auth/signup','POST',{email,pass,inviteCode:process.env.SIGNUP_CODE});
 const {j}=await call('auth/login','POST',{email,pass});
 return {email,pass,auth:{Authorization:'Bearer '+j.token}};
}
(async()=>{
 const a=await createSchool(),b=await createSchool();
 const engine=(await import('@sparticuz/chromium')).default;
 const browser=await chromium.launch({executablePath:process.env.CHROME||await engine.executablePath(),args:[...engine.args,'--no-sandbox']});
 try{
 const ctx=await browser.newContext({viewport:{width:390,height:844},isMobile:true,hasTouch:true,userAgent:'Mozilla/5.0 (Linux; Android 15) AppleWebKit/537.36 Chrome/131.0 Mobile Safari/537.36 ResultForgeAndroid/1.1'});
 await ctx.route('**/*',r=>r.request().url().startsWith(base)?r.continue():r.abort());
 const admin=await ctx.newPage();await admin.goto(base);await admin.fill('#loginEmail',a.email);await admin.fill('#loginPassword',a.pass);await admin.click('#loginForm button[type=submit]');await admin.waitForSelector('#rfAppBottom');
  // The same admin app can capture a single school point after a coarse GPS fix.
  await admin.click('#rfAppBottom [data-group=staff]');await admin.click('[data-rf-route=navStaffRulesBtn]');await admin.waitForSelector('#staffUseLocation:enabled');
  await admin.context().grantPermissions(['geolocation'],{origin:new URL(base).origin});
  await admin.context().setGeolocation({latitude:27.17,longitude:78.03,accuracy:150});
  await admin.click('#staffUseLocation');await admin.waitForFunction(()=>document.querySelector('#staffLocationMessage').textContent.includes('Waiting for a more precise'));
  await admin.context().setGeolocation({latitude:27.171,longitude:78.031,accuracy:9});
  await admin.waitForFunction(()=>document.querySelector('#staffLocationMessage').textContent.includes('GPS stopped'));
  assert.equal(await admin.locator('#staffLocationForm [name=latitude]').inputValue(),'27.1710000');
  await admin.context().setGeolocation({latitude:28,longitude:79,accuracy:5});await admin.waitForTimeout(250);
  assert.equal(await admin.locator('#staffLocationForm [name=latitude]').inputValue(),'27.1710000','capture must stop after a valid fix');
  await admin.evaluate(()=>{navigator.geolocation.watchPosition=(_ok,err)=>{setTimeout(()=>err({code:1}),0);return 123;};navigator.geolocation.clearWatch=()=>{};});
  await admin.click('#staffUseLocation');await admin.waitForFunction(()=>document.querySelector('#staffLocationMessage').textContent.includes('Location permission denied'));
  assert.equal(await admin.locator('#staffLocationForm [name=latitude]').inputValue(),'27.1710000','denied access must not replace prior capture');
  await admin.waitForSelector('#staffUseLocation:enabled');
  await admin.evaluate(()=>{navigator.geolocation.watchPosition=(ok)=>{setTimeout(()=>ok({coords:{latitude:27.172,longitude:78.032,accuracy:8},timestamp:Date.now()}),0);return 124;};window.dispatchEvent(new Event('rf-native-location-settings-return'));});
  await admin.waitForFunction(()=>document.querySelector('#staffLocationMessage').textContent.includes('GPS stopped'));
  assert.equal(await admin.locator('#staffLocationForm [name=latitude]').inputValue(),'27.1720000','returning from location settings retries previous capture');
  console.log('PASS school GPS coarse-to-precise capture, immediate stop, permission-denied guidance, return from native settings');
  await admin.fill('#staffLocationPair','27.34017177736791, 27.34017177736791');
  await admin.click('#staffApplyLocationPair');await admin.waitForFunction(()=>document.querySelector('#staffLocationMessage').textContent.includes('two different'));
  assert.equal(await admin.locator('#staffLocationForm [name=latitude]').inputValue(),'27.1720000');
  await admin.fill('#staffLocationPair','27.3401717, 77.7428321');
  await admin.click('#staffApplyLocationPair');assert.equal(await admin.locator('#staffLocationForm [name=latitude]').inputValue(),'27.3401717');assert.equal(await admin.locator('#staffLocationForm [name=longitude]').inputValue(),'77.7428321');
  await admin.fill('#staffLocationForm [name=radius]','200');assert.match(await admin.locator('#staffLocationAccuracyHelp').innerText(),/200 m.*50 m/);
  admin.once('dialog',d=>d.accept());await admin.locator('#staffLocationForm button[type=submit]').click();await admin.waitForFunction(()=>document.querySelector('#staffLocationMessage').textContent.includes('location saved'));
  assert.deepEqual((await call('staff-attendance','GET',undefined,a.auth)).j.schoolLocation,{latitude:27.3401717,longitude:77.7428321,radius:200});
  await call('staff-attendance/location','PUT',{latitude:27.34,longitude:27.34,radius:100},a.auth,400);
  assert.deepEqual((await call('staff-attendance','GET',undefined,a.auth)).j.schoolLocation,{latitude:27.3401717,longitude:77.7428321,radius:200});
  console.log('PASS school map pair import, identical coordinates rejected, radius preview, save and API validation');

 assert.equal((await call('staff-attendance','GET',undefined,b.auth)).j.schoolLocation,null);
 await admin.context().close();
 }finally{await browser.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
