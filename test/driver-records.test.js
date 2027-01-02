'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict'),{monthFor,salarySummary}=require('../driver-records');
test('driver record month is bounded and cannot select another identity',()=>{
 assert.equal(monthFor({},'2027-01-02'),'2027-01');
 assert.equal(monthFor({month:'2026-12'},'2027-01-02'),'2026-12');
 for(const q of [{staffId:'someone'},{month:['2026-12']},{month:'2027-02'},{month:'2026-13'}])assert.throws(()=>monthFor(q,'2027-01-02'));
});
test('driver salary mirrors monthly carry-forward and net paid including advances and refunds, no balance',()=>{
 const settings=[{period:'2026-10',amount:12000},{period:'2027-01',amount:14000}];
 const entries=[{pay_kind:'salary',amount:2000.25},{pay_kind:'advance',amount:1000},{pay_kind:'refund',amount:100.25},{pay_kind:'advance-refund',amount:50},{pay_kind:'',amount:500,date:'2026-12-01',direction:'out'}];
 assert.deepEqual(salarySummary(settings,entries,'2026-12'),{month:'2026-12',totalSalary:12000,salaryReceived:2850,salaryType:'monthly'});
});
test('datewise wage uses configured work dates, not expense category or recurring monthly amount',()=>{
 const settings=[{period:'2026-10',amount:12000},{period:'2026-12-10',amount:400},{period:'2026-12-11',amount:600}];
 const entries=[{pay_kind:'',direction:'out',date:'2026-12-10',amount:100},{pay_kind:'',direction:'out',date:'2026-12-11',amount:300,salary_excluded:true},{pay_kind:'',direction:'out',date:'2026-12-12',amount:700},{pay_kind:'salary',amount:200}];
 assert.deepEqual(salarySummary(settings,entries,'2026-12'),{month:'2026-12',totalSalary:1000,salaryReceived:300,salaryType:'datewise'});
 assert.equal(salarySummary(settings,[],'2027-01').totalSalary,null);
});
