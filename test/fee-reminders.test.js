const {test}=require('node:test'),assert=require('node:assert/strict'),{phoneFor,slotFor,summaryAmounts}=require('../fee-reminders-api');
test('India mobile normalization, invalid numbers, prefer explicitly registered parent',()=>{
 assert.equal(phoneFor({mobileNumber:'98765 43210'}),'919876543210');
 assert.equal(phoneFor({mobileNumber:'+91 9876543210'}),'919876543210');
 assert.equal(phoneFor({parentMobileNumber:'bad',mobileNumber:'9876543210'}),null);
 assert.equal(phoneFor({mobileNumber:'12345'}),null);
 assert.equal(phoneFor({mobileNumber:'+44 7911123456'}),'447911123456');
});
test('Only month start and configured end offset; leap year',()=>{
 assert.equal(slotFor('2026-12-01'),'start');assert.equal(slotFor('2026-12-30'),'end');assert.equal(slotFor('2026-12-29'),null);
 assert.equal(slotFor('2028-02-28'),'end');assert.equal(slotFor('2027-02-28',0),'end');assert.equal(slotFor('2027-02-26',2),'end');
});
test('Amounts exclude future, unconfigured, paid and locked fees',()=>{
 const regular=[{months:[{month:'2026-12',regular_due:300.55,late_due:10},{month:'2027-01',regular_due:900,late_due:0}]}],transport=[{months:[{month:'2026-12',configured:true,due:150},{month:'2026-11',configured:false,due:200},{month:'2027-01',configured:true,due:300}]}];
 const extras=[{name:'Uniform fee',amount:50,lock:'uniform_fee',due:'2026-12-15'},{name:'Yearly exam fee',amount:250,lock:'exam_fee',due:'2027-03-01'},{name:'Material fee',amount:100,lock:'material_fee',due:'2026-12-15'}];
 assert.deepEqual(summaryAmounts(regular,transport,extras,'2026-12-28',new Set(['material_fee'])),{'Regular fee':30055,'Late fee':1000,'Transport fee':15000,'Uniform fee':5000});
});
