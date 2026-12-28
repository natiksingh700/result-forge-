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

test('Admin correction replaces existing exam only and preserves newest result, without creating another exam',()=>{
 const {correctExisting}=require('../staff-marks'),student={classSection:'5TH'},x={classKey:'5TH',examName:'Midterm',termName:'Term - 1',sessionYear:'2026-2027'},policy={min:33,aggregate:35,required:true,rules:''};
 const mid=snapshot(student,x,['Math','Art'],new Map([['MATH',{mark_value:'80'}],['ART',{mark_value:'A+'}]]),policy,'');
 const final=snapshot(student,{...x,examName:'Final'},['Math','Art'],new Map([['MATH',{mark_value:'100'}],['ART',{mark_value:'A+'}]]),policy,'');
 const prior=mergeResult({...mid},student,final),corrected=correctExisting(prior,student,x,new Map([['MATH','90']]));
 assert.equal(Object.keys(corrected.savedResults).length,2);assert.equal(corrected.examName,'Final');assert.equal(corrected.grandTotal,100);assert.equal(corrected.savedResults[resultKey(mid)].grandTotal,90);
 assert.throws(()=>correctExisting(prior,student,x,new Map([['MATH','']])),/saved result/);
});
