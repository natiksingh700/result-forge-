'use strict';
// One original cash transaction is identified only by a server-generated batch
// fingerprint. Identical amounts, dates and names never prove a shared payment.
const cents=n=>Math.round(Number(n||0)*100);
const prefix=k=>{const f=require('./family-fee').parseKey(k);return f?'family:'+f[1]+':'+f[2]:typeof k==='string'?k.match(/^((?:staff:)?monthly:[a-f0-9]{32}:[a-f0-9]{32}):\d+$/)?.[1]:null;};
const identity=p=>JSON.stringify([p.academic_year,String(p.payment_date).slice(0,10),p.payment_time,prefix(p.request_key)||'single:'+p.id]);
function groups(rows,views,type){
 const lookup=new Map();for(const v of views){const id=String(v.id);if(!lookup.has(id))lookup.set(id,[]);lookup.get(id).push(v);}
 const map=new Map();for(const p of rows){
  const key=identity(p);let g=map.get(key);
  if(!g){g={id:String(p.id),academic_year:p.academic_year,payment_date:p.payment_date,payment_time:p.payment_time,amount:0,original_total:null,modes:[],receipts:[],allocations:[]};map.set(key,g);}
  g.amount=(cents(g.amount)+cents(p.amount))/100;
  if(!g.modes.includes(p.payment_mode))g.modes.push(p.payment_mode);
  g.receipts.push({id:String(p.id),amount:Number(p.amount),receipt_no:p.receipt_no,version:p.version??p.receipt_versions?.length??0});
  const originalBatch=p.original_batch||p.receipt_versions?.[0]?.batch;
  if(cents(originalBatch?.total)>0)g.original_total=Number(originalBatch.total);if(originalBatch?.family)g.family=originalBatch.family;
  if(require('./school-calendar').annual(p.academic_year,type))continue;
  const v=lookup.get(String(p.id))||[],late=p.payment_component==='late_fee';
  const fine=late&&Array.isArray(originalBatch?.lateMonths)&&originalBatch.lateMonths.reduce((n,x)=>n+cents(x.amount),0)===cents(p.amount);
  const breakdown=fine?originalBatch.lateMonths:v[0]?.allocation_breakdown||[{month:p.billing_month||String(p.payment_date).slice(0,7),amount:Number(p.amount)}];
  for(const a of breakdown)g.allocations.push({id:String(p.id),month:a.month,amount:Number(a.amount),unallocated:Number(a.unallocated||0),component:late?'late_fee':'regular',receipt_no:p.receipt_no});
 }
 return [...map.values()].map(g=>({...g,allocations:g.allocations.sort((a,b)=>String(a.month).localeCompare(String(b.month)))}));
}
const fail=(message,status=400)=>Object.assign(Error(message),{status});
const tableFor=kind=>kind==='school'?'fee_ledger_payments':'transport_ledger_payments';
const rawRows=(c,email,sid,kind,year=null)=>c.query(`SELECT id,academic_year,payment_date::text,payment_time,amount,payment_mode,transaction_id,receipt_no,request_key,billing_month,manual_allocations,student_snapshot,receipt_versions->0->'batch' AS original_batch${kind==='school'?',payment_component':''} FROM ${tableFor(kind)} WHERE user_email=$1 AND student_id=$2 AND ($3::text IS NULL OR academic_year=$3) ORDER BY payment_date DESC,payment_time DESC,id DESC FOR UPDATE`,[email,sid,year]).then(r=>r.rows);
async function plan(c,email,sid,kind,year){
 const y=Number(year.slice(0,4));
 return kind==='school'?(await require('./regular-late-fee').studentBalance(c,email,sid,y,undefined,true)).months:(await require('./transport-data').studentMonthlyBalances(c,email,sid)).find(x=>Number(x.academic_year.slice(0,4))===y)?.months||[];
}
function importedAllocations(row,year,amount){
 let raw=row.manualAllocations??row.manual_allocations;
 if(raw==null||raw==='')return null;
 if(typeof raw==='string'){try{raw=JSON.parse(raw);}catch(_){throw fail('Invalid saved month allocations.');}}
 if(raw==null)return null;
 const eligible=require('./transport-billing').sessionMonths(Number(year.slice(0,4)));
 if(!Array.isArray(raw)||!raw.length||raw.length>12||raw.some(a=>!a||!eligible.includes(a.month)||!require('./school-data').money(a.amount)||cents(a.amount)<=0)||new Set(raw.map(a=>a.month)).size!==raw.length||raw.reduce((n,a)=>n+cents(a.amount),0)!==cents(amount))throw fail('Saved month allocations must match the original payment and academic session.');
 return raw.map(a=>({month:a.month,amount:cents(a.amount)/100})).sort((a,b)=>a.month.localeCompare(b.month));
}
function install(route,audit){
 for(const [path,kind] of [['fee-ledger','school'],['transport-ledger','transport']]){
  route('delete',path+'/:studentId/original-payments/:paymentId',async(c,email,body,req)=>{
   const {studentId:sid,paymentId:id}=req.params;
   if(!/^\d+$/.test(id)||!Array.isArray(body.receipts)||!String(body.reason||'').trim()||body.state&&body.state!=='CANCELLED')throw fail('Confirm the original payment and enter a reason.');
   if(!(await c.query('SELECT 1 FROM students WHERE id=$1 AND user_email=$2',[sid,email])).rowCount)throw fail('Student not found or archived.',404);
   const rows=await rawRows(c,email,sid,kind),anchor=rows.find(p=>String(p.id)===id);
   if(!anchor)throw fail('Payment no longer exists. Refresh Payment History.',409);
   const members=rows.filter(p=>identity(p)===identity(anchor)),expected=members.map(p=>String(p.id)).sort();
   if(JSON.stringify(expected)!==JSON.stringify(body.receipts.map(String).sort())||cents(body.amount)!==members.reduce((n,p)=>n+cents(p.amount),0))throw fail('Payment changed. Refresh before deleting.',409);
   const removed=[];for(const p of members)removed.push(await require('./fee-accounts').reverse(c,email,sid,p.id,kind,{reason:body.reason,state:'CANCELLED'}));
   await audit(req,{category:'fee',action:'deleted',entityType:'original_payment',entityId:id,studentId:sid,studentName:anchor.student_snapshot?.name,classSection:anchor.student_snapshot?.class,summary:'Cancelled original payment ₹'+body.amount+' ('+removed.length+' receipt(s)) · '+body.reason,beforeData:removed,afterData:{state:'CANCELLED',reason:body.reason}},c);
   return {success:true,deletedPaymentIds:expected};
  });
  route('patch',path+'/:studentId/payments/:paymentId/allocation',async(c,email,body,req)=>{
   const {studentId:sid,paymentId:id}=req.params,{fromMonth,toMonth}=body;
   const reason=String(body.reason||'').trim();
   if(!/^\d+$/.test(id)||!/^\d{4}-\d{2}$/.test(fromMonth||'')||!/^\d{4}-\d{2}$/.test(toMonth||'')||fromMonth===toMonth||!reason||reason.length>500)throw fail('Choose a different fee month and enter a reason.');
   if(!(await c.query('SELECT 1 FROM students WHERE id=$1 AND user_email=$2',[sid,email])).rowCount)throw fail('Student not found or archived.',404);
   const rows=await rawRows(c,email,sid,kind),p=rows.find(x=>String(x.id)===id);
   if(!p)throw fail('Payment not found. Refresh Payment History.',404);
   if(p.payment_component==='late_fee')throw fail('Late fees are allocated automatically to overdue penalties. Move regular fee allocations only.');
   const year=Number(p.academic_year.slice(0,4)),months=require('./transport-billing').sessionMonths(year);
   if(require('./school-calendar').annual(year,kind))throw fail('Annual receipts are never allocated to fee months.');
   if(!months.includes(fromMonth)||!months.includes(toMonth))throw fail('Choose a month in the same academic session.');
   await require('./school-data').validateFeeAllocation(c,email,sid,p.academic_year,toMonth.slice(5));
   const balances=await plan(c,email,sid,kind,p.academic_year),sessionRows=rows.filter(x=>x.academic_year===p.academic_year);
   const allocator=require('./receipt-allocations'),allBefore=allocator.views(year,balances,sessionRows),before=allBefore.filter(r=>String(r.id)===id);
   const source=before.find(r=>r.allocated_month===fromMonth),amount=cents(source?.amount);
   if(!source||!amount||amount!==cents(body.amount))throw fail('Allocation changed. Refresh Payment History.',409);
   const target=balances.find(m=>m.month===toMonth),due=kind==='school'?target?.regular_due:target?.due;
   if(due==null||cents(due)<amount)throw fail('Choose a month with at least ₹'+(amount/100)+' unpaid fee.');
   if(before.some(r=>!months.includes(r.allocated_month)))throw fail('This receipt has an out-of-session credit. Correct the original receipt first.');
   const map=new Map(before.map(r=>[r.allocated_month,cents(r.amount)]));
   map.delete(fromMonth);map.set(toMonth,(map.get(toMonth)||0)+amount);
   const allocations=[...map].sort(([a],[b])=>a.localeCompare(b)).map(([month,n])=>({month,amount:n/100}));
   if(allocations.reduce((n,a)=>n+cents(a.amount),0)!==cents(p.amount))throw fail('Allocation does not match original payment.',409);
   // Reserve only the selected receipt's revised allocation. Refuse a move
   // that would reassign someone else's receipt or silently spill to another month.
   const projected=allocator.views(year,balances,sessionRows.map(r=>String(r.id)===id?{...r,manual_allocations:allocations}:r));
   const signature=parts=>JSON.stringify(parts.map(r=>[String(r.id),r.allocated_month,cents(r.amount),cents(r.unallocated_credit)]).sort((a,b)=>JSON.stringify(a).localeCompare(JSON.stringify(b))));
   if(signature(allBefore.filter(r=>String(r.id)!==id))!==signature(projected.filter(r=>String(r.id)!==id)))throw fail('This move would also reallocate another payment. Choose another month or review that receipt first.',409);
   if(projected.some(r=>String(r.id)===id&&r.allocated_month===fromMonth)||!projected.some(r=>String(r.id)===id&&r.allocated_month===toMonth&&cents(r.amount)===map.get(toMonth)))throw fail('The allocation could not be moved exactly. Refresh and choose a different month.',409);
   const table=tableFor(kind);
   await c.query("SELECT set_config('app.rf_receipt_reason',$1,true),set_config('app.rf_receipt_actor',$2,true)",[reason,email]);
   await c.query(`UPDATE ${table} SET manual_allocations=$4::jsonb WHERE user_email=$1 AND student_id=$2 AND id=$3`,[email,sid,id,JSON.stringify(allocations)]);
   await audit(req,{category:'fee',action:'edited',entityType:'fee_allocation_move',entityId:id,studentId:sid,studentName:p.student_snapshot?.name,classSection:p.student_snapshot?.class,summary:'Moved ₹'+amount/100+' from '+fromMonth+' to '+toMonth+' · '+reason,beforeData:{allocations:before.map(r=>({month:r.allocated_month,amount:r.amount}))},afterData:{allocations,reason}},c);
   return {success:true,allocations};
  });
 }
}
module.exports={groups,identity,install,importedAllocations};
