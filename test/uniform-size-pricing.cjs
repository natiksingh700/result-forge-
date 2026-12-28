'use strict';
const assert=require('node:assert/strict'),{randomUUID}=require('node:crypto'),jpeg=require('jpeg-js'),{chromium}=require('playwright-core'),school=require('../school-data'),academic=require('../academic-session');
assert.equal(process.env.RF_DISPOSABLE,'yes');
const base='http://127.0.0.1:'+(process.env.PORT||5091)+'/',today=school.todayInIndia(),year=academic.yearLabel(academic.yearForDate()),pay={paymentDate:today,paymentTime:'00:01',paymentMode:'Cash'};
const face={photo:'data:image/jpeg;base64,'+jpeg.encode({width:100,height:100,data:Buffer.alloc(40000,220)},80).data.toString('base64'),consent:true,embedding:Array(1024).fill(.5),model:'human-3.3.6-faceres'};
async function call(p,m='GET',b,t='',status=200){const r=await fetch(base+'api/'+p,{method:m,headers:{Authorization:'Bearer '+t,'Content-Type':'application/json'},body:b===undefined?undefined:JSON.stringify(b)});const j=await r.json();assert.equal(r.status,status,p+' '+JSON.stringify(j));return j;}
(async()=>{
 const email=randomUUID()+'@example.invalid',pass=randomUUID();await call('auth/signup','POST',{email,pass,inviteCode:process.env.SIGNUP_CODE});const {token}=await call('auth/login','POST',{email,pass});const req=(p,m,b,s)=>call(p,m,b,token,s);
 const pupil=randomUUID(),second=randomUUID();await req('students','POST',{students:[{id:pupil,studentName:'QA Child',fatherName:'QA Parent',classSection:'5TH'},{id:second,studentName:'QA Other',fatherName:'QA Father',classSection:'6TH'}]});
 const childCred=await req('portal-admin/credential','POST',{role:'student',memberId:pupil,action:'issue'}),student=(await call('portal/login','POST',{role:'student',studentName:'QA Child',fatherName:'QA Parent',password:childCred.password})).token;
 const staff=await req('staff-attendance/staff','POST',{name:'QA Uniform Teacher',code:'T1',role:'Teacher',recordModules:['uniform'],...face});const c=await req('portal-admin/credential','POST',{role:'staff',memberId:staff.id,action:'reveal'}),staffToken=(await call('portal/login','POST',{role:'staff',rollNumber:staff.roll_number,password:c.password})).token;const personal='UniformPrivate123!';await call('portal/password','POST',{password:personal},staffToken);
 const member=(p,m,b,s)=>call('portal/'+p,m,b,staffToken,s),parent=()=>call('portal/fees','GET',undefined,student);
 const browser=await chromium.launch({executablePath:process.env.CHROME,args:[...(await import('@sparticuz/chromium')).default.args,'--no-sandbox']});
 async function context(){const ctx=await browser.newContext({viewport:{width:390,height:844},userAgent:'Mozilla/5.0 (Linux; Android 15) AppleWebKit/537.36 Chrome/131.0 Mobile Safari/537.36 ResultForgeAndroid/1.0.2'});await ctx.route('**/*',r=>r.request().url().startsWith(base)?r.continue():r.abort());return ctx;}
 try{
  const ac=await context(),a=await ac.newPage();await a.goto(base);await a.fill('#loginEmail',email);await a.fill('#loginPassword',pass);await a.click('#loginForm button[type=submit]');await a.waitForSelector('#rfAppBottom');await a.locator('.rf-app-update-secondary').click({timeout:2500}).catch(()=>{});await a.click('#rfAppBottom [data-group=fees]');await a.click('[data-rf-route=navShowUniformBtn]');
  assert((await a.locator('#extraSupplyOpen').innerText()).includes('size-wise fee'));await a.click('#extraSupplyOpen');await a.waitForSelector('#extraSupplyPanel [data-form=stock]');
  const adminRoot='#extraSupplyPanel ';
  await a.fill(adminRoot+'[data-form=stock] [name=item]','Dress');await a.fill(adminRoot+'[data-form=stock] [name=size]','32');await a.fill(adminRoot+'[data-form=stock] [name=remaining]','10');await a.fill(adminRoot+'[data-form=stock] [name=unitPrice]','850');await a.fill(adminRoot+'[data-form=stock] [name=note]','Order more size 32');await a.click(adminRoot+'[data-form=stock] button[type=submit]');await a.waitForFunction(()=>document.querySelector('#extraSupplyPanel [data-part=stock]').textContent.includes('850'));
  const item=(await req('supply/uniform')).stock.find(i=>Number(i.size)===32),size34=randomUUID(),shirt32=randomUUID();assert.equal(item.remaining,10);assert.equal(Number(item.unit_price),850);
  await req('supply/uniform/stock','PUT',{id:size34,requestId:randomUUID(),version:0,item:'Dress',size:34,remaining:4,unitPrice:950,note:''});
  // Same numeric size in a different named stock is separate, with its own price.
  await req('supply/uniform/stock','PUT',{id:shirt32,requestId:randomUUID(),version:0,item:'Shirt',size:32,remaining:20,unitPrice:400,note:''});
  await a.click(adminRoot+'[data-action=refresh]');await a.waitForSelector(adminRoot+'[data-stock-group=shirt]');
  assert((await a.locator(adminRoot+'[data-stock-group=dress] summary').innerText()).includes('14 remaining'));
  assert((await a.locator(adminRoot+'[data-stock-group=shirt] summary').innerText()).includes('20 remaining'));
  await member('supply/uniform/stock','PUT',{id:item.id,requestId:randomUUID(),version:item.version,item:'Dress',size:32,remaining:10,unitPrice:1,note:''},403);
  await member('supply/uniform/stock','PUT',{id:randomUUID(),requestId:randomUUID(),version:0,item:'Dress',size:36,remaining:4,unitPrice:10,note:''},403);
  const sc=await context(),p=await sc.newPage();await p.goto(base+'role-portal.html?role=staff');await p.fill('#rpRollNumber',staff.roll_number);await p.fill('#rpPassword',personal);await p.click('#rpLoginForm button[type=submit]');await p.waitForSelector('#rpAppNav [data-view=records]');await p.click('#rpAppNav [data-view=records]');await p.waitForFunction(()=>document.querySelector('#rpSupplyRecords [data-part=stock]').textContent.includes('850'));
  const root='#rpSupplyRecords ';await p.locator(root+'[data-stock-group=dress] article').filter({hasText:'Size 32'}).getByRole('button',{name:'Edit stock'}).click();assert(await p.locator(root+'[data-form=stock] [name=unitPrice]').evaluate(n=>n.readOnly));assert(await p.locator(root+'[data-action=newStock]').isVisible());
  await p.selectOption(root+'[data-field=class]','5TH');await p.selectOption(root+'[data-field=student]',pupil);await p.click(root+'[data-part=issueDetails] summary');await p.selectOption(root+'[data-form=issue] [name=stockId]',item.id);await p.fill(root+'[data-form=issue] [name=quantity]','2');assert.equal(Number(await p.inputValue(root+'[data-form=issue] [name=amount]')),1700);assert(await p.locator(root+'[data-form=issue] [name=amount]').evaluate(n=>n.readOnly));
  await p.fill(root+'[data-form=issue] [name=paidAmount]','1000');await p.fill(root+'[data-form=issue] [name=paymentTime]','00:01');await p.click(root+'[data-form=issue] button[type=submit]');await p.waitForFunction(()=>document.querySelector('#rpSupplyRecords [data-part=balance]').textContent.includes('700'));
  await p.waitForFunction(()=>document.querySelector('#rpSupplyRecords [data-stock-group=dress] summary').textContent.includes('12 remaining'));
  assert((await p.locator(root+'[data-stock-group=shirt] summary').innerText()).includes('20 remaining'));
  assert.equal((await member('supply/uniform')).stock.find(i=>i.id===shirt32).remaining,20);
  assert.equal(await p.locator(root+'[data-stock-group=dress] article').count(),2);
  await p.click(root+'[data-stock-group=shirt] summary');
  assert(!(await p.locator(root+'[data-stock-group=shirt]').evaluate(n=>n.open)));
  assert(await p.locator(root+'[data-stock-group=shirt] summary').isVisible());
  for(const width of [320,390,430]){await p.setViewportSize({width,height:844});assert(await p.locator(root+'[data-part=stock]').evaluate(n=>n.scrollWidth<=n.clientWidth+1));assert.equal(await p.locator(root+'[data-stock-group=dress] article strong').first().evaluate(n=>getComputedStyle(n).fontSize),'13px');}
  let stock=(await member('supply/uniform')).stock.find(i=>i.id===item.id);assert.equal(stock.remaining,8);let details=await parent();assert.equal(Number(details.uniformFees[0].amount),1700);assert.equal(Number(details.uniformFees[0].paid),1000);assert.equal(Number(details.uniformFees[0].due),700);assert.equal(details.uniformIssues.length,1);assert.equal(Number(details.uniformIssues[0].issued_unit_price),850);assert.equal(Number(details.uniformIssues[0].size),32);
  let admin=(await req('extra-fees/uniform/register')).students.find(x=>x.id===pupil);assert.equal(admin.uniformAmount,1700);assert.equal(admin.uniformIssuedQuantity,2);assert.equal(admin.paid,1000);
  await req('supply/uniform/stock','PUT',{id:item.id,requestId:randomUUID(),version:stock.version,item:'Dress',size:32,remaining:8,unitPrice:900,note:'Updated rate'});
  await member('supply/uniform/issue','POST',{requestId:randomUUID(),stockId:item.id,studentId:pupil,quantity:1,amount:850,paidAmount:0},409);
  assert.equal((await member('supply/uniform')).stock.find(i=>i.id===item.id).remaining,8);
  const next={requestId:randomUUID(),stockId:item.id,studentId:pupil,quantity:1,paidAmount:0};const newIssue=await member('supply/uniform/issue','POST',next);assert.equal(Number(newIssue.issue.amount),900);assert.equal(Number(newIssue.issue.issued_unit_price),900);assert((await member('supply/uniform/issue','POST',next)).skipped);
  const unpaid=await member('supply/uniform/issue','POST',{requestId:randomUUID(),stockId:size34,studentId:second,quantity:1,paidAmount:0});assert.equal(Number(unpaid.issue.amount),950);assert.equal((await member('supply/uniform')).stock.find(i=>i.id===size34).remaining,3);
  await p.click(root+'[data-action=refresh]');await p.waitForFunction(()=>document.querySelector('#rpSupplyRecords [data-stock-group=dress] summary').textContent.includes('10 remaining'));
  assert(!(await p.locator(root+'[data-stock-group=shirt]').evaluate(n=>n.open)));
  assert((await p.locator(root+'[data-stock-group=shirt] summary').innerText()).includes('20 remaining'));
  assert.equal((await member('supply/uniform')).stock.find(i=>i.id===item.id).remaining,7);details=await parent();assert.equal(Number(details.uniformFees[0].amount),2600);assert.equal(Number(details.uniformFees[0].due),1600);assert.equal(details.uniformIssues.length,2);assert.deepEqual(details.uniformIssues.map(x=>Number(x.issued_unit_price)).sort(),[850,900]);
  const payment=await req('extra-fees/uniform/'+pupil+'/payments','POST',{requestId:randomUUID(),uniformSize:32,quantity:1,amount:600,...pay},201);assert.equal(Number((await parent()).uniformFees[0].due),1000);assert.equal((await member('supply/uniform')).stock.find(i=>i.id===item.id).remaining,7);
  await req('extra-fees/uniform/'+pupil+'/payments/'+payment.payment.id,'DELETE');assert.equal(Number((await parent()).uniformFees[0].due),1600);assert.equal((await member('supply/uniform')).stock.find(i=>i.id===item.id).remaining,7);
  // Admin details render unpaid issues as well as paid receipts. Open direct stock issue for the chosen student.
  await a.bringToFront();await a.click('#extraSupplyOpen');await a.evaluate(()=>window.dispatchEvent(new Event('focus')));await a.locator('[data-extra-student="'+pupil+'"] button').click();await a.waitForFunction(()=>document.querySelector('#uniformIssuedHistory').textContent.includes('Size 32'));assert((await a.locator('#uniformIssuedHistory').innerText()).includes('900'));assert((await a.locator('#uniformSupplyBalance').innerText()).includes('1,600'));
  await a.click('#uniformIssueOpen');await a.waitForFunction(id=>document.querySelector('#extraSupplyPanel [data-field=student]').value===id,pupil);assert(await a.locator('#extraSupplyPanel [data-part=issueDetails]').evaluate(n=>n.open));
  // Student sees size and charged amount even when part of the purchase is unpaid.
  const pc=await context(),q=await pc.newPage();await q.goto(base+'role-portal.html?role=student');await q.fill('#rpStudentName','QA Child');await q.fill('#rpFatherName','QA Parent');await q.fill('#rpPassword',childCred.password);await q.click('#rpLoginForm button[type=submit]');await q.waitForSelector('#rpAppNav [data-view=feeDetails]');await q.click('#rpAppNav [data-view=feeDetails]');await q.waitForSelector('[data-fee-type=uniform]');await q.click('[data-fee-type=uniform]');assert.equal(await q.locator('[data-uniform-issue]').count(),2);const body=await q.locator('#rpFeeHistory').innerText();assert(body.includes('Size 32')&&body.includes('1,700')&&body.includes('900')&&body.includes('1,600'));
  // Staff can add inventory without granting control of uniform fee rates.
  await p.bringToFront();await p.click(root+'[data-action=refresh]');await p.waitForFunction(()=>document.querySelector('#rpSupplyRecords [data-stock-group=dress] summary').textContent.includes('10 remaining'));
  const beforeRestock=(await member('supply/uniform')).stock.find(i=>i.id===item.id);
  await p.click(root+'[data-add-quantity="'+item.id+'"]');assert((await p.locator(root+'[data-part=quantityLabel]').innerText()).includes('current 7'));assert.equal(await p.inputValue(root+'[data-form=stock] [name=item]'),'Dress');
  await p.fill(root+'[data-form=stock] [name=remaining]','5');await p.click(root+'[data-form=stock] button[type=submit]');
  await p.waitForFunction(()=>document.querySelector('#rpSupplyRecords [data-stock-group=dress] summary').textContent.includes('15 remaining'));
  const afterRestock=(await member('supply/uniform')).stock.find(i=>i.id===item.id);assert.equal(afterRestock.remaining,12);assert.equal(Number(afterRestock.unit_price),Number(beforeRestock.unit_price));
  assert.equal(Number((await parent()).uniformFees[0].due),1600);
  await p.click(root+'[data-action=addStock]');await p.fill(root+'[data-form=stock] [name=item]','Winter Sweater');await p.fill(root+'[data-form=stock] [name=size]','28');await p.fill(root+'[data-form=stock] [name=remaining]','6');assert(await p.locator(root+'[data-form=stock] [name=unitPrice]').evaluate(n=>n.readOnly));
  await p.click(root+'[data-form=stock] button[type=submit]');await p.waitForFunction(()=>document.querySelector('#rpSupplyRecords [data-stock-group="winter sweater"]')?.textContent.includes('Fee rate pending'));
  const sweater=(await req('supply/uniform')).stock.find(i=>i.item==='Winter Sweater');assert(sweater.rate_pending);assert.equal(sweater.remaining,6);assert.equal(Number(sweater.unit_price),0);
  await member('supply/uniform/issue','POST',{requestId:randomUUID(),stockId:sweater.id,studentId:second,quantity:1,paidAmount:0},409);
  await member('supply/uniform/stock','PUT',{id:sweater.id,requestId:randomUUID(),version:sweater.version,item:'Winter Sweater',size:28,remaining:6,unitPrice:700,note:''},403);
  assert.equal(await p.locator(root+'[data-form=issue] [name=stockId] option[value="'+sweater.id+'"]').count(),0);
  const savedPending=await req('school-backup');assert(savedPending.archive.data.school_supply_stock.find(i=>i.id===sweater.id).rate_pending);
  assert.deepEqual((await req('school-restore','POST',savedPending,201)).conflicts,[]);
  await a.bringToFront();await a.click(adminRoot+'[data-action=refresh]');await a.waitForFunction(()=>document.querySelector('#extraSupplyPanel [data-stock-group="winter sweater"]')?.textContent.includes('Fee rate pending'));
  await a.locator(adminRoot+'[data-stock-group="winter sweater"] article').getByRole('button',{name:'Edit stock'}).click();await a.fill(adminRoot+'[data-form=stock] [name=unitPrice]','700');await a.click(adminRoot+'[data-form=stock] button[type=submit]');await a.waitForFunction(()=>document.querySelector('#extraSupplyPanel [data-stock-group="winter sweater"]').textContent.includes('700'));
  assert.equal((await req('supply/uniform')).stock.find(i=>i.id===sweater.id).rate_pending,false);
  await p.bringToFront();await p.click(root+'[data-action=refresh]');await p.waitForFunction(id=>[...document.querySelector('#rpSupplyRecords [data-form=issue] [name=stockId]').options].some(o=>o.value===id),sweater.id);
  const approved=await member('supply/uniform/issue','POST',{requestId:randomUUID(),stockId:sweater.id,studentId:second,quantity:1,paidAmount:0});assert.equal(Number(approved.issue.amount),700);assert.equal((await req('supply/uniform')).stock.find(i=>i.id===sweater.id).remaining,5);
  console.log('PASS staff restock increments without fee, new named size awaits Admin fee, pending issue denied, Admin approval enables correct charge, backup');
  const backup=await req('school-backup');assert(backup.archive.data.school_supply_issues.some(x=>Number(x.issued_unit_price)===850));assert.deepEqual((await req('school-restore','POST',backup,201)).conflicts,[]);
  console.log('PASS Admin size-wise fee stock setting, Staff rate enforced, issue quantity × configured price, two sizes, exact stock decrement, partial and unpaid dues, immutable old rates, receipt add/delete without stock change, 3 portal issue lists and direct Admin issue, backup');
 }finally{await browser.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
