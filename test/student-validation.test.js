'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {validateRoster}=require('../student-validation');
const pupil={id:'1',studentName:'Nia Rao',classSection:'5TH',fatherName:'Rao',motherName:'Meera',admitCardNo:'AB-1'};
const previous=(...rows)=>new Map(rows.map(r=>[r.id,r]));
test('mandatory nonblank name/class, normalized identities and admission IDs',()=>{
    assert.throws(()=>validateRoster([{...pupil,studentName:' \t\n'}]),/Student name is required/);
    assert.throws(()=>validateRoster([{...pupil,classSection:''}]),/Class is required/);
    assert.doesNotThrow(()=>validateRoster([pupil,{...pupil,id:'2',fatherName:'Different',admitCardNo:'002'}]));
    assert.throws(()=>validateRoster([pupil,{...pupil,id:'2',studentName:' NIA  rao ',classSection:' 5th ',fatherName:'RAO',motherName:'MEERA',admitCardNo:'002'}]),/Duplicate student/);
    assert.throws(()=>validateRoster([pupil,{...pupil,id:'2',studentName:'Maya',admitCardNo:' ab -1 '}]),/admission number/);
    assert.throws(()=>validateRoster([pupil,{...pupil,id:'2',studentName:'Maya',admitCardNo:[]}]),/valid admission number/);
    assert.throws(()=>validateRoster([pupil,pupil]),/Duplicate student ID/);
});
test('legacy collisions stay editable; introducing a new collision is rejected',()=>{
    const old2={...pupil,id:'2'};
    const old3={...pupil,id:'3',studentName:'Other',admitCardNo:'AB-3'};
    const old=previous(pupil,old2,old3);
    assert.doesNotThrow(()=>validateRoster([{...pupil,mobileNumber:'999'},old2,old3],old));
    assert.doesNotThrow(()=>validateRoster([pupil,{...old2,studentName:'Repaired',admitCardNo:'AB-2'},old3],old));
    assert.throws(()=>validateRoster([pupil,old2,{...old3,admitCardNo:'AB-1'}],old),/admission number/);
    assert.throws(()=>validateRoster([pupil,old2,{...old3,studentName:'Nia Rao'}],old),/Duplicate student/);
    const blank={...pupil,id:'4',studentName:'',admitCardNo:''};
    assert.doesNotThrow(()=>validateRoster([pupil,blank],previous(pupil,blank)));
    assert.throws(()=>validateRoster([pupil,blank],previous(pupil,blank),{strictId:'4'}),/Student name is required/);
});
