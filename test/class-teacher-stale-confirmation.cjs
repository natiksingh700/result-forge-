'use strict';
const assert=require('node:assert/strict'),{randomUUID}=require('node:crypto'),jpeg=require('jpeg-js');
assert.equal(process.env.RF_DISPOSABLE,'yes');assert.equal(new URL(process.env.DATABASE_URL).hostname,'127.0.0.1');
const base='http://127.0.0.1:'+(process.env.PORT||5145)+'/',photo='data:image/jpeg;base64,'+jpeg.encode({width:100,height:100,data:Buffer.alloc(40000,220)},80).data.toString('base64');
(async()=>{
 let token='';const email=randomUUID()+'@example.invalid',pass=randomUUID();
 async function api(path,method='GET',body,status=200){const r=await fetch(base+'api/'+path,{method,headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},body:body===undefined?undefined:JSON.stringify(body)});const d=await r.json();assert.equal(r.status,status,path+' '+JSON.stringify(d));return d;}
 await api('auth/signup','POST',{email,pass,inviteCode:process.env.SIGNUP_CODE});token=(await api('auth/login','POST',{email,pass})).token;
 const create=async name=>(await api('staff-attendance/staff','POST',{name,code:name,photo,role:'Teacher',embedding:Array(1024).fill(.5),consent:true,model:'human-3.3.6-faceres'})).id;
 const a=await create('FIRST'),b=await create('SECOND'),c=await create('THIRD'),classKey='5TH',path='portal-admin/class-teacher';
 const set=(staffId,expectedStaffId,status=200)=>api(path,'POST',{classKey,staffId,...(expectedStaffId===undefined?{}:{expectedStaffId})},status);
 const get=async()=>(await api('portal-admin')).classTeachers.find(r=>r.class_key===classKey);
 const remove=(expectedStaffId,status=200)=>api(path+'?classKey='+classKey+(expectedStaffId===undefined?'':'&expectedStaffId='+encodeURIComponent(expectedStaffId)),'DELETE',undefined,status);
 await set(a,null);await set(b,a);
 assert.equal((await get()).staff_id,b);
 await remove(a,409);assert.equal((await get()).staff_id,b);
 await set(c,a,409);await set(c,null,409);assert.equal((await get()).staff_id,b);
 await set(c,b);assert.equal((await get()).staff_id,c);
 await set(c,b); // idempotent replay of a successful replacement, no mutation required.
 await remove(c);assert.equal(await get(),undefined);await remove(c); // already absent
 // Old callers that cannot supply a comparison token continue working.
 await set(a,undefined);await set(b,undefined);await remove(undefined);
 console.log('PASS stale confirmed remove/reassign blocked, explicit replacement succeeds and safe repeat/old clients remain compatible.');
 if(process.env.CHROME){
  const {chromium}=require('playwright-core'),browser=await chromium.launch({executablePath:process.env.CHROME,args:[...(await import('@sparticuz/chromium')).default.args,'--no-sandbox']});
  try{
   await set(a,null);
   const ctx=await browser.newContext({viewport:{width:1366,height:900}});
   await ctx.route('**/*',r=>r.request().url().startsWith(base)?r.continue():r.abort());
   const page=await ctx.newPage();page.setDefaultTimeout(10000);page.on('dialog',d=>d.accept());
   await page.goto(base);await page.fill('#loginEmail',email);await page.fill('#loginPassword',pass);await page.click('#loginForm button[type=submit]');await page.waitForSelector('#newStudent');
   await page.click('#userProfileWidget');await page.click('#rfPortalAdmin summary');await page.waitForFunction(()=>rfPortalAssignments.textContent.includes('FIRST'));
   // Another admin session reassigns while this browser still shows FIRST.
   await set(b,a);
   await page.locator('#rfPortalAssignments button').click();
   await page.waitForFunction(()=>rfPortalAdminStatus.textContent.includes('assignment changed')&&rfPortalAssignments.textContent.includes('SECOND'));
   assert.equal((await get()).staff_id,b);
   await page.selectOption('#rfPortalAssignmentForm [name=classKey]',classKey);
   await page.selectOption('#rfPortalAssignmentForm [name=staffId]',c);
   await page.click('#rfPortalAssignmentForm button[type=submit]');await page.waitForFunction(()=>rfPortalAdminStatus.textContent.includes('Class teacher assigned')&&rfPortalAssignments.textContent.includes('THIRD'));
   assert.equal((await get()).staff_id,c);
   console.log('PASS actual browser stale removal refreshes assignment, shows conflict, preserves new teacher; explicit replacement works.');
  }finally{await browser.close();}
 }
})().catch(e=>{console.error(e);process.exitCode=1;});
