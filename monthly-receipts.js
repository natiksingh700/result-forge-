'use strict';
const crypto=require('node:crypto');
const {sessionMonths}=require('./transport-billing');
const bad=message=>Object.assign(Error(message),{status:400});
const hash=v=>crypto.createHash('sha256').update(JSON.stringify(v)).digest('hex').slice(0,32);
const cents=v=>Math.round(Number(v||0)*100);
const schema=table=>`ALTER TABLE ${table} ADD COLUMN IF NOT EXISTS billing_month TEXT CHECK(billing_month~'^[0-9]{4}-(0[1-9]|1[012])$');`;
function monthFor(row,year){
 const value=row.billingMonth??row.billing_month;
 if(value==null||value==='')return null;
 if(typeof year!=='string'||!require('./school-data').yearOK(year)||typeof value!=='string'||!sessionMonths(Number(year.slice(0,4))).includes(value))throw bad('Choose a fee month within this academic session.');
 return value;
}
// One submitted cash payment becomes independent, canonical monthly receipts,
// in paise. No artificial future cash dates or extra incoming money.
function split(amount,start,months){
 let remaining=cents(amount);const shares=[];
 if(!months.some(m=>m.month===start&&m.due!=null))return [{month:start,amount:remaining/100}];
 const targets=months.filter(m=>m.month>=start&&m.due!=null).sort((a,b)=>a.month.localeCompare(b.month));
 for(const m of targets){const part=Math.min(remaining,cents(m.due));if(part>0){shares.push({month:m.month,amount:part/100});remaining-=part;}if(!remaining)break;}
 // Unconfigured or fully paid session: keep remaining credit in the selected
 // month. The existing balance engine can account for excess as session credit.
 if(remaining){const same=shares.find(p=>p.month===start);if(same)same.amount=(cents(same.amount)+remaining)/100;else shares.unshift({month:start,amount:remaining/100});}
 return shares;
}
async function save(c,email,sid,body,type,add,balances){
 const school=require('./school-data'),year=body.academicYear??body.academic_year??school.academicYearForDate(body.paymentDate??body.payment_date);
 const automatic=(body.billingMonth??body.billing_month)==='auto';
 const month=automatic?'auto':monthFor(body,year);
 if(!month||type==='school'&&(body.paymentComponent??body.payment_component)==='late_fee')return add(body);
 const values=school.normalizeFeePayment({...body,academicYear:year});
 await school.validateStudentReceipt(c,email,sid,values[1],year,true);
 await school.validateFeeAllocation(c,email,sid,year,automatic?null:month.slice(5));
 require('./payment-datetime').assertActualPaymentTime(values[1],values[2]);
 const key=body.requestId;
 if(typeof key!=='string'||!key||key.length>120)throw bad('Invalid monthly payment request.');
 const table=type==='school'?'fee_ledger_payments':'transport_ledger_payments';
 const prefix='monthly:'+hash(key)+':',fingerprint=hash([year.slice(0,4),month,...values.slice(1),type,body.paymentComponent??body.payment_component??'regular']);
 const previous=(await c.query(`SELECT * FROM ${table} WHERE user_email=$1 AND student_id=$2 AND left(request_key,$3)=$4 ORDER BY id`,[email,sid,prefix.length,prefix])).rows;
 if(previous.length){
  if(previous.some(p=>!p.request_key.startsWith(prefix+fingerprint+':')))throw bad('That payment request already exists with different details.');
  return {payment:previous[0],payments:previous,skipped:true};
 }
 // Never mix an old single-payment retry with a new split request.
 if((await c.query(`SELECT 1 FROM ${table} WHERE user_email=$1 AND student_id=$2 AND request_key=$3`,[email,sid,key])).rowCount)throw bad('That payment request already exists. Check Payment History.');
 const schedule=(await balances(Number(year.slice(0,4))))||[],cash=values[1].slice(0,7);
 const eligible=sessionMonths(Number(year.slice(0,4)));
 let start=month;
 if(automatic){
  const same=schedule.find(m=>m.month===cash);
  // A small cash payment that fits its month needs no split. Otherwise
  // start with the oldest outstanding installment and never skip a month.
  start=same&&same.due!=null&&cents(values[3])<=cents(same.due)?cash:
   schedule.filter(m=>m.due!=null&&cents(m.due)>0).sort((a,b)=>a.month.localeCompare(b.month))[0]?.month??(eligible.includes(cash)?cash:null);
 }
 if(!automatic){
  const forward=schedule.filter(m=>m.month>=start&&m.due!=null).reduce((n,m)=>n+cents(m.due),0);
  const earlier=schedule.filter(m=>m.month<start&&m.due!=null).reduce((n,m)=>n+cents(m.due),0);
  if(schedule.some(m=>m.month===start&&m.due!=null)&&earlier>0&&cents(values[3])>forward)
   throw bad('Only ₹'+(forward/100)+' is due from the selected month onward. Choose an earlier fee month or Auto allocate in View Report to avoid skipping months.');
 }
 if(start)await school.validateFeeAllocation(c,email,sid,year,start.slice(5));
 const parts=start?split(values[3],start,schedule):[{month:null,amount:values[3]}],payments=[];
 for(let i=0;i<parts.length;i++){
  const p=parts[i];
  const saved=await add({...body,academicYear:year,billingMonth:p.month,billing_month:p.month,amount:p.amount,requestId:prefix+fingerprint+':'+i,
   ...(i?{voucherData:null,voucher_data:null}:{})});
  payments.push(saved.payment);
 }
 return {payment:payments[0],payments};
}
function compact(result){
 const trim=p=>{const {voucher_data,...payment}=p;return {...payment,hasVoucher:!!voucher_data};};
 return {...result,payment:trim(result.payment),...(result.payments?{payments:result.payments.map(trim)}:{})};
}
module.exports={schema,monthFor,split,save,compact};
