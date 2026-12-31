'use strict';
const crypto=require('node:crypto'),academic=require('./academic-session'),calendar=require('./school-calendar'),late=require('./regular-late-fee');
const fail=(message,status=400)=>Object.assign(Error(message),{status});
const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const cents=x=>Math.round(Number(x||0)*100);
function split(total,n){if(!Number.isSafeInteger(total)||total<0||!Number.isInteger(n)||n<1)throw fail('Invalid family amount.');const base=Math.floor(total/n);return Array.from({length:n},(_,i)=>base+(i<total%n?1:0));}
// Largest remainder, exact paise, stable ordering; BigInt avoids unsafe products.
function weighted(total,weights){
 if(!Number.isSafeInteger(total)||total<0||!weights.length||weights.some(w=>!Number.isSafeInteger(w)||w<0))throw fail('Invalid family allocation.');
 const sum=weights.reduce((a,w)=>a+w,0);if(!sum&&total)throw fail('No eligible allocation weight.');
 if(!sum)return weights.map(()=>0);
 const denominator=BigInt(sum),rows=weights.map((w,i)=>{const product=BigInt(w)*BigInt(total);return {i,value:Number(product/denominator),remainder:product%denominator};});
 let left=total-rows.reduce((a,r)=>a+r.value,0);for(const r of rows.slice().sort((a,b)=>a.remainder>b.remainder?-1:a.remainder<b.remainder?1:a.i-b.i)){if(!left)break;r.value++;left--;}
 if(left)throw fail('Family allocation could not balance.',409);return rows.map(r=>r.value);
}
function proportional(total,weights){if(total>weights.reduce((a,n)=>a+n,0))throw fail('Amount exceeds eligible balance.');return weighted(total,weights);}
function cappedShares(total,caps,weights){
 if(total>caps.reduce((a,n)=>a+n,0))throw fail('Amount exceeds eligible balance.');
 const result=caps.map(()=>0);let remaining=total;
 while(remaining){const w=weights.map((x,i)=>caps[i]>result[i]?Math.max(1,x):0),round=weighted(remaining,w);let used=0;
  for(let i=0;i<caps.length;i++){const n=Math.min(caps[i]-result[i],round[i]);result[i]+=n;used+=n;}
  if(!used)throw fail('Family payment could not be allocated.',409);remaining-=used;
 }return result;
}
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
ALTER TABLE family_fee_groups ADD COLUMN IF NOT EXISTS extra_due numeric(12,2) CHECK(extra_due>=0);
ALTER TABLE family_fee_members ADD COLUMN IF NOT EXISTS family_discount numeric(12,2) NOT NULL DEFAULT 0 CHECK(family_discount>=0);
CREATE TABLE IF NOT EXISTS family_fee_extra_payments(
 user_email text NOT NULL,payment_id uuid NOT NULL,group_id uuid NOT NULL,amount numeric(12,2) NOT NULL CHECK(amount>0),
 original_total numeric(12,2) NOT NULL CHECK(original_total>=amount),
 member_count integer NOT NULL CHECK(member_count>=2),cancelled_at timestamptz,
 PRIMARY KEY(user_email,payment_id), FOREIGN KEY(user_email,group_id) REFERENCES family_fee_groups(user_email,id)
);
CREATE INDEX IF NOT EXISTS family_extra_group ON family_fee_extra_payments(user_email,group_id);
CREATE OR REPLACE FUNCTION rf_guard_family_extra() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF current_setting('app.school_purge',true)=OLD.user_email OR current_setting('app.rf_family_mutation',true)='on' THEN RETURN CASE WHEN TG_OP='DELETE' THEN OLD ELSE NEW END; END IF;
 IF EXISTS(SELECT 1 FROM family_fee_extra_payments x WHERE x.user_email=OLD.user_email AND x.payment_id=OLD.id)
 THEN RAISE EXCEPTION 'Manage the complete payment in Family Fee.' USING ERRCODE='P0001'; END IF;
 RETURN CASE WHEN TG_OP='DELETE' THEN OLD ELSE NEW END;
