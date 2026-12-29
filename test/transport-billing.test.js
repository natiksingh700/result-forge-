'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict'),{effectiveMonth,billingPlan,receiptRoute}=require('../transport-billing');
const route=(name,rate,months=12,basis='monthly')=>({key:name.toLowerCase(),name,rate:{rate,months,basis}});
const north=route('North',800),south=route('South',900),east=route('East',1000);
const change=(from,to,when,id='a')=>({id,changed_at:when,effective_month:effectiveMonth(new Date(when)),from_state:from,to_state:to});
test('India first day versus mid-month, including academic boundary',()=>{
 assert.equal(effectiveMonth(new Date('2026-11-30T18:30:00Z')),'2026-12');
 assert.equal(effectiveMonth(new Date('2026-12-27T01:00:00+05:30')),'2027-01');
 assert.equal(effectiveMonth(new Date('2027-03-31T23:59:00+05:30')),'2027-04');
});
test('old months remain 800, new months 900; returns and multiple same-month moves',()=>{
 const mid=change(north,south,'2026-12-27T08:00:00+05:30');
 let p=billingPlan(2026,[mid],south);
 assert.equal(p.total,9900);assert.equal(p.months[8].month,'2026-12');assert.equal(p.months[8].amount,800);assert.equal(p.months[9].amount,900);
 const first=change(north,south,'2026-12-01T09:00:00+05:30');
 assert.equal(billingPlan(2026,[first],south).total,10000);
 const another=change(south,east,'2026-12-30T08:00:00+05:30','b');
 p=billingPlan(2026,[mid,another],east);assert.equal(p.total,10200);
 const back=change(south,north,'2027-01-15T08:00:00+05:30','b');
 p=billingPlan(2026,[mid,back],north);assert.equal(p.total,9700);
});
test('chargeable months and missing route rate; existing annual contracts unchanged',()=>{
 const old=route('North',800,10),next=route('South',900,11),mid=change(old,next,'2026-12-27T08:00:00+05:30');
 const p=billingPlan(2026,[mid],next);assert.equal(p.total,9000);assert.equal(p.months[11].amount,0);
 const missing={name:'South',key:'south',rate:null};const partial=billingPlan(2026,[mid],missing);assert.equal(partial.total,7200);assert.equal(partial.partial,true);
 assert.equal(billingPlan(2026,[change(route('North',5000,1,'annual'),next,'2026-12-27T08:00:00+05:30')],next),null);
});
test('receipt route follows physical change time, not next billing month',()=>{
 const e=change(north,south,'2026-12-27T08:30:15+05:30');
 assert.equal(receiptRoute([e],'2026-12-27','08:29','South'),'North');
 assert.equal(receiptRoute([e],'2026-12-27','08:30','South'),'South');
 assert.equal(receiptRoute([e],'2026-12-28','09:00','South'),'South');
});
test('disabled service preserves old charged months, including address change while off and return in same month',()=>{
 const off={enabled:false,name:'',key:'',rate:null};
 const disabled=change(north,off,'2026-12-27T08:00:00+05:30','a');
 const reenabled=change(off,south,'2026-12-28T09:00:00+05:30','b');
 let p=billingPlan(2026,[disabled],off);
 assert.equal(p.total,7200);assert.equal(p.months[8].amount,800);assert.equal(p.months[9].amount,0);assert.equal(p.months[9].serviceDisabled,true);
 p=billingPlan(2026,[disabled,reenabled],south);
 assert.equal(p.total,9900);assert.equal(p.months[8].route,'North');assert.equal(p.months[9].route,'South');
 const later=change(off,south,'2027-02-01T09:00:00+05:30','c');
 p=billingPlan(2026,[disabled,later],south);
 assert.equal(p.total,9000);assert.equal(p.months[9].amount,0);assert.equal(p.months[10].amount,900);
 assert.equal(receiptRoute([disabled,reenabled],'2026-12-27','07:00','South'),'North');
 assert.equal(receiptRoute([disabled,reenabled],'2026-12-27','12:00','South'),'');
});
test('ordinary monthly plan and paid/due use real monthly charges without double-counting receipts',()=>{
 const {monthlyBalances}=require('../transport-billing');
 const charge=billingPlan(2026,[],route('North',800,10));assert.equal(charge.total,8000);assert.equal(charge.months[8].amount,800);assert.equal(charge.months[11].amount,0);
 const payments=[{month:'2026-04',amount:800},{month:'2026-12',amount:500}],discounts=[{month:'12',amount:50}];
 let v=monthlyBalances(2026,charge.months,payments,discounts);
 assert.equal(v.months[8].paid,500);assert.equal(v.months[8].due,250);assert.equal(v.months[0].due,0);
 v=monthlyBalances(2026,charge.months,[...payments,{month:'2026-12',amount:400}],discounts);
 assert.equal(v.months[8].paid,750);assert.equal(v.months[8].due,0);assert.equal(v.months[8].received,900);assert.equal(v.months[9].paid,150);assert.equal(v.months[1].paid,0);
 assert.equal(v.months.reduce((sum,m)=>sum+m.paid,0)+v.unallocatedCredit,1700);
 const unknown=monthlyBalances(2026,null,payments,[]);assert.equal(unknown.months[8].due,null);assert.equal(unknown.months[8].received,500);
});

