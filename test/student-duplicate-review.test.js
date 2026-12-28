'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),{groupKey,mergeStudent}=require('../student-merge');
const pupil={id:'a',studentName:'Aman Kumar',classSection:'Class 1 A',fatherName:'Ram Singh',motherName:'Rekha Singh',dob:'',subjects:'[]',resultData:'{}'};
test('duplicates match both parents, normalized class, names and section, independent of id',()=>{
 assert.equal(groupKey(pupil),groupKey({...pupil,id:'b',studentName:' AMAN   Kumar ',classSection:'1ST A',fatherName:'ram singh'}));
 assert.notEqual(groupKey(pupil),groupKey({...pupil,motherName:'Rekha Rani'}));
 assert.notEqual(groupKey(pupil),groupKey({...pupil,classSection:'1ST B'}));
 assert.equal(groupKey({...pupil,motherName:' '}),null);
});
test('preview retains primary admission number and recognizes metadata conflicts without modifying source objects',()=>{
 const a={...pupil,resultData:JSON.stringify({admitCardNo:'A1',feeAmount:1000})},b={...pupil,id:'b',address:'North',resultData:JSON.stringify({admitCardNo:'A2',feeAmount:2000})};
 const conflicts=[];const p=mergeStudent(a,b,conflicts);
 assert(conflicts.some(c=>c.includes('feeAmount')));assert.equal(JSON.parse(p.resultData).admitCardNo,'A1');assert.equal(p.address,'North');assert.equal(a.address,undefined);
});
