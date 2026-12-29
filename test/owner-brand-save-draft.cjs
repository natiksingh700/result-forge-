'use strict';
const assert=require('node:assert/strict'),{randomUUID}=require('node:crypto'),{chromium}=require('playwright-core');
assert.equal(process.env.RF_DISPOSABLE,'yes');
const base='http://127.0.0.1:'+(process.env.PORT||5091),owner=process.env.RF_PLATFORM_OWNER_EMAIL,pass='OwnerTest-password-very-secure!';let cookie='';
async function call(p,m='GET',body,own=false){const r=await fetch(base+p,{method:m,headers:{'Content-Type':'application/json',...(own?{Cookie:cookie}:{})},body:body===undefined?undefined:JSON.stringify(body)});const d=await r.json();assert(r.ok,p+' '+r.status+' '+JSON.stringify(d));if(own&&r.headers.get('set-cookie')){const c=r.headers.get('set-cookie').match(/rf_platform_session=[^;,]+/);if(c)cookie=c[0];}return d;}
(async()=>{
 if((await call('/api/platform-control/status')).setupRequired)await call('/api/platform-control/setup','POST',{email:owner,password:pass,code:process.env.RF_TEST_SETUP_CODE},true);else await call('/api/platform-control/login','POST',{email:owner,password:pass},true);
 const a=randomUUID()+'@example.invalid',b=randomUUID()+'@example.invalid';for(const email of [a,b])await call('/api/auth/signup','POST',{email,pass:randomUUID(),inviteCode:process.env.SIGNUP_CODE});
 const schools=(await call('/api/platform-control/schools','GET',undefined,true)).schools;
 await call('/api/platform-control/branding','PUT',{email:a,schoolId:schools.find(s=>s.email===a).id,enabled:true,slug:'duplicate-link',displayName:'Alpha name',primaryColor:'#15365f',accentColor:'#235fe2'},true);
 const browser=await chromium.launch({executablePath:process.env.CHROME,args:[...(await import('@sparticuz/chromium')).default.args,'--no-sandbox']});
 try{
  const ctx=await browser.newContext({viewport:{width:390,height:844}}),p=await ctx.newPage();await ctx.route('**/*',r=>r.request().url().startsWith(base)?r.continue():r.abort());
  await p.goto(base+'/');await p.fill('#loginEmail',owner);await p.fill('#loginPassword',pass);await p.click('#loginForm button[type=submit]');await p.waitForURL('**/platform-control');await p.click('[data-section=schools]');await p.fill('#search',b);await p.locator('#schools button').click();await p.click('[data-detail=branding]');
  const png=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/kHwAAAAASUVORK5CYII=','base64');
  await p.check('#brandEnabled');await p.fill('#brandName','Unsaved Beta School');await p.fill('#brandSlug','duplicate-link');await p.fill('#brandDomain','beta-draft.example.com');await p.locator('#brandLogo').setInputFiles({name:'school.png',mimeType:'image/png',buffer:png});await p.waitForFunction(()=>document.querySelector('#brandPreviewLogo').src.startsWith('data:image/png;'));
  for(const button of ['#saveBranding','#saveAndBuildAPK']){
   p.once('dialog',d=>d.accept());await p.click(button);await p.waitForFunction(()=>document.querySelector('#status').textContent.includes('already assigned'));await p.locator('#ownerSaveFeedback[data-state=error] #ownerSaveDone').click();
   assert.equal(await p.inputValue('#brandName'),'Unsaved Beta School');assert.equal(await p.inputValue('#brandSlug'),'duplicate-link');assert.equal(await p.inputValue('#brandDomain'),'beta-draft.example.com');assert(await p.locator('#brandPreviewLogo').getAttribute('src').then(x=>x.startsWith('data:image/png;')));
  }
  await p.fill('#brandSlug','unique-beta-link');p.once('dialog',d=>d.accept());await p.click('#saveBranding');await p.waitForFunction(()=>document.querySelector('#status').textContent.includes('School branding saved'));await p.waitForFunction(()=>document.querySelector('#brandPortalLink').textContent.includes('unique-beta-link'));await p.locator('#ownerSaveFeedback[data-state=success] #ownerSaveDone').click();
  const saved=(await call('/api/platform-control/schools','GET',undefined,true)).schools.find(s=>s.email===b).branding;assert.equal(saved.display_name,'Unsaved Beta School');assert.equal(saved.slug,'unique-beta-link');assert(saved.has_logo);
  console.log('PASS rejected save and save/build preserve all typed branding and uploaded logo; corrected slug saves successfully');
 }finally{await browser.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
