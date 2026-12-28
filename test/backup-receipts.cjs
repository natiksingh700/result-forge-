'use strict';
const assert=require('node:assert/strict'),{randomUUID}=require('node:crypto'),{Pool}=require('pg'),{todayInIndia}=require('../school-data');
assert.equal(process.env.RF_DISPOSABLE,'yes');
const base='http://127.0.0.1:'+(process.env.RF_TEST_PORT||5091)+'/',date=todayInIndia();
const kinds=[['school','fee-ledger',{}],['transport','transport-ledger',{}],['uniform','extra-fees/uniform',{uniformSize:30,quantity:1}],['exam','extra-fees/exam',{examTerm:'half-yearly'}],['material','extra-fees/material',{materialCategory:'Books',materialItem:'Backup QA Book',quantity:1}]];
async function account(){const email=randomUUID()+'@example.invalid',pass=randomUUID();let token='';
 async function api(path,method='GET',body,status){const r=await fetch(base+'api/'+path,{method,headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},body:JSON.stringify(body)});const j=await r.json();assert(status?r.status===status:r.ok,[path,r.status,j.error].join(' '));return j;}
 await api('auth/signup','POST',{email,pass,inviteCode:process.env.SIGNUP_CODE});token=(await api('auth/login','POST',{email,pass})).token;return{api,email,pass};}
(async()=>{
 const a=await account(),id=randomUUID();
 await a.api('students','POST',{students:[{id,studentName:'Backup Receipt QA',classSection:'5TH',address:'North',usesTransport:true}]});
 const pay={paymentDate:date,paymentTime:'00:00',amount:100,paymentMode:'Cash'},receipts=[];
 for(const [type,prefix,meta] of kinds){
  const path=prefix+'/'+id,p=(await a.api(path+'/payments','POST',{...pay,...meta,requestId:randomUUID()})).payment;
  receipts.push([type,path,p]);
 }
 const backup=await a.api('school-backup');
 for(const [type,path,p] of receipts){
  await require('./simulate-missing-receipt.cjs')(a.email,type==='school'?'fee_ledger_payments':type==='transport'?'transport_ledger_payments':'extra_fee_payments',p.id);
  const restored=await a.api(path+'/import','POST',{payments:[{...p,receiptNo:p.receipt_no.toLowerCase(),...(path.startsWith('extra-fees')?{voucher_data:null}:{})}]});
  assert.equal(restored.added,1,JSON.stringify(restored));
 }
 const entries=async()=> (await a.api('money-report')).entries,assertTotal=async()=>{const report=await entries();assert.equal(report.length,5);assert.equal(report.reduce((sum,x)=>sum+Number(x.amount),0),500);};
 await assertTotal();
 const result=await a.api('school-restore','POST',backup);assert.deepEqual(result.conflicts,[],JSON.stringify(result));await assertTotal();
 // Recover original signed receipt versions, not a second cash entry.
 for(const [type,path,p] of receipts){
  const versions=await a.api('receipt-document?type='+type+'&receipt='+encodeURIComponent((await a.api(path)).payments[0].receipt_no));
  const table=type==='school'?'fee_ledger_payments':type==='transport'?'transport_ledger_payments':'extra_fee_payments';
  const original=backup.archive.data[table].find(r=>r.receipt_no===p.receipt_no);
  assert.equal(versions.versions.length,original.receipt_versions.length);
  assert.equal(versions.versions[0].fields.receipt_no,original.receipt_versions[0].fields.receipt_no);
  assert.equal(versions.versions[0].fields.amount,original.receipt_versions[0].fields.amount);
  const verified=(await a.api('school-backup')).archive.data[table].find(r=>r.receipt_no.toLowerCase()===p.receipt_no.toLowerCase());assert.equal(verified.request_key,original.request_key);
 }

 const repeat=await a.api('school-restore','POST',backup);assert.equal(repeat.added,0);assert.deepEqual(repeat.conflicts,[]);await assertTotal();
 const tampered=structuredClone(backup);tampered.archive.data.fee_ledger_payments[0].amount=1;
 await a.api('school-restore','POST',tampered,400);await assertTotal();
 console.log('PASS signed original restore after lowercase reimport, all five fee types remain ₹500; safe replay and signature validation');
 // Existing financial detail mismatch is a conflict, never an overwrite or a new receipt.
 const [,,school]=receipts[0];
 const current=(await a.api('fee-ledger/'+id)).payments[0];
 await a.api('fee-ledger/'+id+'/payments/'+current.id+'/mode','PUT',{paymentMode:'UPI'});
 const changed=await a.api('school-restore','POST',backup);
 assert(changed.conflicts.some(c=>c.includes(school.receipt_no)&&c.includes('different details')),JSON.stringify(changed));await assertTotal();
 assert.equal((await a.api('fee-ledger/'+id)).payments[0].payment_mode,'UPI');
 // Legacy case collision present before backup: preserve existing records and
 // reject ambiguous incoming rows even after one is removed, rather than clone.
 const db=new Pool({connectionString:process.env.DATABASE_URL,ssl:false});
 try{
  const extra=(await a.api('fee-ledger/'+id+'/payments','POST',{...pay,requestId:randomUUID()})).payment;
  await db.query('UPDATE fee_ledger_payments SET receipt_no=$3 WHERE user_email=$1 AND id=$2',[a.email,extra.id,school.receipt_no]);
  const legacy=await a.api('school-backup');
  const nowAmbiguous=await a.api('school-restore','POST',backup);
  assert(nowAmbiguous.conflicts.some(c=>c.includes('Multiple existing receipts')));
  assert.equal((await entries()).length,6);
  const archivedAmbiguous=await a.api('school-restore','POST',legacy);
  assert(archivedAmbiguous.conflicts.some(c=>c.includes('multiple rows share receipt number in backup')));
  assert.equal((await entries()).length,6);
  await require('./simulate-missing-receipt.cjs')(a.email,'fee_ledger_payments',extra.id);
  const incomplete=await a.api('school-restore','POST',legacy);
  assert(incomplete.conflicts.some(c=>c.includes('multiple rows share receipt number in backup')));await assertTotal();
  // Unknown IDs in signed backups cannot be restored into a different fee type.
  const original=(await a.api('fee-ledger/'+id)).payments[0],legacyNo='Unknown-Backup-Id';
  await db.query('UPDATE fee_ledger_payments SET receipt_no=$3 WHERE user_email=$1 AND id=$2',[a.email,original.id,legacyNo]);
  const old=await a.api('school-backup');await require('./simulate-missing-receipt.cjs')(a.email,'fee_ledger_payments',original.id);
  const uniform=(await a.api('extra-fees/uniform/'+id+'/export')).payments[0];
  await db.query('UPDATE extra_fee_payments SET receipt_no=$3 WHERE user_email=$1 AND id=$2',[a.email,uniform.id,legacyNo.toLowerCase()]);
  const crossing=await a.api('school-restore','POST',old);
  assert(crossing.conflicts.some(c=>c.includes(legacyNo)&&c.includes('another fee section')));
  assert.equal((await a.api('fee-ledger/'+id)).payments.length,0);
 }finally{await db.end();}
 console.log('PASS changed details, existing and archived case collisions, and cross-fee identity all reported explicitly');
})().catch(e=>{console.error(e);process.exitCode=1});
