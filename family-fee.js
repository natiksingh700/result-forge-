'use strict';
const crypto=require('node:crypto'),academic=require('./academic-session'),calendar=require('./school-calendar'),late=require('./regular-late-fee');
const fail=(message,status=400)=>Object.assign(Error(message),{status});
const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const cents=x=>Math.round(Number(x||0)*100);
function split(total,n){if(!Number.isSafeInteger(total)||total<0||!Number.isInteger(n)||n<1)throw fail('Invalid family amount.');const base=Math.floor(total/n);return Array.from({length:n},(_,i)=>base+(i<total%n?1:0));}
const schema=`
CREATE TABLE IF NOT EXISTS family_fee_groups(
 user_email text NOT NULL,id uuid NOT NULL,academic_year text NOT NULL,name text NOT NULL,
 mode text NOT NULL CHECK(mode IN ('annual','monthly')),amount numeric(12,2) NOT NULL CHECK(amount>0),
 created_at timestamptz NOT NULL DEFAULT now(),PRIMARY KEY(user_email,id)
);
CREATE TABLE IF NOT EXISTS family_fee_members(
 user_email text NOT NULL,student_id text NOT NULL,academic_year text NOT NULL,group_id uuid NOT NULL,
 net_share numeric(12,2) NOT NULL CHECK(net_share>=0),opening_share numeric(12,2) NOT NULL CHECK(opening_share>=0),
 name text NOT NULL,class_name text NOT NULL,
 PRIMARY KEY(user_email,student_id,academic_year), FOREIGN KEY(user_email,group_id) REFERENCES family_fee_groups(user_email,id)
);
CREATE INDEX IF NOT EXISTS family_fee_members_group ON family_fee_members(user_email,group_id);
CREATE OR REPLACE FUNCTION rf_guard_family_opening() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF current_setting('app.school_purge',true)=OLD.user_email OR current_setting('app.rf_family_mutation',true)='on' THEN RETURN CASE WHEN TG_OP='DELETE' THEN OLD ELSE NEW END; END IF;
 IF EXISTS(SELECT 1 FROM family_fee_members WHERE user_email=OLD.user_email AND student_id=OLD.student_id AND LEFT(academic_year,4)=LEFT(OLD.academic_year,4)) AND
 (TG_OP='DELETE' OR NEW.opening_balance IS DISTINCT FROM OLD.opening_balance OR NEW.opening_balance_source IS DISTINCT FROM OLD.opening_balance_source OR NEW.student_id IS DISTINCT FROM OLD.student_id OR NEW.academic_year IS DISTINCT FROM OLD.academic_year)
 THEN RAISE EXCEPTION 'Manage this opening balance in Family Fee.' USING ERRCODE='P0001'; END IF;
 RETURN CASE WHEN TG_OP='DELETE' THEN OLD ELSE NEW END;
END $$;
DROP TRIGGER IF EXISTS rf_family_opening_guard ON fee_ledger_years;
CREATE TRIGGER rf_family_opening_guard BEFORE UPDATE OR DELETE ON fee_ledger_years FOR EACH ROW EXECUTE FUNCTION rf_guard_family_opening();
CREATE OR REPLACE FUNCTION rf_guard_family_receipt() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF current_setting('app.school_purge',true)=OLD.user_email OR current_setting('app.rf_family_mutation',true)='on' THEN RETURN CASE WHEN TG_OP='DELETE' THEN OLD ELSE NEW END; END IF;
 IF OLD.request_key LIKE 'family:%' AND (TG_OP='DELETE' OR NEW.amount IS DISTINCT FROM OLD.amount OR NEW.payment_mode IS DISTINCT FROM OLD.payment_mode OR NEW.student_id IS DISTINCT FROM OLD.student_id OR NEW.academic_year IS DISTINCT FROM OLD.academic_year OR NEW.request_key IS DISTINCT FROM OLD.request_key)
 THEN RAISE EXCEPTION 'Manage the complete payment in Family Fee.' USING ERRCODE='P0001'; END IF;
 RETURN CASE WHEN TG_OP='DELETE' THEN OLD ELSE NEW END;
END $$;
DROP TRIGGER IF EXISTS rf_family_receipt_guard ON fee_ledger_payments;
CREATE TRIGGER rf_family_receipt_guard BEFORE UPDATE OR DELETE ON fee_ledger_payments FOR EACH ROW EXECUTE FUNCTION rf_guard_family_receipt();
`;
// Both modes use the single negotiated annual fee. The mode controls the family view, never multiplies the amount.
const planTotal=(mode,amount)=>cents(amount);
const parseKey=k=>typeof k==='string'&&k.match(/^family:([0-9a-f-]{36}):([0-9a-f-]{36}):\d+:\d+$/i);
const groupKey=(g,r)=>'family:'+g+':'+r+':';
async function unlocked(c,email,mode){await require('./platform-control').assertUnlocked(c,email,'family_fee','regular_fee',...(mode?['family_fee_'+mode]:[]));}
async function roster(c,email,year){
 return (await c.query(`SELECT s.id,s."studentName" AS name,s."classSection" AS class,s."fatherName" AS father,p.admission_date::text AS admission_date,
 m.group_id AS family_id
 FROM students s JOIN student_session_profiles p ON p.user_email=s.user_email AND p.student_id=s.id
 LEFT JOIN family_fee_members m ON m.user_email=s.user_email AND m.student_id=s.id AND left(m.academic_year,4)=($2::int)::text
 WHERE s.user_email=$1 AND p.start_year=$2::int AND NOT p.completed ORDER BY s."studentName",s.id`,[email,year])).rows;
}
async function preview(c,email,b){
 const school=require('./school-data'),year=academic.yearForDate(),label=academic.yearLabel(year),name=school.tidy(b.name),ids=b.studentIds;
 if(b.amountBasis!=='annual')throw fail('Refresh the app: now enter the combined ANNUAL fee for either mode.',409);
 if(b.academicYear!==label||!name||name.length>120||!['monthly','annual'].includes(b.mode)||!school.money(b.amount)||cents(b.amount)<=0||planTotal(b.mode,b.amount)>10000000000||!Array.isArray(ids)||ids.length<2||ids.length>25||ids.some(x=>typeof x!=='string')||new Set(ids).size!==ids.length)throw fail('Enter a family name, 2–25 students and a valid combined fee.');
 await unlocked(c,email,b.mode);
 const members=await roster(c,email,year),chosen=ids.slice().sort().map(id=>members.find(r=>r.id===id));
 if(chosen.some(r=>!r||r.family_id))throw fail('Choose distinct active students not already in a family for this session.',409);
 const amounts=split(planTotal(b.mode,b.amount),chosen.length),details=[];
 for(let i=0;i<chosen.length;i++){
  const r=chosen[i],bal=await late.studentBalance(c,email,r.id,year,undefined,true);
  const x=(await c.query(`SELECT COALESCE((SELECT sum(amount) FROM fee_ledger_payments WHERE user_email=$1 AND student_id=$2 AND left(academic_year,4)=$3 AND payment_component='regular'),0) AS paid,
 COALESCE((SELECT sum(amount) FROM fee_ledger_month_discounts WHERE user_email=$1 AND student_id=$2 AND left(academic_year,4)=$3),0) AS discount,
 COALESCE((SELECT sum(amount) FROM fee_ledger_payments WHERE user_email=$1 AND student_id=$2 AND left(academic_year,4)=$3 AND payment_component='late_fee'),0) AS late_paid`,[email,r.id,String(year)])).rows[0];
  details.push({...r,oldOpening:bal.eligibleCents/100,netShare:amounts[i]/100,openingShare:(amounts[i]+cents(x.discount))/100,paid:Number(x.paid),discount:Number(x.discount),latePaid:Number(x.late_paid)});
 }
 const total=planTotal(b.mode,b.amount)/100;
 const out={name,mode:b.mode,amountBasis:'annual',amount:Number(b.amount),academicYear:label,total,members:details};
 return {...out,revision:crypto.createHash('sha256').update(JSON.stringify(out)).digest('hex')};
}
async function members(c,email,group){
 return (await c.query(`SELECT m.*,COALESCE(s."studentName",m.name) AS current_name,COALESCE(s."classSection",m.class_name) AS current_class,
 COALESCE((SELECT sum(amount) FROM fee_ledger_payments p WHERE p.user_email=m.user_email AND p.student_id=m.student_id AND left(p.academic_year,4)=left(m.academic_year,4) AND p.payment_component='regular'),0) AS paid,
 COALESCE((SELECT sum(amount) FROM fee_ledger_payments p WHERE p.user_email=m.user_email AND p.student_id=m.student_id AND left(p.academic_year,4)=left(m.academic_year,4) AND p.payment_component='late_fee'),0) AS late_paid,
 COALESCE((SELECT sum(amount) FROM fee_ledger_month_discounts d WHERE d.user_email=m.user_email AND d.student_id=m.student_id AND left(d.academic_year,4)=left(m.academic_year,4)),0) AS discount,
 COALESCE((SELECT sum(opening_balance) FROM fee_ledger_years y WHERE y.user_email=m.user_email AND y.student_id=m.student_id AND left(y.academic_year,4)=left(m.academic_year,4)),0) AS opening,
 COALESCE(NOT p.completed AND p.start_year=left(m.academic_year,4)::int,false) AS active
 FROM family_fee_members m LEFT JOIN students s ON s.user_email=m.user_email AND s.id=m.student_id
 LEFT JOIN student_session_profiles p ON p.user_email=m.user_email AND p.student_id=m.student_id
 WHERE m.user_email=$1 AND m.group_id=$2 ORDER BY m.student_id`,[email,group.id])).rows;
}
async function getGroup(c,email,id){
 if(!uuid.test(id||''))throw fail('Choose a family.');
 const g=(await c.query('SELECT * FROM family_fee_groups WHERE user_email=$1 AND id=$2',[email,id])).rows[0];
 if(!g)throw fail('Family not found.',404);return g;
}
async function detail(c,email,g){
 const people=await members(c,email,g),year=Number(g.academic_year.slice(0,4));
 let lateDue=0,lateCharged=0;
 for(const m of people){const bal=await late.studentBalance(c,email,m.student_id,year,undefined,true);lateDue+=cents(bal?.due);lateCharged+=cents(bal?.total);}
 const rows=(await c.query(`SELECT p.id,p.student_id,p.amount,p.payment_component,p.receipt_no,p.request_key,to_char(p.payment_date,'YYYY-MM-DD') AS date,p.payment_time AS time,p.payment_mode AS mode,p.receipt_versions->0->'batch' AS batch
 FROM fee_ledger_payments p JOIN family_fee_members m ON m.user_email=p.user_email AND m.student_id=p.student_id AND left(m.academic_year,4)=left(p.academic_year,4)
 WHERE m.user_email=$1 AND m.group_id=$2 ORDER BY p.payment_date DESC,p.payment_time DESC,p.id DESC`,[email,g.id])).rows;
 const batches=new Map();for(const r of rows){const key=parseKey(r.request_key),id=key?.[1]===g.id?key[2]:'receipt:'+r.id;let b=batches.get(id);if(!b)batches.set(id,b={id,date:r.date,time:r.time,mode:r.mode,amount:0,originalTotal:r.batch?.family?.total||null,parts:[],family:!!key});b.amount=(cents(b.amount)+cents(r.amount))/100;b.parts.push({studentId:r.student_id,studentName:people.find(m=>m.student_id===r.student_id)?.current_name,amount:Number(r.amount),receipt:r.receipt_no,component:r.payment_component});}
 const gross=people.reduce((n,m)=>n+cents(m.opening),0),discount=people.reduce((n,m)=>n+cents(m.discount),0),principal=people.reduce((n,m)=>n+cents(m.paid),0),latePaid=people.reduce((n,m)=>n+cents(m.late_paid),0),net=Math.max(0,gross-discount),remaining=Math.max(0,net-principal);
 let available=principal;const months=g.mode==='monthly'?require('./transport-billing').sessionMonths(year).map((month,i)=>{const charge=split(net,12)[i],paid=Math.min(charge,available);available-=paid;return {month,charge:charge/100,paid:paid/100,due:(charge-paid)/100};}):[];
 const annualTotal=people.reduce((n,m)=>n+cents(m.net_share),0)/100;
 return {...g,annualTotal,amount:g.mode==='monthly'?Math.round(cents(annualTotal)/12)/100:annualTotal,people,net:net/100,paid:(principal+latePaid)/100,principalPaid:principal/100,remaining:(remaining+lateDue)/100,advance:Math.max(0,principal-net)/100,lateDue:lateDue/100,lateCharged:lateCharged/100,months,payments:[...batches.values()]};
}
function install(route,audit){
 route('get','family-fee',async(c,email,b,req)=>{
  await unlocked(c,email);const year=academic.yearForDate(),label=academic.yearLabel(year);
  const groups=(await c.query(`SELECT g.*,COALESCE((SELECT sum(m.net_share) FROM family_fee_members m WHERE m.user_email=g.user_email AND m.group_id=g.id),0) AS annual_total FROM family_fee_groups g WHERE g.user_email=$1 ORDER BY g.academic_year DESC,g.name,g.id`,[email])).rows;
  return {academicYear:label,students:await roster(c,email,year),groups:groups.map(g=>({id:g.id,name:g.name,mode:g.mode,annualTotal:Number(g.annual_total),amount:g.mode==='monthly'?Math.round(cents(g.annual_total)/12)/100:Number(g.annual_total),academic_year:g.academic_year}))};
 });
 route('get','family-fee/:id',async(c,email,b,req)=>{await unlocked(c,email);return detail(c,email,await getGroup(c,email,req.params.id));});
 route('post','family-fee/preview',async(c,email,b)=>{await academic.ensure(c,email);return preview(c,email,b);});
 route('post','family-fee',async(c,email,b,req)=>{
  await academic.ensure(c,email);const p=await preview(c,email,b);if(b.revision!==p.revision||!uuid.test(b.id||''))throw fail('Preview the fee again before saving.',409);
  const school=require('./school-data');
  await c.query('INSERT INTO family_fee_groups(user_email,id,academic_year,name,mode,amount) VALUES($1,$2,$3,$4,$5,$6)',[email,b.id,p.academicYear,p.name,p.mode,p.amount]);
  for(const m of p.members){
   await school.validateFeeAllocation(c,email,m.id,p.academicYear);
   const yr=await school.ensureAcademicYear(c,email,m.id,p.academicYear);
   await c.query("UPDATE fee_ledger_years SET opening_balance=$4,opening_balance_source='manual' WHERE user_email=$1 AND student_id=$2 AND academic_year=$3",[email,m.id,yr,m.openingShare]);
   await c.query('INSERT INTO family_fee_members(user_email,student_id,academic_year,group_id,net_share,opening_share,name,class_name) VALUES($1,$2,$3,$4,$5,$6,$7,$8)',[email,m.id,p.academicYear,b.id,m.netShare,m.openingShare,m.name,m.class]);
  }
  await audit(req,{category:'fee',action:'created',entityType:'family_fee',entityId:b.id,summary:'Family fee set · '+p.name+' · ₹'+p.total,afterData:p},c);
  return {success:true,id:b.id};
 });
 route('post','family-fee/:id/payments',async(c,email,b,req)=>{
  await academic.ensure(c,email);const g=await getGroup(c,email,req.params.id);await unlocked(c,email,g.mode);
  if(g.academic_year!==academic.yearLabel(academic.yearForDate())||!uuid.test(b.requestId||''))throw fail('Choose the current family session and valid payment.');
  const school=require('./school-data'),people=await members(c,email,g),n=people.length;
  if(n<2||people.some(m=>!m.active))throw fail('A family member is no longer active in this session. Review the family before collecting.',409);
  const values=school.normalizeFeePayment({...b,academicYear:g.academic_year}),amount=cents(values[3]),prefix=groupKey(g.id,b.requestId);
  require('./payment-datetime').assertActualPaymentTime(values[1],values[2]);
  if(amount<n)throw fail('Payment must be at least one paise per child.');
  const shares=split(amount,n);
  const prior=(await c.query('SELECT amount,payment_date::text AS date,payment_time AS time,payment_mode AS mode,transaction_id,remarks,request_key FROM fee_ledger_payments WHERE user_email=$1 AND left(request_key,$2)=$3',[email,prefix.length,prefix])).rows;
  if((await c.query("SELECT 1 FROM rf_receipt_archive WHERE user_email=$1 AND kind='school' AND left(request_key,$2)=$3 LIMIT 1",[email,prefix.length,prefix])).rowCount)throw fail('This original family payment has been cancelled. Do not submit the same cash again.',409);
  if(prior.length){
   if(prior.reduce((a,r)=>a+cents(r.amount),0)!==amount||prior.some(r=>r.date!==values[1]||r.time!==values[2]||r.mode!==values[4]||String(r.transaction_id||'')!==String(values[5]||'')||String(r.remarks||'')!==String(values[6]||'')))throw fail('This payment was already saved with different details.',409);
   return {success:true,skipped:true};
  }
  const result=[];
  await c.query("SELECT set_config('app.rf_family_mutation','on',true)");
  for(let i=0;i<n;i++){
   const m=people[i],sid=m.student_id,share=shares[i]/100;
   const balance=await late.studentBalance(c,email,sid,Number(g.academic_year.slice(0,4)),values[1],true);
   const fine=require('./monthly-receipts').lateParts(share,balance);
   const parts=[...(fine.late?[{month:null,amount:fine.late,component:'late_fee'}]:[]),...(fine.regular?[{month:null,amount:fine.regular,component:'regular'}]:[])];
   const batch={reference:b.requestId.slice(-12).toUpperCase(),date:values[1],time:values[2],total:share,lateFee:fine.late,lateMonths:fine.items,parts,family:{id:g.id,name:g.name,mode:g.mode,total:amount/100,memberCount:n,share,paymentId:b.requestId}};
   await c.query("SELECT set_config('app.rf_receipt_batch',$1,true)",[JSON.stringify(batch)]);
   try{for(let j=0;j<parts.length;j++){
    const p=parts[j],saved=await school.addPayment(c,email,sid,{academicYear:g.academic_year,paymentDate:values[1],paymentTime:values[2],amount:p.amount,paymentMode:values[4],transactionId:values[5],remarks:values[6],paymentComponent:p.component,requestId:prefix+i+':'+j},false);
    result.push({studentId:sid,amount:p.amount,receipt:saved.payment.receipt_no});
   }}finally{await c.query("SELECT set_config('app.rf_receipt_batch','',true)");}
  }
  if(result.reduce((a,r)=>a+cents(r.amount),0)!==amount)throw fail('Family payment did not balance.',409);
  await audit(req,{category:'fee',action:'added',entityType:'family_payment',entityId:b.requestId,summary:'Family payment · '+g.name+' · ₹'+amount/100+' divided among '+n+' students',afterData:{family:g.id,amount:amount/100,receipts:result}},c);
  return {success:true,receipts:result};
 });
 route('delete','family-fee/:id/payments/:paymentId',async(c,email,b,req)=>{
  const g=await getGroup(c,email,req.params.id);await unlocked(c,email,g.mode);
  if(!uuid.test(req.params.paymentId||''))throw fail('Choose an original family payment.');
  const prefix=groupKey(g.id,req.params.paymentId),rows=(await c.query('SELECT id,student_id,amount FROM fee_ledger_payments WHERE user_email=$1 AND left(request_key,$2)=$3 FOR UPDATE',[email,prefix.length,prefix])).rows;
  if(!rows.length||rows.reduce((a,r)=>a+cents(r.amount),0)!==cents(b.amount))throw fail('Payment changed; refresh Family Fee.',409);
  await c.query("SELECT set_config('app.rf_family_mutation','on',true)");
  for(const r of rows)await require('./fee-accounts').reverse(c,email,r.student_id,r.id,'school',{reason:'Original family payment cancelled',state:'CANCELLED'});
  await audit(req,{category:'fee',action:'deleted',entityType:'family_payment',entityId:req.params.paymentId,summary:'Cancelled family payment · '+g.name+' · ₹'+b.amount,beforeData:{amount:b.amount,receipts:rows.length}},c);
  return {success:true};
 });
}
module.exports={schema,split,planTotal,parseKey,groupKey,install};
