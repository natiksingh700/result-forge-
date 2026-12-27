'use strict';
const assert=require('node:assert/strict'),{randomUUID,createHash,createHmac}=require('node:crypto'),bcrypt=require('bcrypt'),{Pool}=require('pg'),{chromium}=require('playwright-core');
assert.equal(process.env.RF_DISPOSABLE,'yes');
const origin='http://127.0.0.1:'+(process.env.PORT||5091)+'/',base=origin+'api/';
async function call(path,method='GET',body,token='',status=200){const response=await fetch(base+path,{method,headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},body:body===undefined?undefined:JSON.stringify(body)});const result=await response.json();assert.equal(response.status,status,path+' '+JSON.stringify(result));return result;}
async function makeSchool(n){const email=randomUUID()+'@example.invalid',pass=randomUUID();await call('auth/signup','POST',{email,pass,inviteCode:process.env.SIGNUP_CODE});const {token}=await call('auth/login','POST',{email,pass}),api=(p,m,b,s)=>call(p,m,b,token,s);
const students=Array.from({length:n},(_,i)=>({id:randomUUID(),studentName:'QA Student '+i,fatherName:i===3?'':'QA Father',classSection:'5TH'}));await api('students','POST',{students});return {email,pass,api,students};}
(async()=>{
 const a=await makeSchool(26),b=await makeSchool(1);const roster=(await a.api('portal-admin')).students,roll=id=>roster.find(x=>x.id===id).roll_number;
 const [legacy,already,disabled,missing,...fresh]=a.students;
 const cred=(id,action)=>a.api('portal-admin/credential','POST',{role:'student',memberId:id,action});
 await cred(legacy.id,'issue');await cred(already.id,'issue');await cred(disabled.id,'issue');await cred(disabled.id,'disable');
 const db=new Pool({connectionString:process.env.DATABASE_URL,ssl:{rejectUnauthorized:false}});try{
 const old='LegacyPassword123!',hash=await bcrypt.hash(old,10),key=createHash('sha256').update('rf-portal-v1:'+process.env.AUTH_TOKEN_SECRET).digest(),finger=createHmac('sha256',key).update('student:'+old).digest('hex');
 await db.query("UPDATE portal_credentials SET password_hash=$1,student_lookup=$2 WHERE user_email=$3 AND role='student' AND member_id=$4",[hash,finger,a.email,legacy.id]);
 const login=(student,password,expected=200)=>call('portal/login','POST',{role:'student',studentName:student.studentName,fatherName:student.fatherName,password},'',expected);
 const legacySession=await login(legacy,old),unchangedSession=await login(already,roll(already.id));
 const browser=await chromium.launch({executablePath:process.env.CHROME,args:[...(await import('@sparticuz/chromium')).default.args,'--no-sandbox']});
 try{const ctx=await browser.newContext({viewport:{width:1280,height:900}});await ctx.route('**/*',r=>r.request().url().startsWith(origin)?r.continue():r.abort());const p=await ctx.newPage();p.on('dialog',d=>d.accept());await p.goto(origin);await p.fill('#loginEmail',a.email);await p.fill('#loginPassword',a.pass);await p.click('#loginForm button[type=submit]');await p.waitForSelector('#newStudent');assert(!(await p.locator('#rfBulkStudentPasswords').isVisible()));await p.click('#userProfileWidget');await p.locator('#rfPortalAdmin summary').click();await p.waitForFunction(()=>rfStudentAccountCount.textContent==='26');assert(await p.locator('#rfBulkStudentPasswords').isVisible());await p.locator('#rfStaffAccountsTab').click();assert(!(await p.locator('#rfBulkStudentPasswords').isVisible()));await p.locator('#rfStudentAccountsTab').click();
 await p.click('#rfBulkStudentPasswords');await p.waitForFunction(()=>document.querySelector('#rfPortalDialogBody').textContent.includes('Completed · 26 students checked'),{},{timeout:60000});
 const body=await p.locator('#rfPortalDialogBody').innerText();for(const [label,num] of [['New passwords',22],['Old passwords converted',1],['Already correct',1],['Disabled logins skipped',1],['Missing father name',1]])assert(new RegExp(label+'\\s+'+num).test(body),body);
 await p.screenshot({path:'/tmp/rf-bulk-passwords.png'});await p.click('#rfPortalDialogClose');
 }finally{await browser.close();}
 await login(legacy,old,401);await call('portal/dashboard','GET',undefined,legacySession.token,401);await call('portal/dashboard','GET',undefined,unchangedSession.token);await login(legacy,roll(legacy.id));await login(fresh[0],roll(fresh[0].id));await login(disabled,roll(disabled.id),401);
 const other=(await b.api('portal-admin')).students[0];assert.equal(other.enabled,false);
 let after='',count=0;do{const result=await a.api('portal-admin/student-passwords/bulk','POST',{after});count+=result.already;assert.equal(result.generated+result.converted,0);after=result.next;}while(after);assert.equal(count,24);
 console.log('PASS real desktop Bulk Generate button, 26 students across two batches, old random conversion, no reset of correct sessions, skip disabled/missing father, another school unaffected, safe retry');
 }finally{await db.end();}
})().catch(e=>{console.error(e);process.exitCode=1;});
