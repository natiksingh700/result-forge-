'use strict';
const school=require('./school-data'),academic=require('./academic-session'),calendar=require('./school-calendar');
const uuid=/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i;
const fail=(message,status=400)=>Object.assign(Error(message),{status});
const cents=v=>Math.round(Number(v||0)*100);
const label=y=>academic.yearLabel(y);
const schema=`
CREATE TABLE IF NOT EXISTS former_due_accounts(
 user_email TEXT NOT NULL,id UUID NOT NULL,academic_year TEXT NOT NULL,name TEXT NOT NULL,total NUMERIC(12,2) NOT NULL CHECK(total>0),
 created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),PRIMARY KEY(user_email,id)
);
ALTER TABLE report_entries ADD COLUMN IF NOT EXISTS former_due_account_id UUID;
CREATE INDEX IF NOT EXISTS report_former_due_account ON report_entries(user_email,former_due_account_id) WHERE former_due_account_id IS NOT NULL;
`;
const columns=`id,name,academic_year AS "academicYear",total,created_at`;
async function list(c,email,year=null){
 const rows=(await c.query(`SELECT a.id,a.name,a.academic_year AS "academicYear",a.total,COALESCE(sum(r.amount),0) AS paid,
  a.total-COALESCE(sum(r.amount),0) AS remaining,a.created_at
  FROM former_due_accounts a LEFT JOIN report_entries r ON r.user_email=a.user_email AND r.former_due_account_id=a.id
  WHERE a.user_email=$1 AND ($2::text IS NULL OR a.academic_year=$2)
  GROUP BY a.user_email,a.id ORDER BY a.name,a.created_at,a.id`,[email,year])).rows;
 return rows;
}
async function account(c,email,id){
 if(typeof id!=='string'||!uuid.test(id))throw fail('Choose a valid former student account.');
 const row=(await c.query(`SELECT ${columns} FROM former_due_accounts WHERE user_email=$1 AND id=$2 FOR UPDATE`,[email,id])).rows[0];
 if(!row)throw fail('Former student account not found in this school.',404);
 return row;
}
async function paid(c,email,id,exclude=null){
 return cents((await c.query('SELECT COALESCE(sum(amount),0) AS paid FROM report_entries WHERE user_email=$1 AND former_due_account_id=$2 AND ($3::uuid IS NULL OR id<>$3)',[email,id,exclude])).rows[0].paid);
}
async function cap(c,email,id,amount,exclude){
 const a=await account(c,email,id),received=await paid(c,email,id,exclude);
 if(cents(amount)+received>cents(a.total))throw fail('Only ₹'+Math.max(0,cents(a.total)-received)/100+' remains due. Refresh Last Year Due before saving.',409);
 return a;
}
function amountOK(v,zero=false){return school.money(v)&&Number(v)>=(zero?0:0.01);}
const modes=['Cash','UPI','PhonePe','Google Pay','Paytm','Bank Transfer','Cheque','Card','Other'];
function short(v,max){if(v==null)return '';if(typeof v!=='string'||v.length>max||v.includes('\0'))throw fail('Check the name, reference and remarks.');return v.trim();}
async function unlocked(c,email){await require('./platform-control').assertUnlocked(c,email,'accounting','regular_fee');}
function install(route,audit){
 route('get','fee-ledger/last-year-due/former-accounts',async(c,email)=>({academicYear:label(academic.yearForDate()-1),accounts:await list(c,email,label(academic.yearForDate()-1))}));
 // Create an opening balance and (optionally) the first cash payment atomically,
 // or record another payment against the exact chosen former student account.
 route('post','fee-ledger/last-year-due/former-account',async(c,email,b,req)=>{
  await unlocked(c,email);
  const id=b.requestId,existingId=b.accountId||null,legacyId=b.legacyPaymentId||null,year=label(academic.yearForDate()-1),name=school.tidy(short(b.name,160));
  if(b.academicYear!==year||typeof id!=='string'||!uuid.test(id)||!amountOK(b.amount,true)||(!existingId&&(!name||!amountOK(b.total))))throw fail('Enter a name, valid total old fee and amount received.');
  const cash=cents(b.amount),reference=short(b.reference,120),notes=short(b.notes,500);
  if(cash>0&&(!school.dateOK(b.date)||b.date<calendar.startDate(Number(year.slice(0,4)))||!/^([01]\d|2[0-3]):[0-5]\d$/.test(b.time||'')||!modes.includes(b.mode)))throw fail('Enter a valid actual payment date, time and mode.');
  if(cash>0)require('./payment-datetime').assertActualPaymentTime(b.date,b.time);
  const priorRow=(await c.query("SELECT id,former_due_account_id,former_due_year,name,amount,to_char(entry_date,'YYYY-MM-DD') AS date,entry_time AS time,mode,reference,notes FROM report_entries WHERE user_email=$1 AND id=$2",[email,id])).rows[0];
  if(priorRow){
    if(String(priorRow.former_due_account_id)!==String(existingId||id)||cents(priorRow.amount)!==cash||priorRow.date!==b.date||priorRow.time!==b.time||priorRow.mode!==b.mode||priorRow.reference!==reference||priorRow.notes!==notes)throw fail('This payment request was already saved with different details. Refresh the report.',409);
    return {success:true,account:await account(c,email,priorRow.former_due_account_id),skipped:true};
  }
  if((await c.query("SELECT 1 FROM audit_events WHERE user_email=$1 AND entity_type='report_entry' AND entity_id=$2 AND action='deleted' LIMIT 1",[email,id])).rowCount)throw fail('This payment was deleted. Create a new entry only for an actual payment.',409);
  let a;
  if(existingId){
    if(legacyId||cash<=0)throw fail('Enter a positive payment for the selected former student.');
    a=await account(c,email,existingId);
    if(a.academicYear!==year)throw fail('Choose an account from the previous academic session.',409);
  }else{
    const retry=(await c.query(`SELECT ${columns} FROM former_due_accounts WHERE user_email=$1 AND id=$2 FOR UPDATE`,[email,id])).rows[0];
    if(retry){
      if(retry.name!==name||retry.academicYear!==year||cents(retry.total)!==cents(b.total)||cash!==0)throw fail('This former student entry was already saved. Refresh Last Year Due.',409);
      return {success:true,account:retry,skipped:true};
    }
    if(legacyId&&cash>0)throw fail('Set the total for the existing collection first. Do not record that cash again.');
    if(legacyId){
      if(typeof legacyId!=='string'||!uuid.test(legacyId))throw fail('Select the saved former-student payment.');
      const legacy=(await c.query('SELECT name,amount,former_due_year,former_due_account_id FROM report_entries WHERE user_email=$1 AND id=$2 FOR UPDATE',[email,legacyId])).rows[0];
      if(!legacy||legacy.former_due_year!==year||legacy.former_due_account_id||legacy.name!==name||cents(legacy.amount)>cents(b.total))throw fail('Existing payment changed, has already been linked or exceeds this total.',409);
    }else if((await c.query('SELECT 1 FROM former_due_accounts WHERE user_email=$1 AND academic_year=$2 AND lower(name)=lower($3)',[email,year,name])).rowCount&&b.confirmNamesake!==true){
      throw fail('This name already has a former-student balance. Select it for another payment or confirm a separate namesake.',409);
    }
    if(cash>cents(b.total))throw fail('Amount received cannot exceed the total old fee.');
    a=(await c.query(`INSERT INTO former_due_accounts(user_email,id,academic_year,name,total) VALUES($1,$2,$3,$4,$5) RETURNING ${columns}`,[email,id,year,name,b.total])).rows[0];
    if(legacyId)await c.query('UPDATE report_entries SET former_due_account_id=$3,version=version+1 WHERE user_email=$1 AND id=$2',[email,legacyId,a.id]);
    await audit(req,{category:'fee',action:'created',entityType:'former_due_account',entityId:a.id,studentName:a.name,summary:'Former student prior fee set · '+a.name+' · ₹'+a.total,afterData:{...a,legacyPaymentId:legacyId}},c);
  }
  if(cash>0){
    await cap(c,email,a.id,b.amount,null);
    await c.query(`INSERT INTO report_entries(user_email,id,direction,name,purpose,amount,entry_date,entry_time,mode,class_name,reference,notes,party_type,former_due_year,former_due_account_id)
      VALUES($1,$2,'in',$3,'Last Year Due',$4,$5,$6,$7,'',$8,$9,'other',$10,$11)`,[email,id,a.name,b.amount,b.date,b.time,b.mode,reference,notes,a.academicYear,a.id]);
    await audit(req,{category:'report',action:'added',entityType:'report_entry',entityId:id,studentName:a.name,summary:'Former student prior fee received · '+a.name+' · ₹'+b.amount,afterData:{name:a.name,amount:b.amount,date:b.date,mode:b.mode,formerDueYear:a.academicYear,formerDueAccountId:a.id}},c);
  }
  return {success:true,account:a};
 });
 route('put','fee-ledger/last-year-due/former-account/:id',async(c,email,b,req)=>{
  await unlocked(c,email);const a=await account(c,email,req.params.id);
  if(!amountOK(b.total)||cents(b.total)<await paid(c,email,a.id))throw fail('Total old fee cannot be lower than the amount already received.');
  if(cents(a.total)!==cents(b.expectedTotal))throw fail('This old fee changed on another device. Refresh and retry.',409);
  await c.query('UPDATE former_due_accounts SET total=$3 WHERE user_email=$1 AND id=$2',[email,a.id,b.total]);
  await audit(req,{category:'fee',action:'edited',entityType:'former_due_account',entityId:a.id,studentName:a.name,summary:'Former student total old fee updated · '+a.name,beforeData:{total:a.total},afterData:{total:b.total}},c);
  return {success:true};
 });
}
module.exports={schema,list,account,cap,install};
