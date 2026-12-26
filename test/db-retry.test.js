'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const retry=require('../db-retry');
const fail=code=>Object.assign(new Error(code),{code});
test('deployment recovers after a deadlock and temporary lock timeout',async()=>{
    let calls=0;const delays=[];
    const result=await retry(async()=>{calls++;if(calls===1)throw fail('40P01');if(calls===2)throw fail('55P03');return 'ready';},{wait:async ms=>delays.push(ms),log:()=>{}});
    assert.equal(result,'ready');assert.equal(calls,3);assert.deepEqual(delays,[750,1500]);
});
test('permanent schema errors fail clearly; retries have a finite cap',async()=>{
    let calls=0;
    await assert.rejects(retry(async()=>{calls++;throw fail('42P01');},{wait:async()=>{},log:()=>{}}),{code:'42P01'});
    assert.equal(calls,1);
    calls=0;
    await assert.rejects(retry(async()=>{calls++;throw fail('40P01');},{attempts:3,wait:async()=>{},log:()=>{}}),{code:'40P01'});
    assert.equal(calls,3);
});
