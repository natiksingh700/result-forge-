'use strict';
// Calendar months, school timezone, and rates frozen on the route a child leaves.
function indiaDay(now=new Date()){
 return new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Kolkata',year:'numeric',month:'2-digit',day:'2-digit'}).format(now);
}
function effectiveMonth(now=new Date()){
 const date=indiaDay(now),[y,m,d]=date.split('-').map(Number);
 if(d===1)return date.slice(0,7);
 return (m===12?y+1:y)+'-'+String(m===12?1:m+1).padStart(2,'0');
}
function sessionMonths(year){
 return require('./school-calendar').months(year);
}
const cents=n=>Math.round(Number(n||0)*100);
const byTime=events=>[...events].sort((a,b)=>new Date(a.changed_at)-new Date(b.changed_at)||String(a.id).localeCompare(String(b.id)));
// Only monthly plans are split; annual contracts retain their existing annual rate.
// At a mid-month shift, the old route charges through that month. Configured
// chargeable months are counted from April, as in the existing annual total.
function billingPlan(year,events,current){
 if(!events.length&&current?.rate?.basis!=='monthly')return null;
 const sorted=byTime(events);
 if([current,...sorted.map(e=>e.from_state)].some(x=>x?.rate&&x.rate.basis!=='monthly'))return null;
 let total=0,known=0,unknown=0;
 const months=sessionMonths(year).map((month,i)=>{
  const next=sorted.find(e=>e.effective_month>month),state=next?next.from_state:current,rate=state?.rate||null;
  const charge=state?.enabled===false?0:rate?(i<Number(rate.months)?cents(rate.rate):0):null;
  if(charge===null)unknown++;else{known++;total+=charge;}
  return {month,route:state?.name||'',routeKey:state?.key||'',amount:charge===null?null:charge/100,configured:charge!==null,...(state?.enabled===false?{serviceDisabled:true}:{})};
 });
 return {months,total:total/100,configured:known>0,partial:unknown>0&&known>0};
}
// Explicit opening balances are session charges, not receipts. Split in
// integer paise, keeping the total exact even when division isn't exact.
function splitOpeningBalance(year,amount,count,eligible=sessionMonths(year)){
 const available=sessionMonths(year).filter(m=>eligible.includes(m));
 if(!Number.isInteger(count)||count<1||count>available.length)throw new Error('Choose a valid number of chargeable months (maximum '+available.length+').');
 const chosen=available.slice(0,count),total=cents(amount),each=Math.floor(total/count);
 return sessionMonths(year).map(month=>({month:month.slice(5),amount:chosen.includes(month)?(each+(month===chosen[count-1]?total-each*count:0))/100:0}));
}
function completePlanTotal(plan){
 return Array.isArray(plan)&&plan.length===12&&plan.every(m=>m.configured&&m.amount!=null)?plan.reduce((sum,m)=>sum+cents(m.amount),0)/100:null;
}
// An explicitly edited monthly charge replaces only that month's calculated
// amount. Unknown legacy months stay unknown; receipts and route snapshots stay intact.
function applyMonthlyOverrides(year,plan,overrides=[]){
 if(!overrides.length)return plan;
 const byMonth=new Map((plan||[]).map(r=>[r.month,r]));
 for(const entry of overrides){
  const month=sessionMonths(year).find(m=>m.slice(5)===String(entry.month).padStart(2,'0'));if(!month)continue;
  byMonth.set(month,{...byMonth.get(month),month,amount:cents(entry.amount)/100,configured:true,manual:true});
 }
 return [...byMonth.values()].sort((a,b)=>a.month.localeCompare(b.month));
}
// The same cash-allocation engine powers both balances and per-receipt
// statements. An explicitly chosen fee month is reserved first. A single
// unassigned receipt that fits its cash month's balance stays there; if it
// covers multiple installments, allocate the entire receipt to oldest known
// unpaid months instead of arbitrarily reserving the cash month first.
const cashDay=p=>String(p.payment_date||p.date||p.month||'').slice(0,10);
const sourceMonth=p=>String(p.billing_month||p.month||cashDay(p)).slice(0,7);
const receiptOrder=(a,b)=>cashDay(a).localeCompare(cashDay(b))||String(a.payment_time||'').localeCompare(String(b.payment_time||''))||String(a.id||'').localeCompare(String(b.id||''),undefined,{numeric:true});
function allocateMonthlyCash(year,balances,payments=[]){
 const months=sessionMonths(year),capacity=new Map(),parts=new Map(),received=new Map(),paid=new Map(),deferred=[];
 let unallocated=0;
 for(const m of balances||[])if(m.net!=null&&m.configured!==false)capacity.set(m.month,cents(m.net));
 const rows=[...payments].sort(receiptOrder);
 const put=(p,m,amount,credit=0,unknown=false)=>{
  if(amount<=0)return;
  const by=parts.get(p)||new Map(),v=by.get(m)||{amount:0,credit:0};v.amount+=amount;v.credit+=credit;by.set(m,v);parts.set(p,by);
  if(months.includes(m))paid.set(m,(paid.get(m)||0)+amount-credit);
  if(unknown)unallocated+=amount;else unallocated+=credit;
 };
 const apply=(p,m,amount)=>{
  const n=Math.min(amount,capacity.get(m)||0);
  if(n){capacity.set(m,capacity.get(m)-n);put(p,m,n);}
  return amount-n;
 };
 for(const p of rows){const m=sourceMonth(p);received.set(m,(received.get(m)||0)+cents(p.amount));}
 // Explicit monthly receipts establish their own month before legacy cash
 // can consume those installments. Aggregated old 'month' callers are
 // explicitly month-scoped; production reads retain billing_month and cash date.
 const pinned=new Set();
 for(const p of rows){
  const a=p.manual_allocations;
  if(!Array.isArray(a)||!a.length||a.some(x=>!months.includes(x.month)||!Number.isFinite(Number(x.amount))||cents(x.amount)<=0)||new Set(a.map(x=>x.month)).size!==a.length||a.reduce((n,x)=>n+cents(x.amount),0)!==cents(p.amount))continue;
  pinned.add(p);
  for(const x of a){const remainder=apply(p,x.month,cents(x.amount));if(remainder)put(p,x.month,remainder,remainder);}
 }
 const explicit=p=>!!(p.billing_month||p.month&&!p.payment_date&&!p.date);
 for(const p of rows.filter(p=>!pinned.has(p)&&explicit(p))){
  const m=sourceMonth(p),amount=cents(p.amount);
  if(capacity.has(m)){const remaining=apply(p,m,amount);if(remaining)deferred.push({p,m,amount:remaining,forward:true});}
  else if(months.includes(m)||m<months[0])put(p,m,amount,0,true);
  else deferred.push({p,m,amount});
 }
 for(const p of rows.filter(p=>!pinned.has(p)&&!explicit(p))){
  const m=sourceMonth(p),amount=cents(p.amount);
  if(capacity.has(m)){
   // No split needed: preserve a genuine small payment in its cash month.
   if(amount<=capacity.get(m))apply(p,m,amount);
   else deferred.push({p,m,amount});
  }else if(months.includes(m)||m<months[0])put(p,m,amount,0,true);
  else deferred.push({p,m,amount});
 }
 // Process unassigned bulk payments in actual payment order, filling the first
 // outstanding installment. Explicit excess (e.g. a later discount edit)
 // advances from its chosen month first, then earlier arrears if necessary.
 deferred.sort((a,b)=>receiptOrder(a.p,b.p));
 for(const x of deferred){
  const order=x.forward?[...months.filter(m=>m>=x.m),...months.filter(m=>m<x.m)]:months;
  for(const m of order){if(!x.amount)break;if(capacity.has(m))x.amount=apply(x.p,m,x.amount);}
  if(x.amount)put(x.p,x.m,x.amount,x.amount);
 }
 return {rows,parts,received,paid,unallocatedCredit:unallocated/100};
}
function monthlyBalances(year,plan,payments=[],discounts=[]){
 const months=sessionMonths(year),discountMap=new Map();
 for(const d of discounts){const m=String(d.month||'').slice(-2);discountMap.set(m,(discountMap.get(m)||0)+cents(d.amount));}
 const byMonth=new Map((Array.isArray(plan)?plan:[]).map(p=>[p.month,p]));
 let discountCredit=0;
 const result=months.map(month=>{
  const p=byMonth.get(month),recordedDiscount=discountMap.get(month.slice(-2))||0;
  if(!p||!p.configured||p.amount==null)return {month,route:p?.route||'',routeKey:p?.routeKey||'',configured:false,amount:null,discount:recordedDiscount/100,recordedDiscount:recordedDiscount/100,net:null,received:0,paid:0,due:null};
  const fee=cents(p.amount),applied=Math.min(fee,recordedDiscount);
  discountCredit+=recordedDiscount-applied;
  return {...p,month,amount:fee/100,discount:applied/100,recordedDiscount:recordedDiscount/100,net:(fee-applied)/100,received:0,paid:0,due:(fee-applied)/100};
 });
 // A waiver larger than its own installment reduces known unpaid charges,
 // oldest first. It remains a reduction, never a second receipt.
 for(const r of result){if(!r.configured||discountCredit<=0)continue;const applied=Math.min(discountCredit,cents(r.net));discountCredit-=applied;r.discount=(cents(r.discount)+applied)/100;r.net=(cents(r.net)-applied)/100;r.due=r.net;}
 const cash=allocateMonthlyCash(year,result,payments);
 for(const r of result){r.received=(cash.received.get(r.month)||0)/100;r.paid=(cash.paid.get(r.month)||0)/100;if(r.configured)r.due=(cents(r.net)-cents(r.paid))/100;}
 return {months:result,unallocatedCredit:cash.unallocatedCredit};
}
// Cash belongs to the physical route on the payment date/time, irrespective of
// the billing month rule. User payment timestamps are India time to the minute.
function receiptRoute(events,date,time,fallback){
 const sorted=byTime(events),ts=Date.parse(date+'T'+time+':59+05:30'),first=sorted[0];
 // An explicit initial setup is a verified billing start, not an inferred
 // transport-off period up to the date the administrator entered the data.
 if(first?.to_state?.initialStart===true&&date.slice(0,7)>=first.effective_month&&ts<new Date(first.changed_at).getTime())return first.to_state.name||fallback;
 const next=sorted.find(e=>new Date(e.changed_at).getTime()>ts);
 return next?next.from_state?.name||'':fallback;
}
function annualBalance(opening,payments=[],discounts=[],configured=true){const fee=cents(opening),discount=Math.min(fee,discounts.reduce((n,d)=>n+cents(d.amount),0)),paid=payments.reduce((n,p)=>n+cents(p.amount),0),net=fee-discount;return {fee:fee/100,discount:discount/100,net:net/100,paid:paid/100,due:configured?Math.max(0,net-paid)/100:null,total_due:configured?Math.max(0,net-paid)/100:null,credit:Math.max(0,paid-net)/100,configured};}
module.exports={annualBalance,indiaDay,effectiveMonth,sessionMonths,billingPlan,splitOpeningBalance,completePlanTotal,applyMonthlyOverrides,monthlyBalances,allocateMonthlyCash,sourceMonth,receiptOrder,receiptRoute};
