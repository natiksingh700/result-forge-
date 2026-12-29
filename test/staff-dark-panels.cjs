'use strict';
const assert=require('node:assert/strict'),{randomUUID}=require('node:crypto'),jpeg=require('jpeg-js'),{chromium}=require('playwright-core');
assert.equal(process.env.RF_DISPOSABLE,'yes');assert.equal(new URL(process.env.DATABASE_URL).hostname,'127.0.0.1');
const base='http://127.0.0.1:'+(process.env.PORT||5091)+'/',email=randomUUID()+'@example.invalid',pass=randomUUID();
async function call(path,method='GET',body,token=''){const r=await fetch(base+'api/'+path,{method,headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},body:body===undefined?undefined:JSON.stringify(body)});const j=await r.json();assert(r.ok,path+' '+r.status+' '+JSON.stringify(j));return j;}
(async()=>{
 await call('auth/signup','POST',{email,pass,inviteCode:process.env.SIGNUP_CODE});const token=(await call('auth/login','POST',{email,pass})).token,req=(p,m,b)=>call(p,m,b,token);
 const photo='data:image/jpeg;base64,'+jpeg.encode({width:100,height:100,data:Buffer.alloc(40000,220)},80).data.toString('base64');
 await req('staff-attendance/staff','POST',{name:'Dark Teacher',code:'T1',role:'Teacher',photo,consent:true,embedding:Array(1024).fill(.5),model:'human-3.3.6-faceres'});
 await req('staff-attendance/staff','POST',{name:'Dark Driver',code:'D1',role:'Driver'});
 const browser=await chromium.launch({executablePath:process.env.CHROME,args:[...(await import('@sparticuz/chromium')).default.args,'--no-sandbox']});
 try{for(const mobile of [false,true]){
 const ctx=await browser.newContext(mobile?{viewport:{width:390,height:844},isMobile:true,hasTouch:true,userAgent:'Mozilla/5.0 (Linux; Android 15) AppleWebKit/537.36 Chrome/131.0 Mobile Safari/537.36 ResultForgeAndroid/1.0.2'}:{viewport:{width:1440,height:900}});
 await ctx.route('**/*',r=>r.request().url().startsWith(base)?r.continue():r.abort());const p=await ctx.newPage();const errors=[];p.on('pageerror',e=>errors.push(e.message));p.setDefaultTimeout(20000);
 await p.goto(base);await p.fill('#loginEmail',email);await p.fill('#loginPassword',pass);await p.click('#loginForm button[type=submit]');await p.waitForSelector(mobile?'#rfAppHub':'#newStudent');if(mobile)await p.getByText('Got it',{exact:true}).click({timeout:2000}).catch(()=>{});
 const open=async id=>{if(mobile){await p.click('#rfAppBottom [data-group=staff]');await p.click('[data-rf-route='+id+']');}else{if(!(await p.locator('#'+id).isVisible()))await p.click('#navStaffSectionBtn');await p.click('#'+id);}};
 const toggle=()=>p.click(mobile?'.rf-app-header .rf-appearance-toggle':'#themeToggleBtn');
 const testColor=async(selector,dark)=>{const l=p.locator(selector).first();await l.waitFor();const result=await l.evaluate(e=>{const rgb=c=>c.match(/[\d.]+/g).slice(0,3).map(Number),lum=c=>c.map(x=>{x/=255;return x<=.04045?x/12.92:((x+.055)/1.055)**2.4}).reduce((s,x,i)=>s+x*[.2126,.7152,.0722][i],0);const cs=getComputedStyle(e),bg=rgb(cs.backgroundColor),fg=rgb(cs.color);return {bg,fg,contrast:(Math.max(lum(bg),lum(fg))+.05)/(Math.min(lum(bg),lum(fg))+.05)};});if(dark){assert(Math.max(...result.bg)<135,selector+' bright surface '+JSON.stringify(result));assert(result.contrast>=4.5,selector+' poor contrast '+JSON.stringify(result));}else assert(Math.min(...result.bg)>195,selector+' light surface '+result.bg);};
 await open('navStaffDatabaseBtn');await p.waitForFunction(()=>document.querySelector('#staffDirectory').textContent.includes('Dark Teacher'));const header='#staffDatabasePage .staffTable th';
 // Mobile responsive tables hide column headings, while desktop shows them.
 if(!mobile)await testColor(header,false);await toggle();if(!mobile)await testColor(header,true);await testColor('#staffDirectory .staffDirectoryCategoryLabel',true);await testColor('#staffDirectory .staffTag.good',true);await testColor('#staffDirectory .staffTag:not(.good)',true);
 await toggle();await testColor('#staffDirectory .staffDirectoryCategoryLabel',false);await toggle();
 await open('navStaffAttendanceBtn');await p.waitForFunction(()=>document.querySelector('#staffList').textContent.includes('Dark Driver'));if(!(await p.locator('#staffDailyDetails').getAttribute('open')!==null))await p.click('#staffDailyDetails summary');
 if(!mobile)await testColor('#staffDailyDetails th',true);await testColor('#staffList .staffTag',true);
 if(!mobile){await toggle();await testColor('#staffDailyDetails th',false);await toggle();}
 await p.click('#staffMonthlyDetails summary');if(!mobile)await testColor('#staffMonthlyDetails th',true);
 await open('navStaffRulesBtn');await p.waitForSelector('.staffRuleFull');await testColor('.staffRuleFull',true);await testColor('.staffRuleHalf',true);
 assert.deepEqual(errors,[]);await ctx.close();console.log('PASS '+(mobile?'Android':'Desktop')+' staff directory badges, daily/monthly headers, dark status colors, rules and reversible light theme');
 }}finally{await browser.close();}
})().catch(e=>{console.error(e);process.exitCode=1});
