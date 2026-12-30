'use strict';
const assert=require('node:assert/strict'),{randomUUID}=require('node:crypto'),jpeg=require('jpeg-js'),{chromium}=require('playwright-core'),fs=require('node:fs');
assert.equal(process.env.RF_DISPOSABLE,'yes');
const base='http://127.0.0.1:'+(process.env.PORT||5093)+'/',api=base+'api/',model='human-3.3.6-faceres',embedding=Array(1024).fill(.5),wrong=Array(1024).fill(40),face={photo:'data:image/jpeg;base64,'+jpeg.encode({width:100,height:100,data:Buffer.alloc(40000,220)},80).data.toString('base64'),consent:true,embedding,model};
async function call(path,method='GET',body,token='',expected=200){const r=await fetch(api+path,{method,headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},body:body===undefined?undefined:JSON.stringify(body)});const j=await r.json();assert.equal(r.status,expected,path+' '+JSON.stringify(j));return j;}
async function school(name){
 const email=randomUUID()+'@example.invalid',pass=randomUUID();await call('auth/signup','POST',{email,pass,inviteCode:process.env.SIGNUP_CODE});const {token}=await call('auth/login','POST',{email,pass});const req=(p,m,b,s)=>call(p,m,b,token,s);
 await req('settings','POST',{school_name:name});
 const add=async(name,code,role)=>req('staff-attendance/staff','POST',{name,code,role,...face});
 const teacher=await add('QA Teacher','T1','Teacher'),driver=await add('QA Driver','D1','Bus Driver'),peon=await add('QA Peon','P1','Peon'),other=await add('QA Clerk','C1','Clerk');
 const staff=async(p)=>{const c=await req('portal-admin/credential','POST',{role:'staff',memberId:p.id,action:'reveal'});const login=await call('portal/login','POST',{role:'staff',rollNumber:p.roll_number,password:c.password});const personal=p.roll_number;assert.equal(c.password,personal);await call('portal/password','POST',{password:'MyPrivatePass123!'},login.token,403);return {...p,token:login.token,personal,req:(path,m,b,s)=>call('portal/self-attendance'+path,m,b,login.token,s)};};
 return {email,pass,token,req,teacher:await staff(teacher),driver:await staff(driver),peon,other};
}
const pos=(latitude=27.17,longitude=78.03,accuracy=10,timestamp=Date.now())=>({latitude,longitude,accuracy,timestamp});
const frames=(v=embedding)=>[{embedding:v,real:.9,live:.9},{embedding:v,real:.9,live:.9}];
(async()=>{
 fs.writeFileSync(process.env.RF_STAFF_TEST_CLOCK_FILE,'2026-12-28T03:30:00Z');
 const a=await school('QA School A'),b=await school('QA School B'),t=a.teacher,d=a.driver;
 assert.equal((await t.req('')).configured,false);
 await t.req('/challenge','POST',{phase:'entry',location:pos()},409);
 await a.req('staff-attendance/location','PUT',{latitude:27.17,longitude:78.03,radius:100});
 await b.req('staff-attendance/location','PUT',{latitude:25,longitude:75,radius:100});
 assert(!(await t.req('')).schoolLocation);assert.equal((await t.req('')).entryAllowed,true);assert.equal((await t.req('')).locationAccuracyLimit,100);
 await t.req('/challenge','POST',{phase:'entry',location:pos(0,0)},403);
 await t.req('/challenge','POST',{phase:'entry',location:pos(27.17,78.03,101)},422);
 await t.req('/challenge','POST',{phase:'entry',location:pos(27.17,78.03,10,Date.now()-90000)},422);
 await t.req('/challenge','POST',{phase:'entry',location:pos(),staffId:d.id},400);
 await b.teacher.req('/challenge','POST',{phase:'entry',location:pos()},403);
 await t.req('/scan','POST',{phase:'entry',location:pos(),frames:frames(),model},422);
 const {challenge}=await t.req('/challenge','POST',{phase:'entry',location:pos()});
 await d.req('/scan','POST',{phase:'entry',location:pos(),frames:frames(),model,challenge},422);
 await t.req('/scan','POST',{phase:'entry',location:pos(),frames:frames(wrong),model,challenge},422);
 await t.req('/scan','POST',{phase:'entry',location:pos(0,0),frames:frames(),model,challenge},403);
 await t.req('/scan','POST',{phase:'entry',location:pos(),frames:[frames()[0]],model,challenge},400);
 assert(!(await t.req('')).record);
 const moderate=frames().map(f=>({...f,real:.52,live:.57}));
 await t.req('/scan','POST',{phase:'entry',location:pos(),frames:[moderate[0],{...moderate[1],real:.49}],model,challenge},400);
 await t.req('/scan','POST',{phase:'entry',location:pos(),frames:moderate.map(x=>({...x,embedding:wrong})),model,challenge},422);
 const weak=[.80,.805,.81].map(v=>({embedding:Array(1024).fill(v),real:.52,live:.57}));
 await t.req('/scan','POST',{phase:'entry',location:pos(),frames:[{...weak[0],embedding:Array(1024).fill(.82)},{...weak[1],embedding:Array(1024).fill(.83)}],model,challenge},422);
 await t.req('/scan','POST',{phase:'entry',location:pos(),frames:[weak[0],{...weak[1],embedding:wrong}],model,challenge},422);
 const entry=await t.req('/scan','POST',{phase:'entry',location:pos(),frames:[weak[2],{...weak[1],embedding:Array(1024).fill(.82)}],model,challenge});
 assert.equal(entry.record.staff_id,t.id);assert(entry.record.entry_at);assert.equal(entry.record.status,'Present');assert(entry.selfAttendance.departureAllowed);
 assert.equal((await a.req('staff-attendance')).todayRecords.find(r=>r.staff_id===t.id).entry_at,entry.record.entry_at);
 assert(!(await b.req('staff-attendance')).todayRecords.length);
 // Entry nonce not transferable to departure, and duplicate entry doesn't make another record.
 await t.req('/scan','POST',{phase:'departure',location:pos(),frames:frames(),model,challenge},422);
 const dc=(await t.req('/challenge','POST',{phase:'departure',location:pos()})).challenge;
 fs.writeFileSync(process.env.RF_STAFF_TEST_CLOCK_FILE,'2026-12-28T09:15:00Z');
 const departure=await t.req('/scan','POST',{phase:'departure',location:pos(),frames:frames(),model,challenge:dc});assert.equal(departure.record.day_result,'Full Day');
 assert((await a.req('staff-attendance')).todayRecords.find(r=>r.staff_id===t.id).departure_at);
 const archive=await a.req('school-backup');assert.equal(archive.archive.data.staff_attendance_rules[0].school_location.radius,100);
 assert(!JSON.stringify(departure).includes('27.17'));assert.deepEqual((await a.req('school-restore','POST',archive,201)).conflicts,[]);
 console.log('PASS API: no setup, stale/missing/low-accuracy/off-site location rejected, own session/phase-bound nonce, wrong face/single frame rejected, same school register entry/departure and Full Day, other-school isolation, backup and no staff coordinates returned.');
 // Reopen the fixed morning for a different fixture account, using actual
 // browser login, camera pipeline with mock face model and device geolocation.
 fs.writeFileSync(process.env.RF_STAFF_TEST_CLOCK_FILE,'2026-12-29T03:30:00Z');
 if(process.env.CHROME){
 const browser=await chromium.launch({executablePath:process.env.CHROME,args:[...require('@sparticuz/chromium').default.args,'--use-fake-device-for-media-stream','--use-fake-ui-for-media-stream']});
 try{
  const ac=await browser.newContext({viewport:{width:1100,height:800}});await ac.route('**/*',r=>r.request().url().startsWith(base)?r.continue():r.abort());const admin=await ac.newPage();await admin.goto(base);await admin.fill('#loginEmail',a.email);await admin.fill('#loginPassword',a.pass);await admin.click('#loginForm button[type=submit]');await admin.waitForSelector('#mainAppWrapper',{state:'visible'});await admin.click('#navStaffSectionBtn');await admin.waitForSelector('#navStaffAttendanceBtn',{state:'visible'});
  await admin.click('#navStaffAttendanceBtn');await admin.waitForFunction(()=>document.getElementById('staffDate').max==='2026-12-29');await admin.evaluate(()=>document.getElementById('staffToday').click());await admin.waitForFunction(()=>!!document.querySelector('#staffList').textContent.includes('QA Teacher'));await admin.locator('#staffDailyDetails summary').click();
  for(const [category,name] of [['teacher','QA Teacher'],['driver','QA Driver'],['peon','QA Peon'],['other','QA Clerk']]){await admin.locator('#staffCategoryTabs [data-category='+category+']').click();assert.equal(await admin.locator('#staffList tr').count(),1);assert.match(await admin.locator('#staffList').innerText(),new RegExp(name));}
  await admin.locator('#staffCategoryTabs [data-category=all]').click();assert.equal(await admin.locator('#staffList tr').count(),4);
  const c=await browser.newContext({viewport:{width:390,height:844},userAgent:'Mozilla/5.0 (Linux; Android 15) AppleWebKit/537.36 Chrome/131.0 Mobile Safari/537.36 ResultForgeAndroid/1.1',geolocation:{latitude:27.17,longitude:78.03,accuracy:150},permissions:['camera','geolocation']});await c.route('**/*',r=>r.request().url().startsWith(base)?r.continue():r.abort());
  await c.addInitScript(()=>{window.qaFaceAttempts=0;window.Human={Human:class{constructor(config){this.config=config;}async init(){}async load(){}async detect(){const n=++window.qaFaceAttempts;return {face:[{embedding:Array(1024).fill(n===6?.81:.83),real:n<=3?.35:.52,live:n<=3?.35:.57,box:[0,0,300,300]}]};}}};});
  const p=await c.newPage();await p.goto(base+'role-portal.html?role=staff');await p.fill('[name=rollNumber]',d.roll_number);await p.fill('#rpPassword',d.personal);await p.click('#rpLoginForm button[type=submit]');await p.waitForSelector('#rpAppNav');await p.locator('#rpAppNav [data-view=selfAttendance]').click();try{await p.waitForFunction(()=>!document.getElementById('rpSelfStart').disabled);}catch(e){console.log(await p.locator('#rpSelfAttendance').innerText());throw e;}assert(await p.locator('#rpSelfAttendance').isVisible());
  const native=process.env.RF_NATIVE_GPS_TEST==='yes';
  if(native){
   await p.evaluate(()=>{
    window.nativeMessages=[];window.nativeAutoAccurate=false;
    const ch=new MessageChannel();
    window.gpsEmit=(id,accuracy,latitude=27.17)=>ch.port1.postMessage(JSON.stringify({type:'native-location',watchId:id,position:{coords:{latitude,longitude:78.03,accuracy},timestamp:Date.now()}}));
    ch.port1.onmessage=e=>{const j=JSON.parse(e.data);nativeMessages.push(j);ch.port1.postMessage(JSON.stringify({id:j.id,ok:true}));if(j.type==='location-start')gpsEmit(j.watchId,nativeAutoAccurate?8:150);};
    window.postMessage('resultforge-native-v2','*',[ch.port2]);
   });
   await p.waitForFunction(()=>window.RFAndroidLocation.available());
  }
  assert(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+2));await p.click('#rpSelfStart');await p.waitForFunction(()=>!document.getElementById('rpSelfEntry').disabled);
  let challengeRequests=0;
  p.on('request',r=>{if(r.url().endsWith('/self-attendance/challenge'))challengeRequests++;});
  await p.click('#rpSelfEntry');await p.waitForFunction(()=>document.getElementById('rpSelfAttendanceMessage').textContent.includes('150 m'));
  assert.equal(challengeRequests,0);
  await p.click('#rpSelfStop');await p.waitForFunction(()=>document.getElementById('rpSelfAttendanceMessage').textContent.includes('Camera stopped'));
  assert.equal(challengeRequests,0);assert(!(await d.req('')).record);if(native)await p.waitForFunction(()=>nativeMessages.some(m=>m.type==='location-stop'));
  await p.click('#rpSelfStart');await p.waitForFunction(()=>!document.getElementById('rpSelfEntry').disabled);
  await p.click('#rpSelfEntry');await p.waitForFunction(()=>document.getElementById('rpSelfAttendanceMessage').textContent.includes('150 m'));
  assert.equal(challengeRequests,0);
  if(native){
   await p.evaluate(()=>gpsEmit(nativeMessages.filter(m=>m.type==='location-start').at(-1).watchId,10,27.17085));
   await p.waitForFunction(()=>document.getElementById('rpSelfAttendanceMessage').textContent.includes('approved radius 100 m'));
   assert.equal(challengeRequests,1);assert(!(await d.req('')).record);
   await p.waitForTimeout(1100);
   await p.evaluate(()=>{nativeAutoAccurate=true;gpsEmit(nativeMessages.filter(m=>m.type==='location-start').at(-1).watchId,8);});
  }else await c.setGeolocation({latitude:27.17,longitude:78.03,accuracy:8});
  await p.waitForFunction(()=>document.getElementById('rpSelfAttendanceMessage').textContent.includes('marked successfully'),{},{timeout:30000});
  assert.equal(challengeRequests,native?2:1);assert.equal(await p.evaluate(()=>window.qaFaceAttempts),7,'recover automatically from first three unclear frames and sample four positive frames');if(native){await p.waitForFunction(()=>nativeMessages.filter(m=>m.type==='location-start').length===3&&nativeMessages.filter(m=>m.type==='location-stop').length===3);}
  const live=await a.req('staff-attendance');assert(live.todayRecords.find(r=>r.staff_id===d.id)?.entry_at);
  await admin.bringToFront();await admin.locator('#staffCategoryTabs [data-category=driver]').click();try{await admin.waitForFunction(()=>document.querySelector('#staffList').textContent.includes('Awaiting departure'),{},{timeout:25000});}catch(e){console.log(await admin.locator('#staffList').innerText(),await admin.locator('#staffDate').inputValue());throw e;}
  assert.equal(await admin.locator('#staffList tr').count(),1);
  console.log('PASS '+(native?'native location bridge (mock provider)':'Android-UA browser fallback')+': actual login, own attendance tab, camera + coarse GPS rejection, cancellation and automatic precise GPS recovery + one matching reference and consistent second live frame, same admin register automatic refresh, all role categories, mobile overflow check.');
 }finally{await browser.close();}
 }
})().catch(e=>{console.error(e);process.exitCode=1;});
