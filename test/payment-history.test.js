'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),{groups,importedAllocations}=require('../payment-history'),{views}=require('../receipt-allocations'),billing=require('../transport-billing');
test('one exact server payment fingerprint, including late fee; unrelated identical timestamps stay separate',()=>{
 const prefix='monthly:'+'a'.repeat(32)+':'+'b'.repeat(32),base={academic_year:'2026-2027',payment_date:'2026-12-28',payment_time:'00:00',payment_mode:'Cash'};
 const rows=[{...base,id:1,amount:1000,billing_month:'2026-04',receipt_no:'R1',request_key:prefix+':0'},{...base,id:2,amount:200,payment_component:'late_fee',receipt_no:'R2',request_key:prefix+':1',original_batch:{total:1200,lateMonths:[{month:'2026-04',amount:100},{month:'2026-05',amount:100}]}},{...base,id:3,amount:1000,receipt_no:'R3'}];
 const result=groups(rows,[]);assert.deepEqual(result.map(g=>g.amount),[1200,1000]);assert.deepEqual(result[0].allocations.map(a=>[a.month,a.amount,a.component]),[['2026-04',1000,'regular'],['2026-04',100,'late_fee'],['2026-05',100,'late_fee']]);
});
test('explicit moved legacy portion stays in selected month and never changes original cash',()=>{
 const months=billing.sessionMonths(2026),plan=months.map(month=>({month,configured:true,net:1000})),receipt={id:1,payment_date:'2026-12-28',amount:3000,receipt_no:'RF-X',manual_allocations:[{month:months[1],amount:1000},{month:months[2],amount:1000},{month:months[10],amount:1000}]};
 const result=views(2026,plan,[receipt]);assert.deepEqual(result.map(r=>[r.allocated_month,r.amount]),[[months[1],1000],[months[2],1000],[months[10],1000]]);
 assert.equal(receipt.amount,3000);assert.deepEqual(importedAllocations({manualAllocations:JSON.stringify(receipt.manual_allocations)},'2026-2027',3000),receipt.manual_allocations);
 assert.throws(()=>importedAllocations({manualAllocations:receipt.manual_allocations},'2026-2027',3001),/match the original/);
});
