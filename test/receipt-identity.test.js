'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict');
const {assertFeeType,importedReceiptNumber}=require('../receipt-identity');
test('all recognised receipt prefixes and both fee type aliases are case-insensitive',()=>{
 for(const [prefix,type] of [['RF','school'],['LEG','school'],['TF','transport'],['UF','uniform'],['EF','exam'],['MF','material']]){
  const id=prefix.toLowerCase()+'-2026-AbC';
  assert.equal(importedReceiptNumber({receiptNo:id,receipt_no:id.toUpperCase(),feeType:type.toUpperCase()},type),id);
  for(const other of ['school','transport','uniform','exam','material'].filter(x=>x!==type))
   assert.throws(()=>importedReceiptNumber({receiptNo:id},other),{status:400});
  assert.throws(()=>assertFeeType({feeType:type,fee_type:'invalid'},type),{status:400});
 }
 assert.throws(()=>importedReceiptNumber({receiptNo:'another',receipt_no:'RF-1'},'school'),{status:400});
 assert.equal(importedReceiptNumber({receiptNo:' Legacy-X '},'uniform'),'Legacy-X');
});
