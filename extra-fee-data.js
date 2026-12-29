'use strict';
const {randomUUID,createHash}=require('node:crypto');
const receiptIdentity=require('./receipt-identity');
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
ALTER TABLE extra_fee_payments ADD COLUMN IF NOT EXISTS material_category TEXT, ADD COLUMN IF NOT EXISTS material_item TEXT, ADD COLUMN IF NOT EXISTS supply_issue_id UUID, ADD COLUMN IF NOT EXISTS uniform_item TEXT;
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
CREATE INDEX IF NOT EXISTS extra_fee_receipt_case_lookup ON extra_fee_payments(user_email,lower(btrim(receipt_no)));
CREATE INDEX IF NOT EXISTS extra_fee_by_date ON extra_fee_payments(user_email,payment_date);
CREATE INDEX IF NOT EXISTS extra_fee_by_student ON extra_fee_payments(user_email,student_id,fee_type,academic_year);
CREATE INDEX IF NOT EXISTS extra_fee_supply_issue ON extra_fee_payments(user_email,supply_issue_id) WHERE supply_issue_id IS NOT NULL;
CREATE TABLE IF NOT EXISTS material_fee_balances(
 user_email TEXT NOT NULL,student_id TEXT NOT NULL,academic_year TEXT NOT NULL,
 amount NUMERIC(12,2) NOT NULL CHECK(amount>=0),PRIMARY KEY(user_email,student_id,academic_year));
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
const safe=p=>{const {voucher_data,receipt_versions,...rest}=p;return {...rest,hasVoucher:!!voucher_data};};
function uniformItemFor(p){
 if(p.fee_type!=='uniform')return null;
 if(p.linked_uniform_item)return p.linked_uniform_item;
 if(p.uniform_item)return p.uniform_item;
 const old=/^Payment recorded for (.+) · Size (\d+(?:\.\d+)?)$/.exec(p.remarks||'');
 return old&&Number(old[2])===Number(p.uniform_size)&&old[1]!=='Uniform'?old[1]:null;
}
const itemJoin=`LEFT JOIN school_supply_issues i ON i.user_email=p.user_email AND i.student_id=p.student_id AND i.academic_year=p.academic_year AND i.fee_type=p.fee_type AND i.voided_at IS NULL
 AND (p.supply_issue_id=i.id OR (p.supply_issue_id IS NULL AND p.request_key='supply-issue:'||i.id::text))`;
