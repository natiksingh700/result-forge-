'use strict';
const assert=require('node:assert/strict'),{randomUUID}=require('node:crypto'),{range,summarize}=require('../profit-loss');
assert.equal(process.env.RF_DISPOSABLE,'yes');const base='http://127.0.0.1:5091/';
async function account(){const email=randomUUID()+'@example.invalid',pass=randomUUID();let token='';
 async function api(path,method='GET',body,status){const r=await fetch(base+'api/'+path,{method,headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},body:JSON.stringify(body)});const j=await r.json();assert(status?r.status===status:r.ok,[path,r.status,j.error].join(' '));return j;}
 await api('auth/signup','POST',{email,pass,inviteCode:process.env.SIGNUP_CODE});token=(await api('auth/login','POST',{email,pass})).token;return{api,email,pass};}
(async()=>{
 const a=await account(),b=await account(),sid=randomUUID();
 await a.api('students','POST',{students:[{id:sid,studentName:'Private QA pupil',classSection:'5TH'}]});
 await a.api('fee-ledger/'+sid+'/payments','POST',{requestId:randomUUID(),amount:12000,paymentDate:'2026-12-03',paymentTime:'09:00',paymentMode:'UPI'});
 const row={id:randomUUID(),name:'QA vendor',direction:'out',amount:2000,date:'2026-12-04',time:'10:00',purpose:'Bus fuel',expenseCategory:'Transport',mode:'Cash'};
 await a.api('money-report','POST',row);
 await a.api('money-report','POST',{...row,id:randomUUID(),date:'2026-12-15',name:'QA Staff',amount:6000,mode:'Bank Transfer',payKind:'salary',period:'2026-12'});
 await a.api('money-report','POST',{...row,id:randomUUID(),date:'2026-12-15',name:'QA Staff',amount:500,mode:'Cash',payKind:'advance',period:'2026-12'});
 await a.api('money-report','POST',{...row,id:randomUUID(),date:'2026-12-20',direction:'in',amount:1000,purpose:'Rent received',mode:'Cheque'});
 await a.api('money-report','POST',{...row,id:randomUUID(),date:'2026-11-25',direction:'out',amount:15000});
 await a.api('money-report','POST',{...row,id:randomUUID(),date:'2027-01-10',direction:'in',amount:4000,purpose:'Donation'});
 await a.api('salary','PUT',{name:'QA Staff',period:'2026-12',amount:16000}); // wages configured are not cash
 await b.api('money-report','POST',{...row,id:randomUUID(),amount:99999});
 const path='profit-loss?from=2026-12-01&to=2026-12-31';
 const data=await a.api(path);assert(!JSON.stringify(data).includes('Private QA pupil'));assert(!JSON.stringify(data).includes('QA vendor'));
 const m=summarize(data.rows,range('monthly','2026-12').buckets);
 assert.equal(m.income,1300000);assert.equal(m.expenses,850000);assert.equal(m.net,450000);
 const report=await a.api('money-report?from=2026-12-01&to=2026-12-31');
 for(const [field,direction] of [['income','in'],['expenses','out']])assert.equal(m[field],report.entries.filter(e=>e.direction===direction).reduce((s,e)=>s+Math.round(Number(e.amount)*100),0));
 assert.equal(summarize((await b.api(path)).rows,range('monthly','2026-12').buckets).expenses,9999900);
 const yearly=summarize((await a.api('profit-loss?from=2026-01-01&to=2026-12-31')).rows,range('yearly','',2026,'calendar').buckets);
 assert.equal(yearly.net,-1050000);
 const academic=summarize((await a.api('profit-loss?from=2026-04-01&to=2027-03-31')).rows,range('yearly','',2026,'academic').buckets);
 assert.equal(academic.net,-650000);
 await a.api('profit-loss?from=2026-01-01&to=2027-12-31','GET',undefined,400);
 await a.api('profit-loss?from=2026-02-30&to=2026-12-31','GET',undefined,400);
 await a.api('money-report/'+row.id,'PUT',{...row,version:1,amount:1500});
 assert.equal(summarize((await a.api(path)).rows,range('monthly','2026-12').buckets).expenses,800000);
 await a.api('money-report/'+row.id,'PUT',{...row,version:2,amount:2000});
 console.log('PASS API canonical fee/manual cash, salary not cash, calendar and academic year, edits, dates, account isolation and no identities');
 if(!process.env.CHROME)return;
 const {chromium}=require('playwright-core'),browser=await chromium.launch({executablePath:process.env.CHROME,args:[...(await import('@sparticuz/chromium')).default.args,'--no-sandbox']});
 try{
  const ctx=await browser.newContext({viewport:{width:1366,height:900}});await ctx.route('**/*',r=>r.request().url().startsWith(base)?r.continue():r.abort());
  const p=await ctx.newPage();p.setDefaultTimeout(10000);const errors=[];p.on('pageerror',e=>errors.push(e.message));
  await p.goto(base);await p.fill('#loginEmail',a.email);await p.fill('#loginPassword',a.pass);await p.click('#loginForm button[type=submit]');await p.waitForSelector('#newStudent');
  await p.click('#navAccountSectionBtn');await p.click('#navShowProfitLossBtn');await p.fill('#plMonth','2026-12');
  await p.waitForFunction(()=>!plDashboard.hidden&&plIncome.textContent==='₹13,000'&&plExpenses.textContent==='₹8,500').catch(async e=>{console.log(await p.evaluate(()=>({status:plStatus.textContent,month:plMonth.value,dashboard:plDashboard.hidden,income:plIncome.textContent,expenses:plExpenses.textContent,open:typeof window.openProfitLoss,range:plRange.textContent})));await p.screenshot({path:'/tmp/rf-pl-debug.png',fullPage:true});throw e;});
  assert.equal(await p.locator('#plNet').innerText(),'₹4,500');assert.equal(await p.locator('#plTrend button').count(),31);
  await p.click('#plNetChart');assert(await p.locator('#plTrend').evaluate(e=>e.classList.contains('pl-net-chart')));assert(await p.locator('[data-bucket="2026-12-15"] .pl-net-negative .pl-payment-bar').count());
  await p.locator('[data-bucket="2026-12-15"]').click();
  assert((await p.locator('#plScope').innerText()).includes('15 Dec'));
  assert((await p.locator('#plExpenseSectors').innerText()).includes('₹6,000'));
  assert(!(await p.locator('#plExpenseSectors').innerText()).includes('Transport'));
  assert((await p.locator('#plIdeas').innerText()).includes('₹6,500'));
  await p.locator('#plExpenseSectors button').first().click();assert((await p.locator('#plExpenseSectorDetail').innerText()).includes('6,000'));
  await p.click('#plShowAll');assert((await p.locator('#plExpenseSectors').innerText()).includes('Transport'));
  await p.locator('#plModes button').filter({hasText:'Bank Transfer'}).click();assert((await p.locator('#plModeDetail').innerText()).includes('6,000'));
  await p.click('#plYearly');await p.fill('#plYear','2026');await p.waitForFunction(()=>!plDashboard.hidden&&plNet.textContent==='₹10,500');
  assert((await p.locator('#plNetLabel').innerText()).includes('loss'));assert.equal(await p.locator('#plTrend button').count(),12);
  await p.locator('[data-bucket="2026-11"]').click();assert((await p.locator('#plIdeas').innerText()).includes('₹15,000'));
  await p.selectOption('#plYearType','academic');await p.waitForFunction(()=>!plDashboard.hidden&&plNet.textContent==='₹6,500');assert((await p.locator('#plRange').innerText()).includes('2027'));
  await p.click('#plMonthly');await p.fill('#plMonth','2025-02');await p.waitForFunction(()=>!plDashboard.hidden&&plIncome.textContent==='₹0');
  assert.equal(await p.locator('#plTrend button').count(),28);assert((await p.locator('#plIdeas').innerText()).includes('No transactions'));
  await p.fill('#plMonth','2026-12');await p.waitForFunction(()=>!plDashboard.hidden&&plIncome.textContent==='₹13,000');
  for(const width of [1366,768,390,320]){await p.setViewportSize({width,height:850});await p.waitForTimeout(150);const bounds=await p.evaluate(()=>({scroll:document.documentElement.scrollWidth,client:document.documentElement.clientWidth,chart:document.querySelector('.pl-chart-scroll').scrollWidth,visible:document.querySelector('.pl-chart-scroll').clientWidth}));assert(bounds.scroll<=bounds.client+2,JSON.stringify({width,...bounds}));if(width<400)assert(bounds.chart>bounds.visible);}
  await p.setViewportSize({width:1366,height:900});
  await p.screenshot({path:'/tmp/rf-profit-loss-light.png',fullPage:true});await p.click('#themeToggleBtn');assert(await p.isVisible('#plDashboard'));await p.waitForTimeout(450);
  await p.screenshot({path:'/tmp/rf-profit-loss-desktop.png',fullPage:true});
  await p.click('#navShowReportBtn');assert(!(await p.isVisible('#profitLossView')));await p.click('#navShowProfitLossBtn');await p.waitForFunction(()=>!plDashboard.hidden&&plIncome.textContent==='₹13,000');
  await a.api('money-report/'+row.id,'DELETE',{version:3});await p.click('#plRefresh');await p.waitForFunction(()=>plExpenses.textContent==='₹6,500'&&!plDashboard.hidden);
  assert.deepEqual(errors,[]);
  console.log('PASS browser monthly/yearly/academic, loss/profit, bar and sector drill-down, mode details, recommendations, empty state, responsive 320–1366, dark theme, navigation and refresh after deletion');
 }finally{await browser.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
