'use strict';
const assert=require('node:assert/strict'),{randomUUID}=require('node:crypto'),{chromium}=require('playwright-core'),jpeg=require('jpeg-js');
assert.equal(process.env.RF_DISPOSABLE,'yes');
const base='http://127.0.0.1:'+(process.env.PORT||5091)+'/';
async function call(path,method='GET',body,auth={},expected=200){const r=await fetch(base+'api/'+path,{method,headers:{'Content-Type':'application/json',...auth},body:body===undefined?undefined:JSON.stringify(body)});const j=await r.json();assert.equal(r.status,expected,path+' '+JSON.stringify(j));return {j,cookie:r.headers.get('set-cookie')?.split(';')[0]};}
async function createSchool(label){
 const email=randomUUID()+'@example.invalid',pass=randomUUID();
 await call('auth/signup','POST',{email,pass,inviteCode:process.env.SIGNUP_CODE});
 const {j}=await call('auth/login','POST',{email,pass}),auth={Authorization:'Bearer '+j.token};
 const ids=[randomUUID(),randomUUID()];await call('students','POST',{students:ids.map((id,i)=>({id,studentName:'Pupil '+(i+1),fatherName:'Parent '+(i+1),motherName:'Mother',classSection:'5TH'}))},auth);
 const records=(await call('school-records','GET',undefined,auth)).j;await call('school-records','PUT',{version:records.version,payload:{...records.payload,classes:['5TH'],cards:[],templates:{},subjects:{'5TH':['Math','Art']},policy:{min:33,aggregate:35,required:true,rules:''}}},auth);
 const photo='data:image/jpeg;base64,'+jpeg.encode({width:100,height:100,data:Buffer.alloc(40000,220)},80).data.toString('base64');const staff=(await call('staff-attendance/staff','POST',{name:'Teacher '+label,code:'T1',role:'Teacher',photo,consent:true,embedding:Array(1024).fill(.5),model:'human-3.3.6-faceres'},auth)).j;
 const initial=(await call('portal-admin/credential','POST',{role:'staff',memberId:staff.id,action:'reveal'},auth)).j;
 const t=(await call('portal/login','POST',{role:'staff',rollNumber:staff.roll_number,password:initial.password})).j,sa={Authorization:'Bearer '+t.token},staffPass=staff.roll_number;await call('portal/password','POST',{password:'PersonalStaff-'+randomUUID()},sa,403);
 return {email,pass,auth,ids,roll:staff.roll_number,staffPass,sa};
}
(async()=>{
 const a=await createSchool('Keyboard'),studentPassword=(await call('portal-admin/credential','POST',{role:'student',memberId:a.ids[0],action:'issue'},a.auth)).j.password;
 const engine=(await import('@sparticuz/chromium')).default;
 const browser=await chromium.launch({executablePath:process.env.CHROME||await engine.executablePath(),args:[...engine.args,'--no-sandbox']});
 try{
  const newContext=()=>browser.newContext({viewport:{width:390,height:844},isMobile:true,hasTouch:true,userAgent:'Mozilla/5.0 (Linux; Android 15) AppleWebKit/537.36 Chrome/131.0 Mobile Safari/537.36 ResultForgeAndroid/1.1'});
  const open=async()=>{const ctx=await newContext();await ctx.route('**/*',r=>r.request().url().startsWith(base)?r.continue():r.abort());return ctx.newPage()};
  async function testTyping(page,nav,field,second){
   const input=page.locator(field).first();await input.waitFor();assert(await page.locator(nav).isVisible());
   await input.focus();assert(await page.locator(nav).isVisible(),'hardware keyboard/focus must not hide tabs');
   await page.setViewportSize({width:390,height:490});await page.waitForFunction(n=>getComputedStyle(document.querySelector(n)).display==='none',nav);
   await input.fill('42');assert.equal(await input.inputValue(),'42');
   if(second){await page.locator(second).first().focus();assert(!(await page.locator(nav).isVisible()),'tabs must stay hidden when moving between fields');}
   // Closing with the Android back button can restore height without blur.
   await page.setViewportSize({width:390,height:844});await page.waitForFunction(n=>getComputedStyle(document.querySelector(n)).display!=='none',nav);
   assert.equal(await input.inputValue(),'42');
   await page.setViewportSize({width:390,height:490});await page.waitForFunction(n=>getComputedStyle(document.querySelector(n)).display==='none',nav);
   await page.evaluate(()=>document.activeElement.blur());await page.waitForTimeout(100);assert(!(await page.locator(nav).isVisible()),'keep tabs hidden while keyboard closes');
   await page.setViewportSize({width:390,height:844});await page.waitForFunction(n=>getComputedStyle(document.querySelector(n)).display!=='none',nav);
   await page.setViewportSize({width:390,height:790});assert(await page.locator(nav).isVisible(),'small browser toolbar resize must not hide navigation');await page.setViewportSize({width:390,height:844});
   // Mobile Chrome can shrink the visual viewport rather than layout height.
   await input.focus();await page.evaluate(()=>{Object.defineProperty(visualViewport,'height',{configurable:true,get:()=>490});visualViewport.dispatchEvent(new Event('resize'));});
   await page.waitForFunction(n=>getComputedStyle(document.querySelector(n)).display==='none',nav);
   await page.evaluate(()=>{delete visualViewport.height;visualViewport.dispatchEvent(new Event('resize'));});
   await page.waitForFunction(n=>getComputedStyle(document.querySelector(n)).display!=='none',nav);
   await page.evaluate(()=>document.activeElement.blur());
  }
  const staff=await open();await staff.goto(base+'role-portal.html?role=staff');await staff.fill('#rpRollNumber',a.roll);await staff.fill('#rpPassword',a.staffPass);await staff.click('#rpLoginForm button[type=submit]');await staff.waitForSelector('#rpAppNav [data-view=marks]');await staff.click('#rpAppNav [data-view=marks]');await staff.locator('#rpStaffMarks .rf-marks-filters select').first().selectOption('5TH');await staff.locator('#rpStaffMarks select').nth(2).selectOption('Art');
  await testTyping(staff,'#rpAppNav','#rpStaffMarks .rf-marks-row:first-child input','#rpStaffMarks .rf-marks-row:nth-child(2) input');
  console.log('PASS staff marks: real portal navigation hidden while keyboard viewport shrinks; correct focus/typing/restoration');
  await staff.context().close();
  const student=await open();await student.goto(base+'role-portal.html?role=student');await student.fill('#rpStudentName','Pupil 1');await student.fill('#rpFatherName','Parent 1');await student.fill('#rpPassword',studentPassword);await student.click('#rpLoginForm button[type=submit]');await student.waitForSelector('#rpAppNav [data-view=profile]');await student.click('#rpAppNav [data-view=profile]');
  await testTyping(student,'#rpAppNav','#rpMissingFields [name=address]');console.log('PASS student profile typing');await student.context().close();
  const admin=await open();await admin.goto(base);await admin.fill('#loginEmail',a.email);await admin.fill('#loginPassword',a.pass);await admin.click('#loginForm button[type=submit]');await admin.waitForSelector('#rfAppBottom');await admin.click('#rfAppBottom [data-group=fees]');await admin.click('[data-rf-route=navShowUniformBtn]');await testTyping(admin,'#rfAppBottom','#extraFeeSearch');console.log('PASS admin uniform fee search typing');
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
  await admin.context().close();
 }finally{await browser.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
