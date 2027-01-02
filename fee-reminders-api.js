'use strict';
const calendar=require('./school-calendar');
const crypto=require('node:crypto'),academic=require('./academic-session'),school=require('./school-data'),billing=require('./transport-billing'),regular=require('./regular-late-fee'),transport=require('./transport-data'),platform=require('./platform-control'),access=require('./platform-access');
const hash=x=>crypto.createHash('sha256').update(x).digest('hex'),cents=n=>Math.max(0,Math.round(Number(n||0)*100)),bad=(message,status=400)=>Object.assign(Error(message),{status});
const schema=`
CREATE TABLE IF NOT EXISTS rf_fee_reminder_settings(
 user_email text PRIMARY KEY,enabled boolean NOT NULL DEFAULT false,token_hash text UNIQUE,
 end_offset int NOT NULL DEFAULT 1 CHECK(end_offset BETWEEN 0 AND 2),
 template_name text NOT NULL DEFAULT 'school_fee_reminder',language text NOT NULL DEFAULT 'en',
 exam_half_due date,exam_year_due date,updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS rf_fee_reminder_consents(
 user_email text NOT NULL,student_id text NOT NULL,phone_hash text,
 opted_in boolean NOT NULL DEFAULT false,consented_at timestamptz,updated_at timestamptz NOT NULL DEFAULT now(),
 uniform_year int,uniform_amount numeric(12,2),uniform_due date,
 PRIMARY KEY(user_email,student_id)
);
CREATE TABLE IF NOT EXISTS rf_fee_reminder_jobs(
 user_email text NOT NULL,id uuid NOT NULL,student_id text NOT NULL,month text NOT NULL,
 slot text NOT NULL CHECK(slot IN ('start','end')),status text NOT NULL CHECK(status IN ('claimed','accepted','failed','unknown')),
 provider_id text,claimed_at timestamptz NOT NULL DEFAULT now(),reported_at timestamptz,
 PRIMARY KEY(user_email,id),UNIQUE(user_email,student_id,month,slot)
);
`;
async function setup(c){await c.query(schema);}
function phoneFor(meta){
 for(const key of ['parentMobileNumber','mobileNumber','mobile','mobileNo','phone','phoneNumber','contactNumber']){
  const raw=String(meta?.[key]??'').trim();if(!raw)continue;
  if(!/^\+?[\d ()-]+$/.test(raw))return null;
  const digits=raw.replace(/\D/g,'');
  if(digits.length===10&&/^[6-9]/.test(digits))return '91'+digits;
  if(/^91[6-9]\d{9}$/.test(digits))return digits;
  if(raw.startsWith('+')&&/^[1-9]\d{7,14}$/.test(digits))return digits;
  return null; // Do not guess an alternative contact after finding an invalid registered number.
 }return null;
}
function slotFor(today=billing.indiaDay(),offset=1){
 const [y,m,d]=today.split('-').map(Number),last=new Date(Date.UTC(y,m,0)).getUTCDate();
 return d===1?'start':d===last-offset?'end':null;
}
const phoneDigest=(email,sid,number)=>hash(email+'|'+sid+'|'+number);
const money=n=>'₹'+(n/100).toLocaleString('en-IN',{minimumFractionDigits:2,maximumFractionDigits:2});
const oneLine=s=>String(s||'').replace(/[\r\n\t]+/g,' ').replace(/\s+/g,' ').trim().slice(0,180);
function summaryAmounts(regularYears,transportYears,extras,today,enabledLocks=new Set(),periods){
 const month=today.slice(0,7),result={};
 const put=(key,n,period)=>{
  if(!(n>0))return;
  result[key]=(result[key]||0)+n;
  if(periods){
   const part=periods[period]??={};
   part[key]=(part[key]||0)+n;
  }
 };
 if(!enabledLocks.has('regular_fee'))for(const year of regularYears){
  if(year.annual){
   const key='annual-'+year.start_year;
   put('Regular fee',cents(year.annual.due),key);
   put('Late fee',cents(year.due),key);
  }else for(const m of year.months||[])if(m.month<=month){
   put('Regular fee',cents(m.regular_due),m.month);
   put('Late fee',cents(m.late_due),m.month);
  }
 }
 if(!enabledLocks.has('transport_fee'))for(const year of transportYears){
  if(year.annual_balance)put('Transport fee',cents(year.annual_balance.due),'annual-'+String(year.academic_year).slice(0,4));
  else for(const m of year.months||[])if(m.month<=month&&m.configured&&m.due!==null)put('Transport fee',cents(m.due),m.month);
 }
 for(const {name,amount,lock,due} of extras)if(!enabledLocks.has(lock)&&due&&due<=today)put(name,cents(amount),'other');
 return result;
}
async function profileRow(c,email,sid){
 const r=await c.query(`SELECT s.id,s."studentName" AS name,s."classSection" AS class_name,s."resultData" AS data,p.start_year,p.admission_year,p.admission_date::text,p.completed
 FROM students s JOIN student_session_profiles p ON p.user_email=s.user_email AND p.student_id=s.id WHERE s.user_email=$1 AND s.id=$2 AND NOT p.completed AND (p.admission_date IS NULL OR p.admission_date <= (now() AT TIME ZONE 'Asia/Kolkata')::date)`,[email,sid]);return r.rows[0];
}
function metaFor(p){try{return JSON.parse(p.data||'{}');}catch{return {};}}
async function dueFor(c,email,p,config,consent,today){return calendar.runFor(c,email,()=>dueForCalendar(c,email,p,config,consent,today));}
async function dueForCalendar(c,email,p,config,consent,today){
 const args=[email,p.id],current=academic.yearForDate(new Date(today+'T12:00:00+05:30')),meta=metaFor(p),lock=await platform.locks(c,email),yearStart=x=>Number(String(x).slice(0,4));
 const [history,settings,payments,discounts,ledgers,rules,transportYears,extraRows]=await Promise.all([
  c.query('SELECT start_year,base_fee,admission_fee,legacy_discount FROM student_session_history WHERE user_email=$1 AND student_id=$2',args),
  c.query("SELECT jsonb_build_object('fees',payload->'fees','admissionFees',payload->'admissionFees') AS payload FROM school_records WHERE user_email=$1",[email]),
  c.query("SELECT academic_year,id,payment_time,payment_date::text AS date,amount,payment_component,billing_month,manual_allocations FROM fee_ledger_payments WHERE user_email=$1 AND student_id=$2 AND payment_date<=$3",[...args,today]),
  c.query('SELECT academic_year,month,amount FROM fee_ledger_month_discounts WHERE user_email=$1 AND student_id=$2',args),
  c.query('SELECT academic_year FROM fee_ledger_years WHERE user_email=$1 AND student_id=$2',args),
  regular.rulesFor(c,email,p.id),transport.studentMonthlyBalances(c,email,p.id),
  c.query(`SELECT 'exam' AS category,f.academic_year,f.exam_term AS term,GREATEST(f.amount-COALESCE(SUM(r.amount),0),0) AS due
   FROM exam_fee_amounts f LEFT JOIN extra_fee_payments r ON r.user_email=f.user_email AND r.student_id=f.student_id AND r.academic_year=f.academic_year AND r.fee_type='exam' AND r.exam_term=f.exam_term AND r.payment_date<=$3
   WHERE f.user_email=$1 AND f.student_id=$2 GROUP BY f.academic_year,f.exam_term,f.amount
   UNION ALL SELECT 'material',f.academic_year,NULL,GREATEST(f.amount-COALESCE(SUM(r.amount),0),0)
   FROM material_fee_balances f LEFT JOIN extra_fee_payments r ON r.user_email=f.user_email AND r.student_id=f.student_id AND r.academic_year=f.academic_year AND r.fee_type='material' AND r.payment_date<=$3
   WHERE f.user_email=$1 AND f.student_id=$2 GROUP BY f.academic_year,f.amount
   UNION ALL SELECT 'uniform',academic_year,NULL,COALESCE(SUM(amount),0) FROM extra_fee_payments WHERE user_email=$1 AND student_id=$2 AND fee_type='uniform' AND payment_date<=$3 GROUP BY academic_year`,[...args,today])
 ]);
 const hist=new Map(history.rows.map(x=>[x.start_year,x])),years=new Set([...hist.keys(),current]),regularYears=[];
 for(const y of years){if(y>current)continue;const h=hist.get(y),info=y===current&&p.start_year===current?academic.feeFor(p.class_name,meta,settings.rows[0]?.payload||{},p.admission_year===p.start_year):h?{base:h.base_fee,admission:h.admission_fee,discount:h.legacy_discount}:null;if(!info)continue;
  const r=payments.rows.filter(x=>yearStart(x.academic_year)===y),d=discounts.rows.filter(x=>yearStart(x.academic_year)===y),hasLedger=!!(r.length||d.length||ledgers.rows.some(x=>yearStart(x.academic_year)===y));
  regularYears.push(regular.calculate({year:y,base:info.base,admission:info.admission,admissionDate:p.admission_date,rules:rules.filter(x=>x.start_year===y),payments:r,discounts:d,legacyDiscount:hasLedger?0:info.discount,today}));
 }
 const extra=dueExtras(extraRows,config,consent,today,current);
 return summaryAmounts(regularYears,transportYears,extra,today,lock);
}
function dueExtras(extraRows,config,consent,today,current){
 const yearStart=x=>Number(String(x).slice(0,4));
 const extra=[];for(const e of extraRows.rows){const year=yearStart(e.academic_year);if(year>current)continue;
  if(e.category==='exam'){
   // Fee amount is not a calendar deadline. For this session require the
   // administrator's explicit examination due date; completed sessions are past due.
   const date=year<current?calendar.endDate(year):e.term==='half-yearly'?config.exam_half_due:config.exam_year_due;
   if(date&&(year<current||date>=calendar.startDate(current)&&date<=calendar.endDate(current)))extra.push({name:e.term==='half-yearly'?'Half-yearly exam fee':'Yearly exam fee',lock:'exam_fee',amount:e.due,due:String(date).slice(0,10)});
  }else if(e.category==='material')extra.push({name:'Material fee',lock:'material_fee',amount:e.due,due:today});
 }
 // Uniform ledger has receipts only. Require an explicitly entered obligation
 // and due date, never infer an owed amount from a receipt/quantity.
 if(consent.uniform_year===current&&consent.uniform_due&&consent.uniform_amount!==null){
  const paid=cents(extraRows.rows.find(r=>r.category==='uniform'&&yearStart(r.academic_year)===current)?.due);
  extra.push({name:'Uniform fee',lock:'uniform_fee',amount:Math.max(0,cents(consent.uniform_amount)-paid)/100,due:consent.uniform_due});
 }
 return extra;
}
const configSelect='SELECT user_email,enabled,token_hash,end_offset,template_name,language,exam_half_due::text,exam_year_due::text FROM rf_fee_reminder_settings';
const defaultConfig=email=>({user_email:email,enabled:false,token_hash:null,end_offset:1,template_name:'school_fee_reminder',language:'en',exam_half_due:null,exam_year_due:null});
async function readConfig(c,email){return (await c.query(configSelect+' WHERE user_email=$1',[email])).rows[0]||defaultConfig(email);}
const publicConfig=x=>({enabled:x.enabled,tokenConfigured:!!x.token_hash,endOffset:x.end_offset,templateName:x.template_name,language:x.language,examHalfDue:x.exam_half_due,examYearDue:x.exam_year_due});
function validDue(d){return d===null||typeof d==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(d)&&school.dateOK(d);}
function install(app,{pool,dbReady,requireAuth}){
 const response=fn=>async(req,res)=>{res.set('Cache-Control','no-store');try{await dbReady;res.json(await fn(req));}catch(e){if(!e.status)console.error('Fee reminder error:',e.code||'internal');res.status(e.status||503).json({error:e.status?e.message:'Fee reminder temporarily unavailable.'});}};
 const tx=async(email,fn)=>school.transaction(pool,async c=>{await c.query('SELECT pg_advisory_xact_lock(hashtext($1))',[email]);await access.assertActive(c,email);return fn(c);});
 const admin=(method,path,fn)=>app[method]('/api/fee-reminders/'+path,requireAuth,response(req=>tx(req.user.email,async c=>{const email=req.user.email;await access.assertAdminSession(c,email,req.user.sid);if(email==='demo@school.com'&&method!=='get')throw bad('Demo is read-only.',403);return fn(c,email,req);})));
 // Manual drafts use the authenticated school and today's balances. They never
 // create worker jobs or submit a message to a provider.
 admin('get','manual',async(c,email,req)=>{
  const id=req.query.student;
  if(id!==undefined&&(typeof id!=='string'||!id||id.length>200))throw bad('Invalid student.');
  const owner=(await c.query('SELECT u.id,s.school_name FROM users u LEFT JOIN user_settings s ON s.email=u.email WHERE u.email=$1',[email])).rows[0];
  const sender=require('./whatsapp-inbox-api').manualSender(owner?.id);
  if(!sender||email==='demo@school.com')return {manual:false};
  return calendar.runFor(c,email,async()=>{
   await academic.ensure(c,email);
   const today=billing.indiaDay(),config=await readConfig(c,email),locks=await platform.locks(c,email);
   const students=await require('./whatsapp-dues').load(c,email,id,today,{locks,config,dueExtras,summaryAmounts,phoneFor});
   return {manual:true,sender,school:oneLine(owner.school_name),today,students};
  });
 });
 admin('get','settings',async(c,email)=>{
  await academic.ensure(c,email);
  const config=await readConfig(c,email),students=(await c.query(`SELECT s.id,s."studentName" AS name,s."classSection" AS class_name,s."resultData" AS data,
   co.opted_in,co.phone_hash,co.uniform_amount,co.uniform_year,co.uniform_due::text
   FROM students s JOIN student_session_profiles p ON p.user_email=s.user_email AND p.student_id=s.id
   LEFT JOIN rf_fee_reminder_consents co ON co.user_email=s.user_email AND co.student_id=s.id
   WHERE s.user_email=$1 AND NOT p.completed ORDER BY s."classSection",s."studentName",s.id`,[email])).rows;
  const jobs=await c.query("SELECT status,count(*)::int AS count FROM rf_fee_reminder_jobs WHERE user_email=$1 AND month=$2 GROUP BY status",[email,billing.indiaDay().slice(0,7)]);
  const current=academic.yearForDate();return {settings:publicConfig(config),students:students.map(s=>{const p=phoneFor(metaFor(s));return {id:s.id,name:s.name,className:s.class_name,phoneEnding:p?p.slice(-4):null,optedIn:!!(p&&s.opted_in&&s.phone_hash===phoneDigest(email,s.id,p)),uniformAmount:s.uniform_year===current?s.uniform_amount:null,uniformDue:s.uniform_year===current?s.uniform_due:null};}),jobs:jobs.rows,demo:email==='demo@school.com'};
 });
 admin('put','settings',async(c,email,req)=>{
  const b=req.body||{},old=await readConfig(c,email);
  if(typeof b.enabled!=='boolean'||!Number.isInteger(b.endOffset)||b.endOffset<0||b.endOffset>2||typeof b.templateName!=='string'||! /^[a-z0-9_]{1,100}$/.test(b.templateName)||typeof b.language!=='string'||!/^[a-z]{2,3}(?:_[A-Z]{2})?$/.test(b.language)||!validDue(b.examHalfDue)||!validDue(b.examYearDue))throw bad('Enter valid settings and explicit exam due dates.');
  if(b.enabled&&(!old.token_hash||b.confirmActivation!==true))throw bad('Generate the n8n worker credential and confirm that the WhatsApp template, parent consent and billing are configured.');
  await c.query(`INSERT INTO rf_fee_reminder_settings(user_email,enabled,end_offset,template_name,language,exam_half_due,exam_year_due)
   VALUES($1,$2,$3,$4,$5,$6,$7) ON CONFLICT(user_email) DO UPDATE SET enabled=excluded.enabled,end_offset=excluded.end_offset,template_name=excluded.template_name,language=excluded.language,exam_half_due=excluded.exam_half_due,exam_year_due=excluded.exam_year_due,updated_at=now()`,[email,b.enabled,b.endOffset,b.templateName,b.language,b.examHalfDue,b.examYearDue]);
  return {settings:publicConfig(await readConfig(c,email))};
 });
 admin('post','rotate-token',async(c,email)=>{
  const token='rfwa_'+crypto.randomBytes(32).toString('base64url');
  // Rotating the credential always pauses delivery. Only its digest is stored.
  await c.query('INSERT INTO rf_fee_reminder_settings(user_email,enabled,token_hash) VALUES($1,false,$2) ON CONFLICT(user_email) DO UPDATE SET token_hash=excluded.token_hash,enabled=false,updated_at=now()',[email,hash(token)]);
  return {token,settings:publicConfig(await readConfig(c,email))};
 });
 admin('put','consent',async(c,email,req)=>{
  const b=req.body||{};if(typeof b.studentId!=='string'||typeof b.optedIn!=='boolean')throw bad('Choose a student and consent option.');
  await academic.ensure(c,email);const p=await profileRow(c,email,b.studentId);if(!p)throw bad('Active student not found.',404);const phone=phoneFor(metaFor(p));if(b.optedIn&&(!phone||b.confirmConsent!==true||b.phoneEnding!==phone.slice(-4)))throw bad('Confirm the current registered parent number and recorded WhatsApp consent.');
  const u=b.uniformAmount===null?null:Number(b.uniformAmount);if(u!==null&&(!school.money(b.uniformAmount)||u<0||u>1000000||!b.uniformDue||!validDue(b.uniformDue))||u===null&&b.uniformDue!==null)throw bad('Set a valid total uniform charge and deadline (or leave both blank).');
  await c.query(`INSERT INTO rf_fee_reminder_consents(user_email,student_id,phone_hash,opted_in,consented_at,uniform_year,uniform_amount,uniform_due)
   VALUES($1,$2,$3,$4,CASE WHEN $4 THEN now() ELSE NULL END,$5,$6,$7)
   ON CONFLICT(user_email,student_id) DO UPDATE SET phone_hash=excluded.phone_hash,opted_in=excluded.opted_in,consented_at=CASE WHEN excluded.opted_in THEN COALESCE(CASE WHEN rf_fee_reminder_consents.phone_hash=excluded.phone_hash THEN rf_fee_reminder_consents.consented_at END,now()) ELSE NULL END,updated_at=now(),uniform_year=excluded.uniform_year,uniform_amount=excluded.uniform_amount,uniform_due=excluded.uniform_due`,[email,p.id,b.optedIn?phoneDigest(email,p.id,phone):null,b.optedIn,academic.yearForDate(),u,b.uniformDue]);
  return {ok:true};
 });
 admin('get','preview/:id',async(c,email,req)=>{
  await academic.ensure(c,email);const p=await profileRow(c,email,req.params.id),config=await readConfig(c,email);if(!p)throw bad('Active student not found.',404);
  const consent=(await c.query('SELECT *,uniform_due::text FROM rf_fee_reminder_consents WHERE user_email=$1 AND student_id=$2',[email,p.id])).rows[0]||{},today=billing.indiaDay();
  const amounts=await dueFor(c,email,p,config,consent,today);
  return {asOf:today,amounts:Object.fromEntries(Object.entries(amounts).map(([k,v])=>[k,v/100])),total:Object.values(amounts).reduce((s,n)=>s+n,0)/100};
 });
 // A worker credential is bound to one school. Never accept a school id or
 // override date from the caller; validate again under the school lock.
 const worker=(path,fn)=>app.post('/api/fee-reminders/worker/'+path,response(async req=>{
  const token=(req.get('authorization')||'').match(/^Bearer (rfwa_[A-Za-z0-9_-]{43})$/)?.[1];if(!token||req.schoolBrand)throw bad('Invalid worker credential.',401);
  const digest=hash(token),match=(await pool.query(configSelect+' WHERE token_hash=$1',[digest])).rows[0];if(!match)throw bad('Invalid worker credential.',401);
  return tx(match.user_email,async c=>{const config=await readConfig(c,match.user_email);if(config.token_hash!==digest)throw bad('Invalid worker credential.',401);return calendar.runFor(c,match.user_email,()=>fn(c,config,req));});
 }));
 worker('candidates',async(c,config)=>{
  const email=config.user_email,today=billing.indiaDay(),slot=slotFor(today,config.end_offset),month=today.slice(0,7);
  if(!config.enabled||!slot)return {studentIds:[],month,slot};
  await academic.ensure(c,email);
  const data=await c.query(`SELECT co.student_id,co.phone_hash,s."resultData" AS data
   FROM rf_fee_reminder_consents co JOIN students s ON s.user_email=co.user_email AND s.id=co.student_id
   JOIN student_session_profiles p ON p.user_email=s.user_email AND p.student_id=s.id
   WHERE co.user_email=$1 AND co.opted_in AND NOT p.completed AND NOT EXISTS(
    SELECT 1 FROM rf_fee_reminder_jobs j WHERE j.user_email=co.user_email AND j.student_id=co.student_id AND j.month=$2 AND j.slot=$3)
   ORDER BY co.student_id`,[email,month,slot]);
  return {studentIds:data.rows.filter(x=>{const p=phoneFor(metaFor(x));return p&&phoneDigest(email,x.student_id,p)===x.phone_hash;}).map(x=>x.student_id),slot,month};
 });
 worker('claim',async(c,config,req)=>{
  const email=config.user_email,today=billing.indiaDay(),slot=slotFor(today,config.end_offset),month=today.slice(0,7),sid=req.body?.studentId;
  if(!config.enabled||!slot||typeof sid!=='string'||sid.length>200||req.body?.month!==month||req.body?.slot!==slot)return {send:false,reason:'not_due'};
  if((await c.query('SELECT 1 FROM rf_fee_reminder_jobs WHERE user_email=$1 AND student_id=$2 AND month=$3 AND slot=$4',[email,sid,month,slot])).rowCount)return {send:false,reason:'already_claimed'};
  await academic.ensure(c,email);const p=await profileRow(c,email,sid),co=(await c.query('SELECT *,uniform_due::text FROM rf_fee_reminder_consents WHERE user_email=$1 AND student_id=$2',[email,sid])).rows[0];
  const phone=p&&phoneFor(metaFor(p));if(!p||!co?.opted_in||!phone||phoneDigest(email,p.id,phone)!==co.phone_hash)return {send:false,reason:'no_consent'};
  const amounts=await dueFor(c,email,p,config,co,today),total=Object.values(amounts).reduce((s,n)=>s+n,0);
  if(!total)return {send:false,reason:'paid'};
  const name=(await c.query('SELECT school_name FROM user_settings WHERE email=$1',[email])).rows[0]?.school_name;
  if(!oneLine(name))return {send:false,reason:'school_name_required'};
  const id=crypto.randomUUID();await c.query("INSERT INTO rf_fee_reminder_jobs(user_email,id,student_id,month,slot,status) VALUES($1,$2,$3,$4,$5,'claimed')",[email,id,p.id,month,slot]);
  // Only hand the minimum needed to the separately configured n8n worker.
  // We intentionally do not log recipient numbers or body/template values.
  return {send:true,id,to:phone,template:config.template_name,language:config.language,parameters:[oneLine(name),oneLine(p.name),oneLine(p.class_name)||'—',Object.entries(amounts).map(([k,v])=>k+' '+money(v)).join('; '),money(total),today]};
 });
 worker('report',async(c,config,req)=>{
  const {id,status,providerId}=req.body||{};
  if(typeof id!=='string'||! /^[a-f0-9-]{36}$/i.test(id)||!['accepted','failed','unknown'].includes(status)||status==='accepted'&&(typeof providerId!=='string'||! /^[A-Za-z0-9._+=:\/-]{1,250}$/.test(providerId)))throw bad('Invalid delivery report.');
  const res=await c.query("UPDATE rf_fee_reminder_jobs SET status=$3,provider_id=$4,reported_at=now() WHERE user_email=$1 AND id=$2 AND status='claimed'",[config.user_email,id,status,status==='accepted'?providerId:null]);
  if(!res.rowCount){const prior=(await c.query('SELECT status,provider_id FROM rf_fee_reminder_jobs WHERE user_email=$1 AND id=$2',[config.user_email,id])).rows[0];if(prior?.status!==status||status==='accepted'&&prior.provider_id!==providerId)throw bad('Reservation not found or already finalized.',409);}
  return {ok:true};
 });
}
module.exports={setup,install,phoneFor,slotFor,summaryAmounts,dueFor};
