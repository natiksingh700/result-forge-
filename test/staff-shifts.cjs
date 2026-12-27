'use strict';
const assert=require('node:assert/strict'),fs=require('node:fs'),{randomUUID}=require('node:crypto'),jpeg=require('jpeg-js'),{Pool}=require('pg'),shifts=require('../staff-attendance-shifts');
assert.equal(process.env.RF_DISPOSABLE,'yes');assert(process.env.RF_STAFF_TEST_CLOCK_FILE);assert.equal(new URL(process.env.DATABASE_URL).hostname,'127.0.0.1');
const base='http://127.0.0.1:'+(process.env.PORT||5091)+'/',date='2026-12-28',tomorrow='2026-12-29',at=(time,day=date)=>day+'T'+time+':00+05:30',clock=(time,day=date)=>fs.writeFileSync(process.env.RF_STAFF_TEST_CLOCK_FILE,at(time,day));
const db=new Pool({connectionString:process.env.DATABASE_URL});const model='human-3.3.6-faceres',embedding=Array(1024).fill(.5),photo='data:image/jpeg;base64,'+jpeg.encode({width:100,height:100,data:Buffer.alloc(40000,220)},80).data.toString('base64');
async function call(path,method='GET',body,token='',expected=200){const r=await fetch(base+'api/'+path,{method,headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},body:body===undefined?undefined:JSON.stringify(body)});const j=await r.json();assert.equal(r.status,expected,path+' '+JSON.stringify(j));return j;}
async function school(){const email=randomUUID()+'@example.invalid',pass=randomUUID();await call('auth/signup','POST',{email,pass,inviteCode:process.env.SIGNUP_CODE});const {token}=await call('auth/login','POST',{email,pass});const req=(p='',m='GET',b,s=200)=>call('staff-attendance'+p,m,b,token,s);return {req,email,pass,token,add:async code=>(await req('/staff','POST',{name:code,code,photo,consent:true,embedding,model})).id,scan:(id,phase,expected=200,vec=embedding)=>req('/scan','POST',{staffId:id,phase,model,frames:[{embedding:vec,real:.95,live:.95},{embedding:vec,real:.95,live:.95}]},expected)};}
const result=(s,id)=>s.todayRecords.find(r=>r.staff_id===id);
(async()=>{
 clock('07:00');const a=await school(),b=await school(),c=await school();
 const alternate={opening:'08:00',halfArrival:'09:00',fullDeparture:'13:00',closing:'14:00',entryCutoff:'13:30'};
 assert.equal((await a.req('/schedule','PUT',shifts.DEFAULT)).effectiveFrom,date);assert.equal((await b.req('/schedule','PUT',alternate)).effectiveFrom,date);
 await a.req('/schedule','PUT',{...shifts.DEFAULT,closing:'08:00'},400);
 const [full,late,halfArrival,halfDeparture,missing,absent]=await Promise.all(['FULL','LATE','HALF-ARRIVAL','HALF-DEPARTURE','MISSING','ABSENT'].map(a.add)),other=await b.add('OTHER'),otherMiss=await b.add('OTHER-MISS'),holiday=await c.add('HOLIDAY');
 clock('08:55');await a.scan(full,'departure',409);await a.scan(full,'entry');assert((await a.scan(full,'entry')).already);await a.scan(halfDeparture,'entry');await a.scan(missing,'entry');await b.scan(other,'entry');await b.scan(full,'departure',404);
 clock('09:30');await a.scan(late,'entry');
 clock('10:01');await a.scan(halfArrival,'entry');assert.equal(result(await a.req(),halfArrival).day_result,'Awaiting departure');
 clock('13:30');assert((await b.req()).cutoffClosed);assert.equal(result(await b.req(),otherMiss).status,'Absent');assert(!(await a.req()).cutoffClosed);
 assert.equal((await b.scan(other,'departure')).record.day_result,'Full Day');
 clock('13:59');assert.equal((await a.scan(halfDeparture,'departure')).record.day_result,'Half Day');
 clock('14:00');await a.scan(full,'departure',422,Array(1024).fill(40));assert.equal(result(await a.req(),full).departure_at,null);
 assert.equal((await a.scan(full,'departure')).record.day_result,'Full Day');assert((await a.scan(full,'departure')).already);
 const l=await a.scan(late,'departure');assert.equal(l.record.day_result,'Full Day');assert(l.record.late);
 assert.equal((await a.scan(halfArrival,'departure')).record.day_result,'Half Day');
 clock('14:30');const finalized=await a.req();assert(finalized.cutoffClosed);assert.equal(result(finalized,absent).status,'Absent');assert.equal(finalized.workdays[date],true);assert.equal((await c.req()).workdays[date],false);assert.equal((await c.req()).todayRecords.length,0);await a.scan(absent,'entry',409);
 clock('15:00');assert.equal(result(await a.req(),missing).day_result,'Departure missing');const next={opening:'07:30',halfArrival:'08:00',fullDeparture:'12:30',closing:'13:30',entryCutoff:'13:00'};
 assert.equal((await a.req('/schedule','PUT',next)).effectiveFrom,tomorrow);assert.equal((await a.req()).schedule.opening,'09:00');assert.equal((await a.req()).futureSchedule.opening,'07:30');
 clock('15:05');assert.equal((await a.scan(missing,'departure')).record.day_result,'Full Day');
 const original=result(await a.req(),halfArrival);await a.req('/manual','PUT',{staffId:halfArrival,date,status:'Present',entryTime:'11:00',departureTime:'10:00',note:'invalid'},400);
 await a.req('/manual','PUT',{staffId:halfArrival,date,status:'Present',entryTime:'16:00',note:'future'},400);
 await a.req('/manual','PUT',{staffId:halfArrival,date,status:'Full Day',note:'Supervisor reviewed'},200);const corrected=result(await a.req(),halfArrival);assert.equal(corrected.day_result,'Full Day');assert.equal(corrected.entry_at,original.entry_at);assert.equal(corrected.departure_at,original.departure_at);
 const archive=await call('school-backup','GET',undefined,a.token);assert.equal(archive.archive.data.staff_attendance_schedules.length,2);assert(archive.archive.data.staff_attendance_days.some(d=>d.staff_id===full&&d.entry_at&&d.departure_at));assert.deepEqual((await call('school-restore','POST',archive,a.token,201)).conflicts,[]);
 clock('08:01',tomorrow);assert.equal((await a.req()).schedule.opening,'07:30');await a.scan(full,'entry');clock('12:30',tomorrow);assert.equal((await a.scan(full,'departure')).record.day_result,'Half Day');
 const previous=(await a.req('?date='+date)).records.find(r=>r.staff_id===full&&r.attendance_date===date);assert.equal(previous.day_result,'Full Day');assert.equal(previous.shift_rules.opening,'09:00');
 const demo=(await call('auth/login','POST',{email:'demo@school.com',pass:'demo'})).token;await call('staff-attendance/schedule','PUT',alternate,demo,403);
 console.log('PASS independent per-school timing, strict entry/departure, both face checks, full/late/half arrivals and departures, auto-holiday/absence, missing departure review, after-closing checkout, manual validation, immutable historical rule snapshots, signed backup, school isolation and demo read-only');
 if(process.env.CHROME){
  const {chromium}=require('playwright-core'),browser=await chromium.launch({executablePath:process.env.CHROME,args:[...(await import('@sparticuz/chromium')).default.args,'--no-sandbox']});
  try{
   clock('12:35',tomorrow);const punch=await a.add('WEB-DEPARTURE');await a.scan(punch,'entry');clock('13:05',tomorrow);
   const ctx=await browser.newContext({viewport:{width:390,height:844}});await ctx.route('**/*',r=>r.request().url().startsWith(base)?r.continue():r.abort());const pg=await ctx.newPage();pg.setDefaultTimeout(15000);await pg.goto(base);await pg.fill('#loginEmail',a.email);await pg.fill('#loginPassword',a.pass);await pg.click('#loginForm button[type=submit]');await pg.waitForSelector('#newStudent');await pg.click('#openNav');await pg.click('#navStaffSectionBtn');await pg.click('#navStaffAttendanceBtn');await pg.waitForFunction(()=>document.querySelector('#staffRulesCurrent').textContent.includes('7:30'));await pg.fill('#staffDate',tomorrow);await pg.waitForFunction(d=>document.querySelector('#staffDate').value===d,tomorrow);await pg.click('#staffRulesDetails summary');assert.equal(await pg.locator('#staffRulesForm [name=opening]').inputValue(),'07:30');assert.equal(await pg.locator('#staffRulesForm [name=closing]').inputValue(),'13:30');await pg.selectOption('#staffScanPerson',full);assert(!(await pg.locator('#staffStartCamera').isEnabled()));assert((await pg.locator('#staffPunchStatus').innerText()).includes('Half Day'));await pg.selectOption('#staffScanPerson',punch);assert(await pg.locator('#staffStartCamera').isEnabled());assert((await pg.locator('#staffPunchStatus').innerText()).includes('Awaiting departure'));await pg.click('#staffDailyDetails summary');assert((await pg.locator('#staffList').innerText()).includes('Half Day'));assert(await pg.getByRole('columnheader',{name:'Departure (IST)'}).first().isVisible());
   for(const width of [320,390,1366]){await pg.setViewportSize({width,height:844});assert(await pg.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1));}
   await pg.setViewportSize({width:390,height:844});await pg.fill('#staffRulesForm [name=opening]','07:00');await pg.click('#staffRulesForm button');await pg.waitForFunction(()=>document.querySelector('#staffRulesMessage').textContent.includes('saved'));assert((await a.req()).futureSchedule.opening==='07:00');console.log('PASS mobile/desktop rules form, entry/departure columns, saved effective date, finished punch controls');
  }finally{await browser.close();}
 }
})().catch(e=>{console.error(e);process.exitCode=1;}).finally(()=>db.end());
