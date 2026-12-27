'use strict';
const assert=require('node:assert/strict'),{chromium}=require('playwright-core');
assert.equal(process.env.RF_DISPOSABLE,'yes');const base='http://127.0.0.1:'+(process.env.PORT||5091)+'/';
(async()=>{const browser=await chromium.launch({executablePath:process.env.CHROME,args:[...(await import('@sparticuz/chromium')).default.args,'--no-sandbox']});try{
 for(const app of [false,true]){
  const ctx=await browser.newContext({viewport:{width:app?390:1440,height:900},...(app?{userAgent:'Mozilla/5.0 (Linux; Android 15) AppleWebKit/537.36 Chrome/131.0 Mobile Safari/537.36 ResultForgeAndroid/1.0'}:{})});await ctx.route('**/*',r=>r.request().url().startsWith(base)?r.continue():r.abort());const p=await ctx.newPage();
  for(const role of ['admin','staff','student']){
   await p.goto(base+(role==='admin'?'':'role-portal.html?role='+role));await p.waitForSelector('#authWrapper');
   assert.equal(await p.evaluate(()=>document.documentElement.classList.contains('rf-android-app')),app);
   const art=await p.evaluate(()=>{const s=getComputedStyle(document.querySelector('.welcome-panel'),'::after');return {display:s.display,image:s.backgroundImage,height:parseFloat(s.height)}});assert.notEqual(art.display,'none');assert(art.image.includes('campus-premium.webp'));assert(art.height>60);
   for(const width of app?[320,390,430]:[1440,768,390]){await p.setViewportSize({width,height:900});assert(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),role+' '+width);}
   await p.setViewportSize({width:app?390:1440,height:900});await p.screenshot({path:'/tmp/rf-premium-'+(app?'app':'web')+'-'+role+'.png'});
  }
  console.log('PASS '+(app?'Android':'web')+' Admin/Staff/Student illustrated login, full image header and no overflow');
  await ctx.close();
 }
}finally{await browser.close()}})().catch(e=>{console.error(e);process.exitCode=1})
