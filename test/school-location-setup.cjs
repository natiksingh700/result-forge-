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
 await ctx.route('**/*',r=>r.request().url().startsWith(base)?r.continue():r.request().url().startsWith('https://tile.openstreetmap.org/')?r.fulfill({contentType:'image/png',body:Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jgL0AAAAASUVORK5CYII=','base64')}):r.abort());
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
  // Admin native bridge should select the direct Android provider and stop
  // it once the precise fix arrives (same path as staff self-attendance).
  await admin.evaluate(()=>{
    window.nativeMessages=[];const ch=new MessageChannel();
    window.gpsEmit=(id,accuracy)=>ch.port1.postMessage(JSON.stringify({type:'native-location',watchId:id,position:{coords:{latitude:27.172,longitude:78.032,accuracy},timestamp:Date.now()}}));
    ch.port1.onmessage=e=>{const j=JSON.parse(e.data);nativeMessages.push(j);ch.port1.postMessage(JSON.stringify({id:j.id,ok:true}));if(j.type==='location-start')gpsEmit(j.watchId,98);};
    window.postMessage('resultforge-native-v2','*',[ch.port2]);
  });
  await admin.waitForFunction(()=>window.RFAndroidLocation.available());
  await admin.click('#staffUseLocation');await admin.waitForFunction(()=>document.querySelector('#staffLocationMessage').textContent.includes('98 m'));
  await admin.evaluate(()=>gpsEmit(nativeMessages.find(m=>m.type==='location-start').watchId,8));
  await admin.waitForFunction(()=>document.querySelector('#staffLocationMessage').textContent.includes('GPS stopped'));
  await admin.waitForFunction(()=>nativeMessages.some(m=>m.type==='location-stop'));
  console.log('PASS native-admin GPS bridge coarse to accurate and stop');

  await admin.locator('#staffLocationForm details summary').click();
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
  await admin.click('#staffCampusMapOpen');await admin.waitForSelector('#staffCampusMap .leaflet-container, #staffCampusMap.leaflet-container');
  await admin.waitForSelector('#staffCampusMap svg path');
  // Search is explicit and selecting a match only edits the map draft.
  let searchCalls=0;
  // A saved school result is read from the authenticated school's settings.
  const {Pool}=require('pg'),pool=new Pool({connectionString:process.env.DATABASE_URL});
  try{
   await pool.query('INSERT INTO user_settings(email,school_name) VALUES($1,$2) ON CONFLICT(email) DO UPDATE SET school_name=excluded.school_name',[a.email,'QA Tagore Academy']);
   const own=await call('staff-attendance/location-search','POST',{query:'QA Tagore Academy'},a.auth);
   assert.equal(own.j.results[0].source,'saved-school');assert.equal(own.j.results[0].longitude,77.7428321);
  }finally{await pool.end();}
  await ctx.route('**/api/staff-attendance/location-search',async r=>{
   const query=r.request().postDataJSON().query;searchCalls++;
   if(query==='Failing provider')return r.fulfill({status:503,json:{error:'Map provider is temporarily unavailable. Use Search in Google Maps, then paste the school coordinates into this search box, or retry.'}});
   return r.fulfill({json:{results:query==='Unknown school'?[]:[
    {title:'QA school campus',address:'Mathura, India',latitude:27.3401717,longitude:77.7428321,precise:true},
    {title:'QA village',address:'Mathura, India',latitude:27.34,longitude:77.74,precise:false}
   ]}});
  });
  await admin.fill('#staffCampusSearch','QA school Mathura');await admin.waitForTimeout(150);assert.equal(searchCalls,0);
  await admin.press('#staffCampusSearch','Enter');await admin.getByRole('button',{name:/QA village/}).click();assert(await admin.locator('#staffCampusUsePin').isDisabled());
  assert.match(await admin.locator('#staffCampusSearchStatus').innerText(),/Tap the exact school/i);
  await admin.click('#staffCampusSearchBtn');await admin.getByRole('button',{name:/QA school campus/}).click();assert(await admin.locator('#staffCampusUsePin').isEnabled());
  assert.equal((await call('staff-attendance','GET',undefined,a.auth)).j.schoolLocation.radius,200);
  await admin.fill('#staffCampusSearch','Unknown school');await admin.click('#staffCampusSearchBtn');await admin.waitForFunction(()=>document.querySelector('#staffCampusSearchStatus').textContent.includes('No matching places'));
  assert.equal(searchCalls,3);
  await admin.fill('#staffCampusSearch','Failing provider');await admin.click('#staffCampusSearchBtn');
  await admin.waitForFunction(()=>document.querySelector('#staffCampusSearchStatus').textContent.includes('temporarily unavailable'));
  await admin.fill('#staffCampusSearch','27.3401717, 77.7428321');await admin.click('#staffCampusSearchBtn');
  assert.equal(searchCalls,4);assert(await admin.locator('#staffCampusUsePin').isEnabled());
  assert.match(await admin.locator('#staffCampusSearchStatus').innerText(),/Coordinates located/);

  console.log('PASS explicit map search, locality vs school result, no match, draft only');

  // Tap a different pin on the map and move the visual radius slider.
  await admin.locator('#staffCampusMap').click({position:{x:140,y:120}});
  await admin.locator('#staffCampusRadiusSlider').fill('175');assert.match(await admin.locator('#staffCampusRadiusOutput').innerText(),/175 m/i);
  await admin.click('#staffCampusUsePin');assert.equal(await admin.locator('#staffLocationForm [name=radius]').inputValue(),'175');
  const lat=Number(await admin.locator('#staffLocationForm [name=latitude]').inputValue()),lon=Number(await admin.locator('#staffLocationForm [name=longitude]').inputValue());
  assert(Math.abs(lat-27.3401717)<0.02);assert(Math.abs(lon-77.7428321)<0.02);
  // The picker is only a local draft until the existing save is confirmed.
  assert.equal((await call('staff-attendance','GET',undefined,a.auth)).j.schoolLocation.radius,200);
  admin.once('dialog',d=>d.accept());await admin.locator('#staffLocationForm button[type=submit]').click();await admin.waitForFunction(()=>document.querySelector('#staffLocationMessage').textContent.includes('location saved'));
  assert.deepEqual((await call('staff-attendance','GET',undefined,a.auth)).j.schoolLocation,{latitude:lat,longitude:lon,radius:175});
  console.log('PASS map tap, circle radius slider, explicit save and school isolation');


 assert.equal((await call('staff-attendance','GET',undefined,b.auth)).j.schoolLocation,null);
 await admin.context().close();
 }finally{await browser.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
