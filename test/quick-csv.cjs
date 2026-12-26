'use strict';
const assert=require('node:assert/strict'),{randomUUID}=require('node:crypto'),fs=require('node:fs');
assert.equal(process.env.RF_DISPOSABLE,'yes');
const base='http://127.0.0.1:'+(process.env.PORT||5091)+'/',email=randomUUID()+'@example.invalid',pass=randomUUID(),sid=randomUUID();let token='';
async function api(path,method='GET',body){const r=await fetch(base+'api/'+path,{method,headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},body:JSON.stringify(body)});const j=await r.json();assert(r.ok,[path,r.status,j.error].join(' '));return j;}
(async()=>{
 await api('auth/signup','POST',{email,pass,inviteCode:process.env.SIGNUP_CODE});token=(await api('auth/login','POST',{email,pass})).token;
 const student={id:sid,studentName:'Aarav "Avi", QA',classSection:'5TH',fatherName:'Father "F", QA',motherName:'Mother QA',address:'Road "A", Block B',newAdmission:false,grandTotal:0,percentage:0,cgpa:0};
 await api('students','POST',{students:[student]});
 const {chromium}=require('playwright-core'),browser=await chromium.launch({executablePath:process.env.CHROME,args:[...(await import('@sparticuz/chromium')).default.args,'--no-sandbox']});
 try{const ctx=await browser.newContext({viewport:{width:1366,height:900}});await ctx.route('**/*',r=>r.request().url().startsWith(base)?r.continue():r.abort());const p=await ctx.newPage();await p.goto(base);await p.fill('#loginEmail',email);await p.fill('#loginPassword',pass);await p.click('#loginForm [type=submit]');await p.locator('.edit-student-btn[data-id="'+sid+'"]').waitFor();await p.click('#recordMenu summary');const [d]=await Promise.all([p.waitForEvent('download'),p.click('#exportDbBtn')]);const csv=fs.readFileSync(await d.path(),'utf8'),end=csv.indexOf('\r\n'),row=csv.slice(end+2),fields=[];
 const re=/"((?:[^"]|"")*)"(,|\r\n)/y;let consumed=0,match;
 while((match=re.exec(row))){fields.push(match[1].replace(/""/g,'"'));consumed=re.lastIndex;if(match[2]==='\r\n')break;}
 assert.equal(consumed,row.length,'Strict CSV field parsing must consume complete row');
 assert.equal(fields.length,26);assert.equal(fields[2],student.studentName);assert.equal(fields[3],student.fatherName);assert.equal(fields[21],student.address);
 assert.equal(fields[12],'0');assert.equal(fields[14],'0');assert.equal(fields[16],'0');
 console.log('PASS actual Quick CSV download valid quoted 26 columns, embedded quotes/commas and zero values preserved');
 }finally{await browser.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
