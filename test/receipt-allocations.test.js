'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict');
const {views}=require('../receipt-allocations'),{monthlyBalances,sessionMonths}=require('../transport-billing'),{split}=require('../monthly-receipts');
const year=2026,months=sessionMonths(year),nov='2026-11',dec='2026-12',plan=months.map(month=>({month,configured:true,amount:month<nov?0:650}));
test('old cash receipt is traceable in both months, not duplicated',()=>{
 const pays=[{id:'1',receipt_no:'RF-old',payment_date:'2026-11-21',amount:1000}];
 const balance=monthlyBalances(year,plan,pays);
 const rows=views(year,balance.months,pays);
 assert.deepEqual(rows.map(r=>[r.billing_month,r.amount]),[[nov,650],[dec,350]]);
 assert(rows.every(r=>r.allocation_view&&r.original_amount===1000&&r.original_receipt_no==='RF-old'));
 assert.equal(rows.reduce((a,r)=>a+r.amount,0),1000);
 assert.deepEqual(split(200,dec,[{month:dec,due:300},{month:'2027-01',due:650}]),[{month:dec,amount:200}]);
});
test('only split when required; exact amount and unconfigured fee remain one receipt',()=>{
 assert.deepEqual(split(1000,nov,[{month:nov,due:3000},{month:dec,due:3000}]),[{month:nov,amount:1000}]);
 assert.deepEqual(split(1000,nov,[{month:nov,due:null},{month:dec,due:3000}]),[{month:nov,amount:1000}]);
 const p={id:'1',receipt_no:'RF-one',payment_date:'2026-11-21',amount:300};
 assert.equal(views(year,monthlyBalances(year,plan,[p]).months,[p])[0].allocation_view,false);
 assert.equal(views(year,[],[p])[0].amount,300);
});
test('trace reconciles every paise of original cash and monthly balances',()=>{
 for(let i=0;i<250;i++){
  const ps=Array.from({length:5},(_,n)=>({id:String(n),receipt_no:'RF-'+n,payment_date:months[(i+n*3)%12]+'-01',amount:((i+1)*(n+3)%200000)/100}));
  const ds=[{month:'11',amount:i*1.23}];
  const b=monthlyBalances(year,plan,ps,ds),v=views(year,b.months,ps);
  assert.equal(Math.round(v.reduce((n,p)=>n+p.amount,0)*100),Math.round(ps.reduce((n,p)=>n+p.amount,0)*100));
  for(const m of b.months){const allocated=v.filter(p=>p.allocated_month===m.month).reduce((n,p)=>n+Math.round((p.amount-p.unallocated_credit)*100),0);assert.equal(allocated,Math.round(m.paid*100),m.month);}
 }
});

test('unassigned ₹7,000 deposited in December fills April–October without a gap',()=>{
 const standard=months.map(month=>({month,configured:true,amount:1000}));
 const p={id:'7000',receipt_no:'RF-bulk',payment_date:'2026-12-28',amount:7000,billing_month:null};
 const b=monthlyBalances(year,standard,[p]),v=views(year,b.months,[p]);
 assert.deepEqual(b.months.map(r=>r.paid),[1000,1000,1000,1000,1000,1000,1000,0,0,0,0,0]);
 assert.deepEqual(v.map(r=>[r.billing_month,r.amount]),months.slice(0,7).map(m=>[m,1000]));
 assert(v.every(r=>r.original_amount===7000&&r.payment_date==='2026-12-28'));
 const explicit={id:'dec',receipt_no:'RF-Dec',payment_date:'2026-12-28',amount:1000,billing_month:dec};
 const both=monthlyBalances(year,standard,[p,explicit]);assert.equal(both.months[8].paid,1000);assert.equal(both.months[7].paid,0);
 const small={id:'small',payment_date:'2026-12-28',amount:300};assert.equal(monthlyBalances(year,standard,[small]).months[8].paid,300);
});
