'use strict';
const {identity}=require('./payment-history');
const {cents}=require('./fee-accounts');
const tables={school:'fee_ledger_payments',transport:'transport_ledger_payments',exam:'extra_fee_payments',material:'extra_fee_payments',uniform:'extra_fee_payments'};
const modes=['Cash','UPI','PhonePe','Google Pay','Paytm','Bank Transfer','Cheque','Card','Other'];
const fail=(message,status=400)=>Object.assign(new Error(message),{status});
const changed=()=>fail('This payment changed or was removed. Refresh Daily Reports & Entry and open the entry again.',409);
function install(route,audit){
 route('put','money-report/fee-mode',async(c,email,b,req)=>{
  const {kind,studentId:sid,year,mode,previousMode,receipts,amount}=b;
  if(!Object.hasOwn(tables,kind)||typeof sid!=='string'||!sid||sid.length>160||typeof year!=='string'||!require('./school-data').yearOK(year)||!modes.includes(mode)||typeof previousMode!=='string'||!Array.isArray(receipts)||!receipts.length||receipts.length>24||receipts.some(r=>!r||typeof r.receipt!=='string'||!r.receipt||r.receipt.length>160||!Number.isSafeInteger(r.version)||r.version<0)||new Set(receipts.map(r=>r.receipt)).size!==receipts.length||!require('./school-data').money(amount)||cents(amount)<=0)throw fail('Choose a valid original payment and payment mode.');
  await require('./platform-control').assertUnlocked(c,email,'accounting',kind==='school'?'regular_fee':kind+'_fee');
  const table=tables[kind],extra=table==='extra_fee_payments';
  const args=[email,sid,year],where='user_email=$1 AND student_id=$2 AND academic_year=$3'+(extra?' AND fee_type=$4':'');
  if(extra)args.push(kind);
  const rows=(await c.query(`SELECT id,receipt_no,payment_date::text,payment_time,academic_year,amount,payment_mode,request_key,transaction_id,student_snapshot,COALESCE(jsonb_array_length(receipt_versions),0) AS version FROM ${table} WHERE ${where} ORDER BY id FOR UPDATE`,args)).rows;
  const first=rows.find(p=>p.receipt_no===receipts[0].receipt);
  if(!first||first.payment_mode!==previousMode)throw changed();
  const members=extra?[first]:rows.filter(p=>identity(p)===identity(first)&&p.payment_mode===first.payment_mode&&(p.transaction_id||'')===(first.transaction_id||''));
  const revisions=new Map(receipts.map(r=>[r.receipt,r.version]));
  if(members.length!==receipts.length||members.some(p=>revisions.get(p.receipt_no)!==p.version)||members.reduce((n,p)=>n+cents(p.amount),0)!==cents(amount))throw changed();
  if(previousMode===mode)return {success:true,unchanged:true};
  await c.query("SELECT set_config('app.rf_receipt_reason',$1,true),set_config('app.rf_receipt_actor',$2,true)",['Payment mode corrected in Daily Reports & Entry',email]);
  const entity={school:'fee_payment',transport:'transport_payment',exam:'exam_payment',material:'material_payment',uniform:'uniform_payment'}[kind];
  for(const p of members){
   // Same original receipt identity, amount, dates, allocation and voucher;
   // the receipt version and history triggers capture just the corrected mode.
   const a=[...args,p.id,mode];
   const updated=await c.query(`UPDATE ${table} SET payment_mode=$${a.length} WHERE ${where} AND id=$${a.length-1} RETURNING id`,a);
   if(updated.rowCount!==1)throw changed();
   await audit(req,{category:'fee',action:'edited',entityType:entity,entityId:String(p.id),studentId:sid,studentName:p.student_snapshot?.name,classSection:p.student_snapshot?.class,summary:'Receipt mode changed · '+p.receipt_no+' · '+previousMode+' → '+mode,beforeData:{payment_mode:previousMode,academic_year:year,receipt_no:p.receipt_no},afterData:{payment_mode:mode,academic_year:year,receipt_no:p.receipt_no}},c);
  }
  return {success:true,receiptCount:members.length,mode};
 });
}
module.exports={install};
