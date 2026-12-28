'use strict';
const assess=require('./results'),academic=require('./academic-session'),school=require('./school-data'),platform=require('./platform-control'),access=require('./platform-access');
const fail=(message,status=400)=>Object.assign(Error(message),{status});
const clean=v=>typeof v==='string'?v.trim().replace(/\s+/g,' '):'';
const norm=v=>clean(v).normalize('NFKC').toUpperCase();
const folder=v=>clean(v).replace(/[.\-_/]+/g,' ').replace(/\s+/g,' ').toUpperCase();
const termOne=exam=>/^(TA|TARM|TARN|TERM)\s+(I|IST|1ST)\s+EXAM(\s+MARKS\s+STATEMENT)?$/.test(folder(exam));
function termName(term,exam){const n=folder(term);if(termOne(exam)||/^TERM\s*(I|1|1ST)$/.test(n)||/^(1|1ST|FIRST)\s*TERM$/.test(n))return 'Term - 1';if(/^TERM\s*(II|2|2ND)$/.test(n)||/^(2|2ND|SECOND)\s*TERM$/.test(n))return 'Term - 2';if(/^TERM\s*(III|3|3RD)$/.test(n)||/^(3|3RD|THIRD)\s*TERM$/.test(n))return 'Term - 3';return clean(term)||'Other';}
const resultKey=r=>JSON.stringify([folder(termName(r.termName,r.examName))+'||'+folder(r.sessionYear),folder(r.examName)]);
const fields=['classSection','passingPolicy','examName','sessionYear','termName','minMarksVal','reopenDate','coScholasticData','subjectsData','grandTotal','maxTotalMarks','percentage','overallGrade','cgpa','resultStatus','autoRemark'];
const schema=`
CREATE TABLE IF NOT EXISTS portal_exam_marks(
 user_email text NOT NULL, session_year integer NOT NULL, class_key text NOT NULL,
 exam_key text NOT NULL, exam_name text NOT NULL, term_key text NOT NULL, term_name text NOT NULL,
 student_id text NOT NULL REFERENCES students(id) ON DELETE CASCADE, subject_key text NOT NULL,
 subject_name text NOT NULL, mark_value text NOT NULL, actor_id text NOT NULL,
 actor_name text NOT NULL, version integer NOT NULL DEFAULT 1, updated_at timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY(user_email,session_year,class_key,exam_key,term_key,student_id,subject_key)
);
`;
function context(input){const classKey=norm(input.classKey),examName=clean(input.examName),term=termName(input.termName,examName),session=academic.yearForDate();if(!classKey||classKey.length>80||!examName||examName.length>120||!clean(input.termName)||term.length>40||[classKey,examName,term].some(v=>/[\x00-\x1f|:]/.test(v)))throw fail('Choose class, exam and term.');if(input.sessionYear!==undefined&&String(input.sessionYear)!==academic.yearLabel(session))throw fail('Academic session changed. Refresh marks.',409);return {classKey,examName,termName:term,sessionYear:academic.yearLabel(session),session,examKey:folder(examName),termKey:folder(term)};}
function snapshot(r,x,subjects,marks,policy,reopenDate){const subjectsData=subjects.map(s=>s+': '+marks.get(norm(s)).mark_value).join(' | ');let a;try{a=assess(subjectsData,policy);}catch(e){throw fail(e.message);}
 const {rows,...grades}=a,p=grades.maxTotalMarks?Number(grades.percentage):null;
 const co=p===null?'—':p>=90?'A+':p>=75?'A':p>=60?'B':p>=40?'C':'D';
 const failed=rows.filter(q=>q.failed).map(q=>q.name.toUpperCase()+(q.absent?' (ABSENT)':''));
 let remark=p===null?'Qualitative grades recorded.':p>=91?'Outstanding! Keep it up.':p>=81?'Excellent performance.':p>=71?'Very Good, keep improving.':p>=61?'Good, but needs more focus.':p>=51?'Satisfactory, hard work required.':p>=41?'Needs significant improvement.':'Passed, needs careful attention.';
 if(grades.resultStatus==='Failed')remark=failed.length?'Failed. Needs to work hard in: '+failed.join(', '):'Failed, please meet the class teacher.';else if(grades.resultStatus==='Passed'&&failed.length)remark='Passed. Needs to work hard in: '+failed.join(', ');
 return {classSection:r.classSection,examName:x.examName,termName:x.termName,sessionYear:x.sessionYear,passingPolicy:policy,minMarksVal:Number(policy.min??33),reopenDate:reopenDate||'',coScholasticData:Array(4).fill(co).join('|'),subjectsData,...grades,autoRemark:remark};
}
function mergeResult(meta,student,next){const saved=meta.savedResults&&typeof meta.savedResults==='object'&&!Array.isArray(meta.savedResults)?{...meta.savedResults}:{};
 if(meta.subjectsData&&!Object.values(saved).some(r=>r?.subjectsData&&resultKey(r)===resultKey(meta))){const previous=Object.fromEntries(fields.filter(k=>Object.hasOwn(meta,k)).map(k=>[k,meta[k]]));previous.classSection=student.classSection;saved[resultKey(previous)]=previous;}
 const key=resultKey(next);for(const [id,r] of Object.entries(saved))if(r?.subjectsData&&resultKey(r)===key)delete saved[id];
 saved[key]=next;const {classSection,...latest}=next;return {...meta,...latest,savedResults:saved};
}
// An Admin correction to a published exam edits that exact snapshot in place.
function correctExisting(meta,student,x,changes){
 const saved=meta.savedResults&&typeof meta.savedResults==='object'&&!Array.isArray(meta.savedResults)?{...meta.savedResults}:{};
 const key=resultKey(x),matching=Object.entries(saved).find(([,r])=>r?.subjectsData&&resultKey(r)===key&&norm(r.classSection||student.classSection)===x.classKey);
 const topMatches=!!meta.subjectsData&&resultKey(meta)===key&&(!matching||norm(matching[1].classSection||student.classSection)===x.classKey);
 const old=matching?.[1]||(topMatches?meta:null);if(!old)return null;
 const subjects=[],marks=new Map();for(const pair of old.subjectsData.split('|')){const [label,value]=pair.split(':');const name=clean(label);if(name&&value!==undefined){subjects.push(name);marks.set(norm(name),{mark_value:clean(value)});}}
 for(const [subject,value] of changes){if(!marks.has(subject))throw fail('Subject '+subject+' is not on this saved result. Use Generate to review a changed subject list.',409);if(!value)throw fail('A saved result must have a mark or grade in every subject. Enter A for absent rather than leaving it blank.',409);marks.set(subject,{mark_value:value});}
 const policy=old.passingPolicy||{min:old.minMarksVal??33,aggregate:35,required:true,rules:''};
 const original={...x,examName:old.examName,termName:old.termName,sessionYear:old.sessionYear};
 const recalculated=snapshot({classSection:old.classSection||student.classSection},original,subjects,marks,policy,old.reopenDate);
 const corrected={...Object.fromEntries(fields.filter(k=>Object.hasOwn(old,k)).map(k=>[k,old[k]])),...recalculated};
 if(matching)saved[matching[0]]=corrected;else saved[key]=corrected;
 const {classSection,...latest}=corrected;
 return {...meta,...(topMatches?latest:{}),savedResults:saved};
}
function install({pool,admin,memberRoute,classes,subjectsFor,rollSync}){
 const rows=async(db,email,x)=>{const r=await db.query(`SELECT s.id,s."studentName" AS name,s."fatherName" AS father,s."classSection",s."resultData" FROM students s JOIN student_session_profiles p ON p.user_email=s.user_email AND p.student_id=s.id WHERE s.user_email=$1 AND NOT p.completed AND p.start_year=$2 AND (p.admission_date IS NULL OR p.admission_date <= (now() AT TIME ZONE 'Asia/Kolkata')::date) ORDER BY s."studentName",s.id`,[email,x.session]);return r.rows.filter(s=>norm(s.classSection)===x.classKey);};
 const readContext=async(db,email,input,available=null)=>{const x=context(input);if(!(available||await classes(email,db)).includes(x.classKey))throw fail('Choose a valid class.');const subjects=await subjectsFor(email,x.classKey,db);if(!subjects.length||subjects.some(s=>/[|:\x00-\x1f]/.test(s)))throw fail('Configure valid subjects in Generate Results first.');return {x,subjects};};
 const stored=async(db,email,x)=>(await db.query('SELECT student_id,subject_key,subject_name,mark_value,actor_id,actor_name,version,updated_at FROM portal_exam_marks WHERE user_email=$1 AND session_year=$2 AND class_key=$3 AND exam_key=$4 AND term_key=$5',[email,x.session,x.classKey,x.examKey,x.termKey])).rows;
 const schoolPolicy=async(db,email)=>{const p=(await db.query('SELECT payload FROM school_records WHERE user_email=$1',[email])).rows[0]?.payload?.policy||{};return {min:p.min??33,aggregate:p.aggregate??35,required:p.required??true,rules:p.rules??''};};
 async function view(email,input,staffId=null){
  await platform.assertUnlocked(pool,email,'staff_marks');await rollSync(email);
  const [available,examRows]=await Promise.all([classes(email),pool.query('SELECT DISTINCT exam_name,term_name FROM portal_exam_marks WHERE user_email=$1 AND session_year=$2 ORDER BY term_name,exam_name',[email,academic.yearForDate()])]);const examOptions=examRows.rows;
  if(!input.classKey)return {classes:available,examOptions,sessionYear:academic.yearLabel(academic.yearForDate())};
  const {x,subjects}=await readContext(pool,email,input,available),subject=norm(input.subject);
  if(staffId&&subject&&!subjects.some(s=>norm(s)===subject))throw fail('Choose a configured subject.');
  const [students,marks,policy]=await Promise.all([rows(pool,email,x),stored(pool,email,x),schoolPolicy(pool,email)]);
  const group=new Map();for(const m of marks){if(!group.has(m.student_id))group.set(m.student_id,new Map());group.get(m.student_id).set(m.subject_key,m);}
  return {...x,classes:available,examOptions,subjects,policy,students:students.map(s=>{const by=group.get(s.id)||new Map(),selected=staffId?subjects.filter(v=>norm(v)===subject):subjects;const entries=selected.map(name=>{const m=by.get(norm(name));return {subject:name,value:m?.mark_value??'',version:m?.version??0,actor:m?.actor_name??'',editable:!staffId||!m||m.actor_id===staffId};});
   const meta=JSON.parse(s.resultData||'{}'),saved=[meta,...Object.values(meta.savedResults||{})].find(r=>r?.subjectsData&&resultKey(r)===resultKey(x));
   return {id:s.id,name:s.name,father:s.father,entries,missing:staffId?[]:entries.filter(m=>!m.value).map(m=>m.subject),saved:staffId?false:!!saved};})};
 }
 async function transact(email,req,i,fn){return school.transaction(pool,async c=>{
  await c.query('SELECT pg_advisory_xact_lock(hashtext($1))',[email]);await access.assertActive(c,email);await platform.assertUnlocked(c,email,'staff_marks');await academic.ensure(c,email);
  if(i){await platform.assertUnlocked(c,email,'staff_portal');const valid=await c.query(`SELECT p.name FROM portal_sessions s JOIN portal_credentials cr USING(user_email,role,member_id) JOIN staff_attendance_people p ON p.user_email=s.user_email AND p.id=s.member_id AND NOT p.archived WHERE s.token_hash=$1 AND s.user_email=$2 AND s.member_id=$3 AND s.role='staff' AND NOT cr.must_change AND s.expires_at>now()`,[i.tokenHash,email,i.member_id]);if(!valid.rowCount)throw fail('Sign in again.',401);return fn(c,i.member_id,valid.rows[0].name);}
  await access.assertAdminSession(c,email,req.user.sid);return fn(c,'admin','School Admin');
 });}
 async function save(email,req,i=null){return transact(email,req,i,async(c,actor,name)=>{
  const {x,subjects}=await readContext(c,email,req.body||{}),entries=req.body?.entries;if(!Array.isArray(entries)||!entries.length||entries.length>2000)throw fail('Choose marks to save.');
  const pupils=new Map((await rows(c,email,x)).map(s=>[s.id,s])),allowed=new Map(subjects.map(s=>[norm(s),s])),prior=new Map((await stored(c,email,x)).map(m=>[JSON.stringify([m.student_id,m.subject_key]),m])),seen=new Set(),changed=new Map(),writes=[],savedEntries=[];
  for(const e of entries){const sid=clean(e.studentId),sub=norm(e.subject),key=JSON.stringify([sid,sub]),old=prior.get(key);if(!pupils.has(sid)||!allowed.has(sub)||seen.has(key)||!Number.isInteger(e.version)||e.version<0)throw fail('Invalid student or subject in this class.');seen.add(key);if(i&&old&&old.actor_id!==actor)throw fail('Marks entered by another teacher or Admin are read-only. Ask Admin to edit.',409);if((old?.version??0)!==e.version)throw fail('Marks changed on another device. Reload before saving.',409);
   let value='';if(e.value!==''&&e.value!=null){try{value=assess.markValue(e.value).value;}catch(err){throw fail(pupils.get(sid).name+' · '+allowed.get(sub)+': '+err.message);}}
   if(!changed.has(sid))changed.set(sid,new Map());changed.get(sid).set(sub,value);
   if(value||old)writes.push({student_id:sid,subject_key:sub,subject_name:allowed.get(sub),mark_value:value});
   else savedEntries.push({studentId:sid,subject:allowed.get(sub),value:'',version:0,actor:''});
  }
  // Validate the complete batch before a single set-based write. Existing
  // versions and actor ownership are checked while holding the school lock.
  if(writes.length){
   const r=await c.query(`INSERT INTO portal_exam_marks(user_email,session_year,class_key,exam_key,exam_name,term_key,term_name,student_id,subject_key,subject_name,mark_value,actor_id,actor_name)
    SELECT $1,$2,$3,$4,$5,$6,$7,w.student_id,w.subject_key,w.subject_name,w.mark_value,$8,$9
    FROM jsonb_to_recordset($10::jsonb) AS w(student_id text,subject_key text,subject_name text,mark_value text)
    ON CONFLICT(user_email,session_year,class_key,exam_key,term_key,student_id,subject_key) DO UPDATE SET mark_value=excluded.mark_value,
     actor_id=CASE WHEN excluded.mark_value='' THEN portal_exam_marks.actor_id ELSE excluded.actor_id END,
     actor_name=CASE WHEN excluded.mark_value='' THEN portal_exam_marks.actor_name ELSE excluded.actor_name END,
     version=portal_exam_marks.version+1,updated_at=now()
    RETURNING student_id,subject_name,mark_value,version,actor_name`,[email,x.session,x.classKey,x.examKey,x.examName,x.termKey,x.termName,actor,name,JSON.stringify(writes)]);
   for(const m of r.rows)savedEntries.push({studentId:m.student_id,subject:m.subject_name,value:m.mark_value,version:m.version,actor:m.actor_name});
  }
  let updatedResults=0;if(!i){await platform.assertUnlocked(c,email,'academics');for(const [sid,edits] of changed){const student=pupils.get(sid),meta=JSON.parse(student.resultData||'{}'),corrected=correctExisting(meta,student,x,edits);if(corrected){await c.query('UPDATE students SET "resultData"=$3 WHERE user_email=$1 AND id=$2',[email,sid,JSON.stringify(corrected)]);updatedResults++;}}}
  return {saved:entries.length,updatedResults,savedEntries};});}
 admin('get','/staff-marks',(email,req)=>view(email,req.query));
 admin('post','/staff-marks',(email,req)=>save(email,req));
 admin('post','/staff-marks/generate',async(email,req)=>transact(email,req,null,async(c)=>{
  await platform.assertUnlocked(c,email,'academics');
  const {x,subjects}=await readContext(c,email,req.body||{}),id=clean(req.body?.studentId),student=(await rows(c,email,x)).find(s=>s.id===id);if(!student)throw fail('Student is not in this class.',404);
  const marks=new Map((await stored(c,email,x)).filter(m=>m.student_id===id).map(m=>[m.subject_key,m]));
  const missing=subjects.filter(s=>!marks.get(norm(s))?.mark_value);if(missing.length)throw fail('Missing marks: '+student.name+' · '+missing.join(', '),409);
  const meta=JSON.parse(student.resultData||'{}'),policy=await schoolPolicy(c,email),reopen=clean(req.body?.reopenDate);
  const next=snapshot(student,x,subjects,marks,policy,reopen),saved=mergeResult(meta,student,next);
  await c.query('UPDATE students SET "resultData"=$3 WHERE user_email=$1 AND id=$2',[email,id,JSON.stringify(saved)]);
  return {saved:true,result:next};
 }));
 memberRoute('get','/staff-marks',async(i,req)=>{if(i.role!=='staff')throw fail('Staff access required.',403);return view(i.user_email,req.query,i.member_id);});
 memberRoute('post','/staff-marks',async(i,req)=>{if(i.role!=='staff')throw fail('Staff access required.',403);return save(i.user_email,req,i);});
}
module.exports={schema,install,context,snapshot,mergeResult,resultKey,correctExisting};
