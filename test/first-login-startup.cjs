'use strict';
const assert=require('node:assert/strict'),{randomUUID}=require('node:crypto'),{chromium}=require('playwright-core');
assert.equal(process.env.RF_DISPOSABLE,'yes');
assert.equal(new URL(process.env.DATABASE_URL).hostname,'127.0.0.1');
const base='http://127.0.0.1:'+(process.env.RF_TEST_PORT||5091)+'/',email=randomUUID()+'@example.invalid',pass=randomUUID();
(async()=>{
 const signup=await fetch(base+'api/auth/signup',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({email,pass,inviteCode:process.env.SIGNUP_CODE})});assert(signup.ok);
 const browser=await chromium.launch({executablePath:process.env.CHROME,args:[...(await import('@sparticuz/chromium')).default.args,'--no-sandbox']});
 try{
  const ctx=await browser.newContext({viewport:{width:1200,height:900}});let release,entered;
  const hold=new Promise(r=>release=r),hit=new Promise(r=>entered=r);let loginRequests=0,first=true;
  await ctx.route('**/*',async r=>{
   const url=r.request().url();if(!url.startsWith(base))return r.abort();
   if(url.endsWith('/api/auth/resume')&&first){first=false;entered();await hold;}
   if(url.endsWith('/api/auth/login'))loginRequests++;
   return r.continue();
  });
  const p=await ctx.newPage();await p.bringToFront();
  await p.goto(base);await hit;
  const submit=p.locator('#loginForm button[type=submit]');
  try {
   await p.fill('#loginEmail',email);await p.fill('#loginPassword',pass);
   assert(!(await submit.isEnabled()),'login may not submit natively before handlers are ready');
   assert(!(await p.locator('#demoLoginBtn').isEnabled()));
   assert(await p.locator('#rfAuthConnecting').isVisible());
   await p.locator('#loginPassword').press('Enter');
   await p.waitForTimeout(150);assert.equal(p.url(),base);assert.equal(loginRequests,0);
  }finally{release();}
  await p.waitForFunction(()=>!document.querySelector('#loginForm button[type=submit]').disabled);
  assert.equal(await p.locator('#loginEmail').inputValue(),email);assert.equal(await p.locator('#loginPassword').inputValue(),pass);
  assert(!(await p.locator('#rfAuthConnecting').isVisible()));
  await submit.click();await p.waitForSelector('#newStudent',{state:'visible'});
  assert.equal(loginRequests,1);
  console.log('PASS slow initial session probe keeps login and Demo disabled; typed form survives and login succeeds as soon as ready.');
 }finally{await browser.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
