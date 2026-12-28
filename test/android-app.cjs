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
  const web=await normal.newPage();await web.goto(base);await web.waitForSelector('#loginForm');assert(await web.locator('.rf-login-download').isVisible());const [dl]=await Promise.all([web.waitForEvent('download'),web.click('.rf-login-download')]);assert.equal(dl.suggestedFilename(),'ResultForge.apk');assert.deepEqual(fs.readFileSync(await dl.path()),apk);
  await web.click('#demoLoginBtn');await web.waitForSelector('#newStudent');await web.click('#openNav');const link=web.locator('.rf-sidebar-download');assert(await link.isVisible());assert(await link.evaluate(e=>e.previousElementSibling.id==='userProfileWidget'));const [dl2]=await Promise.all([web.waitForEvent('download'),link.click()]);assert.equal(dl2.suggestedFilename(),'ResultForge.apk');assert.deepEqual(fs.readFileSync(await dl2.path()),apk);await normal.close();
  console.log('PASS real APK download from sign-in and below School Admin at mobile width');
  const ctx=await browser.newContext({viewport:{width:390,height:844},isMobile:true,hasTouch:true,userAgent:'Mozilla/5.0 (Linux; Android 15) AppleWebKit/537.36 Chrome/131.0 Mobile Safari/537.36 ResultForgeAndroid/1.0.1'});await ctx.route('**/*',r=>r.request().url().startsWith(base)?r.continue():r.abort());
  const p=await ctx.newPage();p.setDefaultTimeout(15000);const errors=[];p.on('pageerror',e=>errors.push(e.message));p.on('dialog',d=>d.dismiss());await p.goto(base);await p.waitForSelector('#loginForm');
  assert(!await p.locator('.rf-login-download').isVisible());
  await p.evaluate(()=>{window.nativeMessages=[];const ch=new MessageChannel();ch.port1.onmessage=e=>{const j=JSON.parse(e.data);window.nativeMessages.push(j);ch.port1.postMessage(JSON.stringify({id:j.id,ok:true}));};window.postMessage('resultforge-native-v1','*',[ch.port2]);});
  await p.evaluate(async()=>{const blob=new Blob(['test,amount\nfoo,1'],{type:'text/csv'}),url=URL.createObjectURL(blob),a=document.createElement('a');a.href=url;a.download='fees.csv';a.click();URL.revokeObjectURL(url);});
  await p.waitForFunction(()=>nativeMessages.some(j=>j.type==='export-end'));const messages=await p.evaluate(()=>nativeMessages);assert.equal(messages[0].name,'fees.csv');assert.equal(messages[0].size,17);assert.equal(Buffer.from(messages.find(m=>m.type==='export-chunk').data,'base64').toString(),'test,amount\nfoo,1');
  await p.evaluate(()=>window.print());await p.waitForFunction(()=>nativeMessages.some(m=>m.type==='print'&&!m.popup));
  console.log('PASS app export bridge preserves bytes even after immediate URL revocation; native print message');
  await p.click('#demoLoginBtn');await p.waitForSelector('#rfAppHub');
  assert(await p.locator('#rfAppBottom').isVisible());assert((await p.locator('.rf-app-header-copy').innerText()).includes('VidyaAxis'));assert(!await p.locator('#portalNav').isVisible());assert(!await p.locator('#manageView').isVisible());
  await p.screenshot({path:'/tmp/rf-app-home.png',fullPage:false});
  const targets=[
   ['tabManageBtn','students','manageView'],['navStudentAttendanceBtn','students','studentAttendanceView'],['tabGenerateBtn','students','generateView'],['navShowAdmitCardBtn','students','admitCardView'],
   ['navStaffRulesBtn','staff','staffRulesPage'],['navStaffDatabaseBtn','staff','staffDatabasePage'],['navStaffAttendanceBtn','staff','staffAttendancePage'],['navStaffReportsBtn','staff','staffReportsPage'],
   ['navShowFeeManagerBtn','fees','feeFoldersView'],['navShowTransportBtn','fees','transportRegisterView'],
   ['navShowUniformBtn','fees','extraFeeView'],['navShowExamBtn','fees','extraFeeView'],['navShowMaterialBtn','fees','extraFeeView'],
   ['navShowReportBtn','accounts','moneyReportView'],['navShowProfitLossBtn','accounts','profitLossView'],
   ['navShowSavedResultsBtn','students','savedView'],['navShowSavedAdmitsBtn','students','savedAdmitView'],['navShowActivityHistoryBtn','more','activityHistoryView'],
   ['tcOpen','students','tcDesk','tcClose'],['gateOpen','students','gateTitle','gpClose']
  ];
  await p.locator('.rf-app-update-secondary').click().catch(()=>{});
  for(const width of [390,320,430]){
   await p.setViewportSize({width,height:844});
   for(const [route,group,view,close] of targets){
    if(group==='more')await p.getByRole('button',{name:'More tools',exact:true}).click();
    else await p.locator('#rfAppBottom [data-group="'+group+'"]').click();
    await p.locator('[data-rf-route="'+route+'"]').click();await p.waitForSelector('#'+view,{state:'visible'});
    await p.waitForTimeout(100);
    const size=await p.evaluate(()=>({w:innerWidth,doc:document.documentElement.scrollWidth}));
    assert(size.doc<=size.w+2,route+' '+width+' '+JSON.stringify(size));
    if(width===390&&route==='navShowReportBtn')await p.screenshot({path:'/tmp/rf-app-report.png',fullPage:false});
    if(width===390&&route==='navShowFeeManagerBtn')await p.screenshot({path:'/tmp/rf-app-fees.png',fullPage:false});
    if(close)await p.click('#'+close);
   }
  }
  await p.setViewportSize({width:390,height:844});
  await p.locator('#rfAppBottom [data-group="fees"]').click();
  await p.locator('[data-rf-route="navShowFeeManagerBtn"]').click();
  await p.locator('#feeClassFolderGrid .fee-folder-card').first().click();
  await p.waitForSelector('#feeTableBody tr td[data-rf-label]');
  const classSettings=p.locator('#feeClassSettings .rf-app-settings-toggle');
  assert.equal(await classSettings.getAttribute('aria-expanded'),'false');assert(!(await p.locator('#feeClassDefaultInput').isVisible()));
  await classSettings.click();assert(await p.locator('#feeClassDefaultInput').isVisible());await classSettings.click();

  const cardStyle=await p.locator('#feeTableBody tr').first().evaluate(e=>({display:getComputedStyle(e).display,names:[...e.cells].map(c=>c.dataset.rfLabel),w:e.getBoundingClientRect().width}));
  assert.equal(cardStyle.display,'grid');assert(cardStyle.names.some(x=>x.includes('Student Name')));assert(cardStyle.w<=390);
  await p.screenshot({path:'/tmp/rf-app-fee-cards.png',fullPage:false});
  await p.evaluate(()=>window.RFAndroidBack());await p.waitForSelector('#feeFoldersView',{state:'visible'});
  await p.evaluate(()=>window.RFAndroidBack());await p.waitForSelector('[data-rf-route="navShowFeeManagerBtn"]',{state:'visible'});
  await p.locator('#rfAppBottom [data-group="accounts"]').click();await p.locator('[data-rf-route="navShowReportBtn"]').click();
  await p.waitForSelector('#paymentModeSection .rf-app-folder-toggle');assert.equal(await p.locator('#paymentModeSection .rf-app-folder-toggle').getAttribute('aria-expanded'),'false');
  await p.locator('#paymentModeSection .rf-app-folder-toggle').click();await p.locator('#paymentModeFolders button').first().click();
  await p.waitForFunction(()=>!document.getElementById('reportBackLabel').hidden);
  await p.evaluate(()=>window.RFAndroidBack());await p.waitForFunction(()=>document.getElementById('reportBackLabel').hidden);
  await p.evaluate(()=>window.RFAndroidBack());await p.waitForSelector('[data-rf-route="navShowReportBtn"]',{state:'visible'});
  console.log('PASS labelled fee cards, collapsible report folders, Android back to folder then section');
  await p.locator('#rfAppBottom [data-group="students"]').click();await p.locator('[data-rf-route="tabGenerateBtn"]').click();
  assert(!(await p.locator('#instName').isVisible()));assert(await p.locator('#selectClassToGenerate').isVisible());
  await p.locator('#rfInstitutionSettings .rf-app-settings-toggle').click();assert(await p.locator('#instName').isVisible());
  await p.getByRole('button',{name:'More tools',exact:true}).click();await p.locator('[data-rf-route="instName"]').click();assert(await p.locator('#instName').isVisible());
  console.log('PASS collapsed class configuration and institution settings accessible on demand');

  // Update version and release popup, using simulated new deployment metadata only.
  const current=await (await fetch(base+'api/app-version')).json();
  await ctx.route('**/api/app-version',r=>r.fulfill({json:{...current,revision:'test-deployment'}}));
  await p.evaluate(()=>window.RFCheckAppUpdate());await p.getByText('VidyaAxis update available',{exact:true}).waitFor();assert(await p.getByText('Update now',{exact:true}).isVisible());await p.getByText('Later',{exact:true}).click();
  await ctx.route('**/api/app-version',r=>r.fulfill({json:{...current,apkVersion:'2.0.0'}}));
  await p.evaluate(()=>window.RFCheckAppUpdate());await p.getByText('New Android app available',{exact:true}).waitFor();assert.equal(await p.getByText('Update app',{exact:true}).getAttribute('href'),'/download/resultforge.apk');await p.getByText('Later',{exact:true}).click();
  console.log('PASS update popup for both web and downloadable APK versions');
  assert.deepEqual(errors,[]);console.log('PASS all 18 app sections reachable at 320/390/430px with no page-level horizontal clipping');
 }finally{await browser.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
