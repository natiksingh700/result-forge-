'use strict';
const assert=require('node:assert/strict'),{randomUUID}=require('node:crypto'),{Pool}=require('pg'),{chromium}=require('playwright-core');
assert.equal(process.env.RF_DISPOSABLE,'yes');assert.equal(new URL(process.env.DATABASE_URL).hostname,'127.0.0.1');
const origin='http://127.0.0.1:'+(process.env.PORT||5091)+'/',base=origin+'api/',path='portal-admin/staff-passwords/bulk';
async function call(p,method='GET',body,token='',status=200){const res=await fetch(base+p,{method,headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},body:body===undefined?undefined:JSON.stringify(body)}),data=await res.json();assert.equal(res.status,status,p+' '+JSON.stringify(data));return data;}
async function school(n){
 const email=randomUUID()+'@example.invalid',pass=randomUUID();await call('auth/signup','POST',{email,pass,inviteCode:process.env.SIGNUP_CODE});const{token}=await call('auth/login','POST',{email,pass}),api=(p,m,b,s)=>call(p,m,b,token,s),staff=[];
 for(let i=0;i<n;i++)staff.push(await api('staff-attendance/staff','POST',{name:'Refresh Staff '+i,role:'Driver',code:'D'+i}));
 return {email,pass,token,api,staff};
}
(async()=>{
 const a=await school(28),b=await school(2),db=new Pool({connectionString:process.env.DATABASE_URL,ssl:{rejectUnauthorized:false}});
 await a.api('portal-admin/credential','POST',{role:'staff',memberId:a.staff[0].id,action:'disable'});
 const hashes=async school=>Object.fromEntries((await db.query("SELECT member_id,password_hash FROM portal_credentials WHERE user_email=$1 AND role='staff'",[school.email])).rows.map(r=>[r.member_id,r.password_hash]));
 const batches=async operation=>(await db.query('SELECT cursor,result FROM portal_staff_password_runs WHERE user_email=$1 AND operation_id=$2 ORDER BY sequence',[a.email,operation])).rows;
 const initialOther=await hashes(b);let browser;
 try{
  assert.equal((await a.api('portal-admin')).schoolEmail,a.email);
  await b.api(path,'POST',{expectedSchool:a.email,mode:'regenerate',operationId:randomUUID(),confirm:true,after:''},409);assert.deepEqual(await hashes(b),initialOther);
  browser=await chromium.launch({executablePath:process.env.CHROME,args:[...(await import('@sparticuz/chromium')).default.args,'--no-sandbox']});
  async function open(mobile){
   const ctx=await browser.newContext(mobile?{viewport:{width:390,height:844},userAgent:'Mozilla/5.0 (Linux; Android 15) AppleWebKit/537.36 Chrome/131.0 Mobile Safari/537.36 ResultForgeAndroid/1.0.2'}:{viewport:{width:1366,height:900}});
   await ctx.route('**/*',r=>r.request().url().startsWith(origin)?r.continue():r.abort());
   const p=await ctx.newPage(),errors=[];p.on('pageerror',e=>errors.push(e.message));p.setDefaultTimeout(20000);
   await p.goto(origin);await p.fill('#loginEmail',a.email);await p.fill('#loginPassword',a.pass);await p.click('#loginForm button[type=submit]');
   if(mobile){await p.waitForSelector('#rfAppHub');await p.locator('.rf-app-update-secondary').click({timeout:2500}).catch(()=>{});await p.getByRole('button',{name:'More tools',exact:true}).click();await p.getByRole('button',{name:'School Admin account settings',exact:true}).click();}
   else{await p.waitForSelector('#newStudent');await p.click('#userProfileWidget');}
   await p.locator('#rfPortalAdmin summary').click();await p.waitForFunction(()=>rfStaffAccountCount.textContent==='28');await p.click('#rfStaffAccountsTab');return {ctx,p,errors};
  }
  const completed=async p=>{await p.waitForFunction(()=>rfPortalDialogBody.textContent.includes('Completed · 28 staff checked'),{},{timeout:60000});assert.match(await p.locator('#rfPortalDialogBody').innerText(),/Passwords reset\s+27/);};
  const desktop=await open(false),p=desktop.p;
  const firstHash=await hashes(a);let submitted=[],rotated=false;
  await p.route('**/api/'+path,async r=>{
   const request=r.request().postDataJSON();submitted.push(request);
   if(submitted.length===1){
    const before=await p.evaluate(()=>sessionStorage.authToken),reply=await r.fetch();assert(reply.ok());assert((await reply.json()).next);
    // Focus resumes the actual browser's server-backed authenticated device.
    // Let the bearer expiry timestamp advance before sending the focus event.
    await new Promise(res=>setTimeout(res,1300));const renewal=p.waitForResponse(res=>res.url().endsWith('/api/auth/resume')&&res.ok());
    await p.evaluate(()=>window.dispatchEvent(new Event('focus')));
    await renewal;await p.waitForFunction(old=>sessionStorage.authToken!==old,before);
    assert.equal(await p.evaluate(()=>sessionStorage.currentUser),a.email);rotated=true;
    await r.fulfill({response:reply});
   }else await r.continue();
  });
  p.once('dialog',d=>d.accept());await p.click('#rfRegenerateStaffPasswords');await completed(p);
  assert(rotated);assert.equal(submitted.length,2);assert(submitted.every(x=>x.expectedSchool===a.email&&x.operationId===submitted[0].operationId));
  assert.equal((await batches(submitted[0].operationId)).length,2);
  const forceHash=await hashes(a);for(const id of Object.keys(forceHash))assert.notEqual(forceHash[id],firstHash[id]);assert.deepEqual(await hashes(b),initialOther);
  assert.deepEqual(desktop.errors,[]);await desktop.ctx.close();
  console.log('PASS actual desktop 28-staff regeneration spans same-school focus/auth/resume bearer rotation, all batches complete without restarting');
  const mobile=await open(true),m=mobile.p;
  // Invalid/expired bearer with real device cookie: resume same school and
  // retry exactly the same first page (not a second regeneration).
  const authCalls=[],requestBodies=[];
  m.on('response',r=>{if(r.url().endsWith('/api/auth/resume'))authCalls.push(r.status());});
  m.on('request',r=>{if(r.url().endsWith('/api/'+path))requestBodies.push(r.postDataJSON());});
  await m.evaluate(()=>sessionStorage.authToken='expired-bearer-for-isolated-test');
  m.once('dialog',d=>d.accept());await m.click('#rfRegenerateStaffPasswords');await completed(m);
  assert(authCalls.includes(200));assert(requestBodies.length>=3);assert.deepEqual(requestBodies[0],requestBodies[1]);
  assert.equal((await batches(requestBodies[0].operationId)).length,2);
  assert.deepEqual(mobile.errors,[]);await mobile.ctx.close();
  console.log('PASS Android expired bearer, real saved-device renewal, exact same operation/cursor retry and no duplicate resets');
  const switched=await open(false),q=switched.p;let changed=false,op,partialHashes;
  const starting=await hashes(a);
  await q.route('**/api/'+path,async r=>{
   if(!changed){
    changed=true;op=r.request().postDataJSON().operationId;const result=await r.fetch();assert(result.ok());
    partialHashes=await hashes(a);
    // Model another authorized school login completing during the old request.
    // The old operation must not be sent under the new account.
    await q.evaluate(({email,token})=>{sessionStorage.currentUser=email;sessionStorage.authToken=token;},{email:b.email,token:b.token});
    await r.fulfill({response:result});
   }else await r.continue();
  });
  q.once('dialog',d=>d.accept());await q.click('#rfRegenerateStaffPasswords');
  await q.waitForFunction(()=>rfPortalDialogBody.textContent.includes('School account changed'));
  assert.equal((await batches(op)).length,1);assert.deepEqual(await hashes(b),initialOther);
  assert.equal(await q.evaluate(email=>sessionStorage.getItem('rf.staff.regenerate.'+email),a.email),op);
  assert.equal(await q.evaluate(email=>sessionStorage.getItem('rf.staff.regenerate.'+email),b.email),null);
  assert.equal(await q.locator('#rfPortalDialogBody').getByRole('button',{name:'Resume Password Regeneration'}).count(),0);
  const firstIds=a.staff.filter(s=>s.id!==a.staff[0].id).sort((x,y)=>x.id.localeCompare(y.id)).filter(s=>starting[s.id]!==partialHashes[s.id]).map(s=>s.id);assert(firstIds.length>=19);
  // Return to the originally authenticated school and use the stored request.
  await q.evaluate(({email,token})=>{sessionStorage.currentUser=email;sessionStorage.authToken=token;},{email:a.email,token:a.token});
  await q.click('#rfPortalDialogClose');await q.locator('#rfPortalAdmin summary').click();await q.locator('#rfPortalAdmin summary').click();
  await q.waitForFunction(()=>rfStaffAccountCount.textContent==='28'&&rfRegenerateStaffPasswords.textContent.includes('Resume'));
  await q.click('#rfRegenerateStaffPasswords');await completed(q);
  assert.equal((await batches(op)).length,2);
  const finished=await hashes(a);for(const id of firstIds)assert.equal(finished[id],partialHashes[id]);assert.deepEqual(await hashes(b),initialOther);assert.deepEqual(switched.errors,[]);
  await switched.ctx.close();
  console.log('PASS genuine account change pauses safely, no other school mutations, returning to original school resumes saved operation without resetting first page twice');
 }finally{if(browser)await browser.close();await db.end();}
})().catch(e=>{console.error(e);process.exitCode=1;});
