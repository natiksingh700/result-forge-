'use strict';
const academic=require('./academic-session'),school=require('./school-data'),platform=require('./platform-control'),access=require('./platform-access'),{resultKey}=require('./staff-marks'),assess=require('./results');
const fail=(message,status=400)=>Object.assign(Error(message),{status});
const clean=v=>typeof v==='string'?v.trim().replace(/\s+/g,' '):'';
const norm=v=>clean(v).normalize('NFKC').toUpperCase();
const schema=`
CREATE TABLE IF NOT EXISTS portal_result_ptm(
 user_email text NOT NULL, class_key text NOT NULL, result_key text NOT NULL,
 exam_name text NOT NULL, term_name text NOT NULL, session_year text NOT NULL,
 ptm_date date, updated_at timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY(user_email,class_key,result_key)
);
`;
function key(input){const classKey=norm(input.classKey||input.classSection),examName=clean(input.examName),termName=clean(input.termName);let sessionYear=clean(input.sessionYear);const short=/^(\d{4})-(\d{2})$/.exec(sessionYear);if(short&&String(Number(short[1])+1).slice(-2)===short[2])sessionYear=short[1]+'-'+(Number(short[1])+1);
 if(!classKey||classKey.length>80||!examName||examName.length>120||!termName||termName.length>40||!/^\d{4}-\d{4}$/.test(sessionYear)||Number(sessionYear.slice(5))!==Number(sessionYear.slice(0,4))+1||[classKey,examName,termName].some(x=>/[\x00-\x1f|:]/.test(x)))throw fail('Choose a valid class, exam, term and academic session.');
 return {classKey,examName,termName,sessionYear,resultKey:resultKey({examName,termName,sessionYear})};
}
function readMeta(raw){try{return typeof raw==='string'?JSON.parse(raw||'{}'):raw||{};}catch{return {};}}
function snapshots(row,history){const meta=readMeta(row.resultData),out=[],seen=new Set();
 const candidates=[...Object.values(meta.savedResults||{}),meta];
 for(const r of candidates){if(!r?.subjectsData||!r.examName||!r.termName||!r.sessionYear)continue;
  const year=Number(String(r.sessionYear).slice(0,4)),classSection=clean(r.classSection)||clean(history.get(year))||(row.start_year===year?clean(row.classSection):'');
  let x;try{x=key({...r,classSection});}catch{continue;}
  if(seen.has(x.resultKey))continue;seen.add(x.resultKey);
  let marks;try{marks=assess(r.subjectsData,r.passingPolicy||{min:r.minMarksVal??33});}catch{continue;}
  // Retain saved figures and result wording rather than deriving results using current policy.
  const result={...x,classSection,subjects:marks.rows.map(q=>({name:q.name,marks:q.absent?'ABSENT':q.letter??q.marks,maximum:q.letter?'—':100,minimum:q.letter?'—':q.minimum,grade:q.letter|| (q.absent?'A':q.marks>=91?'A1':q.marks>=81?'A2':q.marks>=71?'B1':q.marks>=61?'B2':q.marks>=51?'C1':q.marks>=41?'C2':q.marks>=q.minimum?'D':'E')})),
   grandTotal:r.grandTotal??marks.grandTotal,maxTotalMarks:r.maxTotalMarks??marks.maxTotalMarks,percentage:r.percentage??marks.percentage,overallGrade:r.overallGrade??marks.overallGrade,cgpa:r.cgpa??marks.cgpa,
   resultStatus:r.resultStatus??marks.resultStatus,autoRemark:clean(r.autoRemark),coScholasticData:clean(r.coScholasticData),reopenDate:clean(r.reopenDate)};
  out.push(result);
 }
 return out;
}
function install({pool,admin,memberRoute,classes,rollSync}){
 const schedules=async(db,email)=>(await db.query('SELECT class_key,result_key,exam_name,term_name,session_year,ptm_date::text AS ptm_date FROM portal_result_ptm WHERE user_email=$1 ORDER BY session_year DESC,class_key,exam_name,term_name',[email])).rows;
 admin('get','/result-publication',async(email)=>{
  await platform.assertUnlocked(pool,email,'academics');
  const [choices,saved,drafts,records,hist]=await Promise.all([classes(email),schedules(pool,email),pool.query("SELECT class_key,exam_name,term_name,session_year,count(DISTINCT student_id) FILTER(WHERE mark_value<>'')::integer AS draft_students FROM portal_exam_marks WHERE user_email=$1 GROUP BY class_key,exam_name,term_name,session_year",[email]),pool.query('SELECT s.id,s."classSection",s."resultData",p.start_year FROM students s LEFT JOIN student_session_profiles p ON p.user_email=s.user_email AND p.student_id=s.id WHERE s.user_email=$1',[email]),pool.query('SELECT student_id,start_year,class_section FROM student_session_history WHERE user_email=$1',[email])]);
  const history=new Map();for(const r of hist.rows){if(!history.has(r.student_id))history.set(r.student_id,new Map());history.get(r.student_id).set(r.start_year,r.class_section);}
  const options=new Map();const add=(x,changes={})=>{const k=x.classKey+'|'+x.resultKey;const existing=options.get(k)||{savedCount:0,draftStudents:0,ptmDate:null};options.set(k,{...existing,...x,...changes});};
  for(const row of records.rows)for(const r of snapshots(row,history.get(row.id)||new Map())){const {classKey,examName,termName,sessionYear,resultKey}=r;const x={classKey,examName,termName,sessionYear,resultKey};add(x,{savedCount:(options.get(classKey+'|'+resultKey)?.savedCount||0)+1});}
  for(const row of drafts.rows){try{add(key({classKey:row.class_key,examName:row.exam_name,termName:row.term_name,sessionYear:academic.yearLabel(row.session_year)}),{draftStudents:row.draft_students});}catch{}}
  for(const s of saved)add({classKey:s.class_key,examName:s.exam_name,termName:s.term_name,sessionYear:s.session_year,resultKey:s.result_key},{ptmDate:s.ptm_date});
  return {classes:[...new Set([...choices,...[...options.values()].map(x=>x.classKey)])],sessionYear:academic.yearLabel(academic.yearForDate()),options:[...options.values()].sort((a,b)=>b.sessionYear.localeCompare(a.sessionYear)||a.classKey.localeCompare(b.classKey,undefined,{numeric:true})||a.examName.localeCompare(b.examName)||a.termName.localeCompare(b.termName,undefined,{numeric:true})),today:school.todayInIndia()};
 });
 admin('put','/result-publication',async(email,req)=>{
  await platform.assertUnlocked(pool,email,'academics');const x=key(req.body||{}),date=req.body?.ptmDate;
  if(date!==null&&(typeof date!=='string'||!school.dateOK(date)))throw fail('Choose a valid PTM date or clear the date.');
  await school.transaction(pool,async c=>{await c.query('SELECT pg_advisory_xact_lock(hashtext($1))',[email]);await access.assertAdminSession(c,email,req.user.sid);await platform.assertUnlocked(c,email,'academics');
   // Current or archived classes only, scoped to the authenticated school.
   if(!(await classes(email,c)).includes(x.classKey)&&!(await c.query('SELECT 1 FROM student_session_history WHERE user_email=$1 AND upper(btrim(class_section))=$2 LIMIT 1',[email,x.classKey])).rowCount&&!(await c.query('SELECT 1 FROM portal_result_ptm WHERE user_email=$1 AND class_key=$2 LIMIT 1',[email,x.classKey])).rowCount)throw fail('Choose a school class.');
   await c.query(`INSERT INTO portal_result_ptm(user_email,class_key,result_key,exam_name,term_name,session_year,ptm_date) VALUES($1,$2,$3,$4,$5,$6,$7)
    ON CONFLICT(user_email,class_key,result_key) DO UPDATE SET exam_name=excluded.exam_name,term_name=excluded.term_name,session_year=excluded.session_year,ptm_date=excluded.ptm_date,updated_at=now()`,[email,x.classKey,x.resultKey,x.examName,x.termName,x.sessionYear,date]);
  });return {saved:true,ptmDate:date,option:{...x,ptmDate:date},today:school.todayInIndia()};
 });
 memberRoute('get','/results',async(i,req)=>{
  if(i.role!=='student')throw fail('Student account required.',403);
  if(Object.keys(req.query||{}).length)throw fail('Results belong to your own account only.');
  await platform.assertUnlocked(pool,i.user_email,'academics');
  const [rows,hist,dates,profile]=await Promise.all([
   pool.query(`SELECT s."classSection",s."resultData",p.start_year FROM students s LEFT JOIN student_session_profiles p ON p.user_email=s.user_email AND p.student_id=s.id WHERE s.user_email=$1 AND s.id=$2`,[i.user_email,i.member_id]),
   pool.query('SELECT start_year,class_section FROM student_session_history WHERE user_email=$1 AND student_id=$2',[i.user_email,i.member_id]),
   // Strictly next local calendar day, database clock. Missing/cancelled dates never publish.
   pool.query(`SELECT class_key,result_key,ptm_date::text AS ptm_date FROM portal_result_ptm WHERE user_email=$1 AND ptm_date < (now() AT TIME ZONE 'Asia/Kolkata')::date`,[i.user_email]),
   pool.query('SELECT school_name,school_address FROM user_settings WHERE email=$1',[i.user_email])
  ]);
  const permitted=new Map(dates.rows.map(x=>[x.class_key+'|'+x.result_key,x.ptm_date])),history=new Map(hist.rows.map(h=>[h.start_year,h.class_section]));
  const results=rows.rows[0]?snapshots(rows.rows[0],history).filter(r=>permitted.has(r.classKey+'|'+r.resultKey)):[];
  return {results:results.sort((a,b)=>b.sessionYear.localeCompare(a.sessionYear)||a.termName.localeCompare(b.termName,undefined,{numeric:true})||a.examName.localeCompare(b.examName)),studentName:i.member.name,fatherName:i.member.father,motherName:i.member.mother,schoolName:profile.rows[0]?.school_name||'Your school',schoolAddress:profile.rows[0]?.school_address||''};
 });
}
module.exports={schema,install,snapshots,key};
