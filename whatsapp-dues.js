'use strict';
const academic=require('./academic-session');
const regular=require('./regular-late-fee');
const transport=require('./transport-data');
const calendar=require('./school-calendar');

function group(rows){
 const map=new Map();
 for(const row of rows){
  if(!map.has(row.student_id))map.set(row.student_id,[]);
  map.get(row.student_id).push(row);
 }
 return id=>map.get(id)||[];
}
function tuition(p,meta,settings,year,today,data){
 const {history,payments,discounts,ledgers,rules}=data;
 const years=new Set([year,...history.map(h=>h.start_year),...ledgers.map(r=>Number(r.academic_year.slice(0,4)))]);
 const result=[];
 for(const y of years){
  if(!Number.isInteger(y)||y>year)continue;
  const matches=r=>Number(r.academic_year.slice(0,4))===y;
  const h=history.find(r=>r.start_year===y),ledger=ledgers.find(matches);
  const receipts=payments.filter(matches),waivers=discounts.filter(matches);
  const hasLedger=!!(receipts.length||waivers.length||ledger);
  const info=y===p.start_year?academic.feeForProfile(p.class_name,meta,settings,p.admission_year===y,{
   year:y,admissionDate:p.admission_date,recordedDiscount:waivers.reduce((n,x)=>n+Math.round(Number(x.amount)*100),0)/100,hasLedger
  }):h?{base:h.base_fee,admission:h.admission_fee,discount:h.legacy_discount,prorated:h.admission_prorated}:null;
  if(!info&&!ledger)continue;
  const opening=regular.openingAmount(ledger?.opening_balance,ledger?.opening_balance_source==='manual',info);
  result.push({start_year:y,...regular.calculate({year:y,base:opening.automatic?info.base:opening.amount,
   admission:opening.automatic?info.admission:0,admissionFirst:opening.automatic&&!!info.prorated,
   admissionDate:p.admission_date,rules:rules.filter(x=>x.start_year===y),payments:receipts,
   discounts:waivers,legacyDiscount:hasLedger?0:info?.discount,today})});
 }
 return result;
}
// One set of scoped ledger reads for a whole school. Never call the single-student
// preview endpoint once per student or export payment records to the browser.
async function load(c,email,id,today,{locks,config,dueExtras,summaryAmounts,phoneFor}){
 const year=calendar.startYear(today);
 const roster=(await c.query(`SELECT s.id,s."studentName" AS name,s."classSection" AS class_name,s.address,s."resultData",
  p.start_year,p.admission_year,p.admission_date::text,p.admission_date_precision,p.completed,
  co.uniform_amount,co.uniform_year,co.uniform_due::text
  FROM students s JOIN student_session_profiles p ON p.user_email=s.user_email AND p.student_id=s.id
  LEFT JOIN rf_fee_reminder_consents co ON co.user_email=s.user_email AND co.student_id=s.id
  WHERE s.user_email=$1 AND ($2::text IS NULL OR s.id=$2) AND NOT p.completed
  AND (p.admission_date IS NULL OR p.admission_date<=$3)
  ORDER BY s."classSection",s."studentName",s.id`,[email,id||null,today])).rows;
 if(!roster.length)return [];
 const ids=roster.map(s=>s.id);
 const select=async(fields,table,tail='',dated=false)=>{
  const sql='SELECT student_id,'+fields+' FROM '+table+' WHERE user_email=$1 AND student_id=ANY($2::text[]) '+tail;
  return group((await c.query(sql,dated?[email,ids,today]:[email,ids])).rows);
 };
 const settings=(await c.query("SELECT jsonb_build_object('fees',payload->'fees','admissionFees',payload->'admissionFees') AS payload FROM school_records WHERE user_email=$1",[email])).rows[0]?.payload||{};
 const rules=group(await regular.rulesFor(c,email,id||null));
 const history=await select('start_year,base_fee,admission_fee,legacy_discount,admission_prorated','student_session_history');
 const payments=await select('academic_year,id,payment_time,payment_date::text AS date,amount,payment_component,billing_month,manual_allocations','fee_ledger_payments','AND payment_date<=$3',true);
 const discounts=await select('academic_year,month,amount','fee_ledger_month_discounts');
 const ledgers=await select('academic_year,opening_balance,opening_balance_source','fee_ledger_years');
 const years=group((await c.query('SELECT * FROM transport_ledger_years WHERE user_email=$1 AND student_id=ANY($2::text[])',[email,ids])).rows);
 const trips=await select('academic_year,id,payment_time,payment_date::text AS payment_date,billing_month,manual_allocations,amount','transport_ledger_payments','AND payment_date<=$3',true);
 const travelDiscounts=await select('academic_year,month,amount','transport_ledger_month_discounts');
 const changes=await select('id,start_year,changed_at,effective_month,from_state,to_state','transport_route_changes','ORDER BY changed_at,id');
 const rates=await c.query('SELECT * FROM transport_route_rates WHERE user_email=$1 ORDER BY start_year DESC',[email]);
 const overrides=await select('academic_year,month,amount','transport_ledger_month_charges');
 const extras=group((await c.query(`SELECT f.student_id,'exam' AS category,f.academic_year,f.exam_term AS term,GREATEST(f.amount-COALESCE(SUM(r.amount),0),0) AS due
  FROM exam_fee_amounts f LEFT JOIN extra_fee_payments r ON r.user_email=f.user_email AND r.student_id=f.student_id AND r.academic_year=f.academic_year AND r.fee_type='exam' AND r.exam_term=f.exam_term AND r.payment_date<=$3
  WHERE f.user_email=$1 AND f.student_id=ANY($2::text[]) GROUP BY f.student_id,f.academic_year,f.exam_term,f.amount
  UNION ALL SELECT f.student_id,'material',f.academic_year,NULL,GREATEST(f.amount-COALESCE(SUM(r.amount),0),0)
  FROM material_fee_balances f LEFT JOIN extra_fee_payments r ON r.user_email=f.user_email AND r.student_id=f.student_id AND r.academic_year=f.academic_year AND r.fee_type='material' AND r.payment_date<=$3
  WHERE f.user_email=$1 AND f.student_id=ANY($2::text[]) GROUP BY f.student_id,f.academic_year,f.amount
  UNION ALL SELECT student_id,'uniform',academic_year,NULL,COALESCE(SUM(amount),0) FROM extra_fee_payments
  WHERE user_email=$1 AND student_id=ANY($2::text[]) AND fee_type='uniform' AND payment_date<=$3 GROUP BY student_id,academic_year`,[email,ids,today])).rows);
 const rows=[];
 for(const p of roster){
  let meta;try{meta=JSON.parse(p.resultData||'{}')||{};}catch{meta={};}
  const sid=p.id;
  const school=tuition(p,meta,settings,year,today,{history:history(sid),payments:payments(sid),discounts:discounts(sid),ledgers:ledgers(sid),rules:rules(sid)});
  const wrap=fn=>({rows:fn(sid)});
  const travel=transport.calculateStudentTransport({...p,resultData:JSON.stringify(meta)},wrap(years),wrap(trips),wrap(travelDiscounts),wrap(changes),rates,wrap(overrides))
   .filter(x=>Number(x.academic_year.slice(0,4))<=year);
  const periods={},amounts=summaryAmounts(school,travel,dueExtras(wrap(extras),config,p,today,year),today,locks,periods);
  const total=Object.values(amounts).reduce((a,b)=>a+b,0);
  if(total>0)rows.push({id:sid,name:p.name,grade:p.class_name,phone:phoneFor(meta),amounts,total,periods});
 }
 return rows;
}
module.exports={load,tuition};
