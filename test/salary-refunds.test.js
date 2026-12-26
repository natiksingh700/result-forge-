'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {checkEntryChange,checkFolderDelete}=require('../salary-refunds');
const base={name:'Staff One',staffRef:'ID-1',period:'2026-12',date:'2026-12-10',time:'10:00',amount:'500.00'};
const row=(id,payKind,direction,more={})=>({...base,id,payKind,direction,...more});
const state=(entries,workDates=[])=>({entries,workDates});
const paid=row('salary','salary','out');
const refund=row('refund','refund','in',{amount:'300.01',time:'10:30'});
const fails=fn=>assert.throws(fn,e=>e.status===400&&/cannot exceed actual payments/.test(e.message));

test('refund is bound to a normalized person, exact period and payment kind',()=>{
    fails(()=>checkEntryChange(state([]),'refund',refund));
    assert.doesNotThrow(()=>checkEntryChange(state([paid]),'refund',{...refund,name:' sTAFF  ONE ',staffRef:'id-1'}));
    for(const change of [{staffRef:'ID-2'},{period:'2026-11'},{payKind:'advance-refund'},{period:'2026-12-10'},{amount:'500.01'},{time:'09:59'}])
        fails(()=>checkEntryChange(state([paid]),'refund',{...refund,...change}));
    assert.doesNotThrow(()=>checkEntryChange(state([paid]),'refund',{...refund,amount:'500.00',time:'10:00'}));
    fails(()=>checkEntryChange(state([paid,refund]),'r2',{...refund,id:'r2',amount:'200.00'}));
    assert.doesNotThrow(()=>checkEntryChange(state([paid,refund]),'r2',{...refund,id:'r2',amount:'199.99'}));
});

test('edit and delete cannot invalidate refunds; historical errors remain repairable',()=>{
    fails(()=>checkEntryChange(state([paid,refund]),paid.id,null));
    fails(()=>checkEntryChange(state([paid,refund]),paid.id,{...paid,amount:'300.00'}));
    fails(()=>checkEntryChange(state([paid,refund]),paid.id,{...paid,date:'2026-12-11'}));
    assert.doesNotThrow(()=>checkEntryChange(state([paid,refund]),refund.id,null));
    const legacy=state([refund]);
    fails(()=>checkEntryChange(legacy,refund.id,{...refund,amount:'301.01'}));
    assert.doesNotThrow(()=>checkEntryChange(legacy,refund.id,{...refund,amount:'200.01'}));
    assert.doesNotThrow(()=>checkEntryChange(legacy,refund.id,null));
    assert.doesNotThrow(()=>checkEntryChange(legacy,paid.id,paid));
});

test('eligible date-wise general payments cover salary but not advance; folder deletion checks surviving rows',()=>{
    const general=row('general','','out',{period:''});
    const dateWise={...refund,period:'2026-12-10'};
    const setting={name:base.name,staff_ref:base.staffRef,period:base.date};
    const dailyState=state([general],[setting]);
    assert.doesNotThrow(()=>checkEntryChange(dailyState,dateWise.id,dateWise));
    fails(()=>checkEntryChange(state([general]),dateWise.id,dateWise));
    fails(()=>checkEntryChange(dailyState,dateWise.id,{...dateWise,payKind:'advance-refund'}));
    const both=state([general,dateWise],[setting]);
    fails(()=>checkEntryChange(both,general.id,{...general,salaryExcluded:true}));
    fails(()=>checkFolderDelete(both,[general],[]));
    fails(()=>checkFolderDelete(both,[],[setting]));
    assert.doesNotThrow(()=>checkFolderDelete(both,[general,dateWise],[setting]));
});
