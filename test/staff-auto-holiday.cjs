'use strict';
const assert=require('node:assert/strict'),{randomUUID,createHmac}=require('node:crypto'),{Pool}=require('pg');
assert.equal(process.env.RF_DISPOSABLE,'yes');assert.equal(new URL(process.env.DATABASE_URL).hostname,'127.0.0.1');
const base='http://127.0.0.1:'+(process.env.PORT||5091)+'/',email=randomUUID()+'@example.invalid',pass=randomUUID(),db=new Pool({connectionString:process.env.DATABASE_URL});let token='';
async function call(path,method='GET',body,expected){const r=await fetch(base+'api/'+path,{method,headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},body:JSON.stringify(body)});const j=await r.json();assert(expected?r.status===expected:r.ok,path+' '+r.status+' '+JSON.stringify(j));return j;}
const at=(d,t='14:30:00')=>d+'T'+t+'+05:30';
const shifted=(d,n)=>new Date(Date.parse(d+'T00:00:00Z')+n*86400000).toISOString().slice(0,10);
(async()=>{
 await call('auth/signup','POST',{email,pass,inviteCode:process.env.SIGNUP_CODE});token=(await call('auth/login','POST',{email,pass})).token;
 const today=(await call('staff-attendance')).today;let sun=shifted(today,-10);while(new Date(sun+'T12:00:00Z').getUTCDay()!==0)sun=shifted(sun,-1);
 const start=shifted(sun,-3),none=shifted(sun,-2),partial=shifted(sun,-1),explicitWorking=shifted(sun,1),explicitHoliday=shifted(sun,2),correct=shifted(sun,3),beforeStart=shifted(start,-1),future=shifted(today,3);
 const ids=[randomUUID(),randomUUID(),randomUUID()];
 for(let i=0;i<ids.length;i++)await db.query('INSERT INTO staff_attendance_people(user_email,id,name,staff_code,created_at) VALUES($1,$2,$3,$4,$5)',[email,ids[i],'QA '+i,'QA-'+i,at(beforeStart,'08:00:00')]);
 await db.query('INSERT INTO staff_attendance_rules(user_email,effective_from,finalized_through) VALUES($1,$2,$2::date-1)',[email,start]);
 const record=async(id,d,status)=>db.query('INSERT INTO staff_attendance_days(user_email,staff_id,attendance_date,status,method,note,recorded_at) VALUES($1,$2,$3,$4,$5,$6,$7)',[email,id,d,status,status==='Present'?'camera':'manual','QA fixture',at(d,'09:00:00')]);
 const finalize=async(d,t)=>+(await db.query('SELECT rf_staff_finalize($1,$2) AS n',[email,at(d,t)])).rows[0].n;
 const rows=async d=>(await db.query('SELECT staff_id,status,method FROM staff_attendance_days WHERE user_email=$1 AND attendance_date=$2 ORDER BY staff_id',[email,d])).rows;
 const day=async d=>(await db.query('SELECT is_working,automatic FROM staff_attendance_workdays WHERE user_email=$1 AND work_date=$2',[email,d])).rows[0];
 const override=async(d,working,now)=>db.query('SELECT rf_staff_set_workday($1,$2,$3,$4)',[email,d,working,at(now,'08:00:00')]);
 await record(ids[2],none,'Leave');await record(ids[0],partial,'Present');await record(ids[0],sun,'Present');await record(ids[0],explicitHoliday,'Present');
 await override(explicitWorking,true,start);await override(explicitHoliday,false,start);await override(future,false,start);
 assert.equal(await finalize(start,'14:29:59.999'),0);assert.equal(await day(start),undefined);assert.equal((await rows(start)).length,0);assert.equal(await day(beforeStart),undefined);
 assert.equal(await finalize(start,'14:30:00'),0);assert.deepEqual(await day(start),{is_working:false,automatic:true});assert.equal((await rows(start)).length,0);
 assert.equal(await finalize(none,'14:30:00'),0);assert.deepEqual(await day(none),{is_working:false,automatic:true});assert.equal((await rows(none)).length,1);assert.equal((await rows(none))[0].status,'Leave');
 assert.equal(await finalize(partial,'14:30:00'),2);assert.deepEqual(await day(partial),{is_working:true,automatic:true});assert.equal((await rows(partial)).length,3);
 assert.equal(await finalize(sun,'14:30:00'),2);assert.deepEqual(await day(sun),{is_working:true,automatic:true});
 assert.equal(await finalize(explicitWorking,'14:30:00'),3);assert.deepEqual(await day(explicitWorking),{is_working:true,automatic:false});
 assert.equal(await finalize(explicitHoliday,'14:30:00'),0);assert.deepEqual(await day(explicitHoliday),{is_working:false,automatic:false});assert.equal((await rows(explicitHoliday)).length,1);
 assert.equal(await finalize(correct,'14:30:00'),0);assert.deepEqual(await day(correct),{is_working:false,automatic:true});
 assert.deepEqual(await day(future),{is_working:false,automatic:false});assert.equal((await rows(future)).length,0);
 await call('staff-attendance/manual','PUT',{staffId:ids[0],date:correct,status:'Present',note:'Late correction'});assert.deepEqual(await day(correct),{is_working:true,automatic:true});assert.equal((await rows(correct)).length,3);assert.equal((await rows(correct)).filter(r=>r.method==='automatic').length,2);
 await call('staff-attendance/manual','PUT',{staffId:ids[0],date:correct,status:'Leave',note:'Correction: actually leave'});assert.deepEqual(await day(correct),{is_working:false,automatic:true});assert.equal((await rows(correct)).length,1);assert.equal((await rows(correct))[0].status,'Leave');
 await call('staff-attendance/manual','PUT',{staffId:ids[1],date:explicitHoliday,status:'Present',note:'Present on explicit holiday'});assert.deepEqual(await day(explicitHoliday),{is_working:false,automatic:false});assert.equal((await rows(explicitHoliday)).length,2);
 await call('staff-attendance/calendar','PUT',{date:start,working:true});assert.deepEqual(await day(start),{is_working:true,automatic:false});assert.equal((await rows(start)).length,3);
 await call('staff-attendance/manual','PUT',{staffId:ids[0],date:future,status:'Present',note:'No future attendance'},400);
 const snap=await call('staff-attendance?date='+correct);assert.equal(snap.automaticWorkdays[correct],false);
 const backup=await call('school-backup');assert(backup.archive.data.staff_attendance_workdays.some(r=>r.automatic===true));assert((await call('school-restore','POST',backup)).conflicts.length===0);
 // Simulate a legitimately signed pre-provenance backup of an explicit row.
 const legacy={...backup.archive,data:{...backup.archive.data,staff_attendance_workdays:backup.archive.data.staff_attendance_workdays.filter(r=>r.work_date===future).map(({automatic,...r})=>r)}};
 const signature=createHmac('sha256',process.env.AUTH_TOKEN_SECRET).update('ResultForge backup v2\n').update(JSON.stringify(legacy)).digest('hex');
 assert((await call('school-restore','POST',{archive:legacy,signature})).conflicts.length===0);assert.deepEqual(await day(future),{is_working:false,automatic:false});
 if(process.env.CHROME){
  const {chromium}=require('playwright-core'),browser=await chromium.launch({executablePath:process.env.CHROME,args:[...(await import('@sparticuz/chromium')).default.args,'--no-sandbox']});
  try{const ctx=await browser.newContext({viewport:{width:390,height:844}});await ctx.route('**/*',r=>r.request().url().startsWith(base)?r.continue():r.abort());const p=await ctx.newPage();p.setDefaultTimeout(15000);
   await p.goto(base);await p.fill('#loginEmail',email);await p.fill('#loginPassword',pass);await p.click('#loginForm button[type=submit]');await p.waitForSelector('#newStudent');await p.click('#openNav');await p.click('#navStaffSectionBtn');await p.click('#navStaffAttendanceBtn');
   await p.waitForFunction(()=>document.querySelector('#staffWorkdayLabel').textContent.length>0);await p.click('#staffMonthlyDetails summary');
   await p.fill('#staffDate',correct);await p.waitForFunction(d=>document.querySelector('#staffWorkdayLabel').textContent===d+' · Auto holiday',correct);
   assert(await p.locator('#staffMarkHoliday').isDisabled());assert(await p.locator('#staffMarkWorking').isEnabled());
   await p.fill('#staffDate',partial);await p.waitForFunction(d=>document.querySelector('#staffWorkdayLabel').textContent===d+' · Auto working day',partial);
   assert(await p.locator('#staffMarkWorking').isDisabled());assert(await p.locator('#staffMarkHoliday').isEnabled());
   console.log('PASS browser Auto holiday and Auto working day selected-state labels');
  }finally{await browser.close();}
 }
 // Upgrade today's already-finalized day from the old rule only when no explicit setting exists.
 const upgrade='upgrade-'+randomUUID()+'@example.invalid',u1=randomUUID(),u2=randomUUID();await db.query('INSERT INTO staff_attendance_people(user_email,id,name,staff_code,created_at) VALUES($1,$2,$3,$4,$5),($1,$6,$7,$8,$5)',[upgrade,u1,'Present QA','U1',at(today,'08:00:00'),u2,'Missing QA','U2']);await db.query('INSERT INTO staff_attendance_rules(user_email,effective_from,finalized_through) VALUES($1,$2,$2)',[upgrade,today]);await db.query("INSERT INTO staff_attendance_days(user_email,staff_id,attendance_date,status,method,recorded_at) VALUES($1,$2,$3,'Present','camera',$4)",[upgrade,u1,today,at(today,'09:00:00')]);await db.query('SELECT rf_staff_finalize($1,$2)',[upgrade,at(today,'15:00:00')]);assert.deepEqual((await db.query('SELECT is_working,automatic FROM staff_attendance_workdays WHERE user_email=$1 AND work_date=$2',[upgrade,today])).rows[0],{is_working:true,automatic:true});assert.equal((await db.query('SELECT status FROM staff_attendance_days WHERE user_email=$1 AND staff_id=$2 AND attendance_date=$3',[upgrade,u2,today])).rows[0].status,'Absent');console.log('PASS today-only transition from previous cutoff rule');
console.log('PASS exact cutoff, no prior backfill, zero Present holiday, partial Present, leave, Sunday, explicit priority, manual correction both directions, explicit working override, future guards and old/new backup compatibility');
})().catch(e=>{console.error(e);process.exitCode=1;}).finally(()=>db.end());
