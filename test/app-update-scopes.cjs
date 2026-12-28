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
 for(const [email,slug] of [[a,'update-alpha'],[b,'update-beta']])await call('/api/platform-control/branding','PUT',{email,schoolId:schools.find(s=>s.email===email).id,enabled:true,slug,displayName:slug,primaryColor:'#15365f',accentColor:'#235fe2'},true);
 const browser=await chromium.launch({executablePath:process.env.CHROME,args:[...(await import('@sparticuz/chromium')).default.args,'--no-sandbox']});
 try{
  const ctx=await browser.newContext({viewport:{width:390,height:844},userAgent:'Mozilla/5.0 (Linux; Android 15) AppleWebKit/537.36 Chrome/131.0 Mobile Safari/537.36 ResultForgeAndroid/1.0.0'});
  const p=await ctx.newPage();let withdraw=false,revision='';
  await ctx.route('**/*',async r=>{
   const u=r.request().url();if(!u.startsWith(base))return r.abort();
   if(u.includes('/api/app-version')){
    const slug=u.includes('/update-alpha/')?'update-alpha':'update-beta';
    const response=await r.fetch();const actual=await response.json();revision=actual.revision;
    return r.fulfill({json:{revision,apkVersion:withdraw&&slug==='update-beta'?'0.0.0':'2.0.0',apkDownloadPath:withdraw&&slug==='update-beta'?null:'/school/'+slug+'/download/android.apk'}});
   }
   return r.continue();
  });
  await p.goto(base+'/school/update-alpha/?portal=admin');await p.getByText('New Android app available',{exact:true}).waitFor();await p.getByText('Later',{exact:true}).click();assert(await p.locator('.rf-app-update').count()===0);
  await p.goto(base+'/school/update-beta/?portal=admin');await p.getByText('New Android app available',{exact:true}).waitFor({timeout:10000});assert.equal(await p.getByText('Update app',{exact:true}).getAttribute('href'),'/school/update-beta/download/android.apk');
  withdraw=true;await p.evaluate(()=>window.dispatchEvent(new Event('focus')));await p.locator('.rf-app-update').waitFor({state:'detached'});
  await p.goto(base+'/school/update-alpha/?portal=admin');await p.waitForTimeout(500);assert.equal(await p.locator('.rf-app-update').count(),0,'Alpha snooze stays on Alpha only');
  const updated=await browser.newContext({viewport:{width:390,height:844},userAgent:'Mozilla/5.0 (Linux; Android 15) AppleWebKit/537.36 Chrome/131.0 Mobile Safari/537.36 ResultForgeAndroid/2.0.0'});await updated.route('**/*',async r=>{if(!r.request().url().startsWith(base))return r.abort();if(r.request().url().includes('/api/app-version')){const a=await (await r.fetch()).json();return r.fulfill({json:{revision:a.revision,apkVersion:'2.0.0',apkDownloadPath:'/school/update-alpha/download/android.apk'}});}return r.continue();});const installed=await updated.newPage();await installed.goto(base+'/school/update-alpha/?portal=admin');await installed.bringToFront();await installed.waitForFunction(()=>!document.hidden&&typeof RFCheckAppUpdate==='function');await installed.evaluate(()=>RFCheckAppUpdate());await installed.getByText('App is up to date',{exact:true}).waitFor();assert.equal(await installed.getByText('Update app',{exact:true}).count(),0);await updated.close();
  console.log('PASS branded app snooze isolated per school, Beta download points to its own APK, withdrawn release dismisses stale banner, Alpha snooze retained');
 }finally{await browser.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
