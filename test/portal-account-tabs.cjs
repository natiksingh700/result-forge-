'use strict';
const assert=require('node:assert/strict'),{randomUUID}=require('node:crypto'),jpeg=require('jpeg-js'),{chromium}=require('playwright-core');
assert.equal(process.env.RF_DISPOSABLE,'yes');
const base='http://127.0.0.1:'+(process.env.PORT||5091)+'/',email=randomUUID()+'@example.invalid',pass=randomUUID();
async function call(path,method='GET',body,token=''){const response=await fetch(base+'api/'+path,{method,headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},body:body===undefined?undefined:JSON.stringify(body)});const result=await response.json();assert.equal(response.status,200,path+' '+JSON.stringify(result));return result;}
(async()=>{
 await call('auth/signup','POST',{email,pass,inviteCode:process.env.SIGNUP_CODE});
 const {token}=await call('auth/login','POST',{email,pass}),api=(p,m,b)=>call(p,m,b,token);
 await api('students','POST',{students:Array.from({length:32},(_,i)=>({id:randomUUID(),studentName:'QA Pupil '+i,fatherName:'QA Father',classSection:'5TH'}))});
 const photo='data:image/jpeg;base64,'+jpeg.encode({width:100,height:100,data:Buffer.alloc(40000,220)},80).data.toString('base64');
 for(const [name,code] of [['QA Teacher Alpha','01'],['QA Teacher Beta','02']])await api('staff-attendance/staff','POST',{name,code,role:'Teacher',photo,consent:true,embedding:Array(1024).fill(.5),model:'human-3.3.6-faceres'});
 const browser=await chromium.launch({executablePath:process.env.CHROME,args:[...(await import('@sparticuz/chromium')).default.args,'--no-sandbox']});
 try{for(const mobile of [false,true]){
 const ctx=await browser.newContext(mobile?{viewport:{width:390,height:844},userAgent:'Mozilla/5.0 (Linux; Android 15) AppleWebKit/537.36 Chrome/131.0 Mobile Safari/537.36 ResultForgeAndroid/1.0'}:{viewport:{width:1366,height:900}});
 await ctx.route('**/*',r=>r.request().url().startsWith(base)?r.continue():r.abort());const p=await ctx.newPage();const errors=[];p.on('pageerror',e=>errors.push(e.message));await p.goto(base);await p.fill('#loginEmail',email);await p.fill('#loginPassword',pass);await p.click('#loginForm button[type=submit]');
 if(mobile){await p.waitForSelector('#rfAppHub');await p.locator('.rf-app-update-secondary').click({timeout:2500}).catch(()=>{});await p.getByRole('button',{name:'More tools',exact:true}).click();await p.getByRole('button',{name:'School Admin account settings',exact:true}).click();}else{await p.waitForSelector('#newStudent');await p.click('#userProfileWidget');}
 await p.locator('#rfPortalAdmin summary').click();await p.waitForFunction(()=>rfStudentAccountCount.textContent==='32'&&rfStaffAccountCount.textContent==='2');
 assert.equal(await p.locator('#rfPortalStudents .rf-portal-admin-row').count(),32);assert(!(await p.locator('#rfStaffAccountsPanel').isVisible()));assert.equal(await p.locator('#rfPortalStaff .rf-portal-admin-row').count(),0);
 await p.locator('#rfStaffAccountsTab').click();assert.equal(await p.locator('#rfPortalStaff .rf-portal-admin-row').count(),2);assert(!(await p.locator('#rfStudentAccountsPanel').isVisible()));assert.equal(await p.locator('#rfPortalStudents .rf-portal-admin-row').count(),0);assert(await p.locator('#rfPortalStaff').getByText('QA Teacher Alpha').isVisible());
 await p.fill('#rfPortalAccountSearch','Beta');assert.equal(await p.locator('#rfPortalStaff .rf-portal-admin-row').count(),1);
 await p.locator('#rfStudentAccountsTab').click();assert.equal(await p.locator('#rfPortalStudents .rf-portal-admin-row').count(),32);await p.fill('#rfPortalAccountSearch','Pupil 31');assert.equal(await p.locator('#rfPortalStudents .rf-portal-admin-row').count(),1);
 await p.locator('#rfStaffAccountsTab').click();assert.equal(await p.locator('#rfPortalStaff .rf-portal-admin-row').count(),2);await p.locator('#rfPortalStaff .rf-portal-admin-row').first().getByRole('button',{name:'View Portal'}).click();await p.waitForFunction(()=>rfPortalDialogBody.textContent.includes('Read-only school admin view'));await p.click('#rfPortalDialogClose');assert.equal(await p.locator('#rfStaffAccountsTab').getAttribute('aria-selected'),'true');assert(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1));assert.deepEqual(errors,[]);
 await p.screenshot({path:mobile?'/tmp/rf-account-tabs-mobile.png':'/tmp/rf-account-tabs-desktop.png'});await ctx.close();
 console.log('PASS '+(mobile?'Android app':'Desktop')+' separate tabs, counts/search, staff portal view and no student list scrolling');
 }}finally{await browser.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
