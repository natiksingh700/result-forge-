'use strict';
const assert=require('node:assert/strict'),{randomUUID}=require('node:crypto'),jpeg=require('jpeg-js'),{chromium}=require('playwright-core');
assert.equal(process.env.RF_DISPOSABLE,'yes');
assert.equal(new URL(process.env.DATABASE_URL).hostname,'127.0.0.1');
const base='http://127.0.0.1:'+(process.env.PORT||5091)+'/',ua='Mozilla/5.0 (Linux; Android 15) AppleWebKit/537.36 Chrome/131.0 Mobile Safari/537.36 ResultForgeAndroid/1.0.2';
async function call(path,method='GET',body,token=''){const r=await fetch(base+'api/'+path,{method,headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},body:body===undefined?undefined:JSON.stringify(body)});const j=await r.json();assert(r.ok,path+' '+r.status+' '+JSON.stringify(j));return j;}
(async()=>{
 for(const asset of ['app-appearance.css','app-appearance.js'])assert.equal((await fetch(base+asset)).status,200,asset);
 const email=randomUUID()+'@example.invalid',pass=randomUUID(),student=randomUUID(),photo='data:image/jpeg;base64,'+jpeg.encode({width:100,height:100,data:Buffer.alloc(40000,220)},80).data.toString('base64');
 await call('auth/signup','POST',{email,pass,inviteCode:process.env.SIGNUP_CODE});const token=(await call('auth/login','POST',{email,pass})).token,req=(p,m,b)=>call(p,m,b,token);
 await req('school-records','PUT',{version:0,payload:{classes:['5TH'],cards:[],templates:{},fees:{'5TH':12000},subjects:{'5TH':['English']}}});
 await req('students','POST',{students:[{id:student,studentName:'Theme Pupil',fatherName:'Theme Parent',classSection:'5TH',newAdmission:false,feeAmount:12000}]});
 const staff=await req('staff-attendance/staff','POST',{name:'Theme Teacher',code:'T1',role:'Teacher',recordModules:['uniform','material'],photo,consent:true,embedding:Array(1024).fill(.5),model:'human-3.3.6-faceres'});
 const studentPass=(await req('portal-admin/credential','POST',{role:'student',memberId:student,action:'issue'})).password;
 const first=(await req('portal-admin/credential','POST',{role:'staff',memberId:staff.id,action:'reveal'})).password;
 const st=(await call('portal/login','POST',{role:'staff',rollNumber:staff.roll_number,password:first})).token,staffPass='PrivateTheme2026!';
 await call('portal/password','POST',{password:staffPass},st);
 const browser=await chromium.launch({executablePath:process.env.CHROME,args:[...(await import('@sparticuz/chromium')).default.args,'--no-sandbox']});
 try{
 const ctx=await browser.newContext({viewport:{width:390,height:844},isMobile:true,hasTouch:true,userAgent:ua});
 await ctx.route('**/*',r=>r.request().url().startsWith(base)?r.continue():r.abort());const p=await ctx.newPage();p.setDefaultTimeout(20000);let errors=[];p.on('pageerror',e=>errors.push(e.message));p.on('dialog',d=>d.dismiss());
 const dark=()=>p.evaluate(()=>document.documentElement.dataset.theme==='dark');
 async function surface(selector){const c=await p.locator(selector).first().evaluate(e=>getComputedStyle(e).backgroundColor.match(/[\d.]+/g).slice(0,3).map(Number));assert(Math.max(...c)<130,selector+' dark surface '+c);}
 async function readable(selector){const c=await p.locator(selector).first().evaluate(e=>getComputedStyle(e).color.match(/[\d.]+/g).slice(0,3).map(Number));assert(Math.max(...c)>160,selector+' readable dark text '+c);}
 async function width(){assert(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+2),'page clipping');}
 await p.goto(base);await p.waitForSelector('#loginForm');await p.locator('.rf-appearance-login button').click();assert(await dark());await surface('#authWrapper .welcome-brands');await surface('#authWrapper .rf-role-pick');
 assert.equal(await p.locator('#authWrapper .hrn-logo').evaluate(e=>getComputedStyle(e).filter),'none');
 await p.reload();await p.waitForSelector('#loginForm');assert(await dark(),'saved theme on launch');
 await p.fill('#loginEmail',email);await p.fill('#loginPassword',pass);await p.click('#loginForm [type=submit]');await p.waitForSelector('#rfAppHub');await p.getByText('Got it',{exact:true}).click({timeout:3000}).catch(()=>{});
 await readable('#rfAppHub .rf-app-section-title');await p.fill('#rfAppToolSearch','uniform');await p.locator('#rfAppToolResults [data-rf-route=navShowUniformBtn]').click();await p.waitForSelector('#extraFeeView');await p.click('#extraSupplyOpen');await p.waitForSelector('.supply-panel:not([hidden])');await surface('.supply-panel:not([hidden])');await surface('.supply-stat');await readable('.supply-stat strong');await width();
 await p.locator('.rf-app-header .rf-appearance-toggle').click();assert(!await dark());assert.equal(await p.locator('.supply-panel:not([hidden])').first().evaluate(e=>getComputedStyle(e).backgroundColor),'rgb(255, 255, 255)');
 await p.locator('.rf-app-header .rf-appearance-toggle').click();assert(await dark());
 await p.setViewportSize({width:320,height:740});await width();await p.locator('#rfAppBottom [data-group=fees]').click();await p.locator('[data-rf-route=navShowFeeManagerBtn]').click();await p.waitForSelector('.rf-books');await surface('.rf-books');await width();
 // Staff and student roles share the same saved device preference. No new
 // student or staff capabilities are granted by their appearance/navigation.
 await p.goto(base+'role-portal.html?role=staff');await p.waitForSelector('#rpLoginForm');assert(await dark());await surface('#authWrapper .welcome-brands');
 await p.fill('#rpRollNumber',staff.roll_number);await p.fill('#rpPassword',staffPass);await p.click('#rpLoginForm button[type=submit]');await p.waitForSelector('#rpAppNav [data-view=records]');await surface('#rpAppNav');await surface('#rpAppQuick button');await readable('#rpAppHome h2');await width();
 await p.locator('#rpAppNav [data-view=records]').click();await p.waitForSelector('#rpSupplyRecords');await p.waitForSelector('#rpSupplyRecords .supply-panel:not([hidden])');await surface('#rpSupplyRecords .supply-panel:not([hidden])');await width();
 await p.locator('#rpAppNav [data-view=account]').click();await p.waitForSelector('#rpAccountCard');await surface('#rpAccountCard');await width();
 await p.locator('#rpTop .rf-appearance-toggle').click();assert(!await dark());await p.locator('#rpTop .rf-appearance-toggle').click();assert(await dark());
 await p.goto(base+'role-portal.html?role=student');await p.waitForSelector('#rpLoginForm');assert(await dark());await p.fill('#rpStudentName','Theme Pupil');await p.fill('#rpFatherName','Theme Parent');await p.fill('#rpPassword',studentPass);await p.click('#rpLoginForm button[type=submit]');await p.waitForSelector('#rpAppNav [data-view=feeDetails]');
 assert.equal(await p.locator('#rpAppNav [data-view=records]').count(),0);await surface('#rpAppNav');await p.locator('#rpAppNav [data-view=feeDetails]').click();await p.waitForSelector('[data-fee-type=regular]');await surface('.rp-fee-categories button');await readable('.rp-fee-categories button strong');await width();
 await p.locator('#rpAppNav [data-view=profile]').click();await p.waitForSelector('#rpAcademic');await surface('#rpAcademic');await surface('#rpProfile>div');await width();
 assert.deepEqual(errors,[]);
 // Screen-only styles must not change the normal website, even if the
 // device has a dark preference.
 const web=await browser.newContext({viewport:{width:1280,height:900}});await web.route('**/*',r=>r.request().url().startsWith(base)?r.continue():r.abort());const w=await web.newPage();await w.goto(base);await w.waitForSelector('#loginForm');assert.equal(await w.locator('.rf-appearance-toggle').count(),0);await web.close();
 console.log('PASS Android early/persistent theme, real Admin search→stock, dark inventory/fee cards, light toggle, staff and student role switch, readable 320px navigation, no JS errors; website unchanged.');
 }finally{await browser.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
