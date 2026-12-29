'use strict';
const assert=require('node:assert/strict'),{randomUUID}=require('node:crypto'),{Pool}=require('pg'),{chromium}=require('playwright-core');
assert.equal(process.env.RF_DISPOSABLE,'yes');assert.equal(new URL(process.env.DATABASE_URL).hostname,'127.0.0.1');
const origin='http://127.0.0.1:'+(process.env.PORT||5091)+'/',base=origin+'api/',path='portal-admin/staff-passwords/bulk';
async function call(p,method='GET',body,token='',status=200){const res=await fetch(base+p,{method,headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},body:body===undefined?undefined:JSON.stringify(body)}),data=await res.json();assert.equal(res.status,status,p+' '+JSON.stringify(data));return data;}
async function school(n){
 const email=randomUUID()+'@example.invalid',pass=randomUUID();await call('auth/signup','POST',{email,pass,inviteCode:process.env.SIGNUP_CODE});const{token}=await call('auth/login','POST',{email,pass}),api=(p,m,b,s)=>call(p,m,b,token,s),staff=[];
 for(let i=0;i<n;i++)staff.push(await api('staff-attendance/staff','POST',{name:'Regen QA '+i,role:'Driver',code:'D'+i}));
 return {email,pass,token,api,staff,credential:(id,action)=>api('portal-admin/credential','POST',{role:'staff',memberId:id,action})};
}
(async()=>{
 const a=await school(25),b=await school(1),[disabled,archived,pending,privateStaff]=a.staff;
 await a.credential(disabled.id,'disable');await a.api('staff-attendance/staff/'+archived.id,'PATCH',{archived:true});
 const db=new Pool({connectionString:process.env.DATABASE_URL,ssl:{rejectUnauthorized:false}}),row=async id=>(await db.query("SELECT password_hash,temporary_password,must_change FROM portal_credentials WHERE role='staff' AND member_id=$1",[id])).rows[0];
 const hashes=async()=>Object.fromEntries((await db.query("SELECT member_id,password_hash FROM portal_credentials WHERE user_email=$1 AND role='staff'",[a.email])).rows.map(r=>[r.member_id,r.password_hash]));
 let browser;
 try{
  const before=await hashes(),other=await row(b.staff[0].id);
  const force=(operationId,after='',confirm=true)=>({operationId,after,mode:'regenerate',confirm});
  await a.api(path,'POST',force(randomUUID(),'',false),400);
  await a.api(path,'POST',force(randomUUID(),'invalid'),409);
  await call(path,'POST',force(randomUUID()),'',401);
  assert.deepEqual(await hashes(),before);
  browser=await chromium.launch({executablePath:process.env.CHROME,args:[...(await import('@sparticuz/chromium')).default.args,'--no-sandbox']});
  async function open(mobile){
   const ctx=await browser.newContext(mobile?{viewport:{width:390,height:844},userAgent:'Mozilla/5.0 (Linux; Android 15) AppleWebKit/537.36 Chrome/131.0 Mobile Safari/537.36 ResultForgeAndroid/1.0.2'}:{viewport:{width:1366,height:900}});
   await ctx.route('**/*',r=>r.request().url().startsWith(origin)?r.continue():r.abort());
   const p=await ctx.newPage(),errors=[];p.on('pageerror',e=>errors.push(e.message));p.setDefaultTimeout(20000);
   await p.goto(origin);await p.fill('#loginEmail',a.email);await p.fill('#loginPassword',a.pass);await p.click('#loginForm button[type=submit]');
   if(mobile){await p.waitForSelector('#rfAppHub');await p.locator('.rf-app-update-secondary').click({timeout:2500}).catch(()=>{});await p.locator('.rf-app-header .rf-appearance-toggle').click();await p.getByRole('button',{name:'More tools',exact:true}).click();await p.getByRole('button',{name:'School Admin account settings',exact:true}).click();}
   else{await p.waitForSelector('#newStudent');await p.click('#themeToggleBtn');await p.click('#userProfileWidget');}
   assert.equal(await p.evaluate(()=>document.documentElement.dataset.theme),'dark');
   await p.locator('#rfPortalAdmin summary').click();await p.waitForFunction(()=>rfStaffAccountCount.textContent==='24');await p.click('#rfStaffAccountsTab');return {ctx,p,errors};
  }
  const centered=async p=>{const rect=await p.locator('#rfPortalDialog').evaluate(el=>{const b=el.getBoundingClientRect(),bg=getComputedStyle(el).backgroundColor,txt=getComputedStyle(el.querySelector('header h2')).color;return{left:b.left,top:b.top,width:b.width,height:b.height,vw:innerWidth,vh:innerHeight,bg,txt};});assert(Math.abs(rect.left-(rect.vw-rect.width)/2)<3,JSON.stringify(rect));assert(Math.abs(rect.top-(rect.vh-rect.height)/2)<3,JSON.stringify(rect));assert(Math.max(...rect.bg.match(/\d+/g).slice(0,3).map(Number))<130,rect.bg);assert(Math.max(...rect.txt.match(/\d+/g).slice(0,3).map(Number))>170,rect.txt);};
  // The actual reported state: all 23 active staff already have one-time
  // temporary passwords. The normal run must convey success, not failure.
  const {p,ctx,errors}=await open(false);p.once('dialog',d=>d.accept());await p.click('#rfBulkStaffPasswords');await p.waitForFunction(()=>rfPortalDialogBody.textContent.includes('Success: 23 active staff password(s) are already ready'));assert.deepEqual(await hashes(),before);await centered(p);
  await p.getByRole('button',{name:'View Staff Passwords',exact:true}).click();await p.waitForSelector('#rfPortalDialog',{state:'hidden'});
  assert(await p.locator('#rfPortalStaff').getByRole('button',{name:'Reveal password'}).count()===23);
  // Private password and existing staff session must be invalidated on force.
  const old=(await a.credential(privateStaff.id,'reveal')).password;
  const staffLogin=(await call('portal/login','POST',{role:'staff',rollNumber:privateStaff.roll_number,password:old})).token;
  await call('portal/password','POST',{password:'PrivateStaffOld123!'},staffLogin);
  const preForce=await hashes();
  p.once('dialog',async d=>{assert.match(d.message(),/Private and old random passwords will stop working; existing roll-number temporary passwords will keep the same value/);await d.dismiss();});
  await p.click('#rfRegenerateStaffPasswords');assert.deepEqual(await hashes(),preForce);
  // Simulate lost first response after the real server commits it.
  let sent,firstResult,lost=false;
  await p.route('**/api/'+path,async r=>{if(!lost&&r.request().postDataJSON().mode==='regenerate'){lost=true;sent=r.request().postDataJSON();const upstream=await r.fetch();assert(upstream.ok());firstResult=await upstream.json();await r.abort();}else await r.continue();});
  p.once('dialog',d=>d.accept());await p.click('#rfRegenerateStaffPasswords');await p.waitForFunction(()=>rfPortalDialogBody.textContent.includes('Partially completed'));
  assert(firstResult.next);const halfway=await hashes();const sorted=a.staff.filter(s=>s.id!==archived.id).sort((a,b)=>a.id.localeCompare(b.id));const firstIds=new Set(sorted.slice(0,20).filter(s=>s.id!==disabled.id).map(s=>s.id));
  for(const id of firstIds)assert.notEqual(halfway[id],preForce[id]);
  await p.getByRole('button',{name:'Resume Password Regeneration',exact:true}).last().click();await p.waitForFunction(()=>rfPortalDialogBody.textContent.includes('Completed · 24 staff checked'),{},{timeout:60000});
  const done=await hashes();for(const id of firstIds)assert.equal(done[id],halfway[id]);for(const id of Object.keys(done))assert.notEqual(done[id],preForce[id]);
  assert.match(await p.locator('#rfPortalDialogBody').innerText(),/Passwords reset\s+23/);await centered(p);
  assert.deepEqual(await a.api(path,'POST',sent),firstResult);assert.deepEqual(await hashes(),done);
  await a.api(path,'POST',force(sent.operationId,'invalid'),409);assert.deepEqual(await hashes(),done);
  await call('portal/login','POST',{role:'staff',rollNumber:privateStaff.roll_number,password:'PrivateStaffOld123!'},'',401);
  await call('portal/dashboard','GET',undefined,staffLogin,401);
  assert.equal(await row(disabled.id),undefined);assert.equal(await row(archived.id),undefined);assert.deepEqual(await row(b.staff[0].id),other);
  assert.equal(errors.length,0,errors.join('\n'));await ctx.close();
  console.log('PASS desktop dark modal centered, existing-ready success, cancel, lost-response resume, exact replay, invalid cursor, old session revoke, disabled/archive and tenant isolation');
  // On mobile, a deliberately new force operation regenerates a second time.
  const mobile=await open(true),m=mobile.p,prev=await hashes();m.once('dialog',d=>d.accept());
  await m.click('#rfRegenerateStaffPasswords');await m.waitForFunction(()=>rfPortalDialogBody.textContent.includes('Completed · 24 staff checked'),{},{timeout:60000});await centered(m);
  const final=await hashes();for(const id of Object.keys(final))assert.notEqual(final[id],prev[id]);
  await a.api(path,'POST',sent,409);assert.deepEqual(await hashes(),final); // obsolete run cannot be replayed to reset again
  await m.getByRole('button',{name:'View Staff Passwords',exact:true}).click();const rowSelector=m.locator('#rfPortalStaff .rf-portal-admin-row').filter({hasText:'Regen QA 2'}).filter({hasText:'Staff ID D2 ·'});await rowSelector.getByRole('button',{name:'Reveal password',exact:true}).click();
  const pw=await m.locator('#rfPortalDialogBody input[aria-label="Temporary password"]').inputValue();assert.equal(pw,pending.roll_number);
  const next=await call('portal/login','POST',{role:'staff',rollNumber:pending.roll_number,password:pw});assert(next.mustChange);
  await call(path,'POST',force(randomUUID()),next.token,401);
  await db.query("INSERT INTO rf_school_feature_locks(user_email,feature) VALUES($1,'staff_portal')",[a.email]);await a.api(path,'POST',force(randomUUID()),423);
  assert.deepEqual(mobile.errors,[]);await mobile.ctx.close();
  console.log('PASS Android dark modal, explicitly new regeneration, superseded replay rejection, actual Reveal password and first-login, staff token/feature denial');
 }finally{if(browser)await browser.close();await db.end();}
})().catch(e=>{console.error(e);process.exitCode=1;});
