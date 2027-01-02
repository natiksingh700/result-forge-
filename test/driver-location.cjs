'use strict';
const assert=require('node:assert/strict'),{randomUUID}=require('node:crypto'),{Pool}=require('pg');
assert.equal(process.env.RF_DISPOSABLE,'yes');assert.equal(new URL(process.env.DATABASE_URL).hostname,'127.0.0.1');
const base='http://127.0.0.1:'+(process.env.PORT||5159)+'/',db=new Pool({connectionString:process.env.DATABASE_URL});
async function call(path,method='GET',body,token='',status){const r=await fetch(base+'api/'+path,{method,headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},body:body===undefined?undefined:JSON.stringify(body)});const j=await r.json();assert(status?r.status===status:r.ok,path+' '+r.status+' '+JSON.stringify(j));return j;}
async function school(){const email=randomUUID()+'@example.invalid',pass=randomUUID();await call('auth/signup','POST',{email,pass,inviteCode:process.env.SIGNUP_CODE});const {token}=await call('auth/login','POST',{email,pass});return {email,pass,token,api:(p,m,b,s)=>call(p,m,b,token,s)};}
async function staff(a,role,code){const p=await a.api('staff-attendance/staff','POST',{name:'QA '+role,code,role});const {token}=await call('portal/login','POST',{role:'staff',rollNumber:p.roll_number,password:p.roll_number});return {...p,token,api:(p,m,b,s)=>call('portal/driver-location/'+p,m,b,token,s)};}
const reading=(id=randomUUID(),latitude=27.3402)=>({shareId:id,consent:true,latitude,longitude:77.7369,accuracy:24,timestamp:Date.now()});
(async()=>{
 const a=await school(),b=await school(),d=await staff(a,'Driver','D1'),peon=await staff(a,'Peon','P1'),other=await staff(b,'Driver','D2');
 const dashboard=await call('portal/dashboard','GET',undefined,d.token);assert.equal(dashboard.driverOnly,true);assert.deepEqual(dashboard.homework,[]);assert.deepEqual(dashboard.classes,[]);
 for(const path of ['self-attendance','class-attendance','fee-office','staff-marks','daily-reports','subjects','supply/material'])await call('portal/'+path,'GET',undefined,d.token,403);
 await call('portal/homework/batch','POST',{},d.token,403);
 assert.equal((await call('portal/dashboard','GET',undefined,peon.token)).driverOnly,undefined);
 // Secondary Driver designation follows the same policy, independently of other assignments.
 const secondary=await staff(b,'Peon','SECOND');
 await db.query("UPDATE staff_attendance_people SET secondary_role='Driver' WHERE user_email=$1 AND id=$2",[b.email,secondary.id]);
 assert.equal((await call('portal/dashboard','GET',undefined,secondary.token)).driverOnly,true);
 await call('portal/self-attendance','GET',undefined,secondary.token,403);
 const adminPath='portal-admin/driver-location';
 const read=async(a,id)=> (await a.api(adminPath)).drivers.find(x=>x.id===id);
 assert.equal((await a.api(adminPath)).drivers.length,1);assert.equal((await read(a,d.id)).latitude,null);
 const loc=reading();loc.timestamp-=10000;await d.api('start','POST',{...loc,consent:false},400);await peon.api('start','POST',loc,403);
 await call(adminPath,'GET',undefined,d.token,401);
 await d.api('start','POST',loc);
 assert.equal((await read(a,d.id)).latitude,loc.latitude);assert.equal((await b.api(adminPath)).drivers.some(x=>x.id===d.id),false);assert.equal((await read(b,other.id)).latitude,null);
 await other.api('update','POST',reading(loc.shareId),409);
 await db.query("UPDATE driver_live_locations SET updated_at=now()-interval '5 seconds' WHERE user_email=$1",[a.email]);
 await d.api('update','POST',reading(loc.shareId,27.341));let moving=await read(a,d.id);assert.equal(moving.latitude,27.341);assert.equal(moving.motion,'moving');assert(moving.speed_kmh>10);const named=await a.api(adminPath+'/'+d.id+'/place');assert.equal(named.place,'Market Road, Market Area, Test City, Test State');assert(named.direction&&named.direction.label);assert(named.nearby.length&&named.nearby.some(x=>x.name));await b.api(adminPath+'/'+d.id+'/place','GET',undefined,404);await call(adminPath+'/'+d.id+'/place','GET',undefined,d.token,401);
 await db.query("UPDATE driver_live_locations SET updated_at=now()-interval '10 seconds',captured_at=now()-interval '10 seconds' WHERE user_email=$1",[a.email]);
 await d.api('update','POST',reading(loc.shareId,27.341));assert.equal((await read(a,d.id)).motion,'stopped');
 const backup=await a.api('school-backup');assert(!Object.hasOwn(backup.archive.data,'driver_live_locations'));
 await db.query("UPDATE driver_live_locations SET latitude=27.3502, motion='stopped' WHERE user_email=$1",[a.email]);const offline=await a.api(adminPath+'/'+d.id+'/place');assert.equal(offline.placeSource,'geonames');assert(offline.place&&offline.nearby.length);
 await d.api('stop','POST',{shareId:loc.shareId});assert.equal((await read(a,d.id)).latitude,null);await a.api(adminPath+'/'+d.id+'/place','GET',undefined,404);await d.api('update','POST',reading(loc.shareId),409);
 const next=reading();await d.api('start','POST',next);await db.query("UPDATE driver_live_locations SET expires_at=now()-interval '1 second' WHERE user_email=$1",[a.email]);assert.equal((await read(a,d.id)).latitude,null);await d.api('update','POST',reading(next.shareId),409);
 // A consented duty survives a long outage, but its expired GPS is wiped
 // and the original 13-hour start time cannot be extended by reconnect.
 const duty={...reading(),resumeAfterOffline:true,dutyStartedAt:Date.now()-30*60000};
 await d.api('start','POST',duty);
 const lease=async()=> (await db.query('SELECT started_at,latitude,longitude,accuracy,motion,resumable,expires_at FROM driver_live_locations WHERE user_email=$1 AND staff_id=$2',[a.email,d.id])).rows[0];
 const started=+(await lease()).started_at;assert.equal(started,duty.dutyStartedAt);
 await db.query("UPDATE driver_live_locations SET expires_at=now()-interval '1 second',captured_at=now()-interval '30 minutes',updated_at=now()-interval '30 minutes' WHERE user_email=$1",[a.email]);
 const waiting=await read(a,d.id);assert.equal(waiting.latitude,null);assert.equal(waiting.duty_active,true);for(const k of ['latitude','longitude','accuracy'])assert.equal((await lease())[k],null);
 await a.api(adminPath+'/'+d.id+'/place','GET',undefined,404);await other.api('update','POST',reading(duty.shareId),409);
 await d.api('update','POST',reading(duty.shareId,27.342));assert.equal((await read(a,d.id)).latitude,27.342);assert.equal((await read(a,d.id)).motion,'unknown');assert.equal(+(await lease()).started_at,started);
 await d.api('start','POST',{...reading(duty.shareId),resumeAfterOffline:true,dutyStartedAt:Date.now()});assert.equal(+(await lease()).started_at,started);
 await db.query("UPDATE driver_live_locations SET started_at=now()-interval '12 hours 59 minutes 40 seconds',updated_at=now()-interval '10 seconds',captured_at=now()-interval '10 seconds' WHERE user_email=$1",[a.email]);
 await d.api('update','POST',reading(duty.shareId));let end=await lease();assert.equal(+end.expires_at,+end.started_at+13*3600000);
 await db.query("UPDATE driver_live_locations SET started_at=now()-interval '13 hours 1 minute',expires_at=now()-interval '1 second' WHERE user_email=$1",[a.email]);
 assert.equal((await read(a,d.id)).duty_active,false);await d.api('update','POST',reading(duty.shareId),409);
 const stopDuty={...reading(),resumeAfterOffline:true,dutyStartedAt:Date.now()};await d.api('start','POST',stopDuty);
 await db.query("UPDATE driver_live_locations SET expires_at=now()-interval '1 second' WHERE user_email=$1",[a.email]);await read(a,d.id);
 await d.api('stop','POST',{shareId:stopDuty.shareId});assert.equal((await read(a,d.id)).duty_active,false);await d.api('update','POST',reading(stopDuty.shareId),409);
 console.log('PASS 30-minute outage, stale GPS erasure, same consent resumes, 13-hour cap, explicit Stop and legacy expiry');
 const lock=reading();await d.api('start','POST',lock);await db.query("INSERT INTO rf_school_feature_locks(user_email,feature) VALUES($1,'driver_location')",[a.email]);await a.api(adminPath,'GET',undefined,423);await d.api('update','POST',reading(lock.shareId),423);await d.api('stop','POST',{shareId:lock.shareId});await db.query("DELETE FROM rf_school_feature_locks WHERE user_email=$1 AND feature='driver_location'",[a.email]);assert.equal((await read(a,d.id)).latitude,null);
 const logout=reading();await d.api('start','POST',logout);await call('portal/logout','POST',{role:'staff'},d.token);assert.equal((await read(a,d.id)).latitude,null);
 console.log('PASS driver consent, tenant and role isolation, update, stop, expiry, lock, logout and no backup history');
 if(process.env.CHROME){
  const {chromium}=require('playwright-core'),browser=await chromium.launch({executablePath:process.env.CHROME,args:[...(await import('@sparticuz/chromium')).default.args,'--no-sandbox']});
  try{
   const admin=await browser.newContext({viewport:{width:1366,height:900}}),driver=await browser.newContext({viewport:{width:390,height:844},isMobile:true,hasTouch:true,userAgent:'Mozilla/5.0 (Linux; Android 15) AppleWebKit/537.36 Chrome/131.0 Mobile Safari/537.36 ResultForgeAndroid/1.0.6',geolocation:{latitude:27.3402,longitude:77.7369,accuracy:20},permissions:['geolocation']});
   for(const ctx of [admin,driver])await ctx.route('**/*',r=>r.request().url().startsWith(base)?r.continue():r.abort());
   const desktop=await browser.newContext({viewport:{width:1280,height:800}});
   await desktop.route('**/*',r=>r.request().url().startsWith(base)?r.continue():r.abort());
   const w=await desktop.newPage();await w.goto(base+'role-portal.html?role=staff');await w.fill('#rpRollNumber',d.roll_number);await w.fill('#rpPassword',d.roll_number);await w.click('#rpLoginForm button[type=submit]');await w.waitForSelector('#rpDriverLocation');assert(await w.locator('#rpDriverSignout').isVisible());for(const id of ['rpStaffWork','rpHomeworkCard','rpDailyReport','rpSelfAttendance','rpAccountCard','rpSchoolNotices','rpFeeOffice'])assert(await w.locator('#'+id).isHidden(),id);await w.click('#rpDriverSignout');await w.waitForSelector('#rpLoginForm');
   await w.fill('#rpRollNumber',peon.roll_number);await w.fill('#rpPassword',peon.roll_number);await w.click('#rpLoginForm button[type=submit]');await w.waitForSelector('#rpStaffWork');assert(await w.locator('#rpDriverLocation').isHidden());assert(await w.locator('#rpAccountCard').isVisible());await desktop.close();
   const p=await admin.newPage(),q=await driver.newPage();for(const page of [p,q])page.on('pageerror',e=>console.log('PAGE ERROR',e.message));
   await p.goto(base);await p.fill('#loginEmail',a.email);await p.fill('#loginPassword',a.pass);await p.click('#loginForm button[type=submit]');await p.waitForSelector('#mainAppWrapper');await p.getByText('Got it',{exact:true}).click({timeout:1500}).catch(()=>{});await p.locator('#navStaffSectionBtn').click();await p.locator('#navDriverLocationBtn').click();await p.getByText('○ Not sharing',{exact:true}).waitFor();
   await q.goto(base+'role-portal.html?role=staff');await q.fill('#rpRollNumber',d.roll_number);await q.fill('#rpPassword',d.roll_number);await q.click('#rpLoginForm button[type=submit]');await q.waitForSelector('#rpAppNav [data-view=driverLocation]');assert.deepEqual(await q.locator('#rpAppNav button').allTextContents(),['Driver Location','Attendance','Salary']);assert(await q.locator('#rpDriverSignout').isVisible());for(const id of ['rpStaffWork','rpHomeworkCard','rpDailyReport','rpSelfAttendance','rpAccountCard','rpAppHome','rpSchoolNotices','rpFeeOffice'])assert(await q.locator('#'+id).isHidden(),id);await q.waitForSelector('#rpDriverShareStart:enabled');await q.locator('#rpDriverShareStart').click();await q.getByText(/Sharing live location with your school admin/).waitFor();
   await p.locator('#driverLocationRefresh').click();await p.getByText('● Live location',{exact:true}).waitFor();await p.getByRole('button',{name:'View live map'}).click();await p.waitForSelector('#driverLocationMapWrap[open] #driverLocationMap .leaflet-interactive');assert(await p.locator('#driverLocationMapGoogle').isVisible());await p.getByText('Near Market Road, Market Area, Test City, Test State',{exact:true}).waitFor();assert.equal(await p.locator('#driverLocationMap .leaflet-container').count(),0);await p.waitForSelector('#driverLocationMap .rf-driver-place-label');assert.match(await p.locator('#driverLocationNearby').innerText(),/km/);await p.locator('#driverLocationMapStreet').click();await p.locator('#driverLocationMapArea').click();
   // Confirm moving the driver's actual browser geolocation updates the open
   // admin modal without clicking Refresh or reopening the map.
   const originalLink=await p.locator('#driverLocationMapGoogle').getAttribute('href');
   await driver.setGeolocation({latitude:27.3414,longitude:77.7369,accuracy:15});
   await p.waitForFunction(old=>document.querySelector('#driverLocationMapGoogle').getAttribute('href')!==old&&document.querySelector('#driverLocationMapGoogle').href.includes('27.3414'),originalLink,{timeout:30000});
   assert(await p.locator('#driverLocationMapWrap').isVisible());assert(await p.locator('#driverLocationMapStatus').innerText().then(t=>t.includes('15 m')));assert.match(await p.locator('#driverLocationMotion').innerText(),/Moving/);await p.waitForFunction(()=>/^(Toward|Along) /.test(document.getElementById('driverLocationDirection').textContent),{},{timeout:35000});
   await p.locator('#driverLocationMapClose').click();await p.getByRole('button',{name:'View live location for QA Driver',exact:true}).click();await p.waitForSelector('#driverLocationMapWrap[open]');assert(await p.locator('#driverLocationMapGoogle').getAttribute('href').then(x=>x.includes('27.3414')));
   // Simulate a real browser network interruption longer than the pin TTL
   // without a wall-clock 90-second wait; keep the original duty consent.
   await driver.setOffline(true);await db.query("UPDATE driver_live_locations SET expires_at=now()-interval '1 second',captured_at=now()-interval '2 minutes',updated_at=now()-interval '2 minutes' WHERE user_email=$1",[a.email]);
   await p.locator('#driverLocationMapRefresh').click();await p.getByText(/has no recent GPS update/).waitFor();assert(await p.locator('#driverLocationMapGoogle').isHidden());assert(await q.locator('#rpDriverShareStop').isEnabled());
   await driver.setOffline(false);await driver.setGeolocation({latitude:27.3418,longitude:77.7369,accuracy:10});await p.waitForFunction(()=>document.querySelector('#driverLocationMapGoogle').href.includes('27.3418'),{},{timeout:35000});assert(await p.locator('#driverLocationMapGoogle').isVisible());assert(await q.locator('#rpDriverShareStart').isDisabled());
   await q.locator('#rpDriverShareStop').click();await q.getByText('Location sharing is off.',{exact:true}).waitFor();await p.locator('#driverLocationMapRefresh').click();await p.getByText(/is not currently sharing location/).waitFor();assert(await p.locator('#driverLocationMapGoogle').isHidden());await p.locator('#driverLocationMapClose').click();await p.getByText('○ Not sharing',{exact:true}).waitFor();await p.locator('#driverLocationAlert').waitFor({state:'visible'});assert.match(await p.locator('#driverLocationAlertText').innerText(),/QA Driver/);await p.locator('#driverLocationAlertDismiss').click();assert(await p.locator('#driverLocationAlert').isHidden());await p.locator('#driverLocationRefresh').click();assert(await p.locator('#driverLocationAlert').isHidden());
   await q.evaluate(()=>{
    let serial=0,active=new Map();window.rfTestWatchCount=0;
    window.RFAndroidLocation={available:()=>true,watchPosition(ok,fail){const id=++serial;window.rfTestWatchCount++;const run=setTimeout(()=>ok({coords:{latitude:27.3402+id/10000,longitude:77.7369,accuracy:20},timestamp:Date.now()}),100);const deadline=id===1?setTimeout(()=>fail({code:3,message:'GPS fix timed out'}),8500):null;active.set(id,[run,deadline]);return id;},clearWatch(id){for(const t of active.get(id)||[])clearTimeout(t);active.delete(id);}};
   });await q.locator('#rpDriverShareStart').click();await q.getByText(/Sharing live location with your school admin/).waitFor();await q.waitForFunction(()=>window.rfTestWatchCount===2,{},{timeout:15000});await q.getByText(/Sharing live location with your school admin/).waitFor();assert.equal((await read(a,d.id)).latitude,27.3404);
   await q.locator('#rpDriverShareStop').click();await p.locator('#driverLocationRefresh').click();await p.getByText('○ Not sharing',{exact:true}).waitFor();
   // Simulate the v3 native bridge lifecycle. The server API and older
   // Android/browser movement were exercised above; a live Android service
   // still needs a physical screen-off test.
   await q.evaluate(()=>{
    const fake=new MessageChannel();window.postMessage('resultforge-native-v3',location.origin,[fake.port2]);
   });
   await q.waitForTimeout(150);assert.equal(await q.evaluate(()=>window.RFAndroidDriverLocation.available()),false);
   await q.evaluate(()=>{
    window.rfNativeStarts=0;window.rfNativeStops=0;let running=false;
    const bridge=new MessageChannel();bridge.port1.onmessage=e=>{const j=JSON.parse(e.data);if(!/^[A-Za-z0-9_-]{43}$/.test(j.token)){bridge.port1.postMessage(JSON.stringify({id:j.id,ok:false,error:'Invalid test token'}));return;}
      if(j.type==='driver-sharing-start'){if(j.consent!==true)throw Error('Consent missing');window.rfNativeStarts++;running=true;}
      if(j.type==='driver-sharing-stop'){window.rfNativeStops++;running=false;}
      bridge.port1.postMessage(JSON.stringify({id:j.id,ok:true,data:{active:running,confirmed:running,message:running?'Live duty GPS sharing ON':'Location sharing is off.'}}));
    };
    // Mimic Android's native message event (no web WindowProxy source).
    window.dispatchEvent(new MessageEvent('message',{data:'resultforge-native-v3',origin:'null',source:null,ports:[bridge.port2]}));
   });
   await q.locator('#rpAppNav [data-view=driverLocation]').click();await q.locator('#rpDriverShareStart').click();await q.getByText('Live duty GPS sharing ON',{exact:true}).waitFor();
   await q.locator('#rpAppNav [data-view=driverAttendance]').click();await q.waitForSelector('#rpDriverAttendance');await q.locator('#rpAppNav [data-view=driverSalary]').click();await q.waitForSelector('#rpDriverSalary');assert.equal(await q.evaluate(()=>window.rfNativeStops),0);await q.locator('#rpAppNav [data-view=driverLocation]').click();
   await q.locator('#rpRefresh').click();assert.equal(await q.evaluate(()=>window.rfNativeStops),0);
   await q.locator('#rpAppNav [data-view=driverLocation]').click();assert(await q.locator('#rpDriverShareStart').isDisabled());await q.locator('#rpDriverShareStop').click();await q.getByText('Location sharing is off.',{exact:true}).waitFor();
   assert.deepEqual(await q.evaluate(()=>[window.rfNativeStarts,window.rfNativeStops]),[1,1]);
   await driver.close();await admin.close();console.log('PASS desktop admin navigation, desktop and Android driver-only navigation, non-driver workspace, map pin and explicit stop (GPS simulated)');
  }finally{await browser.close();}
 }
})().catch(e=>{console.error(e);process.exitCode=1;}).finally(()=>db.end());
