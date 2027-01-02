'use strict';
// Read-only personal views. Identity comes only from the authenticated driver,
// never a client-supplied staff ID, name, school, or finance folder.
const cutoff=require('./staff-attendance-cutoff'),shifts=require('./staff-attendance-shifts'),finance=require('./staff-finance');
const fail=(message,status=400)=>Object.assign(Error(message),{status});
function monthFor(query,today){
 if(Object.keys(query||{}).some(k=>k!=='month'))throw fail('Only your own records are available.');
 const month=query?.month??today.slice(0,7);
 if(typeof month!=='string'||!/^\d{4}-(0[1-9]|1[0-2])$/.test(month)||month<'1900-01'||month>today.slice(0,7))throw fail('Choose a valid month.');
 return month;
}
const cents=n=>Math.round(Number(n)*100);
const partyKey=(name,ref)=>JSON.stringify([finance.norm(name),finance.norm(ref)]);
function salarySummary(settings,entries,month){
 const relevant=settings.filter(r=>r.period.slice(0,7)<=month);
 const monthly=relevant.filter(r=>r.period.length===7).sort((a,b)=>b.period.localeCompare(a.period))[0];
 const dated=relevant.filter(r=>r.period.length===10).sort((a,b)=>b.period.localeCompare(a.period));
 const datewise=!!dated[0]&&(!monthly||dated[0].period.slice(0,7)>=monthly.period);
 const days=dated.filter(r=>r.period.slice(0,7)===month),workDates=new Set(days.map(r=>r.period));
 const payments=[];
 // Use the exact same qualifying transactions for the history and the net
 // received total. Only safe personal payment fields leave the server.
 for(const r of entries){
  let kind=r.pay_kind;
  if(kind===''&&r.direction==='out'&&!r.salary_excluded&&!r.former_due_year&&workDates.has(r.date))kind='salary';
  if(!['salary','advance','refund','advance-refund'].includes(kind))continue;
  const amount=cents(r.amount)*(kind.endsWith('refund')?-1:1);
  payments.push({kind,amount:amount/100,date:r.date||null,time:r.time||null,mode:r.mode||null});
 }
 payments.sort((a,b)=>String(b.date||'').localeCompare(String(a.date||''))||String(b.time||'').localeCompare(String(a.time||'')));
 const paid=payments.reduce((n,r)=>n+cents(r.amount),0);
 return {month,totalSalary:datewise?(days.length?days.reduce((sum,r)=>sum+cents(r.amount),0)/100:null):monthly?Number(monthly.amount):null,salaryReceived:paid/100,salaryType:datewise?'datewise':'monthly',payments};
}
function install({pool,memberRoute}){
 const own=i=>{if(i.role!=='staff'||!require('./driver-location').isDriver(i.member))throw fail('Driver access required.',403);};
 memberRoute('get','/driver-records/attendance',async(i,req)=>{
  own(i);const now=cutoff.clock(),today=cutoff.today(now),month=monthFor(req.query,today),from=month+'-01';
  // Same automatic attendance reconciliation and day result as the admin register.
  await pool.query('SELECT rf_staff_finalize($1,$2)',[i.user_email,now.toISOString()]);
  const result=await pool.query(`SELECT attendance_date::text,status,entry_at,departure_at,shift_rules,day_override
    FROM staff_attendance_days WHERE user_email=$1 AND staff_id=$2 AND attendance_date >= $3::date AND attendance_date < $3::date+interval '1 month' AND attendance_date <= $4::date ORDER BY attendance_date`,[i.user_email,i.member_id,from,today]);
  const holidays=await pool.query("SELECT work_date::text AS date FROM staff_attendance_workdays WHERE user_email=$1 AND NOT is_working AND work_date >= $2::date AND work_date < $2::date+interval '1 month' AND work_date <= $3::date",[i.user_email,from,today]);
  const attendanceEnabled=(await pool.query('SELECT rf_staff_enabled($1) AS enabled',[i.user_email])).rows[0].enabled;
  return {month,today,attendanceEnabled,holidays:holidays.rows.map(r=>r.date),records:result.rows.map(row=>{const r=shifts.decorate(row,now);return {date:r.attendance_date,status:r.day_result,entry:r.entry_at,departure:r.departure_at};})};
 });
 memberRoute('get','/driver-records/salary',async(i,req)=>{
  own(i);const today=cutoff.today(),month=monthFor(req.query,today);
  const name=i.member.name,ref=i.member.staff_code,party=partyKey(name,ref);
  if(!finance.norm(ref))throw fail('Ask your admin to link your registered staff ID.',409);
  const c=await pool.connect();
  try{
   await c.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
   // The finance ledger's identity is the exact normalized name + staff ID.
   // Reject an ambiguous historical identity rather than reveal another salary.
   const people=(await c.query('SELECT name,staff_code FROM staff_attendance_people WHERE user_email=$1 AND lower(staff_code)=$2',[i.user_email,finance.norm(ref)])).rows;
   if(people.filter(p=>partyKey(p.name,p.staff_code)===party).length!==1)throw fail('Ask your admin to verify your staff finance identity.',409);
   const settings=(await c.query('SELECT period,amount FROM school_salaries WHERE user_email=$1 AND party=$2 AND left(period,7)<=$3',[i.user_email,party,month])).rows;
   // Include only canonical salary allocations for the selected work month,
   // and eligible general expense entries on configured daily wage dates.
   const rows=(await c.query(`SELECT name,staff_ref,amount,pay_kind,direction,salary_excluded,former_due_year,to_char(entry_date,'YYYY-MM-DD') AS date,entry_time AS time,mode
     FROM report_entries WHERE user_email=$1 AND lower(btrim(staff_ref))=$3 AND ((pay_kind<>'' AND left(period,7)=$2) OR (pay_kind='' AND direction='out' AND NOT salary_excluded AND entry_date >= ($2||'-01')::date AND entry_date < ($2||'-01')::date+interval '1 month')) ORDER BY entry_date DESC,entry_time DESC,id DESC`,[i.user_email,month,finance.norm(ref)])).rows.filter(r=>partyKey(r.name,r.staff_ref)===party);
   const result=salarySummary(settings,rows,month);
   await c.query('COMMIT');return {...result,today};
  }catch(e){await c.query('ROLLBACK').catch(()=>{});throw e;}finally{c.release();}
 });
}
module.exports={install,monthFor,salarySummary};
