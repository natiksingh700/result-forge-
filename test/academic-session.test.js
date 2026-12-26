'use strict';
const assert=require('node:assert/strict'),{test}=require('node:test'),academic=require('../academic-session');
test('India April boundary, nursery progression, sections and final class',()=>{
 assert.equal(academic.yearForDate(new Date('2027-03-31T18:29:59Z')),2026);
 assert.equal(academic.yearForDate(new Date('2027-03-31T18:30:00Z')),2027);
 assert.equal(academic.nextClass('PG').classSection,'LKG');
 assert.equal(academic.nextClass('Nursery').classSection,'UKG');
 assert.equal(academic.nextClass('UKG').classSection,'1ST');
 assert.equal(academic.nextClass('IV-A').classSection,'5TH A');
 assert.equal(academic.nextClass('10TH').completed,true);
 assert.equal(academic.nextClass('10TH','12TH').classSection,'11TH');
 assert.equal(academic.nextClass('12TH','12TH').completed,true);
 assert.equal(academic.nextClass('Special').review,true);
});
test('admission fees only apply to new enrollment; historical results retained',()=>{
 const settings={fees:{LKG:12000},admissionFees:{LKG:3500}};
 assert.deepEqual(academic.feeFor('NUR',{},settings,false),{base:12000,admission:0,discount:0});
 assert.deepEqual(academic.feeFor('NUR',{},settings,true),{base:12000,admission:3500,discount:0});
 const migrated=academic.rolloverResult({feeAmount:1000,feePaid:500,feeDiscount:100,admitCardNo:'1',subjectsData:'English: 50',examName:'Final',sessionYear:'2026-27'},'PG',2026);
 assert.equal(migrated.feeAmount,undefined);assert.equal(migrated.subjectsData,undefined);assert.equal(migrated.admitCardNo,'1');assert.equal(Object.values(migrated.savedResults)[0].classSection,'PG');
});
test('optional actual admission dates use the India academic session, not row creation date',()=>{
 const school=require('../school-data'),today=school.todayInIndia(),year=Number(school.currentAcademicYear().slice(0,4));
 assert.equal(academic.admissionDate(undefined,year),null);
 assert.equal(academic.admissionDate('',year),null);
 assert.equal(academic.admissionDate(today,year),today);
 assert.throws(()=>academic.admissionDate('2099-04-01',year),/future/);
 assert.throws(()=>academic.admissionDate('2025-02-30'),/valid/);
 assert.throws(()=>academic.admissionDate((year-1)+'-04-01',year),/session/);
 assert.equal(academic.admissionDate((year-1)+'-04-01'),(year-1)+'-04-01');
});
