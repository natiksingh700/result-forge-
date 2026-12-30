'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict');
const {distance,validateConfig,validateSetup,accuracyLimit,checkLocation,challenges}=require('../staff-attendance-location');
test('on-campus check fails closed and uses uncertainty conservatively',()=>{
 const now=1760000000000,c=validateConfig({latitude:27.17,longitude:78.03,radius:100}),p={latitude:c.latitude,longitude:c.longitude,accuracy:10,timestamp:now};
 assert.equal(accuracyLimit(c),50);assert.equal(accuracyLimit({...c,radius:25}),12.5);assert.throws(()=>checkLocation({...c,radius:25},{...p,accuracy:13},now),/12.5 m or better/);
 assert.equal(distance(c,c),0);assert(checkLocation(c,p,now));
 for(const n of [null,{}, {latitude:90.1,longitude:0,radius:100},{latitude:0,longitude:0,radius:24},{latitude:0,longitude:0,radius:501},{latitude:0,longitude:0,radius:'100'}])assert.throws(()=>validateConfig(n));
 assert.throws(()=>checkLocation(null,p,now),/not configured/);
 assert.throws(()=>validateSetup({latitude:27.34,longitude:27.34,radius:100}),/identical/);assert.throws(()=>checkLocation({latitude:27.34,longitude:27.34,radius:100},p,now),/needs correction/);assert.deepEqual(validateSetup(c),c);
 assert.throws(()=>checkLocation(c,{...p,timestamp:now-61000},now),/fresh/);
 assert.throws(()=>checkLocation(c,{...p,accuracy:51},now),/accuracy/);
 assert.throws(()=>checkLocation(c,{...p,latitude:c.latitude+.00085},now),/outside/);
 assert.throws(()=>checkLocation(c,{...p,latitude:0},now),/outside/);
 assert(checkLocation(c,{...p,latitude:c.latitude+.0004},now));
});
test('attendance challenge is session, school, role and phase-bound and short lived',()=>{
 const now=1760000000000,m=challenges('dummy-test-key'),ctx=['school-a','staff-a','session-a','entry',{radius:100}],token=m.issue(ctx,now);
 assert(m.verify(token,ctx,now+1000));assert.throws(()=>m.verify(token,[...ctx.slice(0,3),'departure',ctx[4]],now),/expired/);
 assert.throws(()=>m.verify(token,['school-b',...ctx.slice(1)],now),/expired/);
 assert.throws(()=>m.verify(token,['school-a','staff-a','another-session',...ctx.slice(3)],now),/expired/);
 assert.throws(()=>m.verify(token,ctx,now+120001),/expired/);
});
