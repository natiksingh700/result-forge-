'use strict';
// Run against a disposable local ResultForge server and never a real school.
const assert=require('node:assert/strict'),{randomUUID}=require('node:crypto');
assert.equal(process.env.RF_DISPOSABLE,'yes');
const base='http://127.0.0.1:'+(process.env.RF_TEST_PORT||5091)+'/api/';
async function account(){
 const email=randomUUID()+'@example.invalid',pass=randomUUID();let token='';
 async function api(path,method='GET',body,status=method==='POST'?201:200){
  const r=await fetch(base+path,{method,headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},body:body===undefined?undefined:JSON.stringify(body)});
  const data=await r.json();
  // Signup/login historically return 200/201 depending on endpoint.
  if(path.startsWith('auth/')&&status===201)assert(r.ok,path+' '+r.status);
  else assert.equal(r.status,status,path+' '+JSON.stringify(data));
  return data;
 }
 await api('auth/signup','POST',{email,pass,inviteCode:process.env.SIGNUP_CODE});
 token=(await api('auth/login','POST',{email,pass})).token;
 return {email,api};
}
(async()=>{
 const {email,api}=await account(),name='Refund Restore QA',date='2026-12-01',period=date.slice(0,7);
 const payout={id:randomUUID(),name,direction:'out',payKind:'salary',period,date,time:'10:00',amount:1000,mode:'Cash',purpose:'Salary',partyType:'staff'};
 const refund={...payout,id:randomUUID(),direction:'in',payKind:'refund',amount:600,time:'11:00',purpose:'Refund'};
 await api('money-report','POST',payout);await api('money-report','POST',refund);
 const backup=await api('school-backup');
 // A legitimate missing refund can be recovered while sufficient actual payout remains.
 await api('money-report/'+refund.id,'DELETE',{version:1});
 const valid=await api('school-restore','POST',backup);
 assert(valid.added>0);assert((await api('money-report')).entries.some(x=>x.id===refund.id));
 // Current corrected payout conflicts with the archived amount; importing the
 // refund alone would create a negative paid balance. No unrelated rows or
 // history may be partly restored on failure.
 await api('money-report/'+refund.id,'DELETE',{version:1});
 await api('money-report/'+payout.id,'PUT',{...payout,version:1,amount:100});
 const before=await api('school-backup');
 const rejected=await api('school-restore','POST',backup,400);
 assert(/cannot exceed actual payments/.test(rejected.error));
 const after=await api('school-backup');
 for(const [table,rows] of Object.entries(before.archive.data))
  assert.deepEqual(after.archive.data[table],rows,table);
 assert.equal((await api('money-report')).entries.find(x=>x.id===payout.id).amount,'100.00');
 assert(!(await api('money-report')).entries.some(x=>x.id===refund.id));
 // Stage a valid backup while feature is available; owner lock applied after
 // staging must still prevent commit. This was a bypass of the exact path check.
 const existing=await api('school-backup');
 const bytes=Buffer.from(JSON.stringify(existing));
 const stage=await api('school-restore/uploads','POST',{requestId:randomUUID(),totalBytes:bytes.length});
 const key='school-restore/uploads/'+stage.uploadId;
 await api(key+'/chunk','POST',{offset:0,data:bytes.toString('base64')});
 let cookie='';
 async function owner(path,method='GET',body){
  const r=await fetch(base+'platform-control/'+path,{method,headers:{Cookie:cookie,'Content-Type':'application/json'},body:body===undefined?undefined:JSON.stringify(body)});
  const j=await r.json();assert(r.ok,path+' '+r.status+' '+JSON.stringify(j));const set=r.headers.get('set-cookie')?.match(/rf_platform_session=[^;,]+/);if(set)cookie=set[0];return j;
 }
 const ownerEmail=process.env.RF_PLATFORM_OWNER_EMAIL,ownerPassword='OwnerFinanceQA-private-password!';
 if((await owner('status')).setupRequired)await owner('setup','POST',{email:ownerEmail,password:ownerPassword,code:process.env.RF_TEST_SETUP_CODE});
 else await owner('login','POST',{email:ownerEmail,password:ownerPassword});
 await owner('lock','PUT',{email,feature:'accounting',locked:true});
 await api('school-restore','POST',existing,423);
 await api(key+'/finish','POST',{},423);
 await owner('lock','PUT',{email,feature:'accounting',locked:false});
 await api(key+'/finish','POST',{});
 await api(key,'DELETE');
 console.log('PASS signed backup restores missing valid refund, rejects merged over-refund atomically, enforces owner lock at staged restore commit and permits retry after unlock.');
 // The same manual income was converted to a fee receipt. Restoring either
 // side of that historical conversion must not double count the cash.
 const {api:finance,email:financeEmail}=await account(),sid=randomUUID();
 await finance('students','POST',{students:[{id:sid,studentName:'Conversion Student',classSection:'5TH',newAdmission:false}]},200);
 const manual={id:randomUUID(),name:'Conversion Student',direction:'in',date,time:'10:00',amount:1000,mode:'Cash',purpose:'Old fee',partyType:'other'};
 await finance('money-report','POST',manual);
 const beforeConversion=await finance('school-backup');
 await owner('lock','PUT',{email:financeEmail,feature:'accounting',locked:true});
 await finance('fee-ledger/'+sid+'/convert-report','POST',{reportEntryId:manual.id,version:1},423);
 await owner('lock','PUT',{email:financeEmail,feature:'accounting',locked:false});
 const converted=await finance('fee-ledger/'+sid+'/convert-report','POST',{reportEntryId:manual.id,version:1});
 const afterConversion=await finance('school-backup');
 const replayOld=await finance('school-restore','POST',beforeConversion);
 assert(replayOld.conflicts.some(x=>x.includes('already converted')));
 await finance('money-report','POST',manual,409);
 let report=(await finance('money-report')).entries;
 assert.equal(report.length,1);assert.equal(report[0].source,'fee');assert.equal(Number(report[0].amount),1000);
 await finance('fee-ledger/'+sid+'/payments/'+converted.payment.id,'DELETE',{reason:'QA conversion cancellation'});
 await finance('school-restore','POST',beforeConversion);
 const replayNew=await finance('school-restore','POST',afterConversion);
 assert(replayNew.conflicts.some(x=>x.includes('original manual income still exists')||x.includes('Reversal status differs')),JSON.stringify(replayNew));
 report=(await finance('money-report')).entries;
 assert.equal(report.length,1);assert.equal(report[0].source,'manual');assert.equal(Number(report[0].amount),1000);
 console.log('PASS pre/post-conversion archive merges and old manual POST retry never double count cash.');
})().catch(e=>{console.error(e);process.exitCode=1;});
