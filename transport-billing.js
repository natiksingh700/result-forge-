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
 return Array.from({length:12},(_,i)=>{const m=i+4;return (Number(year)+Math.floor((m-1)/12))+'-'+String((m-1)%12+1).padStart(2,'0');});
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
// Attribute payments to the month recorded first, then apply any surplus
// (including late receipts allocated to this session) to the oldest unpaid
// known month. Cash dates and original route attribution are never modified.
function monthlyBalances(year,plan,payments=[],discounts=[]){
 const months=sessionMonths(year),received=new Map(),discountMap=new Map();
 for(const p of payments){const m=String(p.billing_month||p.month||p.payment_date||'').slice(0,7);received.set(m,(received.get(m)||0)+cents(p.amount));}
 for(const d of discounts){const m=String(d.month||'').slice(-2);discountMap.set(m,(discountMap.get(m)||0)+cents(d.amount));}
 const byMonth=new Map((Array.isArray(plan)?plan:[]).map(p=>[p.month,p]));
 let credit=0,unknownCredit=0,discountCredit=0;
 const result=months.map(month=>{
  const p=byMonth.get(month),actual=received.get(month)||0,recordedDiscount=discountMap.get(month.slice(-2))||0;
  if(!p||!p.configured||p.amount==null){unknownCredit+=actual;return {month,route:p?.route||'',routeKey:p?.routeKey||'',configured:false,amount:null,discount:recordedDiscount/100,recordedDiscount:recordedDiscount/100,net:null,received:actual/100,paid:actual/100,due:null};}
  const fee=cents(p.amount),applied=Math.min(fee,recordedDiscount);
  discountCredit+=recordedDiscount-applied;
  return {...p,month,amount:fee/100,discount:applied/100,recordedDiscount:recordedDiscount/100,net:(fee-applied)/100,received:actual/100,paid:0,due:(fee-applied)/100};
 });
 // Session totals subtract the whole recorded waiver, capped at the fee.
 // Apply a waiver larger than its own installment to known unpaid charges,
 // oldest first. This is a fee reduction, never an additional cash receipt.
 for(const r of result){if(!r.configured||discountCredit<=0)continue;const applied=Math.min(discountCredit,cents(r.net));discountCredit-=applied;r.discount=(cents(r.discount)+applied)/100;r.net=(cents(r.net)-applied)/100;r.due=r.net;}
 for(const r of result){if(!r.configured)continue;const actual=cents(r.received),net=cents(r.net),paid=Math.min(actual,net);r.paid=paid/100;r.due=(net-paid)/100;credit+=actual-paid;}
 for(const [m,amount] of received)if(!months.includes(m)){if(m>months[11])credit+=amount;else unknownCredit+=amount;}
 for(const r of result){if(!r.configured||credit<=0)continue;const applied=Math.min(credit,cents(r.due));credit-=applied;r.paid=(cents(r.paid)+applied)/100;r.due=(cents(r.due)-applied)/100;}
 return {months:result,unallocatedCredit:(credit+unknownCredit)/100};
}
// Cash belongs to the physical route on the payment date/time, irrespective of
// the billing month rule. User payment timestamps are India time to the minute.
function receiptRoute(events,date,time,fallback){
 const ts=Date.parse(date+'T'+time+':59+05:30'),next=byTime(events).find(e=>new Date(e.changed_at).getTime()>ts);
 return next?next.from_state?.name||'':fallback;
}
module.exports={indiaDay,effectiveMonth,sessionMonths,billingPlan,splitOpeningBalance,completePlanTotal,applyMonthlyOverrides,monthlyBalances,receiptRoute};
