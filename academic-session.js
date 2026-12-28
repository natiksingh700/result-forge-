'use strict';
// Server-owned school sessions, running April through March in India.
// Existing pupils are baselined in their currently recorded class on rollout.
const calendar=require('./school-calendar');
const order=['PG','LKG','UKG','1ST','2ND','3RD','4TH','5TH','6TH','7TH','8TH','9TH','10TH','11TH','12TH'];
const schema=`
CREATE TABLE IF NOT EXISTS student_session_profiles (
 user_email TEXT NOT NULL,student_id TEXT NOT NULL,start_year INTEGER NOT NULL,
 admission_year INTEGER,admission_date DATE,completed BOOLEAN NOT NULL DEFAULT FALSE,
 PRIMARY KEY(user_email,student_id)
);
CREATE TABLE IF NOT EXISTS student_session_history (
 user_email TEXT NOT NULL,student_id TEXT NOT NULL,start_year INTEGER NOT NULL,
 class_section TEXT NOT NULL,base_fee NUMERIC(12,2) NOT NULL DEFAULT 0,admission_fee NUMERIC(12,2) NOT NULL DEFAULT 0,
 new_admission BOOLEAN NOT NULL DEFAULT FALSE,legacy_discount NUMERIC(12,2) NOT NULL DEFAULT 0,
 PRIMARY KEY(user_email,student_id,start_year)
);
ALTER TABLE student_session_profiles ADD COLUMN IF NOT EXISTS admission_date DATE;
ALTER TABLE student_session_profiles ADD COLUMN IF NOT EXISTS admission_date_precision TEXT NOT NULL DEFAULT 'day' CHECK (admission_date_precision='day' OR (admission_date_precision='month' AND admission_date IS NOT NULL AND EXTRACT(DAY FROM admission_date)=1));
ALTER TABLE student_session_history ADD COLUMN IF NOT EXISTS admission_prorated BOOLEAN NOT NULL DEFAULT FALSE;
INSERT INTO student_session_profiles(user_email,student_id,start_year)
 SELECT user_email,id,EXTRACT(YEAR FROM (NOW() AT TIME ZONE 'Asia/Kolkata' - make_interval(months=>COALESCE((SELECT academic_start_month FROM user_settings WHERE email=students.user_email),4)-1)))::integer FROM students
 ON CONFLICT DO NOTHING;
`;
const yearForDate=(date=new Date())=>{
 const parts=new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Kolkata',year:'numeric',month:'numeric'}).formatToParts(date);
 const year=Number(parts.find(x=>x.type==='year').value),month=Number(parts.find(x=>x.type==='month').value);
 return year-(month<calendar.month()?1:0);
};
const yearLabel=y=>y+'-'+(Number(y)+1);
const clean=raw=>String(raw||'').trim().toUpperCase().replace(/\s+/g,' ');
function normalizeClass(raw){
 let base=clean(raw).split(/[/-]/)[0].trim().replace(/\s+[A-Z]$/,'').replace(/\s/g,'');
 if(['NUR','NURSERY','LKG'].includes(base))return 'LKG';
 const roman=['I','II','III','IV','V','VI','VII','VIII','IX','X','XI','XII'];
 if(roman.includes(base))return order[roman.indexOf(base)+3];
 const n=/^(?:CLASS)?(1[0-2]|[1-9])(?:ST|ND|RD|TH)?$/.exec(base);
 if(n)return order[Number(n[1])+2];return base;
}
function nextClass(value,max='10TH'){
 const cls=normalizeClass(value),i=order.indexOf(cls),limit=order.indexOf(max);
 if(i<0)return {classSection:value,completed:false,review:true};
 if(i>=limit||i===order.length-1)return {classSection:value,completed:true};
 const section=clean(value).match(/(?:\s+|[-/])([A-Z])$/);
 return {classSection:order[i+1]+(section?' '+section[1]:''),completed:false};
}
const num=x=>x!==undefined&&x!==null&&x!==''&&Number.isFinite(Number(x))&&Number(x)>=0&&Number(x)<=9999999999.99?Math.round(Number(x)*100)/100:0;
const has=x=>x!==undefined&&x!==null&&x!=='';
function feeFor(className,data,settings,newAdmission){
 const key=normalizeClass(className),defaults=settings.fees||{},admissions=settings.admissionFees||{};
 return {base:has(data.feeAmount)?num(data.feeAmount):num(defaults[key]),admission:newAdmission?num(admissions[key]):0,discount:num(data.feeDiscount)};
}
// A known mid-session admission owes only the remaining share of the
// annual regular fee. The one-time admission charge is never prorated.
function feeForProfile(className,data,settings,newAdmission,{year,admissionDate,recordedDiscount=0,hasLedger=false}={}){
 const f=feeFor(className,data,settings,newAdmission),date=admissionDate instanceof Date?admissionDate.toISOString().slice(0,10):String(admissionDate||'').slice(0,10);
 if(!/^\d{4}-\d{2}-\d{2}$/.test(date)||!Number.isInteger(year))return f;
 const months=calendar.months(year),eligible=months.filter(m=>m>=date.slice(0,7));
 if(eligible.length===12||eligible.length===0)return f;
 const annualCents=Math.round(f.base*100),base=Math.round(annualCents*eligible.length/12)/100,proposed=Math.round((base+f.admission)*100)/100;
 const discount=Math.max(0,Number(recordedDiscount||0),hasLedger?0:Number(f.discount||0));
 const review=Math.round(discount*100)>Math.round(proposed*100);
 // Existing valid waivers must not be silently reduced or discarded. Keep
 // legacy full liability until Admin reviews the contradictory waiver.
 return {...f,base:review?f.base:base,annualBase:f.base,eligibleMonths:eligible.length,admissionDate:date,prorated:!review,prorationReview:review,proposedOpening:proposed,savedDiscount:discount};
}
// Save the last generated result under its historical class before a promotion,
// and clear only the current result fields; all saved results and identity stay.
const resultFields=['passingPolicy','examName','sessionYear','termName','minMarksVal','reopenDate','coScholasticData','subjectsData','grandTotal','maxTotalMarks','percentage','overallGrade','cgpa','resultStatus','autoRemark'];
function rolloverResult(data,from,year){
 const copy={...data};
 const saved=copy.savedResults&&typeof copy.savedResults==='object'&&!Array.isArray(copy.savedResults)?{...copy.savedResults}:{};
 for(const [k,value] of Object.entries(saved))if(value&&typeof value==='object'&&!value.classSection)saved[k]={...value,classSection:from};
 if(copy.subjectsData){
  const snapshot=Object.fromEntries(resultFields.filter(k=>Object.hasOwn(copy,k)).map(k=>[k,copy[k]]));
  snapshot.classSection=from;snapshot.sessionYear=snapshot.sessionYear||yearLabel(year);
  saved['academic:'+year+':'+String(snapshot.examName||'')+':'+String(snapshot.termName||'')]=snapshot;
 }
 if(Object.keys(saved).length)copy.savedResults=saved;
 for(const k of resultFields)delete copy[k];
 delete copy.feeAmount;delete copy.feePaid;delete copy.feeDiscount;
 return copy;
}
// Ordinary reads need no exclusive school lock or write transaction if every
// live student already has a current-year profile. The rollover path still
// acquires the original lock and rechecks the database before writing.
async function needsSync(db,email,target=yearForDate()){
 const r=await db.query(`SELECT EXISTS(SELECT 1 FROM students s
   LEFT JOIN student_session_profiles p ON p.user_email=s.user_email AND p.student_id=s.id
   WHERE s.user_email=$1 AND (p.student_id IS NULL OR p.start_year<$2)) AS pending`,[email,target]);
 return r.rows[0].pending;
}
async function ensure(c,email,target=yearForDate()){
 if(await calendar.read(c,email)!==calendar.month())throw schoolError('Academic calendar changed. Refresh and retry.');
 // Caller holds the same per-school advisory lock as student, fee and backup writes.
 // A profile inserted here is already in the target year, so it cannot
 // be a promotion candidate. Combine both statements in one network trip.
 const candidates=(await c.query(`WITH seeded AS (
   INSERT INTO student_session_profiles(user_email,student_id,start_year)
   SELECT user_email,id,$2 FROM students WHERE user_email=$1 ON CONFLICT DO NOTHING
 ) SELECT s.*,p.start_year,p.admission_year,p.admission_date::text AS admission_date,p.completed FROM students s JOIN student_session_profiles p ON p.user_email=s.user_email AND p.student_id=s.id WHERE s.user_email=$1 AND p.start_year<$2 FOR UPDATE OF s,p`,[email,target])).rows;
 if(!candidates.length)return 0;
 const settings=(await c.query('SELECT payload FROM school_records WHERE user_email=$1',[email])).rows[0]?.payload||{};
 const available=(await c.query('SELECT DISTINCT "classSection" AS cls FROM students WHERE user_email=$1',[email])).rows.map(r=>normalizeClass(r.cls));
 const offered=[...available,...(settings.classes||[]).map(normalizeClass),...Object.keys(settings.fees||{}).map(normalizeClass)];
 const max=offered.includes('12TH')?'12TH':offered.includes('11TH')?'11TH':'10TH';
 let promoted=0;
 for(const s of candidates){
  let oldYear=s.start_year,cls=s.classSection||'',completed=s.completed;
  let data=JSON.parse(s.resultData||'{}');
  if(completed){await c.query('UPDATE student_session_profiles SET start_year=$3 WHERE user_email=$1 AND student_id=$2',[email,s.id,target]);continue;}
  while(oldYear<target&&!completed){
   const isNew=s.admission_year===oldYear;
   const record=(await c.query(`SELECT (SELECT COALESCE(sum(amount),0) FROM fee_ledger_month_discounts WHERE user_email=$1 AND student_id=$2 AND left(academic_year,4)=$3) AS discount,EXISTS(SELECT 1 FROM fee_ledger_years WHERE user_email=$1 AND student_id=$2 AND left(academic_year,4)=$3) AS has_ledger`,[email,s.id,String(oldYear)])).rows[0];
   const fees=feeForProfile(cls,data,settings,isNew,{year:oldYear,admissionDate:s.admission_date,recordedDiscount:record.discount,hasLedger:record.has_ledger});
   await require('./transport-data').snapshotYear(c,email,{...s,classSection:cls,resultData:JSON.stringify(data)},oldYear);
   await c.query(`INSERT INTO student_session_history(user_email,student_id,start_year,class_section,base_fee,admission_fee,new_admission,legacy_discount,admission_prorated)
      VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9) ON CONFLICT DO NOTHING`,[email,s.id,oldYear,cls,fees.base,fees.admission,isNew,fees.discount,!!fees.prorated]);
   const next=nextClass(cls,max),from=cls;
   // Unknown custom class labels are retained for manual review. Never guess a destination.
   data=rolloverResult(data,from,oldYear);cls=next.classSection||'';completed=next.completed;
   // New sessions inherit class defaults. Only an individual override sets feeAmount.
   await c.query(`INSERT INTO audit_events(user_email,actor_email,category,action,entity_type,entity_id,student_id,student_name,class_section,summary,before_data,after_data)
      VALUES($1,$1,'student','edited','academic_promotion',$2,$2,$3,$4,$5,$6::jsonb,$7::jsonb)`,
      [email,s.id,s.studentName,cls,completed?'Completed final class · '+s.studentName:next.review?'Academic session advanced; review custom class · '+s.studentName:'Promoted '+s.studentName+' · '+from+' → '+cls,
       JSON.stringify({classSection:from,academicYear:yearLabel(oldYear)}),JSON.stringify({classSection:cls,academicYear:yearLabel(oldYear+1),completed})]);
   oldYear++;promoted++;
  }
  // Receipts and discounts stay in the old year; snapshot their class at receipt time
  // for legacy receipts which do not already have a snapshot.
  await c.query(`UPDATE fee_ledger_payments SET student_snapshot=jsonb_build_object('name',$3::text,'class',(SELECT class_section FROM student_session_history h WHERE h.user_email=$1 AND h.student_id=$2 AND h.start_year=left(fee_ledger_payments.academic_year,4)::integer),'admission',$4::text)
    WHERE user_email=$1 AND student_id=$2 AND student_snapshot IS NULL`,[email,s.id,s.studentName,JSON.parse(s.resultData||'{}').admitCardNo||'']);
  await c.query('UPDATE students SET "classSection"=$3,"resultData"=$4,subjects=$5 WHERE user_email=$1 AND id=$2',[email,s.id,cls,JSON.stringify(data),'[]']);
  await c.query('UPDATE student_session_profiles SET start_year=$3,completed=$4 WHERE user_email=$1 AND student_id=$2',[email,s.id,target,completed]);
 }
 // Freeze old charges before removing expired one-time items from defaults.
 let changed=false;
 for(const [key,items] of Object.entries(settings.feeHeads||{})){
  if(!Array.isArray(items))continue;
  const kept=items.filter(h=>h.basis!=='One-time'||!(Number(h.session)<target));
  if(kept.length!==items.length){
   changed=true;settings.feeHeads[key]=kept;
   settings.fees[key]=kept.reduce((n,h)=>n+Math.round(num(h.amount)*100)*(h.basis==='Monthly'?12:1),0)/100;
  }
 }
 if(changed)await c.query('UPDATE school_records SET payload=$2,version=version+1 WHERE user_email=$1',[email,settings]);
 return promoted;
}
// A missing date means unknown, never today's date or the date the row was created.
function admissionDate(value, knownYear=null){
 if(value===undefined||value===null||value==='')return null;
 const school=require('./school-data');
 if(!school.dateOK(value)||value>school.todayInIndia())throw schoolError('Enter a valid admission date, not a future date.');
 if(knownYear!=null&&Number(school.academicYearForDate(value).slice(0,4))!==Number(knownYear))
  throw schoolError('Admission date must be within the admission academic session.');
 return value;
}
const schoolError=message=>Object.assign(Error(message),{status:400,studentValidation:true});
// Month precision stores the first day solely as a lower bound for academic
// calculations. Exact historical dates are retained when the same month is submitted.
function admissionInput(value,precision,previous=null){
 const priorDate=previous?.admission_date??previous?.admissionDate??null;
 const priorPrecision=previous?.admission_date_precision??previous?.admissionDatePrecision??'day';
 if(precision!==undefined&&precision!==null&&!['day','month'].includes(precision))throw schoolError('Choose exact date or month and year.');
 if(value===undefined)return {date:priorDate,precision:priorPrecision};
 if(value===null||value==='')return {date:null,precision:'day'};
 const isMonth=typeof value==='string'&&/^\d{4}-\d{2}$/.test(value);
 const mode=precision??(isMonth?'month':value===priorDate?priorPrecision:'day');
 if(mode==='month'){
   if(typeof value!=='string'||!/^\d{4}-\d{2}(?:-01)?$/.test(value))throw schoolError('Enter a valid admission month and year.');
   const month=value.slice(0,7),date=month+'-01';
   if(!require('./school-data').dateOK(date))throw schoolError('Enter a valid admission month and year.');
   if(priorDate?.slice(0,7)===month&&priorPrecision==='day')return {date:priorDate,precision:'day'};
   return {date,precision:'month'};
 }
 if(isMonth)throw schoolError('Enter the exact admission date.');
 return {date:value,precision:'day'};
}
async function enroll(c,email,id,newAdmission,target=yearForDate(),date=undefined,importedYear=null,precision=undefined){
 const knownYear=importedYear==null?(newAdmission?target:null):Number(importedYear);
 if(knownYear!==null&&(!Number.isInteger(knownYear)||knownYear<1000||knownYear>target||newAdmission&&knownYear!==target))
  throw schoolError('Choose a valid admission academic session.');
 if(newAdmission&&date!==undefined&&(date===null||date===''))throw schoolError('Actual admission date is required for a new admission.');
 const input=admissionInput(date,precision);date=admissionDate(input.date,knownYear);
 const previous=(await c.query('SELECT admission_year,admission_date::text FROM student_session_profiles WHERE user_email=$1 AND student_id=$2',[email,id])).rows[0];
 if(previous)throw Object.assign(schoolError('This student ID belongs to a previously deleted pupil. Restore their signed school backup, or add the new pupil with a new ID.'),{status:409});
 await validateAdmissionChange(c,email,id,null,{admission_year:knownYear,admission_date:date});
 await c.query(`INSERT INTO student_session_profiles(user_email,student_id,start_year,admission_year,admission_date,admission_date_precision) VALUES($1,$2,$3,$4,$5,$6) ON CONFLICT DO NOTHING`,[email,id,target,knownYear,date,input.precision]);
}
// The exact date and academic allocation are two independent boundaries: a
// later cash receipt may settle an older school year but never a pre-admission
// session. A monthly obligation belongs to the calendar month (not its first
// day); the admission month itself is allowed even for mid-month admissions.
function admissionBoundary(profile){
 const school=require('./school-data');
 const date=profile?.admission_date||null;
 const dateYear=date&&school.dateOK(date)?Number(school.academicYearForDate(date).slice(0,4)):null;
 const years=[profile?.admission_year,dateYear].filter(x=>x!=null).map(Number);
 return {date,year:years.length?Math.max(...years):null,month:date?.slice(0,7)||null};
}
async function validateAdmissionChange(c,email,id,previous,next){
 if(previous?.admission_date&&!next.admission_date)
  throw schoolError('A recorded admission date cannot be cleared. Enter the correct actual date instead.');
 const old=admissionBoundary(previous),candidate=admissionBoundary(next);
 const stricter=(now,before)=>now!=null&&(before==null||now>before);
 if(!stricter(candidate.date,old.date)&&!stricter(candidate.year,old.year)&&!stricter(candidate.month,old.month))return;
 // Query only school-owned records and do not modify any financial history.
 const limits=(await c.query(`WITH receipts AS (
   SELECT academic_year,payment_date FROM fee_ledger_payments WHERE user_email=$1 AND student_id=$2
   UNION ALL SELECT academic_year,payment_date FROM transport_ledger_payments WHERE user_email=$1 AND student_id=$2
   UNION ALL SELECT academic_year,payment_date FROM extra_fee_payments WHERE user_email=$1 AND student_id=$2
 ), discounts AS (
   SELECT academic_year,month FROM fee_ledger_month_discounts WHERE user_email=$1 AND student_id=$2 AND amount>0
   UNION ALL SELECT academic_year,month FROM transport_ledger_month_discounts WHERE user_email=$1 AND student_id=$2 AND amount>0
   UNION ALL SELECT academic_year,month FROM transport_ledger_month_charges WHERE user_email=$1 AND student_id=$2 AND amount>0
 ), allocated AS (
   SELECT academic_year FROM receipts UNION ALL SELECT academic_year FROM discounts
   UNION ALL SELECT academic_year FROM fee_ledger_years WHERE user_email=$1 AND student_id=$2 AND opening_balance>0
   UNION ALL SELECT academic_year FROM transport_ledger_years WHERE user_email=$1 AND student_id=$2 AND (opening_balance>0 OR (fee_configured AND annual_fee>0))
   UNION ALL SELECT start_year::text||'-'||(start_year+1)::text FROM student_session_history WHERE user_email=$1 AND student_id=$2
   UNION ALL SELECT academic_year FROM exam_fee_amounts WHERE user_email=$1 AND student_id=$2 AND amount>0
   UNION ALL SELECT academic_year FROM material_fee_balances WHERE user_email=$1 AND student_id=$2 AND amount>0
 )
 SELECT (SELECT MIN(payment_date)::text FROM receipts) AS first_payment,
 (SELECT MIN(left(academic_year,4)::int) FROM allocated WHERE academic_year~'^[0-9]{4}') AS first_year,
 (SELECT MIN((left(academic_year,4)::int+CASE WHEN month<(SELECT lpad(COALESCE((SELECT academic_start_month FROM user_settings WHERE email=$1),4)::text,2,'0')) THEN 1 ELSE 0 END)::text||'-'||month)
  FROM discounts WHERE academic_year~'^[0-9]{4}' AND month~'^(0[1-9]|1[0-2])$') AS first_discount_month`,[email,id])).rows[0];
 // Accept unchanged historical inconsistencies and corrections toward a valid
 // timeline. Never create or worsen a conflict, even if some old records are
 // already outside the recorded admission boundary.
 if(stricter(candidate.date,old.date)&&limits.first_payment&&candidate.date>limits.first_payment)
  throw schoolError('Admission date cannot be later than an existing fee payment dated '+limits.first_payment+'. Review the payment records or enter the correct admission date.');
 if(stricter(candidate.year,old.year)&&limits.first_year!=null&&candidate.year>limits.first_year)
  throw schoolError('Admission session cannot be later than existing fee records for '+yearLabel(limits.first_year)+'. Review the fee history before changing admission details.');
 if(stricter(candidate.month,old.month)&&limits.first_discount_month&&candidate.month>limits.first_discount_month)
  throw schoolError('Admission date cannot be after an existing monthly fee discount for '+limits.first_discount_month+'. Review the fee history before changing it.');
}
async function setAdmission(c,email,id,isNew,date,precision){
 const profile=(await c.query('SELECT start_year,admission_year,admission_date::text,admission_date_precision,completed FROM student_session_profiles WHERE user_email=$1 AND student_id=$2 FOR UPDATE',[email,id])).rows[0];
 if(!profile)return;
 let year=profile.admission_year;
 if(typeof isNew==='boolean'&&!profile.completed&&(year==null||year===profile.start_year)){
  if(!isNew)year=null;
  else if(!(await c.query('SELECT 1 FROM student_session_history WHERE user_email=$1 AND student_id=$2 LIMIT 1',[email,id])).rowCount)year=profile.start_year;
 }
 const input=admissionInput(date,precision,profile),raw=input.date;
 if(year===profile.start_year&&profile.admission_year!==year&&!raw)throw schoolError('Actual admission date is required when changing to new admission.');
 // Unchanged legacy profile metadata need not pass new input rules.
 const value=raw===profile.admission_date&&year===profile.admission_year?raw:admissionDate(raw,year);
 const next={admission_year:year,admission_date:value};
 await validateAdmissionChange(c,email,id,profile,next);
 if(year!==profile.admission_year||value!==profile.admission_date||input.precision!==profile.admission_date_precision)
  await c.query('UPDATE student_session_profiles SET admission_year=$3,admission_date=$4,admission_date_precision=$5 WHERE user_email=$1 AND student_id=$2',[email,id,year,value,input.precision]);
}
module.exports={needsSync,schema,yearForDate,yearLabel,normalizeClass,nextClass,feeFor,feeForProfile,rolloverResult,ensure,enroll,setAdmission,admissionDate,admissionInput};
