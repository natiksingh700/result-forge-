'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict'),calendar=require('../school-calendar'),late=require('../regular-late-fee');
const run=(extra={})=>calendar.run(4,()=>late.calculate({year:2026,base:12000,admissionDate:'2026-05-15',rules:[{effective_month:'2026-04',scope:'class',amount:100}],today:'2026-08-01',...extra}),{'2026':'annual'});
test('annual late fee uses actual receipt month, even one rupee; no pre-admission or current-month charge',()=>{
 const r=run({payments:[{date:'2026-05-16',amount:1,billing_month:'2026-06'},{date:'2026-07-12',amount:500,billing_month:'2026-08'}]});
 assert.deepEqual(r.months.filter(m=>m.late_fee).map(m=>m.month),['2026-06']);assert.equal(r.total,100);assert.equal(r.annual.paid,501);assert.equal(r.annual.total_due,11599);
 assert(r.months.every(m=>m.installment===undefined));
});
test('annual outstanding is cleared without charging additional months after full payment',()=>{
 const r=run({payments:[{date:'2026-05-16',amount:12000}]});assert.equal(r.total,0);assert.equal(r.annual.total_due,0);
});
test('late-only payment in a month is real received cash, prevents that month charge, and never inflates tuition paid',()=>{
 const r=run({payments:[{date:'2026-06-02',amount:100,payment_component:'late_fee'}]});assert.deepEqual(r.months.filter(m=>m.late_fee).map(m=>m.month),['2026-05','2026-07']);assert.equal(r.total,200);assert.equal(r.paid,100);assert.equal(r.annual.paid,0);assert.equal(r.annual.total_due,12100);
});
test('existing receipts can be shown without monthly allocations in annual mode and independently recalculated in monthly mode',()=>{
 const r=run({payments:[{date:'2026-05-16',amount:3000,billing_month:'2026-09'}]});assert.equal(r.annual.paid,3000);assert.deepEqual(r.months.filter(m=>m.late_fee).map(m=>m.month),['2026-06','2026-07']);
 const monthly=calendar.run(4,()=>late.calculate({year:2026,base:12000,today:'2026-08-01'}));assert.equal(monthly.months.length,12);assert.equal(monthly.annual,undefined);
});
