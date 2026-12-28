'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict');
const {totals,combine,cents,reverse}=require('../fee-accounts');
const {openingAmount}=require('../regular-late-fee');
const student={student_id:'S',opening_balance_total:12000,name:'A',current_class:'4'};
const payment=(amount,mode='Cash')=>({student_id:'S',amount,mode,date:'2026-04-10'});
const ledger=(list=[],discounts=[])=>combine([student],[],list,discounts.map(amount=>({student_id:'S',amount})))[0];
test('1. Opening is not cash',()=>{const r=ledger();assert.deepEqual([r.net,r.remaining,r.paid],[12000,12000,0]);});
test('2. Payment after discount',()=>{const r=ledger([payment(5000)],[1000]);assert.deepEqual([r.net,r.remaining],[11000,6000]);});
test('3. Active set after cancellation',()=>assert.equal(ledger([],[1000]).remaining,11000));
test('4. School and transport combined',()=>{const r=totals({opening:12000,transport:8000,discount:2000,paid:7000});assert.deepEqual([r.gross,r.net,r.remaining],[20000,18000,11000]);});
test('5. Separate same-day receipts',()=>{const r=ledger([payment(2000),payment(3000),payment(1000)]);assert.deepEqual([r.paid,r.count],[6000,3]);});
test('6. Advance',()=>{const r=ledger([payment(15000)]);assert.deepEqual([r.advance,r.remaining],[3000,0]);});
test('7. Route opening does not increase receipts',()=>{const [r]=combine([{...student,opening_balance_total:0}],[{id:'S',openingBalance:12000}],[],[]);assert.deepEqual([r.transport,r.paid,r.remaining],[12000,0,12000]);});
test('8. Monthly discount total',()=>assert.equal(ledger([],[500,300,200]).discount,1000));
test('9. Removed receipt reduces collected',()=>assert.equal(ledger([payment(5000)]).paid-ledger().paid,5000));
test('Reason is required before any reversal',async()=>assert.rejects(reverse(null,'x','1',1,'school',{}),/reason/));
test('Payment mode is independent of collected amount',()=>assert.equal(ledger([payment(5000,'UPI')]).paid,ledger([payment(5000)]).paid));
test('Paise and Indian separators',()=>{assert.equal(cents('1,20,000.01'),12000001);assert.equal(ledger([payment(.10),payment(.20)]).paid,.30);assert.throws(()=>cents('5.678'));});
test('Manual zero and initial automatic principal',()=>{assert.equal(openingAmount(0,true,{base:2000}).amount,0);assert.equal(openingAmount(0,false,{base:12000}).amount,12000);});
test('Carry forward keeps previous cash outside collection',()=>{
 const [r]=combine([student],[{id:'S',openingBalance:8000}],[payment(5000)],[],new Map([['S',{school:200000,transport:-100000}]]));
 assert.deepEqual([r.previous,r.credit,r.gross,r.paid,r.remaining],[2000,1000,22000,5000,16000]);
 assert.deepEqual(require('../fee-session-close').plan([r]),[{id:'S',school:900000,transport:700000}]);
});
test('Carry-forward does not turn excess credits into cash',()=>{
 const [r]=combine([student],[],[],[],new Map([['S',{school:-1500000,transport:0}]]));
 assert.deepEqual([r.paid,r.advance,r.remaining],[0,3000,0]);
});
test('Unknown transport contracts stop bulk close',()=>{
 assert.throws(()=>require('../fee-session-close').plan([{unresolved:true}]),/Review/);
});
test('Saved annual route produces an automatic opening unless disabled',async()=>{
 const routes={};require('../transport-data').install((method,path,fn)=>{routes[path]=fn;},async()=>{});
 const academic=require('../academic-session'),ensure=academic.ensure;
 try{
  academic.ensure=async()=>{};
  for(const auto_opening of [true,false]){
   const c={query:async sql=>({rows:sql.startsWith('SELECT s.*,p.completed')?[{id:'s',studentName:'Test',address:'Mathura',resultData:'{"usesTransport":true}'}]:sql.startsWith('SELECT DISTINCT ON(route_key)')?[{route_key:'mathura',rate:12000,basis:'annual',months:12,annual_split_months:12,auto_opening}]:[]})};
   const r=await routes['transport-ledger/register'](c,'qa',{}, {query:{}});
   assert.equal(r.students[0].openingBalance,auto_opening?12000:0);
  }
 }finally{academic.ensure=ensure;}
});
test('Staff rights cannot exceed their school fee role',()=>{
 const {validate}=require('../fee-staff');
 validate('Accountant',['receive','history','reverse','edit','export']);
 assert.throws(()=>validate('Read-only Staff',['receive']));
 assert.throws(()=>validate('Fee Collector',['reverse']));
 assert.throws(()=>validate('Accountant',['admin']));
 assert.throws(()=>validate('Administrator',['receive']));
});
test('Staff endpoints deny student accounts and unassigned staff',async()=>{
 const handlers={},db={query:async()=>({rows:[]}),release(){}};
 require('../fee-staff').install({admin(){},memberRoute:(method,path,fn)=>handlers[method]=fn,pool:{connect:async()=>db},platform:{assertUnlocked:async()=>{}}});
 for(const role of ['student','staff'])await assert.rejects(handlers.post({role,user_email:'qa@example.invalid'},{body:{action:'receive'}}),e=>e.status===403);
});
