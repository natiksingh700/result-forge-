'use strict';
const assert=require('node:assert/strict'), crypto=require('node:crypto'), fs=require('node:fs'),{chromium}=require('playwright-core');
assert.equal(process.env.RF_DISPOSABLE,'yes');
const base='http://127.0.0.1:'+ (process.env.PORT||5091)+'/',apk=fs.readFileSync('android/releases/ResultForge.apk');
(async()=>{
 const res=await fetch(base+'download/resultforge.apk');assert.equal(res.status,200);assert.match(res.headers.get('content-type'),/application\/vnd.android.package-archive/);assert.match(res.headers.get('content-disposition'),/attachment;.*ResultForge\.apk/);assert.deepEqual(Buffer.from(await res.arrayBuffer()),apk);
 assert.equal((await fetch(base+'android/src/com/resultforge/school/MainActivity.java')).status,404);assert.equal((await fetch(base+'android/releases/ResultForge.apk')).status,404);assert.equal((await fetch(base+'android-app.js')).status,200);
 console.log('PASS exact signed installer attachment, only intended route public');
 const browser=await chromium.launch({executablePath:process.env.CHROME,args:[...(await import('@sparticuz/chromium')).default.args,'--no-sandbox']});
 try{
  const normal=await browser.newContext({viewport:{width:390,height:844},acceptDownloads:true});await normal.route('**/*',r=>r.request().url().startsWith(base)?r.continue():r.abort());
  const web=await normal.newPage();await web.goto(base);assert(await web.locator('.rf-login-download').isVisible());const [dl]=await Promise.all([web.waitForEvent('download'),web.click('.rf-login-download')]);assert.equal(dl.suggestedFilename(),'ResultForge.apk');assert.deepEqual(fs.readFileSync(await dl.path()),apk);
  await web.click('#demoLoginBtn');await web.waitForSelector('#newStudent');await web.click('#openNav');const link=web.locator('.rf-sidebar-download');assert(await link.isVisible());assert(await link.evaluate(e=>e.previousElementSibling.id==='userProfileWidget'));const [dl2]=await Promise.all([web.waitForEvent('download'),link.click()]);assert.equal(dl2.suggestedFilename(),'ResultForge.apk');assert.deepEqual(fs.readFileSync(await dl2.path()),apk);await normal.close();
  console.log('PASS real APK download from sign-in and below School Admin at mobile width');
  const ctx=await browser.newContext({viewport:{width:390,height:844},isMobile:true,hasTouch:true,userAgent:'Mozilla/5.0 (Linux; Android 15) AppleWebKit/537.36 Chrome/131.0 Mobile Safari/537.36 ResultForgeAndroid/1.0'});await ctx.route('**/*',r=>r.request().url().startsWith(base)?r.continue():r.abort());
  const p=await ctx.newPage();p.setDefaultTimeout(15000);const errors=[];p.on('pageerror',e=>errors.push(e.message));p.on('dialog',d=>d.dismiss());await p.goto(base);
  assert(!await p.locator('.rf-login-download').isVisible());
  await p.evaluate(()=>{window.nativeMessages=[];const ch=new MessageChannel();ch.port1.onmessage=e=>{const j=JSON.parse(e.data);window.nativeMessages.push(j);ch.port1.postMessage(JSON.stringify({id:j.id,ok:true}));};window.postMessage('resultforge-native-v1','*',[ch.port2]);});
  await p.evaluate(async()=>{const blob=new Blob(['test,amount\nfoo,1'],{type:'text/csv'}),url=URL.createObjectURL(blob),a=document.createElement('a');a.href=url;a.download='fees.csv';a.click();URL.revokeObjectURL(url);});
  await p.waitForFunction(()=>nativeMessages.some(j=>j.type==='export-end'));const messages=await p.evaluate(()=>nativeMessages);assert.equal(messages[0].name,'fees.csv');assert.equal(messages[0].size,17);assert.equal(Buffer.from(messages.find(m=>m.type==='export-chunk').data,'base64').toString(),'test,amount\nfoo,1');
  await p.evaluate(()=>window.print());await p.waitForFunction(()=>nativeMessages.some(m=>m.type==='print'&&!m.popup));
  console.log('PASS app export bridge preserves bytes even after immediate URL revocation; native print message');
  await p.click('#demoLoginBtn');await p.waitForSelector('#newStudent');
  const targets=[
   ['tabManageBtn',null,'manageView'],['tabGenerateBtn',null,'generateView'],['navShowAdmitCardBtn',null,'admitCardView'],
   ['navStaffDatabaseBtn','navStaffSectionBtn','staffDatabasePage'],['navStaffAttendanceBtn','navStaffSectionBtn','staffAttendancePage'],
   ['navShowFeeManagerBtn','navFeeSectionBtn','feeFoldersView'],['navShowTransportBtn','navFeeSectionBtn','transportRegisterView'],
   ['navShowUniformBtn','navFeeSectionBtn','extraFeeView'],['navShowExamBtn','navFeeSectionBtn','extraFeeView'],['navShowMaterialBtn','navFeeSectionBtn','extraFeeView'],
   ['navShowReportBtn','navAccountSectionBtn','moneyReportView'],['navShowProfitLossBtn','navAccountSectionBtn','profitLossView'],
   ['navShowSavedResultsBtn',null,'savedView'],['navShowSavedAdmitsBtn',null,'savedAdmitView'],['navShowActivityHistoryBtn',null,'activityHistoryView'],
   ['tcOpen',null,'tcDesk','tcClose'],['gateOpen',null,'gateTitle','gpClose']
  ];
  for(const width of [390,320,430]){
   await p.setViewportSize({width,height:844});
   for(const [nav,parent,view,close] of targets){
    if(!await p.locator('#portalNav').isVisible())await p.click('#openNav');
    if(parent&&!await p.locator('#'+nav).isVisible())await p.click('#'+parent);
    await p.click('#'+nav);await p.waitForSelector('#'+view,{state:'visible'});
    await p.waitForTimeout(100);
    const size=await p.evaluate(()=>({w:innerWidth,doc:document.documentElement.scrollWidth}));
    assert(size.doc<=size.w+2,nav+' '+width+' '+JSON.stringify(size));
    if(close)await p.click('#'+close);
   }
  }
  assert.deepEqual(errors,[]);console.log('PASS all 17 app sections reachable at 320/390/430px with no page-level horizontal clipping');
 }finally{await browser.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
