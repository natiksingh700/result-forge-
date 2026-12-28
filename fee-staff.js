'use strict';
const school=require('./school-data'),academic=require('./academic-session'),calendar=require('./school-calendar');
const accounts=require('./fee-accounts');
const schema=`CREATE TABLE IF NOT EXISTS rf_fee_staff(user_email text NOT NULL,staff_id text NOT NULL,access_role text NOT NULL,rights text[] NOT NULL,PRIMARY KEY(user_email,staff_id));
CREATE OR REPLACE FUNCTION rf_remove_fee_access() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF TG_OP='DELETE' OR NEW.archived THEN DELETE FROM rf_fee_staff WHERE user_email=OLD.user_email AND staff_id=OLD.id; END IF;
 RETURN NULL;
END $$;
DROP TRIGGER IF EXISTS rf_remove_fee_access ON staff_attendance_people;
CREATE TRIGGER rf_remove_fee_access AFTER DELETE OR UPDATE OF archived ON staff_attendance_people FOR EACH ROW EXECUTE FUNCTION rf_remove_fee_access()`;
const presets={'Read-only Staff':['history'],'Fee Collector':['receive','history'],Accountant:['history','receive','edit','reverse','export']};
const fail=(message,status=403)=>Object.assign(Error(message),{status});
function validate(role,rights){
 if(!Object.hasOwn(presets,role)||!Array.isArray(rights)||rights.some(x=>!presets[role].includes(x)))throw fail('Invalid staff permissions.');
}
function install({admin,memberRoute,pool,platform,getMember}){
 const lock=async(c,email)=>{
  await c.query('SELECT pg_advisory_xact_lock(hashtext($1))',[email]);
  await platform.assertUnlocked(c,email,'regular_fee','staff_portal');
 };
 admin('get','/fee-staff',async email=>{
  await platform.assertUnlocked(pool,email,'regular_fee','staff_portal','staff_management');
  const rows=(await pool.query(`SELECT p.id,p.name,p.staff_code,g.access_role,g.rights FROM staff_attendance_people p JOIN portal_roll_numbers r ON r.user_email=p.user_email AND r.member_id=p.id AND r.role='staff' AND NOT r.login_disabled
   LEFT JOIN rf_fee_staff g ON g.user_email=p.user_email AND g.staff_id=p.id
   WHERE p.user_email=$1 AND NOT p.archived ORDER BY p.name`,[email])).rows;
  return {rows,presets};
 });
 admin('put','/fee-staff',async(email,req)=>school.transaction(pool,async c=>{
  await lock(c,email);await platform.assertUnlocked(c,email,'staff_management');
  const {id,role,rights}=req.body;
  const person=await getMember(c,email,'staff',id);
  if(!person)throw fail('Choose an active staff account.',400);
  if(role!=='None')validate(role,rights);
  const prior=(await c.query('DELETE FROM rf_fee_staff WHERE user_email=$1 AND staff_id=$2 RETURNING *',[email,id])).rows[0];
  if(role!=='None')await c.query('INSERT INTO rf_fee_staff VALUES($1,$2,$3,$4)',[email,id,role,rights]);
  await c.query("INSERT INTO audit_events(user_email,actor_email,category,action,entity_type,entity_id,summary,before_data,after_data) VALUES($1,$1,'fee','edited','fee_access',$2,$3,$4,$5)",[email,id,'School fee access for '+person.name+' changed to '+role,prior||null,{role,rights}]);
  return {success:true};
 }));
 const staff=async(i,fn)=>{
  if(i.role!=='staff'||i.user_email==='demo@school.com')throw fail('Staff fee access is unavailable.');
  const email=i.user_email;
  return school.transaction(pool,async c=>{
   await lock(c,email);
   const grant=(await c.query(`SELECT g.* FROM rf_fee_staff g JOIN portal_sessions s ON s.user_email=g.user_email AND s.member_id=g.staff_id AND s.role='staff'
    JOIN portal_roll_numbers r ON r.user_email=g.user_email AND r.member_id=g.staff_id AND r.role='staff' AND NOT r.login_disabled JOIN staff_attendance_people p ON p.user_email=g.user_email AND p.id=g.staff_id AND NOT p.archived
    WHERE g.user_email=$1 AND g.staff_id=$2 AND s.token_hash=$3 AND s.expires_at>now()`,[email,i.member_id,i.tokenHash])).rows[0];
   if(grant)validate(grant.access_role,grant.rights);
   return calendar.run(await calendar.read(c,email),()=>fn(c,email,grant));
  });
 };
 memberRoute('get','/fee-office',async i=>staff(i,async(c,email,g)=>({role:g?.access_role,rights:g?.rights||[]})));
 memberRoute('post','/fee-office',async(i,req)=>staff(i,async(c,email,g)=>{
  const {action,id,receipt,amount,reason,previous,mode,key}=req.body||{};
  if(!g||!g.rights.includes(action))throw fail('Your staff account does not have this permission.');
  const actor=i.member.name+' ('+i.member.staff_code+')',year=school.currentAcademicYear();
  const log=async(text,ref)=>c.query(`INSERT INTO audit_events(user_email,actor_email,category,action,entity_type,entity_id,student_id,summary)
    VALUES($1,$2,'fee',$3,'staff_fee',$4,$5,$6)`,[email,actor,action,ref,id||null,actor+' · '+text]);
  if(action==='history'||action==='export'){
   if(action==='export')await log('Exported school fee receipts for '+year,year);
   return {rows:(await c.query(`SELECT student_id,receipt_no,(request_key LIKE 'staff:%' AND payment_component='regular') AS correctable,payment_date::text AS date,payment_mode,amount,student_snapshot->>'name' AS name
   FROM fee_ledger_payments WHERE user_email=$1 AND left(academic_year,4)=$2 ORDER BY payment_date DESC,id DESC`,[email,year.slice(0,4)])).rows};
  }
  const student=(await c.query('SELECT s."studentName" AS name FROM students s JOIN student_session_profiles p ON p.student_id=s.id AND p.user_email=s.user_email WHERE s.user_email=$1 AND s.id=$2 AND NOT p.completed AND p.start_year=$3',[email,id,academic.yearForDate()])).rows[0];
  if(!student)throw fail('Enter a current student unique ID.',400);
  if(action==='receive'){
   if(!/^[a-f0-9-]{36}$/i.test(key||''))throw fail('Invalid request identifier.',400);
   const existing=(await c.query('SELECT student_id,amount,payment_mode,receipt_no FROM fee_ledger_payments WHERE user_email=$1 AND request_key=$2',[email,'staff:'+key])).rows[0];
   if(existing){
    if(existing.student_id!==id||existing.payment_mode!==mode||accounts.cents(amount)!==accounts.cents(existing.amount))throw fail('This request has already been used.',409);
    return {receipt:existing.receipt_no,name:student.name,amount:existing.amount};
   }
   const now=new Date();
   await c.query("SELECT set_config('app.fee_receiver',$1,true)",[actor]);
   const result=await school.addPayment(c,email,id,{academicYear:year,amount,paymentDate:now.toLocaleDateString('en-CA',{timeZone:'Asia/Kolkata'}),paymentTime:now.toLocaleTimeString('en-GB',{timeZone:'Asia/Kolkata',hour:'2-digit',minute:'2-digit',hourCycle:'h23'}),paymentMode:mode,requestId:'staff:'+key},false);
   if(!result.skipped)await log('Received ₹'+result.payment.amount+' for '+student.name+' · '+result.payment.receipt_no,result.payment.receipt_no);
   return {receipt:result.payment.receipt_no,name:student.name,amount:result.payment.amount};
  }
  const old=(await c.query("SELECT id,amount,request_key FROM fee_ledger_payments WHERE user_email=$1 AND student_id=$2 AND receipt_no=$3 AND left(academic_year,4)=$4 AND payment_component='regular' FOR UPDATE",[email,id,receipt,year.slice(0,4)])).rows[0];
  if(!old||!old.request_key?.startsWith('staff:')||accounts.cents(previous)!==accounts.cents(old.amount))throw fail('Select an unchanged staff-issued receipt.',409);
  if(typeof reason!=='string'||!reason.trim()||reason.length>300)throw fail('Enter a correction reason.',400);
  await c.query("SELECT set_config('app.fee_receiver',$1,true)",[actor]);
  if(action==='reverse')await accounts.reverse(c,email,id,old.id,'school',{reason});
  else if(action==='edit'&&school.money(amount)&&Number(amount)>0)await c.query('UPDATE fee_ledger_payments SET amount=$1 WHERE user_email=$2 AND id=$3',[amount,email,old.id]);
  else throw fail('Enter a valid correction amount.',400);
  await log((action==='edit'?'Changed ₹'+old.amount+' to ₹'+amount:'Cancelled ₹'+old.amount)+' · '+receipt+' · '+reason,receipt);
  return {success:true};
 }));
}
module.exports={schema,install,validate};
