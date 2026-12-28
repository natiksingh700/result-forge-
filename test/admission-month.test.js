'use strict';
const assert=require('node:assert/strict'),{test}=require('node:test'),academic=require('../academic-session');
test('admission month-only stores a lower bound, preserving an unchanged exact day',()=>{
 assert.deepEqual(academic.admissionInput('2026-07','month'),{date:'2026-07-01',precision:'month'});
 assert.deepEqual(academic.admissionInput('2026-07-01','month',{admissionDate:'2026-07-19',admissionDatePrecision:'day'}),{date:'2026-07-19',precision:'day'});
 assert.deepEqual(academic.admissionInput('2026-07-01',undefined,{admissionDate:'2026-07-01',admissionDatePrecision:'month'}),{date:'2026-07-01',precision:'month'});
 assert.deepEqual(academic.admissionInput('2026-07-20','day',{admissionDate:'2026-07-01',admissionDatePrecision:'month'}),{date:'2026-07-20',precision:'day'});
 assert.throws(()=>academic.admissionInput('2026-13','month'),/valid admission month/);
 assert.throws(()=>academic.admissionInput('2026-07-18','month'),/valid admission month/);
 assert.throws(()=>academic.admissionInput('2026-07','day'),/exact admission date/);
});
