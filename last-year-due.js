'use strict';
const academic=require('./academic-session'), calendar=require('./school-calendar'), accounts=require('./fee-accounts'), school=require('./school-data');
const fail=(message,status=400)=>Object.assign(Error(message),{status});
const label=y=>String(y)+'-'+(y+1);
const due=n=>Math.max(0,Number(n)||0)/100;
function project(data,people,closedBalances=null){
 const byId=new Map(people.map(s=>[s.id,s])),computed=new Map(data.students.map(s=>[s.id,s]));
 const sources=closedBalances?closedBalances.map(b=>({...byId.get(b.id),...computed.get(b.id),id:b.id,schoolBalance:b.school,transportBalance:data.schoolOnly?0:b.transport})):data.students;
 return sources.map(s=>({id:s.id,name:s.name||s.id,class:s.class||'Unclassified',father:s.father||'',admission:s.admission||'',schoolDue:due(s.schoolBalance),transportDue:due(s.transportBalance),archived:!byId.has(s.id),review:!!(s.review||s.unresolved||(byId.has(s.id)&&!admittedIn(byId.get(s.id),data.year)))})).filter(s=>s.schoolDue>0||s.transportDue>0);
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
function admittedIn(r,year){return (r.admission_year==null||Number(r.admission_year)<=year)&&(!r.admission_date||calendar.startYear(r.admission_date)<=year);}
function eligible(r,year){return !r.completed&&admittedIn(r,year);}
function install(route,register,audit,recordTransport){
 require('./former-due-accounts').install(route,audit);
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
  // Name-only former-student receipts represent actual cash, not an invented
  // liability or a student roster record. They remain a separate collection.
  const formerCollections=(await c.query(`SELECT id,name,amount,to_char(entry_date,'YYYY-MM-DD') AS date,entry_time AS time,mode,reference,notes,former_due_year AS "formerDueYear",former_due_account_id AS "formerDueAccountId",version
    FROM report_entries WHERE user_email=$1 AND former_due_year=$2 ORDER BY entry_date DESC,entry_time DESC,created_at DESC`,[email,label(year)])).rows;
  return {year,academicYear:label(year),closed:data.closed,schoolOnly:data.schoolOnly,students:rows,candidates,formerCollections,formerAccounts:await require('./former-due-accounts').list(c,email,label(year))};
 });
 // Print a named former-student receipt directly from its school-scoped
 // cash record. No fake student ID, calculated due or current fee allocation.
 route('get','fee-ledger/last-year-due/former-receipt/:id',async(c,email,b,req)=>{
  const id=String(req.params.id||'');if(!/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i.test(id))throw fail('Invalid receipt.');
  const r=(await c.query(`SELECT id,name,amount,version,class_name,mode,reference,notes,former_due_year,to_char(entry_date,'YYYY-MM-DD') AS date,entry_time AS time FROM report_entries WHERE user_email=$1 AND id=$2 AND former_due_year IS NOT NULL`,[email,id])).rows[0];
  if(!r)throw fail('Former-student receipt not found.',404);
  const profile=(await c.query('SELECT school_name,school_address,school_phone,school_contact_email,logo_img FROM user_settings WHERE email=$1',[email])).rows[0]||{};
  return {type:'former-due',state:'ACTIVE',assets:profile.logo_img?{logo:profile.logo_img}:{},versions:[{number:r.version||1,state:r.version>1?'CORRECTED':'ORIGINAL',logoKey:profile.logo_img?'logo':null,school:{name:profile.school_name,address:profile.school_address,phone:profile.school_phone,contact:profile.school_contact_email},student:{name:r.name,class:r.class_name},fields:{receipt_no:'LYD-'+String(r.id).toUpperCase(),academic_year:r.former_due_year,payment_date:r.date,payment_time:r.time,payment_mode:r.mode,transaction_id:r.reference,remarks:r.notes,amount:r.amount},receiver:'School office'}]};
 });
 // A View Report receipt settles the existing prior-session liability,
 // not a new opening balance or a second manual report entry. The route
 // wrapper holds the school advisory transaction lock for the fresh balance
 // check, canonical receipt write and duplicate-request protection.
 route('post','fee-ledger/last-year-due/payment',async(c,email,b,req)=>{
  const kind=b.kind,studentId=typeof b.studentId==='string'?b.studentId:'',requestId=b.requestId;
  if(!['school','transport'].includes(kind)||!studentId||studentId.length>256||studentId.includes('\0')||typeof requestId!=='string'||!/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i.test(requestId))throw fail('Choose a student, previous-year fee type and valid payment request.');
  await require('./platform-control').assertUnlocked(c,email,'accounting','regular_fee',...(kind==='transport'?['transport_fee']:[]));
  const monthly=require('./monthly-receipts'),key='last-year-due:'+requestId,prefix=monthly.batchPrefix(key);
  const input={academicYear:b.academicYear,paymentDate:b.paymentDate,paymentTime:b.paymentTime,amount:b.amount,paymentMode:b.paymentMode,transactionId:b.transactionId,remarks:b.remarks,requestId:key,billingMonth:'auto',...(kind==='school'?{paymentComponent:'regular',autoBulk:true}:{})};
  const values=school.normalizeFeePayment(input),total=accounts.cents(b.amount);
  if((await c.query(`SELECT 1 FROM rf_receipt_archive WHERE user_email=$1 AND kind IN ('school','transport') AND (request_key=$2 OR left(request_key,$3)=$4) LIMIT 1`,[email,key,prefix.length,prefix])).rowCount)
   throw fail('A receipt in this payment was cancelled or refunded. Check Payment History instead of resubmitting.',409);
  const prior=(await c.query(`SELECT 'school' AS kind,to_jsonb(p) AS receipt FROM fee_ledger_payments p WHERE user_email=$1 AND (request_key=$2 OR left(request_key,$3)=$4)
   UNION ALL SELECT 'transport' AS kind,to_jsonb(p) AS receipt FROM transport_ledger_payments p WHERE user_email=$1 AND (request_key=$2 OR left(request_key,$3)=$4)`,[email,key,prefix.length,prefix])).rows;
  if(prior.length){
   const receipts=prior.map(p=>p.receipt).sort((a,b)=>Number(a.id)-Number(b.id));
   if(prior.some(p=>p.kind!==kind)||receipts.some(r=>r.student_id!==studentId||r.academic_year!==values[0]||r.payment_date!==values[1]||r.payment_time!==values[2]||r.payment_mode!==values[4]||r.transaction_id!==values[5]||r.remarks!==values[6])||receipts.reduce((n,p)=>n+accounts.cents(p.amount),0)!==total)
    throw fail('This payment request was already saved with different details. Check Payment History.',409);
   return monthly.compact({payment:receipts[0],payments:receipts,skipped:true});
  }
  const year=academic.yearForDate()-1;
  if(input.academicYear!==label(year))throw fail('The previous academic session changed. Reopen Add Entry and select the correct student.',409);
  const data=await accounts.overview(c,email,{}, {query:{year}},register);
  if(data.closed)throw fail('This previous session was closed and its balance carried forward. Reopen that session before collecting it again.',409);
  const people=await roster(c,email,year),person=people.find(s=>s.id===studentId),row=project(data,people).find(s=>s.id===studentId);
  if(!person)throw fail('Student not found in this school.',404);
  await school.validateFeeAllocation(c,email,studentId,label(year));
  if(!row||row.archived||row.review)throw fail('No verified outstanding previous-year fee for this student. Review Last Year Due.',409);
  const outstanding=accounts.cents(kind==='school'?row.schoolDue:row.transportDue);
  if(total<=0||total>outstanding)throw fail('Only ₹'+outstanding/100+' remains due for this fee in '+label(year)+'. Refresh Last Year Due before collecting.',409);
  let result;
  if(kind==='school')result=await monthly.save(c,email,studentId,input,'school',p=>school.addPayment(c,email,studentId,p,false),async y=>(await require('./regular-late-fee').studentBalance(c,email,studentId,y,undefined,true))?.months.map(m=>({month:m.month,due:m.regular_due})));
  else result=await recordTransport(c,email,input,{...req,params:{studentId},query:{compact:'1'}});
  // A backdated receipt can reduce late fees that had accrued before today;
  // roll back rather than turn a supposed old-due settlement into an advance.
  const updated=(await accounts.overview(c,email,{}, {query:{year}},register)).students.find(s=>s.id===studentId);
  if(!updated||Number(kind==='school'?updated.schoolBalance:updated.transportBalance)<0)throw fail('This payment exceeds the recalculated prior-session balance for its actual payment date. Check Last Year Due and enter the correct amount.',409);
  return monthly.compact(result);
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
