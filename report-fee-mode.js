'use strict';
const {identity}=require('./payment-history');
const {cents}=require('./fee-accounts');
const tables={school:'fee_ledger_payments',transport:'transport_ledger_payments',exam:'extra_fee_payments',material:'extra_fee_payments',uniform:'extra_fee_payments'};
const modes=['Cash','UPI','PhonePe','Google Pay','Paytm','Bank Transfer','Cheque','Card','Other'];
const fail=(message,status=400)=>Object.assign(new Error(message),{status});
const changed=()=>fail('This payment changed or was removed. Refresh Daily Reports & Entry and open the entry again.',409);
// Reuse the canonical payment writer for corrections whose amount changes
// allocation. The original receipts are cancelled for correction, not refunded;
// all replacement receipts and the audit record commit or roll back together.
async function correctAmount(c,email,b,req,kind,members,transport,audit){
 const school=require('./school-data'),accounts=require('./fee-accounts'),monthly=require('./monthly-receipts'),sid=b.studentId,year=b.year;
 const amount=cents(b.newAmount),reason=String(b.reason||'').trim(),first=members[0],extra=tables[kind]==='extra_fee_payments';
 if(!school.money(b.newAmount)||amount<=0||!reason||reason.length>500)throw fail('Enter a positive corrected amount and the reason.');
 if(!extra&&members.some(p=>String(p.request_key||'').startsWith('family:')))throw fail('Edit this payment through Family Fee.',409);
 if(!extra&&members.some(p=>String(p.request_key||'').startsWith('combined:')))throw fail('This payment is shared with another fee category. Correct the combined transaction with the school office.',409);
 if(!(await c.query('SELECT 1 FROM students WHERE user_email=$1 AND id=$2 FOR KEY SHARE',[email,sid])).rowCount)throw fail('Student not found or archived. Only mode corrections are available.',409);
 if((await c.query('SELECT 1 FROM rf_session_closures WHERE user_email=$1 AND start_year=$2',[email,Number(year.slice(0,4))])).rowCount)throw fail('Reopen the closed fee session before changing the amount.',409);
 const before={amount:cents(b.amount)/100,mode:b.previousMode,receipts:members.map(p=>({receipt:p.receipt_no,amount:Number(p.amount),id:String(p.id)}))};
 let replacement;
 if(extra){
  // A linked material/uniform purchase is not a second sale. Only change
  // the cash payment, preserving item, quantity, purchase link and receipt.
  const issueId=first.supply_issue_id||(/^supply-issue:([a-f0-9-]{36})$/i.exec(first.request_key||'')?.[1]);
  if(issueId){
   const issue=(await c.query('SELECT amount FROM school_supply_issues WHERE user_email=$1 AND id=$2 AND student_id=$3 AND academic_year=$4 AND fee_type=$5 AND voided_at IS NULL FOR UPDATE',[email,issueId,sid,year,kind])).rows[0];
   if(!issue)throw fail('The linked purchase is no longer active. Review it before changing the payment.',409);
   const other=(await c.query("SELECT COALESCE(sum(amount),0) AS paid FROM extra_fee_payments WHERE user_email=$1 AND student_id=$2 AND academic_year=$3 AND fee_type=$4 AND id<>$5 AND (supply_issue_id=$6 OR (supply_issue_id IS NULL AND request_key='supply-issue:'||$6::text))",[email,sid,year,kind,first.id,issueId])).rows[0];
   if(cents(other.paid)+amount>cents(issue.amount))throw fail('Corrected amount exceeds the unpaid purchase amount.',409);
  }
  await c.query("SELECT set_config('app.rf_receipt_reason',$1,true),set_config('app.rf_receipt_actor',$2,true)",[reason,email]);
  replacement=(await c.query('UPDATE extra_fee_payments SET amount=$5,payment_mode=$6 WHERE user_email=$1 AND student_id=$2 AND fee_type=$3 AND id=$4 RETURNING id,receipt_no,amount',[email,sid,kind,first.id,amount/100,b.mode])).rows;
 }else{
  // Validate the complete cash group rather than a derived month or a
  // subtotal of a split payment whose mode/reference was changed separately.
  const peers=b.peers;
  if(peers.length!==members.length)throw fail('This original payment contains receipts with different modes or references. Make those consistent before correcting the total.',409);
  if(members.some(p=>p.remarks!==first.remarks))throw fail('This original payment contains different receipt notes. Review the original before editing.',409);
  const vouchers=[...new Set(members.map(p=>p.voucher_data).filter(Boolean))];
  if(vouchers.length>1)throw fail('This original payment has multiple different vouchers. Review it before editing.',409);
  const date=first.payment_date;
  await school.validateStudentReceipt(c,email,sid,date,year,!require('./school-calendar').annual(year,kind));
  await school.validateFeeAllocation(c,email,sid,year);
  const correctionId=require('node:crypto').randomUUID();
  const input={academicYear:year,paymentDate:date,paymentTime:first.payment_time,paymentMode:b.mode,amount:amount/100,transactionId:first.transaction_id,remarks:first.remarks,voucherData:vouchers[0]||null,requestId:'correction:'+correctionId};
  const lateOnly=kind==='school'&&members.every(p=>p.payment_component==='late_fee')&&!members.some(p=>p.receipt_versions?.[0]?.batch?.parts?.some(a=>a.component==='regular'));
  for(const p of members)await accounts.reverse(c,email,sid,p.id,kind,{reason:('Amount corrected (no refund) · '+correctionId+' · '+reason).slice(0,500),state:'CANCELLED'});
  let result;
  if(kind==='school')result=await monthly.save(c,email,sid,{...input,billingMonth:lateOnly?null:'auto',autoBulk:!lateOnly,paymentComponent:lateOnly?'late_fee':'regular'},'school',p=>school.addPayment(c,email,sid,p,false),async y=>(await require('./regular-late-fee').studentBalance(c,email,sid,y,undefined,true))?.months.map(m=>({month:m.month,due:m.regular_due})));
  else result=await transport.recordPayment(c,email,{...input,billingMonth:'auto'},{...req,params:{studentId:sid},query:{compact:'1'}});
  replacement=result.payments||[result.payment];
 }
 if(replacement.reduce((n,p)=>n+cents(p.amount),0)!==amount)throw fail('Corrected receipts do not match the corrected amount.',409);
 await audit(req,{category:'fee',action:'edited',entityType:'receipt_correction',entityId:String(first.id),studentId:sid,studentName:first.student_snapshot?.name,classSection:first.student_snapshot?.class,summary:'Payment amount corrected · ₹'+before.amount+' → ₹'+amount/100+' · '+reason,beforeData:before,afterData:{amount:amount/100,mode:b.mode,reason,receipts:replacement.map(p=>({receipt:p.receipt_no,amount:Number(p.amount),id:String(p.id)}))}},c);
 return {success:true,amount:amount/100,mode:b.mode,receiptCount:replacement.length,reissued:!extra};
}
function install(route,audit,transport){
 const edit=async(c,email,b,req,ledger=false)=>{
  const {kind,studentId:sid,year,mode,previousMode,receipts,amount}=b;
  if(!Object.hasOwn(tables,kind)||typeof sid!=='string'||!sid||sid.length>160||typeof year!=='string'||!require('./school-data').yearOK(year)||!modes.includes(mode)||typeof previousMode!=='string'||!Array.isArray(receipts)||!receipts.length||receipts.length>24||receipts.some(r=>!r||typeof r.receipt!=='string'||!r.receipt||r.receipt.length>160||!Number.isSafeInteger(r.version)||r.version<0)||new Set(receipts.map(r=>r.receipt)).size!==receipts.length||!require('./school-data').money(amount)||cents(amount)<=0)throw fail('Choose a valid original payment and payment mode.');
  await require('./platform-control').assertUnlocked(c,email,...(ledger?[]:['accounting']),kind==='school'?'regular_fee':kind+'_fee');
  const table=tables[kind],extra=table==='extra_fee_payments';
  const args=[email,sid,year],where='user_email=$1 AND student_id=$2 AND academic_year=$3'+(extra?' AND fee_type=$4':'');
  if(extra)args.push(kind);
  const rows=(await c.query(`SELECT id,receipt_no,payment_date::text,payment_time,academic_year,amount,payment_mode,request_key,transaction_id,student_snapshot,COALESCE(jsonb_array_length(receipt_versions),0) AS version FROM ${table} WHERE ${where} ORDER BY id FOR UPDATE`,args)).rows;
  const first=rows.find(p=>p.receipt_no===receipts[0].receipt);
  if(!first||first.payment_mode!==previousMode||ledger&&!rows.some(p=>String(p.id)===req.params.paymentId&&identity(p)===identity(first)))throw changed();
  const members=extra?[first]:rows.filter(p=>identity(p)===identity(first)&&p.payment_mode===first.payment_mode&&(p.transaction_id||'')===(first.transaction_id||''));
  const revisions=new Map(receipts.map(r=>[r.receipt,r.version]));
  if(members.length!==receipts.length||members.some(p=>revisions.get(p.receipt_no)!==p.version)||members.reduce((n,p)=>n+cents(p.amount),0)!==cents(amount))throw changed();
  if(Object.hasOwn(b,'newAmount')){
   if(!require('./school-data').money(b.newAmount)||cents(b.newAmount)<=0)throw fail('Enter a valid positive amount.');
   if(cents(b.newAmount)!==cents(amount)){
    const ids=members.map(p=>String(p.id));
    const full=(await c.query(`SELECT *,payment_date::text AS payment_date FROM ${table} WHERE ${where} AND id::text=ANY($${args.length+1}::text[]) ORDER BY id FOR UPDATE`,[...args,ids])).rows;
    if(full.length!==members.length)throw changed();
    return correctAmount(c,email,{...b,peers:extra?[first]:rows.filter(p=>identity(p)===identity(first))},req,kind,full,transport,audit);
   }
  }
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
 };
 route('put','money-report/fee-mode',edit);
 for(const [path,kind] of [['fee-ledger','school'],['transport-ledger','transport']])route('put',path+'/:studentId/original-payments/:paymentId/amount',async(c,email,b,req)=>{
  if(!Object.hasOwn(b,'newAmount')||!/^\d+$/.test(req.params.paymentId))throw fail('Choose an original payment and corrected amount.');
  return edit(c,email,{...b,kind,studentId:req.params.studentId},req,true);
 });
}
module.exports={install};