const resolveItem=({linked_uniform_item,...p})=>({...p,uniform_item:uniformItemFor({...p,linked_uniform_item})});
function install(route,audit){
 async function owned(c,email,id){
  const s=(await c.query('SELECT s.*,p.completed FROM students s LEFT JOIN student_session_profiles p ON p.user_email=s.user_email AND p.student_id=s.id WHERE s.user_email=$1 AND s.id=$2',[email,id])).rows[0];
  if(!s)throw bad('Student not found in this school.',404);
  return s;
 }
 const log=async(req,c,s,type,action,entityId,summary,beforeData,afterData)=>{
  const row=afterData?.academic_year?afterData:beforeData?.academic_year?beforeData:null;
  const cls=row?(await c.query('SELECT rf_fee_class($1,$2,$3,$4) AS class',[req.user.email,s.id,row.academic_year,row.student_snapshot?.class||null])).rows[0].class:s.classSection;
  return audit(req,{category:'fee',action,entityType:type+'_fee',entityId,studentId:s.id,studentName:s.studentName,classSection:cls,summary:label(type)+' · '+summary+(req.staffRecordActor?' · Entered by '+req.staffRecordActor:''),beforeData,afterData},c);};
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
 // The transfer picker includes archived receipt owners but never grants write access to them.
 route('get','extra-fees/:type/transfer-students',async(c,email,b,req)=>{
  const type=validType(req.params.type);await academic.ensure(c,email);
  const result=await c.query(`WITH receipt_owners AS (
    SELECT DISTINCT ON(student_id) student_id,student_snapshot AS snapshot
    FROM extra_fee_payments WHERE user_email=$1 AND fee_type=$2
    ORDER BY student_id,payment_date DESC,payment_time DESC,created_at DESC
   ), ids AS (
    SELECT id AS student_id FROM students WHERE user_email=$1
    UNION SELECT student_id FROM receipt_owners
    UNION SELECT student_id FROM exam_fee_amounts WHERE user_email=$1 AND $2='exam'
    UNION SELECT student_id FROM material_fee_balances WHERE user_email=$1 AND $2='material'
   )
   SELECT ids.student_id AS id,COALESCE(s."studentName",r.snapshot->>'name','Deleted student · '||ids.student_id) AS name,
    COALESCE(s."classSection",r.snapshot->>'class','') AS class,
    COALESCE(s."resultData"::jsonb->>'admitCardNo',r.snapshot->>'admission','') AS admission,
    (s.id IS NULL) AS archived FROM ids
   LEFT JOIN students s ON s.user_email=$1 AND s.id=ids.student_id
   LEFT JOIN receipt_owners r ON r.student_id=ids.student_id
   ORDER BY name,class,id`,[email,type]);
  return {students:result.rows};
 });
 route('get','extra-fees/:type/:studentId/export',async(c,email,b,req)=>{
  const type=validType(req.params.type),id=req.params.studentId;
  const student=(await c.query(`SELECT id,"studentName" AS name,"classSection" AS class,"resultData"::jsonb->>'admitCardNo' AS admission FROM students WHERE user_email=$1 AND id=$2`,[email,id])).rows[0];
  const rows=(await c.query(`SELECT p.*,i.item AS linked_uniform_item FROM extra_fee_payments p ${itemJoin} WHERE p.user_email=$1 AND p.student_id=$2 AND p.fee_type=$3 ORDER BY p.payment_date,p.payment_time,p.created_at,p.id`,[email,id,type])).rows;
  const amounts=type==='exam'?(await c.query('SELECT academic_year,exam_term,amount FROM exam_fee_amounts WHERE user_email=$1 AND student_id=$2 ORDER BY academic_year,exam_term',[email,id])).rows:type==='material'?(await c.query('SELECT academic_year,amount FROM material_fee_balances WHERE user_email=$1 AND student_id=$2 ORDER BY academic_year',[email,id])).rows:[];
  if(!student&&!rows.length&&!amounts.length)throw bad('Student fee history not found in this school.',404);
  const snapshot=rows.at(-1)?.student_snapshot;
  return {type:'result-forge-extra-fee-ledger',version:1,feeType:type,
   student:{id,name:student?.name||snapshot?.name||'Deleted student · '+id,class:student?.class||snapshot?.class||'',admission:student?.admission||snapshot?.admission||'',archived:!student},
   payments:rows.map(({user_email,...row})=>resolveItem(row)),amounts,catalog:type==='material'?await catalog(c,email):[]};
 });
 const prefix=t=>({uniform:'UF-',exam:'EF-',material:'MF-'})[t];
 const validSize=x=>['string','number'].includes(typeof x)&&/^\d{1,4}(\.\d{1,2})?$/.test(String(x))&&Number(x)>0;
 const validQuantity=x=>['string','number'].includes(typeof x)&&/^\d{1,3}$/.test(String(x))&&Number(x)>=1&&Number(x)<=999;
 function verifyIdentity(row,type,sid){
  school.assertImportStudent(row,sid);
  receiptIdentity.assertFeeType(row,type);
 }
 function importedSnapshot(row,s,cls){
  const snapshot=row.student_snapshot??row.studentSnapshot;
  if(snapshot==null)return {name:s.studentName,class:cls,admission:JSON.parse(s.resultData||'{}').admitCardNo||''};
  if(typeof snapshot!=='object'||Array.isArray(snapshot))throw bad('Invalid receipt student snapshot.');
  for(const k of ['name','class','admission'])if((typeof snapshot[k]!=='string'&&!(k==='class'&&snapshot[k]===null)&&!(k==='admission'&&typeof snapshot[k]==='number'))||String(snapshot[k]).length>1000||String(snapshot[k]).includes('\0'))throw bad('Invalid receipt student snapshot.');
  if(!snapshot.name.trim())throw bad('Invalid receipt student name.');
  return {name:snapshot.name,class:snapshot.class,admission:snapshot.admission};
 }
 route('post','extra-fees/:type/:studentId/import',async(c,email,b,req)=>{
  const type=validType(req.params.type);await academic.ensure(c,email);
  const s=await owned(c,email,req.params.studentId),sid=s.id;
  receiptIdentity.assertFeeType(b,type);
  school.assertImportStudent(b,sid);
  const {payments=[],amounts=[],catalog:catalogRows=[]}=b;
  if(![payments,amounts,catalogRows].every(Array.isArray)||payments.length>5000||amounts.length>200||catalogRows.length>3000||!(payments.length+amounts.length+catalogRows.length)||!['exam','material'].includes(type)&&amounts.length||type!=='material'&&catalogRows.length)
   throw bad('Choose a valid extra-fee export.');
  const out={added:0,skipped:0,rejected:0,amounts:0,catalog:0,errors:[]},occurrences=new Map();
  for(const [kind,list] of Object.entries({catalog:catalogRows,amounts,payments})){
   for(const [i,row] of list.entries()){
    await c.query('SAVEPOINT extra_fee_import_row');
    try{
     verifyIdentity(row,type,sid);
     if(kind==='catalog'){
      const items=row.items??[row.item??''];
      if(!Array.isArray(items)||items.length>3000)throw bad('Invalid catalog items.');
      const name=normalizeMaterial(row.name??row.category);
      await remember(c,email,name,'');for(const item of items)await remember(c,email,name,item);
      out.catalog++;
     }else if(kind==='amounts'){
      if(type==='material'){
       const year=validateYear(row.academicYear??row.academic_year),amount=row.amount;
       if(!school.money(amount))throw bad('Enter a valid material opening balance.');
       const old=(await c.query('SELECT * FROM material_fee_balances WHERE user_email=$1 AND student_id=$2 AND academic_year=$3',[email,sid,year])).rows[0];
       if(old){if(Number(old.amount)!==Number(amount))throw bad('Existing material opening balance differs. Review manually.');out.skipped++;}
       else{await school.validateFeeAllocation(c,email,sid,year);const saved=(await c.query('INSERT INTO material_fee_balances(user_email,student_id,academic_year,amount) VALUES($1,$2,$3,$4) RETURNING *',[email,sid,year,amount])).rows[0];await log(req,c,s,type,'added',sid,'Imported opening balance · '+year,null,saved);out.amounts++;}
      }else{
      const year=validateYear(row.academicYear??row.academic_year),term=validTerm(row.examTerm??row.exam_term),amount=row.amount;
      if(!school.money(amount))throw bad('Enter a valid non-negative examination fee.');
      const args=[email,sid,year,term];
      const old=(await c.query('SELECT * FROM exam_fee_amounts WHERE user_email=$1 AND student_id=$2 AND academic_year=$3 AND exam_term=$4',args)).rows[0];
      if(old){if(Number(old.amount)!==Number(amount))throw bad('Existing examination fee differs. Review manually.');out.skipped++;}
      else{
       await school.validateFeeAllocation(c,email,sid,year);
       const saved=(await c.query('INSERT INTO exam_fee_amounts(user_email,student_id,academic_year,exam_term,amount) VALUES($1,$2,$3,$4,$5) RETURNING *',[...args,amount])).rows[0];
       await log(req,c,s,type,'added',sid,'Imported fee · '+term+' · '+year,null,saved);out.amounts++;
      }
      }
     }else{
      const year=validateYear(row.academicYear??row.academic_year??school.academicYearForDate(row.paymentDate??row.payment_date));
      const v=school.normalizeFeePayment({...row,academicYear:year});
      if(type!=='exam'&&school.academicYearForDate(v[1])!==year)throw bad('Purchase session must match the actual payment date.');
      const rawSize=row.uniformSize??row.uniform_size;
      const rawQty=row.quantity===undefined?1:row.quantity,size=type==='uniform'?Number(rawSize):null,qty=type!=='exam'?Number(rawQty):null,term=type==='exam'?validTerm(row.examTerm??row.exam_term):null;
      if(type==='uniform'&&!validSize(rawSize))throw bad('Enter a positive numerical clothing size.');
      if(type!=='exam'&&!validQuantity(rawQty))throw bad('Enter a valid quantity.');
      const mat=type==='material'?await remember(c,email,normalizeMaterial(row.materialCategory??row.material_category),normalizeMaterial(row.materialItem??row.material_item)):{category:null,item:null};
      const uniformItem=type==='uniform'?normalizeMaterial(row.uniformItem??row.uniform_item,false)||null:null;
      const fields=[...v,size,qty,term,mat.category,mat.item];
      let receipt=receiptIdentity.importedReceiptNumber(row,type);
      if(!receipt){const hash=createHash('sha256').update(JSON.stringify([type,sid,...fields])).digest('hex'),n=(occurrences.get(hash)||0)+1;occurrences.set(hash,n);receipt=prefix(type)+'LEG-'+hash+'-'+n;}
      if(type==='uniform'&&await require('./school-supply').isVoidedUniformReceipt(c,email,{...row,receipt_no:receipt}))throw bad('This receipt belonged to a deleted uniform sale and cannot be restored.',409);
      const old=await receiptIdentity.findImportedReceipt(c,email,type,receipt);
      if(old){
       const prior=[...school.normalizeFeePayment(old),old.uniform_size==null?null:Number(old.uniform_size),old.quantity,old.exam_term,old.material_category,old.material_item];
       if(old.student_id!==sid||old.fee_type!==type||JSON.stringify(prior)!==JSON.stringify(fields)||(old.uniform_item&&uniformItem&&old.uniform_item.toLowerCase()!==uniformItem.toLowerCase()))throw bad('That receipt already exists with different details.');
       out.skipped++;
      }else{
       await school.validateStudentReceipt(c,email,sid,v[1],v[0]);
       require('./payment-datetime').assertActualPaymentTime(v[1],v[2]);
       const cls=(await c.query('SELECT rf_fee_class($1,$2,$3,NULL) AS class',[email,sid,year])).rows[0].class;
       const snapshot=importedSnapshot(row,s,cls),id=randomUUID();
       const p=(await c.query(`INSERT INTO extra_fee_payments(id,user_email,student_id,fee_type,academic_year,payment_date,payment_time,amount,payment_mode,transaction_id,remarks,voucher_data,uniform_size,quantity,exam_term,receipt_no,request_key,student_snapshot,material_category,material_item,uniform_item)
        VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,NULL,$17,$18,$19,$20) RETURNING *`,[id,email,sid,type,...v,size,qty,term,receipt,snapshot,mat.category,mat.item,uniformItem])).rows[0];
       await log(req,c,s,type,'added',id,'Imported receipt '+receipt+' · ₹'+p.amount,null,safe(p));out.added++;
      }
     }
     await c.query('RELEASE SAVEPOINT extra_fee_import_row');
    }catch(e){
     await c.query('ROLLBACK TO SAVEPOINT extra_fee_import_row');await c.query('RELEASE SAVEPOINT extra_fee_import_row');
     if(e.status!==400&&e.status!==409)throw e;
     out.rejected++;out.errors.push(kind+' row '+(i+1)+': '+e.message);
    }
   }
  }
  return out;
 });
 route('get','extra-fees/:type/register',async(c,email,b,req)=>{
  const type=validType(req.params.type);await academic.ensure(c,email);
  const year=validateYear(yearLabel(req.query.year===undefined?now():Number(req.query.year)));
  const category=type==='material'&&req.query.category?normalizeMaterial(req.query.category).toLowerCase():null;
  const [roster,paid,charges,history,materialTotals]=await Promise.all([
   c.query(`SELECT s.id,s."studentName" AS name,s."fatherName" AS father,s."resultData"::jsonb->>'admitCardNo' AS admission,
      rf_fee_class(s.user_email,s.id,$2::text||'-'||($2::integer+1)::text,NULL) AS class,p.completed,p.start_year,p.admission_year,p.admission_date,h.start_year AS historical
      FROM students s LEFT JOIN student_session_profiles p ON p.user_email=s.user_email AND p.student_id=s.id
      LEFT JOIN student_session_history h ON h.user_email=s.user_email AND h.student_id=s.id AND h.start_year=$2 WHERE s.user_email=$1`,[email,Number(year.slice(0,4))]),
   c.query(`SELECT student_id,exam_term,SUM(amount) AS paid,COUNT(*) AS count,SUM(quantity) AS quantity,
     (array_agg(student_snapshot ORDER BY payment_date DESC,created_at DESC))[1] AS snapshot,(array_agg(rf_fee_class(user_email,student_id,academic_year,student_snapshot->>'class') ORDER BY payment_date DESC,created_at DESC))[1] AS resolved_class FROM extra_fee_payments
     WHERE user_email=$1 AND fee_type=$2 AND academic_year=$3 AND ($4::text IS NULL OR lower(material_category)=$4) GROUP BY student_id,exam_term`,[email,type,year,category]),
   type==='exam'?c.query('SELECT student_id,exam_term,amount FROM exam_fee_amounts WHERE user_email=$1 AND academic_year=$2',[email,year]):type==='material'?c.query('SELECT student_id,amount FROM material_fee_balances WHERE user_email=$1 AND academic_year=$2',[email,year]):c.query("SELECT student_id,SUM(amount) AS amount,SUM(quantity) AS issued_quantity,(array_agg(student_name ORDER BY issued_at DESC))[1] AS student_name,(array_agg(class_section ORDER BY issued_at DESC))[1] AS class_section FROM school_supply_issues WHERE user_email=$1 AND fee_type='uniform' AND academic_year=$2 AND voided_at IS NULL GROUP BY student_id",[email,year]),
   c.query(`SELECT DISTINCT academic_year FROM extra_fee_payments WHERE user_email=$1 AND fee_type=$2
      UNION SELECT academic_year FROM exam_fee_amounts WHERE user_email=$1 AND $2='exam'
      UNION SELECT academic_year FROM material_fee_balances WHERE user_email=$1 AND $2='material'
      UNION SELECT academic_year FROM school_supply_issues WHERE user_email=$1 AND fee_type=$2 AND voided_at IS NULL
      UNION SELECT start_year::text||'-'||(start_year+1)::text FROM student_session_history WHERE user_email=$1`,[email,type]),
   type==='material'?c.query("SELECT student_id,SUM(amount) AS paid FROM extra_fee_payments WHERE user_email=$1 AND fee_type='material' AND academic_year=$2 GROUP BY student_id",[email,year]):Promise.resolve({rows:[]})
  ]);
  const rows=new Map();
  const make=(id,name,cls,admission,father,former=false,archived=false)=>({id,name,class:cls,admission,father,former,archived,paid:0,count:0,quantity:0,openingBalance:null,materialPaid:0,uniformAmount:null,uniformIssuedQuantity:null,terms:{'half-yearly':{paid:0,amount:null},yearly:{paid:0,amount:null}}});
  const sessionStart=Number(year.slice(0,4));
  for(const s of roster.rows){
   // A continuing pupil with a known/current roster and no prior admission
   // restriction may have exam fees to configure in an earlier session even
   // when there is no existing receipt. Never include pre-admission pupils.
   const eligibleEarlier=['exam','material'].includes(type)&&!s.completed&&sessionStart<now()&&
     (s.admission_year==null||sessionStart>=Number(s.admission_year))&&
     (!s.admission_date||sessionStart>=Number(school.academicYearForDate(String(s.admission_date).slice(0,10)).slice(0,4)));
   if((year===yearLabel(now())&&!s.completed)||s.historical||eligibleEarlier||paid.rows.some(p=>p.student_id===s.id)||charges.rows.some(p=>p.student_id===s.id))
    rows.set(s.id,make(s.id,s.name,s.class,s.admission,s.father,!!s.completed));
  }
  for(const p of paid.rows){
   if(!rows.has(p.student_id)){const s=p.snapshot;rows.set(p.student_id,make(p.student_id,s.name,p.resolved_class,s.admission,'',true,true));}
   const row=rows.get(p.student_id);row.paid+=Number(p.paid);row.count+=Number(p.count);row.quantity+=Number(p.quantity||0);
   if(p.exam_term)row.terms[p.exam_term].paid=Number(p.paid);
  }
  for(const p of charges.rows){
   if(!rows.has(p.student_id))rows.set(p.student_id,make(p.student_id,p.student_name||('Deleted student · '+p.student_id),p.class_section||'','','',true,true));
   if(type==='material')rows.get(p.student_id).openingBalance=Number(p.amount);else if(type==='uniform'){rows.get(p.student_id).uniformAmount=Number(p.amount);rows.get(p.student_id).uniformIssuedQuantity=Number(p.issued_quantity);}else rows.get(p.student_id).terms[p.exam_term].amount=Number(p.amount);
  }
  if(type==='material')for(const p of materialTotals.rows){const row=rows.get(p.student_id);if(row)row.materialPaid=Number(p.paid);}
  return {year,currentYear:now(),years:[...new Set([yearLabel(now()),...(['exam','material'].includes(type)?[yearLabel(now()-1)]:[]),year,...history.rows.map(r=>r.academic_year)])].sort().reverse(),students:[...rows.values()].sort((a,b)=>String(a.name||'').localeCompare(String(b.name||''))||String(a.class||'').localeCompare(String(b.class||'')))};
 });
 route('get','extra-fees/:type/:studentId',async(c,email,b,req)=>{
  const type=validType(req.params.type),id=req.params.studentId;
  const rows=(await c.query(`SELECT p.id,p.user_email,p.student_id,p.fee_type,p.academic_year,p.payment_date,p.payment_time,p.amount,p.payment_mode,p.transaction_id,p.remarks,p.uniform_size,p.quantity,p.exam_term,p.receipt_no,p.request_key,p.student_snapshot,p.created_at,p.material_category,p.material_item,p.uniform_item,i.item AS linked_uniform_item,i.id AS issue_id,p.voucher_data IS NOT NULL AND p.voucher_data <> '' AS "hasVoucher",rf_fee_class(p.user_email,p.student_id,p.academic_year,p.student_snapshot->>'class') AS resolved_class FROM extra_fee_payments p ${itemJoin} WHERE p.user_email=$1 AND p.student_id=$2 AND p.fee_type=$3 ORDER BY p.payment_date DESC,p.payment_time DESC,p.created_at DESC`,[email,id,type])).rows.map(resolveItem);
  const active=(await c.query('SELECT 1 FROM students WHERE user_email=$1 AND id=$2',[email,id])).rowCount;
  if(!active&&!rows.length){
   const charges=type==='exam'?(await c.query('SELECT 1 FROM exam_fee_amounts WHERE user_email=$1 AND student_id=$2 LIMIT 1',[email,id])).rowCount:type==='material'?(await c.query('SELECT 1 FROM material_fee_balances WHERE user_email=$1 AND student_id=$2 LIMIT 1',[email,id])).rowCount:(await c.query("SELECT 1 FROM school_supply_issues WHERE user_email=$1 AND student_id=$2 AND fee_type='uniform' AND voided_at IS NULL LIMIT 1",[email,id])).rowCount;
   if(!charges)throw bad('Student fee history not found in this school.',404);
  }
  const cancelled=(await c.query("SELECT receipt_no,academic_year,original_extra_id AS id,original->>'payment_date' AS payment_date,original->>'amount' AS amount,reason,state,recorded_at FROM rf_receipt_archive WHERE user_email=$1 AND student_id=$2 AND kind=$3 ORDER BY recorded_at DESC",[email,id,type])).rows;
  return {payments:rows,cancelled,archived:!active,uniformIssues:type==='uniform'?await require('./school-supply').uniformIssues(c,email,id):[],materialIssues:type==='material'?await require('./school-supply').materialIssues(c,email,id):[]};
 });
 async function saveExaminationAmounts(c,email,b,req,items){
  await academic.ensure(c,email);const s=await owned(c,email,req.params.studentId),y=validateYear(b.academicYear);
  if(!Array.isArray(items)||items.length<1||items.length>2)throw bad('Enter one or both examination term fees.');
  const fees=items.map(item=>{
   const term=validTerm(item?.examTerm),raw=item?.amount;
   if(!['string','number'].includes(typeof raw)||!school.money(raw))throw bad('Enter a valid non-negative examination fee.');
   return {term,amount:Number(raw)};
  });
  if(new Set(fees.map(f=>f.term)).size!==fees.length)throw bad('Choose each exam term only once.');
  const olds=(await c.query('SELECT * FROM exam_fee_amounts WHERE user_email=$1 AND student_id=$2 AND academic_year=$3 AND exam_term=ANY($4::text[])',[email,s.id,y,fees.map(f=>f.term)])).rows;
  const previous=new Map(olds.map(row=>[row.exam_term,row]));
  if(fees.some(f=>!previous.has(f.term)||(f.amount!==0&&f.amount!==Number(previous.get(f.term).amount))))await school.validateFeeAllocation(c,email,s.id,y);
  const saved=(await c.query(`INSERT INTO exam_fee_amounts(user_email,student_id,academic_year,exam_term,amount)
   SELECT $1,$2,$3,x.term,x.amount FROM unnest($4::text[],$5::numeric[]) AS x(term,amount)
   ON CONFLICT(user_email,student_id,academic_year,exam_term) DO UPDATE SET amount=excluded.amount RETURNING *`,[email,s.id,y,fees.map(f=>f.term),fees.map(f=>f.amount)])).rows;
  for(const row of saved){const old=previous.get(row.exam_term);if(!old||Number(old.amount)!==Number(row.amount))await log(req,c,s,'exam',old?'edited':'added',s.id,'Fee set · '+row.exam_term+' · '+y,old,row);}
  return saved;
 }
 route('put','extra-fees/material/:studentId/balance',async(c,email,b,req)=>{
  await academic.ensure(c,email);const s=await owned(c,email,req.params.studentId),year=validateYear(b.academicYear);
  if(!['string','number'].includes(typeof b.amount)||!school.money(b.amount))throw bad('Enter a valid material opening balance.');
  const args=[email,s.id,year],old=(await c.query('SELECT * FROM material_fee_balances WHERE user_email=$1 AND student_id=$2 AND academic_year=$3',args)).rows[0];
  if(!old||(Number(b.amount)!==0&&Number(old.amount)!==Number(b.amount)))await school.validateFeeAllocation(c,email,s.id,year);
  const saved=(await c.query('INSERT INTO material_fee_balances(user_email,student_id,academic_year,amount) VALUES($1,$2,$3,$4) ON CONFLICT(user_email,student_id,academic_year) DO UPDATE SET amount=excluded.amount RETURNING *',[...args,b.amount])).rows[0];
  if(!old||Number(old.amount)!==Number(saved.amount))await log(req,c,s,'material',old?'edited':'added',s.id,'Opening balance set · '+year,old,saved);
  return {balance:saved};
 });
 route('put','extra-fees/exam/:studentId/amount',async(c,email,b,req)=>({fee:(await saveExaminationAmounts(c,email,b,req,[b]))[0]}));
 route('put','extra-fees/exam/:studentId/amounts',async(c,email,b,req)=>({fees:await saveExaminationAmounts(c,email,b,req,b.amounts)}));
 const recordPayment=async(c,email,b,req)=>{
  const type=validType(req.params.type);receiptIdentity.assertFeeType(b,type);await academic.ensure(c,email);const s=await owned(c,email,req.params.studentId);
  const year=validateYear((type==='exam'||req.feeCategoryCorrection===true)&&b.academicYear?b.academicYear:school.academicYearForDate(b.paymentDate));
  const v=school.normalizeFeePayment({...b,academicYear:year}),rawQty=b.quantity===undefined?1:b.quantity,size=type==='uniform'?Number(b.uniformSize):null,qty=type==='uniform'||type==='material'?Number(rawQty):null,term=type==='exam'?validTerm(b.examTerm):null;
  if(type==='uniform'&&(!validSize(b.uniformSize)||!validQuantity(rawQty)))throw bad('Enter a positive numerical clothing size and quantity.');
  if(type==='material'&&!validQuantity(rawQty))throw bad('Enter a valid material quantity.');
  const material=type==='material'?await remember(c,email,normalizeMaterial(b.materialCategory),normalizeMaterial(b.materialItem)):{category:null,item:null};
  const linkedIssue=req.supplyIssueId||null,uniformItem=type==='uniform'?normalizeMaterial(b.uniformItem,false)||null:null;
  const key=b.requestId?String(b.requestId):null;if(key&&(key.length>120||key.includes('\0')))throw bad('Invalid request ID.');
  if(key){
   const old=(await c.query('SELECT * FROM extra_fee_payments WHERE user_email=$1 AND student_id=$2 AND fee_type=$3 AND request_key=$4',[email,s.id,type,key])).rows[0];
   if(old){
    if(JSON.stringify(school.normalizeFeePayment(old))!==JSON.stringify(v)||Number(old.uniform_size||0)!==Number(size||0)||old.quantity!==qty||old.exam_term!==term||(old.material_category??null)!==material.category||(old.material_item??null)!==material.item||(old.supply_issue_id??null)!==linkedIssue||(old.uniform_item&&old.uniform_item.toLowerCase()!==String(uniformItem||'').toLowerCase()))throw bad('This payment request already exists with different details.',409);
    return {payment:safe(old),skipped:true};
   }
  }
  await school.validateStudentReceipt(c,email,s.id,v[1],v[0]);
  require('./payment-datetime').assertActualPaymentTime(v[1],v[2]);
  const cls=(await c.query('SELECT rf_fee_class($1,$2,$3,NULL) AS class',[email,s.id,year])).rows[0].class;
  const snapshot={name:s.studentName,class:cls,admission:JSON.parse(s.resultData||'{}').admitCardNo||''};
  const id=randomUUID(),receipt=({uniform:'UF-',exam:'EF-',material:'MF-'})[type]+v[1].slice(0,4)+'-'+id.toUpperCase();
  await require('./receipt-versions').markIssue(c,email,s.id,year,type,{term,issueId:linkedIssue,actor:req.staffRecordActor});
  const p=(await c.query(`INSERT INTO extra_fee_payments(id,user_email,student_id,fee_type,academic_year,payment_date,payment_time,amount,payment_mode,transaction_id,remarks,voucher_data,uniform_size,quantity,exam_term,receipt_no,request_key,student_snapshot,material_category,material_item,supply_issue_id,uniform_item)
  VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21,$22) RETURNING *`,[id,email,s.id,type,...v,size,qty,term,receipt,key,snapshot,material.category,material.item,linkedIssue,uniformItem])).rows[0];
  await log(req,c,s,type,'added',id,'Receipt '+receipt+' · ₹'+p.amount,null,safe(p));return {payment:safe(p)};
 };
 route('post','extra-fees/:type/:studentId/payments',recordPayment);
 for(const method of ['put','delete']) route(method,'extra-fees/:type/:studentId/payments/:paymentId',async(c,email,b,req)=>{
  const type=validType(req.params.type),id=req.params.paymentId;if(!/^[0-9a-f-]{36}$/i.test(id))throw bad('Invalid receipt ID.');
  const sid=req.params.studentId,args=[email,sid,type,id],old=(await c.query('SELECT * FROM extra_fee_payments WHERE user_email=$1 AND student_id=$2 AND fee_type=$3 AND id=$4',args)).rows[0];
  if(!old)throw bad('Receipt not found.',404);
  // Mode correction is scoped to this exact historical receipt. Deletion
  // still requires a live student, and no new charges can be posted.
  const s=method==='delete'?await owned(c,email,sid):{id:sid,studentName:old.student_snapshot?.name,classSection:old.student_snapshot?.class};
  if(method==='delete'){const reason=String(b.reason||'').trim();if(reason.length>500)throw bad('Enter a cancellation reason up to 500 characters.');await c.query("SELECT set_config('app.rf_receipt_reason',$1,true)",[reason||'Payment cancelled']);await c.query('DELETE FROM extra_fee_payments WHERE user_email=$1 AND student_id=$2 AND fee_type=$3 AND id=$4',args);await log(req,c,s,type,'deleted',id,'Receipt deleted · '+old.receipt_no,safe(old),null);return {success:true};}
  if(!['Cash','UPI','PhonePe','Google Pay','Paytm','Bank Transfer','Cheque','Card','Other'].includes(b.paymentMode))throw bad('Choose a payment mode.');
  const p=(await c.query('UPDATE extra_fee_payments SET payment_mode=$5 WHERE user_email=$1 AND student_id=$2 AND fee_type=$3 AND id=$4 RETURNING *',[...args,b.paymentMode])).rows[0];
  if(p.payment_mode!==old.payment_mode)await log(req,c,s,type,'edited',id,'Payment mode updated · '+p.receipt_no,safe(old),safe(p));return {payment:safe(p)};
 });
 route('get','extra-fees/:type/:studentId/payments/:paymentId/voucher',async(c,email,b,req)=>{
  const type=validType(req.params.type),id=req.params.paymentId;if(!/^[0-9a-f-]{36}$/i.test(id))throw bad('Invalid receipt ID.');
  const p=(await c.query('SELECT voucher_data FROM extra_fee_payments WHERE user_email=$1 AND student_id=$2 AND fee_type=$3 AND id=$4',[email,req.params.studentId,type,id])).rows[0];
  if(!p?.voucher_data)throw bad('Voucher not found.',404);return {voucher:p.voucher_data};
 });
 return {recordPayment};
}
module.exports={uniformItemFor,schema,install};
