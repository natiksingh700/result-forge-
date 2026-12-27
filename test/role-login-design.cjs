'use strict';
const assert=require('node:assert/strict'),{chromium}=require('playwright-core');
assert.equal(process.env.RF_DISPOSABLE,'yes');
const base='http://127.0.0.1:'+(process.env.PORT||5091)+'/';
(async()=>{const browser=await chromium.launch({executablePath:process.env.CHROME,args:[...(await import('@sparticuz/chromium')).default.args,'--no-sandbox']});try{
 const ctx=await browser.newContext({viewport:{width:1440,height:900}});await ctx.route('**/*',r=>r.request().url().startsWith(base)?r.continue():r.abort());const p=await ctx.newPage();p.on('pageerror',e=>console.error('page error',e.message));
 for(const role of ['staff','student']){
  await p.goto(base+'role-portal.html?role='+role);await p.waitForSelector('#rpTitle');assert.equal(await p.locator('#rpTitle').innerText(),role==='staff'?'Staff Login':'Student Login');
  for(const width of [1440,768,430,390,320]){
   await p.setViewportSize({width,height:900});const layout=await p.evaluate(()=>({w:innerWidth,doc:document.documentElement.scrollWidth,shell:getComputedStyle(document.querySelector('#authWrapper')).display,hero:document.querySelector('.welcome-panel').getBoundingClientRect().width,form:document.querySelector('.signin-panel').getBoundingClientRect().width,logo:document.querySelector('.hrn-logo').naturalWidth}));
   assert(layout.doc<=layout.w+1,role+' '+JSON.stringify(layout));assert(layout.logo>0);assert(layout.form>0&&layout.hero>0);assert.equal(layout.shell,width>760?'grid':'flex');assert(await p.locator('#rpLoginForm button[type=submit]').isVisible());assert(await p.locator('#rp'+(role==='staff'?'Staff':'Student')+'Tab').getAttribute('aria-current')==='page');
   if(width===1440||width===390)await p.screenshot({path:'/tmp/rf-role-'+role+'-'+width+'.png'});
  }
  await p.fill('#rpPassword','example1234');await p.click('[data-password-toggle=rpPassword]');assert.equal(await p.locator('#rpPassword').getAttribute('type'),'text');await p.click('[data-password-toggle=rpPassword]');assert.equal(await p.locator('#rpPassword').getAttribute('type'),'password');
  assert.equal(await p.locator('#rpRollLabel').isVisible(),role==='staff');assert.equal(await p.locator('#rpFatherLabel').isVisible(),role==='student');assert(!(await p.locator('#rpDashboard').isVisible()));
 }
 console.log('PASS branded desktop split and mobile stacked layouts, both logos, role choice, 320–1440px, password visibility toggle');
 }finally{await browser.close()}})().catch(e=>{console.error(e);process.exitCode=1});
