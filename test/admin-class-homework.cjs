'use strict';
const assert=require('node:assert/strict'),{randomUUID}=require('node:crypto'),jpeg=require('jpeg-js'),{chromium}=require('playwright-core'),{Client}=require('pg');
assert.equal(process.env.RF_DISPOSABLE,'yes');assert.equal(new URL(process.env.DATABASE_URL).hostname,'127.0.0.1');
const base='http://127.0.0.1:'+(process.env.PORT||5152)+'/',photo='data:image/jpeg;base64,'+jpeg.encode({width:100,height:100,data:Buffer.alloc(40000,220)},80).data.toString('base64');
async function api(path,method='GET',body,token='',expected=200){const r=await fetch(base+'api/'+path,{method,headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},body:body===undefined?undefined:JSON.stringify(body)});const data=await r.json();assert.equal(r.status,expected,path+' '+JSON.stringify(data));return data;}
async function school(){
 const email=randomUUID()+'@example.invalid',pass=randomUUID();await api('auth/signup','POST',{email,pass,inviteCode:process.env.SIGNUP_CODE});
 const {token}=await api('auth/login','POST',{email,pass}), req=(p,m,b,s)=>api(p,m,b,token,s);
 const state=await req('school-records');await req('school-records','PUT',{version:state.version,payload:{...state.payload,classes:[],cards:[],templates:{},fees:{},subjects:{'5TH':['Math','English','Science','Art'],'6TH':['Hindi']}}});
 async function staff(name,code){const p=await req('staff-attendance/staff','POST',{name,code,role:'Teacher',photo,consent:true,embedding:Array(1024).fill(.5),model:'human-3.3.6-faceres'});const login=await api('portal/login','POST',{role:'staff',rollNumber:p.roll_number,password:p.roll_number});return {id:p.id,token:login.token,post:(classKey,subject,details,dueDate)=>api('portal/homework/batch','POST',{classKey,requestId:randomUUID(),entries:[{subject,details,dueDate}]},login.token)};}
 return {email,pass,req,token,staff};
}
(async()=>{
 const a=await school(),b=await school(),alice=await a.staff('Alice Teacher','A1'),bob=await a.staff('Bob Teacher','B1'),other=await b.staff('Other school teacher','A1');
 const today=require('../school-data').todayInIndia(),prev=new Date(Date.parse(today+'T00:00:00Z')-86400000).toISOString().slice(0,10);
 const calendar=require('../school-calendar');assert.equal(calendar.startYear(today),calendar.startYear(prev),'Use a date away from academic rollover for this fixture');
 await a.req('portal-admin/assignment','POST',{staffId:bob.id,classKey:'5TH',subject:'Science'});
 await alice.post('5TH','Math','Fractions today',today);
 await bob.post('5TH','Math','Another math assignment',today);
 await bob.post('5TH','Art','Archived subject homework',today);
 await alice.post('6TH','Hindi','Other class',today);
 await alice.post('5TH','English','Previous IST day',today);
 await other.post('5TH','English','Other school only',today);
 const db=new Client({connectionString:process.env.DATABASE_URL});await db.connect();
 // Exact IST publication date independent of due date and UTC server timezone.
 await db.query("UPDATE portal_homework SET created_at=($2::date::timestamp AT TIME ZONE 'Asia/Kolkata') + interval '23 hours 55 minutes' WHERE user_email=$1 AND details='Previous IST day'",[a.email,prev]);
 const state=await a.req('school-records');await a.req('school-records','PUT',{version:state.version,payload:{...state.payload,subjects:{'5TH':['Math','English','Science'],'6TH':['Hindi']}}});
 const query=(date,scope='day',cl='5TH')=>'portal-admin/class-homework?'+new URLSearchParams({date,classKey:cl,scope});
 const r=await a.req(query(today));
 assert.equal(r.homework.length,3);assert.deepEqual(r.homework.filter(h=>h.subject_key==='MATH').map(h=>h.teacher_name).sort(),['Alice Teacher','Bob Teacher']);
 assert(!r.homework.some(h=>h.details==='Other school only'||h.details==='Other class'));
 assert.equal(r.subjects.find(s=>s.key==='SCIENCE').assignedStaff[0],'Bob Teacher');
 assert.equal(r.subjects.find(s=>s.key==='ART').configured,false);
 assert.equal((await a.req(query(prev))).homework[0].details,'Previous IST day');
 assert.equal((await a.req(query(prev))).homework[0].due_date,today);
 assert.equal((await a.req(query(today,'session'))).homework.length,4);
 assert.equal((await a.req(query(today,'day','6TH'))).homework.length,1);
 assert.equal((await b.req(query(today))).homework.length,1);
 await api(query(today),'GET',undefined,alice.token,401);await api(query(today),'GET',undefined,'',401);
 await a.req(query('2099-01-01'),'GET',undefined,400);await a.req(query(today,'bad'),'GET',undefined,400);await a.req(query(today,'day','FAKE'),'GET',undefined,400);
 await db.query("INSERT INTO rf_school_feature_locks(user_email,feature) VALUES($1,'homework')",[a.email]);
 await a.req(query(today),'GET',undefined,423);await db.query("DELETE FROM rf_school_feature_locks WHERE user_email=$1 AND feature='homework'",[a.email]);await db.end();
 console.log('PASS API: IST publication day, all session, pending/retired, multiple staff, other class/school, staff and unauthenticated denied, homework lock.');
 if(process.env.CHROME){
  const browser=await chromium.launch({executablePath:process.env.CHROME,args:[...(await import('@sparticuz/chromium')).default.args,'--no-sandbox']});
  try{
   for(const mobile of [false,true]){
    const ctx=await browser.newContext(mobile?{viewport:{width:320,height:844},userAgent:'Mozilla/5.0 (Linux; Android 15) AppleWebKit/537.36 Chrome/131.0 Mobile Safari/537.36 ResultForgeAndroid/1.0.2'}:{viewport:{width:1440,height:900}});
    await ctx.route('**/*',r=>r.request().url().startsWith(base)?r.continue():r.abort());
    const p=await ctx.newPage();await p.goto(base);await p.fill('#loginEmail',a.email);await p.fill('#loginPassword',a.pass);await p.click('#loginForm button[type=submit]');
    if(mobile){await p.waitForSelector('#rfAppBottom');await p.locator('#rfAppBottom [data-group=staff]').click();await p.locator('[data-rf-route=navClassHomeworkBtn]').click();}
    else{await p.waitForSelector('#newStudent');await p.click('#navStaffSectionBtn');await p.click('#navClassHomeworkBtn');}
    await p.waitForFunction(()=>staffHomeworkClass.options.length>1);await p.selectOption('#staffHomeworkClass','5TH');
    await p.waitForFunction(()=>staffHomeworkList.textContent.includes('Fractions today'));
    assert.equal(await p.locator('[data-subject=MATH] .rf-report-entry').count(),2);
    assert((await p.locator('[data-subject=MATH]').innerText()).includes('Alice Teacher'));
    assert((await p.locator('[data-subject=SCIENCE]').innerText()).includes('Pending'));
    assert((await p.locator('[data-subject=SCIENCE]').innerText()).includes('Bob Teacher'));
    assert((await p.locator('#staffHomeworkSummary').innerText()).includes('Pending'));assert((await p.locator('#staffHomeworkStatus').innerText()).includes('Pending: English, Science'));
    assert(!(await p.locator('#staffHomeworkList').innerText()).includes('Previous IST day'));
    await p.selectOption('#staffHomeworkPeriod','session');await p.waitForFunction(()=>staffHomeworkList.textContent.includes('Previous IST day'));
    await p.selectOption('#staffHomeworkPeriod','day');await p.fill('#staffHomeworkDate',prev);
    await p.waitForFunction(()=>staffHomeworkList.textContent.includes('Previous IST day')&&!staffHomeworkList.textContent.includes('Fractions today'));
    await p.fill('#staffHomeworkDate',today);await p.waitForFunction(()=>staffHomeworkList.textContent.includes('Fractions today'));
    const gotIt=p.getByRole('button',{name:'Got it',exact:true});if(await gotIt.isVisible())await gotIt.click();
    await p.evaluate(()=>document.documentElement.dataset.theme='dark');await p.waitForTimeout(500);
    const bg=await p.locator('#staffHomeworkClass').evaluate(e=>getComputedStyle(e).backgroundColor);assert(+bg.match(/\d+/)[0]<100,'Dark class control: '+bg);
    assert(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+2));
    await p.screenshot({path:'/tmp/class-homework-'+(mobile?'mobile':'desktop')+'.png'});
    await p.selectOption('#staffHomeworkClass','6TH');await p.waitForFunction(()=>staffHomeworkList.textContent.includes('Other class')&&!staffHomeworkList.textContent.includes('Fractions today'));
    if(!mobile){await p.click('#navStaffDatabaseBtn');await p.waitForSelector('#staffDatabasePage',{state:'visible'});assert(await p.locator('#staffHomeworkPage').isHidden());}
    await ctx.close();
   }
  }finally{await browser.close();}
  console.log('PASS Admin desktop and Android: Staff Management route, dates, whole session, all staff homework, pending subjects, class switch, narrow page, dark mode.');
 }
})().catch(e=>{console.error(e);process.exitCode=1;});
