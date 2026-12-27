'use strict';
const academic=require('./academic-session');
const {sessionMonths,indiaDay}=require('./transport-billing');
const cents=n=>Math.round(Number(n||0)*100);
const schema=`
CREATE TABLE IF NOT EXISTS regular_late_fee_rules(
 user_email TEXT NOT NULL,student_id TEXT NOT NULL,start_year INTEGER NOT NULL,
 effective_month TEXT NOT NULL CHECK(effective_month~'^\\d{4}-(0[1-9]|1[012])$'),
 amount NUMERIC(12,2) NOT NULL CHECK(amount>=0),due_day INTEGER NOT NULL CHECK(due_day BETWEEN 1 AND 31),
 PRIMARY KEY(user_email,student_id,start_year,effective_month));
`;
function calculate({year,base,admissionDate,rules=[],payments=[],discounts=[],legacyDiscount=0,today=indiaDay()}){
 if(!rules.length||cents(base)<=0)return {total:0,months:[],rules};
 const eligible=sessionMonths(year).filter(m=>!admissionDate||m>=String(admissionDate).slice(0,7));
 if(!eligible.length)return {total:0,months:[],rules};
 const sorted=[...rules].sort((a,b)=>a.effective_month.localeCompare(b.effective_month));
 const total=cents(base),each=Math.floor(total/eligible.length),legacy=cents(legacyDiscount),legacyEach=Math.floor(legacy/eligible.length);
 const dd=new Map();for(const d of discounts)dd.set(String(d.month).slice(-2),(dd.get(String(d.month).slice(-2))||0)+cents(d.amount));
 const receipts=payments.map(p=>({date:String(p.date||p.payment_date||'').slice(0,10),amount:cents(p.amount)})).sort((a,b)=>a.date.localeCompare(b.date));
 let tuitionDue=0,discountThrough=0,penalty=0;
 const months=eligible.map((month,i)=>{
  const installment=each+(i===eligible.length-1?total-each*eligible.length:0);
  const discount=(dd.get(month.slice(5))||0)+(legacyEach+(i===eligible.length-1?legacy-legacyEach*eligible.length:0));
  tuitionDue+=installment;discountThrough+=discount;
  const rule=[...sorted].reverse().find(r=>r.effective_month<=month);
  if(!rule)return {month,installment:installment/100,discount:discount/100,late_fee:0,configured:false};
  const [y,m]=month.split('-').map(Number),dueDay=Math.min(Number(rule.due_day),new Date(Date.UTC(y,m,0)).getUTCDate());
  const cutoff=month+'-'+String(dueDay).padStart(2,'0');
  const paidThrough=receipts.filter(p=>p.date<=cutoff).reduce((n,p)=>n+p.amount,0);
  const unpaid=Math.max(0,tuitionDue-discountThrough-paidThrough);
  // One charge after a month's deadline, not a daily or compound fine.
  const late=today>cutoff&&unpaid>0?cents(rule.amount):0;penalty+=late;
  return {month,installment:installment/100,discount:discount/100,due_date:cutoff,late_fee:late/100,configured:true,unpaid_at_cutoff:unpaid/100,rate:Number(rule.amount)};
 });
 return {total:penalty/100,months,rules};
}
async function rulesFor(c,email,sid=null,year=null){
 const r=await c.query('SELECT student_id,start_year,effective_month,amount,due_day FROM regular_late_fee_rules WHERE user_email=$1 AND ($2::text IS NULL OR student_id=$2) AND ($3::int IS NULL OR start_year=$3) ORDER BY effective_month',[email,sid,year]);return r.rows;
}
async function classData(c,email,year,students){
 if(year==null)return;
 const rules=await rulesFor(c,email,null,year);if(!rules.length)return;
 const ids=[...new Set(rules.map(r=>r.student_id))];
 const [receipts,discounts,settings]=await Promise.all([
  c.query("SELECT student_id,to_char(payment_date,'YYYY-MM-DD') AS date,SUM(amount) AS amount FROM fee_ledger_payments WHERE user_email=$1 AND left(academic_year,4)=$2 AND student_id=ANY($3::text[]) GROUP BY student_id,payment_date",[email,String(year),ids]),
  c.query("SELECT student_id,month,amount FROM fee_ledger_month_discounts WHERE user_email=$1 AND left(academic_year,4)=$2 AND student_id=ANY($3::text[])",[email,String(year),ids]),
  c.query("SELECT jsonb_build_object('fees',payload->'fees','admissionFees',payload->'admissionFees') AS payload FROM school_records WHERE user_email=$1",[email])
 ]);
 const group=rows=>{const map=new Map();for(const r of rows){if(!map.has(r.student_id))map.set(r.student_id,[]);map.get(r.student_id).push(r);}return map;};
 const rm=group(rules),pm=group(receipts.rows),dm=group(discounts.rows);
 for(const s of students){
  if(!rm.has(s.student_id))continue;
  const h=s.historical_fee_known?{base:s.base_fee,discount:s.legacy_discount}:null;
  const info=year===s.start_year&&!s.completed?academic.feeFor(s.current_class,JSON.parse(s.fee_data||'{}'),settings.rows[0]?.payload||{},s.admission_year===s.start_year):h;
  const calc=calculate({year,base:info?.base,admissionDate:s.admission_date,rules:rm.get(s.student_id),payments:pm.get(s.student_id),discounts:dm.get(s.student_id),legacyDiscount:s.has_ledger?0:info?.discount});
  s.late_fee=calc.total;s.late_fee_months=calc.months;s.late_fee_rules=calc.rules;
 }
}
function install(route,audit){
 route('put','fee-ledger/late-fee-rules',async(c,email,body,req)=>{
  const school=require('./school-data'),bad=(message,status=400)=>Object.assign(new Error(message),{status});
  const year=Number(body.year),month=String(body.effectiveMonth||''),due=Number(body.dueDay),amount=Number(body.amount),ids=body.studentIds;
  if(year!==academic.yearForDate()||!sessionMonths(year).includes(month)||!Number.isInteger(due)||due<1||due>31||!school.money(body.amount)||amount<0||amount>1000000||!Array.isArray(ids)||!ids.length||ids.length>2000||ids.some(id=>typeof id!=='string'||!id)||new Set(ids).size!==ids.length)throw bad('Choose valid current-session students, start month, due day and late fee.');
  const owned=(await c.query('SELECT s.id,s."studentName",s."classSection" FROM students s JOIN student_session_profiles p ON p.user_email=s.user_email AND p.student_id=s.id WHERE s.user_email=$1 AND s.id=ANY($2::text[]) AND NOT p.completed AND p.start_year=$3',[email,ids,year])).rows;
  if(owned.length!==ids.length)throw bad('One or more students are not active in this school.',404);
  const old=(await c.query('SELECT * FROM regular_late_fee_rules WHERE user_email=$1 AND start_year=$2 AND effective_month=$3 AND student_id=ANY($4::text[])',[email,year,month,ids])).rows;
  await c.query(`INSERT INTO regular_late_fee_rules(user_email,student_id,start_year,effective_month,amount,due_day)
   SELECT $1,x,$2,$3,$4,$5 FROM unnest($6::text[]) AS x
   ON CONFLICT(user_email,student_id,start_year,effective_month) DO UPDATE SET amount=excluded.amount,due_day=excluded.due_day`,[email,year,month,amount,due,ids]);
  await audit(req,{category:'fee',action:'edited',entityType:'regular_late_fee_rule',entityId:ids.length===1?ids[0]:month,studentId:ids.length===1?ids[0]:null,studentName:ids.length===1?owned[0].studentName:null,classSection:ids.length===1?owned[0].classSection:null,summary:'Regular fee late charge: ₹'+amount+' per overdue month after day '+due+' · effective '+month+' · '+ids.length+' student(s)',beforeData:old,afterData:{studentIds:ids,year,month,amount,due}},c);
  return {success:true,count:ids.length};
 });
}
module.exports={schema,calculate,rulesFor,classData,install};
