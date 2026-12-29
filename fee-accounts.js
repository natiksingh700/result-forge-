'use strict';
const academic=require('./academic-session');
const late=require('./regular-late-fee');
const bad=message=>Object.assign(Error(message),{status:400});
const cents=n=>{
 const v=String(n??0).trim();
 if(!/^(?:\d+|\d{1,3}(?:,\d{2})*,\d{3}|\d{1,3}(?:,\d{3})+)(?:\.\d{1,2})?$/.test(v))throw bad('Enter an amount with up to two decimal places.');
 const [a,b='']=v.replaceAll(',','').split('.');
 const p=Number(a+b.padEnd(2,'0'));
 if(!Number.isSafeInteger(p))throw bad('Amount exceeds supported precision.');
 return p;
};
function totals({opening=0,transport=0,extra=0,previous=0,credit=0,discount=0,paid=0}){
 const gross=cents(opening)+cents(transport)+cents(extra)+cents(previous);
 const net=Math.max(0,gross-cents(discount)),cash=cents(paid)+cents(credit);
 return {gross:gross/100,net:net/100,paid:cents(paid)/100,remaining:Math.max(0,net-cash)/100,advance:Math.max(0,cash-net)/100,
  status:cash>net?'Advance Paid':!gross?'No Fee Assigned':cash===net?'Fully Paid':cash?'Partially Paid':'Unpaid',review:cents(discount)>gross};
}
function approval(body,email){
 const reason=String(body?.reason||'').trim(),category=String(body?.category||'General').trim();
 if(!reason||reason.length>300||!category||category.length>80)throw bad('Enter the discount category and reason.');
 return {category,reason,approvedBy:email};
}
const schema=`
ALTER TABLE fee_ledger_month_discounts ADD COLUMN IF NOT EXISTS approval jsonb;
ALTER TABLE transport_ledger_month_discounts ADD COLUMN IF NOT EXISTS approval jsonb;
ALTER TABLE transport_route_rates ADD COLUMN IF NOT EXISTS auto_opening BOOLEAN NOT NULL DEFAULT TRUE;
CREATE TABLE IF NOT EXISTS rf_receipt_archive(
 user_email text NOT NULL,kind text NOT NULL,original_id bigint NOT NULL,student_id text NOT NULL,
 academic_year text NOT NULL,receipt_no text NOT NULL,request_key text,original jsonb NOT NULL,
 reason text NOT NULL,actor text NOT NULL,recorded_at timestamptz NOT NULL DEFAULT now(),
 state text NOT NULL CHECK(state IN ('CANCELLED','REFUNDED')), PRIMARY KEY(user_email,kind,receipt_no));
CREATE INDEX IF NOT EXISTS rf_reserved_numbers ON rf_receipt_archive(user_email,lower(trim(receipt_no)));
CREATE INDEX IF NOT EXISTS rf_reserved_requests ON rf_receipt_archive(user_email,student_id,request_key);
CREATE OR REPLACE FUNCTION rf_check_reserved_receipt() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF EXISTS(SELECT FROM rf_receipt_archive WHERE user_email=NEW.user_email AND
 (lower(trim(receipt_no))=lower(trim(NEW.receipt_no)) OR
 (student_id=NEW.student_id AND request_key=NEW.request_key AND kind=TG_ARGV[0]))) THEN
 RAISE EXCEPTION 'Receipt already reversed' USING ERRCODE='23505';
 END IF;
 IF NEW.request_key IS NOT NULL AND NEW.student_snapshot->'school' IS NULL THEN
  NEW.student_snapshot:=coalesce(NEW.student_snapshot,'{}'::jsonb)||jsonb_build_object(
   'school',(SELECT jsonb_build_object('name',school_name,'address',school_address,'phone',school_phone) FROM user_settings WHERE email=NEW.user_email),
   'father',(SELECT "fatherName" FROM students WHERE user_email=NEW.user_email AND id=NEW.student_id),
   'receiver',COALESCE(NULLIF(current_setting('app.fee_receiver',true),''),NEW.user_email));
 END IF;
 RETURN NEW;
END $$;
`+['fee','transport'].map((prefix,i)=>`
DROP TRIGGER IF EXISTS zz_rf_reserved_receipt ON ${prefix}_ledger_payments;
CREATE TRIGGER zz_rf_reserved_receipt BEFORE INSERT ON ${prefix}_ledger_payments FOR EACH ROW EXECUTE FUNCTION rf_check_reserved_receipt('${i?'transport':'school'}');
CREATE INDEX IF NOT EXISTS rf_${prefix}_session ON ${prefix}_ledger_payments(user_email,left(academic_year,4),student_id);
`).join('');
// Move the whole original, including its voucher, atomically. All existing
// receipt queries (including portal and accounting) see only active payments.
async function reverse(c,email,sid,id,kind,body){
 const reason=String(body.reason||'').trim(),state=body.state||'CANCELLED';
 if(!reason||reason.length>500||!['CANCELLED','REFUNDED'].includes(state))throw bad('Enter a reason of up to 500 characters.');
 const table=kind==='school'?'fee_ledger_payments':'transport_ledger_payments';
 const r=await c.query(`WITH moved AS (
 DELETE FROM ${table} WHERE user_email=$1 AND student_id=$2 AND id=$3 RETURNING *)
 INSERT INTO rf_receipt_archive(user_email,student_id,original_id,academic_year,receipt_no,request_key,kind,reason,state,actor,original)
 SELECT user_email,student_id,id,academic_year,COALESCE(NULLIF(receipt_no,''),'LEGACY-'||id),request_key,$4,$5,$6,COALESCE(NULLIF(current_setting('app.fee_receiver',true),''),user_email),to_jsonb(m) FROM moved m
 RETURNING original-'voucher_data'-'receipt_versions' AS record`,[email,sid,id,kind,reason,state]);
 if(!r.rowCount)throw bad('Receipt not found or already reversed.');
 return r.rows[0].record;
}
async function overview(c,email,body,req,register){
 const year=Number(req.query.year||academic.yearForDate());
 if(!Number.isInteger(year)||year<1000||year>academic.yearForDate())throw bad('Select a valid session.');
 const args=[email,String(year)];
 const locked=(await c.query("SELECT feature FROM rf_school_feature_locks WHERE user_email=$1 AND feature='transport_fee'",[email])).rowCount;
 const transport=locked?[]:(await register(c,email,body,req)).students;
 const people=(await c.query(`SELECT s.id AS student_id,s."studentName" AS name,s."fatherName" AS father,s."classSection" AS current_class,
 s."resultData"::jsonb->>'admitCardNo' AS admission,jsonb_build_object('feeAmount',s."resultData"::jsonb->'feeAmount','feeDiscount',s."resultData"::jsonb->'feeDiscount')::text AS fee_data,
 p.start_year,p.completed,p.admission_year,p.admission_date::text AS admission_date,h.class_section,h.base_fee,h.admission_fee,h.legacy_discount,h.admission_prorated,h.start_year IS NOT NULL AS historical_fee_known,
 y.opening_balance AS opening_balance_total,y.opening_balance_source='manual' OR y.opening_balance>0 AS opening_balance_manual,
 y.student_id IS NOT NULL AS has_ledger
 FROM students s JOIN student_session_profiles p ON p.user_email=s.user_email AND p.student_id=s.id
 LEFT JOIN student_session_history h ON h.user_email=s.user_email AND h.student_id=s.id AND h.start_year=$2::text::int
 LEFT JOIN fee_ledger_years y ON y.user_email=s.user_email AND y.student_id=s.id AND left(y.academic_year,4)=$2
 WHERE s.user_email=$1 AND ((p.start_year=$2::text::int AND NOT p.completed) OR h.student_id IS NOT NULL OR y.student_id IS NOT NULL)`,args)).rows;
 const kinds=locked?['fee']:['fee','transport'];
 const entries=(await c.query(kinds.map(k=>`SELECT '${k==='fee'?'School':'Transport'}' AS kind,student_id,receipt_no AS receipt,
 payment_date::text AS date,payment_time::text AS time,payment_mode AS mode,amount,student_snapshot->>'receiver' AS receiver,student_snapshot->>'name' AS name,
 rf_fee_class(user_email,student_id,academic_year,student_snapshot->>'class') AS class
 FROM ${k}_ledger_payments WHERE user_email=$1 AND left(academic_year,4)=$2`).join(' UNION ALL ')+' ORDER BY date DESC,time DESC,receipt',args)).rows;
 const discounts=(await c.query(kinds.map(k=>`SELECT '${k==='fee'?'School':'Transport'}' AS kind,student_id,month,amount,approval FROM ${k}_ledger_month_discounts WHERE user_email=$1 AND left(academic_year,4)=$2 AND amount>0`).join(' UNION ALL '),args)).rows;
 const reversals=(await c.query(`SELECT initcap(kind) AS kind,student_id,receipt_no AS receipt,state,reason,
 (recorded_at AT TIME ZONE 'Asia/Kolkata')::date::text AS date,original->>'payment_mode' AS mode,original->>'amount' AS amount,
 original->'student_snapshot'->>'name' AS name,original->'student_snapshot'->>'class' AS class
 FROM rf_receipt_archive WHERE user_email=$1 AND left(academic_year,4)=$2 AND kind IN ('school','transport') AND ($3::boolean=false OR kind='school') ORDER BY recorded_at DESC`,[...args,!!locked])).rows;
 await late.classData(c,email,year,people);
 const sessions=(await c.query(kinds.map(k=>'SELECT DISTINCT left(academic_year,4)::integer AS y FROM '+k+'_ledger_years WHERE user_email=$1').join(' UNION ')+' UNION SELECT start_year FROM student_session_history WHERE user_email=$1 ORDER BY 1 DESC',[email])).rows.map(r=>r.y);
 const carry=await require('./fee-session-close').previous(c,email,year);
 if(locked)for(const r of carry.values())r.transport=0;
 const closed=(await c.query('SELECT 1 FROM rf_session_closures WHERE user_email=$1 AND start_year=$2',[email,year])).rowCount>0;
 return {year,sessions,closed,schoolOnly:!!locked,entries,reversals,students:combine(people,transport,entries,discounts,carry)};
}
function combine(people,transport,entries,discounts,carry=new Map()){
 const rows=new Map();
 function row(id,name,cls){
  if(!rows.has(id))rows.set(id,{id,name:name||id,class:cls||'Unclassified',opening:0,transport:0,extra:0,discount:0,paid:0,transportPaid:0,transportDiscount:0,count:0,months:[],archived:true});
  return rows.get(id);
 }
 for(const s of people){
  const r=row(s.student_id,s.name,s.class_section||s.current_class);
  Object.assign(r,{father:s.father,admission:s.admission,opening:Number(s.opening_balance_total||0),extra:Number(s.late_fee||0),archived:false,discount:Number(s.legacy_applied||0),admissionProration:s.admission_proration||null});
 }
 for(const s of transport){
  const r=row(s.id,s.studentName,s.classSection);
  r.transport=Number(s.openingBalance||0);
  r.route=s.routeName;
  r.unresolved=!!s.feePartial||(!r.transport&&!!s.feeAmount);
 }
 for(const d of discounts){
  const r=row(d.student_id);
  r.discount=(cents(r.discount)+cents(d.amount))/100;
  if(d.kind==='Transport')r.transportDiscount+=cents(d.amount);
  r.months.push(d);
 }
 for(const p of entries){
  const r=row(p.student_id,p.name,p.class);
  r.paid=(cents(r.paid)+cents(p.amount))/100;
  if(p.kind==='Transport')r.transportPaid+=cents(p.amount);
  r.count++;if(!r.last||p.date>r.last)r.last=p.date;
 }
 return [...rows.values()].map(r=>{
  const {school=0,transport=0}=carry.get(r.id)||{};
  r.previous=(Math.max(0,school)+Math.max(0,transport))/100;
  r.credit=(Math.max(0,-school)+Math.max(0,-transport))/100;
  r.transportBalance=cents(r.transport)+transport-r.transportPaid-r.transportDiscount;
  r.schoolBalance=cents(r.opening)+cents(r.extra)+school-cents(r.paid)+r.transportPaid-cents(r.discount)+r.transportDiscount;
  return {...r,...totals(r)};
 });
}
function install(route,audit){
 for(const [path,table] of [['fee-ledger','fee_ledger_payments'],['transport-ledger','transport_ledger_payments']]){
  route('patch',path+'/:studentId/payments/:paymentId/details',async(c,email,body,req)=>{
   const {studentId,paymentId}=req.params;
   if(!/^\d+$/.test(paymentId))throw bad('Invalid receipt.');
   const params=[email,studentId,paymentId];
   const before=(await c.query(`SELECT receipt_no,student_snapshot,academic_year,amount,voucher_data IS NOT NULL AS attached,request_key FROM ${table} WHERE user_email=$1 AND student_id=$2 AND id=$3 FOR UPDATE`,params)).rows[0];
   if(!before)throw bad('Payment not found.');
   const voucher=Object.hasOwn(body,'voucher');
   let value,field,summary;
   if(voucher){
    value=body.voucher;
    if(value!==null&&(typeof value!=='string'||value.length>12583000||!/^data:(image\/(png|jpeg|webp)|application\/pdf);base64,[a-zA-Z0-9+/]+=*$/.test(value)))throw bad('Choose a PNG, JPG, WEBP or PDF up to 9 MB.');
    field='voucher_data';summary=value?(before.attached?'Voucher replaced':'Voucher attached'):'Voucher removed';
   }else{
    const p=cents(body.amount);
    if((await c.query(`SELECT 1 FROM ${table} WHERE user_email=$1 AND student_id=$2 AND id=$3 AND manual_allocations IS NOT NULL`,params)).rowCount)throw bad('Delete the original payment and re-record it to change its amount after moving allocations.');
    if(!p||p>999999999999||!String(body.reason||'').trim()||String(body.reason).length>500)throw bad('Enter a positive amount and correction reason.');
    if(cents(body.previous)!==cents(before.amount))throw bad('Amount changed. Refresh the ledger first.');
    if(before.request_key?.startsWith('combined:'))throw bad('Reverse both allocations and record the corrected split.');
    const prefix=require('./monthly-receipts').groupPrefix(before.request_key);
    if(prefix&&(await c.query(`SELECT (SELECT count(*) FROM ${table} WHERE user_email=$1 AND student_id=$2 AND left(request_key,$3)=$4)+(SELECT count(*) FROM rf_receipt_archive WHERE user_email=$1 AND student_id=$2 AND kind=$5 AND left(request_key,$3)=$4) AS n`,[email,studentId,prefix.length,prefix,table==='fee_ledger_payments'?'school':'transport'])).rows[0].n>1)throw bad('This is a split transaction. Reverse the original receipts and record the corrected payment.');
    if(table==='fee_ledger_payments'&&(await c.query("SELECT 1 FROM fee_ledger_payments WHERE user_email=$1 AND student_id=$2 AND id=$3 AND payment_component='late_fee'",params)).rowCount)throw bad('Reverse and reissue late fee payments.');
    field='amount';value=p/100;summary='Amount changed from ₹'+before.amount+' to ₹'+value+' · '+body.reason;
   }
   if(!voucher)await c.query("SELECT set_config('app.rf_receipt_reason',$1,true)",[String(body.reason).trim()]);
   await c.query(`UPDATE ${table} SET ${field}=$4 WHERE user_email=$1 AND student_id=$2 AND id=$3`,[...params,value]);
   await audit(req,{category:'fee',action:'edited',entityType:voucher?'receipt_voucher':'receipt_correction',entityId:paymentId,studentId,studentName:before.student_snapshot?.name,classSection:before.student_snapshot?.class,summary:(before.receipt_no||paymentId)+' · '+summary,beforeData:{amount:before.amount,attached:before.attached},afterData:voucher?{attached:!!value}:{amount:value,reason:body.reason}},c);
   return {success:true};
  });
 }
}
module.exports={approval,install,schema,totals,combine,reverse,overview,cents};
