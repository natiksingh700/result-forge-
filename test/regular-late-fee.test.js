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
 const c=calculate({...opts,base:12000,payments:[{date:'2026-04-01',amount:8900},{date:'2027-01-01',amount:100,payment_component:'late_fee'}]});
 assert.equal(c.total,100);assert.equal(c.paid,100);assert.equal(c.due,0);assert.equal(c.months.find(m=>m.month==='2027-01').installment,1000);
 assert.equal(c.months.find(m=>m.month==='2026-12').late_paid,100);
});

test('yearly regular fee splits even without penalty rules; penalty paid never reduces monthly regular amount',()=>{
 const c=calculate({year:2026,base:12000,today:'2026-12-27',payments:[{date:'2026-12-27',amount:600},{date:'2026-12-27',amount:100,payment_component:'late_fee'}]});
 assert.equal(c.months.length,12);assert(c.months.every(m=>m.installment===1000));
 const dec=c.months.find(m=>m.month==='2026-12');assert.equal(dec.regular_paid,600);assert.equal(dec.regular_due,400);
 const jan=c.months.find(m=>m.month==='2027-01');assert.equal(jan.installment,1000);assert.equal(jan.regular_paid,0);assert.equal(jan.regular_due,1000);
});

test('paying the selected month in full before month end does not create a late fee for that month despite earlier arrears',()=>{
 const c=calculate({...opts,payments:[{date:'2026-12-20',amount:1000}]});
 assert.equal(c.months.find(m=>m.month==='2026-12').regular_due,0);
 assert.equal(c.total,0);
});

test('new admission included in equal monthly fee and automatic opening; next year no admission',()=>{
 const {openingAmount}=require('../regular-late-fee');
 const full=calculate({year:2026,base:12000,admission:3000});assert(full.months.every(m=>m.installment===1250));assert.equal(full.months.reduce((s,m)=>s+m.installment,0),15000);
 assert.deepEqual(openingAmount(0,false,{base:12000,admission:3000}),{amount:15000,automatic:true});
 assert.deepEqual(openingAmount(0,true,{base:12000,admission:3000}),{amount:0,automatic:false});
 assert.equal(openingAmount(4321,false,{base:12000,admission:3000}).amount,4321);
 const next=calculate({year:2027,base:12000,admission:0});assert(next.months.every(m=>m.installment===1000));
});
test('common class late fee default carries into next year, not prior sessions',()=>{
 const {policiesForYear}=require('../regular-late-fee');
 const rules=[{class_key:'5TH',start_year:2026,effective_month:'2026-12',amount:100,due_day:31}];
 assert.equal(policiesForYear(rules,'5TH',2025).length,0);
 assert.equal(policiesForYear(rules,'5TH',2026)[0].effective_month,'2026-12');
 assert.equal(policiesForYear(rules,'5TH',2027)[0].effective_month,'2027-04');
 assert.equal(policiesForYear(rules,'6TH',2027).length,0);
});
test('regular fee monthly amounts reconcile with annual waivers and real cash',()=>{
 const r=calculate({year:2026,base:12000,today:'2026-12-27',discounts:[{month:'12',amount:1500}],payments:[{date:'2026-12-15',amount:300}]});
 assert.equal(r.months.reduce((s,m)=>s+m.discount,0),1500);
 assert.equal(r.months.reduce((s,m)=>s+m.regular_paid,0),300);
 assert.equal(r.months.reduce((s,m)=>s+m.regular_due,0),10200);
});

test('a future-month surplus waiver cannot erase a legitimately accrued earlier late charge',()=>{
 const r=calculate({...opts,today:'2027-01-05',discounts:[{month:'01',amount:2000}],payments:[{date:'2026-04-01',amount:8000}]});
 assert.equal(r.months.find(m=>m.month==='2026-12').late_fee,100);
 assert.equal(r.total,100);
});

test('one-month late fee overrides preserve the recurring class or student rate in following months',()=>{
 const r=calculate({year:2026,base:12000,today:'2027-02-01',rules:[{effective_month:'2026-10',amount:100,scope:'class'},{effective_month:'2026-11',amount:150,scope:'month'},{effective_month:'2026-12',amount:0,scope:'month'}]});
 assert.deepEqual(r.months.filter(m=>m.month>='2026-10'&&m.month<='2027-01').map(x=>[x.month,x.late_fee]),[['2026-10',100],['2026-11',150],['2026-12',0],['2027-01',100]]);
});
