'use strict';
const academic=require('./academic-session');
const {sessionMonths,indiaDay,monthlyBalances}=require('./transport-billing');
const cents=n=>Math.round(Number(n||0)*100);
const feeTotal=info=>info?(cents(info.base)+cents(info.admission))/100:null;
// A missing ledger opening follows the saved class/session fee; explicit
// manual openings (including zero) and legacy positive values are separate.
function openingAmount(value,manual,info){
 const total=feeTotal(info);
 return manual||Number(value)>0||total===null?{amount:Number(value||0),automatic:false}:{amount:total,automatic:true};
}
const schema=`
ALTER TABLE fee_ledger_years ADD COLUMN IF NOT EXISTS opening_balance_source TEXT CHECK(opening_balance_source IN ('manual'));
ALTER TABLE fee_ledger_payments ADD COLUMN IF NOT EXISTS payment_component TEXT NOT NULL DEFAULT 'regular' CHECK(payment_component IN ('regular','late_fee'));
CREATE TABLE IF NOT EXISTS regular_late_fee_rules(
 user_email TEXT NOT NULL,student_id TEXT NOT NULL,start_year INTEGER NOT NULL,
 effective_month TEXT NOT NULL CHECK(effective_month~'^\\d{4}-(0[1-9]|1[012])$'),
 amount NUMERIC(12,2) NOT NULL CHECK(amount>=0),due_day INTEGER NOT NULL CHECK(due_day BETWEEN 1 AND 31),
 PRIMARY KEY(user_email,student_id,start_year,effective_month));
ALTER TABLE regular_late_fee_rules ADD COLUMN IF NOT EXISTS forward_rule BOOLEAN NOT NULL DEFAULT TRUE;
ALTER TABLE regular_late_fee_rules ADD COLUMN IF NOT EXISTS month_override NUMERIC(12,2) CHECK(month_override>=0);
CREATE TABLE IF NOT EXISTS regular_class_late_fee_rules(
 user_email TEXT NOT NULL,class_key TEXT NOT NULL,start_year INTEGER NOT NULL,
 effective_month TEXT NOT NULL CHECK(effective_month~'^[0-9]{4}-(0[1-9]|1[012])$'),
 amount NUMERIC(12,2) NOT NULL CHECK(amount>=0),due_day INTEGER NOT NULL DEFAULT 31 CHECK(due_day BETWEEN 1 AND 31),
 PRIMARY KEY(user_email,class_key,start_year,effective_month));
`;
function calculate({year,base,admission=0,admissionDate,admissionFirst=false,rules=[],payments=[],discounts=[],legacyDiscount=0,today=indiaDay()}){
 if(require('./school-calendar').annual(year)){
  const gross=cents(base)+cents(admission),eligible=sessionMonths(year).filter(m=>!admissionDate||m>=String(admissionDate).slice(0,7)),calendarMonths=sessionMonths(year);
  const valid=payments.map(p=>({date:String(p.date||p.payment_date||'').slice(0,10),amount:cents(p.amount),late:(p.payment_component||p.paymentComponent)==='late_fee'||p.item==='Late Fee'})).filter(p=>p.date<=today&&p.amount>0);
  const sum=(list,late)=>list.filter(p=>p.late===late).reduce((n,p)=>n+p.amount,0);
  const discountAt=month=>Math.min(gross,Math.max(0,cents(legacyDiscount)+discounts.filter(d=>!month||calendarMonths.find(m=>m.slice(5)===String(d.month).slice(-2))<=month).reduce((n,d)=>n+cents(d.amount),0)));
  const discount=discountAt(),paid=sum(valid,false),latePaid=sum(valid,true),net=gross-discount,sorted=[...rules].sort((a,b)=>a.effective_month.localeCompare(b.effective_month));
  let penalty=0;
  const months=eligible.map(month=>{
   const [y,m]=month.split('-').map(Number),cutoff=month+'-'+String(new Date(Date.UTC(y,m,0)).getUTCDate()).padStart(2,'0');
   const rule=sorted.find(r=>r.scope==='month'&&r.effective_month===month)||[...sorted].reverse().find(r=>r.scope!=='month'&&r.effective_month<=month);
   const at=valid.filter(p=>p.date<=cutoff),received=at.filter(p=>p.date.slice(0,7)===month).reduce((n,p)=>n+p.amount,0);
   const dueAt=Math.max(0,gross-discountAt(month)-sum(at,false)-Math.max(0,sum(at,true)-penalty));
   // ANY actual school-fee receipt in the month satisfies that month's
   // payment requirement, whatever its amount or original allocation.
   const charge=rule&&today>cutoff&&dueAt>0&&received===0?cents(rule.amount):0;
   penalty+=charge;
   return {month,due_date:cutoff,configured:!!rule,rate:rule?Number(rule.amount):0,rule_scope:rule?.scope,late_fee:charge/100,unpaid_at_cutoff:dueAt/100,regular_received:received/100,annual:true};
  });
  let penaltyCredit=latePaid+Math.max(0,paid-net);
  for(const m of months){const used=Math.min(penaltyCredit,cents(m.late_fee));penaltyCredit-=used;m.late_paid=used/100;m.late_due=(cents(m.late_fee)-used)/100;}
  const lateCredit=Math.max(0,latePaid-penalty),due=Math.max(0,net-paid-lateCredit),lateDue=Math.max(0,penalty-latePaid-Math.max(0,paid-net));
  return {total:penalty/100,paid:latePaid/100,due:lateDue/100,months,rules,annual:{fee:gross/100,discount:discount/100,net:net/100,paid:paid/100,due:due/100,late_credit_applied:Math.min(lateCredit,Math.max(0,net-paid))/100,credit:Math.max(0,paid+latePaid-net-penalty)/100,total_due:(due+lateDue)/100}};
 }
 const latePaid=payments.filter(p=>(p.payment_component||p.paymentComponent)==='late_fee'&&String(p.date||p.payment_date).slice(0,10)<=today).reduce((n,p)=>n+cents(p.amount),0);
 if(cents(base)+cents(admission)<=0)return {total:0,paid:latePaid/100,due:0,months:[],rules};
 const eligible=sessionMonths(year).filter(m=>!admissionDate||m>=String(admissionDate).slice(0,7));
 if(!eligible.length)return {total:0,paid:latePaid/100,due:0,months:[],rules};
 const sorted=[...rules].sort((a,b)=>a.effective_month.localeCompare(b.effective_month));
 const total=cents(base)+(admissionFirst?0:cents(admission)),each=Math.floor(total/eligible.length),legacy=cents(legacyDiscount),legacyEach=Math.floor(legacy/eligible.length);
 const dd=new Map();for(const d of discounts)dd.set(String(d.month).slice(-2),(dd.get(String(d.month).slice(-2))||0)+cents(d.amount));
 const receipts=payments.filter(p=>(p.payment_component||p.paymentComponent)!=='late_fee').map(p=>({date:String(p.date||p.payment_date||'').slice(0,10),amount:cents(p.amount),billing_month:p.billing_month,manual_allocations:p.manual_allocations,id:p.id,payment_time:p.payment_time})).sort((a,b)=>a.date.localeCompare(b.date));
 let penalty=0;
 const schedule=eligible.map((month,i)=>({month,installment:(each+(i===eligible.length-1?total-each*eligible.length:0)+(admissionFirst&&i===0?cents(admission):0))/100,discount:((dd.get(month.slice(5))||0)+(legacyEach+(i===eligible.length-1?legacy-legacyEach*eligible.length:0)))/100}));
 const plan=schedule.map(m=>({month:m.month,amount:m.installment,configured:true})),monthDiscounts=schedule.map(m=>({month:m.month.slice(5),amount:m.discount}));
 const balancesAt=(date,cutoffOnly=false)=>monthlyBalances(year,plan,receipts.filter(p=>p.date<=date).map(p=>({payment_date:p.date,billing_month:p.billing_month,manual_allocations:p.manual_allocations,id:p.id,payment_time:p.payment_time,amount:p.amount/100})),cutoffOnly?monthDiscounts.filter(d=>schedule.find(m=>m.month.slice(5)===d.month)?.month<=date.slice(0,7)):monthDiscounts);
 const months=schedule.map(({month,installment,discount},i)=>{
  const charge=admissionFirst?(i===0?cents(admission)/100:0):null,parts=admissionFirst?{admission_charge:charge,regular_charge:(cents(installment)-cents(charge))/100}:{};
  const rule=sorted.find(r=>r.scope==='month'&&r.effective_month===month)||[...sorted].reverse().find(r=>r.scope!=='month'&&r.effective_month<=month);
  const [y,m]=month.split('-').map(Number),dueDay=new Date(Date.UTC(y,m,0)).getUTCDate();
  const cutoff=month+'-'+String(dueDay).padStart(2,'0');
  if(!rule)return {month,installment,discount,...parts,due_date:cutoff,late_fee:0,configured:false};
  const unpaid=cents(balancesAt(cutoff,true).months.find(m=>m.month===month)?.due);
  // One charge after a month's deadline, not a daily or compound fine.
  const late=today>cutoff&&unpaid>0?cents(rule.amount):0;penalty+=late;
  return {month,installment,discount,...parts,due_date:cutoff,late_fee:late/100,configured:true,unpaid_at_cutoff:unpaid/100,rate:Number(rule.amount),rule_scope:rule.scope||'student'};
 });
 // Same month allocation used for transport: cash recorded in a month
 // covers that installment first; remaining advance/late tuition cash covers
 // chronological unpaid installments. Penalty receipts never enter this pool.
 const regular=balancesAt(today);
 const byMonth=new Map(regular.months.map(m=>[m.month,m]));
 let credit=latePaid;
 for(const m of months){const r=byMonth.get(m.month);m.recorded_discount=m.discount;m.discount=r?.discount??m.discount;m.regular_paid=r?.paid||0;m.regular_received=r?.received||0;m.regular_due=r?.due??null;const used=Math.min(credit,cents(m.late_fee));credit-=used;m.late_paid=used/100;m.late_due=(cents(m.late_fee)-used)/100;}
 return {total:penalty/100,paid:latePaid/100,due:Math.max(0,penalty-latePaid)/100,months,rules};
}
async function classPolicies(c,email,year=null){
 const r=await c.query('SELECT class_key,start_year,effective_month,amount,due_day FROM regular_class_late_fee_rules WHERE user_email=$1 AND ($2::int IS NULL OR start_year<=$2) ORDER BY start_year,effective_month',[email,year]);return r.rows;
}
function policiesForYear(policies,key,year){
 const local=policies.filter(p=>p.class_key===key&&p.start_year===year),prior=policies.filter(p=>p.class_key===key&&p.start_year<year).at(-1),start=sessionMonths(year)[0];
 return [...(prior&&!local.some(p=>p.effective_month===start)?[{...prior,start_year:year,effective_month:start,inherited:true}]:[]),...local];
}
async function rulesFor(c,email,sid=null,year=null){
 const [r,policies]=await Promise.all([
 c.query('SELECT student_id,start_year,effective_month,amount,due_day,forward_rule,month_override FROM regular_late_fee_rules WHERE user_email=$1 AND ($2::text IS NULL OR student_id=$2) AND ($3::int IS NULL OR start_year=$3) ORDER BY effective_month',[email,sid,year]),
 classPolicies(c,email,year)
 ]);
 const recurring=r.rows.filter(x=>x.forward_rule!==false).map(x=>({...x,scope:'student'})),overrides=r.rows.filter(x=>x.month_override!=null).map(x=>({student_id:x.student_id,start_year:x.start_year,effective_month:x.effective_month,amount:x.month_override,due_day:31,scope:'month'}));
 if(!policies.length)return [...recurring,...overrides];
 // Active class and previous session class snapshots: no other school and no
 // invented class for historical receipts without a saved enrollment.
 const roster=(await c.query(`SELECT s.id AS student_id,p.start_year,s."classSection" AS class_section
 FROM students s JOIN student_session_profiles p ON p.user_email=s.user_email AND p.student_id=s.id
 WHERE s.user_email=$1 AND ($2::text IS NULL OR s.id=$2) AND ($3::int IS NULL OR p.start_year=$3) AND NOT p.completed
 UNION ALL SELECT student_id,start_year,class_section FROM student_session_history WHERE user_email=$1 AND ($2::text IS NULL OR student_id=$2) AND ($3::int IS NULL OR start_year=$3)`,[email,sid,year])).rows;
 const map=new Map(),key=x=>x.student_id+'|'+x.start_year+'|'+x.effective_month;
 for(const s of roster)for(const p of policiesForYear(policies,academic.normalizeClass(s.class_section),s.start_year)){
  const x={...p,student_id:s.student_id,scope:'class'};map.set(key(x),x);
 }
 for(const x of recurring)map.set(key(x),x);
 return [...map.values(),...overrides].sort((a,b)=>a.effective_month.localeCompare(b.effective_month));
}
async function classData(c,email,year,students){
 if(year==null)return;
 const [rules,policies]=await Promise.all([rulesFor(c,email,null,year),classPolicies(c,email,year)]);
 const ids=[...new Set(rules.map(r=>r.student_id))],discountIds=[...new Set([...ids,...students.filter(s=>s.admission_date&&year===s.start_year).map(s=>s.student_id)])];
 const [receipts,discounts,settings]=await Promise.all([
  c.query("SELECT student_id,id,payment_time,to_char(payment_date,'YYYY-MM-DD') AS date,amount,payment_component,billing_month,manual_allocations FROM fee_ledger_payments WHERE user_email=$1 AND left(academic_year,4)=$2 AND student_id=ANY($3::text[])",[email,String(year),ids]),
  c.query("SELECT student_id,month,amount FROM fee_ledger_month_discounts WHERE user_email=$1 AND left(academic_year,4)=$2 AND student_id=ANY($3::text[])",[email,String(year),discountIds]),
  c.query("SELECT jsonb_build_object('fees',payload->'fees','admissionFees',payload->'admissionFees') AS payload FROM school_records WHERE user_email=$1",[email])
 ]);
 const group=rows=>{const map=new Map();for(const r of rows){if(!map.has(r.student_id))map.set(r.student_id,[]);map.get(r.student_id).push(r);}return map;};
 const rm=group(rules),pm=group(receipts.rows),dm=group(discounts.rows);
 for(const s of students){
  const h=s.historical_fee_known?{base:s.base_fee,admission:s.admission_fee,discount:s.legacy_discount,prorated:!!s.admission_prorated}:null;
  const info=year===s.start_year&&!s.completed?academic.feeForProfile(s.current_class,JSON.parse(s.fee_data||'{}'),settings.rows[0]?.payload||{},s.admission_year===s.start_year,{year,admissionDate:s.admission_date,recordedDiscount:(dm.get(s.student_id)||[]).reduce((n,d)=>n+cents(d.amount),0)/100,hasLedger:s.has_ledger}):h;
  const opening=openingAmount(s.opening_balance_total,s.opening_balance_manual,info);s.opening_balance_total=opening.amount;s.opening_balance_automatic=opening.automatic;s.admission_proration=opening.automatic&&info?.eligibleMonths!=null?info:null;
  s.legacy_applied=!s.has_ledger?Number(info?.discount||0):0;
  if(!rm.has(s.student_id))continue;
  const calc=calculate({year,base:opening.automatic?info?.base:opening.amount,admission:opening.automatic?info?.admission:0,admissionFirst:opening.automatic&&!!info?.prorated,admissionDate:s.admission_date,rules:rm.get(s.student_id),payments:pm.get(s.student_id),discounts:dm.get(s.student_id),legacyDiscount:s.has_ledger?0:info?.discount});
  s.late_fee=calc.total;s.late_fee_paid=calc.paid;s.late_fee_due=calc.due;s.late_fee_months=calc.months;s.late_fee_rules=calc.rules;
 }
 return [...new Set(policies.map(p=>p.class_key))].flatMap(key=>policiesForYear(policies,key,year));
}
// Cash paid for the penalty must not count as tuition or prevent another
// legitimately overdue installment from accruing its own late fee.
async function studentBalance(c,email,sid,year,today=indiaDay(),includeMonthly=false){
 const rules=await rulesFor(c,email,sid,year);
 if(!rules.length&&!includeMonthly&&!require('./school-calendar').annual(year))return null;
 const [p,h,settings,payments,discounts,ledger]=await Promise.all([
  c.query('SELECT p.*,p.admission_date::text AS date,s."classSection",s."resultData" FROM student_session_profiles p JOIN students s ON s.user_email=p.user_email AND s.id=p.student_id WHERE p.user_email=$1 AND p.student_id=$2',[email,sid]),
  c.query('SELECT base_fee,admission_fee,legacy_discount,admission_prorated FROM student_session_history WHERE user_email=$1 AND student_id=$2 AND start_year=$3',[email,sid,year]),
  c.query("SELECT jsonb_build_object('fees',payload->'fees','admissionFees',payload->'admissionFees') AS payload FROM school_records WHERE user_email=$1",[email]),
  c.query("SELECT id,payment_time,to_char(payment_date,'YYYY-MM-DD') AS date,amount,payment_component,billing_month,manual_allocations FROM fee_ledger_payments WHERE user_email=$1 AND student_id=$2 AND left(academic_year,4)=$3",[email,sid,String(year)]),
  c.query('SELECT month,amount FROM fee_ledger_month_discounts WHERE user_email=$1 AND student_id=$2 AND left(academic_year,4)=$3',[email,sid,String(year)]),
  c.query('SELECT opening_balance,opening_balance_source FROM fee_ledger_years WHERE user_email=$1 AND student_id=$2 AND left(academic_year,4)=$3 LIMIT 1',[email,sid,String(year)])
 ]);
 const profile=p.rows[0],history=h.rows[0];
 const info=profile&&profile.start_year===year&&!profile.completed?academic.feeForProfile(profile.classSection,JSON.parse(profile.resultData||'{}'),settings.rows[0]?.payload||{},profile.admission_year===year,{year,admissionDate:profile.date,recordedDiscount:discounts.rows.reduce((n,d)=>n+cents(d.amount),0)/100,hasLedger:payments.rowCount||discounts.rowCount||ledger.rowCount}):history?{base:history.base_fee,admission:history.admission_fee,discount:history.legacy_discount,prorated:!!history.admission_prorated}:null;
 const y=ledger.rows[0],opening=openingAmount(y?.opening_balance,y?.opening_balance_source==='manual',info);
 const result=calculate({year,base:opening.automatic?info?.base:opening.amount,admission:opening.automatic?info?.admission:0,admissionFirst:opening.automatic&&!!info?.prorated,admissionDate:profile?.date,rules,payments:payments.rows,discounts:discounts.rows,legacyDiscount:payments.rowCount||discounts.rowCount||ledger.rowCount?0:info?.discount,today});
 return {...result,eligibleCents:cents(opening.amount)};
}
async function enforcePayment(c,email,sid,year,date,amount,component){
 const bal=await studentBalance(c,email,sid,Number(year.slice(0,4)),date),due=cents(bal?.due);
 const bad=message=>Object.assign(new Error(message),{status:400});
 if(component==='late_fee'&&(!due||cents(amount)>due))throw bad(due?'Late fee payment cannot exceed the unpaid late fee of ₹'+(due/100)+'.':'No late fee is due on this payment date.');
 if(component==='regular'&&due>0)throw bad('Pay the pending Late Fee of ₹'+(due/100)+' first. Then submit regular fee.');
 return bal;
}
function install(route,audit){
 route('put','fee-ledger/late-fee-rules',async(c,email,body,req)=>{
  const school=require('./school-data'),bad=(message,status=400)=>Object.assign(new Error(message),{status});
  const year=Number(body.year),due=31,amount=Number(body.amount),classKey=body.classKey==null?null:academic.normalizeClass(body.classKey),fullSession=body.fullSession===true;
  const month=fullSession&&Number.isInteger(year)?sessionMonths(year)[0]:String(body.effectiveMonth||'');
  const monthOnly=body.monthOnly===true;
  let ids=body.studentIds;
  if(fullSession&&(!classKey||monthOnly))throw bad('Choose a class for the full-session rule.');
  if(monthOnly&&(classKey!==null||!Array.isArray(ids)||ids.length!==1))throw bad('Choose one student and one fee month.');
  if(year!==academic.yearForDate()||!sessionMonths(year).includes(month)||!school.money(body.amount)||amount<0||amount>1000000||classKey!==null&&(!classKey||classKey.length>80)||!Array.isArray(ids)||(!ids.length&&!classKey)||ids.length>5000||ids.some(id=>typeof id!=='string'||!id)||new Set(ids).size!==ids.length)throw bad('Choose valid current-session students, start month and late fee.');
  let owned,oldClass=[],oldCopies=[];
  if(classKey){
   owned=(await c.query('SELECT s.id,s."studentName",s."classSection" FROM students s JOIN student_session_profiles p ON p.user_email=s.user_email AND p.student_id=s.id WHERE s.user_email=$1 AND NOT p.completed AND p.start_year=$2',[email,year])).rows.filter(s=>academic.normalizeClass(s.classSection)===classKey);
   ids=owned.map(s=>s.id);
   if(fullSession){
    oldClass=(await c.query('SELECT * FROM regular_class_late_fee_rules WHERE user_email=$1 AND class_key=$2 AND start_year=$3 ORDER BY effective_month',[email,classKey,year])).rows;
    // Legacy class saves copied each rule into member rows. Retire only the
    // matching recurring copies of old class rules; keep individual changes
    // and month-only overrides, as well as all prior-session data.
    oldCopies=(await c.query(`UPDATE regular_late_fee_rules r SET forward_rule=false
     FROM regular_class_late_fee_rules k WHERE k.user_email=$1 AND k.class_key=$2 AND k.start_year=$3
     AND r.user_email=k.user_email AND r.start_year=k.start_year AND r.effective_month=k.effective_month
     AND r.amount=k.amount AND r.due_day=k.due_day AND r.forward_rule AND r.student_id=ANY($4::text[]) RETURNING r.student_id,r.effective_month,r.amount,r.month_override`,[email,classKey,year,ids])).rows;
    await c.query('DELETE FROM regular_class_late_fee_rules WHERE user_email=$1 AND class_key=$2 AND start_year=$3',[email,classKey,year]);
   }
   // Class default is durable, including when no students have enrolled yet.
   await c.query(`INSERT INTO regular_class_late_fee_rules(user_email,class_key,start_year,effective_month,amount,due_day) VALUES($1,$2,$3,$4,$5,31)
    ON CONFLICT(user_email,class_key,start_year,effective_month) DO UPDATE SET amount=excluded.amount,due_day=31`,[email,classKey,year,month,amount]);
  }else{
   owned=(await c.query('SELECT s.id,s."studentName",s."classSection" FROM students s JOIN student_session_profiles p ON p.user_email=s.user_email AND p.student_id=s.id WHERE s.user_email=$1 AND s.id=ANY($2::text[]) AND NOT p.completed AND p.start_year=$3',[email,ids,year])).rows;
   if(owned.length!==ids.length)throw bad('One or more students are not active in this school.',404);
  }
  if(monthOnly)await school.validateFeeAllocation(c,email,ids[0],academic.yearLabel(year),month.slice(5));
  const old=(await c.query('SELECT * FROM regular_late_fee_rules WHERE user_email=$1 AND start_year=$2 AND effective_month=$3 AND student_id=ANY($4::text[])',[email,year,month,ids])).rows;
  // A deliberate class-wide Save replaces that month's rule for existing
  // students, while the stored class default is inherited by new arrivals.
  if(monthOnly)await c.query(`INSERT INTO regular_late_fee_rules(user_email,student_id,start_year,effective_month,amount,due_day,forward_rule,month_override) VALUES($1,$2,$3,$4,0,31,false,$5) ON CONFLICT(user_email,student_id,start_year,effective_month) DO UPDATE SET month_override=excluded.month_override`,[email,ids[0],year,month,amount]);
  else if(ids.length&&!fullSession)await c.query(`INSERT INTO regular_late_fee_rules(user_email,student_id,start_year,effective_month,amount,due_day)
   SELECT $1,x,$2,$3,$4,$5 FROM unnest($6::text[]) AS x
   ON CONFLICT(user_email,student_id,start_year,effective_month) DO UPDATE SET amount=excluded.amount,due_day=excluded.due_day,forward_rule=true,month_override=NULL`,[email,year,month,amount,due,ids]);
  await audit(req,{category:'fee',action:'edited',entityType:'regular_late_fee_rule',entityId:classKey|| (ids.length===1?ids[0]:month),studentId:!classKey&&ids.length===1?ids[0]:null,studentName:!classKey&&ids.length===1?owned[0].studentName:null,classSection:classKey||(ids.length===1?owned[0].classSection:null),summary:'Regular fee late charge: ₹'+amount+(fullSession?' per overdue month · full session from ':monthOnly?' for this overdue month only · ':' per overdue month after month end · effective ')+month+' · '+(classKey?'Class '+classKey+' · ':'')+ids.length+' student(s)',beforeData:fullSession?{classRules:oldClass,retiredClassCopies:oldCopies}:old,afterData:{classKey,studentIds:ids,year,month,amount,due,monthOnly,fullSession}},c);
  return {success:true,count:ids.length,classKey};
 });
}
module.exports={schema,calculate,feeTotal,openingAmount,policiesForYear,rulesFor,classData,studentBalance,enforcePayment,install};
