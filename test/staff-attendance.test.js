const {test}=require('node:test');const assert=require('node:assert/strict');const {vector,similarity,cipherFor,validDate,today}=require('../staff-attendance-api');
test('attendance embedding validation and conservative comparison',()=>{const a=Array(128).fill(1);assert.equal(similarity(a,a),1);assert.equal(similarity(a,Array(128).fill(-10)),0);assert.equal(similarity(a,[1]),0);assert.throws(()=>vector(Array(128).fill(0)));assert.throws(()=>vector([1]));assert.throws(()=>vector(Array(128).fill(Infinity)));assert.equal(vector(a),a);});
test('biometric enrollment encrypted and bound to school and staff',()=>{const c=cipherFor('test-secret'),payload={photo:'fake-image',embedding:[1,2,3]};const sealed=c.seal(payload,'school:staff');assert(!sealed.includes('fake-image'));assert.deepEqual(c.open(sealed,'school:staff'),payload);assert.throws(()=>c.open(sealed,'other:staff'));assert.throws(()=>cipherFor('other').open(sealed,'school:staff'));assert.notEqual(sealed,c.seal(payload,'school:staff'));});
test('attendance dates are actual calendar dates in India',()=>{assert(validDate(today()));assert(validDate('2024-02-29'));assert(!validDate('2025-02-29'));assert(!validDate('2026-13-01'));});
test('enrollment requires a valid image, template, and staff consent',()=>{const {enrollment}=require('../staff-attendance-api'),jpeg=require('jpeg-js'),base={model:'human-3.3.6-faceres',consent:true,embedding:Array(1024).fill(.5)},photo='data:image/jpeg;base64,'+jpeg.encode({width:100,height:100,data:Buffer.alloc(100*100*4,220)},80).data.toString('base64');assert.throws(()=>enrollment(base));assert.throws(()=>enrollment({...base,photo:'data:image/jpeg;base64,/9j/2Q=='}));assert.throws(()=>enrollment({...base,photo,consent:false}));assert(enrollment({...base,photo}).photo.startsWith('data:image/jpeg;base64,'));});
test('two consistent medium-confidence frames can match without relaxing a single frame',()=>{const {matchFrames,scanFrames,similarity}=require('../staff-attendance-api');const ref=Array(1024).fill(1),a=Array(1024).fill(1.27),b=Array(1024).fill(1.28),wrong=Array(1024).fill(8);assert(similarity(ref,a)>=.55&&similarity(ref,a)<.65);assert(!matchFrames(ref,[a]));assert(matchFrames(ref,[a,b]));assert(!matchFrames(ref,[a,wrong]));assert(!matchFrames(ref,[wrong,wrong]));assert(!matchFrames(ref,[a,Array(1024).fill(.73)]));const body={model:'human-3.3.6-faceres',frames:[{embedding:a,real:.95,live:.95},{embedding:b,real:.95,live:.95}]};assert.equal(scanFrames(body).length,2);assert.throws(()=>scanFrames({...body,frames:[body.frames[0]]}));assert.throws(()=>scanFrames({...body,frames:[body.frames[0],{...body.frames[1],live:.4}]}));});
test('self attendance accepts two positive moderate live checks without weakening assigned identity matching or admin single-frame policy',()=>{
 const {matchFrames,scanFrames}=require('../staff-attendance-api'),ref=Array(1024).fill(.5),wrong=Array(1024).fill(40);
 const f=embedding=>({embedding,real:.52,live:.57}),body={model:'human-3.3.6-faceres',frames:[f(ref),f(ref)]};
 assert(matchFrames(ref,scanFrames(body,{selfAttendance:true})));
 assert.throws(()=>scanFrames(body),/inconclusive/);
 assert(!matchFrames(ref,scanFrames({...body,frames:[f(wrong),f(wrong)]},{selfAttendance:true})));
 assert.throws(()=>scanFrames({...body,frames:[f(ref),{...f(ref),live:.49}]},{selfAttendance:true}),/inconclusive/);
 assert.throws(()=>scanFrames({...body,frames:[f(ref),{...f(ref),real:undefined}]},{selfAttendance:true}),/inconclusive/);
 assert.throws(()=>scanFrames({...body,frames:[f(ref)]},{selfAttendance:true}),/two live/);
 assert.throws(()=>scanFrames({model:body.model,...f(ref)},{selfAttendance:true}),/two live/);
});
test('self attendance accepts one 0.50 reference match only with a consistent second live capture',()=>{
 const {matchFrames,matchSelfFrames,similarity}=require('../staff-attendance-api'),ref=Array(1024).fill(.5);
 const a=Array(1024).fill(.80),b=Array(1024).fill(.805),c=Array(1024).fill(.81),wrong=Array(1024).fill(40),below=Array(1024).fill(.82);
 assert(similarity(ref,a)>=.53&&similarity(ref,a)<.55);
 assert(similarity(ref,c)>=.50&&similarity(ref,c)<.53);
 assert(!matchFrames(ref,[a,b,c]));assert(matchSelfFrames(ref,[a,b,c]));
 assert(matchSelfFrames(ref,[b,c]));assert(matchSelfFrames(ref,[a,b,wrong]));
 assert(similarity(ref,below)<.50);assert(matchSelfFrames(ref,[c,below]));assert(matchSelfFrames(ref,[below,c]));assert(!matchSelfFrames(ref,[below,below,below]));
 assert(!matchSelfFrames(ref,[ref]));assert(!matchSelfFrames(ref,[ref,wrong]));
 assert(!matchSelfFrames(ref,[wrong,wrong,wrong,wrong]));
 assert(!matchSelfFrames(ref,[a,Array(1024).fill(.19)]),'inconsistent two views must not pass');
 assert(matchSelfFrames(ref,[wrong,wrong,ref,ref]),'later two good frames can rescue failed early frames');
});

test('mirrored live alternatives can rescue a reference without counting as additional captures',()=>{
 const {matchSelfFrames,scanFrames,scanAlternates}=require('../staff-attendance-api');
 const ref=Array(1024).fill(.5),noMatch=Array(1024).fill(.83),match=Array(1024).fill(.81),wrong=Array(1024).fill(40);
 const f=(embedding,alternate)=>({embedding,real:.52,live:.57,...(alternate?{alternate:{embedding:alternate,real:.52,live:.57}}:{})});
 const body={model:'human-3.3.6-faceres',frames:[f(noMatch,match),f(noMatch,noMatch)]};
 const frames=scanFrames(body,{selfAttendance:true}),alts=scanAlternates(body,frames,{selfAttendance:true});
 assert(!matchSelfFrames(ref,frames));assert(matchSelfFrames(ref,frames,alts));
 assert(!matchSelfFrames(ref,[wrong],[match]),'two alternatives of one image are not two live captures');
 assert(!matchSelfFrames(ref,[wrong,wrong],[match,wrong]),'different face must not pass');
 assert(!matchSelfFrames(ref,[noMatch,noMatch],[noMatch,noMatch]),'no reference match must not pass');
 assert.deepEqual(scanAlternates(null,frames),[],'admin cannot use alternate templates');
 assert.throws(()=>scanAlternates({frames:[{alternate:{embedding:match,real:.49,live:.57}},{ }]},frames,{selfAttendance:true}),/live verification/);
 assert.throws(()=>scanAlternates({frames:[{alternate:{embedding:Array(128).fill(1),real:.52,live:.57}},{ }]},frames,{selfAttendance:true}),/incompatible/);
});
