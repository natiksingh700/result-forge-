'use strict';
const academic=require('./academic-session'), calendar=require('./school-calendar'), accounts=require('./fee-accounts'), school=require('./school-data');
const fail=(message,status=400)=>Object.assign(Error(message),{status});
const label=y=>String(y)+'-'+(y+1);
const due=n=>Math.max(0,Number(n)||0)/100;
function project(data,people,closedBalances=null){
 const byId=new Map(people.map(s=>[s.id,s])),computed=new Map(data.students.map(s=>[s.id,s]));
 const sources=closedBalances?closedBalances.map(b=>({...byId.get(b.id),...computed.get(b.id),id:b.id,schoolBalance:b.school,transportBalance:data.schoolOnly?0:b.transport})):data.students;
 return sources.map(s=>({id:s.id,name:s.name||s.id,class:s.class||'Unclassified',father:s.father||'',admission:s.admission||'',schoolDue:due(s.schoolBalance),transportDue:due(s.transportBalance),archived:!byId.has(s.id),review:!!(s.review||s.unresolved)})).filter(s=>s.schoolDue>0||s.transportDue>0);
}
async function roster(c,email,year){
 return (await c.query(`SELECT s.id,s."studentName" AS name,s."classSection" AS class,s."fatherName" AS father,
  COALESCE(s."resultData"::jsonb->>'admitCardNo','') AS admission,
  COALESCE(s."resultData"::jsonb->>'usesTransport','false')='true' AS transport,
  p.admission_year,p.admission_date::text,p.completed,
  (EXISTS(SELECT 1 FROM student_session_history h WHERE h.user_email=$1 AND h.student_id=s.id AND h.start_year=$2)
    OR EXISTS(SELECT 1 FROM fee_ledger_years y WHERE y.user_email=$1 AND y.student_id=s.id AND left(y.academic_year,4)=$2::text)
    OR EXISTS(SELECT 1 FROM fee_ledger_payments y WHERE y.user_email=$1 AND y.student_id=s.id AND left(y.academic_year,4)=$2::text)
    OR EXISTS(SELECT 1 FROM fee_ledger_month_discounts y WHERE y.user_email=$1 AND y.student_id=s.id AND left(y.academic_year,4)=$2::text)
    OR EXISTS(SELECT 1 FROM rf_receipt_archive a WHERE a.user_email=$1 AND a.student_id=s.id AND a.kind='school' AND left(a.academic_year,4)=$2::text)) AS schoolRecorded,
  (EXISTS(SELECT 1 FROM transport_ledger_years y WHERE y.user_email=$1 AND y.student_id=s.id AND left(y.academic_year,4)=$2::text)
    OR EXISTS(SELECT 1 FROM transport_ledger_payments y WHERE y.user_email=$1 AND y.student_id=s.id AND left(y.academic_year,4)=$2::text)
    OR EXISTS(SELECT 1 FROM transport_ledger_month_discounts y WHERE y.user_email=$1 AND y.student_id=s.id AND left(y.academic_year,4)=$2::text)
    OR EXISTS(SELECT 1 FROM rf_receipt_archive a WHERE a.user_email=$1 AND a.student_id=s.id AND a.kind='transport' AND left(a.academic_year,4)=$2::text)) AS transportRecorded
 FROM students s JOIN student_session_profiles p ON p.user_email=s.user_email AND p.student_id=s.id
 WHERE s.user_email=$1 ORDER BY s."classSection",s."studentName",s.id`,[email,year])).rows;
}
function eligible(r,year){
 return !r.completed&&(r.admission_year==null||Number(r.admission_year)<=year)&&(!r.admission_date||calendar.startYear(r.admission_date)<=year);
}
function install(route,register,audit){
 route('get','fee-ledger/last-year-due',async(c,email)=>{
  await academic.ensure(c,email);
  const year=academic.yearForDate()-1;
  const data=await accounts.overview(c,email,{}, {query:{year}},register),people=await roster(c,email,year);
  // When a previous session was closed, its balance already exists in the
  // succeeding session's carry. Never treat that same snapshot as fresh debt.
  const closedBalances=data.closed?(await c.query('SELECT balances FROM rf_session_closures WHERE user_email=$1 AND start_year=$2',[email,year])).rows[0]?.balances||[]:null;
  const rows=project(data,people,closedBalances);
  const carry=await require('./fee-session-close').previous(c,email,year);
  const candidates=data.closed?[]:people.filter(r=>eligible(r,year)).map(r=>({id:r.id,name:r.name,class:r.class,school:!r.schoolrecorded&&!carry.get(r.id)?.school,transport:!data.schoolOnly&&r.transport&&!r.transportrecorded&&!carry.get(r.id)?.transport})).filter(r=>r.school||r.transport);
  return {year,academicYear:label(year),closed:data.closed,schoolOnly:data.schoolOnly,students:rows,candidates};
 });
 // A verified legacy balance is entered explicitly, only if there is NO
 // existing liability/receipt/history for the same category and session.
 // It is an opening liability, not cash received or a new current-year fee.
 route('post','fee-ledger/last-year-due',async(c,email,b,req)=>{
  const year=academic.yearForDate()-1,kind=b.kind,studentId=String(b.studentId||''),amount=accounts.cents(b.amount);
  if(!['school','transport'].includes(kind)||amount<=0||amount>10000000000||b.academicYear!==label(year))throw fail('Choose the last academic session, student, fee type and a positive amount.');
  const platform=require('./platform-control');if(kind==='transport')await platform.assertUnlocked(c,email,'transport_fee');
  if((await c.query('SELECT 1 FROM rf_session_closures WHERE user_email=$1 AND start_year>=$2',[email,year])).rowCount)throw fail('Reopen the last academic session before recording a legacy due.',409);
  const r=(await roster(c,email,year)).find(s=>s.id===studentId);
  if(!r||!eligible(r,year))throw fail('Student was not eligible for this previous session.',404);
  const carry=await require('./fee-session-close').previous(c,email,year);
  if(carry.get(studentId)?.[kind])throw fail('This fee already has a carried balance. Review the prior session before adding a legacy amount.',409);
  if(kind==='school'?r.schoolrecorded:r.transportrecorded||!r.transport)throw fail('This student already has historical records for this fee type, or transportation is unavailable. Review the existing balance instead.',409);
  await school.validateFeeAllocation(c,email,studentId,label(year));
  const table=kind==='school'?'fee_ledger_years':'transport_ledger_years';
  const saved=(await c.query(`INSERT INTO ${table}(user_email,student_id,academic_year,opening_balance,opening_balance_source) VALUES($1,$2,$3,$4,'manual') RETURNING academic_year,opening_balance`,[email,studentId,label(year),amount/100])).rows[0];
  await audit(req,{category:'fee',action:'created',entityType:'last_year_due',entityId:studentId,studentId,studentName:r.name,classSection:r.class,summary:'Verified previous-year '+kind+' opening due · '+label(year)+' · ₹'+amount/100,afterData:{kind,academicYear:label(year),openingBalance:amount/100}},c);
  return {year:saved};
 });
}
module.exports={install,project};
