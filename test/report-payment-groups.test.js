'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict');
const {groupPayments}=require('../report-payment-groups');
const key='monthly:'+ 'a'.repeat(32)+':'+ 'b'.repeat(32)+':';
const row=(i,amount,month,extra={})=>({source:'fee',id:String(i),studentId:'student',year:'2026-2027',date:'2026-12-29',time:'10:00',mode:'UPI',reference:'',purpose:'School fee',receipt:'RF-'+i,amount:String(amount),notes:'',requestKey:key+i,billingMonth:month,batch:{total:10000},...extra});
test('one real payment, ten independent monthly receipts; no extra cash or heuristic merge',()=>{
 const rows=Array.from({length:10},(_,i)=>row(i,1000,'2026-'+String(i+1).padStart(2,'0')));
 const result=groupPayments([...rows,row(99,500,'2026-12',{requestKey:'unrelated'}),row(100,500,'2026-12',{requestKey:'another'})]);
 assert.equal(result.length,3);
 assert.equal(Number(result[0].amount),10000);assert.equal(result[0].receiptNumbers.length,10);
 assert.equal(result[0].allocations.length,10);assert.equal(result.reduce((n,r)=>n+Number(r.amount),0),11000);
 assert.equal(result[0].requestKey,undefined);assert.equal(result[0].batch,undefined);
});
test('late fee is contained in original payment, correction and cancellation never inflate cash',()=>{
 const paid=[row(0,200,null,{purpose:'Late fee',batch:{total:1000,lateMonths:[{month:'2026-11',amount:200}]}}),row(1,800,'2026-12',{batch:{total:1000}})];
 let result=groupPayments(paid);
 assert.equal(result.length,1);assert.equal(Number(result[0].amount),1000);assert.equal(result[0].purpose,'School fee');
 assert.deepEqual(result[0].allocations.map(p=>[p.month,p.amount,p.component]),[['2026-11',200,'late_fee'],['2026-12',800,'regular']]);
 result=groupPayments(paid.slice(1));assert.equal(Number(result[0].amount),800);assert.equal(result[0].originalPaymentAmount,1000);
 result=groupPayments([paid[0],{...paid[1],mode:'Cash'}]);assert.equal(result.length,2);assert.equal(result.reduce((n,r)=>n+Number(r.amount),0),1000);
 assert.equal(groupPayments([paid[0],{...paid[1],studentId:'other'}]).length,2);
 assert.equal(groupPayments([paid[0],{...paid[1],purpose:'Transportation fee'}]).length,2);
});
test('transport report preserves all historical receipt routes without changing cash groups',()=>{
 const make=(i,route)=>row(i,500,'2026-12',{purpose:'Transportation fee',routeAtPayment:route});
 const result=groupPayments([make(1,'North'),make(2,'North'),make(3,'South'),make(4,null)]);
 assert.equal(result.length,1);assert.equal(Number(result[0].amount),2000);
 assert.deepEqual(result[0].transportRoutes,['North','South','']);assert.equal(result[0].receiptNumbers.length,4);
 assert.equal(groupPayments([row(0,500,'2026-12',{routeAtPayment:'North'})])[0].transportRoutes,undefined);
});
