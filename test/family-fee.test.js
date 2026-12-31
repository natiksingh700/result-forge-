'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict'),f=require('../family-fee');
test('family cash divides equally in paise without creating cash',()=>{assert.deepEqual(f.split(1200000,6),Array(6).fill(200000));assert.deepEqual(f.split(100001,2),[50001,50000]);assert.deepEqual(f.split(100,7),[15,15,14,14,14,14,14]);assert.throws(()=>f.split(100,0));});
test('annual family fee and independent monthly family fee have exact session totals',()=>{assert.equal(f.planTotal('annual',60000),6000000);assert.equal(f.planTotal('monthly',60000),6000000);});
