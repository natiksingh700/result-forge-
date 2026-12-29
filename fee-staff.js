'use strict';
const crypto=require('node:crypto');
const school=require('./school-data'),academic=require('./academic-session'),calendar=require('./school-calendar');
const accounts=require('./fee-accounts'),late=require('./regular-late-fee'),platformAccess=require('./platform-access');
const schema=`CREATE TABLE IF NOT EXISTS rf_fee_staff(user_email text NOT NULL,staff_id text NOT NULL,access_role text NOT NULL,rights text[] NOT NULL,PRIMARY KEY(user_email,staff_id));
CREATE OR REPLACE FUNCTION rf_remove_fee_access() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF TG_OP='DELETE' OR NEW.archived THEN DELETE FROM rf_fee_staff WHERE user_email=OLD.user_email AND staff_id=OLD.id; END IF;
 RETURN NULL;
END $$;
DROP TRIGGER IF EXISTS rf_remove_fee_access ON staff_attendance_people;
CREATE TRIGGER rf_remove_fee_access AFTER DELETE OR UPDATE OF archived ON staff_attendance_people FOR EACH ROW EXECUTE FUNCTION rf_remove_fee_access()`;
// Do not expand existing grants silently. Additional permissions must be explicitly
// selected by the school administrator; existing stored rights retain their scope.
const defaults={'Read-only Staff':['history'],'Fee Collector':['receive','history'],Accountant:['history','receive','edit','reverse','export']};
const presets={'Read-only Staff':['history','transport_history'],'Fee Collector':['receive','history','transport_receive','transport_history'],
 Accountant:[...defaults.Accountant,'discount','opening','edit_any','reverse_any','transport_history','transport_receive','transport_edit','transport_reverse','transport_export','transport_discount','transport_opening','transport_edit_any','transport_reverse_any','route_fee']};
const labels={history:'View school fee history',receive:'Receive school fees',edit:'Correct staff-issued school receipts',reverse:'Cancel staff-issued school receipts',export:'Export school fee history',
 discount:'Change school fee discounts',opening:'Change school opening balances',edit_any:'Correct any regular school receipt',reverse_any:'Cancel any regular school receipt',
 transport_history:'View transport fee history',transport_receive:'Receive transport fees',transport_edit:'Correct staff-issued transport receipts',transport_reverse:'Cancel staff-issued transport receipts',transport_export:'Export transport fee history',
 transport_discount:'Change transport discounts',transport_opening:'Change transport opening balances',transport_edit_any:'Correct any transport receipt',transport_reverse_any:'Cancel any transport receipt',route_fee:'Change transport route rates'};
