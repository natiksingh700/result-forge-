'use strict';
const assert=require('node:assert/strict'),{randomUUID}=require('node:crypto'),{execFileSync}=require('node:child_process'),fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const s=require('../school-data');
assert.equal(process.env.RF_DISPOSABLE,'yes');
const base='http://127.0.0.1:'+(process.env.RF_TEST_PORT||5091)+'/',date=s.todayInIndia();
(async()=>{
 const email=randomUUID()+'@example.invalid',pass=randomUUID(),sid=randomUUID();let token='';
 async function req(path,method='GET',body){const r=await fetch(base+'api/'+path,{method,headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},body:JSON.stringify(body)});const z=await r.json();assert(r.ok,path+' '+JSON.stringify(z));return z;}
 await req('auth/signup','POST',{email,pass,inviteCode:process.env.SIGNUP_CODE});token=(await req('auth/login','POST',{email,pass})).token;
 await req('students','POST',{students:[{id:sid,studentName:'PDF Test Student',classSection:'5TH',newAdmission:false}]});
 const ref='REFERENCE-012345678901234567890123456789012345678901234567890123456789012345678901234567890123456789-REFEND';
 const notes=('Long realistic payment remarks for print audit and school accounts. '.repeat(5)+'Final note ENDNOTES').trim();
 const cases=[['uniform','Uniform',{uniformSize:30,quantity:2},'quantity','Quantity'],['exam','Exam',{examTerm:'half-yearly'},'examTerm','Exam term'],['material','Material',{materialCategory:'Books',materialItem:'Mathematics practice textbook',quantity:1},'quantity','Quantity']];
 for(const [type,,d] of cases)await req('extra-fees/'+type+'/'+sid+'/payments','POST',{paymentDate:date,paymentTime:'00:00',amount:1234.5,paymentMode:'Bank Transfer',transactionId:ref,remarks:notes,requestId:randomUUID(),...d});
 const {chromium}=require('playwright-core'),browser=await chromium.launch({executablePath:process.env.CHROME,args:[...(await import('@sparticuz/chromium')).default.args,'--no-sandbox']});
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'rf-print-qa-'));
 try{
  const ctx=await browser.newContext({viewport:{width:1366,height:900}});await ctx.route('**/*',r=>r.request().url().startsWith(base)?r.continue():r.abort());await ctx.addInitScript(()=>window.print=()=>{});
  const p=await ctx.newPage();p.setDefaultTimeout(12000);await p.goto(base);await p.fill('#loginEmail',email);await p.fill('#loginPassword',pass);await p.click('#loginForm [type=submit]');await p.waitForSelector('#newStudent');await p.click('#navFeeSectionBtn');
  for(const [type,nav,,lastKey,lastLabel] of cases){
   await p.click('#navShow'+nav+'Btn');if(type==='material')await p.click('[data-material-class="5TH"]');await p.locator('[data-extra-student="'+sid+'"] button').click();await p.click('#extraFeeStudentTransfer');await p.waitForFunction(id=>rfTransferStudent.value===id&&!rfTransferExport.disabled,sid);await p.selectOption('#rfTransferFormat','pdf');
   const [pop]=await Promise.all([p.waitForEvent('popup'),p.click('#rfTransferExport')]);await pop.waitForSelector('table');
   try{
    assert.equal(await pop.locator('th').last().getAttribute('data-column'),lastKey);assert.equal(await pop.locator('th').last().innerText(),lastLabel);
    for(const width of [900,794,600]){
     await pop.setViewportSize({width,height:900});await pop.emulateMedia({media:'print'});
     const g=await pop.evaluate(()=>({viewport:innerWidth,root:document.documentElement.scrollWidth,tableRight:document.querySelector('table').getBoundingClientRect().right,lastRight:[...document.querySelectorAll('th')].at(-1).getBoundingClientRect().right,overflow:[...document.querySelectorAll('th,td')].filter(c=>c.scrollWidth>c.clientWidth+2).map(c=>c.dataset.column)}));
     assert(g.root<=width+1&&g.tableRight<=width+1&&g.lastRight<=width+1,JSON.stringify(g));assert.deepEqual(g.overflow,[],JSON.stringify(g));
    }
    const file=path.join(dir,type+'.pdf');await pop.pdf({path:file,format:'A4',preferCSSPageSize:true});
    const body=execFileSync('pdftotext',['-layout',file,'-'],{encoding:'utf8'});
    assert(body.includes(lastLabel),body);assert(body.includes('1234.50'),body);assert(body.includes('REFEND'),body);assert(body.includes('ENDNOTES'),body);
    if(type==='material')assert(body.includes('textbook'),body);
    // Bounds are PDF points, independent of screen emulation. Every word must
    // remain inside the 10 mm page margins, including the last column.
    const bbox=execFileSync('pdftotext',['-bbox',file,'-'],{encoding:'utf8'});
    const pages=[...bbox.matchAll(/<page width="([^"]+)" height="([^"]+)">([\s\S]*?)<\/page>/g)];
    assert(pages.length>0);
    for(const [,w,h,content] of pages){
     assert(+w>+h,'Wide register did not print on landscape A4.');
     for(const [,x1,y1,x2,y2] of content.matchAll(/<word xMin="([^"]+)" yMin="([^"]+)" xMax="([^"]+)" yMax="([^"]+)"/g))
      assert(+x1>=26&&+x2<=+w-26&&+y1>=26&&+y2<=+h-26,'PDF text outside printable page: '+[w,h,x1,y1,x2,y2].join(','));
    }
    console.log('PASS '+type+' actual A4 landscape PDF: '+lastLabel+', long reference, final notes, all text inside page; screen widths 900/794/600px');
   }finally{await pop.close();await p.click('#rfTransferClose');}
  }
 }finally{await browser.close();fs.rmSync(dir,{recursive:true,force:true});}
})().catch(e=>{console.error(e);process.exitCode=1;});
