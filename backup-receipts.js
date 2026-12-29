'use strict';

const {isDeepStrictEqual}=require('node:util');
const {findImportedReceipt,importedReceiptNumber}=require('./receipt-identity');
const ledgers={fee_ledger_payments:'school',transport_ledger_payments:'transport',extra_fee_payments:null};
const isReceiptTable=table=>Object.hasOwn(ledgers,table);
const typeOf=(table,row)=>ledgers[table]??row.fee_type;
const receiptKey=row=>String(row.receipt_no??'').trim().toLowerCase();

// Do not arbitrarily choose a winner between case-colliding rows inside the
// signed archive itself. Report every such receipt and leave current data alone.
function collectBackupReceiptConflicts(data){
 const seen=new Set(),conflicts=new Set();
 for(const table of Object.keys(ledgers)){
  const rows=data[table];
  if(!Array.isArray(rows))continue; // main restore performs completeness checks
  for(const row of rows){
   const key=receiptKey(row);
   if(!key)continue;
   if(seen.has(key))conflicts.add(key);
   seen.add(key);
  }
 }
 return conflicts;
}
const text=x=>x==null||x===''?null:String(x);
const numeric=x=>x==null||x===''?null:Number(x);
function yearKey(y){
 const raw=String(y??'').trim(),m=/^(\d{4})\s*[-–/]\s*(\d{2}|\d{4})$/.exec(raw);
 return m&&String(Number(m[1])+1).endsWith(m[2])?m[1]:raw;
}
function snapshotKey(s){
 if(s==null||typeof s!=='object'||Array.isArray(s))return s??null;
 const normalized={...s};
 // Missing/empty optional details both mean not supplied. Keep all other
 // historical attributes so a conflicting route/class is never silently lost.
 for(const name of ['name','class','admission','route']){
  const value=text(normalized[name]);
  if(value==null)delete normalized[name];
  else normalized[name]=value;
 }
 return normalized;
}
function canonicalReceipt(type,row){
 const base={
  student_id:row.student_id,
  academic_year:yearKey(row.academic_year),
  payment_date:row.payment_date instanceof Date?row.payment_date.toISOString().slice(0,10):String(row.payment_date),
  payment_time:String(row.payment_time),
  amount:numeric(row.amount),
  payment_mode:row.payment_mode,
  transaction_id:text(row.transaction_id),
  remarks:text(row.remarks),
  voucher_data:text(row.voucher_data),
  student_snapshot:snapshotKey(row.student_snapshot)
 };
 if(type==='school'||type==='transport'){base.billing_month=text(row.billing_month);base.manual_allocations=row.manual_allocations??null;}
 if(type==='school')base.payment_component=row.payment_component||'regular';
 if(type==='uniform')Object.assign(base,{uniform_size:numeric(row.uniform_size),quantity:numeric(row.quantity)});
 if(type==='exam')base.exam_term=row.exam_term;
 if(type==='material')Object.assign(base,{quantity:numeric(row.quantity),material_category:text(row.material_category),material_item:text(row.material_item)});
 return base;
}

// Return null to insert normally; otherwise skip or leave an explicit conflict.
// Signed archive verification and account ownership MUST precede this call.
// Missing legacy receipt IDs still use their original archive_id fallback.
async function reconcileBackupReceipt(c,email,table,row,archiveConflicts){
 if(!isReceiptTable(table)||!receiptKey(row))return null;
 const type=typeOf(table,row),receipt=String(row.receipt_no).trim(),label=table+' '+receipt;
 if(archiveConflicts.has(receiptKey(row)))
  return {conflict:label+' (multiple rows share receipt number in backup; review manually)'};
 try{
  // Reuse the same identity and fee-type checks as regular transaction imports.
  // A signed but historical wrong-type receipt is flagged rather than recast.
  importedReceiptNumber({receipt_no:receipt},type);
  const old=await findImportedReceipt(c,email,type,receipt);
  if(!old)return null;
  // An unsigned fee import intentionally accepts only limited receipt identity
  // fields and creates no version snapshots. Recover missing historical
  // metadata from this verified signed backup, but never replace a conflicting
  // identity, amount, payment date, allocation, or an existing version.
  const imported=!old.request_key&&Array.isArray(old.receipt_versions)&&old.receipt_versions.length===0;
  const merged={...old,student_snapshot:old.student_snapshot};
  if(imported&&old.student_snapshot&&row.student_snapshot){
   merged.student_snapshot={...old.student_snapshot};
   for(const key of ['father','school','receiver'])if(!Object.hasOwn(merged.student_snapshot,key)&&Object.hasOwn(row.student_snapshot,key))merged.student_snapshot[key]=row.student_snapshot[key];
  }
  if(isDeepStrictEqual(canonicalReceipt(type,merged),canonicalReceipt(type,row))&&!(type==='uniform'&&old.uniform_item&&row.uniform_item&&String(old.uniform_item).toLowerCase()!==String(row.uniform_item).toLowerCase())){
   const versions=imported&&Array.isArray(row.receipt_versions)?row.receipt_versions:[];
   const requestKey=imported?row.request_key??null:old.request_key;
   if(imported&&requestKey){
    const args=[email,old.student_id,requestKey,old.id];
    if(table==='extra_fee_payments')args.push(type);
    if((await c.query('SELECT 1 FROM '+table+' WHERE user_email=$1 AND student_id=$2 AND request_key=$3 AND id<>$4'+(table==='extra_fee_payments'?' AND fee_type=$5':''),args)).rowCount)return {conflict:label+' (original request ID belongs to a different receipt; review manually)'};
   }
   if(imported&&(!isDeepStrictEqual(old.student_snapshot,merged.student_snapshot)||versions.length||requestKey)){
    await c.query('UPDATE '+table+' SET student_snapshot=$3::jsonb,receipt_versions=$4::jsonb,request_key=$5 WHERE user_email=$1 AND id=$2',[email,old.id,JSON.stringify(merged.student_snapshot),JSON.stringify(versions),requestKey]);
   }
   return {skipped:true};
  }
  return {conflict:label+' (existing receipt has different details; review manually)'};
 }catch(e){
  if(e.status!==400)throw e;
  return {conflict:label+' ('+e.message+')'};
 }
}
module.exports={collectBackupReceiptConflicts,reconcileBackupReceipt,canonicalReceipt,isReceiptTable};
