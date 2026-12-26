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
 if(!events.length)return null;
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
// Cash belongs to the physical route on the payment date/time, irrespective of
// the billing month rule. User payment timestamps are India time to the minute.
function receiptRoute(events,date,time,fallback){
 const ts=Date.parse(date+'T'+time+':59+05:30'),next=byTime(events).find(e=>new Date(e.changed_at).getTime()>ts);
 return next?next.from_state?.name||'':fallback;
}
module.exports={indiaDay,effectiveMonth,sessionMonths,billingPlan,receiptRoute};
