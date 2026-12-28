'use strict';
const assert=require('node:assert/strict'),{randomUUID}=require('node:crypto'),{chromium}=require('playwright-core');
assert.equal(process.env.RF_DISPOSABLE,'yes');
const base='http://127.0.0.1:'+(process.env.PORT||5091),owner=process.env.RF_PLATFORM_OWNER_EMAIL,pass='OwnerTest-password-very-secure!';let cookie='';
async function call(p,m='GET',body,own=false){const r=await fetch(base+p,{method:m,headers:{'Content-Type':'application/json',...(own?{Cookie:cookie}:{})},body:body===undefined?undefined:JSON.stringify(body)});const d=await r.json();assert(r.ok,p+' '+r.status+' '+JSON.stringify(d));if(own&&r.headers.get('set-cookie')){let c=r.headers.get('set-cookie').match(/rf_platform_session=[^;,]+/);if(c)cookie=c[0];}return d;}
(async()=>{
 if((await call('/api/platform-control/status')).setupRequired)await call('/api/platform-control/setup','POST',{email:owner,password:pass,code:process.env.RF_TEST_SETUP_CODE},true);else await call('/api/platform-control/login','POST',{email:owner,password:pass},true);
 const a=randomUUID()+'@example.invalid',b=randomUUID()+'@example.invalid';
 for(const email of [a,b])await call('/api/auth/signup','POST',{email,pass:randomUUID(),inviteCode:process.env.SIGNUP_CODE});
 const schools=(await call('/api/platform-control/schools','GET',undefined,true)).schools;
 for(const [email,slug] of [[a,'draft-alpha'],[b,'draft-beta']])await call('/api/platform-control/branding','PUT',{email,schoolId:schools.find(s=>s.email===email).id,enabled:true,slug,displayName:slug,primaryColor:'#15365f',accentColor:'#235fe2'},true);
 const browser=await chromium.launch({executablePath:process.env.CHROME,args:[...(await import('@sparticuz/chromium')).default.args,'--no-sandbox']});
 try{
  const ctx=await browser.newContext({viewport:{width:390,height:844}}),p=await ctx.newPage();let finished=false,polled=false;
  await ctx.route('**/*',async r=>{
   const u=r.request().url();if(!u.startsWith(base))return r.abort();
   if(u.endsWith('/api/platform-control/schools')){
    const response=await r.fetch(),d=await response.json();const target=d.schools.find(s=>s.email===a);if(target)target.branding.generated_apk={status:finished?'ready':'building',version:'1.0.0'};if(finished)polled=true;
    return r.fulfill({json:d});
   }
   return r.continue();
  });
  await p.goto(base+'/');await p.fill('#loginEmail',owner);await p.fill('#loginPassword',pass);await p.click('#loginForm button[type=submit]');await p.waitForURL('**/platform-control');
  await p.click('[data-section=schools]');await p.fill('#search',a);await p.locator('#schools button').click();await p.click('[data-detail=branding]');await p.waitForFunction(()=>document.querySelector('#brandBuildStatus').textContent.includes('Building'));
  await p.fill('#search',b);await p.locator('#schools button').click();await p.fill('#brandName','Unsaved Beta Academy');await p.fill('#brandDomain','beta-draft.example.com');finished=true;
  for(let i=0;i<25&&!polled;i++)await p.waitForTimeout(250);assert(polled,'build poll happened');await p.waitForTimeout(400);
  assert.equal(await p.inputValue('#brandName'),'Unsaved Beta Academy','build polling must not overwrite unsaved other school name');
  assert.equal(await p.inputValue('#brandDomain'),'beta-draft.example.com','build polling must not overwrite unsaved domain');
  console.log('PASS automatic APK build polling updates status without overwriting another school branding draft');
 }finally{await browser.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
