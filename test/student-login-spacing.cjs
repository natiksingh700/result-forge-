'use strict';
const assert=require('node:assert/strict'),{randomUUID}=require('node:crypto'),{chromium}=require('playwright-core');
assert.equal(process.env.RF_DISPOSABLE,'yes');assert.equal(new URL(process.env.DATABASE_URL).hostname,'127.0.0.1');
const base='http://127.0.0.1:'+(process.env.PORT||5091)+'/';
async function call(path,method='GET',body,auth='',status=200){const r=await fetch(base+'api/'+path,{method,headers:{Authorization:'Bearer '+auth,'Content-Type':'application/json'},body:body===undefined?undefined:JSON.stringify(body)});const j=await r.json();assert.equal(r.status,status,path+' '+JSON.stringify(j));return j;}
async function account(){
 const email=randomUUID()+'@example.invalid',pass=randomUUID(),id=randomUUID();
 await call('auth/signup','POST',{email,pass,inviteCode:process.env.SIGNUP_CODE});const {token}=await call('auth/login','POST',{email,pass});
 await call('students','POST',{students:[{id,studentName:'Tanisha Sharma',fatherName:'Amit Kumar',classSection:'5TH'}]},token);
 const cred=await call('portal-admin/credential','POST',{role:'student',memberId:id,action:'issue'},token);
 return {id,password:cred.password};
}
(async()=>{
 const a=await account(),b=await account();
 const login=(password,studentName,fatherName,status=200)=>call('portal/login','POST',{role:'student',studentName,fatherName,password},'',status);
 for(const [studentName,fatherName] of [['Tanisha Sharma','Amit Kumar'],['tAnIsHaShArMa','aMiTkUmAr'],['  T A N I S H A  S H A R M A  ','A M I T K U M A R'],['Tanisha\u00a0Sharma','Amit\tKumar']]){
  const r=await login(a.password,studentName,fatherName);const d=await call('portal/dashboard','GET',undefined,r.token);assert.equal(d.member.id,a.id);assert.equal(d.member.name,'Tanisha Sharma');
 }
 const second=await login(b.password,'TANISHASHARMA','AMITKUMAR');assert.equal((await call('portal/dashboard','GET',undefined,second.token)).member.id,b.id);
 await login(a.password,'Tanisha Sharmx','Amit Kumar',401);await login(a.password,'Tanisha Sharma','Amit Kumax',401);await login(a.password+' ','TanishaSharma','AmitKumar',401);
 const browser=await chromium.launch({executablePath:process.env.CHROME,args:[...(await import('@sparticuz/chromium')).default.args,'--no-sandbox']});
 try{
  const context=await browser.newContext({viewport:{width:390,height:844},userAgent:'Mozilla/5.0 (Linux; Android 15) AppleWebKit/537.36 Chrome/131.0 Mobile Safari/537.36 ResultForgeAndroid/1.0.2'});
  await context.route('**/*',r=>r.request().url().startsWith(base)?r.continue():r.abort());
  const p=await context.newPage();await p.goto(base+'role-portal.html?role=student');
  await p.fill('[name=studentName]','TAnishAshaRMa');await p.fill('[name=fatherName]','A M i T    kumar');await p.fill('[name=password]',a.password);
  await p.click('#rpLoginForm button[type=submit]');await p.waitForSelector('#rpDashboard');assert((await p.locator('#rpDashboard').innerText()).includes('Tanisha Sharma'));
 }finally{await browser.close();}
 // All spellings share one failure-rate bucket. Five successful canonical
 // attempts plus the whitespace password rejection and browser attempt made seven.
 for(let i=0;i<5;i++)await login('999999999999','T anishaS h a r m a','amitkumar',401);
 await login('999999999999','tanisha     sharma','A M I T K U M A R',429);
 console.log('PASS whitespace and case variants, exact password required, distinct same-name pupils across schools, mobile login, normalized rate limit.');
})().catch(e=>{console.error(e);process.exitCode=1});
