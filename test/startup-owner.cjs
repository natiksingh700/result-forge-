'use strict';
const assert=require('node:assert/strict'),{chromium}=require('playwright-core');
assert.equal(process.env.RF_DISPOSABLE,'yes');
const base='http://127.0.0.1:'+(process.env.PORT||5091)+'/',email=process.env.RF_PLATFORM_OWNER_EMAIL,password='OwnerTest-password-very-secure!';
(async()=>{
 const status=await (await fetch(base+'api/platform-control/status')).json();
 if(status.setupRequired){const r=await fetch(base+'api/platform-control/setup',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({email,password,code:process.env.RF_TEST_SETUP_CODE})});assert(r.ok);}
 const b=await chromium.launch({executablePath:process.env.CHROME,args:[...(await import('@sparticuz/chromium')).default.args,'--no-sandbox']});
 async function context(state,version='1.0.2'){
  const ctx=await b.newContext({viewport:{width:390,height:844},userAgent:'Mozilla/5.0 (Linux; Android 15) AppleWebKit/537.36 Chrome/131.0 Mobile Safari/537.36 ResultForgeAndroid/'+version,storageState:state});
  await ctx.route('**/*',r=>r.request().url().startsWith(base)?r.continue():r.abort());
  await ctx.addInitScript(()=>{function watch(){for(const id of ['auth','authWrapper']){const x=document.getElementById(id);if(x&&!x.hidden&&getComputedStyle(x).display!=='none'&&x.getClientRects().length)console.log('RF_AUTH_FLASH');}requestAnimationFrame(watch);}requestAnimationFrame(watch);});
  return ctx;
 }
 function monitor(p){const a=[];p.on('console',m=>{if(m.text()==='RF_AUTH_FLASH')a.push(1);});return a;}
 async function slow(ctx){await ctx.route('**/api/platform-control/schools',async r=>{await new Promise(done=>setTimeout(done,1400));await r.continue();});}
 async function verify(p,flashes){await p.waitForSelector('#rfSessionSplash',{state:'visible'});assert(!await p.locator('#auth').isVisible());await p.waitForSelector('#overviewStats .owner-stat');assert(!await p.locator('#rfSessionSplash').isVisible());assert(!await p.locator('#auth').isVisible());assert.equal(flashes.length,0);}
 try{
  let ctx=await context(),p=await ctx.newPage();await p.goto(base);await p.fill('#loginEmail',email);await p.fill('#loginPassword',password);await p.click('#loginForm button[type=submit]');await p.waitForSelector('#overviewStats .owner-stat');const state=await ctx.storageState();await ctx.close();
  ctx=await context(state,'1.0.0');await slow(ctx);p=await ctx.newPage();const flashes=monitor(p);try{await p.goto(base);}catch(e){if(!String(e).includes('ERR_ABORTED'))throw e;}await p.waitForURL('**/platform-control');await verify(p,flashes);
  await p.getByRole('link',{name:'Update app',exact:true}).waitFor();assert.equal(await p.getByRole('link',{name:'Update app',exact:true}).getAttribute('href'),'/download/resultforge.apk');
  assert((await p.locator('.rf-app-update').innerText()).includes('1.0.2'));
  console.log('PASS old generic app restores owner without login flash and offers actual signed 1.0.2 update');
  await ctx.close();ctx=await context(state);await slow(ctx);p=await ctx.newPage();const frames=monitor(p);await p.goto(base+'platform-control');await verify(p,frames);
  await p.route('**/api/app-version',r=>r.fulfill({json:{revision:'web-update-for-test',apkVersion:'1.0.2'}}));await p.evaluate(()=>RFCheckAppUpdate());await p.getByRole('button',{name:'Update now'}).waitFor();await p.unroute('**/api/app-version');p.once('dialog',d=>d.accept());const nav=p.waitForEvent('framenavigated',{predicate:f=>f===p.mainFrame()});await p.getByRole('button',{name:'Update now'}).click();await nav;await verify(p,frames);
  console.log('PASS owner actual web update reload without login flash');
  await p.route('**/api/platform-control/schools',r=>r.fulfill({status:503,json:{error:'Temporary unavailable'}}));await p.reload();await p.waitForSelector('#rfSessionRetry',{state:'visible'});assert(!await p.locator('#auth').isVisible());assert.equal(frames.length,0);await p.unroute('**/api/platform-control/schools');await p.click('#rfSessionRetry');await p.waitForSelector('#overviewStats .owner-stat');
  console.log('PASS transient owner error shows retry instead of false logout');await ctx.close();
  ctx=await context();p=await ctx.newPage();await p.goto(base+'platform-control');await p.waitForSelector('#auth:not([hidden])');assert(!await p.locator('#app').isVisible());await ctx.close();
  console.log('PASS unauthenticated owner sees login only after session rejection');
 }finally{await b.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
