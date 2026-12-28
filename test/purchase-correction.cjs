'use strict';
const assert=require('node:assert/strict'),{randomUUID:uuid}=require('node:crypto'),{chromium}=require('playwright-core'),school=require('../school-data');
assert.equal(process.env.RF_DISPOSABLE,'yes');assert.equal(new URL(process.env.DATABASE_URL).hostname,'127.0.0.1');
const base='http://127.0.0.1:'+(process.env.PORT||5091)+'/',today=school.todayInIndia();let token='';
async function call(path,method='GET',body,status=null,auth=token){const r=await fetch(base+'api/'+path,{method,headers:{Authorization:'Bearer '+auth,'Content-Type':'application/json'},body:body===undefined?undefined:JSON.stringify(body)});const j=await r.json();assert(status?r.status===status:r.ok,path+' '+r.status+' '+JSON.stringify(j));return j;}
(async()=>{
 const email=uuid()+'@example.invalid',pass=uuid(),sid=uuid();
 await call('auth/signup','POST',{email,pass,inviteCode:process.env.SIGNUP_CODE});token=(await call('auth/login','POST',{email,pass})).token;
 await call('students','POST',{students:[{id:sid,studentName:'Purchase Child',fatherName:'Parent',classSection:'5TH'}]});
 const id=uuid(),lotId=uuid(),activeId=uuid(),activeLot=uuid(),soldId=uuid(),soldLot=uuid();
 for(const [stockId,item,request] of [[id,'Lower',lotId],[activeId,'Pant',activeLot],[soldId,'Shirt',soldLot]]){
 await call('supply/uniform/stock','PUT',{id:stockId,requestId:uuid(),version:0,item,size:36,remaining:0,unitPrice:400,note:''});
 await call('supply/uniform/purchase','POST',{requestId:request,stockId,quantity:5,unitCost:300,purchaseDate:today,supplier:'QA',reference:'Invoice-'+item,existingQuantity:false});
 }
 let state=await call('supply/uniform');await call('supply/uniform/delete-stock','PUT',{stockId:id,version:state.stock.find(x=>x.id===id).version});
 const sale=(await call('supply/uniform/issue','POST',{requestId:uuid(),stockId:soldId,studentId:sid,quantity:1,amount:400,paidAmount:100,paymentDate:today,paymentTime:'00:01',paymentMode:'Cash'})).issue;
 const browser=await chromium.launch({executablePath:process.env.CHROME,args:[...(await import('@sparticuz/chromium')).default.args,'--no-sandbox']});
 try{
 const ctx=await browser.newContext({viewport:{width:1366,height:900}});await ctx.route('**/*',r=>r.request().url().startsWith(base)?r.continue():r.abort());const p=await ctx.newPage();p.setDefaultTimeout(20000);p.on('dialog',d=>d.accept());const errors=[];p.on('pageerror',e=>errors.push(e.message));
 await p.goto(base);await p.fill('#loginEmail',email);await p.fill('#loginPassword',pass);await p.click('#loginForm [type=submit]');await p.waitForSelector('#newStudent');await p.click('#navFeeSectionBtn');await p.click('#navShowUniformBtn');await p.click('#extraSupplyOpen');const root='#extraSupplyPanel ';await p.click(root+'[data-supply-view=schoolPurchase]');
 const form=p.locator(root+'[data-form=purchaseCorrection]'), edit=lot=>p.locator(root+'[data-edit-purchase="'+lot+'"]'),del=lot=>p.locator(root+'[data-delete-purchase="'+lot+'"]');
 await edit(lotId).click();await form.locator('[name=quantity]').fill('6');await form.locator('[name=unitCost]').fill('250');await form.locator('[name=supplier]').fill('Corrected supplier');await form.locator('button[type=submit]').click();
 await p.waitForFunction(()=>document.querySelector('#extraSupplyPanel [data-part=schoolPurchaseList]').textContent.includes('Corrected supplier'));
 state=await call('supply/uniform');assert(!state.stock.some(x=>x.id===id));const removed=state.removedPurchases.find(x=>x.id===id).purchase_lots[0];assert.equal(removed.quantity,6);assert.equal(removed.unitCostCents,25000);assert.equal(removed.remaining,6);
 await call('supply/uniform/edit-purchase','PUT',{stockId:id,lotId,removed:true,revision:0,quantity:1,unitCost:10,purchaseDate:today},409);
 await del(lotId).click();await del(lotId).waitFor({state:'detached'});state=await call('supply/uniform');assert(state.removedPurchases.find(x=>x.id===id).purchase_lots[0].deletedAt);assert(!state.stock.some(x=>x.id===id));
 await edit(activeLot).click();await form.locator('[name=quantity]').fill('7');await form.locator('[name=unitCost]').fill('200');await form.locator('button[type=submit]').click();await p.waitForFunction(()=>document.querySelector('#extraSupplyPanel [data-part=schoolPurchaseList]').textContent.includes('7 pieces'));
 state=await call('supply/uniform');assert.equal(state.stock.find(x=>x.id===activeId).remaining,7);assert.equal(state.stock.find(x=>x.id===activeId).purchase_lots[0].unitCostCents,20000);
 await del(activeLot).click();await del(activeLot).waitFor({state:'detached'});assert.equal((await call('supply/uniform')).stock.find(x=>x.id===activeId).remaining,0);
 await edit(soldLot).click();assert(await form.locator('[name=unitCost]').evaluate(x=>x.readOnly));await form.locator('[name=supplier]').fill('Corrected sold supplier');await form.locator('button[type=submit]').click();await p.waitForFunction(()=>document.querySelector('#extraSupplyPanel [data-part=schoolPurchaseList]').textContent.includes('Corrected sold supplier'));
 state=await call('supply/uniform');const sold=state.stock.find(x=>x.id===soldId);await call('supply/uniform/delete-purchase','PUT',{stockId:soldId,lotId:soldLot,removed:false,version:sold.version,revision:1},409);assert.equal(Number(state.issues.find(i=>i.id===sale.id).purchase_cost),300);assert.equal(Number(state.students.find(s=>s.id===sid).due),300);assert.equal(state.payments.length,1);
 await p.click(root+'[data-supply-view=schoolSell]');assert((await p.locator(root+'[data-part=profitCards]').innerText()).includes('₹1,500'));assert.deepEqual(errors,[]);
 console.log('PASS purchase edit/delete after stock removal, no resurrection, active delivery quantity/cost, stale edit, sold cost protected, sales/receipt/profit intact.');
 }finally{await browser.close();}
})().catch(e=>{console.error(e);process.exitCode=1});
