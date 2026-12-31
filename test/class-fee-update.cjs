'use strict';
const assert=require('node:assert/strict'),{randomUUID}=require('node:crypto'),{chromium}=require('playwright-core'),school=require('../school-data'),academic=require('../academic-session'),{Client}=require('pg');
assert.equal(process.env.RF_DISPOSABLE,'yes');assert.equal(new URL(process.env.DATABASE_URL).hostname,'127.0.0.1');
const base='http://127.0.0.1:'+(process.env.PORT||5091)+'/',email=randomUUID()+'@example.invalid',pass=randomUUID(),year=academic.yearForDate(),ay=academic.yearLabel(year),today=school.todayInIndia(),ids=Array.from({length:5},randomUUID);let token='';
async function req(path,method='GET',body,status=200){const r=await fetch(base+'api/'+path,{method,headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},body:body===undefined?undefined:JSON.stringify(body)});const j=await r.json();assert.equal(r.status,status,path+' '+JSON.stringify(j));return j;}
(async()=>{
 await req('auth/signup','POST',{email,pass,inviteCode:process.env.SIGNUP_CODE});token=(await req('auth/login','POST',{email,pass})).token;
 await req('school-records','PUT',{version:0,payload:{classes:['LKG','5TH'],cards:[],templates:{},fees:{LKG:12000,'5TH':15000}}});
 await req('students','POST',{students:ids.map((id,i)=>({id,studentName:['Class Inherited','Class Override','Class Manual','Class Legacy','Other Class'][i],fatherName:'Parent',admitCardNo:'QA'+i,classSection:i===4?'5TH':'LKG',newAdmission:false,...(i===1?{feeAmount:10000}:i===4?{feeAmount:13000}:{})}))});
 await req('fee-ledger/'+ids[2]+'/years','POST',{academicYear:ay,openingBalance:9000},201);
 await req('fee-ledger/'+ids[3]+'/years','POST',{academicYear:ay,openingBalance:12000},201);
 const db=new Client({connectionString:process.env.DATABASE_URL});await db.connect();try{await db.query('UPDATE fee_ledger_years SET opening_balance_source=NULL WHERE user_email=$1 AND student_id=$2 AND academic_year=$3',[email,ids[3],ay]);}finally{await db.end();}
 await req('fee-ledger/'+ids[0]+'/payments','POST',{academicYear:ay,amount:500,paymentDate:today,paymentTime:'00:00',paymentMode:'Cash',requestId:randomUUID()},201);
 const snapshot=await req('school-records'),before=await req('money-report?from='+today+'&to='+today),summary=()=>req('fee-ledger/class-summary?year='+year);
 const values=(r)=>Object.fromEntries(r.students.map(x=>[x.student_id,Number(x.opening_balance_total)]));
 const failed={version:snapshot.version,payload:{...snapshot.payload,fees:{...snapshot.payload.fees,LKG:17000}},feeApplication:{classKey:'LKG',year,mode:'all',members:[]}};
 await req('school-records','PUT',failed,409);assert.equal((await req('school-records')).payload.fees.LKG,12000);
 const browser=await chromium.launch({executablePath:process.env.CHROME,args:[...(await import('@sparticuz/chromium')).default.args,'--no-sandbox']});
 try{
 for(const mobile of [false,true]){
 const ctx=await browser.newContext(mobile?{viewport:{width:390,height:844},isMobile:true,hasTouch:true,userAgent:'Mozilla/5.0 (Linux; Android 15) AppleWebKit/537.36 Chrome/131.0 Mobile Safari/537.36 ResultForgeAndroid/1.0.3'}:{viewport:{width:1440,height:900}});
 await ctx.route('**/*',r=>r.request().url().startsWith(base)?r.continue():r.abort());const p=await ctx.newPage();p.on('dialog',d=>d.accept());const errors=[];p.on('pageerror',e=>errors.push(e.message));p.setDefaultTimeout(25000);await p.goto(base);await p.fill('#loginEmail',email);await p.fill('#loginPassword',pass);await p.click('#loginForm button[type=submit]');await p.waitForSelector(mobile?'#rfAppHub':'#newStudent');
 if(mobile){await p.getByText('Got it',{exact:true}).click({timeout:2000}).catch(()=>{});await p.click('#rfAppBottom [data-group=fees]');await p.click('[data-rf-route=navShowFeeManagerBtn]');}else{await p.click('#navFeeSectionBtn');await p.click('#navShowFeeManagerBtn');}
 await p.locator('#feeClassFolderGrid button').filter({hasText:'NURSERY / LKG'}).click();await p.waitForSelector('#feeTableBody tr');
 if(mobile&&!await p.locator('#feeClassDefaultInput').isVisible())await p.locator('#feeClassSettings .rf-app-settings-toggle').click();
 await p.fill('#feeClassDefaultInput',mobile?'18000':'17000');await p.fill('#feeClassAdmissionInput','0');await p.click('#applyFeeToClassBtn');
 await p.waitForFunction(()=>document.getElementById('feeSaveStatus').textContent.includes('Saved class fee'));
 const expected=mobile?18000:17000,r=await summary(),v=values(r);
 assert.equal(v[ids[0]],expected);assert.equal(v[ids[1]],expected);assert.equal(v[ids[2]],9000);assert.equal(v[ids[3]],expected);assert.equal(v[ids[4]],13000);
 const roster=await req('students');assert.equal(roster.find(s=>s.id===ids[1]).feeAmount,undefined);assert.equal(roster.find(s=>s.id===ids[4]).feeAmount,13000);assert.equal((await req('school-records')).payload.fees.LKG,expected);
 assert.deepEqual((await req('money-report?from='+today+'&to='+today)).entries,before.entries);
 assert.deepEqual(errors,[]);await ctx.close();
 console.log('PASS '+(mobile?'Android':'Desktop')+' atomic class fee, all current automatic/legacy/override balances, explicit manual and other class preserved, receipt unchanged');
 }
 }finally{await browser.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
