'use strict';
const {sessionMonths,allocateMonthlyCash,sourceMonth,receiptOrder}=require('./transport-billing');
const cents=n=>Math.round(Number(n||0)*100);
const isLate=p=>p.payment_component==='late_fee'||p.item==='Late Fee';
function views(year,balances,payments){
 const months=sessionMonths(year),plan=(balances||[]).map(m=>({month:m.month,net:m.net!==undefined?m.net:m.installment==null?null:Math.max(0,cents(m.installment)-cents(m.discount))/100,configured:m.installment!=null||m.configured!==false}));
 const cash=allocateMonthlyCash(year,plan,payments.filter(p=>!isLate(p))),parts=cash.parts,rows=[...payments].sort(receiptOrder);
 for(const p of rows.filter(isLate))parts.set(p,new Map([[sourceMonth(p),{amount:cents(p.amount),credit:0}]]));
 const out=[];
 for(const p of rows){const shares=parts.get(p);if(!shares)continue;
  const breakdown=[...shares].sort(([a],[b])=>a.localeCompare(b)).map(([month,v])=>({month,amount:v.amount/100,unallocated:v.credit/100}));
  for(const [m,v] of shares){
   const isView=shares.size>1||m!==sourceMonth(p)||v.credit>0;
   // Canonical ID remains the mutation target; a distinct reference labels a
   // derived allocation document, not a second cash receipt.
   const {voucher_data,...clean}=p;out.push({...clean,hasVoucher:!!(p.hasVoucher||voucher_data),billing_month:months.includes(m)?m:null,allocated_month:m,amount:v.amount/100,original_amount:Number(p.amount),
    original_receipt_no:p.receipt_no,allocation_view:isView,allocation_reference:isView?p.receipt_no+'-M'+m.replace('-',''):p.receipt_no,
    allocation_breakdown:breakdown,unallocated_credit:v.credit/100});
  }
 }
 return out;
}
function byYears(years,payments,type){
 const result=[],seen=new Set();
 for(const y of years){
  const start=Number(y.academic_year.slice(0,4));if(seen.has(start))continue;seen.add(start);const rows=payments.filter(p=>Number(p.academic_year.slice(0,4))===start);
  if(type==='school'&&require('./school-calendar').annual(start))continue;
  result.push(...views(start,type==='transport'?y.monthly_balances?.months:y.late_fee_months,rows));
 }
 return result;
}
module.exports={views,byYears};
