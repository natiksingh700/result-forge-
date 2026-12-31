'use strict';
const {createHash}=require('node:crypto'),{isDeepStrictEqual:eq}=require('node:util');
const fail=(message,status=400)=>Object.assign(Error(message),{status});
const norm=v=>String(v??'').normalize('NFKC').trim().replace(/\s+/gu,' ').toLowerCase();
const classIdentity=require('./student-validation').classIdentity;
const identity=r=>[norm(r.studentName),norm(classIdentity(r.classSection)),norm(r.fatherName),norm(r.motherName)];
const groupKey=r=>{const a=identity(r);return a.every(Boolean)?JSON.stringify(a):null;};
const summary=r=>({id:r.id,name:r.studentName,classSection:r.classSection,fatherName:r.fatherName,motherName:r.motherName,dob:r.dob,admission:parse(r.resultData).admitCardNo||''});
const parse=v=>JSON.parse(v||'{}'),array=v=>JSON.parse(v||'[]');
const absent=x=>x==null||typeof x==='string'&&!x.trim();
// Unique key by student; logical years may have a short vs full year label.
const configs={
 family_fee_members:['academic_year'],student_session_history:['start_year'],fee_ledger_years:['academic_year'],fee_ledger_month_discounts:['academic_year','month'],
 regular_late_fee_rules:['start_year','effective_month'],transport_ledger_years:['academic_year'],
 transport_ledger_month_discounts:['academic_year','month'],transport_ledger_month_charges:['academic_year','month'],
 material_fee_balances:['academic_year'],exam_fee_amounts:['academic_year','exam_term'],
 portal_exam_marks:['session_year','class_key','exam_key','term_key','subject_key'],portal_student_attendance:['attendance_date'],
 rf_fee_reminder_consents:[],rf_fee_reminder_jobs:['month','slot'],transfer_certificates:[]
};
const payments=['fee_ledger_payments','transport_ledger_payments','extra_fee_payments'];
const moveTables=[...Object.keys(configs),...payments,'student_session_profiles','transport_route_changes','rf_receipt_archive','school_supply_issues','rf_fee_notices'];
// Keep the removed roster identity and identical reviewed configurations in
// a durable school-scoped archive; the user's confirmation is required before
// a transaction may re-link any records.
const schema=`
CREATE TABLE IF NOT EXISTS rf_student_merges(
 user_email text NOT NULL,source_id text NOT NULL,target_id text NOT NULL,
 source_snapshot jsonb NOT NULL,duplicate_records jsonb NOT NULL DEFAULT '{}'::jsonb,
 merged_at timestamptz NOT NULL DEFAULT now(),PRIMARY KEY(user_email,source_id),
 CHECK(source_id<>target_id));
CREATE INDEX IF NOT EXISTS rf_student_merge_target ON rf_student_merges(user_email,target_id);
CREATE OR REPLACE FUNCTION rf_guard_merged_student() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE owner_email text; sid text;
BEGIN
 owner_email:=NEW.user_email;
 IF NOT pg_try_advisory_xact_lock_shared(hashtextextended('rf:student:merge:'||owner_email,0)) THEN
   RAISE EXCEPTION 'Student merge in progress. Retry shortly.' USING ERRCODE='55000';
 END IF;
 sid:=CASE WHEN TG_TABLE_NAME='students' THEN to_jsonb(NEW)->>'id' ELSE to_jsonb(NEW)->>'student_id' END;
 IF EXISTS(SELECT 1 FROM rf_student_merges WHERE user_email=owner_email AND source_id=sid) THEN
   RAISE EXCEPTION 'Student was merged into another record. Refresh the roster before saving.' USING ERRCODE='23514';
 END IF;
 RETURN NEW;
END $$;
`+['students',...moveTables].map(t=>`DROP TRIGGER IF EXISTS rf_merged_student_write ON "${t}";
CREATE TRIGGER rf_merged_student_write BEFORE INSERT OR UPDATE ON "${t}" FOR EACH ROW EXECUTE FUNCTION rf_guard_merged_student();`).join('\n');
async function list(c,email){
 const rows=(await c.query('SELECT id,"studentName","classSection","fatherName","motherName",dob,"resultData" FROM students WHERE user_email=$1 ORDER BY id',[email])).rows;
 const groups=new Map();for(const r of rows){const key=groupKey(r);if(!key)continue;if(!groups.has(key))groups.set(key,[]);groups.get(key).push(summary(r));}
 return [...groups.values()].filter(a=>a.length>1);
}
const keyFor=(r,keys)=>JSON.stringify(keys.map(k=>k==='academic_year'?String(r[k]).slice(0,4):r[k]));
const ignored=new Set(['student_id','user_email','id','created_at','updated_at','version','academic_year']);
function comparable(r){return Object.fromEntries(Object.entries(r).filter(([k])=>!ignored.has(k)));}
const labels={student_session_profiles:'Admission and session profile',student_session_history:'Academic session history',fee_ledger_years:'School opening balance',fee_ledger_month_discounts:'School discount',regular_late_fee_rules:'Late fee rule',transport_ledger_years:'Transport opening balance',transport_ledger_month_discounts:'Transport discount',transport_ledger_month_charges:'Transport charge',material_fee_balances:'Material fee balance',exam_fee_amounts:'Exam fee',portal_exam_marks:'Exam marks',portal_student_attendance:'Attendance',rf_fee_reminder_consents:'WhatsApp consent',rf_fee_reminder_jobs:'Reminder history',transfer_certificates:'Transfer certificate'};
const presentationKeys=new Set(['portalRollNumber','portalEnabled','portalInitialAvailable','academicYearStart','admissionYearStart','admissionDate','admissionDatePrecision','academicCompleted']);
function mergeObject(a,b,conflicts,path='Student details'){
 const result={...a};
 for(const [k,val] of Object.entries(b)){
  if(presentationKeys.has(k))continue;
  if(absent(result[k])){result[k]=val;continue;}if(absent(val)||eq(result[k],val))continue;
  if(k==='savedResults'&&result[k]&&val&&typeof result[k]==='object'&&typeof val==='object'&&!Array.isArray(result[k])&&!Array.isArray(val)){
   result[k]=mergeObject(result[k],val,conflicts,path+' → Saved results');continue;
  }
  // A future merge design must retain distinct generated IDs; the survivor's
  // admission number remains its primary display identifier.
  if(k==='admitCardNo'&&path==='Student details')continue;
  if(typeof result[k]==='string'&&typeof val==='string'&&norm(result[k])===norm(val))continue;
  conflicts.push(path+' → '+k+' differs; correct the records before merging.');
 }
 return result;
}
function mergeStudent(target,source,conflicts){
 const merged={...target};
 for(const field of ['address','dob']){
  if(absent(merged[field]))merged[field]=source[field];
  else if(!absent(source[field])&&norm(merged[field])!==norm(source[field]))conflicts.push('Student '+field+' differs; correct the records before merging.');
 }
 const a=array(target.subjects),b=array(source.subjects);
 if(a.length===0)merged.subjects=source.subjects;
 else if(b.length&&!eq(a,b))conflicts.push('Current subject lists differ; review marks and subjects before merging.');
 merged.resultData=JSON.stringify(mergeObject(parse(target.resultData),parse(source.resultData),conflicts));
 return merged;
}
function mergeProfile(a,b,conflicts){
 if(a.length!==1||b.length!==1){conflicts.push('Academic session profile is missing or invalid. Refresh the student database.');return null;}
 const x={...a[0]},y=b[0];
 for(const k of ['start_year','admission_year','admission_date','completed']){
  if(x[k]==null)x[k]=y[k];else if(y[k]!=null&&!eq(x[k],y[k]))conflicts.push('Admission/session '+k+' differs; review both student profiles.');
 }
 return x;
}
async function plan(c,email,targetId,sourceId){
 if(typeof targetId!=='string'||typeof sourceId!=='string'||!targetId||!sourceId||targetId===sourceId)throw fail('Choose two distinct student records.');
 const pupils=(await c.query('SELECT * FROM students WHERE user_email=$1 AND id=ANY($2::text[])',[email,[targetId,sourceId]])).rows;
 const target=pupils.find(x=>x.id===targetId),source=pupils.find(x=>x.id===sourceId);
 if(!target||!source)throw fail('Student not found in this school. Refresh Duplicate Review.',404);
 if(!groupKey(target)||groupKey(target)!==groupKey(source))throw fail('Name, class and both parent names must match after normalization. Review these identity details first.',409);
 const conflicts=[],merged=mergeStudent(target,source,conflicts),records={},collapsed={},actions=[],counts={};
 // New reference tables must receive an explicit policy before a merge can run.
 const ref=(await c.query("SELECT table_name FROM information_schema.columns WHERE table_schema='public' AND column_name='student_id'")).rows.map(r=>r.table_name);
 if(ref.some(t=>!moveTables.includes(t)&&t!=='audit_events'))throw fail('Student merge requires a schema safety review before continuing.',503);
 for(const t of moveTables){
  const rows=(await c.query(`SELECT to_jsonb(r)-'voucher_data'-'receipt_versions'-'original'-'voided_receipts' AS row FROM "${t}" r WHERE user_email=$1 AND student_id=ANY($2::text[]) ORDER BY student_id, (to_jsonb(r)-'voucher_data'-'receipt_versions'-'original'-'voided_receipts')::text`,[email,[targetId,sourceId]])).rows.map(r=>r.row);
  records[t]=rows;
 }
 const sides=t=>[records[t].filter(r=>r.student_id===targetId),records[t].filter(r=>r.student_id===sourceId)];
 if(records.family_fee_members.length) conflicts.push('Family fee membership must be reviewed separately; merging linked pupils is not allowed.');
 const profile=mergeProfile(...sides('student_session_profiles'),conflicts);
 if(profile?.admission_year!=null){
  for(const t of moveTables)if(records[t].some(r=>r.academic_year&&Number(String(r.academic_year).slice(0,4))<profile.admission_year))conflicts.push('Existing records precede the retained admission session. Review admission date and historical fees.');
 }
 if(profile?.admission_date&&payments.some(t=>records[t].some(r=>r.payment_date&&r.payment_date.slice(0,7)<String(profile.admission_date).slice(0,7))))conflicts.push('A prior payment predates the retained admission month. Review admission and receipts.');

 const yearLabels=[new Map(),new Map()];
 for(const t of moveTables)for(const r of records[t])if(r.academic_year){const map=yearLabels[r.student_id===targetId?0:1],y=String(r.academic_year).slice(0,4);if(!map.has(y))map.set(y,new Set());map.get(y).add(r.academic_year);}
 for(const [y,a] of yearLabels[0])if(yearLabels[1].has(y)&&new Set([...a,...yearLabels[1].get(y)]).size>1)conflicts.push('Different academic year labels for '+y+'; review historical fee folders.');
 // Credentials are sealed to member ID: never copy hashes or allow two
 // accounts to share one identity. The user must keep the active login record.
 const roll=(await c.query("SELECT r.member_id,r.roll_number,r.login_disabled,pc.member_id IS NOT NULL AS enabled FROM portal_roll_numbers r LEFT JOIN portal_credentials pc ON pc.user_email=r.user_email AND pc.role=r.role AND pc.member_id=r.member_id WHERE r.user_email=$1 AND r.role='student' AND r.member_id=ANY($2::text[]) ORDER BY r.member_id",[email,[targetId,sourceId]])).rows;
 if(roll.find(r=>r.member_id===sourceId)?.enabled)conflicts.push('The duplicate has an active student login. Keep that record instead, or explicitly disable its login in Account Settings before merging.');
 // Expose only roll and status, never credential material.
 for(const [t,keys] of Object.entries(configs)){
  const [dest,orig]=sides(t),by=new Map(dest.map(r=>[keyFor(r,keys),r])),seen=new Set();
  if(by.size!==dest.length)conflicts.push(labels[t]+' has duplicate session keys; review them before merging.');
  for(const r of orig){
   const key=keyFor(r,keys);if(seen.has(key)){conflicts.push(labels[t]+' has duplicate session keys; review them before merging.');continue;}seen.add(key);
   const old=by.get(key);
   if(!old){actions.push({t,r});continue;}
   // Neither different financial obligations nor two different attendance/
   // exam records can be safely decided by the merge button.
   if(['transfer_certificates','rf_fee_reminder_jobs'].includes(t)||!eq(comparable(old),comparable(r))){
    conflicts.push(labels[t]+' conflict'+(keys.length?' ('+keys.map(k=>r[k]).join(' / ')+')':'')+'. Review both records before merging.');
   }else{(collapsed[t]??=[]).push(r);actions.push({t,r,collapse:true});}
  }
 }
 for(const t of payments){
  const [dest,orig]=sides(t);
  for(const r of orig){
   if(r.request_key&&dest.some(q=>q.request_key===r.request_key&&(t!=='extra_fee_payments'||q.fee_type===r.fee_type)))conflicts.push('Payment request identity overlaps in '+t+'. Review both receipts; no payment will be discarded.');
   actions.push({t,r});
  }
 }
 const [targetRoutes,sourceRoutes]=sides('transport_route_changes');
 if(sourceRoutes.some(r=>targetRoutes.some(q=>q.start_year===r.start_year)))conflicts.push('Both records have route change timelines in the same session. Review transport history before merging.');
 for(const t of ['transport_route_changes','rf_receipt_archive','school_supply_issues'])for(const r of sides(t)[1])actions.push({t,r});
 const schoolRecord=(await c.query("SELECT payload->'cards' AS cards FROM school_records WHERE user_email=$1",[email])).rows[0];
 const cards=(schoolRecord?.cards||[]).filter(r=>String(r.studentId)===sourceId);
 for(const t of moveTables){const count=sides(t)[1].length;if(count)counts[t]=count;}
 if(cards.length)counts.admit_cards=cards.length;
 const linkedAudit=(await c.query('SELECT count(*)::int AS n FROM audit_events WHERE user_email=$1 AND student_id=$2',[email,sourceId])).rows[0].n;
 if(linkedAudit)counts.audit_events=linkedAudit;
 const totals={};
 for(const t of payments){const [a,b]=sides(t);const amount=rs=>rs.reduce((n,r)=>n+Math.round(Number(r.amount)*100),0)/100;totals[t]={retained:amount(a),duplicate:amount(b)};}
 const immutable=input=>Array.isArray(input)?input.map(immutable):input&&typeof input==='object'?Object.fromEntries(Object.keys(input).sort().map(k=>[k,immutable(input[k])])):input;
 const proof=createHash('sha256').update(JSON.stringify(immutable({target,source,records,roll,cards,linkedAudit}))).digest('hex');
 return {target,source,conflicts:[...new Set(conflicts)],counts,totals,roll,proof,merged,profile,records,collapsed,actions,cards};

}
function publicPlan(p){return {target:summary(p.target),source:summary(p.source),conflicts:p.conflicts,counts:p.counts,totals:p.totals,roll:p.roll,confirmation:p.proof};}
// Selection is only applied after server recomputes this exact preview inside
// an exclusive school transaction. Receipts are moved, not copied/re-created.
async function apply(c,email,p){
 if(p.conflicts.length)throw fail('Resolve the conflicts in Duplicate Review before merging.',409);
 const {target,source,merged,profile}=p;
 await c.query("SET LOCAL app.audit_suppress='on'");
 for(const {t,r,collapse} of p.actions){
  const keys=Object.hasOwn(configs,t)?configs[t]:t==='rf_receipt_archive'?['kind','receipt_no']:['id'];
  const where=['user_email','student_id',...keys].map((k,i)=>'"'+k+'" IS NOT DISTINCT FROM $'+(i+1)).join(' AND ');
  const args=[email,source.id,...keys.map(k=>r[k])];
  const q=collapse?await c.query('DELETE FROM "'+t+'" WHERE '+where,args):
    await c.query('UPDATE "'+t+'" SET student_id=$'+(args.length+1)+' WHERE '+where,[...args,target.id]);
  if(q.rowCount!==1)throw fail('Linked student data changed. Review again; no records were changed.',409);
 }
 await c.query('UPDATE student_session_profiles SET admission_year=$3,admission_date=$4 WHERE user_email=$1 AND student_id=$2',[email,target.id,profile.admission_year,profile.admission_date]);
 await c.query('DELETE FROM student_session_profiles WHERE user_email=$1 AND student_id=$2',[email,source.id]);
 await c.query('UPDATE students SET address=$3,dob=$4,subjects=$5,"resultData"=$6 WHERE user_email=$1 AND id=$2',[email,target.id,merged.address,merged.dob,merged.subjects,merged.resultData]);
 if(p.cards.length){
  const old=(await c.query('SELECT payload FROM school_records WHERE user_email=$1 FOR UPDATE',[email])).rows[0].payload;
  old.cards=old.cards.map(card=>String(card.studentId)===source.id?{...card,studentId:target.id}:card);
  await c.query('UPDATE school_records SET payload=$2,version=version+1 WHERE user_email=$1',[email,old]);
 }
 for(const r of p.records.rf_fee_notices.filter(r=>r.student_id===source.id))
  await c.query('INSERT INTO rf_fee_notices(user_email,kind,student_id,session,month,changes) VALUES($1,$2,$3,$4,$5,$6) ON CONFLICT(user_email,kind,student_id,session,month) DO UPDATE SET changes=rf_fee_notices.changes+excluded.changes,version=DEFAULT',[email,r.kind,target.id,r.session,r.month,r.changes]);
 await c.query('DELETE FROM rf_fee_notices WHERE user_email=$1 AND student_id=$2',[email,source.id]);
 // Preserve all prior aliases and original audit IDs; resolve them only on read.
 await c.query('UPDATE rf_student_merges SET target_id=$3 WHERE user_email=$1 AND target_id=$2',[email,source.id,target.id]);
 await c.query('INSERT INTO rf_student_merges(user_email,source_id,target_id,source_snapshot,duplicate_records) VALUES($1,$2,$3,$4,$5)',[email,source.id,target.id,source,{...p.collapsed,student_session_profiles:[p.records.student_session_profiles.find(r=>r.student_id===source.id)],roll:p.roll,admit_cards:p.cards.map(r=>r.id)}]);
 // Verify every source reference was moved before retiring the duplicate's
 // active roster row, which also disables ONLY its already-inactive login.
 for(const table of moveTables){if((await c.query('SELECT 1 FROM "'+table+'" WHERE user_email=$1 AND student_id=$2 LIMIT 1',[email,source.id])).rowCount)throw fail('Some linked records remain. No merge was saved.',409);}
 const deleted=await c.query('DELETE FROM students WHERE user_email=$1 AND id=$2',[email,source.id]);
 if(deleted.rowCount!==1)throw fail('Duplicate student changed. No merge was saved.',409);
 await c.query("SET LOCAL app.audit_suppress='off'");
}
module.exports={schema,list,plan,publicPlan,apply,groupKey,mergeStudent,moveTables};
