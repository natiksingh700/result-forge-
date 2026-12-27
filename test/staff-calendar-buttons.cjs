'use strict';
const assert=require('node:assert/strict'),{randomUUID}=require('node:crypto'),{chromium}=require('playwright-core');
assert.equal(process.env.RF_DISPOSABLE,'yes');
const base='http://127.0.0.1:'+(process.env.PORT||5091)+'/',email=randomUUID()+'@example.invalid',pass=randomUUID();
let token='';
async function request(path,method='GET',body){const r=await fetch(base+'api/'+path,{method,headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},body:JSON.stringify(body)});const j=await r.json();assert(r.ok,path+' '+JSON.stringify(j));return j;}
(async()=>{
 await request('auth/signup','POST',{email,pass,inviteCode:process.env.SIGNUP_CODE});token=(await request('auth/login','POST',{email,pass})).token;
 const current=await request('staff-attendance'),today=current.today,previous=new Date(today+'T12:00:00Z');while(previous.getUTCDay()===0)previous.setUTCDate(previous.getUTCDate()-1);
 const day=previous.toISOString().slice(0,10);await request('staff-attendance/calendar','PUT',{date:day,working:true});
 const browser=await chromium.launch({executablePath:process.env.CHROME,args:[...(await import('@sparticuz/chromium')).default.args,'--no-sandbox']});
 try{
  const ctx=await browser.newContext({viewport:{width:390,height:844}});await ctx.route('**/*',r=>r.request().url().startsWith(base)?r.continue():r.abort());const p=await ctx.newPage();p.setDefaultTimeout(15000);
  let writes=0;p.on('request',req=>{if(req.method()==='PUT'&&req.url().endsWith('/staff-attendance/calendar'))writes++;});
  const open=async page=>{await page.waitForSelector('#newStudent');if(await page.locator('#openNav').isVisible())await page.click('#openNav');await page.click('#navStaffSectionBtn');await page.click('#navStaffAttendanceBtn');await page.waitForFunction(()=>document.querySelector('#staffWorkdayLabel').textContent.length>0);};
  await p.goto(base);await p.fill('#loginEmail',email);await p.fill('#loginPassword',pass);await p.click('#loginForm button[type=submit]');await open(p);
  assert(!await p.locator('#staffList').isVisible());assert(!await p.locator('#staffRecords').isVisible());assert(!await p.locator('#staffCalendarGrid').isVisible());
  await p.click('#staffDailyDetails summary');assert(await p.locator('#staffList').isVisible());assert(!await p.locator('#staffRecords').isVisible());
  await p.click('#staffMonthlyDetails summary');assert(await p.locator('#staffRecords').isVisible());assert(await p.locator('#staffCalendarGrid').isVisible());
  await p.click('#staffDailyDetails summary');assert(!await p.locator('#staffList').isVisible());
  await p.click('#staffMonthlyDetails summary');assert(!await p.locator('#staffRecords').isVisible());
  console.log('PASS daily and monthly register sections initially collapsed, independently expandable and collapsible; calendar inside monthly');await p.click('#staffMonthlyDetails summary');

  if(day!==today){await p.fill('#staffDate',day);await p.waitForFunction(d=>document.querySelector('#staffWorkdayLabel').textContent.startsWith(d),day);}
  const working=p.locator('#staffMarkWorking'),holiday=p.locator('#staffMarkHoliday');
  async function selected(w){assert(await working.isVisible());assert(await holiday.isVisible());assert.equal(await working.getAttribute('aria-pressed'),String(w));assert.equal(await holiday.getAttribute('aria-pressed'),String(!w));assert.equal(await working.isDisabled(),w);assert.equal(await holiday.isDisabled(),!w);}
  await selected(true);await working.evaluate(b=>b.click());assert.equal(writes,0);
  p.once('dialog',d=>d.dismiss());await holiday.click();await selected(true);assert.equal(writes,0);
  p.once('dialog',d=>d.accept());await holiday.click();await p.waitForFunction(()=>document.querySelector('#staffMarkHoliday').getAttribute('aria-pressed')==='true'&&!document.querySelector('#staffMarkWorking').disabled);await selected(false);assert.equal(writes,1);assert.equal((await request('staff-attendance?date='+day)).workdays[day],false);
  await holiday.evaluate(b=>b.click());assert.equal(writes,1);
  p.once('dialog',d=>d.accept());await working.click();await p.waitForFunction(()=>document.querySelector('#staffMarkWorking').getAttribute('aria-pressed')==='true'&&!document.querySelector('#staffMarkHoliday').disabled);await selected(true);assert.equal(writes,2);assert.equal((await request('staff-attendance?date='+day)).workdays[day],true);
  for(const width of [320,390,1366]){await p.setViewportSize({width,height:844});await p.waitForTimeout(100);const [a,b]=await p.evaluate(()=>['#staffMarkWorking','#staffMarkHoliday'].map(sel=>{const r=document.querySelector(sel).getBoundingClientRect();return {x:r.x,y:r.y,width:r.width,height:r.height};}));assert(Math.abs(a.y-b.y)<2);assert(a.x+a.width<=b.x+1);assert(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1));}
  assert.equal(await p.locator('#staffPlanDate, #staffPlanWorking, #staffPlanHoliday, .staffPlanBox').count(),0);
  assert(await p.getByText('Automatic school day status at 2:30 PM IST:',{exact:false}).isVisible());
  assert.equal(await p.locator('#staffManualDate').getAttribute('max'),today);assert.equal(await p.locator('#staffDate').getAttribute('max'),today);
  assert.equal(await p.locator('#staffDate').inputValue(),day);
  console.log('PASS removed future scheduling controls, automatic decision explained, manual dates bounded to today');
  const demo=await browser.newContext({viewport:{width:390,height:844}});await demo.route('**/*',r=>r.request().url().startsWith(base)?r.continue():r.abort());const d=await demo.newPage();await d.goto(base);await d.click('#demoLoginBtn');await open(d);await d.click('#staffMonthlyDetails summary');assert(await d.locator('#staffMarkWorking').isVisible());assert(await d.locator('#staffMarkHoliday').isVisible());assert(await d.locator('#staffMarkWorking').isDisabled());assert(await d.locator('#staffMarkHoliday').isDisabled());assert.equal(await d.locator('#staffPlanDate, #staffPlanWorking, #staffPlanHoliday').count(),0);
  console.log('PASS both visible, selected state, no duplicate/cancelled write, confirmed holiday/working update, 320/390/1366 responsive, demo read-only');
 }finally{await browser.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
