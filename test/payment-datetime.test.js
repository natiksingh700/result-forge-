'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {indiaMinute,assertActualPaymentTime}=require('../payment-datetime');

test('India clock at UTC date boundary; current minute inclusive, later time rejected',()=>{
 const now=new Date('2026-12-26T22:30:50Z');
 assert.equal(indiaMinute(now),'2026-12-27T04:00');
 assert.doesNotThrow(()=>assertActualPaymentTime('2026-12-27','04:00',now));
 assert.doesNotThrow(()=>assertActualPaymentTime('2026-12-26','23:59',now));
 for(const [date,time] of [['2026-12-27','04:01'],['2026-12-27','23:59'],['2026-12-28','00:00']])
   assert.throws(()=>assertActualPaymentTime(date,time,now),{status:400});
});
test('India midnight is 00:00 and not 24:00',()=>{
 const now=new Date('2026-12-26T18:30:00Z');
 assert.equal(indiaMinute(now),'2026-12-27T00:00');
 assert.doesNotThrow(()=>assertActualPaymentTime('2026-12-27','00:00',now));
 assert.throws(()=>assertActualPaymentTime('2026-12-27','00:01',now),{status:400});
});
