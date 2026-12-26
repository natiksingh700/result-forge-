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
-- Extend earlier installations without recreating or touching receipts.
ALTER TABLE extra_fee_payments ADD COLUMN IF NOT EXISTS material_category TEXT, ADD COLUMN IF NOT EXISTS material_item TEXT;
ALTER TABLE extra_fee_payments DROP CONSTRAINT IF EXISTS extra_fee_payments_fee_type_check,
 DROP CONSTRAINT IF EXISTS extra_fee_payments_check;
ALTER TABLE extra_fee_payments ADD CONSTRAINT extra_fee_payments_fee_type_check CHECK(fee_type IN ('uniform','exam','material')),
 ADD CONSTRAINT extra_fee_payments_check CHECK(
 (fee_type='uniform' AND uniform_size IS NOT NULL AND uniform_size>0 AND quantity IS NOT NULL AND quantity>0 AND exam_term IS NULL AND material_category IS NULL AND material_item IS NULL) OR
 (fee_type='exam' AND uniform_size IS NULL AND quantity IS NULL AND exam_term IS NOT NULL AND exam_term IN ('half-yearly','yearly') AND material_category IS NULL AND material_item IS NULL) OR
 (fee_type='material' AND uniform_size IS NULL AND exam_term IS NULL AND quantity IS NOT NULL AND quantity>0 AND material_category IS NOT NULL AND material_item IS NOT NULL));
CREATE TABLE IF NOT EXISTS material_fee_catalog(
 user_email TEXT NOT NULL,category_key TEXT NOT NULL,item_key TEXT NOT NULL,category_name TEXT NOT NULL,item_name TEXT NOT NULL,
 PRIMARY KEY(user_email,category_key,item_key));
