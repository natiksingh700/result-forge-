'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict');
const {canonicalReceipt,collectBackupReceiptConflicts,reconcileBackupReceipt}=require('../backup-receipts');
const row={student_id:'1',academic_year:'2026-2027',payment_date:'2026-04-01',payment_time:'00:00',amount:'100.00',payment_mode:'Cash',transaction_id:null,remarks:null,voucher_data:null,receipt_no:'RF-TEST',student_snapshot:{name:'Name',class:'5TH',admission:null}};
test('receipt reconciliation compares financial and historical details, not storage or casing artifacts',()=>{
 const reimported={...row,academic_year:'2026-27',amount:100,id:5,receipt_no:'rf-test',request_key:'other',archive_id:'another',created_at:'2026-04-02',remarks:'',student_snapshot:{class:'5TH',name:'Name',admission:''}};
 assert.deepEqual(canonicalReceipt('school',row),canonicalReceipt('school',reimported));
 for(const change of [{amount:'101.00'},{academic_year:'2025-2026'},{student_id:'2'},{payment_mode:'UPI'},{student_snapshot:{name:'New',class:'6TH'}}]){
  assert.notDeepEqual(canonicalReceipt('school',row),canonicalReceipt('school',{...reimported,...change}));
 }
 assert.notDeepEqual(canonicalReceipt('transport',{...row,student_snapshot:{route:'North'}}),canonicalReceipt('transport',{...row,student_snapshot:{route:'South'}}));
});
test('signed archive ambiguities are detected across case and all fee types',async()=>{
 const conflicts=collectBackupReceiptConflicts({fee_ledger_payments:[row],extra_fee_payments:[{receipt_no:'rf-test'},{receipt_no:'EF-2'}],transport_ledger_payments:[{receipt_no:'EF-2'}]});
 assert.deepEqual(conflicts,new Set(['rf-test','ef-2']));
 const match=await reconcileBackupReceipt({query(){throw Error('must not query existing rows for ambiguous backup')}},'sample','fee_ledger_payments',row,conflicts);
 assert.match(match.conflict,/multiple rows share receipt number in backup/);
});
