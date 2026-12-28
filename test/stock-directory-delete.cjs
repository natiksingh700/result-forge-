'use strict';
const assert=require('node:assert/strict'),{randomUUID}=require('node:crypto'),{Pool}=require('pg'),{chromium}=require('playwright-core'),school=require('../school-data');
assert.equal(process.env.RF_DISPOSABLE,'yes');assert.equal(new URL(process.env.DATABASE_URL).hostname,'127.0.0.1');
const base='http://127.0.0.1:'+(process.env.PORT||5091)+'/',today=school.todayInIndia();let token='';
async function call(path,method='GET',body,auth=token,status=null){const r=await fetch(base+'api/'+path,{method,headers:{Authorization:'Bearer '+auth,'Content-Type':'application/json'},body:body===undefined?undefined:JSON.stringify(body)});const j=await r.json();assert(status?r.status===status:r.ok,path+' '+r.status+' '+JSON.stringify(j));return j;}
(async()=>{
 const email=randomUUID()+'@example.invalid',pass=randomUUID(),sid=randomUUID(),shirtId=randomUUID(),pantId=randomUUID(),legacy=randomUUID();
 await call('auth/signup','POST',{email,pass,inviteCode:process.env.SIGNUP_CODE});token=(await call('auth/login','POST',{email,pass})).token;
 await call('students','POST',{students:[{id:sid,studentName:'Stock Child',fatherName:'Parent',classSection:'5TH'}]});
 const shape=(id,item,remaining,unitPrice=450)=>({id,requestId:randomUUID(),version:0,item,size:32,remaining,unitPrice,note:''});
 for(const x of [shape(shirtId,'Shirt',10),shape(pantId,'Pant',6),shape(legacy,'Lower',5)])await call('supply/uniform/stock','PUT',x);
 await call('supply/uniform/purchase','POST',{requestId:randomUUID(),stockId:shirtId,quantity:10,unitCost:200,purchaseDate:today,supplier:'Stock QA',reference:'cost',existingQuantity:true});
 const sale=(await call('supply/uniform/issue','POST',{requestId:randomUUID(),stockId:shirtId,studentId:sid,quantity:2,amount:900,paidAmount:300,paymentDate:today,paymentTime:'00:01',paymentMode:'Cash'})).issue;
 const backup=await call('school-backup');
 const db=new Pool({connectionString:process.env.DATABASE_URL,ssl:false});try{await db.query('UPDATE school_supply_stock SET archived_at=now() WHERE user_email=$1 AND id=$2',[email,legacy]);}finally{await db.end();}
 const browser=await chromium.launch({executablePath:process.env.CHROME,args:[...(await import('@sparticuz/chromium')).default.args,'--no-sandbox']});
 try{
 const ctx=await browser.newContext({viewport:{width:1366,height:900}});await ctx.route('**/*',r=>r.request().url().startsWith(base)?r.continue():r.abort());const p=await ctx.newPage();p.setDefaultTimeout(20000);p.on('dialog',d=>d.accept());const errors=[];p.on('pageerror',e=>errors.push(e.message));
 await p.goto(base);await p.fill('#loginEmail',email);await p.fill('#loginPassword',pass);await p.click('#loginForm [type=submit]');await p.waitForSelector('#newStudent');await p.click('#navFeeSectionBtn');await p.click('#navShowUniformBtn');await p.click('#extraSupplyOpen');const root='#extraSupplyPanel ';await p.waitForSelector(root+'[data-action=addStock]');
 const panels=['stockSection','purchaseSection','purchaseReport','schoolPurchaseSection','schoolSellSection'];
 for(const [i,view] of ['stock','purchases','history','schoolPurchase','schoolSell'].entries()){await p.click(root+'[data-supply-view='+view+']');for(const [j,panel] of panels.entries())assert.equal(await p.locator(root+'[data-part='+panel+']').isVisible(),i===j);assert.equal(await p.locator('#extraFeeTableBox').isVisible(),false);}
 await p.click(root+'[data-supply-view=stock]');assert.equal(await p.locator(root+'[data-stock-group=shirt]').evaluate(el=>el.open),false);
 await p.click(root+'[data-stock-group=shirt] summary');await p.click(root+'[data-stock-group=pant] summary');assert.equal(await p.locator(root+'[data-stock-group=shirt]').evaluate(el=>el.open),false);
 await p.click(root+'[data-stock-group=shirt] summary');await p.click(root+'[data-delete-stock="'+shirtId+'"]');
 await p.waitForFunction(id=>!document.querySelector('#extraSupplyPanel [data-delete-stock="'+id+'"]'),shirtId);
 let state=await call('supply/uniform');assert(!state.stock.some(x=>x.id===shirtId));assert.equal(state.removedPurchases.find(x=>x.id===shirtId).purchase_lots[0].quantity,10);assert(state.issues.some(x=>x.id===sale.id));assert.equal(state.payments.filter(x=>x.issue_id===sale.id).reduce((n,x)=>n+Number(x.amount),0),300);assert.equal(Number(state.students.find(x=>x.id===sid).due),600);assert.equal(await p.locator(root+'[data-part=archivedStock]').count(),0);
 await p.click(root+'[data-supply-view=schoolPurchase]');assert((await p.locator(root+'[data-part=buyCards]').innerText()).includes('₹2,000'));assert((await p.locator(root+'[data-part=schoolPurchaseList]').innerText()).includes('Stock deleted'));
 await p.click(root+'[data-supply-view=stock]');const f=p.locator(root+'[data-form=stock]');
 async function form(item,qty){await p.click(root+'[data-action=addStock]');await f.locator('[name=item]').fill(item);await f.locator('[name=size]').fill('32');await f.locator('[name=remaining]').fill(String(qty));await f.locator('[name=unitPrice]').fill('450');await f.locator('button[type=submit]').click();}
 await form('Shirt',4);await p.waitForFunction(()=>document.querySelector('#extraSupplyPanel [data-stock-group=shirt] summary').textContent.includes('4 remaining'));
 state=await call('supply/uniform');const newShirt=state.stock.find(x=>x.item==='Shirt');assert.notEqual(newShirt.id,shirtId);assert.equal(newShirt.remaining,4);
 await form(' sHiRt ',9);await p.waitForFunction(()=>document.querySelector('#extraSupplyPanel [data-part=status]').textContent.includes('Opened existing'));assert.equal(await f.locator('[name=remaining]').inputValue(),'4');await f.locator('[name=remaining]').fill('9');await f.locator('button[type=submit]').click();await p.waitForFunction(()=>document.querySelector('#extraSupplyPanel [data-stock-group=shirt] summary').textContent.includes('9 remaining'));
 await form('Lower',7);await p.waitForFunction(()=>document.querySelector('#extraSupplyPanel [data-stock-group=lower] summary').textContent.includes('7 remaining'));
 state=await call('supply/uniform');assert.equal(state.stock.filter(x=>x.item==='Shirt').length,1);assert.equal(state.stock.find(x=>x.id===newShirt.id).remaining,9);assert(!state.stock.some(x=>x.id===legacy));assert(state.removedPurchases.some(x=>x.id===legacy));
 await call('supply/uniform/stock','PUT',shape(shirtId,'Shirt',4),token,409);
 const restored=await call('school-restore','POST',backup,token);assert(restored.conflicts.some(x=>x.includes('permanently deleted')));assert(!(await call('supply/uniform')).stock.some(x=>x.id===shirtId));
 const ids=state.payments.filter(x=>x.issue_id===sale.id).map(x=>x.id);const vo=await call('supply/uniform/void-sale','PUT',{issueId:sale.id,expectedReceiptIds:ids});assert.equal(vo.returnedQuantity,0);assert.equal((await call('supply/uniform')).stock.find(x=>x.id===newShirt.id).remaining,9);
 assert(await p.locator('#extraFeeView header #extraAllStudentsOpen').isVisible());await p.click('#extraAllStudentsOpen');assert(await p.locator('#extraFeeTableBox').isVisible());assert(!await p.locator('#extraSupplyPanel').isVisible());assert.deepEqual(errors,[]);
 console.log('PASS desktop folders exclusive, delete removes original stock and keeps sale/purchase history, recreate same name and size, duplicate add opens existing edit, old archived key reusable, stale restore blocked, cancelled sale does not recreate deleted stock.');
 }finally{await browser.close();}
})().catch(e=>{console.error(e);process.exitCode=1});
