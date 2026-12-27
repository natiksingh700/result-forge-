'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict'),{calculate}=require('../regular-late-fee');
const rules=[{effective_month:'2026-12',amount:100,due_day:10}]; // legacy day 10 no longer used
const opts={year:2026,base:12000,rules,today:'2027-01-01'};
test('late charge once on first day of next month, included only from configured month',()=>{
 assert.equal(calculate({...opts,today:'2026-12-31'}).total,0);
 const c=calculate(opts);assert.equal(c.total,100);assert.equal(c.due,100);assert.equal(c.months.find(m=>m.month==='2026-12').late_fee,100);assert.equal(c.months.find(m=>m.month==='2026-11').late_fee,0);
 assert.equal(calculate({...opts,today:'2027-02-01'}).total,200);
});
test('advance, partial payment, after deadline, discounts and backdated corrections',()=>{
 const pay=(date,amount)=>({date,amount});
 assert.equal(calculate({...opts,payments:[pay('2026-04-01',9000)]}).total,0);
 assert.equal(calculate({...opts,payments:[pay('2026-04-01',8500)],discounts:[{month:'12',amount:500}]}).total,0);
 assert.equal(calculate({...opts,payments:[pay('2026-04-01',8999)]}).total,100);
 assert.equal(calculate({...opts,payments:[pay('2027-01-01',12000)]}).total,100);
});
test('late admission, leap and short months, versioned rule stops without changing prior charges',()=>{
 const c=calculate({...opts,admissionDate:'2026-12-05',base:4000,today:'2027-03-02',rules:[...rules,{effective_month:'2027-01',amount:0,due_day:31}]});
 assert.equal(c.total,100);assert(c.months.every(m=>m.month>='2026-12'));assert.equal(c.months.find(m=>m.month==='2027-02').due_date,'2027-02-28');
});
test('late fee receipt pays penalty only; regular installment never reduced',()=>{
 const c=calculate({...opts,base:12000,payments:[{date:'2026-12-31',amount:8900},{date:'2027-01-01',amount:100,payment_component:'late_fee'}]});
 assert.equal(c.total,100);assert.equal(c.paid,100);assert.equal(c.due,0);assert.equal(c.months.find(m=>m.month==='2027-01').installment,1000);
 assert.equal(c.months.find(m=>m.month==='2026-12').late_paid,100);
});