CREATE INDEX IF NOT EXISTS extra_fee_by_date ON extra_fee_payments(user_email,payment_date);
CREATE INDEX IF NOT EXISTS extra_fee_by_student ON extra_fee_payments(user_email,student_id,fee_type,academic_year);
CREATE TABLE IF NOT EXISTS exam_fee_amounts(
 user_email TEXT NOT NULL,student_id TEXT NOT NULL,academic_year TEXT NOT NULL,exam_term TEXT NOT NULL CHECK(exam_term IN ('half-yearly','yearly')),
 amount NUMERIC(12,2) NOT NULL CHECK(amount>=0),PRIMARY KEY(user_email,student_id,academic_year,exam_term)
);
`;
const bad=(message,status=400)=>Object.assign(new Error(message),{status});
const validType=t=>{if(!['uniform','exam','material'].includes(t))throw bad('Choose a fee type.');return t;};
const validTerm=t=>{if(!['half-yearly','yearly'].includes(t))throw bad('Select Half Yearly or Yearly.');return t;};
const now=()=>academic.yearForDate();
const yearLabel=y=>y+'-'+(y+1);
function validateYear(y){const start=Number(String(y).slice(0,4));if(!school.yearOK(y)||start<1000||start>now())throw bad('Choose a current or previous academic year.');return yearLabel(start);}
const label=t=>({uniform:'Uniform Fee',exam:'Examination Fee',material:'Material Fee'})[t];
const safe=p=>{const {voucher_data,...rest}=p;return {...rest,hasVoucher:!!voucher_data};};
function install(route,audit){
 async function owned(c,email,id){
  const s=(await c.query('SELECT s.*,p.completed FROM students s LEFT JOIN student_session_profiles p ON p.user_email=s.user_email AND p.student_id=s.id WHERE s.user_email=$1 AND s.id=$2',[email,id])).rows[0];
  if(!s)throw bad('Student not found in this school.',404);
  return s;
 }
 const log=(req,c,s,type,action,entityId,summary,beforeData,afterData)=>audit(req,{category:'fee',action,entityType:type+'_fee',entityId,studentId:s.id,studentName:s.studentName,classSection:s.classSection,summary:label(type)+' · '+summary,beforeData,afterData},c);
 const normalizeMaterial=(value,required=true)=>{
  const name=school.tidy(value);
  if((required&&!name)||name.length>120||/[\u0000-\u001f]/.test(name))throw bad('Enter a material name up to 120 characters.');
  return name;
 };
 async function catalog(c,email){
  const groups=new Map([['books',{name:'Books',items:[]}]]);
  const rows=(await c.query('SELECT * FROM material_fee_catalog WHERE user_email=$1 ORDER BY category_key,item_key',[email])).rows;
  for(const row of rows){
   if(!groups.has(row.category_key))groups.set(row.category_key,{name:row.category_name,items:[]});
   if(row.item_name)groups.get(row.category_key).items.push(row.item_name);
  }
  return [...groups.values()];
 }
 async function remember(c,email,category,item){
  let name=normalizeMaterial(category),itemName=normalizeMaterial(item,false),key=name.toLowerCase(),itemKey=itemName.toLowerCase();
  if(key==='books')name='Books';
  await c.query(`INSERT INTO material_fee_catalog(user_email,category_key,item_key,category_name,item_name) VALUES($1,$2,'',$3,'') ON CONFLICT DO NOTHING`,[email,key,name]);
  const saved=(await c.query(`SELECT category_name FROM material_fee_catalog WHERE user_email=$1 AND category_key=$2 AND item_key=''`,[email,key])).rows[0];
  name=saved.category_name;
  if(itemKey){
   await c.query('INSERT INTO material_fee_catalog(user_email,category_key,item_key,category_name,item_name) VALUES($1,$2,$3,$4,$5) ON CONFLICT DO NOTHING',[email,key,itemKey,name,itemName]);
   itemName=(await c.query('SELECT item_name FROM material_fee_catalog WHERE user_email=$1 AND category_key=$2 AND item_key=$3',[email,key,itemKey])).rows[0].item_name;
  }
  return {category:name,item:itemName};
 }
 route('get','extra-fees/material/catalog',async(c,email)=>({categories:await catalog(c,email)}));
 route('post','extra-fees/material/catalog',async(c,email,b)=>{await remember(c,email,b.category,b.item);return {categories:await catalog(c,email)};});
 route('get','extra-fees/:type/register',async(c,email,b,req)=>{
  const type=validType(req.params.type);await academic.ensure(c,email);
  const year=validateYear(yearLabel(req.query.year===undefined?now():Number(req.query.year)));
  const category=type==='material'&&req.query.category?normalizeMaterial(req.query.category).toLowerCase():null;
  const [roster,paid,charges,history]=await Promise.all([
   c.query(`SELECT s.id,s."studentName" AS name,s."fatherName" AS father,s."resultData"::jsonb->>'admitCardNo' AS admission,
      COALESCE(h.class_section,s."classSection") AS class,p.completed,h.start_year AS historical
      FROM students s LEFT JOIN student_session_profiles p ON p.user_email=s.user_email AND p.student_id=s.id
      LEFT JOIN student_session_history h ON h.user_email=s.user_email AND h.student_id=s.id AND h.start_year=$2 WHERE s.user_email=$1`,[email,Number(year.slice(0,4))]),
   c.query(`SELECT student_id,exam_term,SUM(amount) AS paid,COUNT(*) AS count,SUM(quantity) AS quantity,
     (array_agg(student_snapshot ORDER BY payment_date DESC,created_at DESC))[1] AS snapshot FROM extra_fee_payments
     WHERE user_email=$1 AND fee_type=$2 AND academic_year=$3 AND ($4::text IS NULL OR lower(material_category)=$4) GROUP BY student_id,exam_term`,[email,type,year,category]),
   type==='exam'?c.query('SELECT student_id,exam_term,amount FROM exam_fee_amounts WHERE user_email=$1 AND academic_year=$2',[email,year]):Promise.resolve({rows:[]}),
   c.query(`SELECT DISTINCT academic_year FROM extra_fee_payments WHERE user_email=$1 AND fee_type=$2
      UNION SELECT academic_year FROM exam_fee_amounts WHERE user_email=$1 AND $2='exam'
      UNION SELECT start_year::text||'-'||(start_year+1)::text FROM student_session_history WHERE user_email=$1`,[email,type])
  ]);
  const rows=new Map();
  const make=(id,name,cls,admission,father,former=false,archived=false)=>({id,name,class:cls,admission,father,former,archived,paid:0,count:0,quantity:0,terms:{'half-yearly':{paid:0,amount:null},yearly:{paid:0,amount:null}}});
  for(const s of roster.rows)if((year===yearLabel(now())&&!s.completed)||s.historical||paid.rows.some(p=>p.student_id===s.id)||charges.rows.some(p=>p.student_id===s.id))
    rows.set(s.id,make(s.id,s.name,s.class,s.admission,s.father,!!s.completed));
  for(const p of paid.rows){
   if(!rows.has(p.student_id)){const s=p.snapshot;rows.set(p.student_id,make(p.student_id,s.name,s.class,s.admission,'',true,true));}
   const row=rows.get(p.student_id);row.paid+=Number(p.paid);row.count+=Number(p.count);row.quantity+=Number(p.quantity||0);
   if(p.exam_term)row.terms[p.exam_term].paid=Number(p.paid);
  }
  for(const p of charges.rows){
   if(!rows.has(p.student_id))rows.set(p.student_id,make(p.student_id,'Deleted student · '+p.student_id,'','','',true,true));
   rows.get(p.student_id).terms[p.exam_term].amount=Number(p.amount);
  }
  return {year,currentYear:now(),years:[...new Set([yearLabel(now()),year,...history.rows.map(r=>r.academic_year)])].sort().reverse(),students:[...rows.values()].sort((a,b)=>String(a.name||'').localeCompare(String(b.name||''))||String(a.class||'').localeCompare(String(b.class||'')))};
 });
 route('get','extra-fees/:type/:studentId',async(c,email,b,req)=>{
  const type=validType(req.params.type),id=req.params.studentId;
  const rows=(await c.query('SELECT * FROM extra_fee_payments WHERE user_email=$1 AND student_id=$2 AND fee_type=$3 ORDER BY payment_date DESC,payment_time DESC,created_at DESC',[email,id,type])).rows;
  const active=(await c.query('SELECT 1 FROM students WHERE user_email=$1 AND id=$2',[email,id])).rowCount;
  if(!active&&!rows.length){
   const charges=type==='exam'?(await c.query('SELECT 1 FROM exam_fee_amounts WHERE user_email=$1 AND student_id=$2 LIMIT 1',[email,id])).rowCount:0;
   if(!charges)throw bad('Student fee history not found in this school.',404);
  }
  return {payments:rows.map(safe),archived:!active};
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
  const v=school.normalizeFeePayment({...b,academicYear:year}),size=type==='uniform'?Number(b.uniformSize):null,qty=type==='uniform'||type==='material'?Number(b.quantity??1):null,term=type==='exam'?validTerm(b.examTerm):null;
  if(type==='uniform'&&(!/^\d{1,4}(\.\d{1,2})?$/.test(String(b.uniformSize))||!(size>0)||!Number.isInteger(qty)||qty<1||qty>999))throw bad('Enter a positive numerical clothing size and quantity.');
  if(type==='material'&&(!Number.isInteger(qty)||qty<1||qty>999))throw bad('Enter a valid material quantity.');
  const material=type==='material'?await remember(c,email,normalizeMaterial(b.materialCategory),normalizeMaterial(b.materialItem)):{category:null,item:null};
  const key=b.requestId?String(b.requestId):null;if(key&&(key.length>120||key.includes('\0')))throw bad('Invalid request ID.');
  if(key){
   const old=(await c.query('SELECT * FROM extra_fee_payments WHERE user_email=$1 AND student_id=$2 AND fee_type=$3 AND request_key=$4',[email,s.id,type,key])).rows[0];
   if(old){
    if(JSON.stringify(school.normalizeFeePayment(old))!==JSON.stringify(v)||Number(old.uniform_size||0)!==Number(size||0)||old.quantity!==qty||old.exam_term!==term||(old.material_category??null)!==material.category||(old.material_item??null)!==material.item)throw bad('This payment request already exists with different details.',409);
    return {payment:safe(old),skipped:true};
   }
  }
  await school.validateStudentReceipt(c,email,s.id,v[1],v[0]);
  const historical=(await c.query('SELECT class_section FROM student_session_history WHERE user_email=$1 AND student_id=$2 AND start_year=$3',[email,s.id,Number(year.slice(0,4))])).rows[0];
  const snapshot={name:s.studentName,class:historical?.class_section||s.classSection||'',admission:JSON.parse(s.resultData||'{}').admitCardNo||''};
  const id=randomUUID(),receipt=({uniform:'UF-',exam:'EF-',material:'MF-'})[type]+v[1].slice(0,4)+'-'+id.toUpperCase();
  const p=(await c.query(`INSERT INTO extra_fee_payments(id,user_email,student_id,fee_type,academic_year,payment_date,payment_time,amount,payment_mode,transaction_id,remarks,voucher_data,uniform_size,quantity,exam_term,receipt_no,request_key,student_snapshot,material_category,material_item)
  VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20) RETURNING *`,[id,email,s.id,type,...v,size,qty,term,receipt,key,snapshot,material.category,material.item])).rows[0];
  await log(req,c,s,type,'added',id,'Receipt '+receipt+' · ₹'+p.amount,null,safe(p));return {payment:safe(p)};
 });
 for(const method of ['put','delete']) route(method,'extra-fees/:type/:studentId/payments/:paymentId',async(c,email,b,req)=>{
  const type=validType(req.params.type),id=req.params.paymentId;if(!/^[0-9a-f-]{36}$/i.test(id))throw bad('Invalid receipt ID.');
  const sid=req.params.studentId,args=[email,sid,type,id],old=(await c.query('SELECT * FROM extra_fee_payments WHERE user_email=$1 AND student_id=$2 AND fee_type=$3 AND id=$4',args)).rows[0];
  if(!old)throw bad('Receipt not found.',404);
  // Mode correction is scoped to this exact historical receipt. Deletion
  // still requires a live student, and no new charges can be posted.
  const s=method==='delete'?await owned(c,email,sid):{id:sid,studentName:old.student_snapshot?.name,classSection:old.student_snapshot?.class};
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
