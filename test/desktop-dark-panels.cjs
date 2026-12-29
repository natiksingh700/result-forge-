'use strict';
const assert=require('node:assert/strict'),{randomUUID}=require('node:crypto'),jpeg=require('jpeg-js'),{chromium}=require('playwright-core');
assert.equal(process.env.RF_DISPOSABLE,'yes');assert.equal(new URL(process.env.DATABASE_URL).hostname,'127.0.0.1');
const base='http://127.0.0.1:'+(process.env.PORT||5091)+'/',email=randomUUID()+'@example.invalid',pass=randomUUID();
async function call(path,method='GET',body,token=''){const r=await fetch(base+'api/'+path,{method,headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},body:body===undefined?undefined:JSON.stringify(body)});const j=await r.json();assert(r.ok,path+' '+r.status+' '+JSON.stringify(j));return j;}
(async()=>{
 await call('auth/signup','POST',{email,pass,inviteCode:process.env.SIGNUP_CODE});const token=(await call('auth/login','POST',{email,pass})).token,req=(p,m,b)=>call(p,m,b,token);
 await req('school-records','PUT',{version:0,payload:{classes:['5TH'],cards:[],templates:{},fees:{'5TH':12000},subjects:{'5TH':['English']}}});
 await req('students','POST',{students:[{id:randomUUID(),studentName:'Theme Student',fatherName:'Theme Parent',classSection:'5TH',feeAmount:12000}]});
 const photo='data:image/jpeg;base64,'+jpeg.encode({width:100,height:100,data:Buffer.alloc(40000,220)},80).data.toString('base64');
 await req('staff-attendance/staff','POST',{name:'Theme Teacher',code:'T1',role:'Teacher',photo,consent:true,embedding:Array(1024).fill(.5),model:'human-3.3.6-faceres'});
 const browser=await chromium.launch({executablePath:process.env.CHROME,args:[...(await import('@sparticuz/chromium')).default.args,'--no-sandbox']});
 try{
 const ctx=await browser.newContext({viewport:{width:1440,height:900}});await ctx.route('**/*',r=>r.request().url().startsWith(base)?r.continue():r.abort());const p=await ctx.newPage();const errors=[];p.on('pageerror',e=>errors.push(e.message));
 await p.goto(base);await p.fill('#loginEmail',email);await p.fill('#loginPassword',pass);await p.click('#loginForm button[type=submit]');await p.waitForSelector('#newStudent');
 const toggle=()=>p.click('#themeToggleBtn');
 async function check(sel,expectedDark=true){const loc=p.locator(sel).first();await loc.waitFor();const {bg,fg,contrast}=await loc.evaluate(e=>{
  const nums=c=>c.match(/[\d.]+/g).map(Number),lum=c=>c.slice(0,3).map(x=>{x/=255;return x<=.04045?x/12.92:((x+.055)/1.055)**2.4}).reduce((s,x,i)=>s+x*[.2126,.7152,.0722][i],0);
  const st=getComputedStyle(e),fg=nums(st.color);let bg=nums(st.backgroundColor),node=e;while(bg[3]===0&&node.parentElement){node=node.parentElement;bg=nums(getComputedStyle(node).backgroundColor);}
  return {bg,fg,contrast:(Math.max(lum(bg),lum(fg))+.05)/(Math.min(lum(bg),lum(fg))+.05)};
 });if(expectedDark){assert(Math.max(...bg.slice(0,3))<135,sel+' bright surface '+bg);assert(contrast>=4.5,sel+' contrast '+contrast+' '+bg+' '+fg);}else assert(Math.min(...bg.slice(0,3))>200,sel+' light surface '+bg);}
 await p.click('#userProfileWidget');await p.locator('#rfPortalAdmin summary').click();await p.waitForFunction(()=>rfStudentAccountCount.textContent==='1'&&rfStaffAccountCount.textContent==='1');
 await check('.rf-account-tabs',false);await check('.rf-account-bulk',false);await toggle();
 await check('.rf-account-tabs');await check('.rf-account-bulk');await check('.rf-account-bulk small');await check('.rf-account-search');await check('#rfStaffAccountsTab');await p.click('#rfStaffAccountsTab');await p.waitForTimeout(350);await check('#rfStudentAccountsTab');
 await toggle();await check('.rf-account-tabs',false);await toggle();
 if(!(await p.locator('#navShowFeeManagerBtn').isVisible()))await p.click('#navFeeSectionBtn');
 await p.click('#navShowFeeManagerBtn');await p.waitForSelector('.rf-books [data-main]:not([hidden])');await check('.rf-books');await check('.rf-books h3');await check('.rf-books .cards>div:nth-child(2)');await check('.rf-books label');await toggle();await check('.rf-books',false);await toggle();
 if(!(await p.locator('#navStaffReportsBtn').isVisible()))await p.click('#navStaffSectionBtn');await p.click('#navStaffReportsBtn');await p.waitForSelector('#staffReportList details');await check('.rf-report-dropdown');await check('.rf-report-name strong');await check('.rf-report-name small');await check('.rf-report-count');await toggle();await check('.rf-report-dropdown',false);await toggle();
 if(!(await p.locator('#navStaffMarksBtn').isVisible()))await p.click('#navResultSectionBtn');await p.click('#navStaffMarksBtn');await check('.rf-result-ptm');await check('.rf-result-ptm h2');await check('.rf-result-ptm label');await check('.rf-marks-panel:not(.rf-result-ptm)');await check('.rf-marks-panel:not(.rf-result-ptm) h2');await check('.rf-marks-note');await check('.rf-marks-panel:not(.rf-result-ptm) .rf-marks-status');await p.locator('#staffMarksView .rf-marks-filters select').first().selectOption('5TH');await check('.rf-marks-row');await toggle();await check('.rf-result-ptm',false);await check('.rf-marks-panel:not(.rf-result-ptm)',false);assert.deepEqual(errors,[]);
 console.log('PASS actual desktop Login accounts, Fee overview loaded, Staff Reports, PTM and marks dark/light toggles; text contrast >=4.5; marks rows readable.');
 }finally{await browser.close();}
})().catch(e=>{console.error(e);process.exitCode=1});
