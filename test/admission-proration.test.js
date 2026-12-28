'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict'),academic=require('../academic-session'),late=require('../regular-late-fee'),calendar=require('../school-calendar');
const settings={fees:{LKG:12000},admissionFees:{LKG:3000}};
test('late admission prorates tuition, not one-time admission; fees and penalties start at admission',()=>{
 const f=academic.feeForProfile('LKG',{},settings,true,{year:2026,admissionDate:'2026-11-11'});
 assert.deepEqual([f.base,f.admission,f.annualBase,f.eligibleMonths,f.proposedOpening],[5000,3000,12000,5,8000]);
 const m=late.calculate({year:2026,base:f.base,admission:f.admission,admissionFirst:f.prorated,admissionDate:'2026-11-11',rules:[{effective_month:'2026-04',amount:100}],today:'2026-12-29'});
 assert.deepEqual(m.months.map(x=>[x.month,x.installment,x.admission_charge,x.late_due]),[['2026-11',4000,3000,100],['2026-12',1000,0,0],['2027-01',1000,0,0],['2027-02',1000,0,0],['2027-03',1000,0,0]]);
});
test('preserve legacy discount conflict and existing manual balance',()=>{
 const f=academic.feeForProfile('LKG',{},settings,true,{year:2026,admissionDate:'2026-11-11',recordedDiscount:11600,hasLedger:true});assert.equal(f.prorationReview,true);assert.equal(f.base,12000);assert.equal(f.proposedOpening,8000);
 assert.equal(late.openingAmount(9000,true,f).amount,9000);
});
test('January calendar and exact paise; no recorded admission date leaves annual amount unchanged',()=>{
 calendar.run(1,()=>{const f=academic.feeForProfile('LKG',{feeAmount:10000},settings,true,{year:2026,admissionDate:'2026-08-15'});assert.equal(f.base,4166.67);assert.equal(f.eligibleMonths,5);});
 assert.equal(academic.feeForProfile('LKG',{},settings,true,{year:2026}).base,12000);
});
