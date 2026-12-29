'use strict';
const assert=require('node:assert/strict'),{randomUUID}=require('node:crypto'),jpeg=require('jpeg-js'),{chromium}=require('playwright-core'),fs=require('node:fs');
assert.equal(process.env.RF_DISPOSABLE,'yes');
const base='http://127.0.0.1:'+process.env.PORT+'/',p='staff-attendance',embedding=Array(1024).fill(.5),model='human-3.3.6-faceres',face={photo:'data:image/jpeg;base64,'+jpeg.encode({width:100,height:100,data:Buffer.alloc(40000,220)},80).data.toString('base64'),consent:true,embedding,model};
async function call(path,method='GET',body,token='',status=200){const r=await fetch(base+'api/'+path,{method,headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},body:body===undefined?undefined:JSON.stringify(body)});const j=await r.json();assert.equal(r.status,status,path+' '+JSON.stringify(j));return j;}
(async()=>{
 fs.writeFileSync(process.env.RF_STAFF_TEST_CLOCK_FILE,'2026-12-28T03:30:00Z');
 const email=randomUUID()+'@example.invalid',pass=randomUUID();await call('auth/signup','POST',{email,pass,inviteCode:process.env.SIGNUP_CODE});const {token}=await call('auth/login','POST',{email,pass});const req=(path,m,b,status)=>call(path,m,b,token,status);
 const add=(role,code,extra={},status=200)=>req(p+'/staff','POST',{name:'QA '+code,role,code,...extra},status);
 const driver=await add(' Driver ','DRV'),peon=await add('pEoN','PEON');
 assert.equal(driver.enrolled,false);assert.equal(peon.enrolled,false);assert(driver.roll_number&&peon.roll_number);
 const enrolled=await add('Driver','HASPHOTO',face);assert.equal(enrolled.enrolled,true);
 await add('Peon','BADPHOTO',{photo:face.photo},400);
 await add('Driver','BADCONSENT',{...face,consent:false},400);
 await add('Teacher','TEACHER',{},400);
 await add('Receptionist','OTHER',{},400);
 await add('Teacher','CATDRIVER',{directoryCategory:'driver'},400);
 await add('Teacher','SECONDPEON',{secondaryRole:'Peon'},400);
 await add('','PRIMARYMISSING',{secondaryRole:'Driver'},400);
 const teacher=await add('Teacher','TEACHER',face);assert.equal(teacher.enrolled,true);
 const edited=await req(p+'/staff/'+driver.id+'/directory-profile','PUT',{role:'Teacher',primary:'Teacher',secondaryRole:'Teacher',directoryCategory:'teacher'});assert.equal(edited.role,'Driver');
 const state=await req(p);assert.equal(state.staff.length,4);assert.equal(state.staff.find(x=>x.id===driver.id).enrolled,false);
 await req(p+'/scan','POST',{staffId:driver.id,phase:'entry',model,frames:[{embedding,real:.9,live:.9},{embedding,real:.9,live:.9}]},400);
 await req(p+'/location','PUT',{latitude:27.17,longitude:78.03,radius:100});
 const c=await req('portal-admin/credential','POST',{role:'staff',memberId:driver.id,action:'reveal'});const login=await call('portal/login','POST',{role:'staff',rollNumber:driver.roll_number,password:c.password});assert.equal(c.password,driver.roll_number);await call('portal/password','POST',{password:'DriverTest1234!'},login.token,403);
 const self=await call('portal/self-attendance','GET',undefined,login.token);assert.equal(self.enrolled,false);assert.equal(self.entryAllowed,false);
 await call('portal/self-attendance/challenge','POST',{phase:'entry',location:{latitude:27.17,longitude:78.03,accuracy:10,timestamp:Date.now()}},login.token,409);
 await req(p+'/manual','PUT',{staffId:driver.id,date:'2026-12-28',status:'Present',entryTime:'09:00',note:'QA manual'});assert.equal((await req(p)).todayRecords.find(x=>x.staff_id===driver.id).status,'Present');
 await req(p+'/staff/'+peon.id+'/face','PUT',face);assert.equal((await req(p)).staff.find(x=>x.id===peon.id).enrolled,true);
 console.log('PASS API: optional Driver/Peon, encrypted enrollment remains supported, mandatory other roles, no category/secondary bypass, no primary edit, no unenrolled camera/self attendance, manual still works and later enrollment works.');
 const browser=await chromium.launch({executablePath:process.env.CHROME,args:[...(await import('@sparticuz/chromium')).default.args,'--no-sandbox']});
 try {
  const ctx=await browser.newContext({viewport:{width:390,height:844},userAgent:'Mozilla/5.0 (Linux; Android 15) AppleWebKit/537.36 Chrome/131.0 Mobile Safari/537.36 ResultForgeAndroid/1.0.2'});await ctx.route('**/*',r=>r.request().url().startsWith(base)?r.continue():r.abort());
  const page=await ctx.newPage(),errors=[];page.on('pageerror',e=>errors.push(e.message));await page.goto(base);await page.fill('#loginEmail',email);await page.fill('#loginPassword',pass);await page.click('#loginForm button[type=submit]');await page.waitForSelector('#rfAppBottom');await page.locator('.rf-app-update-secondary').click({timeout:2500}).catch(()=>{});
  await page.click('#rfAppBottom [data-group=staff]');await page.click('[data-rf-route=navStaffDatabaseBtn]');await page.waitForFunction(()=>document.querySelector('#staffDirectory').textContent.includes('QA DRV'));await page.click('#staffAddOpen');await page.fill('#staffAddForm [name=name]','QA UI driver');await page.fill('#staffAddForm [name=code]','UI1');await page.fill('#staffAddForm [name=role]','Teacher');assert(await page.locator('#staffAddSave').isDisabled());assert(await page.locator('#staffAddPhoto').evaluate(e=>e.required));
  for(const role of ['Driver','Peon']){await page.fill('#staffAddForm [name=role]',role);assert(await page.locator('#staffAddSave').isEnabled());assert.equal(await page.locator('#staffAddPhotoLabel').textContent(),'Staff photo (optional)');await page.setInputFiles('#staffAddPhoto',{name:'photo.jpg',mimeType:'image/jpeg',buffer:Buffer.from(face.photo.split(',')[1],'base64')});assert(await page.locator('#staffAddSave').isDisabled());await page.check('#staffAddConsent');assert(await page.locator('#staffAddSave').isEnabled());await page.setInputFiles('#staffAddPhoto',[]);await page.uncheck('#staffAddConsent');}
  await page.fill('#staffAddForm [name=role]','Peon');await page.click('#staffAddSave');await page.waitForFunction(()=>document.querySelector('#staffDirectory').textContent.includes('QA UI driver'));assert.equal((await req(p)).staff.find(x=>x.staff_code==='UI1').enrolled,false);
  assert.equal(errors.length,0,errors.join('\n'));console.log('PASS Android-sized browser: Teacher requires photo, Driver/Peon can omit it, an optional upload still requires consent, real UI save persists without enrollment.');
 } finally {await browser.close();}
})().catch(e=>{console.error(e);process.exitCode=1});
