'use strict';
const assert=require('node:assert/strict'),{randomUUID}=require('node:crypto');
const {Client}=require('pg');
assert.equal(process.env.RF_DISPOSABLE,'yes');
assert.equal(new URL(process.env.DATABASE_URL).hostname,'127.0.0.1');
const origin='http://127.0.0.1:'+(process.env.PORT||5091)+'/',base=origin+'api/';
async function account(){
    const email=randomUUID()+'@example.invalid',pass=randomUUID();let token='';
    async function call(path,method='GET',body,status=200){
        const r=await fetch(base+path,{method,headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},body:JSON.stringify(body)});
        const d=await r.json();
        assert.equal(r.status,status,JSON.stringify({path,method,d}));
        return d;
    }
    await call('auth/signup','POST',{email,pass,inviteCode:process.env.SIGNUP_CODE});
    token=(await call('auth/login','POST',{email,pass})).token;
    return {email,pass,call};
}
(async()=>{
    const a=await account(),b=await account(),s1={id:randomUUID(),studentName:'Duplicate QA',classSection:'5TH',fatherName:'Parent One',motherName:'Parent Two',admitCardNo:'QA 123'},
          s2={...s1,id:randomUUID(),studentName:'Another QA',admitCardNo:'QA 234'};
    const roster=()=>a.call('students');
    const err=await a.call('students','POST',{students:[{...s1,studentName:'  '}]},400);
    assert.match(err.error,/Student name is required/);
    await a.call('students','POST',{students:[{...s1,classSection:' \t'}]},400);
    await a.call('students','POST',{students:[s1]});
    const add=async (s,expected=400)=>a.call('students','POST',{students:[...(await roster()),s]},expected);
    assert.match((await add({...s1,id:randomUUID(),studentName:'  duplicate  qa',classSection:' 5th ',fatherName:' parent one ',motherName:'parent TWO',admitCardNo:'UNIQUE'})).error,/Duplicate student/);
    assert.match((await add({...s2,admitCardNo:'qa123'})).error,/admission number/);
    await add(s2,200);
    assert.equal((await roster()).length,2);
    const patch=async (s,expected=400)=>a.call('students/'+s.id,'PATCH',s,expected);
    assert.match((await patch({...s2,studentName:s1.studentName})).error,/Duplicate student/);
    assert.match((await patch({...s2,admitCardNo:' Q A123 '})).error,/admission number/);
    await patch({...s2,studentName:'  ',admitCardNo:'fresh'});
    await patch({...s2,studentName:'Another QA',admitCardNo:'fresh'},200);
    assert.equal((await roster()).find(r=>r.id===s2.id).admitCardNo,'fresh');
    await b.call('students','POST',{students:[{...s1,id:randomUUID()}]});
    assert.equal((await b.call('students')).length,1); // account-local uniqueness
    await b.call('students/'+s1.id,'PATCH',{...s1,studentName:'Other account'},404);
    // Existing legacy duplicate data (pre-fix) must not block an unrelated update,
    // an ordinary edit to that record, or a correction.
    const db=new Client({connectionString:process.env.DATABASE_URL});await db.connect();
    const oldDup={...s1,id:randomUUID()};
    try{await db.query('INSERT INTO students(id,user_email,"studentName","classSection","fatherName","motherName",dob,subjects,"resultData") VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9)',[oldDup.id,a.email,oldDup.studentName,oldDup.classSection,oldDup.fatherName,oldDup.motherName,'','[]',JSON.stringify({admitCardNo:oldDup.admitCardNo})]);}
    finally{await db.end();}
    let rows=await roster();assert.equal(rows.length,3);
    await a.call('students','POST',{students:rows.map(s=>s.id===s2.id?{...s,mobileNumber:'123'}:s)});
    await patch({...oldDup,mobileNumber:'456'},200);
    await add({...s1,id:randomUUID(),admitCardNo:'new'});
    await patch({...oldDup,studentName:'Repaired QA',admitCardNo:'REPAIRED'},200);
    assert.equal((await roster()).length,3);
    const legacy={...s2,id:randomUUID(),studentName:'New import',admitCardNo:'IMP 1'};
    assert.match((await a.call('migrate','POST',{students:[legacy,{...s1,id:randomUUID()}]},400)).error,/Duplicate student|admission number/);
    assert.equal((await roster()).length,3); // no partial import
    await a.call('migrate','POST',{students:[legacy]});
    assert.equal((await roster()).length,4);
    const replay=await a.call('migrate','POST',{students:[legacy]});assert.equal(replay.migrated,0);
    console.log('PASS backend blank and duplicate student/admission checks, patch, account isolation, legacy duplicate editing/correction, atomic import/replay');
    if(!process.env.CHROME) return;
    const {chromium}=require('playwright-core');const args=(await import('@sparticuz/chromium')).default.args;
    const browser=await chromium.launch({executablePath:process.env.CHROME,args:[...args,'--no-sandbox']});
    try{
        const p=await browser.newPage({viewport:{width:1366,height:900}});await p.route('**/*',route=>route.request().url().startsWith(origin)?route.continue():route.abort());
        await p.goto(origin);await p.fill('#loginEmail',a.email);await p.fill('#loginPassword',a.pass);await p.click('#loginForm button[type=submit]');await p.waitForSelector('#newStudent');
        await p.click('#newStudent');await p.fill('#dbStudentName',' Duplicate   QA ');await p.selectOption('#dbClass','5TH');await p.fill('#dbFatherName',' Parent One ');await p.fill('#dbMotherName','Parent Two');await p.fill('#dbDob','01-01-2016');await p.fill('#dbAdmissionDate',require('../school-data').todayInIndia());await p.check('[name=dbTransport][value=no]');
        const warned=p.waitForEvent('dialog',{timeout:15000}).then(async d=>{const message=d.message();await d.accept();return message;});await p.locator('#addStudentForm button[type=submit]').click({noWaitAfter:true});
        assert.match(await warned,/Duplicate student/);
        assert(await p.locator('#studentDialog').isVisible());
        assert.equal((await roster()).length,4);
        console.log('PASS duplicate UI warning, form retained, no extra student created');
    }finally{await browser.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
