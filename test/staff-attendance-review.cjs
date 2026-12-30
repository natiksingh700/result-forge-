'use strict';
const assert=require('node:assert/strict'),{randomUUID}=require('node:crypto'),jpeg=require('jpeg-js'),{chromium}=require('playwright-core'),fs=require('node:fs');
assert.equal(process.env.RF_DISPOSABLE,'yes');
const base='http://127.0.0.1:'+process.env.PORT+'/',model='human-3.3.6-faceres',embedding=Array(1024).fill(.5),face={photo:'data:image/jpeg;base64,'+jpeg.encode({width:100,height:100,data:Buffer.alloc(40000,220)},80).data.toString('base64'),consent:true,embedding,model};
const frames=[{embedding,real:.9,live:.9},{embedding,real:.9,live:.9}],pos=(accuracy=185,latitude=27.17,longitude=78.03)=>({latitude,longitude,accuracy,timestamp:Date.now()});
async function call(path,method='GET',body,token='',expected=200){const r=await fetch(base+'api/'+path,{method,headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},body:body===undefined?undefined:JSON.stringify(body)});const j=await r.json();assert.equal(r.status,expected,path+' '+JSON.stringify(j));return j;}
async function school(){
 const email=randomUUID()+'@example.invalid',pass=randomUUID();await call('auth/signup','POST',{email,pass,inviteCode:process.env.SIGNUP_CODE});const {token}=await call('auth/login','POST',{email,pass});
 const req=(path,m,b,s)=>call('staff-attendance'+path,m,b,token,s);
 await req('/location','PUT',{latitude:27.17,longitude:78.03,radius:100});
 const add=async(name,code)=>{const p=await req('/staff','POST',{name,code,role:'Teacher',...face});const login=await call('portal/login','POST',{role:'staff',rollNumber:p.roll_number,password:p.roll_number});return {...p,token:login.token,req:(path,m,b,s)=>call('portal/self-attendance'+path,m,b,login.token,s)};};
 return {email,pass,token,req,teacher:await add('QA Review Teacher','R1'),other:await add('QA Review Other','R2'),third:await add('QA Review Third','R3')};
}
const clock=v=>fs.writeFileSync(process.env.RF_STAFF_TEST_CLOCK_FILE,v);
(async()=>{
 clock('2026-12-28T03:30:00Z');const a=await school(),b=await school(),t=a.teacher;
 await t.req('/challenge','POST',{phase:'entry',location:pos()},422);
 await t.req('/challenge','POST',{phase:'entry',review:true,location:pos(185,0,0)},403);
 await t.req('/challenge','POST',{phase:'entry',review:true,location:pos(10)},409);
 const challenge=(await t.req('/challenge','POST',{phase:'entry',review:true,location:pos()})).challenge;
 await t.req('/scan','POST',{phase:'entry',location:pos(10),frames,challenge,model},422);
 await a.other.req('/scan','POST',{phase:'entry',review:true,frames,challenge,model},422);
 await t.req('/scan','POST',{phase:'entry',review:true,frames:frames.map(f=>({...f,embedding:Array(1024).fill(40)})),challenge,model},422);
 const request=await t.req('/scan','POST',{phase:'entry',review:true,frames,challenge,model});assert(request.reviewRequested);assert(!request.selfAttendance.record);assert.equal(request.selfAttendance.reviews[0].status,'pending');
 const again=await t.req('/scan','POST',{phase:'entry',review:true,frames,challenge,model});assert(again.already);
 const pending=(await a.req('')).pendingReviews;assert.equal(pending.length,1);assert.equal(pending[0].staff_id,t.id);assert.equal((await b.req('')).pendingReviews.length,0);
 const decision={staffId:t.id,date:'2026-12-28',phase:'entry',decision:'approve',confirmPresence:true};
 await b.req('/review','POST',decision,404);
 await a.req('/review','POST',{...decision,confirmPresence:false},400);
 // After entry cutoff approved request keeps the original time; pending is not an absence.
 clock('2026-12-28T09:10:00Z');assert(!(await t.req('')).record);
 const approved=await a.req('/review','POST',decision);assert.equal(Date.parse(approved.record.entry_at),Date.parse('2026-12-28T03:30:00Z'));assert.equal(approved.record.status,'Present');
 await a.req('/review','POST',decision,409);assert.equal((await t.req('')).reviews[0].status,'approved');
 const departureChallenge=(await t.req('/challenge','POST',{phase:'departure',review:true,location:pos()})).challenge;
 const departure=await t.req('/scan','POST',{phase:'departure',review:true,frames,challenge:departureChallenge,model});assert(departure.reviewRequested);assert(!departure.selfAttendance.record.departure_at);
 const complete=await a.req('/review','POST',{...decision,phase:'departure'});assert(complete.record.departure_at);assert.equal(complete.record.day_result,'Full Day');
 clock('2026-12-29T03:30:00Z');const c=(await a.other.req('/challenge','POST',{phase:'entry',review:true,location:pos()})).challenge;
 await a.other.req('/scan','POST',{phase:'entry',review:true,frames,challenge:c,model});
 await a.req('/review','POST',{staffId:a.other.id,date:'2026-12-29',phase:'entry',decision:'reject'});
 assert.equal((await a.other.req('')).reviews[0].status,'rejected');assert(!(await a.other.req('')).record);
 const backup=await call('school-backup','GET',undefined,a.token);assert.equal(backup.archive.data.staff_attendance_review_requests.length,3);
 assert(!JSON.stringify(backup.archive.data.staff_attendance_review_requests).includes('27.17'));assert(!JSON.stringify(backup.archive.data.staff_attendance_review_requests).includes('embedding'));
 assert.deepEqual((await call('school-restore','POST',backup,a.token,201)).conflicts,[]);
 console.log('PASS weak GPS review, outside/precise refusal, wrong face/session rejection, pending not marked, no duplicates, cross-school denial, post-cutoff approval keeps original entry/departure, rejection, backup privacy');
 if(!process.env.CHROME)return;
 const engine=(await import('@sparticuz/chromium')).default;const browser=await chromium.launch({executablePath:process.env.CHROME,args:[...engine.args,'--use-fake-device-for-media-stream','--use-fake-ui-for-media-stream']});
 try{
  const staff=await browser.newContext({viewport:{width:390,height:844},isMobile:true,hasTouch:true,userAgent:'Mozilla/5.0 (Linux; Android 15) AppleWebKit/537.36 Chrome/131 Mobile Safari/537.36 ResultForgeAndroid/1.1',geolocation:{latitude:27.17,longitude:78.03,accuracy:185},permissions:['camera','geolocation']});
  await staff.route('**/*',r=>r.request().url().startsWith(base)?r.continue():r.abort());
  await staff.addInitScript(()=>{window.Human={Human:class{constructor(config){this.config=config;}async init(){}async load(){}async detect(){return {face:[{embedding:Array(1024).fill(.5),real:.9,live:.9,box:[0,0,300,300]}]};}}};});
  const p=await staff.newPage();await p.goto(base+'role-portal.html?role=staff');await p.fill('[name=rollNumber]',a.third.roll_number);await p.fill('#rpPassword',a.third.roll_number);await p.click('#rpLoginForm button[type=submit]');await p.waitForSelector('#rpAppNav');await p.locator('#rpAppNav [data-view=selfAttendance]').click();await p.waitForFunction(()=>!document.getElementById('rpSelfStart').disabled);await p.click('#rpSelfStart');await p.waitForFunction(()=>!document.getElementById('rpSelfEntry').disabled);await p.click('#rpSelfEntry');await p.waitForSelector('#rpSelfReview');await p.click('#rpSelfReview');await p.waitForFunction(()=>document.getElementById('rpSelfReviewStatus').textContent.includes('Awaiting school admin approval'));assert(!(await a.third.req('')).record);
  const ad=await browser.newContext({viewport:{width:1100,height:800}});await ad.route('**/*',r=>r.request().url().startsWith(base)?r.continue():r.abort());const admin=await ad.newPage();await admin.goto(base);await admin.fill('#loginEmail',a.email);await admin.fill('#loginPassword',a.pass);await admin.click('#loginForm button[type=submit]');await admin.waitForSelector('#mainAppWrapper',{state:'visible'});await admin.click('#navStaffSectionBtn');await admin.click('#navStaffAttendanceBtn');await admin.waitForSelector('#staffReviewPanel');assert.match(await admin.locator('#staffReviewPanel').innerText(),/QA Review Third/);admin.once('dialog',d=>d.accept());await admin.getByRole('button',{name:'Approve attendance'}).click();await admin.waitForFunction(()=>document.getElementById('staffReviewPanel').hidden);
  await p.click('#rpSelfRefresh');await p.waitForFunction(()=>document.getElementById('rpSelfReviewStatus').textContent.includes('Approved'));assert((await a.third.req('')).record.entry_at);
  console.log('PASS Android staff weak 185m GPS request, admin browser approval, staff refresh, original timestamp');
  // A pending entry must not become an automatic absence on a working day.
  const pendingChallenge=(await a.teacher.req('/challenge','POST',{phase:'entry',review:true,location:pos()})).challenge;
  await a.teacher.req('/scan','POST',{phase:'entry',review:true,frames,challenge:pendingChallenge,model});
  clock('2026-12-29T09:10:00Z');
  assert(!(await a.teacher.req('')).record);
  await a.req('/review','POST',{staffId:a.teacher.id,date:'2026-12-29',phase:'entry',decision:'reject'});
  assert.equal((await a.teacher.req('')).record.status,'Absent');
  console.log('PASS pending entry is not automatically marked absent; rejected request follows existing working-day rule');
  clock('2026-12-30T03:30:00Z');
  await a.req('/location','PUT',{latitude:27.17,longitude:78.03,radius:200});
  assert.equal((await a.third.req('')).locationAccuracyLimit,200);
  await p.click('#rpSelfRefresh');await p.waitForFunction(()=>document.getElementById('rpSelfState').textContent.includes('2026-12-30'));
  await p.click('#rpSelfStart');await p.waitForFunction(()=>!document.getElementById('rpSelfEntry').disabled);
  await p.click('#rpSelfEntry');await p.waitForFunction(()=>document.getElementById('rpSelfAttendanceMessage').textContent.includes('marked successfully'),{},{timeout:30000});
  assert((await a.third.req('')).record.entry_at);
  assert.deepEqual((await a.third.req('')).reviews,[]);
  // Even with the larger accuracy limit, a 185 m estimate centred 22 m
  // from the pin crosses the 200 m campus circle and is never auto-marked.
  const near=pos(185,27.1702);
  await a.teacher.req('/challenge','POST',{phase:'entry',location:near},403);
  const good=(await a.teacher.req('/challenge','POST',{phase:'entry',location:pos(185)})).challenge;
  await a.teacher.req('/scan','POST',{phase:'entry',location:near,frames,challenge:good,model},403);
  assert(!(await a.teacher.req('')).record);
  const rc=(await a.teacher.req('/challenge','POST',{phase:'entry',review:true,location:near})).challenge;
  const rr=await a.teacher.req('/scan','POST',{phase:'entry',review:true,frames,challenge:rc,model});assert(rr.reviewRequested);assert(!rr.selfAttendance.record);
  console.log('PASS actual Android 185m on 200m campus automatically marks only if entire area fits; boundary blocked at challenge and scan, supervised review retained');
  // School admin chooses Flexible in the actual settings UI, no other school changes.
  await admin.click('#navStaffRulesBtn');await admin.waitForSelector('#staffLocationForm select[name=verificationMode]:enabled');
  await admin.selectOption('#staffLocationForm select[name=verificationMode]','flexible');
  await admin.fill('#staffLocationForm input[name=radius]','200');
  admin.once('dialog',d=>d.accept());await admin.locator('#staffLocationForm button[type=submit]').click();
  await admin.waitForFunction(()=>document.getElementById('staffLocationCurrent').textContent.includes('Flexible GPS'));
  assert.equal((await a.req('')).schoolLocation.verificationMode,'flexible');
  assert.equal((await b.req('')).schoolLocation.verificationMode,undefined);
  assert.equal((await a.other.req('')).locationVerificationMode,'flexible');
  // Old cached clients saving only coordinates must preserve the choice.
  await a.req('/location','PUT',{latitude:27.17,longitude:78.03,radius:200});
  assert.equal((await a.req('')).schoolLocation.verificationMode,'flexible');
  const near196=pos(200,27.17176);
  await a.other.req('/challenge','POST',{phase:'entry',location:pos(200,27.17181)},403);
  await a.other.req('/challenge','POST',{phase:'entry',location:pos(201)},422);
  const token=(await a.other.req('/challenge','POST',{phase:'entry',location:near196})).challenge;
  await a.other.req('/scan','POST',{phase:'entry',location:pos(200,27.17181),frames,challenge:token,model},403);
  const mark=await a.other.req('/scan','POST',{phase:'entry',location:near196,frames,challenge:token,model});
  assert(mark.flexibleUncertainty);assert.equal(mark.record.status,'Present');assert.match(mark.record.note,/Flexible GPS entry/);
  assert(!JSON.stringify(mark).includes('27.17176'));
  // The user can restore strict mode and any prior flexible challenge is invalid.
  const teacherToken=(await a.teacher.req('/challenge','POST',{phase:'entry',location:near196})).challenge;
  await a.req('/location','PUT',{latitude:27.17,longitude:78.03,radius:200,verificationMode:'strict'});
  await a.teacher.req('/scan','POST',{phase:'entry',location:pos(10),frames,challenge:teacherToken,model},422);
  await a.teacher.req('/challenge','POST',{phase:'entry',location:near196},403);
  console.log('PASS school-specific Flexible admin UI, old clients preserve choice, 196m/200m recorded with clear uncertainty note, outside/stale rejected, other school unaffected, strict restore invalidates prior challenge');
  clock('2026-12-31T03:30:00Z');
  await admin.selectOption('#staffLocationForm select[name=verificationMode]','flexible');
  await admin.fill('#staffLocationForm input[name=radius]','200');
  await admin.fill('#staffLocationForm input[name=maxAccuracy]','300');
  admin.once('dialog',d=>d.accept());await admin.locator('#staffLocationForm button[type=submit]').click();
  await admin.waitForFunction(()=>document.getElementById('staffLocationCurrent').textContent.includes('accuracy limit 300 m'));
  assert.equal((await a.req('')).schoolLocation.radius,200);
  assert.equal((await a.req('')).schoolLocation.maxAccuracy,300);
  assert.equal((await b.req('')).schoolLocation.maxAccuracy,undefined);
  await a.req('/location','PUT',{latitude:27.17,longitude:78.03,radius:200});
  assert.equal((await a.req('')).schoolLocation.maxAccuracy,300);
  const loose={...near196,accuracy:225,timestamp:Date.now()};
  await a.third.req('/challenge','POST',{phase:'entry',location:{...loose,latitude:27.17181}},403);
  await a.third.req('/challenge','POST',{phase:'entry',location:{...loose,accuracy:301}},422);
  await staff.setGeolocation({latitude:near196.latitude,longitude:near196.longitude,accuracy:225});
  await p.click('#rpSelfRefresh');await p.waitForFunction(()=>document.getElementById('rpSelfState').textContent.includes('2026-12-31')&&document.getElementById('rpSelfGPSMode').textContent.includes('Flexible'));
  await p.click('#rpSelfStart');await p.waitForFunction(()=>!document.getElementById('rpSelfEntry').disabled);await p.click('#rpSelfEntry');
  await p.waitForFunction(()=>document.getElementById('rpSelfAttendanceMessage').textContent.includes('Flexible GPS estimate accepted'),{},{timeout:30000});
  const actual=(await a.third.req('')).record;assert.equal(actual.status,'Present');assert.match(actual.note,/Flexible GPS entry/);
  clock('2026-12-31T09:10:00Z');
  const dc=(await a.third.req('/challenge','POST',{phase:'departure',location:loose})).challenge;
  const end=await a.third.req('/scan','POST',{phase:'departure',location:loose,frames,challenge:dc,model});assert.match(end.record.note,/Flexible GPS entry.*Flexible GPS departure/);assert(end.record.departure_at);
  console.log('PASS actual Android 196m distance/225m accuracy with unchanged 200m radius and 300m accuracy allowance, automatic entry and departure, record explicitly notes flexible GPS');



 }finally{await browser.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
