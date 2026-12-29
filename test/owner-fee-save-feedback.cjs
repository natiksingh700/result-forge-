'use strict';
const assert=require('node:assert/strict'),{randomUUID}=require('node:crypto'),{chromium}=require('playwright-core'),school=require('../school-data'),cal=require('../school-calendar');
assert.equal(process.env.RF_DISPOSABLE,'yes');assert.equal(new URL(process.env.DATABASE_URL).hostname,'127.0.0.1');
const base='http://127.0.0.1:'+(process.env.PORT||5091),owner=process.env.RF_PLATFORM_OWNER_EMAIL,password='OwnerTest-password-very-secure!',email=randomUUID()+'@example.invalid',pass=randomUUID();let cookie='';
async function call(path,method='GET',body,own=false){const r=await fetch(base+path,{method,headers:{'Content-Type':'application/json',...(own?{Cookie:cookie}:{})},body:body===undefined?undefined:JSON.stringify(body)});const j=await r.json();assert(r.ok,path+' '+r.status+' '+JSON.stringify(j));if(own&&r.headers.get('set-cookie')){const v=r.headers.get('set-cookie').match(/rf_platform_session=[^;,]+/);if(v)cookie=v[0];}return j;}
(async()=>{
 const status=await call('/api/platform-control/status');await call('/api/platform-control/'+(status.setupRequired?'setup':'login'),'POST',{email:owner,password,...(status.setupRequired?{code:process.env.RF_TEST_SETUP_CODE}:{})},true);
 await call('/api/auth/signup','POST',{email,pass,inviteCode:process.env.SIGNUP_CODE});
 const current=cal.startYear(school.todayInIndia()),get=async()=> (await call('/api/platform-control/schools','GET',undefined,true)).schools.find(s=>s.email===email);
 assert(await get());
 const browser=await chromium.launch({executablePath:process.env.CHROME,args:[...(await import('@sparticuz/chromium')).default.args,'--no-sandbox']});
 try{
  const ctx=await browser.newContext({viewport:{width:390,height:844},isMobile:true,hasTouch:true,userAgent:'Mozilla/5.0 (Linux; Android 15) AppleWebKit/537.36 Chrome/131.0 Mobile Safari/537.36 ResultForgeAndroid/1.0.2'});const p=await ctx.newPage();const errors=[];p.on('pageerror',e=>errors.push(e.message));p.on('dialog',d=>d.accept());let reject=false,unknown=false,failRefresh=false,slow=false;
  await ctx.route('**/*',async route=>{const url=route.request().url();if(!url.startsWith(base))return route.abort();if(url.endsWith('/api/platform-control/fee-mode')&&route.request().method()==='PUT'){
    if(reject){reject=false;return route.fulfill({status:400,json:{error:'Test: setting rejected'}});}
    if(unknown){unknown=false;return route.abort();}
    if(slow){slow=false;await new Promise(r=>setTimeout(r,450));}
  }
  if(url.endsWith('/api/platform-control/schools')&&failRefresh){failRefresh=false;return route.fulfill({status:503,json:{error:'Test refresh unavailable'}});}return route.continue();});
  await p.goto(base+'/platform-control');await p.waitForFunction(()=>authTitle.textContent==='Platform sign in');await p.fill('[name=email]',owner);await p.fill('[name=password]',password);await p.click('#submit');await p.waitForSelector('#overviewStats .owner-stat');await p.click('[data-section=schools]');await p.fill('#search',email);await p.locator('#schools button').click();await p.click('[data-detail=features]');
  const dialog=p.locator('#ownerSaveFeedback'),message=p.locator('#ownerSaveMessage'),title=p.locator('#ownerSaveTitle');
  const close=async()=>{await p.locator('#ownerSaveDone').click();assert.equal(await dialog.isVisible(),false);};
  const result=async(state)=>{await p.waitForSelector('#ownerSaveFeedback[open][data-state='+state+']');assert(await p.locator('#ownerSaveDone').isVisible());};
  slow=true;const click=p.locator('[data-fee-mode=annual]').click();await p.waitForSelector('#ownerSaveFeedback[open][data-state=saving]');assert.equal(await p.locator('#ownerSaveDone').isVisible(),false);await click;await result('success');assert.match(await title.innerText(),/Saved successfully/);assert.match(await message.innerText(),/Regular Fee set to Annual/);assert.match(await message.innerText(),new RegExp(current+'–'+(current+1)));assert.equal((await get()).regular_fee_modes[current],'annual');await close();
  await p.locator('[data-transport-fee-mode=annual]').click();await result('success');assert.match(await message.innerText(),/Transport Fee set to Annual/);assert.equal((await get()).regular_fee_modes['transport:'+current],'annual');await close();
  // A rejected save must not display success or change the current mode.
  reject=true;await p.locator('[data-fee-mode=monthly]').click();await result('error');assert.match(await title.innerText(),/Could not save/);assert.match(await message.innerText(),/setting rejected/);assert.equal((await get()).regular_fee_modes[current],'annual');await close();
  unknown=true;await p.locator('[data-fee-mode=monthly]').click();await result('error');assert.match(await title.innerText(),/Save not confirmed/);await close();
  // The write succeeds even if the subsequent display refresh fails.
  failRefresh=true;await p.locator('[data-fee-mode=monthly]').click();await result('success');assert.match(await message.innerText(),/Saved on the server/);assert.equal((await get()).regular_fee_modes[current],'monthly');await close();
  await p.click('[data-detail=features]');await p.locator('[data-feature=transport_fee]').click();await result('success');assert.match(await message.innerText(),/Transportation fee locked/i);assert((await get()).locked.some(x=>x.feature==='transport_fee'));await close();
  await p.locator('[data-feature=transport_fee]').click();await result('success');assert.match(await message.innerText(),/Transportation fee unlocked/i);assert(!(await get()).locked.some(x=>x.feature==='transport_fee'));await close();
  await p.setViewportSize({width:320,height:720});await p.locator('[data-transport-fee-mode=monthly]').click();await result('success');assert(await dialog.evaluate(e=>{const r=e.getBoundingClientRect();return r.left>=0&&r.right<=innerWidth&&r.bottom<=innerHeight;}));assert.match(await message.innerText(),/Transport Fee set to Monthly/);await close();assert.deepEqual(errors,[]);
  console.log('PASS actual mobile pending, saved regular/transport, rejected/unknown save, confirmed write despite stale refresh, lock/unlock and 320px fit');
 }finally{await browser.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
