'use strict';
const {randomUUID}=require('node:crypto');
const school=require('./school-data'),academic=require('./academic-session');
const schema=`
CREATE TABLE IF NOT EXISTS extra_fee_payments (
 id UUID PRIMARY KEY,user_email TEXT NOT NULL,student_id TEXT NOT NULL,fee_type TEXT NOT NULL CHECK(fee_type IN ('uniform','exam')),
 academic_year TEXT NOT NULL,payment_date DATE NOT NULL,payment_time TEXT NOT NULL,
 amount NUMERIC(12,2) NOT NULL CHECK(amount>0),payment_mode TEXT NOT NULL,transaction_id TEXT,remarks TEXT,voucher_data TEXT,
 uniform_size NUMERIC(6,2),quantity INTEGER,exam_term TEXT,receipt_no TEXT NOT NULL,request_key TEXT,
 student_snapshot JSONB NOT NULL,created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
 CHECK((fee_type='uniform' AND uniform_size>0 AND quantity>0 AND exam_term IS NULL) OR
       (fee_type='exam' AND uniform_size IS NULL AND quantity IS NULL AND exam_term IN ('half-yearly','yearly'))),
 UNIQUE(user_email,receipt_no),UNIQUE(user_email,fee_type,student_id,request_key)
);
CREATE INDEX IF NOT EXISTS extra_fee_by_date ON extra_fee_payments(user_email,payment_date);
CREATE INDEX IF NOT EXISTS extra_fee_by_student ON extra_fee_payments(user_email,student_id,fee_type,academic_year);
CREATE TABLE IF NOT EXISTS exam_fee_amounts(
 user_email TEXT NOT NULL,student_id TEXT NOT NULL,academic_year TEXT NOT NULL,exam_term TEXT NOT NULL CHECK(exam_term IN ('half-yearly','yearly')),
 amount NUMERIC(12,2) NOT NULL CHECK(amount>=0),PRIMARY KEY(user_email,student_id,academic_year,exam_term)
);
`;
const bad=(message,status=400)=>Object.assign(new Error(message),{status});
const validType=t=>{if(!['uniform','exam'].includes(t))throw bad('Choose a fee type.');return t;};
const validTerm=t=>{if(!['half-yearly','yearly'].includes(t))throw bad('Select Half Yearly or Yearly.');return t;};
const now=()=>academic.yearForDate();
const yearLabel=y=>y+'-'+(y+1);
function validateYear(y){const start=Number(String(y).slice(0,4));if(!school.yearOK(y)||start<1000||start>now())throw bad('Choose a current or previous academic year.');return yearLabel(start);}
const label=t=>t==='uniform'?'Uniform Fee':'Examination Fee';
const safe=p=>{const {voucher_data,...rest}=p;return {...rest,hasVoucher:!!voucher_data};};
function install(route,audit){
 async function owned(c,email,id){
  const s=(await c.query('SELECT s.*,p.completed FROM students s LEFT JOIN student_session_profiles p ON p.user_email=s.user_email AND p.student_id=s.id WHERE s.user_email=$1 AND s.id=$2',[email,id])).rows[0];
  if(!s)throw bad('Student not found in this school.',404);
  return s;
 }
 const log=(req,c,s,type,action,entityId,summary,beforeData,afterData)=>audit(req,{category:'fee',action,entityType:type+'_fee',entityId,studentId:s.id,studentName:s.studentName,classSection:s.classSection,summary:label(type)+' · '+summary,beforeData,afterData},c);
 route('get','extra-fees/:type/register',async(c,email,b,req)=>{
  const type=validType(req.params.type);await academic.ensure(c,email);
  const year=validateYear(yearLabel(req.query.year===undefined?now():Number(req.query.year)));
  const [roster,paid,charges,history]=await Promise.all([
   c.query(`SELECT s.id,s."studentName" AS name,s."fatherName" AS father,s."resultData"::jsonb->>'admitCardNo' AS admission,
      COALESCE(h.class_section,s."classSection") AS class,p.completed,h.start_year AS historical
      FROM students s LEFT JOIN student_session_profiles p ON p.user_email=s.user_email AND p.student_id=s.id
      LEFT JOIN student_session_history h ON h.user_email=s.user_email AND h.student_id=s.id AND h.start_year=$2 WHERE s.user_email=$1`,[email,Number(year.slice(0,4))]),
   c.query(`SELECT student_id,exam_term,SUM(amount) AS paid,COUNT(*) AS count,SUM(quantity) AS quantity,
     (array_agg(student_snapshot ORDER BY payment_date DESC,created_at DESC))[1] AS snapshot FROM extra_fee_payments
     WHERE user_email=$1 AND fee_type=$2 AND academic_year=$3 GROUP BY student_id,exam_term`,[email,type,year]),
   type==='exam'?c.query('SELECT student_id,exam_term,amount FROM exam_fee_amounts WHERE user_email=$1 AND academic_year=$2',[email,year]):Promise.resolve({rows:[]}),
   c.query(`SELECT DISTINCT academic_year FROM extra_fee_payments WHERE user_email=$1 AND fee_type=$2
      UNION SELECT academic_year FROM exam_fee_amounts WHERE user_email=$1 AND $2='exam'
      UNION SELECT start_year::text||'-'||(start_year+1)::text FROM student_session_history WHERE user_email=$1`,[email,type])
  ]);
  const rows=new Map();
  const make=(id,name,cls,admission,father,former=false)=>({id,name,class:cls,admission,father,former,paid:0,count:0,quantity:0,terms:{'half-yearly':{paid:0,amount:null},yearly:{paid:0,amount:null}}});
  for(const s of roster.rows)if((year===yearLabel(now())&&!s.completed)||s.historical||paid.rows.some(p=>p.student_id===s.id)||charges.rows.some(p=>p.student_id===s.id))
    rows.set(s.id,make(s.id,s.name,s.class,s.admission,s.father,!!s.completed));
  for(const p of paid.rows){
   if(!rows.has(p.student_id)){const s=p.snapshot;rows.set(p.student_id,make(p.student_id,s.name,s.class,s.admission,'',true));}
   const row=rows.get(p.student_id);row.paid+=Number(p.paid);row.count+=Number(p.count);row.quantity+=Number(p.quantity||0);
   if(p.exam_term)row.terms[p.exam_term].paid=Number(p.paid);
  }
  for(const p of charges.rows)if(rows.has(p.student_id))rows.get(p.student_id).terms[p.exam_term].amount=Number(p.amount);
  return {year,currentYear:now(),years:[...new Set([yearLabel(now()),year,...history.rows.map(r=>r.academic_year)])].sort().reverse(),students:[...rows.values()].sort((a,b)=>String(a.name||'').localeCompare(String(b.name||''))||String(a.class||'').localeCompare(String(b.class||'')))};
 });
 route('get','extra-fees/:type/:studentId',async(c,email,b,req)=>{
  const type=validType(req.params.type),id=req.params.studentId;
  const rows=(await c.query('SELECT * FROM extra_fee_payments WHERE user_email=$1 AND student_id=$2 AND fee_type=$3 ORDER BY payment_date DESC,payment_time DESC,created_at DESC',[email,id,type])).rows;
  if(!rows.length)await owned(c,email,id);
  return {payments:rows.map(safe)};
 });
 route('put','extra-fees/exam/:studentId/amount',async(c,email,b,req)=>{
  await academic.ensure(c,email);const s=await owned(c,email,req.params.studentId),y=validateYear(b.academicYear),term=validTerm(b.examTerm);
  if(!school.money(b.amount))throw bad('Enter a valid non-negative examination fee.');
  const args=[email,s.id,y,term],old=(await c.query('SELECT * FROM exam_fee_amounts WHERE user_email=$1 AND student_id=$2 AND academic_year=$3 AND exam_term=$4',args)).rows[0];
  const saved=(await c.query('INSERT INTO exam_fee_amounts(user_email,student_id,academic_year,exam_term,amount) VALUES($1,$2,$3,$4,$5) ON CONFLICT(user_email,student_id,academic_year,exam_term) DO UPDATE SET amount=excluded.amount RETURNING *',[...args,b.amount])).rows[0];
  if(!old||Number(old.amount)!==Number(saved.amount))await log(req,c,s,'exam',old?'edited':'added',s.id,'Fee set · '+term+' · '+y,old,saved);
  return {fee:saved};
 });
 route('post','extra-fees/:type/:studentId/payments',async(c,email,b,req)=>{
  const type=validType(req.params.type);await academic.ensure(c,email);const s=await owned(c,email,req.params.studentId);
  const year=validateYear(school.academicYearForDate(b.paymentDate));
  if(s.completed&&year===yearLabel(now()))throw bad('This student has completed school. Choose a previous payment date.');
  const v=school.normalizeFeePayment({...b,academicYear:year}),size=type==='uniform'?Number(b.uniformSize):null,qty=type==='uniform'?Number(b.quantity??1):null,term=type==='exam'?validTerm(b.examTerm):null;
  if(type==='uniform'&&(!/^\d{1,4}(\.\d{1,2})?$/.test(String(b.uniformSize))||!(size>0)||!Number.isInteger(qty)||qty<1||qty>999))throw bad('Enter a positive numerical clothing size and quantity.');
  const key=b.requestId?String(b.requestId):null;if(key&&(key.length>120||key.includes('\0')))throw bad('Invalid request ID.');
  if(key){
   const old=(await c.query('SELECT * FROM extra_fee_payments WHERE user_email=$1 AND student_id=$2 AND fee_type=$3 AND request_key=$4',[email,s.id,type,key])).rows[0];
   if(old){
    if(JSON.stringify(school.normalizeFeePayment(old))!==JSON.stringify(v)||Number(old.uniform_size||0)!==Number(size||0)||old.quantity!==qty||old.exam_term!==term)throw bad('This payment request already exists with different details.',409);
    return {payment:safe(old),skipped:true};
   }
  }
  const historical=(await c.query('SELECT class_section FROM student_session_history WHERE user_email=$1 AND student_id=$2 AND start_year=$3',[email,s.id,Number(year.slice(0,4))])).rows[0];
  const snapshot={name:s.studentName,class:historical?.class_section||s.classSection||'',admission:JSON.parse(s.resultData||'{}').admitCardNo||''};
  const id=randomUUID(),receipt=(type==='uniform'?'UF-':'EF-')+v[1].slice(0,4)+'-'+id.toUpperCase();
  const p=(await c.query(`INSERT INTO extra_fee_payments(id,user_email,student_id,fee_type,academic_year,payment_date,payment_time,amount,payment_mode,transaction_id,remarks,voucher_data,uniform_size,quantity,exam_term,receipt_no,request_key,student_snapshot)
  VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18) RETURNING *`,[id,email,s.id,type,...v,size,qty,term,receipt,key,snapshot])).rows[0];
  await log(req,c,s,type,'added',id,'Receipt '+receipt+' · ₹'+p.amount,null,safe(p));return {payment:safe(p)};
 });
 for(const method of ['put','delete']) route(method,'extra-fees/:type/:studentId/payments/:paymentId',async(c,email,b,req)=>{
  const type=validType(req.params.type),id=req.params.paymentId;if(!/^[0-9a-f-]{36}$/i.test(id))throw bad('Invalid receipt ID.');
  const s=await owned(c,email,req.params.studentId),args=[email,s.id,type,id],old=(await c.query('SELECT * FROM extra_fee_payments WHERE user_email=$1 AND student_id=$2 AND fee_type=$3 AND id=$4',args)).rows[0];
  if(!old)throw bad('Receipt not found.',404);
  if(method==='delete'){await c.query('DELETE FROM extra_fee_payments WHERE user_email=$1 AND student_id=$2 AND fee_type=$3 AND id=$4',args);await log(req,c,s,type,'deleted',id,'Receipt deleted · '+old.receipt_no,safe(old),null);return {success:true};}
  if(!['Cash','UPI','Bank Transfer','Cheque','Card','Other'].includes(b.paymentMode))throw bad('Choose a payment mode.');
  const p=(await c.query('UPDATE extra_fee_payments SET payment_mode=$5 WHERE user_email=$1 AND student_id=$2 AND fee_type=$3 AND id=$4 RETURNING *',[...args,b.paymentMode])).rows[0];
  if(p.payment_mode!==old.payment_mode)await log(req,c,s,type,'edited',id,'Payment mode updated · '+p.receipt_no,safe(old),safe(p));return {payment:safe(p)};
 });
 route('get','extra-fees/:type/:studentId/payments/:paymentId/voucher',async(c,email,b,req)=>{
  const type=validType(req.params.type),id=req.params.paymentId;if(!/^[0-9a-f-]{36}$/i.test(id))throw bad('Invalid receipt ID.');
  const p=(await c.query('SELECT voucher_data FROM extra_fee_payments WHERE user_email=$1 AND student_id=$2 AND fee_type=$3 AND id=$4',[email,req.params.studentId,type,id])).rows[0];
  if(!p?.voucher_data)throw bad('Voucher not found.',404);return {voucher:p.voucher_data};
 });
}
module.exports={schema,install};
