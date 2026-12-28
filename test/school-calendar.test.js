'use strict';
const assert=require('node:assert/strict'),{test}=require('node:test'),calendar=require('../school-calendar'),academic=require('../academic-session'),billing=require('../transport-billing'),school=require('../school-data');
test('academic start month uses India calendar; all server calculations share per-school context',async()=>{
 await Promise.all([calendar.run(10,async()=>{
  await new Promise(r=>setTimeout(r,5));
  assert.equal(academic.yearForDate(new Date('2026-09-30T18:29:59Z')),2025);
  assert.equal(academic.yearForDate(new Date('2026-09-30T18:30:00Z')),2026);
  assert.equal(school.academicYearForDate('2026-09-30'),'2025-2026');
  assert.deepEqual(billing.sessionMonths(2026),['2026-10','2026-11','2026-12','2027-01','2027-02','2027-03','2027-04','2027-05','2027-06','2027-07','2027-08','2027-09']);
  assert.equal(calendar.endDate(2026),'2027-09-30');
 }),calendar.run(1,async()=>{
  assert.equal(calendar.startDate(2026),'2026-01-01');
  assert.equal(calendar.endDate(2026),'2026-12-31');
  assert.equal(school.academicYearForDate('2026-02-01'),'2026-2027');
 })]);
 assert.equal(calendar.startDate(2026),'2026-04-01');
});
