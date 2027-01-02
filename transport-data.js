'use strict';
const crypto=require('node:crypto');
const receiptIdentity=require('./receipt-identity');
const billing=require('./transport-billing');
const tidy=x=>String(x||'').normalize('NFC').trim().replace(/\s+/gu,' ');
const routeKey=x=>tidy(x).toLowerCase();
const bad=(message,status=400)=>Object.assign(new Error(message),{status});
const schema=`
CREATE TABLE IF NOT EXISTS transport_route_rates(
 user_email TEXT NOT NULL,route_key TEXT NOT NULL,start_year INTEGER NOT NULL,route_name TEXT NOT NULL,
 basis TEXT NOT NULL CHECK(basis IN ('annual','monthly')),rate NUMERIC(12,2) NOT NULL CHECK(rate>=0),
 months INTEGER NOT NULL CHECK(months BETWEEN 1 AND 12),PRIMARY KEY(user_email,route_key,start_year));
ALTER TABLE transport_route_rates ADD COLUMN IF NOT EXISTS annual_split_months INTEGER CHECK(annual_split_months BETWEEN 1 AND 12);
CREATE TABLE IF NOT EXISTS transport_ledger_years(
 user_email TEXT NOT NULL,student_id TEXT NOT NULL,academic_year TEXT NOT NULL,opening_balance NUMERIC(12,2) NOT NULL DEFAULT 0,
 route_key TEXT NOT NULL DEFAULT '',route_name TEXT NOT NULL DEFAULT '',class_section TEXT NOT NULL DEFAULT '',
 annual_fee NUMERIC(12,2) NOT NULL DEFAULT 0,fee_configured BOOLEAN NOT NULL DEFAULT FALSE,
 created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),PRIMARY KEY(user_email,student_id,academic_year));
CREATE TABLE IF NOT EXISTS transport_ledger_payments(
 id BIGSERIAL PRIMARY KEY,user_email TEXT NOT NULL,student_id TEXT NOT NULL,academic_year TEXT NOT NULL,
 payment_date DATE NOT NULL,payment_time TEXT NOT NULL,amount NUMERIC(12,2) NOT NULL CHECK(amount>0),
 payment_mode TEXT NOT NULL,transaction_id TEXT,remarks TEXT,voucher_data TEXT,receipt_no TEXT NOT NULL,
 request_key TEXT,student_snapshot JSONB,created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
 UNIQUE(user_email,receipt_no),UNIQUE(user_email,student_id,request_key));
${require("./monthly-receipts").schema("transport_ledger_payments")}
CREATE TABLE IF NOT EXISTS transport_route_changes(
 id UUID PRIMARY KEY,user_email TEXT NOT NULL,student_id TEXT NOT NULL,start_year INTEGER NOT NULL,
 changed_at TIMESTAMPTZ NOT NULL,effective_month TEXT NOT NULL,from_state JSONB NOT NULL,to_state JSONB NOT NULL);
CREATE INDEX IF NOT EXISTS transport_route_changes_student ON transport_route_changes(user_email,student_id,start_year,changed_at);
ALTER TABLE transport_ledger_years ADD COLUMN IF NOT EXISTS billing_months JSONB,
 ADD COLUMN IF NOT EXISTS opening_balance_source TEXT CHECK(opening_balance_source IN ('manual','route')),
 ADD COLUMN IF NOT EXISTS route_auto_split BOOLEAN NOT NULL DEFAULT FALSE;
CREATE INDEX IF NOT EXISTS transport_receipt_case_lookup ON transport_ledger_payments(user_email,lower(btrim(receipt_no)));
CREATE INDEX IF NOT EXISTS transport_payments_by_date ON transport_ledger_payments(user_email,payment_date);
CREATE INDEX IF NOT EXISTS transport_payments_by_student ON transport_ledger_payments(user_email,student_id,academic_year);
CREATE TABLE IF NOT EXISTS transport_ledger_month_charges(
 user_email TEXT NOT NULL,student_id TEXT NOT NULL,academic_year TEXT NOT NULL,month TEXT NOT NULL CHECK(month~'^(0[1-9]|1[012])$'),
 amount NUMERIC(12,2) NOT NULL CHECK(amount>=0),PRIMARY KEY(user_email,student_id,academic_year,month));
CREATE TABLE IF NOT EXISTS transport_ledger_month_discounts(
 user_email TEXT NOT NULL,student_id TEXT NOT NULL,academic_year TEXT NOT NULL,month TEXT NOT NULL,
 amount NUMERIC(12,2) NOT NULL CHECK(amount>=0),updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
 PRIMARY KEY(user_email,student_id,academic_year,month));
`;
const yearLabel=y=>y+'-'+(Number(y)+1);
const isTransport=s=>!s.completed&&JSON.parse(s.resultData||'{}').usesTransport===true;
const rateTotal=r=>r?Math.round(Number(r.rate)*100)*(r.basis==='monthly'?r.months:1)/100:0;
async function rateFor(c,email,key,year){
 if(!key)return null;
 return (await c.query('SELECT route_key,route_name,start_year,basis,rate,months,annual_split_months,auto_opening FROM transport_route_rates WHERE user_email=$1 AND route_key=$2 AND start_year<=$3 ORDER BY start_year DESC LIMIT 1',[email,key,year])).rows[0]||null;
}
async function routeEvents(c,email,id,start){
 return (await c.query('SELECT id,start_year,changed_at,effective_month,from_state,to_state FROM transport_route_changes WHERE user_email=$1 AND student_id=$2 AND start_year=$3 ORDER BY changed_at,id',[email,id,start])).rows;
}
function routeState(s,rate){
 if(!isTransport(s))return {enabled:false,key:'',name:'',rate:null};
 return {key:routeKey(s.address),name:tidy(s.address),rate:rate?{basis:rate.basis,rate:Number(rate.rate),months:Number(rate.months)}:null};
}
const firstActivation=e=>!!e&&e.from_state?.enabled===false&&e.to_state?.enabled!==false;
function eligibleTransportMonths(start,admission,plan=[]){
 return billing.sessionMonths(start).filter(m=>(!admission||m>=String(admission).slice(0,7))&&!plan.some(p=>p.month===m&&p.serviceDisabled));
}
async function validateStartMonth(c,email,sid,start,value){
 const school=require('./school-data');
 if(typeof value!=='string'||!billing.sessionMonths(start).includes(value))
  throw Object.assign(bad('Select a transport start month within this academic session.'),{studentValidation:true});
 const profile=(await c.query('SELECT admission_date::text AS date,admission_date_precision FROM student_session_profiles WHERE user_email=$1 AND student_id=$2',[email,sid])).rows[0];
 if(profile?.date&&value<profile.date.slice(0,7))throw Object.assign(bad((profile.admission_date_precision==='month'?'Admission month is '+profile.date.slice(0,7):'Admission date is '+profile.date)+'. Transport cannot start before '+profile.date.slice(0,7)+'.'),{studentValidation:true});
 try{await school.validateFeeAllocation(c,email,sid,yearLabel(start),value.slice(5));}
 catch(e){throw Object.assign(e,{studentValidation:true});}
 return value;
}
function startInformation(start,s,events,yearRow,custom){
 const first=events[0],calendar=billing.sessionMonths(start),min=eligibleTransportMonths(start,s.admission_date)[0]||null;
 const max=firstActivation(first)&&events.length>1?events[1].effective_month:calendar.at(-1);
 const month=firstActivation(first)?first.effective_month:min;
 let reason='';
 if(!isTransport(s)||s.archived)reason='Transport is not active for this student.';
 else if(start!==require('./academic-session').yearForDate())reason='Previous academic sessions are read-only for transport start corrections.';
 else if(first&&!firstActivation(first))reason='This session has an established route/service history. Its initial start cannot be changed automatically.';
 else if(custom||yearRow?.opening_balance_source==='manual'||yearRow&&!yearRow.opening_balance_source&&Number(yearRow.opening_balance)>0)reason='A manual opening balance or custom monthly fee is already saved. Review the manual plan before changing its start.';
 else if(!min||min>max)reason='No eligible transport month remains.';
 return {month,min,max,admission_date:s.admission_date||null,admission_date_precision:s.admission_date_precision||'day',eventId:firstActivation(first)?first.id:null,canEdit:!reason,reason,explicit:!!first?.to_state?.initialStart};
}
function initialRouteSetup(events,state){
 return events.length>0&&events.every(e=>!e.from_state?.key&&(!e.to_state?.key||e.to_state.key===state.key)&&
  !e.from_state?.rate&&!e.to_state?.rate&&e.from_state?.enabled!==false&&e.to_state?.enabled!==false);
}
function effectiveFee(start,events,s,rate,autoSplit=false){
 const state=routeState(s,rate);
 // Older blank route/address setup is enrollment setup, not a historical transfer.
 const initialSetup=initialRouteSetup(events,state);
 let plan=billing.billingPlan(start,rate?.basis==='monthly'&&initialSetup?[]:events,state);
 if(autoSplit&&rate?.basis==='annual'&&rate.annual_split_months&&(!events.length||initialSetup||events.length===1&&events[0].to_state?.initialStart===true)){
  // Annual defaults explicitly chosen in the new route form. Do not invent
  // monthly allocations for legacy annual/mixed-rate transfer histories.
  const explicit=events.length===1&&events[0].to_state?.initialStart===true?events[0].effective_month:null;
  const calendar=billing.sessionMonths(start),count=Math.min(Number(rate.annual_split_months),calendar.length);
  if(count){
   // Split the annual route rate over its configured session months first.
   // A later service start waives the earlier share instead of collecting the
   // entire annual price from the few remaining months.
   const split=billing.splitOpeningBalance(start,Number(rate.rate),count,calendar);
   const rows=split.map((r,i)=>({month:calendar[i],amount:explicit&&calendar[i]<explicit?0:r.amount,configured:true,route:state.name,routeKey:state.key,...(explicit&&calendar[i]<explicit?{serviceDisabled:true}:{})}));
   plan={months:rows,total:rows.reduce((n,r)=>n+Math.round(r.amount*100),0)/100,configured:true,partial:false};
  }
 }
 // Only auto route allocations are adjusted to the verified admission month;
 // older manually set balances/charges stay unchanged.
 if(autoSplit&&Array.isArray(plan?.months)&&s.admission_date){
  const admission=String(s.admission_date).slice(0,7);
  plan.months=plan.months.map(m=>m.month<admission?{...m,amount:0,configured:true,beforeAdmission:true}:m);
  const known=plan.months.filter(m=>m.configured&&m.amount!=null);
  plan.total=known.reduce((n,m)=>n+Math.round(Number(m.amount)*100),0)/100;
  plan.configured=known.length>0;plan.partial=known.length>0&&known.length<12;
 }
 return {amount:plan?.total??rateTotal(rate),configured:plan?.configured??!!rate,months:plan?.months??null,partial:!!plan?.partial};
}
// A pupil who joins after route setup, or enters a new session carrying
// that route forward, must inherit the saved plan before their first receipt.
// Do not write a history row from a read, or invent partial/legacy annual
// contracts; materialise the route-managed opening when a write is needed.
function currentCharge(start,events,s,rate,h,overrides=[]){
 const candidate=rate?.auto_opening!==false&&!h&&!overrides.length;
 let charge=effectiveFee(start,events,s,rate,!!h?.route_auto_split||candidate);
 const total=billing.completePlanTotal(charge.months),virtual=candidate&&total!==null;
 if(candidate&&!virtual)charge=effectiveFee(start,events,s,rate,false);
 return {...charge,openingBalance:virtual||rate?.auto_opening!==false&&h?.opening_balance_source==='route'&&!overrides.length&&total!==null?total:Number(h?.opening_balance||0),routeAutoSplit:!!h?.route_auto_split||virtual};
}
// Older saved monthly contracts may not yet have a breakdown. Recreate it
// only when the recorded route rate agrees with the saved session total.
function savedMonthlyPlan(start,h,rate,events=[]){
 if(Array.isArray(h?.billing_months))return h.billing_months;
 if(!h?.fee_configured||events.length||rate?.basis!=='monthly'||Math.round(rateTotal(rate)*100)!==Math.round(Number(h.annual_fee)*100))return null;
 return billing.billingPlan(start,[],{key:h.route_key,name:h.route_name,rate:{basis:'monthly',rate:Number(rate.rate),months:Number(rate.months)}})?.months||null;
}
async function studentMonthlyBalances(c,email,sid){
 const school=require('./school-data'),academic=require('./academic-session');
 const [student,years,payments,discounts,changes,rates,overrides]=await Promise.all([
  c.query('SELECT s.id,s.address,s."resultData",p.completed,p.admission_date::text,p.admission_date_precision FROM students s JOIN student_session_profiles p ON p.user_email=s.user_email AND p.student_id=s.id WHERE s.user_email=$1 AND s.id=$2',[email,sid]),
  c.query('SELECT * FROM transport_ledger_years WHERE user_email=$1 AND student_id=$2',[email,sid]),
  c.query("SELECT academic_year,id,payment_time,payment_date::text AS payment_date,billing_month,manual_allocations,amount FROM transport_ledger_payments WHERE user_email=$1 AND student_id=$2",[email,sid]),
  c.query('SELECT academic_year,month,amount FROM transport_ledger_month_discounts WHERE user_email=$1 AND student_id=$2',[email,sid]),
  c.query('SELECT id,start_year,changed_at,effective_month,from_state,to_state FROM transport_route_changes WHERE user_email=$1 AND student_id=$2 ORDER BY changed_at,id',[email,sid]),
  c.query('SELECT * FROM transport_route_rates WHERE user_email=$1 ORDER BY start_year DESC',[email]),
  c.query('SELECT academic_year,month,amount FROM transport_ledger_month_charges WHERE user_email=$1 AND student_id=$2',[email,sid])
 ]);
 return calculateStudentTransport(student.rows[0],years,payments,discounts,changes,rates,overrides);
}
function calculateStudentTransport(s,years,payments,discounts,changes,rates,overrides){
 const academic=require('./academic-session');
 if(!s)return [];
 const active=isTransport(s),current=academic.yearForDate(),byStart=y=>Number(String(y).slice(0,4));
 const starts=new Set([...years.rows,...payments.rows,...discounts.rows,...overrides.rows].map(r=>byStart(r.academic_year)));if(active)starts.add(current);
 const result=[];for(const year of [...starts].sort((a,b)=>b-a)){
  const h=years.rows.find(r=>byStart(r.academic_year)===year),events=changes.rows.filter(r=>r.start_year===year);
  const key=year===current&&active?routeKey(s.address):h?.route_key;
  const rate=rates.rows.find(r=>r.route_key===key&&r.start_year<=year);
  const entries=overrides.rows.filter(r=>byStart(r.academic_year)===year),charge=year===current&&active?currentCharge(year,events,s,rate,h,entries):null;
  const plan=charge?charge.months:savedMonthlyPlan(year,h,rate,events);
  const resolved=billing.applyMonthlyOverrides(year,plan,entries);
  const balances=billing.monthlyBalances(year,resolved,payments.rows.filter(r=>byStart(r.academic_year)===year),discounts.rows.filter(r=>byStart(r.academic_year)===year));
  const opening=charge?.openingBalance??Number(h?.opening_balance||0),fee_mode=require('./school-calendar').feeMode(year,require('./school-calendar').feeModes(),'transport'),configured=!!resolved||!!opening||!!h?.fee_configured;
  result.push({academic_year:yearLabel(year),opening_balance:opening,configured:!!resolved,...balances,fee_mode,...(fee_mode==='annual'?{annual_balance:billing.annualBalance(opening,payments.rows.filter(r=>byStart(r.academic_year)===year),discounts.rows.filter(r=>byStart(r.academic_year)===year),configured),months:[]}: {})});
 }
 return result;
}
// Record a real route-to-route transfer under the same school lock as the
// student's address edit. Existing records without a known transfer are left alone.
async function recordRouteChange(c,email,old,next,start,now=new Date(),startMonth=undefined){
 if(!old||!next)return null;
 const wasActive=isTransport(old),active=isTransport(next),explicit=startMonth!==undefined&&startMonth!==null;
 if(explicit&&(wasActive||!active))throw Object.assign(bad('Choose a transport start month only when enabling transport. Use Transport Fee History to correct a saved start.'),{studentValidation:true});
 if(!wasActive&&!active)return null;
 const from=wasActive?routeKey(old.address):'',to=active?routeKey(next.address):'';
 if(wasActive===active&&from===to)return null;
 const [prior,current]=await Promise.all([rateFor(c,email,from,start),rateFor(c,email,to,start)]);
 let initial=false;
 if(!wasActive&&active){
  const saved=await findYear(c,email,next.id,start),events=await routeEvents(c,email,next.id,start);
  initial=!events.length&&!saved?.fee_configured;
  if(initial&&!explicit)throw Object.assign(bad('Choose the first transport start month instead of assuming a service history.'),{studentValidation:true});
  if(explicit){await validateStartMonth(c,email,next.id,start,startMonth);if(events.some(e=>e.effective_month>startMonth))throw Object.assign(bad('Choose a start month on or after the last recorded transport change.'),{studentValidation:true});}
  if(saved?.fee_configured&&Number(saved.annual_fee)>0&&!events.length){
   // Older deployments did not record the OFF date. Preserve the known
   // saved obligation rather than assume the pupil was OFF since April.
   const nextFee=rateTotal(current);
   if(current?.basis!=='annual'||nextFee!==Number(saved.annual_fee))
    throw Object.assign(bad('Existing transport bill has no recorded service-off date. Reactivating now would change its historical charges. Keep the existing annual amount, or reconcile the existing bill before changing its basis or reactivate in the next academic session.',409),{transportBillingConflict:true});
  }
 }

 const effective=explicit?startMonth:billing.effectiveMonth(now),id=crypto.randomUUID();
 await c.query('INSERT INTO transport_route_changes(id,user_email,student_id,start_year,changed_at,effective_month,from_state,to_state) VALUES($1,$2,$3,$4,$5,$6,$7,$8)',
 [id,email,next.id,start,now,effective,routeState(old,prior),{...routeState(next,current),...(explicit&&initial?{initialStart:true}:{})}]);
 // Persist the final charge even when the new state disables transport,
 // rather than letting that roster edit hide or re-price historical months.
 if(active)await snapshotYear(c,email,next,start);
 else {
  const before=await findYear(c,email,next.id,start),label=before?.academic_year||yearLabel(start);
  const profile=(await c.query('SELECT admission_date::text FROM student_session_profiles WHERE user_email=$1 AND student_id=$2',[email,next.id])).rows[0];
  const charge=effectiveFee(start,await routeEvents(c,email,next.id,start),{...next,admission_date:profile?.admission_date},null,!!before?.route_auto_split);
  const amount=charge.months?charge.amount:(before?Number(before.annual_fee):rateTotal(prior));
  const configured=charge.months?charge.configured:(before?!!before.fee_configured:!!prior);
  const total=billing.completePlanTotal(charge.months);
  const opening=before?.opening_balance_source==='route'&&total!==null&&!(await c.query('SELECT 1 FROM transport_ledger_month_charges WHERE user_email=$1 AND student_id=$2 AND academic_year=$3 LIMIT 1',[email,next.id,label])).rowCount?total:Number(before?.opening_balance||0);
  await c.query(`INSERT INTO transport_ledger_years(user_email,student_id,academic_year,route_key,route_name,class_section,annual_fee,fee_configured,billing_months,opening_balance)
   VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) ON CONFLICT(user_email,student_id,academic_year) DO UPDATE SET
   annual_fee=excluded.annual_fee,fee_configured=excluded.fee_configured,billing_months=excluded.billing_months,opening_balance=excluded.opening_balance`,
   [email,next.id,label,from,tidy(old.address),old.classSection||'',amount,configured,charge.months?JSON.stringify(charge.months):null,opening]);
 }
 return {id,effective_month:effective};
}
async function findYear(c,email,id,start){
 return (await c.query('SELECT * FROM transport_ledger_years WHERE user_email=$1 AND student_id=$2 AND left(academic_year,4)=$3 ORDER BY academic_year LIMIT 1',[email,id,String(start)])).rows[0]||null;
}
// Called by the existing April rollover before class/fee changes. Also persists
// historically accurate route and rate information when current cash is recorded.
async function snapshotYear(c,email,s,start,{autoFill=false}={}){
 if(!isTransport(s))return null;
 const key=routeKey(s.address),name=tidy(s.address),rate=await rateFor(c,email,key,start);
 const prior=await findYear(c,email,s.id,start),label=prior?.academic_year||yearLabel(start);
 // First actual write or rollover should initialise a known route for a new ledger.
 autoFill=rate?.auto_opening!==false&&(autoFill||!prior);
 if(s.admission_date===undefined){
  const p=(await c.query('SELECT admission_date::text FROM student_session_profiles WHERE user_email=$1 AND student_id=$2',[email,s.id])).rows[0];
  s={...s,admission_date:p?.admission_date||null};
 }
 let custom=false;
 if(autoFill||prior?.opening_balance_source==='route')custom=!!(await c.query('SELECT 1 FROM transport_ledger_month_charges WHERE user_email=$1 AND student_id=$2 AND left(academic_year,4)=$3 LIMIT 1',[email,s.id,String(start)])).rowCount;
 // Before provenance existed, non-zero balances and any manual charge row
 // already identify a configured ledger. Honor recorded explicit zero edits too.
 const explicitZero=autoFill&&prior&&!custom&&!prior.opening_balance_source&&Number(prior.opening_balance)===0&&
  (await c.query("SELECT 1 FROM audit_events WHERE user_email=$1 AND student_id=$2 AND entity_type IN ('transport_opening_balance','transport_year') AND entity_id=$3 LIMIT 1",[email,s.id,label])).rowCount>0;
 const candidate=autoFill&&!custom&&!explicitZero&&(!prior||!prior.opening_balance_source&&Number(prior.opening_balance)===0);
 const events=await routeEvents(c,email,s.id,start);
 let autoSplit=!!prior?.route_auto_split,charge=effectiveFee(start,events,s,rate,autoSplit||candidate),opening=Number(prior?.opening_balance||0),source=prior?.opening_balance_source||null;
 const computed=billing.completePlanTotal(charge.months);
 if(candidate&&computed!==null){
  autoSplit=true;opening=computed;source='route';
 }else if(candidate&&!autoSplit){
  // Never fill a partial/unknown historical contract by guessing its months.
  charge=effectiveFee(start,events,s,rate,false);
 }
 if(rate?.auto_opening!==false&&source==='route'&&!custom&&!candidate){
  // Existing route-managed balances follow known defaults, including monthly
  // route transfers; manual overrides and opening amounts are not rewritten.
  const total=billing.completePlanTotal(charge.months);
  if(total!==null)opening=total;
  else if(charge.configured&&!charge.months&&rate?.basis==='annual')opening=charge.amount;
 }
 return (await c.query(`INSERT INTO transport_ledger_years
 (user_email,student_id,academic_year,route_key,route_name,class_section,annual_fee,fee_configured,billing_months,opening_balance,opening_balance_source,route_auto_split)
 VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12) ON CONFLICT(user_email,student_id,academic_year) DO UPDATE SET
 route_key=excluded.route_key,route_name=excluded.route_name,class_section=excluded.class_section,annual_fee=excluded.annual_fee,fee_configured=excluded.fee_configured,billing_months=excluded.billing_months,
 opening_balance=excluded.opening_balance,opening_balance_source=excluded.opening_balance_source,route_auto_split=excluded.route_auto_split
 RETURNING *`,[email,s.id,label,key,name,s.classSection||'',charge.amount,charge.configured,charge.months?JSON.stringify(charge.months):null,opening,source,autoSplit])).rows[0];
}
function install(route,writeAuditEvent){
 const school=require('./school-data'),academic=require('./academic-session');
 const modes=['Cash','UPI','PhonePe','Google Pay','Paytm','Bank Transfer','Cheque','Card','Other'];
 const yearStart=label=>{if(!school.yearOK(label))throw bad('Use consecutive academic years.');return Number(label.slice(0,4));};
 const current=()=>academic.yearForDate();
 const money=x=>{if(!['number','string'].includes(typeof x)||!school.money(x)||Number(x)<0||Number(x)>9999999999.99)throw bad('Enter a valid non-negative amount.');return Number(x);};
 const monthCount=x=>{if(!['number','string'].includes(typeof x)||!/^\d{1,2}$/.test(String(x))||Number(x)<1||Number(x)>12)throw bad('Choose a valid number of chargeable months.');return Number(x);};
 async function owned(c,email,id,allowArchived=false){
  const s=(await c.query('SELECT s.*,p.completed,p.start_year,p.admission_date::text,p.admission_date_precision FROM students s LEFT JOIN student_session_profiles p ON s.user_email=p.user_email AND s.id=p.student_id WHERE s.user_email=$1 AND s.id=$2',[email,id])).rows[0];
  if(!s){
   if(!allowArchived)throw bad('Student not found in this school.',404);
   const old=(await c.query('SELECT student_snapshot FROM transport_ledger_payments WHERE user_email=$1 AND student_id=$2 ORDER BY payment_date DESC,id DESC LIMIT 1',[email,id])).rows[0];
   const y=(await c.query('SELECT class_section FROM transport_ledger_years WHERE user_email=$1 AND student_id=$2 ORDER BY academic_year DESC LIMIT 1',[email,id])).rows[0];
   const d=(await c.query('SELECT 1 FROM transport_ledger_month_discounts WHERE user_email=$1 AND student_id=$2 LIMIT 1',[email,id])).rowCount;
   if(!old&&!y&&!d)throw bad('Student transport history not found in this school.',404);
   const snapshot=old?.student_snapshot||{};
   return {id,studentName:snapshot.name||'Deleted student · '+id,classSection:snapshot.class||y?.class_section||'',resultData:JSON.stringify({admitCardNo:snapshot.admission||''}),completed:true,archived:true};
  }
  const old=(await c.query('SELECT 1 FROM transport_ledger_years WHERE user_email=$1 AND student_id=$2 LIMIT 1',[email,id])).rowCount;
  if(!isTransport(s)&&!old)throw bad('This student does not have transportation enabled or payment history.',404);
  return s;
 }
 async function ensureYear(c,email,s,label){
  const y=yearStart(label);if(y>current())throw bad('Choose the current or a previous academic year.');
  const old=await findYear(c,email,s.id,y);
  if(y===current()&&isTransport(s))return snapshotYear(c,email,s,y);
  if(old)return old;
  // An explicitly created older folder is usable for late historical records,
  // but never invent a former route or fee.
  return (await c.query('INSERT INTO transport_ledger_years(user_email,student_id,academic_year) VALUES($1,$2,$3) RETURNING *',[email,s.id,yearLabel(y)])).rows[0];
 }
 const audit=async(req,c,s,action,entity,id,summary,beforeData,afterData)=>{
  const row=afterData?.academic_year?afterData:beforeData?.academic_year?beforeData:null;
  const cls=row?(await c.query('SELECT rf_fee_class($1,$2,$3,$4) AS class',[req.user.email,s.id,row.academic_year,row.student_snapshot?.class||null])).rows[0].class:s.classSection;
  return writeAuditEvent(req,{category:'fee',action,entityType:entity,entityId:id,studentId:s.id,studentName:s.studentName,classSection:cls,summary:'Transport · '+summary,beforeData,afterData},c);};
 const register=async(c,email,body,req)=>{
  await academic.ensure(c,email);
  const now=current(),year=req.query.year==null?now:Number(req.query.year);
  if(!Number.isInteger(year)||year<1000||year>now)throw bad('Choose a valid academic year.');
  const students=(await c.query('SELECT s.*,p.completed,p.admission_date::text,p.admission_date_precision FROM students s JOIN student_session_profiles p ON p.user_email=s.user_email AND p.student_id=s.id WHERE s.user_email=$1',[email])).rows;
  const years=(await c.query('SELECT *,rf_fee_class(user_email,student_id,academic_year,class_section) AS resolved_class FROM transport_ledger_years WHERE user_email=$1 AND left(academic_year,4)=$2',[email,String(year)])).rows;
  const hist=new Map(years.map(y=>[y.student_id,y]));
  const payments=(await c.query('SELECT student_id,SUM(amount) AS paid,MAX(id) AS latest FROM transport_ledger_payments WHERE user_email=$1 AND left(academic_year,4)=$2 GROUP BY student_id',[email,String(year)])).rows;
  // Collections follow the route recorded on each receipt, not the student's
  // current address. Aggregate per receipt holder without exposing vouchers.
  const collectionRows=(await c.query(`SELECT student_id,COALESCE(student_snapshot->>'route','') AS route_name,
    SUM(amount) AS amount,COUNT(*) AS receipts,
    (array_agg(rf_fee_class(user_email,student_id,academic_year,student_snapshot->>'class') ORDER BY payment_date DESC,payment_time DESC,id DESC))[1] AS resolved_class,
    (array_agg(student_snapshot ORDER BY payment_date DESC,payment_time DESC,id DESC))[1] AS snapshot
    FROM transport_ledger_payments WHERE user_email=$1 AND left(academic_year,4)=$2
    GROUP BY student_id,COALESCE(student_snapshot->>'route','')`,[email,String(year)])).rows;
  const monthlyPaymentRows=(await c.query(`SELECT student_id,COALESCE(student_snapshot->>'route','') AS route_name,to_char(payment_date,'YYYY-MM') AS month,
      SUM(amount) AS amount,COUNT(*) AS receipts FROM transport_ledger_payments WHERE user_email=$1 AND left(academic_year,4)=$2
      GROUP BY student_id,COALESCE(student_snapshot->>'route',''),to_char(payment_date,'YYYY-MM')`,[email,String(year)])).rows;
  const billingRows=(await c.query(`SELECT student_id,id,payment_time,payment_date::text AS payment_date,billing_month,manual_allocations,amount FROM transport_ledger_payments WHERE user_email=$1 AND left(academic_year,4)=$2`,[email,String(year)])).rows;
  const billingMonths=new Map();for(const row of billingRows){if(!billingMonths.has(row.student_id))billingMonths.set(row.student_id,[]);billingMonths.get(row.student_id).push(row);}
  const paymentMonths=new Map();
  for(const row of monthlyPaymentRows){if(!paymentMonths.has(row.student_id))paymentMonths.set(row.student_id,[]);paymentMonths.get(row.student_id).push(row);}
  const byReceiptRoute=new Map();
  for(const r of collectionRows){
   const key=routeKey(r.route_name),name=tidy(r.route_name),g=byReceiptRoute.get(key)||{routeKey:key,routeName:name,paidCents:0,receipts:0,students:new Map()};
   const cents=Math.round(Number(r.amount)*100),id=r.student_id,snap=r.snapshot||{},person=g.students.get(id)||{
    id,studentName:snap.name||'Student '+id,classSection:r.resolved_class||'',admitCardNo:snap.admission||'',paidCents:0,receipts:0};
   g.paidCents+=cents;g.receipts+=Number(r.receipts);person.paidCents+=cents;person.receipts+=Number(r.receipts);
   g.students.set(id,person);byReceiptRoute.set(key,g);
  }
  const routeCollections=[...byReceiptRoute.values()].map(g=>({routeKey:g.routeKey,routeName:g.routeName,paid:g.paidCents/100,receipts:g.receipts,
   students:[...g.students.values()].map(r=>({id:r.id,studentName:r.studentName,classSection:r.classSection,admitCardNo:r.admitCardNo,paid:r.paidCents/100,receipts:r.receipts}))}));
  // Keep session-wide collection figures for old reports, and expose the
  // original receipt route's actual cash for the selected calendar month.
  const monthlyCollections={};
  for(const group of routeCollections)for(const person of group.students){
   for(const row of (paymentMonths.get(person.id)||[]).filter(r=>routeKey(r.route_name)===group.routeKey)){
    const list=monthlyCollections[row.month]||(monthlyCollections[row.month]=[]);
    let route=list.find(r=>r.routeKey===group.routeKey);if(!route){route={routeKey:group.routeKey,routeName:group.routeName,paid:0,receipts:0,students:[]};list.push(route);}
    const amount=Number(row.amount),receipts=Number(row.receipts);route.paid=Math.round((route.paid+amount)*100)/100;route.receipts+=receipts;route.students.push({...person,paid:amount,receipts});
   }
  }
  const discounts=(await c.query("SELECT student_id,SUM(amount) AS discount,json_agg(json_build_object('month',month,'amount',amount) ORDER BY MOD(month::int-COALESCE((SELECT academic_start_month FROM user_settings WHERE email=$1),4)+12,12)) FILTER(WHERE amount>0) AS months FROM transport_ledger_month_discounts WHERE user_email=$1 AND left(academic_year,4)=$2 GROUP BY student_id",[email,String(year)])).rows;
  const overrideRows=(await c.query('SELECT student_id,month,amount FROM transport_ledger_month_charges WHERE user_email=$1 AND left(academic_year,4)=$2',[email,String(year)])).rows,overrideMap=new Map();
  for(const row of overrideRows){if(!overrideMap.has(row.student_id))overrideMap.set(row.student_id,[]);overrideMap.get(row.student_id).push(row);}
  const paid=new Map(payments.map(p=>[p.student_id,p])),disc=new Map(discounts.map(d=>[d.student_id,d]));
  const rates=(await c.query('SELECT DISTINCT ON(route_key) route_key,route_name,start_year,basis,rate,months,annual_split_months,auto_opening FROM transport_route_rates WHERE user_email=$1 AND start_year<=$2 ORDER BY route_key,start_year DESC',[email,year])).rows;
  const rateMap=new Map(rates.map(r=>[r.route_key,r])),rows=[];
  const eventRows=(await c.query('SELECT id,student_id,start_year,changed_at,effective_month,from_state,to_state FROM transport_route_changes WHERE user_email=$1 AND start_year=$2 ORDER BY changed_at,id',[email,year])).rows;
  const changes=new Map();for(const e of eventRows){if(!changes.has(e.student_id))changes.set(e.student_id,[]);changes.get(e.student_id).push(e);}
  for(const s of students){
   const active=year===now&&isTransport(s),h=hist.get(s.id);
   if(!active&&!h)continue;
   const key=active?routeKey(s.address):h.route_key,name=active?tidy(s.address):h.route_name,r=rateMap.get(key),d=disc.get(s.id),p=paid.get(s.id);
   const events=changes.get(s.id)||[],overrides=overrideMap.get(s.id)||[],charge=active?currentCharge(year,events,s,r,h,overrides):{amount:Number(h.annual_fee),configured:!!h.fee_configured,months:savedMonthlyPlan(year,h,r,events),partial:h.billing_months?.some(m=>!m.configured)&&h.billing_months?.some(m=>m.configured)};
   const plan=billing.applyMonthlyOverrides(year,charge.months,overrides),total=billing.completePlanTotal(plan);
   rows.push({id:s.id,studentName:s.studentName,fatherName:s.fatherName,admitCardNo:JSON.parse(s.resultData||'{}').admitCardNo||'',classSection:active?s.classSection:h.resolved_class,
    routeKey:key,routeName:name,historyOnly:year===now&&!active,openingBalance:charge.openingBalance??Number(h?.opening_balance||0),
    feeAmount:total??charge.amount,configured:total!==null||charge.configured,billingSplit:!!plan,feePartial:!!charge.partial,
    paid:Number(p?.paid||0),latestPaymentId:p?.latest||null,discount:Number(d?.discount||0),discountMonths:d?.months||[],monthly:billing.monthlyBalances(year,plan,billingMonths.get(s.id)||[],d?.months||[])});
  }
  // A removed roster entry never removes its original financial records.
  // Include archived students separately, without reconfiguring their rates.
  const archived=(await c.query(`
   WITH ids AS (
    SELECT student_id FROM transport_ledger_years WHERE user_email=$1 AND left(academic_year,4)=$2
    UNION SELECT student_id FROM transport_ledger_payments WHERE user_email=$1 AND left(academic_year,4)=$2
    UNION SELECT student_id FROM transport_ledger_month_discounts WHERE user_email=$1 AND left(academic_year,4)=$2
   )
   SELECT ids.student_id,r.student_snapshot,rf_fee_class($1,ids.student_id,$2||'-'||($2::integer+1)::text,CASE WHEN left(r.academic_year,4)=$2 THEN r.student_snapshot->>'class' END) AS resolved_class FROM ids
   LEFT JOIN LATERAL(SELECT student_snapshot,academic_year FROM transport_ledger_payments p WHERE p.user_email=$1 AND p.student_id=ids.student_id AND p.student_snapshot IS NOT NULL
    ORDER BY (left(p.academic_year,4)=$2) DESC,p.payment_date DESC,p.id DESC LIMIT 1) r ON TRUE
   WHERE NOT EXISTS(SELECT 1 FROM students s WHERE s.user_email=$1 AND s.id=ids.student_id)
  `,[email,String(year)])).rows;
  for(const a of archived){
   const h=hist.get(a.student_id),p=paid.get(a.student_id),d=disc.get(a.student_id),snap=a.student_snapshot||{};
   const plan=billing.applyMonthlyOverrides(year,savedMonthlyPlan(year,h,rateMap.get(h?.route_key),changes.get(a.student_id)||[]),overrideMap.get(a.student_id)||[]),total=billing.completePlanTotal(plan);
   rows.push({id:a.student_id,studentName:snap.name||'Deleted student · '+a.student_id,fatherName:'',admitCardNo:snap.admission||'',
    classSection:h?.resolved_class||a.resolved_class||'',routeKey:h?.route_key||routeKey(snap.route),routeName:h?.route_name||snap.route||'',
    historyOnly:true,archived:true,openingBalance:Number(h?.opening_balance||0),feeAmount:total??Number(h?.annual_fee||0),configured:total!==null||!!h?.fee_configured,billingSplit:!!plan,feePartial:!!(h?.billing_months?.some(m=>!m.configured)&&h?.billing_months?.some(m=>m.configured)),paid:Number(p?.paid||0),latestPaymentId:p?.latest||null,
    discount:Number(d?.discount||0),discountMonths:d?.months||[],monthly:billing.monthlyBalances(year,plan,billingMonths.get(a.student_id)||[],d?.months||[])});
  }
  const prior=(await c.query(`SELECT left(academic_year,4)::integer AS y FROM transport_ledger_years WHERE user_email=$1
   UNION SELECT left(academic_year,4)::integer FROM transport_ledger_payments WHERE user_email=$1
   UNION SELECT left(academic_year,4)::integer FROM transport_ledger_month_discounts WHERE user_email=$1 ORDER BY y DESC`,[email])).rows.map(x=>x.y);
  const carry=await require('./fee-session-close').previous(c,email,year);
  for(const r of rows)r.previous=(carry.get(r.id)?.transport||0)/100;
  await require('./fee-notices').counts(c,email,'transport',rows,year);
  return {feeMode:require('./school-calendar').feeMode(year,require('./school-calendar').feeModes(),'transport'),currentYear:now,year,years:[...new Set([now,...prior])].filter(y=>y<=now),students:rows,rates,routeCollections,monthlyCollections};
 };
 route('get','transport-ledger/register',register);
 require('./fee-session-close').install(route,register,writeAuditEvent);
 require('./last-year-due').install(route,register,writeAuditEvent,(...args)=>recordPayment(...args));
 route('get','fee-ledger/overview',(c,email,body,req)=>require('./fee-accounts').overview(c,email,body,req,register));
 route('delete','fee-ledger/:studentId/payments/:paymentId',async(c,email,body,req)=>{
  const sid=req.params.studentId,id=req.params.paymentId;
  if(!/^\d+$/.test(id))throw bad('Invalid payment.');
  // A regular fee payment belongs to the school ledger even if the pupil
  // never used transport. Scope the original receipt to the same school and
  // student; preserve its saved identity for an archived student.
  const s=(await c.query('SELECT id,"studentName","classSection" FROM students WHERE user_email=$1 AND id=$2',[email,sid])).rows[0];
  const r=await require('./fee-accounts').reverse(c,email,sid,id,'school',body);
  await writeAuditEvent(req,{category:'fee',action:'edited',entityType:'receipt_reversal',entityId:id,studentId:sid,studentName:s?.studentName||r.student_snapshot?.name,classSection:s?.classSection||r.student_snapshot?.class,summary:(body.state||'CANCELLED')+' · '+r.receipt_no+' · ₹'+r.amount+' · '+body.reason,beforeData:r,afterData:{reason:body.reason,state:body.state||'CANCELLED'}},c);
  return {success:true,deletedPaymentId:id};
 });
 const saveRouteFee=async(c,email,body,req)=>{
  await academic.ensure(c,email);
  const key=routeKey(body.routeKey),year=Number(body.year),basis=body.basis,rate=money(body.rate),months=monthCount(basis==='monthly'?body.months:body.months===undefined?12:body.months);
  if(!key||key.length>1000||year!==current()||!['annual','monthly'].includes(basis)||!Number.isInteger(months)||months<1||months>12||(basis==='monthly'?rate*months:rate)>9999999999.99)
   throw bad('Choose a current route and valid annual or monthly fee.');
  const students=(await c.query('SELECT s.*,p.completed,p.admission_date::text,p.admission_date_precision FROM students s JOIN student_session_profiles p ON p.user_email=s.user_email AND p.student_id=s.id WHERE s.user_email=$1',[email])).rows.filter(s=>isTransport(s)&&routeKey(s.address)===key);
  if(!students.length)throw bad('No active transport students on this route.',404);
  const name=tidy(students[0].address),before=await rateFor(c,email,key,year);
  if(!before||before.basis!==basis){
   const conflict=(await c.query(`SELECT 1 FROM transport_route_changes WHERE user_email=$1 AND start_year=$2
    AND (from_state->>'key'=$3 OR to_state->>'key'=$3)
    AND ($4::boolean OR EXISTS(SELECT 1 FROM transport_route_changes other
     WHERE other.user_email=$1 AND other.start_year=$2 AND other.student_id=transport_route_changes.student_id
     AND (other.from_state->'rate'->>'basis'<>$5 OR other.to_state->'rate'->>'basis'<>$5))) LIMIT 1`,[email,year,key,!!before,basis])).rowCount;
   if(conflict){
    const equivalent=before?.basis==='annual'&&basis==='monthly'&&Math.round(Number(before.rate)*100)===Math.round(rate*months*100);
    const known=(await c.query(`SELECT 1 FROM transport_route_changes e WHERE e.user_email=$1 AND e.start_year=$2
      AND (e.from_state->'rate'->>'basis' IS NOT NULL OR e.to_state->'rate'->>'basis' IS NOT NULL
        OR COALESCE(e.from_state->>'key','')<>'' OR COALESCE(e.to_state->>'key','') NOT IN ('',$3)
        OR e.from_state->>'enabled'='false' OR e.to_state->>'enabled'='false')
      AND EXISTS(SELECT 1 FROM transport_route_changes x WHERE x.user_email=e.user_email AND x.student_id=e.student_id AND x.start_year=e.start_year
      AND (x.from_state->>'key'=$3 OR x.to_state->>'key'=$3)) LIMIT 1`,[email,year,key])).rowCount;
    if(!equivalent||known)throw bad('Cannot change the billing basis with recorded historical rates. Use Edit Monthly Fee for the exact month instead, or configure the new basis next session.',409);
   }
  }
  if(body.autoOpening!==undefined&&typeof body.autoOpening!=='boolean')throw bad('Choose automatic or manual opening.');
  const autoOpening=body.autoOpening??before?.auto_opening??true;
  const after=(await c.query(`INSERT INTO transport_route_rates(user_email,route_key,start_year,route_name,basis,rate,months,annual_split_months,auto_opening) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9)
   ON CONFLICT(user_email,route_key,start_year) DO UPDATE SET route_name=excluded.route_name,basis=excluded.basis,rate=excluded.rate,months=excluded.months,annual_split_months=excluded.annual_split_months,auto_opening=excluded.auto_opening RETURNING *`,[email,key,year,name,basis,rate,months,basis==='annual'?months:null,autoOpening])).rows[0];
  // Initialize only pupils without both an opening amount and custom split;
  // snapshots preserve existing manual values and every actual receipt.
  let initialized=0,unchanged=0;
  for(const s of students){
   const previous=await findYear(c,email,s.id,year),saved=await snapshotYear(c,email,s,year,{autoFill:true});
   if(saved.opening_balance_source==='route'&&previous?.opening_balance_source!=='route')initialized++;
   else unchanged++;
  }
  if(!before||before.auto_opening!==autoOpening||Number(before.rate)!==rate||before.basis!==basis||before.months!==months||before.annual_split_months!==after.annual_split_months||initialized)
   await writeAuditEvent(req,{category:'fee',action:'edited',entityType:'transport_route_fee',entityId:key,summary:'Transport route fee set · '+name+' · ₹'+rate+' '+basis,beforeData:before,afterData:after},c);
  return {success:true,rate:after,annualFee:rateTotal(after),initialized,unchanged};
 };
 route('put','transport-ledger/route-fee',saveRouteFee);
 // Import only missing, explicitly reviewed rates. The school transaction lock
 // prevents another administrator changing a route between checking and saving.
 route('post','transport-ledger/routes/import',async(c,email,body,req)=>{
   const rows=body.rows;if(!Array.isArray(rows)||!rows.length||rows.length>500)throw bad('Choose 1 to 500 route rate rows.');
   const result={added:0,skipped:0,rejected:0,errors:[]},seen=new Set();
   for(const [i,r] of rows.entries()){
     await c.query('SAVEPOINT route_import_row');
     try{
       if(!r||typeof r!=='object'||Array.isArray(r))throw bad('Invalid row.');
       const key=routeKey(r.routeKey),year=yearStart(r.academicYear),basis=r.basis,rate=money(r.rate),months=monthCount(r.months);
       const auto=r.autoOpening;if(auto!==true&&auto!==false&&auto!=='true'&&auto!=='false')throw bad('Choose true or false for automatic opening.');
       const autoOpening=String(auto)==='true';
       if(year!==current()||!key||!['annual','monthly'].includes(basis))throw bad('Only current-session active route rates can be imported.');
       if(seen.has(key))throw bad('Duplicate route in this file.');seen.add(key);
       const old=(await c.query('SELECT * FROM transport_route_rates WHERE user_email=$1 AND route_key=$2 AND start_year=$3',[email,key,year])).rows[0];
       if(old){
         if(old.basis!==basis||Number(old.rate)!==rate||Number(basis==='annual'?old.annual_split_months||old.months:old.months)!==months||old.auto_opening!==autoOpening)
           throw bad('Route already has a different rate. Review it manually; nothing overwritten.');
         result.skipped++;
       }else{await saveRouteFee(c,email,{routeKey:key,year,basis,rate,months,autoOpening},req);result.added++;}
       await c.query('RELEASE SAVEPOINT route_import_row');
     }catch(error){
       await c.query('ROLLBACK TO SAVEPOINT route_import_row');await c.query('RELEASE SAVEPOINT route_import_row');
       if(!error.status)throw error;
       result.rejected++;result.errors.push('Row '+(i+1)+': '+error.message);
     }
   }
   return result;
 });

 route('get','transport-ledger/:studentId',async(c,email,body,req)=>{
  await academic.ensure(c,email);
  const s=await owned(c,email,req.params.studentId,true);
  const fields=req.query.compact==='1'?`id,user_email,student_id,academic_year,payment_date,payment_time,amount,payment_mode,transaction_id,remarks,receipt_no,request_key,student_snapshot,created_at,billing_month,manual_allocations,receipt_versions->0->'batch' AS original_batch,voucher_data IS NOT NULL AND voucher_data <> '' AS "hasVoucher"`:'*';
  const [ys,ps,ds,cs]=await Promise.all([
   c.query(`SELECT *,rf_fee_class(user_email,student_id,academic_year,class_section) AS resolved_class FROM transport_ledger_years WHERE user_email=$1 AND student_id=$2 ORDER BY academic_year DESC`,[email,s.id]),
   c.query(`SELECT ${fields},COALESCE(jsonb_array_length(receipt_versions),0) AS version,rf_fee_class(user_email,student_id,academic_year,student_snapshot->>'class') AS resolved_class FROM transport_ledger_payments WHERE user_email=$1 AND student_id=$2 ORDER BY payment_date DESC,payment_time DESC,id DESC`,[email,s.id]),
   c.query('SELECT * FROM transport_ledger_month_discounts WHERE user_email=$1 AND student_id=$2 ORDER BY academic_year DESC,month',[email,s.id]),
   c.query('SELECT academic_year,month,amount FROM transport_ledger_month_charges WHERE user_email=$1 AND student_id=$2',[email,s.id])]);
  const years=ys.rows.map(y=>({...y,class_section:y.resolved_class||''})),charges=cs.rows;
  if(isTransport(s)){
   const now=current(),key=routeKey(s.address),r=await rateFor(c,email,key,now);
   let y=years.find(y=>y.academic_year.slice(0,4)===String(now));
   const charge=currentCharge(now,await routeEvents(c,email,s.id,now),s,r,y,charges.filter(x=>Number(x.academic_year.slice(0,4))===now));
   if(!y){y={academic_year:yearLabel(now),opening_balance:charge.openingBalance,route_auto_split:charge.routeAutoSplit,automatic:true};years.unshift(y);}
   if(y.opening_balance_source==='route')y.automatic=true;
   Object.assign(y,{class_section:s.classSection,route_key:key,route_name:tidy(s.address),opening_balance:charge.openingBalance,annual_fee:charge.amount,fee_configured:charge.configured,billing_months:charge.months});
  }
  if(s.archived)for(const p of [...ps.rows,...ds.rows])if(!years.some(y=>y.academic_year===p.academic_year))years.push({academic_year:p.academic_year,opening_balance:0,route_name:p.student_snapshot?.route||'',class_section:p.resolved_class||'',fee_configured:false,automatic:true});
  const allChanges=(await c.query('SELECT id,start_year,changed_at,effective_month,from_state,to_state FROM transport_route_changes WHERE user_email=$1 AND student_id=$2 ORDER BY changed_at,id',[email,s.id])).rows;
  for(const y of years){
   const start=Number(y.academic_year.slice(0,4));y.route_changes=allChanges.filter(r=>r.start_year===start);
   const rate=await rateFor(c,email,y.route_key,start);
   if(!Array.isArray(y.billing_months))y.billing_months=savedMonthlyPlan(start,y,rate,y.route_changes);
   const entries=charges.filter(r=>Number(r.academic_year.slice(0,4))===start);
   const plan=billing.applyMonthlyOverrides(start,y.billing_months,entries),total=billing.completePlanTotal(plan);
   y.opening_month_count=(entries.length===12&&entries.filter(r=>Number(r.amount)>0).length)||
    (y.route_auto_split&&plan?.filter(r=>Number(r.amount)>0).length)||
    (y.route_auto_split&&plan?.filter(r=>r.configured&&!r.beforeAdmission&&!r.serviceDisabled).length)||
    (rate?.basis==='monthly'?Number(rate.months):Number(rate?.annual_split_months||12));
   if(total!==null){y.annual_fee=total;y.fee_configured=true;y.billing_months=plan;}
   y.admission_date=s.admission_date||null;
   y.admission_date_precision=s.admission_date_precision||'day';
   y.opening_eligible_months=eligibleTransportMonths(start,s.admission_date,y.billing_months||[]);
   y.opening_max_months=y.opening_eligible_months.length;
   y.transport_start=startInformation(start,s,y.route_changes,y,!!entries.length);
   y.fee_mode=require('./school-calendar').feeMode(start,require('./school-calendar').feeModes(),'transport');
   const payments=ps.rows.filter(p=>Number(p.academic_year.slice(0,4))===start),discounts=ds.rows.filter(d=>Number(d.academic_year.slice(0,4))===start);
   y.monthly_balances=billing.monthlyBalances(start,plan,payments,discounts);
   if(y.fee_mode==='annual')y.annual_balance=billing.annualBalance(y.opening_balance,payments,discounts,!!y.fee_configured||!!Number(y.opening_balance));
  }
  const monthly_receipts=require('./receipt-allocations').byYears(years,ps.rows,'transport');
  return {notices:await require('./fee-notices').list(c,email,'transport',s.id),years,payments:ps.rows,monthly_receipts,cash_groups:require('./payment-history').groups(ps.rows,monthly_receipts,'transport'),discounts:ds.rows,charges,feeType:'transport',archived:!!s.archived};
 });
 route('put','transport-ledger/:studentId/transport-start/:academicYear',async(c,email,body,req)=>{
  const s=await owned(c,email,req.params.studentId),year=yearStart(req.params.academicYear);
  const [old,events,overrides]=await Promise.all([findYear(c,email,s.id,year),routeEvents(c,email,s.id,year),c.query('SELECT 1 FROM transport_ledger_month_charges WHERE user_email=$1 AND student_id=$2 AND left(academic_year,4)=$3 LIMIT 1',[email,s.id,String(year)])]);
  const info=startInformation(year,s,events,old,!!overrides.rowCount),selected=body.effectiveMonth;
  if(!info.canEdit)throw bad(info.reason,409);
  if(body.confirm!==true||!Object.hasOwn(body,'expectedEventId')||body.expectedEventId!==info.eventId||body.expectedMonth!==info.month)throw bad('The transport start changed. Refresh its history and confirm the correction.',409);
  await validateStartMonth(c,email,s.id,year,selected);
  if(selected<info.min||selected>info.max)throw bad('Select a month from '+info.min+' to '+info.max+'. Later route changes cannot be overwritten.');
  // Protect recorded historical settlements if the chosen start moves later.
  if(selected>info.month){
   const past=(await c.query(`SELECT 1 FROM transport_ledger_payments WHERE user_email=$1 AND student_id=$2 AND left(academic_year,4)=$3 AND COALESCE(billing_month,to_char(payment_date,'YYYY-MM'))<$4
    UNION ALL SELECT 1 FROM transport_ledger_month_discounts WHERE user_email=$1 AND student_id=$2 AND left(academic_year,4)=$3 AND amount>0 AND month=ANY($5::text[]) LIMIT 1`,[email,s.id,String(year),selected,billing.sessionMonths(year).filter(m=>m<selected).map(m=>m.slice(5))])).rowCount;
   if(past)throw bad('Earlier receipts or discounts already exist. Moving the start later would invalidate their months.',409);
  }
  const prior=events[0];
  let eventId=prior?.id;
  if(prior){
   await c.query('UPDATE transport_route_changes SET effective_month=$4,to_state=to_state||$5::jsonb WHERE user_email=$1 AND student_id=$2 AND id=$3',[email,s.id,prior.id,selected,JSON.stringify({initialStart:true})]);
  }else{
   const rate=await rateFor(c,email,routeKey(s.address),year);eventId=crypto.randomUUID();
   await c.query('INSERT INTO transport_route_changes(id,user_email,student_id,start_year,changed_at,effective_month,from_state,to_state) VALUES($1,$2,$3,$4,NOW(),$5,$6,$7)',[eventId,email,s.id,year,selected,{enabled:false,key:'',name:'',rate:null},{...routeState(s,rate),initialStart:true}]);
  }
  const saved=await snapshotYear(c,email,s,year,{autoFill:true});
  await audit(req,c,s,'edited','transport_start_month',eventId,'Transport start month corrected to '+selected+'; original receipts unchanged',{startMonth:info.month,academic_year:yearLabel(year),opening_balance:old?.opening_balance??null},{startMonth:selected,academic_year:yearLabel(year),opening_balance:saved?.opening_balance??null});
  return {success:true,year:saved,startMonth:selected};
 });
 async function splitOpening(c,email,s,y,amount,requested){
  if(requested===undefined)return; // legacy callers can retain carry-forward semantics
  const start=yearStart(y.academic_year),count=monthCount(requested);
  const profile=(await c.query('SELECT admission_date::text AS admission_date,admission_date_precision FROM student_session_profiles WHERE user_email=$1 AND student_id=$2',[email,s.id])).rows[0];
  const plan=y.billing_months||[],available=eligibleTransportMonths(start,profile?.admission_date,plan);
  let split;try{split=billing.splitOpeningBalance(start,amount,count,available);}catch(e){throw bad(e.message+(profile?.admission_date?(profile.admission_date_precision==='month'?' Admission month: '+profile.admission_date.slice(0,7):' Admission date: '+profile.admission_date)+'; months before admission cannot be charged.':'')+' Eligible transport months: '+(available.join(', ')||'none')+'.');}
  // Explicit opening-balance allocation replaces previously customized month
  // charges for this session; all receipts, discounts and routes stay intact.
  await c.query(`INSERT INTO transport_ledger_month_charges(user_email,student_id,academic_year,month,amount)
   SELECT $1,$2,$3,x.month,x.amount FROM jsonb_to_recordset($4::jsonb) AS x(month text,amount numeric)
   ON CONFLICT(user_email,student_id,academic_year,month) DO UPDATE SET amount=excluded.amount`,
   [email,s.id,y.academic_year,JSON.stringify(split)]);
 }
 route('post','transport-ledger/:studentId/years',async(c,email,body,req)=>{
  const s=await owned(c,email,req.params.studentId),start=yearStart(body.academicYear),amount=money(body.openingBalance===undefined?0:body.openingBalance);
  if(await findYear(c,email,s.id,start))throw bad('This academic year folder already exists.',409);
  await school.validateFeeAllocation(c,email,s.id,body.academicYear);
  if(body.automatic===true&&(amount!==0||body.chargeableMonths!==undefined))throw bad('An automatic session cannot have a separate manual fee amount.');
  const y=await ensureYear(c,email,s,body.academicYear);
  if(body.automatic===true){await audit(req,c,s,'created','transport_year',y.academic_year,'Automatic academic year created',null,y);return {year:y};}
  await splitOpening(c,email,s,y,amount,body.chargeableMonths);
  const saved=(await c.query(`UPDATE transport_ledger_years SET opening_balance=$4,opening_balance_source='manual' WHERE user_email=$1 AND student_id=$2 AND academic_year=$3 RETURNING *`,[email,s.id,y.academic_year,amount])).rows[0];
  await audit(req,c,s,'created','transport_year',y.academic_year,'Academic year created',null,saved);return {year:saved};
 });
 route('patch','transport-ledger/:studentId/years/:academicYear',async(c,email,body,req)=>{
  const s=await owned(c,email,req.params.studentId),amount=money(body.openingBalance),label=req.params.academicYear;
  const before=await findYear(c,email,s.id,yearStart(label));
  if(!before||(amount!==0&&Number(before.opening_balance)!==amount))await school.validateFeeAllocation(c,email,s.id,label);
  const y=await ensureYear(c,email,s,label);
  await splitOpening(c,email,s,y,amount,body.chargeableMonths);
  const saved=(await c.query(`UPDATE transport_ledger_years SET opening_balance=$4,opening_balance_source='manual' WHERE user_email=$1 AND student_id=$2 AND academic_year=$3 RETURNING *`,[email,s.id,y.academic_year,amount])).rows[0];
  if(Number(y.opening_balance)!==amount||body.chargeableMonths!==undefined)await audit(req,c,s,'edited','transport_opening_balance',y.academic_year,'Opening balance updated',y,saved);return {year:saved};
 });
 route('put','transport-ledger/:studentId/monthly-fee/:academicYear/:month',async(c,email,body,req)=>{
  const s=await owned(c,email,req.params.studentId),label=req.params.academicYear,month=req.params.month,start=yearStart(label),amount=money(body.amount);
  if(!/^(0[1-9]|1[0-2])$/.test(month)||start>current())throw bad('Choose a valid transport billing month.');
  const old=await findYear(c,email,s.id,start);
  const before=old?(await c.query('SELECT * FROM transport_ledger_month_charges WHERE user_email=$1 AND student_id=$2 AND academic_year=$3 AND month=$4',[email,s.id,old.academic_year,month])).rows[0]:null;
  if(!before||Number(before.amount)!==amount)await school.validateFeeAllocation(c,email,s.id,label,month);
  if(!old&&start!==current())throw bad('Open an existing transport session first.',404);
  const y=await ensureYear(c,email,s,label);
  const saved=(await c.query(`INSERT INTO transport_ledger_month_charges(user_email,student_id,academic_year,month,amount) VALUES($1,$2,$3,$4,$5)
   ON CONFLICT(user_email,student_id,academic_year,month) DO UPDATE SET amount=excluded.amount RETURNING *`,[email,s.id,y.academic_year,month,amount])).rows[0];
  if(!before||Number(before.amount)!==amount)await audit(req,c,s,before?'edited':'added','transport_month_charge',y.academic_year+'-'+month,'Monthly transport fee set · ₹'+amount,before,saved);
  return {charge:saved};
 });
 route('put','transport-ledger/:studentId/discounts/:academicYear/:month',async(c,email,body,req)=>{
  const s=await owned(c,email,req.params.studentId),amount=money(body.amount),month=req.params.month;
  if(!/^(0[1-9]|1[0-2])$/.test(month))throw bad('Choose a valid month.');
  const label=req.params.academicYear,old=await findYear(c,email,s.id,yearStart(label));
  const before=old?(await c.query('SELECT * FROM transport_ledger_month_discounts WHERE user_email=$1 AND student_id=$2 AND academic_year=$3 AND month=$4',[email,s.id,old.academic_year,month])).rows[0]:null;
  const annual=require('./school-calendar').annual(label,'transport');
  if(annual&&month!==billing.sessionMonths(yearStart(label))[0].slice(5)&&(!before||amount!==0))throw bad('Annual discounts belong to the session, not an individual month.');
  if(!before||(amount!==0&&Number(before.amount)!==amount))await school.validateFeeAllocation(c,email,s.id,label,annual?null:month);
  const y=await ensureYear(c,email,s,label),args=[email,s.id,y.academic_year,month];
  if(amount>Number(before?.amount||0)){
   const other=(await c.query('SELECT COALESCE(sum(amount),0) AS total FROM transport_ledger_month_discounts WHERE user_email=$1 AND student_id=$2 AND academic_year=$3 AND month<>$4',args)).rows[0];
   if(Math.round(amount*100)+Math.round(Number(other.total)*100)>Math.round(Number(y.opening_balance||0)*100))throw bad('Discounts cannot exceed the transport opening balance.');
  }
  const saved=(await c.query(`INSERT INTO transport_ledger_month_discounts(user_email,student_id,academic_year,month,amount,approval) VALUES($1,$2,$3,$4,$5,$6)
   ON CONFLICT(user_email,student_id,academic_year,month) DO UPDATE SET amount=excluded.amount,approval=excluded.approval,updated_at=NOW() RETURNING *`,[...args,amount,require('./fee-accounts').approval(body,email)])).rows[0];
  await audit(req,c,s,before?'edited':'added','transport_month_discount',y.academic_year+'-'+month,(annual?'Annual discount ₹':'Monthly discount ₹')+amount,before,saved);
  return {discount:saved};
 });
 async function add(c,email,s,body,req,importing=false){
  receiptIdentity.assertFeeType(body,'transport');
  const requested=body.academicYear??body.academic_year??school.academicYearForDate(body.paymentDate??body.payment_date);
  school.normalizeFeePayment({...body,academicYear:requested});
  // An inactive pupil can settle a recorded transport session, not create a
  // new obligation for a route they no longer use.
  if(!isTransport(s)){
   const start=String(yearStart(requested));
   const recorded=await c.query(`SELECT 1 FROM transport_ledger_years WHERE user_email=$1 AND student_id=$2 AND left(academic_year,4)=$3
    UNION SELECT 1 FROM transport_ledger_payments WHERE user_email=$1 AND student_id=$2 AND left(academic_year,4)=$3
    UNION SELECT 1 FROM transport_ledger_month_discounts WHERE user_email=$1 AND student_id=$2 AND left(academic_year,4)=$3 LIMIT 1`,[email,s.id,start]);
   if(!recorded.rowCount)throw bad('This student no longer uses transportation. Select a recorded transport session with existing history.');
  }
  const y=await ensureYear(c,email,s,requested),values=school.normalizeFeePayment({...body,academicYear:y.academic_year});
  const billingMonth=require("./monthly-receipts").monthFor(body,values[0]);
  const manual=importing?require('./payment-history').importedAllocations(body,values[0],values[3]):null;
  const importedIdentity=importing?school.importedStudentSnapshot(body,s.id):null;
  const requestId=!importing&&body.requestId?String(body.requestId):null;
  const receipt=importing?receiptIdentity.importedReceiptNumber(body,'transport'):'';
  if((requestId?.length||0)>120||receipt.length>160||receipt.includes('\\0'))throw bad('Invalid payment or receipt identifier.');
  if(importing&&!/^TF-/i.test(receipt))throw bad('Use an exported transportation receipt ID (TF-).');
  const old=importing?await receiptIdentity.findImportedReceipt(c,email,'transport',receipt):
    requestId?(await c.query('SELECT * FROM transport_ledger_payments WHERE user_email=$1 AND student_id=$2 AND request_key=$3',[email,s.id,requestId])).rows[0]:null;
  if(old){
   if(old.student_id!==s.id||(old.billing_month||null)!==billingMonth||manual&&JSON.stringify(old.manual_allocations)!==JSON.stringify(manual)||JSON.stringify(school.normalizeFeePayment(old))!==JSON.stringify(values))throw bad('That transport receipt already exists with different details.',409);
   return {payment:old,skipped:true};
  }
  await school.validateStudentReceipt(c,email,s.id,values[1],values[0],!!billingMonth);
  if(billingMonth)await school.validateFeeAllocation(c,email,s.id,values[0],billingMonth.slice(5));
  if(manual)for(const a of manual)await school.validateFeeAllocation(c,email,s.id,values[0],a.month.slice(5));
  require('./payment-datetime').assertActualPaymentTime(values[1],values[2]);
  const no=receipt||'TF-'+values[1].slice(0,4)+'-'+crypto.randomUUID().toUpperCase();
  // Exported historical receipts retain their original collection route when re-imported.
  // A legacy file without a route must not be falsely credited to the current address.
  const importedRoute=body.routeAtPayment??(body.student_snapshot??body.studentSnapshot)?.route;
  if(importing&&importedRoute!=null&&(typeof importedRoute!=='string'||importedRoute.length>1000||importedRoute.includes('\0')))throw bad('Invalid saved receipt route.');
  const providedClass=importedIdentity?.class;
  if(providedClass!=null&&(typeof providedClass!=='string'||providedClass.length>1000||providedClass.includes('\0')))throw bad('Invalid saved receipt class.');
  const cls=(await c.query('SELECT rf_fee_class($1,$2,$3,$4) AS class',[email,s.id,values[0],providedClass??(y.class_section||null)])).rows[0].class;
  const snapshot={...(importedIdentity||{name:s.studentName,class:cls,admission:JSON.parse(s.resultData||'{}').admitCardNo||''}),route:importing?tidy(importedRoute):billing.receiptRoute(await routeEvents(c,email,s.id,Number(y.academic_year.slice(0,4))),values[1],values[2],y.route_name||'')};
  if(!importing)await require('./receipt-versions').markIssue(c,email,s.id,values[0],'transport');
  const payment=(await c.query(`INSERT INTO transport_ledger_payments(user_email,student_id,academic_year,payment_date,payment_time,amount,payment_mode,transaction_id,remarks,voucher_data,receipt_no,request_key,student_snapshot,billing_month,manual_allocations)
   VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15) RETURNING *`,[email,s.id,...values,no,requestId,snapshot,billingMonth,manual?JSON.stringify(manual):null])).rows[0];
  const {voucher_data,receipt_versions,...safe}=payment;await audit(req,c,s,'added','transport_payment',payment.id,'Receipt '+no+' · ₹'+payment.amount,null,safe);
  return {payment};
 }
 route('post','fee-ledger/:studentId/combined/payments',async(c,email,body,req)=>{
  await require('./platform-control').assertUnlocked(c,email,'transport_fee','regular_fee');
  const s=await owned(c,email,req.params.studentId),{cents}=require('./fee-accounts');
  const all=cents(body.amount),bus=cents(body.transportAmount),tuition=all-bus;
  if(bus<=0||tuition<=0||typeof body.requestId!=='string'||!body.requestId||body.requestId.length>90||body.paymentComponent==='late_fee')throw bad('Split a regular payment between two positive amounts.');
  const common={...body,paymentComponent:'regular',requestId:'combined:'+body.requestId};
  const a=await school.addPayment(c,email,s.id,{...common,amount:tuition/100},false);
  const b=await add(c,email,s,{...common,amount:bus/100},req);
  if(!!a.skipped!==!!b.skipped)throw bad('Part of this transaction already exists. Check both ledgers.');
  const compact=require('./monthly-receipts').compact;
  return {...compact(a),transport:compact(b).payment};
 });
 const recordPayment=async(c,email,body,req)=>{
  const s=await owned(c,email,req.params.studentId),monthly=require('./monthly-receipts');
  const result=await monthly.save(c,email,s.id,body,'transport',b=>add(c,email,s,b,req),async y=>(await studentMonthlyBalances(c,email,s.id)).find(r=>Number(r.academic_year.slice(0,4))===y)?.months);
  if(req.query.compact==='1')return monthly.compact(result);
  return result;
 };
 route('post','transport-ledger/:studentId/payments',recordPayment);
 route('post','transport-ledger/:studentId/import',async(c,email,body,req)=>{
  receiptIdentity.assertFeeType(body,'transport');
  const s=await owned(c,email,req.params.studentId),{years=[],discounts=[],charges=[],payments=[]}=body;
  school.assertImportStudent(body,s.id);
  if(![years,discounts,charges,payments].every(Array.isArray)||years.length>100||discounts.length>1200||charges.length>1200||payments.length>5000||!years.length&&!discounts.length&&!charges.length&&!payments.length)throw bad('Choose a valid transport fee export.');
  const counts={added:0,skipped:0,rejected:0,years:0,discounts:0,charges:0,errors:[]};
  for(const [kind,list] of Object.entries({years,discounts,charges,payments}))for(const [index,row] of list.entries()){
   await c.query('SAVEPOINT transport_import_row');
   try{
    school.assertImportStudent(row,s.id);
    receiptIdentity.assertFeeType(row,'transport');
    if(kind==='payments'){const added=await add(c,email,s,row,req,true);counts[added.skipped?'skipped':'added']++;}
    else {
     const label=row.academicYear??row.academic_year,ys=yearStart(label),old=await findYear(c,email,s.id,ys);
     const amount=money(kind==='years'?(row.openingBalance??row.opening_balance):row.amount);
     if(kind==='years'){
      if(!old)await school.validateFeeAllocation(c,email,s.id,label);
      const automatic=row.openingBalanceSource==='automatic'||row.opening_balance_source==='route'||row.automatic===true;
      if(automatic&&(row.openingBalanceSource==='manual'||row.opening_balance_source==='manual'))throw bad('Opening balance source fields disagree. Review manually.');
      if(old&&Number(old.opening_balance)!==amount)throw bad('Existing opening balance differs. Review manually.');
      if(automatic&&ys===current()&&isTransport(s)){
       // An automatic current opening is derived from the pupil's route, not
       // an explicit manual amount. Importing a virtual-only exported folder
       // must not freeze today's route fee. Valid subsequent receipt/discount
       // rows still materialize the route-managed year normally.
       if(!old){
        const entries=(await c.query('SELECT month,amount FROM transport_ledger_month_charges WHERE user_email=$1 AND student_id=$2 AND left(academic_year,4)=$3',[email,s.id,String(ys)])).rows;
        const rate=await rateFor(c,email,routeKey(s.address),ys);
        const charge=currentCharge(ys,await routeEvents(c,email,s.id,ys),s,rate,null,entries);
        if(charge.openingBalance!==amount)throw bad('Automatic opening balance differs from the current route fee. Review manually.');
       }
      }else{
       // Preserve the established historical and explicit manual import behavior.
       const y=await ensureYear(c,email,s,label);
       if(!old){await c.query(`UPDATE transport_ledger_years SET opening_balance=$4,opening_balance_source='manual' WHERE user_email=$1 AND student_id=$2 AND academic_year=$3`,[email,s.id,y.academic_year,amount]);counts.years++;}
      }
     }else{
      const month=row.month;if(typeof month!=='string'||!/^(0[1-9]|1[012])$/.test(month))throw bad('Invalid billing month.');
      const table=kind==='charges'?'transport_ledger_month_charges':'transport_ledger_month_discounts';
      const prior=old?(await c.query('SELECT amount FROM '+table+' WHERE user_email=$1 AND student_id=$2 AND academic_year=$3 AND month=$4',[email,s.id,old.academic_year,month])).rows[0]:null;
      if(prior&&Number(prior.amount)!==amount)throw bad('Existing monthly fee or discount differs. Review manually.');
      if(!prior){
       await school.validateFeeAllocation(c,email,s.id,label,kind==='charges'&&amount===0?null:month);
       const y=await ensureYear(c,email,s,label),args=[email,s.id,y.academic_year,month];
       await c.query('INSERT INTO '+table+'(user_email,student_id,academic_year,month,amount) VALUES($1,$2,$3,$4,$5)',[...args,amount]);counts[kind]++;
      }
     }
    }
    await c.query('RELEASE SAVEPOINT transport_import_row');
   }catch(e){
    await c.query('ROLLBACK TO SAVEPOINT transport_import_row');await c.query('RELEASE SAVEPOINT transport_import_row');
    if(!e.status)throw e;counts.rejected++;counts.errors.push(kind+' row '+(index+1)+': '+e.message);
   }
  }
  if(counts.added+counts.years+counts.discounts+counts.charges)await audit(req,c,s,'imported','transport_import',s.id,'Transportation history imported',null,counts);
  return counts;
 });
 route('put','transport-ledger/:studentId/payments/:paymentId/mode',async(c,email,body,req)=>{
  const s=await owned(c,email,req.params.studentId,true),id=req.params.paymentId;
  if(!/^\d+$/.test(id)||!modes.includes(body.paymentMode))throw bad('Choose a valid payment and mode.');
  const before=(await c.query('SELECT * FROM transport_ledger_payments WHERE user_email=$1 AND student_id=$2 AND id=$3',[email,s.id,id])).rows[0];
  if(!before)throw bad('Transport payment not found.',404);
  const saved=(await c.query('UPDATE transport_ledger_payments SET payment_mode=$4 WHERE user_email=$1 AND student_id=$2 AND id=$3 RETURNING *',[email,s.id,id,body.paymentMode])).rows[0];
  if(before.payment_mode!==saved.payment_mode)await audit(req,c,s,'edited','transport_payment',id,'Receipt mode changed · '+before.receipt_no,{payment_mode:before.payment_mode,academic_year:before.academic_year,student_snapshot:before.student_snapshot},{payment_mode:saved.payment_mode,academic_year:saved.academic_year,student_snapshot:saved.student_snapshot});return {success:true,payment:saved};
 });
 route('delete','transport-ledger/:studentId/payments/:paymentId',async(c,email,body,req)=>{
  const s=await owned(c,email,req.params.studentId),id=req.params.paymentId;if(!/^\d+$/.test(id))throw bad('Invalid payment.');
  const removed=await require('./fee-accounts').reverse(c,email,s.id,id,'transport',body);
  await audit(req,c,s,'deleted','transport_payment',id,(body.state||'CANCELLED')+' · '+removed.receipt_no+' · ₹'+removed.amount+' · '+body.reason,removed,{reason:body.reason,state:body.state||'CANCELLED'});
  return {success:true,deletedPaymentId:removed.id};
 });
 return {recordPayment};
}
module.exports={schema,install,calculateStudentTransport,snapshotYear,isTransport,routeKey,rateTotal,recordRouteChange,studentMonthlyBalances};
