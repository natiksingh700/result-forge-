const test=require('node:test'),assert=require('node:assert/strict'),assess=require('../results'),{snapshot,mergeResult,resultKey}=require('../staff-marks');
test('numeric, absent and qualitative grades are not converted into invented numerical scores',()=>{
 const a=assess('English:80|Art:A+|Math:90');assert.equal(a.grandTotal,170);assert.equal(a.maxTotalMarks,200);assert.equal(a.percentage,'85.00');assert.equal(a.resultStatus,'Passed');assert.equal(a.rows[1].letter,'A+');
 assert.equal(assess('English:AB|Math:100').resultStatus,'Failed');assert.equal(assess('Art:Grade A|Music:B').resultStatus,'Graded');assert.equal(assess('Art:Grade A|Music:B').percentage,'—');
 for(const mark of ['101','-1','foo','<script>','1e2',''])assert.throws(()=>assess('English:'+mark));
});
test('staff generated snapshot preserves prior exam and student profile',()=>{
 const x={examName:'Final exam',termName:'Term - 2',sessionYear:'2026-2027'},pupil={classSection:'5TH'},marks=new Map([['MATH',{mark_value:'95'}],['ART',{mark_value:'B'}]]),s=snapshot(pupil,x,['Math','Art'],marks,{min:33,aggregate:35,required:true,rules:''},'');
 assert.equal(s.percentage,'95.00');const old={...s,examName:'Midterm',subjectsData:'Math:70',mobileNumber:'1234567890',usesTransport:true};const r=mergeResult(old,pupil,s);assert.equal(Object.keys(r.savedResults).length,2);assert.equal(r.mobileNumber,'1234567890');assert.equal(r.usesTransport,true);assert.equal(r.savedResults[resultKey(s)].subjectsData,'Math: 95 | Art: B');
});
