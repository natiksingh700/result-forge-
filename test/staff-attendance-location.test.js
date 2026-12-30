'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict');
const {distance,validateConfig,validateSetup,accuracyLimit,checkLocation,checkReviewLocation,challenges}=require('../staff-attendance-location');
test('on-campus check fails closed and uses uncertainty conservatively',()=>{
 const now=1760000000000,c=validateConfig({latitude:27.17,longitude:78.03,radius:100}),p={latitude:c.latitude,longitude:c.longitude,accuracy:10,timestamp:now};
 assert.equal(accuracyLimit(c),100);assert.equal(accuracyLimit({...c,radius:25}),25);assert.throws(()=>checkLocation({...c,radius:25},{...p,accuracy:26},now),/25 m/);
 assert.equal(distance(c,c),0);assert(checkLocation(c,p,now));
 for(const n of [null,{}, {latitude:90.1,longitude:0,radius:100},{latitude:0,longitude:0,radius:24},{latitude:0,longitude:0,radius:501},{latitude:0,longitude:0,radius:'100'}])assert.throws(()=>validateConfig(n));
 assert.throws(()=>checkLocation(null,p,now),/not configured/);
 assert.throws(()=>validateSetup({latitude:27.34,longitude:27.34,radius:100}),/identical/);assert.throws(()=>checkLocation({latitude:27.34,longitude:27.34,radius:100},p,now),/needs correction/);assert.deepEqual(validateSetup(c),c);
 assert.throws(()=>checkLocation(c,{...p,timestamp:now-61000},now),/fresh/);
 assert.throws(()=>checkLocation(c,{...p,accuracy:101},now),/accuracy/);assert(checkLocation(c,{...p,accuracy:70},now));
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

test('adaptive campus radius permits the 185 m reading only when its entire estimate fits, otherwise review',()=>{
 const now=1760000000000,c={latitude:27.34053,longitude:77.720407,radius:200},p={latitude:c.latitude,longitude:c.longitude,accuracy:185,timestamp:now};
 assert(checkLocation(c,p,now));
 assert(checkLocation(c,{...p,latitude:c.latitude+.00010},now));
 assert.throws(()=>checkReviewLocation(c,p,now),/Mark attendance normally/);
 const near={...p,latitude:c.latitude+.0002};
 assert.throws(()=>checkLocation(c,near,now),/outside or near/);
 assert(checkReviewLocation(c,near,now));
 assert.throws(()=>checkLocation({...c,radius:100},p,now),/accuracy/);
 assert(checkReviewLocation({...c,radius:100},p,now));
 assert.throws(()=>checkReviewLocation(c,{...p,latitude:c.latitude+.004},now),/clearly outside/);
 assert.throws(()=>checkLocation(c,{...p,timestamp:now-61000},now),/fresh/);
});
test('explicit school flexible mode accepts only in-radius estimated point and bounded real accuracy',()=>{
 const now=1760000000000,c={latitude:27.340277,longitude:77.736891,radius:200},flex={...c,verificationMode:'flexible'};
 const p={latitude:c.latitude+.00176,longitude:c.longitude,accuracy:200,timestamp:now};
 assert(Math.round(distance(c,p))===196);
 assert.throws(()=>checkLocation(c,p,now),/outside or near/);
 assert(checkLocation(flex,p,now));
 assert.throws(()=>checkReviewLocation(flex,p,now),/Mark attendance normally/);
 assert.throws(()=>checkLocation(flex,{...p,accuracy:201},now),/accuracy/);
 assert.throws(()=>checkLocation(flex,{...p,latitude:c.latitude+.00181,accuracy:10},now),/outside/);
 assert.throws(()=>checkLocation(flex,{...p,latitude:c.latitude+.02},now),/outside/);
 assert.throws(()=>checkLocation(flex,{...p,timestamp:now-61000},now),/fresh/);
 assert.deepEqual(validateSetup({...c,verificationMode:'strict'}),c);
 assert.deepEqual(validateSetup(flex),flex);
 assert.throws(()=>validateSetup({...c,verificationMode:'auto'}),/Strict or Flexible/);
});
test('flexible accuracy allowance is separate from the physical campus boundary',()=>{
 const now=1760000000000,c={latitude:27.340277,longitude:77.736891,radius:200,verificationMode:'flexible'};
 const p={latitude:c.latitude+.00176,longitude:c.longitude,accuracy:225,timestamp:now};
 assert.throws(()=>checkLocation(c,p,now),/accuracy limit is 200 m/);
 const allowed=validateSetup({...c,maxAccuracy:300});
 assert.equal(accuracyLimit(allowed),300);assert(checkLocation(allowed,p,now));
 assert.throws(()=>checkLocation(allowed,{...p,latitude:c.latitude+.00181},now),/outside or near/);
 assert.throws(()=>checkLocation(allowed,{...p,accuracy:301},now),/accuracy limit is 300 m/);
 assert.throws(()=>checkLocation(allowed,{...p,timestamp:now-61000},now),/fresh/);
 assert.throws(()=>checkReviewLocation(allowed,p,now),/Mark attendance normally/);
 assert(checkReviewLocation(allowed,{...p,accuracy:301},now));
 assert.throws(()=>checkReviewLocation(allowed,{...p,latitude:c.latitude+.01},now),/clearly outside/);
 assert.equal(accuracyLimit(validateSetup({...allowed,verificationMode:'strict'})),200);
 assert.equal(validateSetup({...allowed,maxAccuracy:null}).maxAccuracy,undefined);
 for(const bad of [24,501,'300',300.5])assert.throws(()=>validateSetup({...c,maxAccuracy:bad}),/accuracy limit/);
});
