'use strict';
const crypto=require('node:crypto');
const accounts=require('./fee-accounts'),school=require('./school-data'),monthly=require('./monthly-receipts'),history=require('./payment-history');
const labels={school:'School fee',transport:'Transportation fee',exam:'Examination fee',material:'Material fee',uniform:'Uniform fee'};
const table={school:'fee_ledger_payments',transport:'transport_ledger_payments',exam:'extra_fee_payments',material:'extra_fee_payments',uniform:'extra_fee_payments'};
const feature=k=>k==='school'?'regular_fee':k+'_fee';
const extra=k=>!['school','transport'].includes(k);
const fail=(m,status=400)=>Object.assign(Error(m),{status});
const cashDate=p=>String(p.payment_date).slice(0,10);
function install(route,audit,transport,extras){
 route('post','fee-category/:studentId',async(c,email,body,req)=>{
  const sid=String(req.params.studentId),{from,to,receipts,amount}=body;
  if(!Object.hasOwn(table,from)||!Object.hasOwn(table,to)||from===to||!Array.isArray(receipts)||!receipts.length||receipts.length>24||receipts.some(x=>typeof x!=='string'||!x||x.length>160)||new Set(receipts).size!==receipts.length)throw fail('Choose the original payment and a different fee category.');
  await require('./platform-control').assertUnlocked(c,email,feature(from),feature(to));
  await require('./academic-session').ensure(c,email);
  const student=(await c.query('SELECT id,"studentName","classSection" FROM students WHERE user_email=$1 AND id=$2 FOR KEY SHARE',[email,sid])).rows[0];if(!student)throw fail('Student not found or archived.',404);
  const args=[email,sid,receipts],r=(await c.query(`SELECT *,payment_date::text AS payment_date FROM ${table[from]} WHERE user_email=$1 AND student_id=$2 AND receipt_no=ANY($3::text[]) ${extra(from)?'AND fee_type=$4':''} ORDER BY id FOR UPDATE`,extra(from)?[...args,from]:args)).rows;
  if(r.length!==receipts.length)throw fail('Payment changed or was already corrected. Refresh Payment History.',409);
  const first=r[0],year=first.academic_year,total=r.reduce((n,p)=>n+accounts.cents(p.amount),0);
  if(total!==accounts.cents(amount)||total<=0||r.some(p=>p.academic_year!==year||cashDate(p)!==cashDate(first)||p.payment_time!==first.payment_time||p.payment_mode!==first.payment_mode||p.transaction_id!==first.transaction_id||p.remarks!==first.remarks)||extra(from)&&r.length!==1)throw fail('Payment details changed or this entry contains different payment details. Correct the individual original receipt instead.',409);
  if(!extra(from)){
   // A grouped payment is one cash event. Require all members in the same
   // mode/reference (as View Report groups them), never a derived month share.
   const peers=(await c.query(`SELECT id,academic_year,payment_date::text,payment_time,payment_mode,transaction_id,request_key,receipt_no FROM ${table[from]} WHERE user_email=$1 AND student_id=$2 AND academic_year=$3 FOR UPDATE`,[email,sid,year])).rows.filter(p=>history.identity(p)===history.identity(first)&&p.payment_mode===first.payment_mode&&p.transaction_id===first.transaction_id);
   if(peers.length!==r.length||peers.some(p=>!receipts.includes(p.receipt_no)))throw fail('Select the full original payment, not an individual month allocation.',409);
  }
  const vouchers=[...new Set(r.map(p=>p.voucher_data).filter(Boolean))];if(vouchers.length>1)throw fail('This payment has multiple different vouchers. Correct the individual receipts with the school office.',409);
  await school.validateStudentReceipt(c,email,sid,cashDate(first),year);
  await school.validateFeeAllocation(c,email,sid,year);
  const input={academicYear:year,paymentDate:cashDate(first),paymentTime:first.payment_time,paymentMode:first.payment_mode,amount:total/100,transactionId:first.transaction_id,remarks:first.remarks,voucherData:vouchers[0]||null,requestId:'category:'+crypto.randomUUID(),paymentComponent:'regular'};
  let issue=null;
  if(to==='uniform'||to==='material'){
   if(body.issueId){
    if(!/^[0-9a-f-]{36}$/i.test(body.issueId))throw fail('Choose a valid existing purchase.');
    issue=(await c.query('SELECT * FROM school_supply_issues WHERE user_email=$1 AND student_id=$2 AND academic_year=$3 AND fee_type=$4 AND id=$5 AND voided_at IS NULL FOR UPDATE',[email,sid,year,to,body.issueId])).rows[0];
    if(!issue)throw fail('Purchase not found for this student and session.',404);
    const used=(await c.query("SELECT COALESCE(sum(amount),0) AS paid FROM extra_fee_payments WHERE user_email=$1 AND student_id=$2 AND fee_type=$3 AND academic_year=$4 AND (supply_issue_id=$5 OR (supply_issue_id IS NULL AND request_key='supply-issue:'||$5::text))",[email,sid,to,year,issue.id])).rows[0];
    if(accounts.cents(used.paid)+total>accounts.cents(issue.amount))throw fail('Amount exceeds the remaining purchase due. Select General payment instead.');
   }
   Object.assign(input,to==='uniform'?{uniformSize:issue?.size??body.uniformSize,uniformItem:issue?.item??body.uniformItem,quantity:issue?.quantity??body.quantity}:{materialCategory:issue?.category??body.materialCategory,materialItem:issue?.item??body.materialItem,quantity:issue?.quantity??body.quantity});
  }else if(to==='exam')input.examTerm=body.examTerm;
  // Reverse and replace inside the same school transaction. Any failure
  // (locked session, wrong term, missing route, bad size) rolls back everything.
  const reason='Payment category corrected from '+labels[from]+' to '+labels[to]+'; no cash refund';
  if(extra(from)){
   await c.query("SELECT set_config('app.rf_receipt_reason',$1,true)",[reason]);
   await c.query('DELETE FROM extra_fee_payments WHERE user_email=$1 AND student_id=$2 AND fee_type=$3 AND id=$4',[email,sid,from,first.id]);
  }else for(const p of r)await accounts.reverse(c,email,sid,p.id,from,{reason,state:'CANCELLED'});
  let result;
  if(to==='school'){
   result=await monthly.save(c,email,sid,{...input,billingMonth:'auto',autoBulk:true},'school',b=>school.addPayment(c,email,sid,b,false),async y=>(await require('./regular-late-fee').studentBalance(c,email,sid,y,undefined,true))?.months.map(m=>({month:m.month,due:m.regular_due})));
  }else if(to==='transport'){
   result=await transport.recordPayment(c,email,{...input,billingMonth:'auto'},{...req,params:{studentId:sid},query:{compact:'1'}});
  }else result=await extras.recordPayment(c,email,input,{...req,params:{studentId:sid,type:to},feeCategoryCorrection:true,supplyIssueId:issue?.id});
  const replacement=result.payments||[result.payment];
  if(replacement.reduce((n,p)=>n+accounts.cents(p.amount),0)!==total)throw fail('Replacement amount does not match original payment.');
  await audit(req,{category:'fee',action:'edited',entityType:'payment_category',entityId:String(first.id),studentId:sid,studentName:student.studentName,classSection:first.student_snapshot?.class||student.classSection,summary:labels[from]+' → '+labels[to]+' · ₹'+total/100+' · actual cash date '+cashDate(first)+' · no new cash',beforeData:{category:from,receipts,amount:total/100},afterData:{category:to,receipts:replacement.map(p=>p.receipt_no),amount:total/100}},c);
  return {success:true,amount:total/100,from,to,receipts:replacement.map(p=>({id:String(p.id),receipt_no:p.receipt_no,amount:p.amount,type:to}))};
 });
}
module.exports={install};
