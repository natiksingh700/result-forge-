'use strict';
const crypto=require('node:crypto');
const {sessionMonths}=require('./transport-billing');
const bad=message=>Object.assign(Error(message),{status:400});
const hash=v=>crypto.createHash('sha256').update(JSON.stringify(v)).digest('hex').slice(0,32);
const cents=v=>Math.round(Number(v||0)*100);
const schema=table=>`ALTER TABLE ${table} ADD COLUMN IF NOT EXISTS billing_month TEXT CHECK(billing_month~'^[0-9]{4}-(0[1-9]|1[012])$'); ALTER TABLE ${table} ADD COLUMN IF NOT EXISTS manual_allocations jsonb;`;
function monthFor(row,year){
 const value=row.billingMonth??row.billing_month;
 if(value==null||value==='')return null;
 if(typeof year!=='string'||!require('./school-data').yearOK(year)||typeof value!=='string'||!sessionMonths(Number(year.slice(0,4))).includes(value))throw bad('Choose a fee month within this academic session.');
 return value;
}
// One submitted cash payment becomes independent, canonical monthly receipts,
// in paise. No artificial future cash dates or extra incoming money.
function split(amount,start,months,selectedFirst=false){
 let remaining=cents(amount);const shares=[];
 if(!months.some(m=>m.month===start&&m.due!=null))return [{month:start,amount:remaining/100}];
 const targets=months.filter(m=>(selectedFirst||m.month>=start)&&m.due!=null).sort((a,b)=>selectedFirst?Number(b.month===start)-Number(a.month===start)||a.month.localeCompare(b.month):a.month.localeCompare(b.month));
 for(const m of targets){const part=Math.min(remaining,cents(m.due));if(part>0){shares.push({month:m.month,amount:part/100});remaining-=part;}if(!remaining)break;}
 // Unconfigured or fully paid session: keep remaining credit in the selected
 // month. The existing balance engine can account for excess as session credit.
 if(remaining){const same=shares.find(p=>p.month===start);if(same)same.amount=(cents(same.amount)+remaining)/100;else shares.unshift({month:start,amount:remaining/100});}
 return shares;
}
// Keep the fine in its own canonical payment component, and record regular
// principal only after the penalty due on the actual receipt date is covered.
function lateParts(amount,balance){
 let available=cents(amount),late=Math.min(available,cents(balance?.due)),remaining=late;
 const items=[];
 for(const m of (balance?.months||[]).slice().sort((a,b)=>a.month.localeCompare(b.month))){
  const used=Math.min(remaining,cents(m.late_due));if(used){items.push({month:m.month,amount:used/100});remaining-=used;}
  if(!remaining)break;
 }
 return {late:late/100,regular:(available-late)/100,items};
}
const batchPrefix=(key,staff=false)=>(staff?'staff:monthly:':'monthly:')+hash(key)+':';
const groupPrefix=key=>typeof key==='string'?key.match(/^(?:(?:staff:)?monthly:)[a-f0-9]{32}:/)?.[0]||null:null;
async function save(c,email,sid,body,type,add,balances,options={}){
 const school=require('./school-data'),year=body.academicYear??body.academic_year??school.academicYearForDate(body.paymentDate??body.payment_date);
 const component=body.paymentComponent??body.payment_component??'regular';
 const annual=require('./school-calendar').annual(year,type);
 if(annual)body={...body,academicYear:year,billingMonth:null,billing_month:null};
 const automatic=!annual&&(body.billingMonth??body.billing_month)==='auto',autoBulk=type==='school'&&(annual||body.autoBulk===true)&&component==='regular';
 const month=annual?null:automatic?'auto':monthFor(body,year);
 // View Report explicitly selected a fee month: pay that installment,
 // then older arrears before advancing. Other fee entry workflows are unchanged.
 const reportSelectedFirst=autoBulk&&!automatic&&!!month&&body.reportSelectedFirst===true;
 if(type==='transport'&&annual&&body.requestId){const prefix=batchPrefix(body.requestId,options.staff===true);
  const existing=await c.query("SELECT 1 FROM transport_ledger_payments WHERE user_email=$1 AND student_id=$2 AND left(request_key,$3)=$4 UNION ALL SELECT 1 FROM rf_receipt_archive WHERE user_email=$1 AND student_id=$2 AND kind='transport' AND (left(request_key,$3)=$4 OR request_key=$5) LIMIT 1",[email,sid,prefix.length,prefix,body.requestId]);if(existing.rowCount)throw bad('This payment was already recorded before the fee mode changed. Check Payment History.');}
 if((!month&&!autoBulk)||type==='school'&&component==='late_fee')return add(body);
 const values=school.normalizeFeePayment({...body,academicYear:year});
 await school.validateStudentReceipt(c,email,sid,values[1],year,!annual);
 await school.validateFeeAllocation(c,email,sid,year,automatic||!month?null:month.slice(5));
 require('./payment-datetime').assertActualPaymentTime(values[1],values[2]);
 const key=body.requestId;
 if(typeof key!=='string'||!key||key.length>120)throw bad('Invalid monthly payment request.');
 const table=type==='school'?'fee_ledger_payments':'transport_ledger_payments';
 const prefix=batchPrefix(key,options.staff===true);
 // Keep old fingerprints identical on unmodified legacy retry paths.
 const fingerprint=hash([year.slice(0,4),month,...values.slice(1),type,component,...(autoBulk?['autoBulk']:[]),...(reportSelectedFirst?['reportSelectedFirst']:[])]);
 const previous=(await c.query(`SELECT * FROM ${table} WHERE user_email=$1 AND student_id=$2 AND left(request_key,$3)=$4 ORDER BY id`,[email,sid,prefix.length,prefix])).rows;
 if((await c.query('SELECT 1 FROM rf_receipt_archive WHERE user_email=$1 AND student_id=$2 AND kind=$3 AND left(request_key,$4)=$5 LIMIT 1',[email,sid,type,prefix.length,prefix])).rowCount)throw bad('A receipt in this payment has been cancelled or refunded. Check Payment History; do not submit the same payment again.');
 if(previous.length){
  if(previous.some(p=>!p.request_key.startsWith(prefix+fingerprint+':')))throw bad('That payment request already exists with different details.');
  return {payment:previous[0],payments:previous,skipped:true};
 }
 if((await c.query(`SELECT 1 FROM ${table} WHERE user_email=$1 AND student_id=$2 AND request_key=$3`,[email,sid,key])).rowCount){if(annual)return add(body);throw bad('That payment request already exists. Check Payment History.');}
 const schedule=annual?[]:(await balances(Number(year.slice(0,4))))||[],cash=values[1].slice(0,7),eligible=sessionMonths(Number(year.slice(0,4)));
 const selected=month&&month!=='auto'?month:cash,selectedSchedule=schedule.find(m=>m.month===selected);
 // In the ordinary monthly-folder flow, a payment larger than the selected
 // outstanding month is bulk; when an older month is due, start there.
 const older=schedule.some(m=>m.month<selected&&m.due!=null&&cents(m.due)>0),bulk=autoBulk&&(!month||selectedSchedule?.due!=null&&cents(values[3])>cents(selectedSchedule.due));
 const auto=automatic||bulk&&older&&!reportSelectedFirst||autoBulk&&!month;
 const shouldDeduct=type==='school'&&component==='regular'&&(automatic||bulk);
 const fine=shouldDeduct?lateParts(values[3],await require('./regular-late-fee').studentBalance(c,email,sid,Number(year.slice(0,4)),values[1])):{late:0,regular:values[3],items:[]};
 let start=month;
 if(auto&&!annual){
  const same=schedule.find(m=>m.month===cash);
  // Use full incoming amount, not the reduced principal, to recognize bulk.
  start=!bulk&&same&&same.due!=null&&cents(values[3])<=cents(same.due)?cash:
   schedule.filter(m=>m.due!=null&&cents(m.due)>0).sort((a,b)=>a.month.localeCompare(b.month))[0]?.month??(eligible.includes(cash)?cash:null);
 }
 if(!auto&&!reportSelectedFirst&&start&&fine.regular>0){
  const forward=schedule.filter(m=>m.month>=start&&m.due!=null).reduce((n,m)=>n+cents(m.due),0);
  const earlier=schedule.filter(m=>m.month<start&&m.due!=null).reduce((n,m)=>n+cents(m.due),0);
  if(schedule.some(m=>m.month===start&&m.due!=null)&&earlier>0&&cents(fine.regular)>forward)
   throw bad('Only ₹'+(forward/100)+' is due from the selected month onward. Choose an earlier fee month or Auto allocate in Daily Reports & Entry to avoid skipping months.');
 }
 if(start&&fine.regular>0)await school.validateFeeAllocation(c,email,sid,year,start.slice(5));
 const parts=[...(fine.late>0?[{month:null,amount:fine.late,component:'late_fee'}]:[]),...(fine.regular>0?(start?split(fine.regular,start,schedule,reportSelectedFirst&&bulk):[{month:null,amount:fine.regular}]).map(p=>({...p,component:'regular'})):[])],payments=[];
 const batch=parts.length>1||fine.late>0&&shouldDeduct?{reference:hash(key).slice(0,12).toUpperCase(),date:values[1],time:values[2],total:values[3],lateFee:fine.late,lateMonths:fine.items,parts}:null;
 if(parts.reduce((n,p)=>n+cents(p.amount),0)!==cents(values[3]))throw bad('Payment allocation does not match amount received.');
 // Persist a server-computed, immutable original batch summary in the receipt
 // version trigger. It is not a separate payment and cannot increase cash.
 if(batch)await c.query("SELECT set_config('app.rf_receipt_batch',$1,true)",[JSON.stringify(batch)]);
 try{
  for(let i=0;i<parts.length;i++){
   const p=parts[i];
   const saved=await add({...body,academicYear:year,billingMonth:p.month,billing_month:p.month,amount:p.amount,paymentComponent:p.component,payment_component:p.component,requestId:prefix+fingerprint+':'+i,
    ...(i?{voucherData:null,voucher_data:null}:{})});
   payments.push(saved.payment);
  }
 }finally{if(batch)await c.query("SELECT set_config('app.rf_receipt_batch','',true)") .catch(()=>{});}
 return {payment:payments[0],payments,...(batch?{batch}:{})};
}
function compact(result){
 const trim=p=>{const {voucher_data,...payment}=p;return {...payment,hasVoucher:!!voucher_data};};
 return {...result,payment:trim(result.payment),...(result.payments?{payments:result.payments.map(trim)}:{})};
}
module.exports={schema,monthFor,split,lateParts,batchPrefix,groupPrefix,save,compact};
