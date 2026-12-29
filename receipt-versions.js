'use strict';
const {cents}=require('./fee-accounts');
const fail=(message,status=400)=>Object.assign(Error(message),{status});
const tables={school:'fee_ledger_payments',transport:'transport_ledger_payments',uniform:'extra_fee_payments',exam:'extra_fee_payments',material:'extra_fee_payments'};
const feature=k=>k==='school'?'regular_fee':k+'_fee';
const schema=`
CREATE TABLE IF NOT EXISTS rf_receipt_assets(
 user_email text NOT NULL,asset_key text NOT NULL,image_data text NOT NULL,PRIMARY KEY(user_email,asset_key));
ALTER TABLE fee_ledger_payments ADD COLUMN IF NOT EXISTS receipt_versions jsonb NOT NULL DEFAULT '[]'::jsonb;
ALTER TABLE transport_ledger_payments ADD COLUMN IF NOT EXISTS receipt_versions jsonb NOT NULL DEFAULT '[]'::jsonb;
ALTER TABLE extra_fee_payments ADD COLUMN IF NOT EXISTS receipt_versions jsonb NOT NULL DEFAULT '[]'::jsonb;
ALTER TABLE rf_receipt_archive ALTER COLUMN original_id DROP NOT NULL, ADD COLUMN IF NOT EXISTS original_extra_id uuid;
CREATE OR REPLACE FUNCTION rf_receipt_asset(owner text, image text) RETURNS text LANGUAGE plpgsql AS $$
DECLARE k text;
BEGIN
 IF image IS NULL OR length(image)>15000000 OR image !~ '^data:image/(png|jpeg|webp|jpg);base64,[a-zA-Z0-9+/=]+$' THEN RETURN NULL; END IF;
 k:=encode(sha256(convert_to(image,'UTF8')),'hex');
 INSERT INTO rf_receipt_assets VALUES(owner,k,image) ON CONFLICT DO NOTHING;
 RETURN k;
END $$;
CREATE OR REPLACE FUNCTION rf_receipt_print_fields(r jsonb) RETURNS jsonb LANGUAGE sql IMMUTABLE AS $$
 SELECT jsonb_build_object('receipt_no',r->'receipt_no','academic_year',r->'academic_year','payment_date',r->'payment_date',
 'payment_time',r->'payment_time','amount',r->'amount','payment_mode',r->'payment_mode','transaction_id',r->'transaction_id','remarks',r->'remarks',
 'billing_month',r->'billing_month','manual_allocations',r->'manual_allocations','payment_component',r->'payment_component','uniform_size',r->'uniform_size','quantity',r->'quantity',
 'exam_term',r->'exam_term','uniform_item',r->'uniform_item','material_category',r->'material_category','material_item',r->'material_item','issue_id',r->'supply_issue_id')
$$;
CREATE OR REPLACE FUNCTION rf_receipt_version() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE v jsonb; n jsonb; old_fields jsonb; base jsonb; b jsonb; p jsonb; s jsonb; brand jsonb; logo text; sig text; k text; actor text; reason text;
BEGIN
 IF current_setting('app.school_purge',true)=NEW.user_email OR current_setting('app.audit_suppress',true)='on' THEN RETURN NEW; END IF;
 n:=rf_receipt_print_fields(to_jsonb(NEW)); k:=COALESCE(TG_ARGV[0],to_jsonb(NEW)->>'fee_type');
 IF TG_ARGV[0]='extra' THEN k:=to_jsonb(NEW)->>'fee_type'; END IF;
 actor:=COALESCE(NULLIF(current_setting('app.rf_receipt_actor',true),''),NULLIF(current_setting('app.fee_receiver',true),''),'School office');
 IF TG_OP='INSERT' THEN
  IF EXISTS(SELECT 1 FROM rf_receipt_archive WHERE user_email=NEW.user_email AND (lower(btrim(receipt_no))=lower(btrim(NEW.receipt_no)) OR (kind=k AND student_id=NEW.student_id AND request_key=NEW.request_key))) THEN
   RAISE EXCEPTION 'Receipt already cancelled' USING ERRCODE='23505';
  END IF;
  IF jsonb_array_length(NEW.receipt_versions)>0 THEN RETURN NEW; END IF;
  IF current_setting('app.rf_receipt_issue',true) IS DISTINCT FROM 'yes' THEN RETURN NEW; END IF;
  SELECT jsonb_build_object('name',COALESCE(NULLIF(u.school_name,''),CASE WHEN x.enabled THEN x.display_name END),'address',u.school_address,'phone',u.school_phone,'contact',u.school_contact_email),
   COALESCE(NULLIF(u.logo_img,''),CASE WHEN x.enabled THEN x.logo END),u.principal_sig_img
   INTO brand,logo,sig FROM (SELECT NEW.user_email AS email) a LEFT JOIN user_settings u ON a.email=u.email LEFT JOIN rf_school_branding x ON x.user_email=a.email;
  SELECT jsonb_build_object('name',st."studentName",'father',st."fatherName",'admission',st."resultData"::jsonb->>'admitCardNo') INTO p FROM students st WHERE st.user_email=NEW.user_email AND st.id=NEW.student_id;
  s:=COALESCE(p,'{}'::jsonb)||COALESCE(NEW.student_snapshot,'{}'::jsonb);
  IF NULLIF(s->>'father','') IS NULL AND p->>'father' IS NOT NULL THEN s:=s||jsonb_build_object('father',p->>'father'); END IF;
  s:=s-'school'-'receiver';
  b:=COALESCE(NULLIF(current_setting('app.rf_receipt_balance',true),''),'null')::jsonb;
  IF b IS NOT NULL AND jsonb_typeof(b)='object' THEN b:=b||jsonb_build_object('remaining',GREATEST((b->>'previous')::numeric-NEW.amount,0)); END IF;
  NEW.receipt_versions:=jsonb_build_array(jsonb_build_object('number',1,'recordedAt',now(),'state','ISSUED','fields',n,'student',s,'school',brand,
    'logoKey',rf_receipt_asset(NEW.user_email,logo),'signatureKey',rf_receipt_asset(NEW.user_email,sig),'receiver',actor,'feeMode',NULLIF(current_setting('app.rf_receipt_fee_mode',true),''),'balance',b,'batch',COALESCE(NULLIF(current_setting('app.rf_receipt_batch',true),''),'null')::jsonb));
  RETURN NEW;
 END IF;
 old_fields:=rf_receipt_print_fields(to_jsonb(OLD));
 IF n=old_fields THEN RETURN NEW; END IF;
 -- Baseline for older receipts preserves only details that were actually recorded.
 v:=OLD.receipt_versions;
 IF jsonb_array_length(v)=0 THEN
  v:=jsonb_build_array(jsonb_build_object('number',1,'recordedAt',OLD.created_at,'state','LEGACY','fields',old_fields,
   'student',COALESCE(OLD.student_snapshot,'{}'::jsonb)-'school'-'receiver','school',OLD.student_snapshot->'school','receiver',OLD.student_snapshot->'receiver'));
 END IF;
 base:=v->-1; b:=base->'balance';
 IF jsonb_typeof(b)='object' AND n->'amount' IS DISTINCT FROM old_fields->'amount' THEN
  b:=b||jsonb_build_object('remaining',GREATEST((b->>'previous')::numeric-NEW.amount,0));
 END IF;
 reason:=NULLIF(current_setting('app.rf_receipt_reason',true),'');
 NEW.receipt_versions:=v||jsonb_build_array(base||jsonb_build_object('number',jsonb_array_length(v)+1,'recordedAt',now(),'state','CORRECTED',
    'fields',n,'correctedBy',actor,'reason',reason,'balance',b));
 RETURN NEW;
END $$;
CREATE OR REPLACE FUNCTION rf_archive_extra_receipt() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF current_setting('app.school_purge',true)=OLD.user_email OR current_setting('app.audit_suppress',true)='on' THEN RETURN OLD; END IF;
 INSERT INTO rf_receipt_archive(user_email,kind,original_id,original_extra_id,student_id,academic_year,receipt_no,request_key,original,reason,actor,state)
 VALUES(OLD.user_email,OLD.fee_type,NULL,OLD.id,OLD.student_id,OLD.academic_year,OLD.receipt_no,OLD.request_key,to_jsonb(OLD),
 COALESCE(NULLIF(current_setting('app.rf_receipt_reason',true),''),'Payment cancelled'),COALESCE(NULLIF(current_setting('app.rf_receipt_actor',true),''),'School office'),'CANCELLED');
 RETURN OLD;
END $$;
DROP TRIGGER IF EXISTS rf_extra_receipt_cancel ON extra_fee_payments;
CREATE TRIGGER rf_extra_receipt_cancel BEFORE DELETE ON extra_fee_payments FOR EACH ROW EXECUTE FUNCTION rf_archive_extra_receipt();
`+Object.entries({fee_ledger_payments:'school',transport_ledger_payments:'transport',extra_fee_payments:'extra'}).map(([t,k])=>`
DROP TRIGGER IF EXISTS zzz_rf_receipt_version ON ${t};
CREATE TRIGGER zzz_rf_receipt_version BEFORE INSERT OR UPDATE ON ${t} FOR EACH ROW EXECUTE FUNCTION rf_receipt_version('${k}');
`).join('');
async function markIssue(c,email,sid,year,type,opts={}){
 let previous=null,label='Session fee outstanding';
 if(type==='school'){
  const b=await require('./regular-late-fee').studentBalance(c,email,sid,Number(year.slice(0,4)),undefined,true);
  if(opts.component==='late_fee'){previous=b?.due??null;label='Late fee outstanding';}
  else if(b?.annual)previous=b.annual.due;
  else if(b?.months.length)previous=b.months.reduce((n,m)=>n+cents(m.regular_due??0),0)/100;
 }else if(type==='transport'){
  const b=(await require('./transport-data').studentMonthlyBalances(c,email,sid)).find(y=>String(y.academic_year).slice(0,4)===year.slice(0,4));
  if(b?.annual_balance)previous=b.annual_balance.due;else if(b?.configured&&b.months.some(m=>m.configured))previous=b.months.reduce((n,m)=>n+cents(m.due??0),0)/100;
 }else if(type==='exam'||type==='material'){
  const exam=type==='exam',args=exam?[email,sid,year,opts.term]:[email,sid,year];
  const x=(await c.query(exam?
   "SELECT GREATEST(f.amount-COALESCE((SELECT sum(p.amount) FROM extra_fee_payments p WHERE p.user_email=f.user_email AND p.student_id=f.student_id AND p.academic_year=f.academic_year AND p.fee_type='exam' AND p.exam_term=f.exam_term),0),0) AS due FROM exam_fee_amounts f WHERE f.user_email=$1 AND f.student_id=$2 AND f.academic_year=$3 AND f.exam_term=$4":
   "SELECT GREATEST(f.amount-COALESCE((SELECT sum(p.amount) FROM extra_fee_payments p WHERE p.user_email=f.user_email AND p.student_id=f.student_id AND p.academic_year=f.academic_year AND p.fee_type='material'),0),0) AS due FROM material_fee_balances f WHERE f.user_email=$1 AND f.student_id=$2 AND f.academic_year=$3",args)).rows[0];
  previous=x?Number(x.due):null;if(exam)label='Examination term outstanding';
 }else if(type==='uniform'&&opts.issueId){
  const x=(await c.query("SELECT GREATEST(i.amount-COALESCE((SELECT sum(p.amount) FROM extra_fee_payments p WHERE p.user_email=i.user_email AND p.student_id=i.student_id AND p.academic_year=i.academic_year AND p.fee_type='uniform' AND (p.supply_issue_id=i.id OR (p.supply_issue_id IS NULL AND p.request_key='supply-issue:'||i.id::text))),0),0) AS due FROM school_supply_issues i WHERE i.user_email=$1 AND i.student_id=$2 AND i.academic_year=$3 AND i.id=$4",[email,sid,year,opts.issueId])).rows[0];
  previous=x?Number(x.due):null;label='Purchase outstanding';
 }
 await c.query("SELECT set_config('app.rf_receipt_issue','yes',true),set_config('app.rf_receipt_balance',$1,true),set_config('app.rf_receipt_actor',$2,true),set_config('app.rf_receipt_fee_mode',$3,true)",[JSON.stringify(previous==null?null:{previous,label}),opts.actor||'',['school','transport'].includes(type)?require('./school-calendar').feeMode(year,require('./school-calendar').feeModes(),type):'']);
}
function legacy(row){
 const fields=Object.fromEntries(['receipt_no','academic_year','payment_date','payment_time','amount','payment_mode','transaction_id','remarks','billing_month','manual_allocations','payment_component','uniform_size','quantity','exam_term','uniform_item','material_category','material_item'].map(x=>[x,row[x]??null]));
 fields.issue_id=row.supply_issue_id??null;
 const date=fields.payment_date;if(date instanceof Date)fields.payment_date=date.toISOString().slice(0,10);
 const {school,receiver,...student}=row.student_snapshot||{};
 return {number:1,recordedAt:row.created_at,state:'LEGACY',fields,student,school:school||null,receiver:receiver||null};
}
async function get(c,email,type,id,receipt,studentId=null){
 if(!Object.hasOwn(tables,type)||(!id&&!receipt))throw fail('Choose a receipt.');
 if(id&&!(tables[type]==='extra_fee_payments'?/^[a-f0-9-]{36}$/i:/^\d+$/).test(String(id)))throw fail('Invalid receipt ID.');
 if(receipt&&String(receipt).length>160)throw fail('Invalid receipt number.');
 const table=tables[type],args=[email,type,id?String(id):null,receipt?String(receipt):null,studentId];
 const rows=(await c.query(`SELECT to_jsonb(p)-'voucher_data' AS record FROM ${table} p WHERE user_email=$1 AND ($2::text IS NOT NULL) AND ($3::text IS NULL OR id::text=$3) AND ($4::text IS NULL OR receipt_no=$4) AND ($5::text IS NULL OR student_id=$5) ${table==='extra_fee_payments'?'AND fee_type=$2':''} LIMIT 2`,args)).rows;
 const cancelled=(await c.query("SELECT original-'voucher_data' AS record,state,reason,actor,recorded_at FROM rf_receipt_archive WHERE user_email=$1 AND kind=$2 AND ($3::text IS NULL OR COALESCE(original_id::text,original_extra_id::text)=$3) AND ($4::text IS NULL OR receipt_no=$4) AND ($5::text IS NULL OR student_id=$5) LIMIT 2",args)).rows;
 if(rows.length+cancelled.length!==1)throw fail(rows.length+cancelled.length?'Multiple receipts share that number. Choose the exact receipt from its ledger.':'Receipt not found.',rows.length+cancelled.length?409:404);
 const found=rows[0]||cancelled[0],r=found.record;
 let versions=Array.isArray(r.receipt_versions)&&r.receipt_versions.length?r.receipt_versions:[legacy(r)];
 // Item names for older receipts may be missing in a snapshot even though
 // the original immutable issue request uniquely identifies the item.
 // Never rewrite the stored version or guess by size alone.
 if(type==='uniform'){
  const key=/^supply-issue:([a-f0-9-]{36})$/i.exec(String(r.request_key||''))?.[1];
  const ref=v=>{const f=v.fields||{};const candidate=f.issue_id||key||/^(?:Inventory issue|Payment for purchase) ([a-f0-9-]{36})$/i.exec(String(f.remarks||''))?.[1];return /^[a-f0-9-]{36}$/i.test(String(candidate||''))?String(candidate).toLowerCase():null;};
  const ids=[...new Set(versions.filter(v=>!v.fields?.uniform_item).map(ref).filter(Boolean))];
  const items=ids.length?(await c.query("SELECT id,item,size FROM school_supply_issues WHERE user_email=$1 AND student_id=$2 AND academic_year=$3 AND fee_type='uniform' AND id=ANY($4::uuid[])",[email,r.student_id,r.academic_year,ids])).rows:[];
  versions=versions.map(v=>{if(v.fields?.uniform_item)return v;const f=v.fields||{},i=items.find(x=>x.id===ref(v)&&Number(x.size)===Number(f.uniform_size));const prior=/^Payment recorded for (.+) · Size (\d+(?:\.\d+)?)$/.exec(String(f.remarks||''));const item=i?.item||(prior&&prior[1]!=='Uniform'&&Number(prior[2])===Number(f.uniform_size)?prior[1]:null);return item?{...v,fields:{...f,uniform_item:item}}:v;});
 }
 const keys=[...new Set(versions.flatMap(v=>[v.logoKey,v.signatureKey]).filter(Boolean))];
 const assets=keys.length?Object.fromEntries((await c.query('SELECT asset_key,image_data FROM rf_receipt_assets WHERE user_email=$1 AND asset_key=ANY($2::text[])',[email,keys])).rows.map(x=>[x.asset_key,x.image_data])):{};
 // Receiver e-mail for an administrator is a login identifier, not a public cashier name.
 const safe=versions.map(v=>({...v,receiver:v.receiver===email?'School office':v.receiver,correctedBy:v.correctedBy===email?'School office':v.correctedBy}));
 let feeMode=null;
 if(['school','transport'].includes(type)){feeMode=safe[0]?.feeMode;
  if(!feeMode){
   const explicit=safe[0]?.fields?.billing_month||safe[0]?.fields?.manual_allocations?.length||safe[0]?.batch?.parts?.some(p=>p.month);
   if(explicit)feeMode='monthly';else{
    const history=(await c.query("SELECT feature FROM rf_platform_lock_history WHERE user_email=$1 AND feature~$4 AND changed_at<=$2::timestamptz AND right(feature,4)<=$3 ORDER BY right(feature,4) DESC,changed_at DESC,id DESC LIMIT 1",[email,r.created_at||safe[0]?.recordedAt||'1970-01-01',String(r.academic_year).slice(0,4),'^'+(type==='transport'?'transport_fee':'regular_fee')+'_(annual|monthly)_[0-9]{4}$'])).rows[0];
    feeMode=history?.feature.split('_')[2]||'monthly';
   }
  }
 }
 return {type,feeMode,versions:safe,assets,state:found.state||'ACTIVE',cancellation:found.state?{reason:found.reason,actor:found.actor===email?'School office':found.actor,date:found.recorded_at}:null};
}
function install(route){
 route('get','receipt-document',async(c,email,b,req)=>{
  const {type,id,receipt}=req.query;
  if(!Object.hasOwn(tables,type))throw fail('Choose a valid receipt category.');
  await require('./platform-control').assertUnlocked(c,email,feature(type));
  return get(c,email,type,id,receipt);
 });
}
module.exports={schema,markIssue,get,feature,legacy,install};