const feature=right=>right.startsWith('transport_')||right==='route_fee'?'transport_fee':'regular_fee';
const fail=(message,status=403)=>Object.assign(Error(message),{status});
function validate(role,rights){
 if(!Object.hasOwn(presets,role)||!Array.isArray(rights)||rights.some(x=>!presets[role].includes(x))||new Set(rights).size!==rights.length)throw fail('Invalid staff permissions.');
}
const modes=['Cash','UPI','PhonePe','Google Pay','Paytm','Cheque','Bank Transfer','Card','Other'];
const amountOf=(amount,positive=false)=>{if(!school.money(amount)||Number(amount)>9999999999.99||positive&&Number(amount)<=0)throw fail('Enter a valid '+(positive?'positive':'non-negative')+' amount.',400);return Number(amount);};
const isTransportRight=action=>feature(action)==='transport_fee';
const receiptTable=transport=>transport?'transport_ledger_payments':'fee_ledger_payments';
const snapshotKey=(i,key)=>'staff:'+crypto.createHash('sha256').update(i.member_id).digest('hex').slice(0,20)+':'+key;
const hash=value=>crypto.createHash('sha256').update(JSON.stringify(value)).digest('hex');
const cleanReason=value=>{const s=typeof value==='string'?value.trim():'';if(!s||s.length>300)throw fail('Enter a reason of up to 300 characters.',400);return s;};
function auditFor(actor,email,c){
 return async (_req,event,db=c)=>db.query(`INSERT INTO audit_events(user_email,actor_email,category,action,entity_type,entity_id,student_id,student_name,class_section,summary,before_data,after_data)
  VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)`,[email,actor,event.category||'fee',event.action||'edited',event.entityType||'staff_fee',
  event.entityId==null?null:String(event.entityId),event.studentId||null,event.studentName||null,event.classSection||null,
  actor+' · '+event.summary,event.beforeData??null,event.afterData??null]);
}
// Use the SAME underlying transport operations as the school administrator.
// The adapter is internal, invokes only exact allowlisted handlers and cannot
// authenticate an arbitrary route or grant staff access to admin middleware.
function transportOps(actor,email,c){
 const routes={};
 require('./transport-data').install((method,path,handler)=>{routes[method+' '+path]=handler;},auditFor(actor,email,c));
 return (method,path,body,params={})=>routes[method+' '+path](c,email,body,{user:{email},query:{compact:'1'},params});
}
async function regularLiability(c,email,action,id,year,body,actor,audit){
 const start=Number(year.slice(0,4)),amount=amountOf(body.amount),why=cleanReason(body.reason),annual=calendar.annual(start),month=annual?calendar.months(start)[0].slice(5):String(body.month||'');
 const balance=await late.studentBalance(c,email,id,start,undefined,true), y=(await c.query('SELECT academic_year,opening_balance,opening_balance_source FROM fee_ledger_years WHERE user_email=$1 AND student_id=$2 AND left(academic_year,4)=$3',[email,id,String(start)])).rows[0];
 const current=balance.eligibleCents/100;
 const person=(await c.query('SELECT "studentName","classSection" FROM students WHERE user_email=$1 AND id=$2',[email,id])).rows[0];
 if(action==='opening'){
  await school.validateFeeAllocation(c,email,id,year);
  const explicit=(await c.query('SELECT COALESCE(sum(amount),0) AS amount FROM fee_ledger_month_discounts WHERE user_email=$1 AND student_id=$2 AND left(academic_year,4)=$3',[email,id,String(start)])).rows[0];
  if(accounts.cents(explicit.amount)>accounts.cents(amount))throw fail('Opening balance cannot be below existing discounts.',400);
  const label=y?.academic_year||await school.ensureAcademicYear(c,email,id,year);
  await c.query("UPDATE fee_ledger_years SET opening_balance=$1,opening_balance_source='manual' WHERE user_email=$2 AND student_id=$3 AND academic_year=$4",[amount,email,id,label]);
  await audit(null,{entityType:'opening_balance',entityId:label,studentId:id,studentName:person.studentName,classSection:person.classSection,summary:'School opening balance changed from ₹'+current+' to ₹'+amount+' · '+why,beforeData:{amount:current,source:y?.opening_balance_source||'automatic'},afterData:{amount,reason:why}});
  return {before:current,amount,student:person.studentName,discount:explicit.amount};
 }
 if(!/^(0[1-9]|1[0-2])$/.test(month))throw fail('Choose a valid month.',400);
 await school.validateFeeAllocation(c,email,id,year,annual?null:month);
 const label=y?.academic_year||await school.ensureAcademicYear(c,email,id,year),prior=(await c.query('SELECT amount FROM fee_ledger_month_discounts WHERE user_email=$1 AND student_id=$2 AND academic_year=$3 AND month=$4',[email,id,label,month])).rows[0];
 const other=(await c.query('SELECT COALESCE(sum(amount),0) AS total FROM fee_ledger_month_discounts WHERE user_email=$1 AND student_id=$2 AND academic_year=$3 AND month<>$4',[email,id,label,month])).rows[0];
 if(accounts.cents(amount)+accounts.cents(other.total)>balance.eligibleCents)throw fail('Discounts cannot exceed the school opening balance.',400);
 const approval=accounts.approval(body,actor);
 await c.query(`INSERT INTO fee_ledger_month_discounts(user_email,student_id,academic_year,month,amount,approval) VALUES($1,$2,$3,$4,$5,$6)
  ON CONFLICT(user_email,student_id,academic_year,month) DO UPDATE SET amount=excluded.amount,approval=excluded.approval,updated_at=NOW()`,[email,id,label,month,amount,approval]);
 await audit(null,{entityType:'monthly_discount',entityId:label+'-'+month,studentId:id,studentName:person.studentName,classSection:person.classSection,summary:'School fee discount changed from ₹'+Number(prior?.amount||0)+' to ₹'+amount+' · '+why,beforeData:{amount:Number(prior?.amount||0)},afterData:{amount,approval}});
 return {before:Number(prior?.amount||0),amount,student:person.studentName,month,openingBalance:current,otherDiscount:other.total};
}
async function history(c,email,kind,start){
 const transport=kind==='transport',table=receiptTable(transport),key=transport?'transport':'school',component=transport?'true':"payment_component='regular'";
 return (await c.query(`SELECT student_id,receipt_no,request_key LIKE 'staff:%' AND (${component}) AS correctable,(${component}) AS regular,payment_date::text AS date,payment_mode,amount,student_snapshot->>'name' AS name,student_snapshot->>'class' AS class,student_snapshot->>'receiver' AS receiver,'ACTIVE' AS state,NULL::text AS reason
 FROM ${table} WHERE user_email=$1 AND left(academic_year,4)=$2
 UNION ALL SELECT student_id,receipt_no,false,false,original->>'payment_date',original->>'payment_mode',(original->>'amount')::numeric,original->'student_snapshot'->>'name',original->'student_snapshot'->>'class',original->'student_snapshot'->>'receiver',state,reason
 FROM rf_receipt_archive WHERE user_email=$1 AND left(academic_year,4)=$2 AND kind=$3
 ORDER BY date DESC,receipt_no`,[email,String(start),key])).rows;
}
function install({admin,memberRoute,pool,platform,getMember}){
 const schoolLock=async(c,email)=>{
  await c.query('SELECT pg_advisory_xact_lock(hashtext($1))',[email]);
  await platform.assertUnlocked(c,email,'staff_portal');
 };
 admin('get','/fee-staff',async email=>{
  await platform.assertUnlocked(pool,email,'staff_portal','staff_management');
  const rows=(await pool.query(`SELECT p.id,p.name,p.staff_code,g.access_role,g.rights FROM staff_attendance_people p JOIN portal_roll_numbers r ON r.user_email=p.user_email AND r.member_id=p.id AND r.role='staff' AND NOT r.login_disabled
   JOIN portal_credentials cr ON cr.user_email=p.user_email AND cr.member_id=p.id AND cr.role='staff'
   LEFT JOIN rf_fee_staff g ON g.user_email=p.user_email AND g.staff_id=p.id
   WHERE p.user_email=$1 AND NOT p.archived ORDER BY p.name`,[email])).rows;
  return {rows,presets,defaults,labels};
 });
 admin('put','/fee-staff',async(email,req)=>school.transaction(pool,async c=>{
  await schoolLock(c,email);await platformAccess.assertAdminSession(c,email,req.user.sid);await platform.assertUnlocked(c,email,'staff_management');
  const {id,role,rights}=req.body||{};
  if(typeof id!=='string'||!id||!Array.isArray(rights)||(role==='None'&&rights.length))throw fail('Choose a valid staff account and permissions.',400);
  const person=await getMember(c,email,'staff',id);
  if(!person||!(await c.query(`SELECT 1 FROM portal_roll_numbers r JOIN portal_credentials cr USING(user_email,role,member_id)
     WHERE r.user_email=$1 AND r.member_id=$2 AND r.role='staff' AND NOT r.login_disabled`,[email,id])).rowCount)throw fail('Choose an active staff account.',400);
  if(role!=='None')validate(role,rights);
  const prior=(await c.query('DELETE FROM rf_fee_staff WHERE user_email=$1 AND staff_id=$2 RETURNING *',[email,id])).rows[0];
  if(role!=='None')await c.query('INSERT INTO rf_fee_staff VALUES($1,$2,$3,$4)',[email,id,role,rights]);
  await c.query("INSERT INTO audit_events(user_email,actor_email,category,action,entity_type,entity_id,summary,before_data,after_data) VALUES($1,$1,'fee','edited','fee_access',$2,$3,$4,$5)",[email,id,'School fee access for '+person.name+' changed to '+role,prior||null,{role,rights}]);
  return {success:true};
 }));
 const staff=async(i,fn)=>{
  if(i.role!=='staff'||i.user_email==='demo@school.com')throw fail('Staff fee access is unavailable.');
  const email=i.user_email;
  try{return await school.transaction(pool,async c=>{
   await schoolLock(c,email);
   const session=(await c.query(`SELECT p.name,p.staff_code,g.access_role,g.rights
    FROM portal_sessions s JOIN portal_credentials cr USING(user_email,role,member_id)
    JOIN portal_roll_numbers r USING(user_email,role,member_id)
    JOIN staff_attendance_people p ON p.user_email=s.user_email AND p.id=s.member_id AND NOT p.archived
    LEFT JOIN rf_fee_staff g ON g.user_email=s.user_email AND g.staff_id=s.member_id
    WHERE s.user_email=$1 AND s.member_id=$2 AND s.role='staff' AND s.token_hash=$3 AND s.expires_at>now() AND NOT r.login_disabled AND NOT cr.must_change`,[email,i.member_id,i.tokenHash])).rows[0];
   if(!session)throw fail('Staff session is no longer active.',403);
   await platformAccess.assertActive(c,email);
   if(session.access_role)validate(session.access_role,session.rights);
   const locked=new Set((await c.query("SELECT feature FROM rf_school_feature_locks WHERE user_email=$1 AND feature IN ('regular_fee','transport_fee')",[email])).rows.map(x=>x.feature));
   const grant={role:session.access_role,rights:(session.rights||[]).filter(x=>!locked.has(feature(x)))};
   const actor=session.name+' ('+session.staff_code+')';
   return calendar.runFor(c,email,()=>fn(c,email,grant,actor));
  });}catch(e){if(e.code==='P0001'&&e.message.includes('closed fee session'))throw fail('Reopen the closed fee session before making changes.',409);throw e;}
 };
 memberRoute('get','/fee-office',async i=>staff(i,async(c,email,g)=>{
  const rosterNeeded=g.rights.some(x=>['receive','opening','discount','transport_receive','transport_opening','transport_discount','route_fee'].includes(x));
  const rows=rosterNeeded?(await c.query(`SELECT s.id,s."studentName" AS name,s."classSection" AS class,s."resultData",s.address
   FROM students s JOIN student_session_profiles p ON p.user_email=s.user_email AND p.student_id=s.id
   WHERE s.user_email=$1 AND NOT p.completed AND p.start_year=$2 ORDER BY s."classSection",s."studentName"`,[email,academic.yearForDate()])).rows:[];
  const hasTransport=g.rights.some(isTransportRight),activeTransport=r=>JSON.parse(r.resultData||'{}').usesTransport===true;
  const students=rows.map(({id,name,class:cls,...r})=>({id,name,class:cls,transport:hasTransport&&activeTransport(r)}));
  const rates=g.rights.includes('route_fee')?(await c.query('SELECT route_key,route_name,basis,rate,months,auto_opening FROM transport_route_rates WHERE user_email=$1 AND start_year=$2',[email,academic.yearForDate()])).rows:[];
  const routeKey=require('./transport-data').routeKey,routes=g.rights.includes('route_fee')?[...new Map(rows.filter(r=>activeTransport(r)&&routeKey(r.address)).map(r=>[routeKey(r.address),rates.find(x=>x.route_key===routeKey(r.address))||{route_key:routeKey(r.address),route_name:r.address}])).values()]:[];
  return {role:g.role,rights:g.rights,labels,academicYear:school.currentAcademicYear(),regularFeeMode:calendar.feeMode(academic.yearForDate()),transportFeeMode:calendar.feeMode(academic.yearForDate(),calendar.feeModes(),'transport'),months:calendar.months(academic.yearForDate()),students,routes};
 }));
 memberRoute('get','/fee-office/receipt',async(i,req)=>staff(i,async(c,email,g)=>{
  const type=req.query.type;
  if(!['school','transport'].includes(type)||!g.rights.includes(type==='school'?'history':'transport_history'))throw fail('Your staff account does not have permission to read this receipt.');
  const value=String(req.query.receipt||'');
  if(!value||value.length>160)throw fail('Choose a valid receipt.',400);
  // Staff history covers the current session only, including cancelled receipts.
  const table=receiptTable(type==='transport'),start=String(academic.yearForDate());
  const owned=(await c.query(`SELECT 1 FROM ${table} WHERE user_email=$1 AND receipt_no=$2 AND left(academic_year,4)=$3
   UNION ALL SELECT 1 FROM rf_receipt_archive WHERE user_email=$1 AND receipt_no=$2 AND left(academic_year,4)=$3 AND kind=$4 LIMIT 1`,[email,value,start,type])).rowCount;
  if(!owned)throw fail('Receipt not found in this school session.',404);
  return require('./receipt-versions').get(c,email,type,null,value);
 }));
 memberRoute('post','/fee-office',async(i,req)=>staff(i,async(c,email,g,actor)=>{
  const body=req.body||{}, {action,id,receipt,amount,reason,previous,previousMode,mode,key}=body;
  if(!g.rights.includes(action))throw fail('Your staff account does not have this permission.');
  const transport=isTransportRight(action),table=receiptTable(transport),kind=transport?'transport':'school',operation=action.replace(/^transport_/,'');
  const year=school.currentAcademicYear(),start=academic.yearForDate(),audit=auditFor(actor,email,c),ops=transportOps(actor,email,c);
  await c.query("SELECT set_config('app.fee_receiver',$1,true)",[actor]);
  const log=async(event)=>audit(null,{...event,studentId:event.studentId??id,entityType:event.entityType||'staff_fee'});
  if(operation==='history'||operation==='export'){
   if(operation==='export')await log({action:'exported',entityId:year,summary:'Exported '+kind+' fee receipts for '+year});
   return {rows:await history(c,email,kind,start)};
  }
  await academic.ensure(c,email);
  const routeAction=action==='route_fee';
  const student=routeAction?null:(await c.query('SELECT s."studentName" AS name,s."classSection" AS class,s."resultData",s.address FROM students s JOIN student_session_profiles p ON p.student_id=s.id AND p.user_email=s.user_email WHERE s.user_email=$1 AND s.id=$2 AND NOT p.completed AND p.start_year=$3',[email,id,start])).rows[0];
  if(!routeAction&&!student)throw fail('Enter a current student unique ID.',400);
  if(transport&&!routeAction&&['receive','opening','discount'].includes(operation)&&!JSON.parse(student.resultData||'{}').usesTransport)throw fail('This student does not currently use transport.',400);
  const subject=student?{studentName:student.name,classSection:student.class,studentId:id}:{};
  if(operation==='receive'){
   amountOf(amount,true);
   if(!/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i.test(key||'')||!modes.includes(mode))throw fail('Invalid payment request or payment mode.',400);
   const component=body.component||'regular';
   if(transport&&component!=='regular'||!['regular','late_fee'].includes(component))throw fail('Select the correct fee category.',400);
   const requestId=snapshotKey(i,key),retryKeys=[requestId,'staff:'+key],monthly=require('./monthly-receipts'),prefix=monthly.batchPrefix(requestId,true);
   if((await c.query('SELECT 1 FROM rf_receipt_archive WHERE user_email=$1 AND (request_key=ANY($2::text[]) OR left(request_key,$3)=$4) LIMIT 1',[email,retryKeys,prefix.length,prefix])).rowCount)throw fail('This payment request belongs to a cancelled receipt. Review history.',409);
   const all=(await c.query(`SELECT student_id,amount,payment_mode,receipt_no,payment_component,request_key,'school' AS kind,id FROM fee_ledger_payments WHERE user_email=$1 AND (request_key=ANY($2::text[]) OR left(request_key,$3)=$4)
    UNION ALL SELECT student_id,amount,payment_mode,receipt_no,'regular',request_key,'transport',id FROM transport_ledger_payments WHERE user_email=$1 AND request_key=ANY($2::text[]) ORDER BY id`,[email,retryKeys,prefix.length,prefix])).rows;
   if(all.length){
    const old=all[0],group=all.every(p=>p.request_key?.startsWith(prefix)),total=all.reduce((n,p)=>n+accounts.cents(p.amount),0);
    if(all.some(p=>p.kind!==kind||p.student_id!==id||p.payment_mode!==mode)||total!==accounts.cents(amount)||group&&(kind!=='school'||component!=='regular')||!group&&(all.length!==1||old.payment_component!==component))throw fail('This request has already been used.',409);
    return {receipt:old.receipt_no,name:student.name,amount:total/100,receipts:all.map(p=>p.receipt_no)};
   }
   const now=new Date(),payment={academicYear:year,amount,paymentDate:school.todayInIndia(now),paymentTime:now.toLocaleTimeString('en-GB',{timeZone:'Asia/Kolkata',hour:'2-digit',minute:'2-digit',hourCycle:'h23'}),paymentMode:mode,requestId,paymentComponent:component};
   const result=transport?await ops('post','transport-ledger/:studentId/payments',payment,{studentId:id}):component==='regular'?await monthly.save(c,email,id,{...payment,billingMonth:'auto'},'school',b=>school.addPayment(c,email,id,b,false),async y=>(await late.studentBalance(c,email,id,y,undefined,true))?.months.map(m=>({month:m.month,due:m.regular_due})),{staff:true}):await school.addPayment(c,email,id,payment,false);
   const receipts=result.payments||[result.payment];
   if(!result.skipped&&!transport)for(const p of receipts)await log({...subject,action:'added',entityId:p.receipt_no,summary:'Received ₹'+p.amount+' for '+student.name+' · '+p.receipt_no,afterData:{receipt_no:p.receipt_no,amount:p.amount,payment_mode:mode,academic_year:year}});
   return {receipt:result.payment.receipt_no,name:student.name,amount:receipts.reduce((n,p)=>n+accounts.cents(p.amount),0)/100,receipts:receipts.map(p=>p.receipt_no)};
  }
  if(['discount','opening','route_fee'].includes(operation)){
   const why=cleanReason(reason);
   if(!body.preview&&typeof body.confirm!=='string')throw fail('Preview the change before saving.',409);
   // Execute the exact canonical operation in a savepoint, then roll it back.
   // Compare a stable before/after revision under the school lock on confirmation.
   const revisionData=async()=>{
    if(routeAction){
     const route=require('./transport-data').routeKey(body.routeKey);
     return {rates:(await c.query('SELECT * FROM transport_route_rates WHERE user_email=$1 AND route_key=$2 AND start_year=$3',[email,route,start])).rows,
      pupils:(await c.query(`SELECT s.id,s.address,p.admission_date::text,p.completed,s."resultData"::jsonb->'usesTransport' AS enabled,y.opening_balance,y.opening_balance_source,y.billing_months
       FROM students s JOIN student_session_profiles p ON p.user_email=s.user_email AND p.student_id=s.id LEFT JOIN transport_ledger_years y ON y.user_email=s.user_email AND y.student_id=s.id AND left(y.academic_year,4)=$2
       WHERE s.user_email=$1 AND lower(regexp_replace(btrim(s.address),'\\s+',' ','g'))=$3 ORDER BY s.id`,[email,String(start),route])).rows};
    }
    const prefix=transport?'transport':'fee';
    const opening=transport?(await require('./transport-data').studentMonthlyBalances(c,email,id)).find(y=>Number(y.academic_year.slice(0,4))===start)?.opening_balance:(await late.studentBalance(c,email,id,start,undefined,true)).eligibleCents/100;
    return {student,opening,year:(await c.query(`SELECT * FROM ${prefix}_ledger_years WHERE user_email=$1 AND student_id=$2 AND left(academic_year,4)=$3`,[email,id,String(start)])).rows,
     discounts:(await c.query(`SELECT month,amount FROM ${prefix}_ledger_month_discounts WHERE user_email=$1 AND student_id=$2 AND left(academic_year,4)=$3 ORDER BY month`,[email,id,String(start)])).rows};
   };
   const input={action,id,amount,month:body.month,category:body.category,reason:why,routeKey:body.routeKey,basis:body.basis,months:body.months,autoOpening:body.autoOpening,chargeableMonths:body.chargeableMonths};
   const before=await revisionData();
   if(transport&&!routeAction&&operation==='opening'&&before.discounts.reduce((n,r)=>n+accounts.cents(r.amount),0)>accounts.cents(amountOf(amount)))throw fail('Opening balance cannot be below existing discounts.',400);
   if(body.preview===true)await c.query('SAVEPOINT staff_fee_preview');
   try{
    const apply=async()=>{
     if(routeAction)return ops('put','transport-ledger/route-fee',{routeKey:body.routeKey,year:start,basis:body.basis,rate:amountOf(amount),months:body.months,autoOpening:body.autoOpening});
     if(!transport)return regularLiability(c,email,operation,id,year,body,actor,audit);
     if(operation==='discount')return ops('put','transport-ledger/:studentId/discounts/:academicYear/:month',{amount:amountOf(amount),reason:why,category:body.category},{studentId:id,academicYear:year,month:body.month});
     return ops('patch','transport-ledger/:studentId/years/:academicYear',{openingBalance:amountOf(amount),chargeableMonths:body.chargeableMonths},{studentId:id,academicYear:year});
    };
    // On confirmation compare the live before state prior to any writes.
    const revision=hash([email,i.member_id,year,input,before]);
    if(body.preview!==true&&body.confirm!==revision)throw fail('Fee settings changed. Preview the change again.',409);
    const result=await apply();
    const after=await revisionData();
    if(transport&&!routeAction&&operation==='discount'){
     const approval=accounts.approval(body,actor);
     await c.query('UPDATE transport_ledger_month_discounts SET approval=$1 WHERE user_email=$2 AND student_id=$3 AND academic_year=$4 AND month=$5',[approval,email,id,result.discount.academic_year,body.month]);
    }
    if(transport)await log({...subject,action:'edited',entityId:routeAction?body.routeKey:year,summary:labels[action]+' · '+why,beforeData:{opening:before.year?.[0]?.opening_balance,amount:before.discounts?.find(x=>x.month===body.month)?.amount},afterData:{amount,reason:why}});
    const preview=routeAction?{route:result.rate.route_name,oldRate:before.rates[0]?.rate??null,newRate:result.rate.rate,currency:'INR',basis:result.rate.basis,months:result.rate.months,updatedStudents:after.pupils.filter(p=>p.enabled&&!p.completed).length}:
     {student:student.name,oldAmount:transport?(operation==='opening'?before.opening??null:before.discounts.find(x=>x.month===body.month)?.amount??0):result.before,newAmount:amount,month:body.month||null};
    if(body.preview===true){await c.query('ROLLBACK TO SAVEPOINT staff_fee_preview');await c.query('RELEASE SAVEPOINT staff_fee_preview');return {preview,revision};}
    return {success:true,preview};
   }catch(e){if(body.preview===true)await c.query('ROLLBACK TO SAVEPOINT staff_fee_preview');throw e;}
  }
  if(!['edit','reverse','edit_any','reverse_any'].includes(operation))throw fail('Unsupported fee action.',400);
  const reverse=operation.startsWith('reverse'),any=operation.endsWith('_any'),where=transport?'':" AND payment_component='regular'";
  const old=(await c.query(`SELECT id,amount,payment_mode,request_key,manual_allocations FROM ${table} WHERE user_email=$1 AND student_id=$2 AND receipt_no=$3 AND left(academic_year,4)=$4${where} FOR UPDATE`,[email,id,receipt,String(start)])).rows[0];
  if(!old||!any&&!old.request_key?.startsWith('staff:')||accounts.cents(previous)!==accounts.cents(old.amount)||previousMode!==undefined&&previousMode!==old.payment_mode)throw fail('Select an unchanged '+(any?'':'staff-issued ')+'regular receipt.',409);
  const why=cleanReason(reason);
  await c.query("SELECT set_config('app.rf_receipt_reason',$1,true)",[why]);
  if(reverse)await accounts.reverse(c,email,id,old.id,kind,{reason:why});
  else{
   amountOf(amount,true);
   if(old.manual_allocations&&accounts.cents(amount)!==accounts.cents(old.amount))throw fail('Ask the administrator to reverse and re-record the original payment after moving allocations.',409);
   const prefix=require('./monthly-receipts').groupPrefix(old.request_key);
   if(prefix&&(await c.query(`SELECT (SELECT count(*) FROM ${table} WHERE user_email=$1 AND student_id=$2 AND left(request_key,$3)=$4)+(SELECT count(*) FROM rf_receipt_archive WHERE user_email=$1 AND student_id=$2 AND kind=$5 AND left(request_key,$3)=$4) AS n`,[email,id,prefix.length,prefix,kind])).rows[0].n>1&&accounts.cents(amount)!==accounts.cents(old.amount))throw fail('This is a split transaction. Ask the administrator to review the original payment before correcting its amount.',409);
   const nextMode=mode??old.payment_mode;if(!modes.includes(nextMode))throw fail('Select a valid payment mode.',400);
   await c.query(`UPDATE ${table} SET amount=$1,payment_mode=$2 WHERE user_email=$3 AND student_id=$4 AND id=$5`,[amount,nextMode,email,id,old.id]);
  }
  await log({...subject,action:reverse?'deleted':'edited',entityType:'staff_payment',entityId:receipt,summary:(reverse?'Cancelled ₹'+old.amount:'Changed ₹'+old.amount+' to ₹'+amount)+' · '+receipt+' · '+why,beforeData:{amount:old.amount,payment_mode:old.payment_mode},afterData:reverse?{state:'CANCELLED',reason:why}:{amount,payment_mode:mode??old.payment_mode,reason:why}});
  return {success:true};
 }));
}
module.exports={schema,install,validate,defaults,presets};
