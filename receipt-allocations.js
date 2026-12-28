'use strict';
const {sessionMonths}=require('./transport-billing');
const cents=n=>Math.round(Number(n||0)*100);
const cashMonth=p=>String(p.payment_date||p.date||'').slice(0,7);
const originalMonth=p=>p.billing_month||cashMonth(p);
const day=p=>String(p.payment_date||p.date||'').slice(0,10);
// Reproduce the balance engine's two-pass cash allocation, identifying the
// actual original receipts. Never write derived entries into the cash ledger.
function views(year,balances,payments){
 const months=sessionMonths(year),capacity=new Map(),known=new Set();
 for(const m of balances||[]){
  const net=m.net!==undefined?m.net:m.installment==null?null:Math.max(0,cents(m.installment)-cents(m.discount))/100;
  if(net!=null&&m.configured!==false||m.installment!=null){known.add(m.month);capacity.set(m.month,cents(net));}
 }
 const rows=[...payments].sort((a,b)=>day(a).localeCompare(day(b))||String(a.payment_time||'').localeCompare(String(b.payment_time||''))||String(a.id).localeCompare(String(b.id),undefined,{numeric:true}));
 const parts=new Map(),surplus=[];
 const put=(p,m,amount,credit=0)=>{if(amount<=0)return;const by=parts.get(p)||new Map(),old=by.get(m)||{amount:0,credit:0};old.amount+=amount;old.credit+=credit;by.set(m,old);parts.set(p,by);};
 for(const p of rows){
  const m=originalMonth(p),amount=cents(p.amount);
  if(p.payment_component==='late_fee'||p.item==='Late Fee'){put(p,m,amount);continue;}
  if(known.has(m)){const applied=Math.min(amount,capacity.get(m));capacity.set(m,capacity.get(m)-applied);put(p,m,applied);if(amount>applied)surplus.push({p,m,amount:amount-applied});}
  else if(months.includes(m)||m<months[0])put(p,m,amount);
  else surplus.push({p,m,amount});
 }
 for(const x of surplus){
  for(const m of months){if(!known.has(m)||!x.amount)continue;const applied=Math.min(x.amount,capacity.get(m));capacity.set(m,capacity.get(m)-applied);put(x.p,m,applied);x.amount-=applied;}
  if(x.amount)put(x.p,x.m,x.amount,x.amount);
 }
 const out=[];
 for(const p of rows){const shares=parts.get(p);if(!shares)continue;
  const breakdown=[...shares].sort(([a],[b])=>a.localeCompare(b)).map(([month,v])=>({month,amount:v.amount/100,unallocated:v.credit/100}));
  for(const [m,v] of shares){
   const isView=shares.size>1||m!==originalMonth(p)||v.credit>0;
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
  result.push(...views(start,type==='transport'?y.monthly_balances?.months:y.late_fee_months,rows));
 }
 return result;
}
module.exports={views,byYears};