test('opening balance splits equally with exact cents and zero nonchargeable months',()=>{
 const {splitOpeningBalance,sessionMonths}=require('../transport-billing');
 const p=splitOpeningBalance(2026,9350,11);
 assert.equal(p.length,12);assert(p.slice(0,11).every(m=>m.amount===850));assert.equal(p[11].amount,0);
 const q=splitOpeningBalance(2026,100,3,sessionMonths(2026).slice(2));
 assert.deepEqual(q.slice(0,5).map(m=>m.amount),[0,0,33.33,33.33,33.34]);
 assert.throws(()=>splitOpeningBalance(2026,100,11,sessionMonths(2026).slice(2)));
});
test('a waiver exceeding the selected month reduces other configured installments without becoming a cash payment',()=>{
 const {monthlyBalances,sessionMonths}=require('../transport-billing');
 const plan=sessionMonths(2026).map(month=>({month,amount:1000,configured:true}));
 const {months}=monthlyBalances(2026,plan,[{payment_date:'2026-12-01',amount:300}],[{month:'12',amount:1500}]);
 const dec=months.find(m=>m.month==='2026-12');
 assert.equal(dec.recordedDiscount,1500);assert.equal(dec.discount,1000);
 assert.equal(months.find(m=>m.month==='2026-04').discount,500);
 assert.equal(months.reduce((sum,m)=>sum+m.discount,0),1500);
 assert.equal(months.reduce((sum,m)=>sum+m.paid,0),300);
 assert.equal(months.reduce((sum,m)=>sum+m.due,0),10200);
 const extreme=monthlyBalances(2026,plan,[],[{month:'12',amount:13000}]).months;
 assert(extreme.every(m=>m.due===0&&m.paid===0));
});

test('annual transport timeline is independent from regular fee and preserves exact annual cash',()=>{
 const calendar=require('../school-calendar'),billing=require('../transport-billing');
 const modes={'2026':'annual','transport:2026':'monthly','transport:2027':'annual'};
 calendar.run(7,()=>{
  assert.equal(calendar.feeMode(2026),'annual');
  assert.equal(calendar.annual(2026,'transport'),false);
  assert.equal(calendar.annual(2027,'transport'),true);
  assert.equal(calendar.annual(2025,'transport'),false);
  assert.deepEqual(billing.annualBalance(12000,[{amount:2500},{amount:3000}],[{amount:500}]),{fee:12000,discount:500,net:11500,paid:5500,due:6000,total_due:6000,credit:0,configured:true});
  assert.equal(billing.annualBalance(0,[],[],false).due,null);
  assert.equal(billing.annualBalance(100,[{amount:125}],[]).credit,25);
 },modes);
});
