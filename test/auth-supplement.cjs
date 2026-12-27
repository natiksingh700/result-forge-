'use strict';
const assert=require('assert/strict'),{randomUUID}=require('crypto'),fs=require('fs'),http=require('http');
assert.equal(process.env.RF_DISPOSABLE,'yes');
const base='http://127.0.0.1:'+process.env.PORT;
const owner=process.env.RF_PLATFORM_OWNER_EMAIL,schoolPass='SchoolPassword123!',ownerPass='OwnerTest-password-very-secure!';
async function call(p,b){
 const r=await fetch(base+p,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(b)});return {status:r.status,data:await r.json(),retry:r.headers.get('retry-after')};
}
async function signup(email){assert.equal((await call('/api/auth/signup',{email,pass:schoolPass,inviteCode:process.env.SIGNUP_CODE})).status,200);}
async function login(email,pass=schoolPass){return call('/api/auth/login',{email,pass});}
(async()=>{
 const a=randomUUID()+'@example.invalid',b=randomUUID()+'@example.invalid';await signup(a);await signup(b);
 for(let i=0;i<12;i++)assert.equal((await login(a,'wrong-password')).status,401);
 const blocked=await login(a);assert.equal(blocked.status,429);assert(+blocked.retry>=1&&+blocked.retry<=60);
 for(let i=0;i<14;i++)assert.equal((await login(b)).status,200,'successful attempts must not accumulate');
 await signup(owner);assert.equal((await call('/api/platform-control/setup',{email:owner,password:ownerPass,code:process.env.RF_TEST_SETUP_CODE})).status,200);
 for(let i=0;i<13;i++){const s=await login(owner);assert.equal(s.status,200);assert.equal(s.data.email,owner);assert(!s.data.platformOwner);}
 const p=await login(owner,ownerPass);assert.equal(p.status,200);assert.equal(p.data.platformOwner,true);
 // Supply a forged Host header to the public password-reset endpoint. The
 // emailed URL must use the configured app origin or disposable loopback.
 const data=JSON.stringify({email:b});
 const forgotStatus=await new Promise((resolve,reject)=>{
  const q=http.request(base+'/api/auth/forgot-password',{method:'POST',headers:{Host:'attacker.example.invalid','Content-Type':'application/json','Content-Length':Buffer.byteLength(data)}},r=>{r.resume();r.on('end',()=>resolve(r.statusCode));});q.on('error',reject);q.end(data);
 });
 assert.equal(forgotStatus,200);
 const mail=JSON.parse(fs.readFileSync(process.env.RF_MOCK_EMAIL,'utf8')),url=new URL(mail.text.match(/https?:\/\/\S+/)[0]);assert.equal(url.host,new URL(process.env.APP_BASE_URL||base).host);assert.equal(url.pathname,'/reset-password.html');assert(url.searchParams.get('token'));
 assert.equal((await call('/api/auth/reset-password',{token:url.searchParams.get('token'),newPassword:'UpdatedNew12345!'})).status,200);
 assert.equal((await login(b,'UpdatedNew12345!')).status,200);
 console.log('PASS per-account ordinary failed credential limiter with bounded retry, repeated successful school logins, shared owner/school email, trusted password reset URL despite forged Host, and actual mock-mail token reset');
})().catch(e=>{console.error(e);process.exitCode=1;});
