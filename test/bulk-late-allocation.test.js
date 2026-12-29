'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict');
const {lateParts,batchPrefix,groupPrefix,split}=require('../monthly-receipts');
test('combined tender pays overdue penalties oldest first with exact principal remainder',()=>{
 const balance={due:200.25,months:[{month:'2026-11',late_due:100.15},{month:'2026-10',late_due:100.10}]};
 assert.deepEqual(lateParts(3200.25,balance),{late:200.25,regular:3000,items:[{month:'2026-10',amount:100.1},{month:'2026-11',amount:100.15}]});
 assert.deepEqual(split(3000,'2026-04',[{month:'2026-04',due:1000},{month:'2026-05',due:1000},{month:'2026-06',due:1000}]),[{month:'2026-04',amount:1000},{month:'2026-05',amount:1000},{month:'2026-06',amount:1000}]);
});
test('partial penalty payment never counts cash as regular principal',()=>{
 assert.deepEqual(lateParts(75.37,{due:200,months:[{month:'2026-10',late_due:100},{month:'2026-11',late_due:100}]}),{late:75.37,regular:0,items:[{month:'2026-10',amount:75.37}]});
 assert.deepEqual(lateParts(500,null),{late:0,regular:500,items:[]});
});
test('staff batch prefix preserves role and cannot be confused with admin batch',()=>{
 const a=batchPrefix('same-key'),b=batchPrefix('same-key',true);
 assert.notEqual(a,b);assert.equal(groupPrefix(a+'abc:0'),a);assert.equal(groupPrefix(b+'abc:0'),b);assert.equal(groupPrefix('staff:legacy'),null);
});
test('View Report selected month first, then oldest unpaid and future months only last',()=>{
 const schedule=['04','05','06','07','08','09','10','11','12','01','02','03'].map((m,i)=>({month:(i<9?'2026-':'2027-')+m,due:2500}));
 assert.deepEqual(split(10000,'2026-12',schedule,true),[{month:'2026-12',amount:2500},{month:'2026-04',amount:2500},{month:'2026-05',amount:2500},{month:'2026-06',amount:2500}]);
 assert.deepEqual(split(2500,'2026-12',schedule,true),[{month:'2026-12',amount:2500}]);
 assert.deepEqual(split(10000,'2026-12',schedule),[{month:'2026-12',amount:2500},{month:'2027-01',amount:2500},{month:'2027-02',amount:2500},{month:'2027-03',amount:2500}]);
 assert.equal(split(30001.01,'2026-12',schedule,true).reduce((n,p)=>n+Math.round(p.amount*100),0),3000101);
});
