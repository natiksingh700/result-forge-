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
