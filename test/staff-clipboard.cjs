'use strict';
const assert=require('node:assert/strict'),{randomUUID}=require('node:crypto'),jpeg=require('jpeg-js'),{chromium}=require('playwright-core');
assert.equal(process.env.RF_DISPOSABLE,'yes');
const base='http://127.0.0.1:'+(process.env.PORT||5091)+'/',email=randomUUID()+'@example.invalid',pass=randomUUID();
async function call(path,method='GET',body,token,expected=200){const r=await fetch(base+'api/'+path,{method,headers:{Authorization:'Bearer '+(token||''),'Content-Type':'application/json'},body:body===undefined?undefined:JSON.stringify(body)});const j=await r.json();assert.equal(r.status,expected,path+' '+JSON.stringify(j));return j;}
(async()=>{
 await call('auth/signup','POST',{email,pass,inviteCode:process.env.SIGNUP_CODE});
 const {token}=await call('auth/login','POST',{email,pass}),photo='data:image/jpeg;base64,'+jpeg.encode({width:100,height:100,data:Buffer.alloc(40000,220)},80).data.toString('base64');
 const staff=await call('staff-attendance/staff','POST',{name:'Clipboard Teacher',code:'T1',role:'Teacher',photo,consent:true,embedding:Array(1024).fill(.5),model:'human-3.3.6-faceres'},token);
 const browser=await chromium.launch({executablePath:process.env.CHROME,args:[...(await import('@sparticuz/chromium')).default.args,'--no-sandbox']});
 const ctx=await browser.newContext({viewport:{width:390,height:844},isMobile:true,hasTouch:true,userAgent:'Mozilla/5.0 (Linux; Android 15) AppleWebKit/537.36 Chrome/131.0 Mobile Safari/537.36 ResultForgeAndroid/1.0.2',permissions:['clipboard-read','clipboard-write']});
 await ctx.route('**/*',r=>r.request().url().startsWith(base)?r.continue():r.abort());
 try{
  const a=await ctx.newPage(),errors=[];a.on('pageerror',e=>errors.push(e.message));await a.goto(base);await a.fill('#loginEmail',email);await a.fill('#loginPassword',pass);await a.click('#loginForm button[type=submit]');await a.waitForSelector('#rfAppBottom');await a.locator('.rf-app-update-secondary').click({timeout:2000}).catch(()=>{});await a.click('#rfAppBottom [data-group=staff]');await a.click('[data-rf-route=navStaffDatabaseBtn]');await a.locator('[data-portal-member="'+staff.id+'"]').click();
  const d=a.locator('#rfPortalDialogBody');await d.getByRole('button',{name:'Copy both credentials'}).waitFor();
  const roll=await d.getByRole('textbox',{name:'Roll number'}).inputValue(),secret=await d.getByRole('textbox',{name:'Temporary password'}).inputValue();assert.equal(roll,staff.roll_number);
  const bundle='Staff Roll Number: '+roll+'\nPassword: '+secret;
  await d.getByRole('button',{name:'Copy roll number'}).click();assert.equal(await a.evaluate(()=>navigator.clipboard.readText()),roll);
  await d.getByRole('button',{name:'Copy password',exact:true}).click();assert.equal(await a.evaluate(()=>navigator.clipboard.readText()),secret);
  await d.getByRole('button',{name:'Copy both credentials'}).click();assert.equal(await a.evaluate(()=>navigator.clipboard.readText()),bundle);
  // Simulate the existing Android shell where modern clipboard writer is absent.
  await a.evaluate(()=>Object.defineProperty(navigator,'clipboard',{configurable:true,value:undefined}));
  await d.getByRole('button',{name:'Copy both credentials'}).click();assert((await d.locator('.rf-credential-copy-status').innerText()).includes('Copied'));
  console.log('PASS school credential dialog copies individual roll/password and both together, including no-modern-API fallback');
  const p=await ctx.newPage();p.on('pageerror',e=>errors.push(e.message));await p.goto(base+'role-portal.html?role=staff');await p.waitForSelector('#rpStaffClipboard');
  await p.locator('[data-staff-paste=both]').click();await p.waitForFunction(()=>document.querySelector('#rpClipboardStatus').textContent.includes('Both credentials pasted'));
  assert.equal(await p.inputValue('#rpRollNumber'),roll);assert.equal(await p.inputValue('#rpPassword'),secret);
  assert(await p.getByRole('button',{name:'Sign in',exact:true}).isVisible());
  await p.fill('#rpRollNumber','');await p.fill('#rpPassword','');
  await p.evaluate(()=>Object.defineProperty(navigator,'clipboard',{configurable:true,value:undefined}));
  await p.locator('[data-staff-paste=both]').click();await p.waitForSelector('#rpCredentialText');await p.fill('#rpCredentialText',bundle);await p.click('#rpClipboardApply');
  assert.equal(await p.inputValue('#rpRollNumber'),roll);assert.equal(await p.inputValue('#rpPassword'),secret);assert.equal(await p.inputValue('#rpCredentialText'),'');
  await p.fill('#rpRollNumber','');await p.fill('#rpPassword','');
  // Exact OS paste-event payload, even if WebView has no navigator.clipboard.
  await p.evaluate(raw=>{const dt=new DataTransfer();dt.setData('text/plain',raw);document.querySelector('#rpRollNumber').dispatchEvent(new ClipboardEvent('paste',{clipboardData:dt,bubbles:true,cancelable:true}));},bundle);
  assert.equal(await p.inputValue('#rpRollNumber'),roll);assert.equal(await p.inputValue('#rpPassword'),secret);
  await p.fill('#rpPassword','');await p.locator('[data-staff-paste=password]').click();await p.fill('#rpCredentialText',secret);await p.click('#rpClipboardApply');assert.equal(await p.inputValue('#rpPassword'),secret);
  await p.click('#rpLoginForm button[type=submit]');await p.waitForSelector('#rpChange');await p.fill('#rpNewPassword','ClipboardPrivate123!');await p.fill('#rpConfirmPassword','ClipboardPrivate123!');await p.click('#rpChangeForm button[type=submit]');await p.waitForSelector('#rpDashboard');
  console.log('PASS real clipboard copy-to-staff-login, Android-compatible manual fallback, labeled paste, separate password paste and actual staff sign-in');
  const s=await ctx.newPage();await s.goto(base+'role-portal.html?role=student');await s.waitForSelector('#rpLoginForm');assert(!await s.locator('#rpStaffClipboard').isVisible());assert(!await s.locator('[data-staff-paste=password]').isVisible());assert.deepEqual(errors,[]);
  console.log('PASS student login unchanged; no automatic sign-in or persistent clipboard field');
 }finally{await browser.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