END $$;
DROP TRIGGER IF EXISTS rf_family_extra_guard ON report_entries;
CREATE TRIGGER rf_family_extra_guard BEFORE UPDATE OR DELETE ON report_entries FOR EACH ROW EXECUTE FUNCTION rf_guard_family_extra();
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
 if(b.amountBasis!=='annual'||b.allocationBasis!=='class-fee')throw fail('Refresh the app: now enter the combined ANNUAL fee for either mode.',409);
 if(b.academicYear!==label||!name||name.length>120||!['monthly','annual'].includes(b.mode)||!school.money(b.amount)||cents(b.amount)<=0||planTotal(b.mode,b.amount)>10000000000||!Array.isArray(ids)||ids.length<2||ids.length>25||ids.some(x=>typeof x!=='string')||new Set(ids).size!==ids.length)throw fail('Enter a family name, 2–25 students and a valid combined fee.');
 await unlocked(c,email,b.mode);
 const members=await roster(c,email,year),chosen=ids.slice().sort().map(id=>members.find(r=>r.id===id));
 if(chosen.some(r=>!r||r.family_id))throw fail('Choose distinct active students not already in a family for this session.',409);
 const details=[];
 for(let i=0;i<chosen.length;i++){
  const r=chosen[i],bal=await late.studentBalance(c,email,r.id,year,undefined,true);
  const x=(await c.query(`SELECT COALESCE((SELECT sum(amount) FROM fee_ledger_payments WHERE user_email=$1 AND student_id=$2 AND left(academic_year,4)=$3 AND payment_component='regular'),0) AS paid,
 COALESCE((SELECT sum(amount) FROM fee_ledger_month_discounts WHERE user_email=$1 AND student_id=$2 AND left(academic_year,4)=$3),0) AS discount,
 COALESCE((SELECT sum(amount) FROM fee_ledger_payments WHERE user_email=$1 AND student_id=$2 AND left(academic_year,4)=$3 AND payment_component='late_fee'),0) AS late_paid`,[email,r.id,String(year)])).rows[0];
  const gross=bal.eligibleCents,storedDiscount=cents(x.discount);
  const effectiveDiscount=bal.annual?cents(bal.annual.discount):bal.months.reduce((n,m)=>n+cents(m.recorded_discount??m.discount),0);
  const priorDiscount=Math.max(storedDiscount,effectiveDiscount);
  if(gross<=0||priorDiscount>gross)throw fail('Review the saved class fee and existing discounts for '+r.name+' before creating a family.',409);
  details.push({...r,oldOpening:gross/100,openingShare:gross/100,paid:Number(x.paid),discount:priorDiscount/100,storedDiscount:storedDiscount/100,latePaid:Number(x.late_paid)});
 }
 const total=planTotal(b.mode,b.amount),weights=details.map(m=>cents(m.openingShare)-cents(m.discount)),classNet=weights.reduce((a,n)=>a+n,0);
 const discountTotal=Math.max(0,classNet-total),extraDue=Math.max(0,total-classNet),familyDiscounts=proportional(discountTotal,weights);
 for(let i=0;i<details.length;i++){const m=details[i];m.familyDiscount=familyDiscounts[i]/100;m.netShare=(weights[i]-familyDiscounts[i])/100;if(cents(m.paid)>cents(m.netShare))throw fail('Existing paid fees for '+m.name+' exceed this negotiated net share. Review the previous receipts before saving a family plan.',409);}
 const out={name,mode:b.mode,amountBasis:'annual',allocationBasis:'class-fee',amount:Number(b.amount),academicYear:label,total:total/100,extraDue:extraDue/100,familyDiscount:discountTotal/100,originalClassTotal:details.reduce((a,m)=>a+cents(m.openingShare),0)/100,members:details};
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
 const extras=(await c.query(`SELECT x.payment_id,x.original_total,x.amount,r.entry_date::text AS date,r.entry_time AS time,r.mode FROM family_fee_extra_payments x JOIN report_entries r ON r.user_email=x.user_email AND r.id=x.payment_id WHERE x.user_email=$1 AND x.group_id=$2 AND x.cancelled_at IS NULL ORDER BY r.entry_date DESC,r.entry_time DESC`,[email,g.id])).rows;
 for(const r of extras){let b=batches.get(r.payment_id);if(!b)batches.set(r.payment_id,b={id:r.payment_id,date:r.date,time:r.time,mode:r.mode,amount:0,originalTotal:Number(r.original_total),parts:[],family:true});b.amount=(cents(b.amount)+cents(r.amount))/100;b.parts.push({studentName:'Family-only extra',amount:Number(r.amount),component:'family-extra',receipt:null});}
 const extraDue=cents(g.extra_due),extraPaid=extras.reduce((n,x)=>n+cents(x.amount),0);
 const gross=people.reduce((n,m)=>n+cents(m.opening),0),discount=people.reduce((n,m)=>n+cents(m.discount),0),principal=people.reduce((n,m)=>n+cents(m.paid),0),latePaid=people.reduce((n,m)=>n+cents(m.late_paid),0),net=Math.max(0,gross-discount)+extraDue,remaining=g.extra_due==null?Math.max(0,net-principal):people.reduce((n,m)=>n+Math.max(0,cents(m.opening)-cents(m.discount)-cents(m.paid)),0)+Math.max(0,extraDue-extraPaid);
 let available=principal+extraPaid;const months=g.mode==='monthly'?require('./transport-billing').sessionMonths(year).map((month,i)=>{const charge=split(net,12)[i],paid=Math.min(charge,available);available-=paid;return {month,charge:charge/100,paid:paid/100,due:(charge-paid)/100};}):[];
 const annualTotal=(people.reduce((n,m)=>n+cents(m.net_share),0)+extraDue)/100;
 return {...g,annualTotal,amount:g.mode==='monthly'?Math.round(cents(annualTotal)/12)/100:annualTotal,people,originalClassTotal:gross/100,familyDiscount:people.reduce((n,m)=>n+cents(m.family_discount),0)/100,extraDue:extraDue/100,extraPaid:extraPaid/100,extraRemaining:Math.max(0,extraDue-extraPaid)/100,allocationBasis:g.extra_due==null?'equal':'class-fee',net:net/100,paid:(principal+latePaid+extraPaid)/100,principalPaid:principal/100,remaining:(remaining+lateDue)/100,advance:Math.max(0,principal+extraPaid-net)/100,lateDue:lateDue/100,lateCharged:lateCharged/100,months,payments:[...batches.values()].sort((a,b)=>(b.date+' '+b.time).localeCompare(a.date+' '+a.time))};
}
function install(route,audit){
 route('get','family-fee',async(c,email,b,req)=>{
  await unlocked(c,email);const year=academic.yearForDate(),label=academic.yearLabel(year);
  const groups=(await c.query(`SELECT g.*,COALESCE((SELECT sum(m.net_share) FROM family_fee_members m WHERE m.user_email=g.user_email AND m.group_id=g.id),0)+COALESCE(g.extra_due,0) AS annual_total FROM family_fee_groups g WHERE g.user_email=$1 ORDER BY g.academic_year DESC,g.name,g.id`,[email])).rows;
  return {academicYear:label,students:await roster(c,email,year),groups:groups.map(g=>({id:g.id,name:g.name,mode:g.mode,annualTotal:Number(g.annual_total),amount:g.mode==='monthly'?Math.round(cents(g.annual_total)/12)/100:Number(g.annual_total),academic_year:g.academic_year}))};
 });
 route('get','family-fee/:id',async(c,email,b,req)=>{await unlocked(c,email);return detail(c,email,await getGroup(c,email,req.params.id));});
 route('post','family-fee/preview',async(c,email,b)=>{await academic.ensure(c,email);return preview(c,email,b);});
 route('post','family-fee',async(c,email,b,req)=>{
  await academic.ensure(c,email);const p=await preview(c,email,b);if(b.revision!==p.revision||!uuid.test(b.id||''))throw fail('Preview the fee again before saving.',409);
  const school=require('./school-data');
  await c.query('INSERT INTO family_fee_groups(user_email,id,academic_year,name,mode,amount,extra_due) VALUES($1,$2,$3,$4,$5,$6,$7)',[email,b.id,p.academicYear,p.name,p.mode,p.amount,p.extraDue]);
  for(const m of p.members){
   await school.validateFeeAllocation(c,email,m.id,p.academicYear);
   const yr=await school.ensureAcademicYear(c,email,m.id,p.academicYear);
   await c.query("UPDATE fee_ledger_years SET opening_balance=$4,opening_balance_source='manual' WHERE user_email=$1 AND student_id=$2 AND academic_year=$3",[email,m.id,yr,m.openingShare]);
   // Materialise only the extra negotiated discount and any prior legacy discount.
   // Existing monthly amounts and approval metadata remain auditable.
   const add=cents(m.familyDiscount)+Math.max(0,cents(m.discount)-cents(m.storedDiscount));
   const eligible=require('./transport-billing').sessionMonths(Number(p.academicYear.slice(0,4))).filter(month=>!m.admission_date||month>=m.admission_date.slice(0,7));
   if(add&&!eligible.length)throw fail('No eligible discount month for '+m.name,409);
   if(add){const parts=split(add,eligible.length);for(let i=0;i<eligible.length;i++)if(parts[i]){
    const month=eligible[i].slice(5);await school.validateFeeAllocation(c,email,m.id,p.academicYear,month);
    const approval={category:'Family Fee',reason:'Negotiated annual family fee',approvedBy:email,familyId:b.id,added:parts[i]/100};
    await c.query(`INSERT INTO fee_ledger_month_discounts(user_email,student_id,academic_year,month,amount,approval) VALUES($1,$2,$3,$4,$5,$6::jsonb)
     ON CONFLICT(user_email,student_id,academic_year,month) DO UPDATE SET amount=fee_ledger_month_discounts.amount+EXCLUDED.amount,updated_at=now(),approval=EXCLUDED.approval||jsonb_build_object('previousApproval',fee_ledger_month_discounts.approval,'previousAmount',fee_ledger_month_discounts.amount)`,[email,m.id,yr,month,parts[i]/100,JSON.stringify(approval)]);
   }}
   await c.query('INSERT INTO family_fee_members(user_email,student_id,academic_year,group_id,net_share,opening_share,name,class_name,family_discount) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9)',[email,m.id,p.academicYear,b.id,m.netShare,m.openingShare,m.name,m.class,m.familyDiscount]);
  }
  await audit(req,{category:'fee',action:'created',entityType:'family_fee',entityId:b.id,summary:'Family fee set · '+p.name+' · ₹'+p.total,afterData:p},c);
  return {success:true,id:b.id};
 });
 async function receive(c,email,b,req,{correction=null}={}){
  await academic.ensure(c,email);const g=await getGroup(c,email,req.params.id);await unlocked(c,email,g.mode);
  if(g.academic_year!==academic.yearLabel(academic.yearForDate())||!uuid.test(b.requestId||''))throw fail('Choose the current family session and valid payment.');
  const school=require('./school-data'),people=await members(c,email,g),n=people.length;
  if(n<2||people.some(m=>!m.active))throw fail('A family member is no longer active in this session. Review the family before collecting.',409);
  const values=school.normalizeFeePayment({...b,academicYear:g.academic_year}),amount=cents(values[3]),prefix=groupKey(g.id,b.requestId);
  require('./payment-datetime').assertActualPaymentTime(values[1],values[2]);
  if(g.extra_due==null&&amount<n)throw fail('Payment must be at least one paise per child.');
  const prior=(await c.query('SELECT amount,payment_date::text AS date,payment_time AS time,payment_mode AS mode,transaction_id,remarks,request_key FROM fee_ledger_payments WHERE user_email=$1 AND left(request_key,$2)=$3',[email,prefix.length,prefix])).rows;
  if((await c.query("SELECT 1 FROM rf_receipt_archive WHERE user_email=$1 AND kind='school' AND left(request_key,$2)=$3 LIMIT 1",[email,prefix.length,prefix])).rowCount)throw fail('This original family payment has been cancelled. Do not submit the same cash again.',409);
  const priorExtra=(await c.query(`SELECT x.*,r.entry_date::text AS date,r.entry_time AS time,r.mode,r.reference AS transaction_id,r.notes AS remarks FROM family_fee_extra_payments x LEFT JOIN report_entries r ON r.user_email=x.user_email AND r.id=x.payment_id WHERE x.user_email=$1 AND x.payment_id=$2`,[email,b.requestId])).rows[0];
  if(priorExtra?.cancelled_at)throw fail('This original family payment was cancelled.',409);
  if(priorExtra&&priorExtra.group_id!==g.id)throw fail('This payment request belongs to another family.',409);
  if(prior.length||priorExtra){
   const existing=[...prior,...(priorExtra?[priorExtra]:[])];
   if(existing.reduce((a,r)=>a+cents(r.amount),0)!==amount||existing.some(r=>r.date!==values[1]||r.time!==values[2]||r.mode!==values[4]||String(r.transaction_id||'')!==String(values[5]||'')||String(r.remarks||'')!==String(values[6]||'')))throw fail('This payment was already saved with different details.',409);
   return {success:true,skipped:true};
  }
  const balances=[];for(const m of people)balances.push(await late.studentBalance(c,email,m.student_id,Number(g.academic_year.slice(0,4)),values[1],true));
  let extra=0,shares;
  if(g.extra_due==null)shares=split(amount,n);
  else{
   const caps=people.map((m,i)=>Math.max(0,cents(m.opening)-cents(m.discount)-cents(m.paid))+cents(balances[i]?.due));
   const childDue=caps.reduce((a,n)=>a+n,0),childPayment=Math.min(amount,childDue);
   shares=cappedShares(childPayment,caps,people.map(m=>Math.max(0,cents(m.net_share))));extra=amount-childPayment;
   const already=cents((await c.query('SELECT COALESCE(sum(amount),0) AS paid FROM family_fee_extra_payments WHERE user_email=$1 AND group_id=$2 AND cancelled_at IS NULL',[email,g.id])).rows[0].paid);
   if(extra>Math.max(0,cents(g.extra_due)-already))throw fail('Payment exceeds the remaining family fee. Check the amount received.',409);
  }
  const result=[];
  await c.query("SELECT set_config('app.rf_family_mutation','on',true)");
  for(let i=0;i<n;i++){
   const m=people[i],sid=m.student_id,share=shares[i]/100;
   if(!share)continue;const balance=balances[i];
   const fine=require('./monthly-receipts').lateParts(share,balance);
   const parts=[...(fine.late?[{month:null,amount:fine.late,component:'late_fee'}]:[]),...(fine.regular?[{month:null,amount:fine.regular,component:'regular'}]:[])];
   const batch={reference:b.requestId.slice(-12).toUpperCase(),date:values[1],time:values[2],total:share,lateFee:fine.late,lateMonths:fine.items,parts,family:{id:g.id,name:g.name,mode:g.mode,total:amount/100,memberCount:n,share,allocation:g.extra_due==null?'equal':'class-fee',paymentId:b.requestId}};
   await c.query("SELECT set_config('app.rf_receipt_batch',$1,true)",[JSON.stringify(batch)]);
   try{for(let j=0;j<parts.length;j++){
    const p=parts[j],saved=await school.addPayment(c,email,sid,{academicYear:g.academic_year,paymentDate:values[1],paymentTime:values[2],amount:p.amount,paymentMode:values[4],transactionId:values[5],remarks:values[6],paymentComponent:p.component,requestId:prefix+i+':'+j},false);
    result.push({studentId:sid,amount:p.amount,receipt:saved.payment.receipt_no});
   }}finally{await c.query("SELECT set_config('app.rf_receipt_batch','',true)");}
  }
  if(extra){
   await c.query(`INSERT INTO family_fee_extra_payments(user_email,payment_id,group_id,amount,original_total,member_count) VALUES($1,$2,$3,$4,$5,$6)`,[email,b.requestId,g.id,extra/100,amount/100,n]);
   await c.query(`INSERT INTO report_entries(user_email,id,direction,name,purpose,amount,entry_date,entry_time,mode,class_name,reference,notes,party_type) VALUES($1,$2,'in',$3,'Family fee extra',$4,$5,$6,$7,'',$8,$9,'other')`,[email,b.requestId,g.name,extra/100,values[1],values[2],values[4],values[5]||'',values[6]||'']);
   result.push({familyOnly:true,amount:extra/100});
  }
  if(result.reduce((a,r)=>a+cents(r.amount),0)!==amount)throw fail('Family payment did not balance.',409);
  await audit(req,{category:'fee',action:correction?'edited':'added',entityType:'family_payment',entityId:correction?.paymentId||b.requestId,summary:(correction?'Corrected family payment · ':'Family payment · ')+g.name+' · ₹'+amount/100, ...(correction?{beforeData:correction}:{}),afterData:{family:g.id,paymentId:b.requestId,amount:amount/100,date:values[1],time:values[2],mode:values[4],reference:values[5],notes:values[6],receipts:result}},c);
  return {success:true,receipts:result,paymentId:b.requestId};
 }
 route('post','family-fee/:id/payments',receive);
 // Read the entire original cash payment, including any family-only portion.
 // Exact current revision protects against simultaneous edits and cancellations.
 async function original(c,email,g,paymentId){
  if(!uuid.test(paymentId||''))throw fail('Choose an original family payment.');
  const prefix=groupKey(g.id,paymentId);
  const rows=(await c.query(`SELECT id,student_id,receipt_no,amount,payment_date::text AS date,payment_time AS time,payment_mode AS mode,
    COALESCE(transaction_id,'') AS reference,COALESCE(remarks,'') AS notes,request_key,
    COALESCE(jsonb_array_length(receipt_versions),0) AS version,receipt_versions->0->'batch'->'family' AS family
    FROM fee_ledger_payments WHERE user_email=$1 AND left(request_key,$2)=$3 ORDER BY id FOR UPDATE`,[email,prefix.length,prefix])).rows;
  const extra=(await c.query(`SELECT x.amount,x.original_total,r.entry_date::text AS date,r.entry_time AS time,r.mode,COALESCE(r.reference,'') AS reference,COALESCE(r.notes,'') AS notes
    FROM family_fee_extra_payments x JOIN report_entries r ON r.user_email=x.user_email AND r.id=x.payment_id
    WHERE x.user_email=$1 AND x.group_id=$2 AND x.payment_id=$3 AND x.cancelled_at IS NULL FOR UPDATE OF x,r`,[email,g.id,paymentId])).rows[0];
  if(!rows.length&&!extra)throw fail('This family payment changed or was cancelled. Refresh the report.',409);
  const all=[...rows,...(extra?[extra]:[])],first=all[0],amount=all.reduce((n,r)=>n+cents(r.amount),0)/100;
  if(rows.some(r=>r.family?.id!==g.id||r.family?.paymentId!==paymentId||cents(r.family?.total)!==cents(amount))||
     extra&&cents(extra.original_total)!==cents(amount)||
     all.some(r=>['date','time','mode','reference','notes'].some(k=>r[k]!==first[k])))throw fail('The original family payment is inconsistent. Review it before editing.',409);
  const snapshot={family:g.id,paymentId,academicYear:g.academic_year,amount,date:first.date,time:first.time,mode:first.mode,reference:first.reference,notes:first.notes,receipts:rows.map(({id,student_id,receipt_no,amount,version})=>({id,student_id,receipt_no,amount,version})),familyExtra:extra?Number(extra.amount):0};
  return {rows,extra,snapshot,revision:crypto.createHash('sha256').update(JSON.stringify(snapshot)).digest('hex')};
 }
 route('get','family-fee/:id/payments/:paymentId',async(c,email,b,req)=>{
  const g=await getGroup(c,email,req.params.id);await unlocked(c,email,g.mode);await require('./platform-control').assertUnlocked(c,email,'accounting');
  const p=await original(c,email,g,req.params.paymentId);
  return {...p.snapshot,name:g.name,revision:p.revision,canReallocate:g.academic_year===academic.yearLabel(academic.yearForDate())};
 });
 route('put','family-fee/:id/payments/:paymentId',async(c,email,b,req)=>{
  const g=await getGroup(c,email,req.params.id);await unlocked(c,email,g.mode);await require('./platform-control').assertUnlocked(c,email,'accounting');
  const p=await original(c,email,g,req.params.paymentId),before=p.snapshot;
  if(b.revision!==p.revision)throw fail('This payment has changed. Refresh the report and open it again.',409);
  const values=require('./school-data').normalizeFeePayment({...b,academicYear:g.academic_year});
  require('./payment-datetime').assertActualPaymentTime(values[1],values[2]);
  const after={amount:values[3],date:values[1],time:values[2],mode:values[4],reference:values[5]||'',notes:values[6]||''};
  if(Object.keys(after).every(k=>after[k]===before[k]))return {success:true,unchanged:true,paymentId:before.paymentId};
  await c.query("SELECT set_config('app.rf_family_mutation','on',true)");
  // Amount/date/time changes may affect allocation or receipt snapshots. Replace
  // the complete original atomically, preserving old receipts in the archive.
  if(['amount','date','time'].some(k=>after[k]!==before[k])){
   if(g.academic_year!==academic.yearLabel(academic.yearForDate()))throw fail('Amount, date and time corrections are available only for the current family session.',409);
   const replacementId=crypto.randomUUID(),reason='Family payment corrected; replacement '+replacementId;
   for(const r of p.rows)await require('./fee-accounts').reverse(c,email,r.student_id,r.id,'school',{reason,state:'CANCELLED'});
   if(p.extra){await c.query('DELETE FROM report_entries WHERE user_email=$1 AND id=$2',[email,before.paymentId]);await c.query('UPDATE family_fee_extra_payments SET cancelled_at=now() WHERE user_email=$1 AND payment_id=$2',[email,before.paymentId]);}
   return receive(c,email,{...b,requestId:replacementId},req,{correction:before});
  }
  // Metadata-only corrections keep all child receipt numbers and allocations.
  await c.query("SELECT set_config('app.rf_receipt_reason',$1,true),set_config('app.rf_receipt_actor',$2,true)",['Family payment details corrected in Daily Reports & Entry',email]);
  for(const r of p.rows)await c.query('UPDATE fee_ledger_payments SET payment_mode=$3,transaction_id=$4,remarks=$5 WHERE user_email=$1 AND id=$2',[email,r.id,values[4],values[5],values[6]]);
  if(p.extra)await c.query('UPDATE report_entries SET mode=$3,reference=$4,notes=$5 WHERE user_email=$1 AND id=$2',[email,before.paymentId,after.mode,after.reference,after.notes]);
  await audit(req,{category:'fee',action:'edited',entityType:'family_payment',entityId:before.paymentId,summary:'Family payment details corrected · '+g.name+' · ₹'+before.amount,beforeData:before,afterData:{...before,...after}},c);
  return {success:true,paymentId:before.paymentId};
 });
 route('delete','family-fee/:id/payments/:paymentId',async(c,email,b,req)=>{
  const g=await getGroup(c,email,req.params.id);await unlocked(c,email,g.mode);
  if(!uuid.test(req.params.paymentId||''))throw fail('Choose an original family payment.');
  const prefix=groupKey(g.id,req.params.paymentId),rows=(await c.query('SELECT id,student_id,amount FROM fee_ledger_payments WHERE user_email=$1 AND left(request_key,$2)=$3 FOR UPDATE',[email,prefix.length,prefix])).rows;
  const extra=(await c.query('SELECT amount FROM family_fee_extra_payments WHERE user_email=$1 AND group_id=$2 AND payment_id=$3 AND cancelled_at IS NULL FOR UPDATE',[email,g.id,req.params.paymentId])).rows[0];
  if((!rows.length&&!extra)||rows.reduce((a,r)=>a+cents(r.amount),0)+cents(extra?.amount)!==cents(b.amount))throw fail('Payment changed; refresh Family Fee.',409);
  await c.query("SELECT set_config('app.rf_family_mutation','on',true)");
  for(const r of rows)await require('./fee-accounts').reverse(c,email,r.student_id,r.id,'school',{reason:'Original family payment cancelled',state:'CANCELLED'});
  if(extra){await c.query('DELETE FROM report_entries WHERE user_email=$1 AND id=$2',[email,req.params.paymentId]);await c.query('UPDATE family_fee_extra_payments SET cancelled_at=now() WHERE user_email=$1 AND payment_id=$2',[email,req.params.paymentId]);}
  await audit(req,{category:'fee',action:'deleted',entityType:'family_payment',entityId:req.params.paymentId,summary:'Cancelled family payment · '+g.name+' · ₹'+b.amount,beforeData:{amount:b.amount,receipts:rows.length}},c);
  return {success:true};
 });
}
module.exports={schema,split,proportional,cappedShares,planTotal,parseKey,groupKey,install};
