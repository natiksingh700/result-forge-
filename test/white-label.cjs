'use strict';
const assert=require('node:assert/strict'),{randomUUID}=require('node:crypto'),{chromium}=require('playwright-core'),jpeg=require('jpeg-js');
assert.equal(process.env.RF_DISPOSABLE,'yes');
const base='http://127.0.0.1:'+(process.env.PORT||5091),owner=process.env.RF_PLATFORM_OWNER_EMAIL,password='OwnerTest-password-very-secure!';
let cookie='';
async function req(path,method='GET',body,token='',status=200,headers={}){
 const opts={method,headers:{Authorization:'Bearer '+token,'Content-Type':'application/json',...headers},body:body===undefined?undefined:JSON.stringify(body),redirect:'manual'};
 const r=headers.Host?await new Promise((resolve,reject)=>{const q=require('node:http').request(base+path,{method,headers:opts.headers},res=>{let chunks=[];res.on('data',c=>chunks.push(c));res.on('end',()=>resolve({status:res.statusCode,text:async()=>Buffer.concat(chunks).toString(),headers:{get:k=>res.headers[k]}}));});q.on('error',reject);q.end(opts.body);}):await fetch(base+path,opts);
 let data;const tx=await r.text();try{data=JSON.parse(tx);}catch{data=tx;}
 assert.equal(r.status,status,path+' '+(typeof data==='string'?data.slice(0,500):JSON.stringify(data)));
 return {data,r};
}
async function control(p,m='GET',b,s=200){const x=await req('/api/platform-control/'+p,m,b,'',s,cookie?{Cookie:cookie}:{});const c=x.r.headers.get('set-cookie')?.match(/rf_platform_session=[^;,]+/);if(c)cookie=c[0];return x.data;}
async function school(label){
 const email=randomUUID()+'@example.invalid',pass=randomUUID();
 await req('/api/auth/signup','POST',{email,pass,inviteCode:process.env.SIGNUP_CODE});const {data:{token}}=await req('/api/auth/login','POST',{email,pass});
 await req('/api/settings','POST',{school_name:label},token);
 const pupil={id:randomUUID(),studentName:'Same Child',fatherName:'Same Father',classSection:'5TH'};
 await req('/api/students','POST',{students:[pupil]},token);
 const {data:creds}=await req('/api/portal-admin/credential','POST',{role:'student',memberId:pupil.id,action:'issue'},token);
 const student={role:'student',studentName:pupil.studentName,fatherName:pupil.fatherName,password:creds.password};
 const {data:studentSession}=await req('/api/portal/login','POST',student);
 const photo='data:image/jpeg;base64,'+jpeg.encode({width:100,height:100,data:Buffer.alloc(40000,220)},80).data.toString('base64');
 const {data:staff}=await req('/api/staff-attendance/staff','POST',{name:'Same Teacher',code:'T1',role:'Teacher',photo,consent:true,embedding:Array(1024).fill(.5),model:'human-3.3.6-faceres'},token);
 const {data:initial}=await req('/api/portal-admin/credential','POST',{role:'staff',memberId:staff.id,action:'reveal'},token);
 const {data:staffSession}=await req('/api/portal/login','POST',{role:'staff',rollNumber:staff.roll_number,password:initial.password});assert.equal(initial.password,staff.roll_number);await req('/api/portal/password','POST',{password:'TeachPassword12345!'},staffSession.token,403);

 return {email,pass,token,student,studentToken:studentSession.token,staff:{role:'staff',rollNumber:staff.roll_number,password:staff.roll_number},staffToken:staffSession.token,photo};
}
(async()=>{
 const a=await school('Test Alpha'),b=await school('Test Beta');
 if((await control('status')).setupRequired)await control('setup','POST',{email:owner,password,code:process.env.RF_TEST_SETUP_CODE});else await control('login','POST',{email:owner,password});const schools=(await control('schools')).schools,A=schools.find(x=>x.email===a.email),B=schools.find(x=>x.email===b.email);
 assert.equal(A.branding,null);assert.equal(B.branding,null);
 const settings={email:a.email,schoolId:A.id,enabled:true,slug:'alpha-school',displayName:'Acme & Alpha Academy',primaryColor:'#21436a',accentColor:'#157d63',customDomain:'alpha.school.example.com',logo:a.photo};
 await req('/api/platform-control/branding','PUT',settings,a.token,401);
 await control('branding','PUT',{...settings,schoolId:B.id},409);
 await control('branding','PUT',{...settings,logo:'data:image/svg+xml;base64,AA=='},400);
 await control('branding','PUT',settings);
 await control('branding','PUT',{...settings,email:b.email,schoolId:B.id},409);
 await control('branding','PUT',{...settings,email:b.email,schoolId:B.id,slug:'beta-school',displayName:'Beta Academy'},409);
 await control('branding','PUT',{...settings,email:b.email,schoolId:B.id,slug:'beta-school',displayName:'Beta Academy',customDomain:'beta.school.example.com'});
 const prefix='/school/alpha-school';const {data:html}=await req(prefix+'/');
 assert(!html.includes('class="rf-brand-app-card no-print"'));await req(prefix+'/download/android.apk','GET',undefined,'',404);
 const apkURL='https://downloads.example.com/alpha-release.apk',betaURL='https://downloads.example.com/beta-release.apk';
 await control('branding','PUT',{...settings,apkDownloadUrl:'javascript:alert(1)'},400);
 await control('branding','PUT',{...settings,apkDownloadUrl:'https://result-forge.onrender.com/download/resultforge.apk'},400);await control('branding','PUT',{...settings,apkDownloadUrl:'https://result-forge.onrender.com/staschool.in'},400);
 await control('branding','PUT',{...settings,apkDownloadUrl:apkURL,apkVersion:'2.0.1'});
 await control('branding','PUT',{...settings,email:b.email,schoolId:B.id,slug:'beta-school',displayName:'Beta Academy',customDomain:'beta.school.example.com',apkDownloadUrl:betaURL});
 assert.equal((await req(prefix+'/download/android.apk','GET',undefined,'',302)).r.headers.get('location'),apkURL);
 assert.equal((await req('/school/beta-school/download/android.apk','GET',undefined,'',302)).r.headers.get('location'),betaURL);
 await req('/download/android.apk','GET',undefined,'',404);
 const ap=(await req(prefix+'/')).data;assert(ap.includes('href="'+prefix+'/download/android.apk"'));assert(ap.includes('class="rf-brand-app-card no-print"'));assert(!ap.includes(apkURL));
 const rp=(await req(prefix+'/role-portal.html?role=student')).data;assert(rp.includes('data-apk-link="'+prefix+'/download/android.apk"'));
 assert.equal((await req(prefix+'/api/app-version')).data.apkVersion,'2.0.1');
 assert.equal((await req(prefix+'/api/app-version')).data.apkDownloadPath,prefix+'/download/android.apk');
 assert.equal((await req('/school/beta-school/api/app-version')).data.apkVersion,'0.0.0');
 assert(html.includes('Acme &amp; Alpha Academy'));assert(!html.includes('Result<span>Forge'));assert(!html.includes('Vidya<span>Axis'));assert(html.includes(prefix+'/role-portal.html?role=staff'));
 const logo=await fetch(base+prefix+'/brand-logo');assert.equal(logo.headers.get('content-type'),'image/jpeg');assert.equal(Buffer.from(await logo.arrayBuffer()).toString('base64'),a.photo.split(',')[1]);
 const {data:manifest}=await req(prefix+'/brand-manifest.json');assert.equal(manifest.name,settings.displayName);assert.equal(manifest.start_url,prefix+'/');
 assert((await req('/')).data.includes('Vidya<span>Axis'));assert((await req('/')).data.includes('<title>VidyaAxis |'));assert((await req('/role-portal.html?role=staff')).data.includes('Vidya<span>Axis'));assert((await req('/platform-control')).data.includes('<title>VidyaAxis | Platform Control</title>'));assert((await req('/school/beta-school/')).data.includes('Beta Academy'));
 // Verify actual host-based display and backend tenant guard, no reliance on client fields.
 assert((await req('/','GET',undefined,'',200,{Host:'alpha.school.example.com'})).data.includes('Acme &amp; Alpha Academy'));
 await req('/api/auth/login','POST',{email:b.email,pass:b.pass},'',401,{Host:'alpha.school.example.com'});
 await req(prefix+'/api/auth/login','POST',{email:b.email,pass:b.pass},'',401);
 await req(prefix+'/api/auth/login','POST',{email:owner,pass:password},'',401);
 await req(prefix+'/api/auth/signup','POST',{email:'brand-new@example.invalid',pass:'password123',inviteCode:process.env.SIGNUP_CODE},'',404);
 await req(prefix+'/api/platform-control/schools','GET',undefined,'',404,{Cookie:cookie});
 await req(prefix+'/api/students','GET',undefined,b.token,401);await req(prefix+'/api/students','GET',undefined,a.token);
 const newAdmin=await req(prefix+'/api/auth/login','POST',{email:a.email,pass:a.pass});const adminCookie=newAdmin.r.headers.get('set-cookie').split(';')[0];assert(adminCookie.includes('_brand_alpha_school'));await req(prefix+'/api/auth/resume','POST',{},'',200,{Cookie:adminCookie});
 for(const [p,t] of [[a.student,a.studentToken],[a.staff,a.staffToken]]){
  const {r}=await req(prefix+'/api/portal/login','POST',p);const cook=r.headers.get('set-cookie').split(';')[0];await req(prefix+'/api/portal/resume','POST',{role:p.role},'',200,{Cookie:cook});await req(prefix+'/api/portal/dashboard','GET',undefined,t);
 }
 for(const [p,t] of [[b.student,b.studentToken],[b.staff,b.staffToken]]){await req(prefix+'/api/portal/login','POST',p,'',401);await req(prefix+'/api/portal/dashboard','GET',undefined,t,401);}
 // Owner UI + desktop/mobile branded entry and all role portals.
 if(process.env.CHROME){
  const browser=await chromium.launch({executablePath:process.env.CHROME,args:[...(await import('@sparticuz/chromium')).default.args,'--no-sandbox']});
  try{
   const ctx=await browser.newContext({viewport:{width:390,height:844},userAgent:'Mozilla/5.0 (Linux; Android 15) AppleWebKit/537.36 Chrome/131.0 Mobile Safari/537.36 ResultForgeAndroid/1.0.2'});
   await ctx.route('**/*',r=>r.request().url().startsWith(base)?r.continue():r.abort());
   const p=await ctx.newPage();await p.goto(base+'/');assert.equal((await p.locator('.welcome-brands .rf-brand').innerText()).replace(/\s+/g,''),'VidyaAxis');await p.fill('#loginEmail',owner);await p.fill('#loginPassword',password);await p.click('#loginForm button[type=submit]');await p.waitForURL('**/platform-control');assert.equal(await p.locator('.top strong').innerText(),'VidyaAxis');await p.click('[data-section=schools]');await p.fill('#search',a.email);await p.locator('#schools button').click();await p.click('[data-detail=branding]');await p.waitForSelector('#brandPortalLink');assert.equal(await p.inputValue('#brandName'),settings.displayName);assert.equal(await p.inputValue('#brandAPKUrl'),apkURL);await p.waitForSelector('#brandAPKLink');await p.fill('#brandName','Alpha Academy');p.once('dialog',d=>d.accept());await p.click('#saveBranding');await p.waitForFunction(()=>document.getElementById('status').textContent.includes('School branding saved'));await p.setViewportSize({width:320,height:844});assert(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+2));await p.click('#logout');await p.waitForURL('**/?portal=admin');await p.goto(base+prefix+'/?portal=admin');await p.waitForSelector('#loginForm');assert.equal(await p.locator('.welcome-brands .rf-brand').innerText(),'Alpha Academy');assert.equal(await p.locator('.rf-login-download').getAttribute('href'),prefix+'/download/android.apk');await p.waitForSelector('.rf-app-update-primary');assert.equal(await p.locator('.rf-app-update-primary').getAttribute('href'),prefix+'/download/android.apk');await p.click('.rf-app-update-secondary');await p.fill('#loginEmail',a.email);await p.fill('#loginPassword',a.pass);await p.click('#loginForm button[type=submit]');await p.waitForSelector('#mainAppWrapper:not(.hidden)');assert(await p.locator('.rf-app-header-copy').innerText().then(t=>t.includes('Alpha Academy')));assert.equal(await p.locator('#rfAccountSettings .rf-brand-apk-link').getAttribute('href'),prefix+'/download/android.apk');assert(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+2));
   const visitor=await browser.newContext({viewport:{width:390,height:844},userAgent:'Mozilla/5.0 Chrome/131.0'});await visitor.route('**/*',r=>r.request().url().startsWith(base)?r.continue():r.abort());const q=await visitor.newPage();await q.goto(base+prefix+'/');await q.click('.rf-role-pick a[href*="role=student"]');await q.waitForURL('**/school/alpha-school/role-portal.html?role=student');await q.fill('#rpStudentName',a.student.studentName);await q.fill('#rpFatherName',a.student.fatherName);await q.fill('#rpPassword',a.student.password);await q.click('#rpLoginForm button[type=submit]');await q.waitForSelector('#rpMain:not([hidden])');assert((await q.locator('.rp-brand').innerText()).includes('Alpha Academy'));assert.equal(await q.locator('#rpAcademic .rf-brand-apk-link').getAttribute('href'),prefix+'/download/android.apk');await q.click('#rpLogout');
   await q.goto(base+prefix+'/role-portal.html?role=staff');await q.fill('#rpRollNumber',a.staff.rollNumber);await q.fill('#rpPassword',a.staff.password);await q.click('#rpLoginForm button[type=submit]');await q.waitForSelector('#rpMain:not([hidden])');assert((await q.locator('.rp-brand').innerText()).includes('Alpha Academy'));
  }finally{await browser.close();}
 }
 await control('branding','PUT',{...settings,apkDownloadUrl:''});await req(prefix+'/download/android.apk','GET',undefined,'',404);assert(!(await req(prefix+'/')).data.includes('class="rf-brand-app-card no-print"'));assert.equal((await req(prefix+'/api/app-version')).data.apkVersion,'0.0.0');// A published installer is automatically activated without typing an external URL.
 const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto'),artifact=path.join(__dirname,'../android/releases/branded/alpha-school.apk'),descriptor=artifact.replace(/\.apk$/,'.json'),bytes=fs.readFileSync(path.join(__dirname,'../android/releases/ResultForge.apk')),sha256=crypto.createHash('sha256').update(bytes).digest('hex');
 // Use an isolated fixture slug and verify only the tenant-matching release can be served.
 assert(!fs.existsSync(artifact)&&!fs.existsSync(descriptor));
 try{fs.mkdirSync(path.dirname(artifact),{recursive:true});fs.writeFileSync(artifact,bytes);fs.writeFileSync(descriptor,JSON.stringify({schoolId:B.id,slug:'alpha-school',packageId:'com.resultforge.school.s'+B.id,version:'3.2.1',sha256}));
 await req(prefix+'/download/android.apk','GET',undefined,'',404);
 fs.writeFileSync(descriptor,JSON.stringify({schoolId:A.id,slug:'alpha-school',packageId:'com.resultforge.school.s'+A.id,version:'3.2.1',sha256}));
 const download=await fetch(base+prefix+'/download/android.apk');assert.equal(download.status,200);assert.equal(download.headers.get('content-type'),'application/vnd.android.package-archive');assert(Buffer.from(await download.arrayBuffer()).equals(bytes));
 assert.equal((await req(prefix+'/api/app-version')).data.apkVersion,'3.2.1');const brand=(await control('schools')).schools.find(x=>x.id===A.id).branding;assert(brand.apk_hosted&&brand.apk_ready);assert((await req(prefix+'/')).data.includes('class="rf-brand-app-card no-print"'));
 fs.writeFileSync(artifact,Buffer.from('corrupt'));await req(prefix+'/download/android.apk','GET',undefined,'',503);
 }finally{fs.rmSync(artifact,{force:true});fs.rmSync(descriptor,{force:true});}
 await control('branding','PUT',{...settings,apkDownloadUrl:apkURL,enabled:false});await req(prefix+'/download/android.apk','GET',undefined,'',404);await req(prefix+'/','GET',undefined,'',404);await req(prefix+'/api/students','GET',undefined,a.token,404);assert((await req('/api/students','GET',undefined,a.token)).data.length===1);
 console.log('PASS owner-only branding, unique paths/domains, logo and manifest, host/path isolation, three role login and resume, owner UI, mobile/desktop branding and disable without data changes');
})().catch(e=>{console.error(e);process.exitCode=1;});
