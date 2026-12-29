(()=>{
'use strict';
const $=id=>document.getElementById(id),home=$('rfAccounts'),year=$('feeRegisterYear');
if(!home||!year)return;
const panel=document.createElement('section'),dialog=document.createElement('dialog');
dialog.className='rf-books-dialog';document.body.append(dialog);
panel.className='rf-books';home.append(panel);
panel.innerHTML=`<style>
.rf-books-dialog{width:min(96vw,1350px);max-height:94vh;padding:0;border:none;border-radius:16px;color:inherit;background:var(--card,#fff)}
.rf-books-dialog::backdrop{background:#12253a99}
.rf-books{padding:18px;border:1px solid #879caf50;border-radius:16px;margin-bottom:20px;background:var(--card,#fff);color:var(--text,#16334b);min-width:0}
.rf-books header,.rf-books .bar{display:flex;gap:10px;align-items:center;flex-wrap:wrap}
.rf-books header{justify-content:space-between}.rf-books h3,.rf-books p{margin:0 0 8px}
.rf-books label{display:grid;font-size:12px;gap:4px;min-width:112px;flex:1}
.rf-books :is(select,input,button){font:inherit;min-width:0;width:100%;padding:9px;border:1px solid #7893ae61;border-radius:8px;color:inherit;background:transparent}
.rf-books button{cursor:pointer;font-size:13px;font-weight:600;width:auto}.rf-books button:hover{background:#16877c22}
.rf-books .cards{display:grid;gap:8px;grid-template-columns:repeat(auto-fit,minmax(min(145px,100%),1fr));margin:12px 0}
.rf-books .cards div{background:#5587a511;padding:10px;border-radius:10px;font-size:12px}
.rf-books .cards strong{display:block;font-size:18px;margin-top:5px;overflow-wrap:anywhere}
.rf-books .cards div:first-child{color:white;background:#116960}
.rf-books .scroll{max-height:48vh;overflow:auto;margin:12px 0}
.rf-books table{width:100%;border-collapse:separate;border-spacing:0;font-size:13px}
.rf-books :is(th,td){padding:10px;text-align:left;white-space:nowrap;border-bottom:1px solid #90a8bc44}
.rf-books th,.rf-books tfoot td{position:sticky;background:#183d56;color:white;top:0;z-index:1}
.rf-books tfoot td{top:auto;bottom:0}.rf-books tbody tr:hover{background:#37988915}
.rf-books small{display:block;line-height:1.6}.rf-books [hidden]{display:none!important}
.rf-books .msg{font-size:13px;padding-top:6px}
@media(max-width:540px){.rf-books{padding:10px}.rf-books .cards{grid-template-columns:1fr 1fr}.rf-books .cards strong{font-size:16px}}
</style>
<header><h3>Fee overview</h3><div class="bar"><button data-closeyear hidden>Close session</button><button data-refresh>Refresh</button><button data-close hidden>Close</button></div></header>
<div class="bar"><label>Session<select data-session></select></label><label>Class<select data-class></select></label><label style="flex:2">Student or parent<input data-search type="search" placeholder="Name, admission no. or ID"></label></div>
<p class="msg" data-msg role="status"></p><div data-main hidden>
<div class="cards" data-summary></div>
<details><summary>Fee breakdown &amp; payment status</summary><div class="cards" data-details></div></details>
<hr style="opacity:.2"><h3>Collections</h3><small>Date and mode filter cash received. Student balances always cover the full session.</small>
<div class="bar"><label>From<input data-from type="date"></label><label>To<input data-to type="date"></label><label>Mode<select data-mode></select></label><label>Fee type<select data-kind><option value="">All fees</option><option>School</option><option>Transport</option></select></label><button data-clear>Clear filters</button></div>
<div class="cards" data-cash></div>
<details data-report><summary>Open register &amp; reports</summary><div class="bar" style="margin-top:10px"><label>Report<select data-view></select></label><label>Download<select data-format><option>CSV</option><option>XLSX</option><option>JSON</option></select></label><button data-export>Export</button><button data-print>Print / PDF</button></div><div class="scroll"></div><div class="bar"><button data-prev>Previous</button><span data-page></span><button data-next>Next</button></div></details></div>`;
const el=k=>panel.querySelector('[data-'+k+']'),v=k=>el(k).value;
const fmt=n=>Number(n).toLocaleString('en-IN',{style:'currency',currency:'INR',minimumFractionDigits:0,maximumFractionDigits:2});
const sum=(rows,k)=>rows.reduce((n,r)=>n+Math.round(Number(r[k]||0)*100),0)/100;
const node=(tag,t)=>Object.assign(document.createElement(tag),{textContent:t});
function options(key,values,label){
 const s=el(key),old=s.value;
 s.replaceChildren(...(label?[new Option(label,'')]:[]),...values.map(x=>new Option(x,x)));
 if([...s.options].some(o=>o.value===old))s.value=old;
}
options('view',['Student register','Outstanding','Advances','Previous dues','Discounts','Transactions','Daily','Monthly','Yearly','By mode','By class','By student','By staff','By fee type','Cancelled receipts','Refunds']);
const cards=(key,pairs)=>el(key).replaceChildren(...pairs.map(([a,b])=>{const d=node('div',a);d.append(node('strong',b));return d;}));
let payload,seq=0,page=0,rows=[],columns=[],amounts=[],owner='',request='',key='';
function render(){
 if(!payload)return;
 const query=v('search').trim().toLowerCase(),today=window.rfReceiptClock().date;
 const people=payload.students.filter(r=>(!v('class')||v('class')===r.class)&&[r.id,r.name,r.father,r.admission,r.class].join(' ').toLowerCase().includes(query));
 const byId=new Map(people.map(r=>[r.id,r])),live=people.filter(r=>!r.archived);
 const matches=r=>byId.has(r.student_id)&&(!v('mode')||v('mode')===r.mode)&&(!v('kind')||v('kind')===r.kind)&&(!v('from')||r.date>=v('from'))&&(!v('to')||r.date<=v('to'));
 const items=payload.entries.filter(matches);
 cards('summary',[['Collected',fmt(sum(people,'paid'))],['Outstanding',fmt(sum(people,'remaining'))],['Net fee',fmt(sum(people,'net'))],['Advance',fmt(sum(people,'advance'))],['Students',live.length],['Classes',new Set(live.map(r=>r.class)).size]]);
 cards('details',[['School opening',fmt(sum(people,'opening'))],['Transport opening',fmt(sum(people,'transport'))],['Total opening',fmt(sum(people,'opening')+sum(people,'transport'))],['Previous dues',fmt(sum(people,'previous'))],['Prior credit',fmt(sum(people,'credit'))],['Late fee',fmt(sum(people,'extra'))],['Discount',fmt(sum(people,'discount'))],['Gross fee',fmt(sum(people,'gross'))],...['Fully Paid','Partially Paid','Unpaid','Advance Paid','No Fee Assigned'].map(s=>[s,live.filter(r=>r.status===s).length])]);
 cards('cash',[['Selected receipts',fmt(sum(items,'amount'))],...[[10,'Today'],[7,'This month'],[4,'Calendar year']].map(([len,name])=>[name,fmt(sum(items.filter(r=>r.date.startsWith(today.slice(0,len))),'amount'))])]);
 const view=v('view');
 if(['Student register','Outstanding','Advances','Previous dues','Discounts'].includes(view)){
  columns=['Student','Class','ID','Admission','Father','School','Transport','Late fee','Gross','Discount','Net','Paid','Due','Advance','Status','Receipts','Last payment','Previous dues','Prior credit'];
  amounts=[5,6,7,8,9,10,11,12,13,17,18];
  rows=people.filter(r=>view==='Student register'||r[{'Outstanding':'remaining','Advances':'advance','Previous dues':'previous','Discounts':'discount'}[view]]>0).map(r=>[r.name,r.class,r.id,r.admission,r.father,r.opening,r.transport,r.extra,r.gross,r.discount,r.net,r.paid,r.remaining,r.advance,r.review||r.unresolved||r.archived?'Review':r.status,r.count,r.last,r.previous,r.credit]);
 }else if(['Transactions','Cancelled receipts','Refunds'].includes(view)){
  columns=['Date','Receipt','Student','Class','Fee type','Mode','Amount','State','Reason'];amounts=[6];
  const list=view==='Transactions'?items:payload.reversals.filter(r=>matches(r)&&r.state===(view==='Refunds'?'REFUNDED':'CANCELLED'));
  rows=list.map(r=>[r.date,r.receipt,r.name||byId.get(r.student_id).name,r.class||byId.get(r.student_id).class,r.kind,r.mode,Number(r.amount),r.state||'Received',r.reason]);
 }else{
  columns=[view,'Receipts','Collected'];amounts=[2];
  const grouped=new Map();
  for(const r of items){
   const s=byId.get(r.student_id),label=({'By class':s.class,'By student':s.name+' · '+s.id,'By mode':r.mode,'By staff':r.receiver||'Not recorded','By fee type':r.kind})[view]||r.date.slice(0,({Daily:10,Monthly:7,Yearly:4})[view]);
   const group=grouped.get(label)||[label,0,0];group[1]++;group[2]=(Math.round(group[2]*100)+Math.round(r.amount*100))/100;grouped.set(label,group);
  }
  rows=[...grouped.values()];
 }
 page=Math.min(page,Math.max(0,Math.ceil(rows.length/50)-1));
 const footer=columns.map((_,i)=>!i?'Total':amounts.includes(i)?sum(rows,i):'');
 function table(print=false){
  const t=node('table',''),head=t.createTHead().insertRow(),body=t.createTBody();
  columns.forEach(c=>head.append(node('th',c)));
  for(const row of print?rows:rows.slice(page*50,page*50+50)){
   const tr=body.insertRow();
   row.forEach((value,i)=>{
    const td=tr.insertCell();td.textContent=amounts.includes(i)?fmt(value):value??'—';
    if(columns[0]!=='Student'){
     if(!print&&i===1&&['Transactions','Cancelled receipts','Refunds'].includes(view)){
      const btn=node('button',String(value||'Receipt'));td.replaceChildren(btn);
      btn.onclick=()=>window.rfProfessionalReceipt({type:String(row[4]||'School').toLowerCase(),receipt_no:value});
     }
     return;
    }
    const s=byId.get(row[2]);
    if(i===14)td.style.color=({'Fully Paid':'#15803d','Unpaid':'#dc2626','Partially Paid':'#b45309','Advance Paid':'#2563eb'})[value]||'#64748b';
    if(i===9)for(const m of s.months)td.append(node('small',m.kind+' · '+window.rfCalendar.monthLabel(Number(m.month))+' '+fmt(m.amount)+(m.approval?' · '+m.approval.category+' · '+m.approval.reason:'')));
    if(amounts.includes(i)&&!print){
     const btn=node('button',td.firstChild.textContent);td.firstChild.replaceWith(btn);
     btn.onclick=()=>alert([s.name+' · '+s.class,'School '+fmt(s.opening),'Transport '+fmt(s.transport),'Previous dues '+fmt(s.previous),'Prior credit '+fmt(s.credit),'Late fee '+fmt(s.extra),'Discount '+fmt(s.discount),'Net '+fmt(s.net),'Paid '+fmt(s.paid),'Due '+fmt(s.remaining),'Advance '+fmt(s.advance),...payload.entries.filter(r=>r.student_id===s.id).map(r=>r.date+' · '+r.receipt+' · '+r.mode+' · '+fmt(r.amount))].join('\n'));
    }
   });
  }
  const foot=t.createTFoot().insertRow();footer.forEach((x,i)=>foot.insertCell().textContent=amounts.includes(i)?fmt(x):x);
  return t;
 }
 panel.querySelector('.scroll').replaceChildren(table());
 el('page').textContent=rows.length? (page*50+1)+'–'+Math.min(rows.length,page*50+50)+' of '+rows.length:'No matching records';
 el('prev').disabled=!page;el('next').disabled=(page+1)*50>=rows.length;
 el('print').onclick=()=>{
  const w=window.open('','_blank');if(!w)return alert('Allow pop-ups to print.');
  w.document.head.append(node('style','@page{size:landscape}table{border-collapse:collapse;font:10px Arial;width:100%}td,th{border:1px solid #aaa;padding:4px}small{display:block}'));
  w.document.body.append(node('h3',view+' · '+v('session')+' · '+v('class')),table(true));w.print();
 };
 el('export').onclick=()=>{
  const name='Fees-'+payload.year+'-'+view,format=v('format'),data=[columns,...rows,footer];
  if(format==='XLSX'){
   if(!window.XLSX)return alert('Spreadsheet export unavailable. Choose CSV or JSON.');
   const wb=XLSX.utils.book_new();XLSX.utils.book_append_sheet(wb,XLSX.utils.aoa_to_sheet(data),'Fees');return XLSX.writeFile(wb,name+'.xlsx');
  }
  const content=format==='JSON'?JSON.stringify(rows.map(row=>Object.fromEntries(columns.map((c,i)=>[c,row[i]])))):'\ufeff'+data.map(row=>row.map(x=>'"'+String(x??'').replace(/^([\s]*[=+@-])/,"'$1").replaceAll('"','""')+'"').join(',')).join('\r\n');
  const a=node('a','');a.href=URL.createObjectURL(new Blob([content]));a.download=name+'.'+format.toLowerCase();a.click();setTimeout(()=>URL.revokeObjectURL(a.href),1000);
 };
}
async function load(force=false){
 const token=sessionStorage.getItem('authToken');
 if(owner!==token){owner=token;payload=null;key='';seq++;el('main').hidden=true;el('search').value='';el('class').replaceChildren();el('mode').replaceChildren();}
 if(!token||!panel.getClientRects().length)return;
 const y=Number(v('session').slice(0,4))||window.rfCalendar.startYear();
 if(!force&&request===token+y)return;
 request=token+y;
 const version=++seq;
 if(payload?.year!==y){el('main').hidden=true;el('msg').textContent='Loading session…';}
 try{
  const data=await window.rfFeeRequest('/api/fee-ledger/overview?year='+y,{headers:{Authorization:'Bearer '+token}});
  if(version!==seq||token!==sessionStorage.getItem('authToken'))return;
  const fresh=JSON.stringify(data);
  el('msg').textContent=(data.schoolOnly?'School only':'School + transport')+' · '+data.year+'–'+(data.year+1)+' · Updated '+window.rfReceiptClock().time+' IST'; const review=data.students.filter(s=>s.admissionProration?.prorationReview).length;if(review)el('msg').textContent+=' · '+review+' admission fee review(s): saved discount exceeds the prorated opening. Existing charge preserved.';
  if(key!==fresh){
   payload=data;key=fresh;
   const years=[...new Set([data.year,...(data.sessions||[]),window.rfCalendar.startYear()])];
   el('session').replaceChildren(...years.map(i=>new Option(i+'–'+(i+1))));
   options('class',[...new Set(data.students.map(s=>s.class))].sort((a,b)=>a.localeCompare(b,'en',{numeric:true})),'All classes');
   options('mode',[...new Set([...data.entries,...data.reversals].map(r=>r.mode))].sort(),'All modes');
   render();
  }
  el('closeyear').hidden=data.schoolOnly||data.year>=window.rfCalendar.startYear()||sessionStorage.currentUser==='demo@school.com';
  el('closeyear').textContent=data.closed?'Reopen session':'Close session & carry balances';
  el('main').hidden=false;
 }catch(e){if(version===seq){el('msg').textContent=e.message;el('main').hidden=true;}}
 finally{if(version===seq)request='';}
}
function sync(){
 const y=Number(year.value)||window.rfCalendar.startYear();
 const years=[...new Set([y,...Array.from(year.options,x=>Number(x.value)),...(payload?.sessions||[]),window.rfCalendar.startYear()])].filter(Boolean);
 el('session').replaceChildren(...years.map(i=>new Option(i+'–'+(i+1))));
 load();
}
panel.oninput=e=>{page=0;if(e.target===el('session')){
 const y=v('session').slice(0,4);
 if(!dialog.open&&year.value!==y){year.value=y;year.dispatchEvent(new Event('change'));}
 load(true);
}else render();};
el('clear').onclick=()=>{for(const k of ['search','class','from','to','mode','kind'])el(k).value='';page=0;render();};
el('closeyear').onclick=async()=>{
 const year=payload.year;
 const send=confirm=>window.rfFeeRequest('/api/fee-ledger/session-close',{method:'PUT',headers:{Authorization:'Bearer '+sessionStorage.getItem('authToken'),'Content-Type':'application/json'},body:JSON.stringify({year,confirm})});
 el('closeyear').disabled=true;
 try{
  const p=await send();
  if(!confirm([p.action+' '+year+'–'+(year+1)+' for ALL '+p.students+' students?',p.action==='Close'?'Lock payments and carry balances to the next session.':'Unlock payments and remove these balances from the next session.','Dues '+fmt(p.dues/100)+' · Credit '+fmt(p.credits/100),'No collections will be added.'].join('\n')))return;
  await send(p.revision);await load(true);window.dispatchEvent(new Event('resultForge:activity-updated'));
 }catch(e){alert(e.message);}finally{el('closeyear').disabled=false;}
};
el('refresh').onclick=()=>load(true);el('next').onclick=()=>{page++;render();};el('prev').onclick=()=>{page--;render();};
$('rfReportFees').onclick=()=>{dialog.append(panel);el('close').hidden=false;el('report').open=true;dialog.showModal();sync();};
el('close').onclick=()=>dialog.close();dialog.onclose=()=>{home.append(panel);el('close').hidden=true;sync();};
year.addEventListener('change',sync);
new MutationObserver(()=>{if(!dialog.open&&home.getClientRects().length)sync();}).observe($('feeManagerView'),{attributes:true,attributeFilter:['class']});
new MutationObserver(()=>{if(!dialog.open&&home.getClientRects().length)sync();}).observe($('feeFoldersView'),{attributes:true,attributeFilter:['class']});
window.addEventListener('resultForge:activity-updated',()=>load(true));
window.addEventListener('focus',()=>load());
setInterval(()=>{if(!document.hidden)load();},30000);
sync();
})();

// Dedicated previous-session due register. Payments use the existing receipt
// endpoints; reporting therefore reads the same payment, not a second entry.
(()=>{
'use strict';
const root=document.getElementById('lastYearDueView');if(!root)return;
const $=id=>document.getElementById(id),node=(tag,text,cls)=>{const el=document.createElement(tag);if(text!=null)el.textContent=text;if(cls)el.className=cls;return el;};
const fmt=n=>'₹'+Number(n||0).toLocaleString('en-IN',{maximumFractionDigits:2});
const label=k=>k==='transport'?'Transport fee':'School fee';
const active=()=>!$('feeManagerView').classList.contains('hidden')&&!root.classList.contains('hidden')&&$('navLastYearDueBtn').getAttribute('aria-current')==='page';
const request=(path,opts={},idempotent=false)=>window.rfFeeRequest(path,{...opts,headers:{Authorization:'Bearer '+sessionStorage.getItem('authToken'),'Content-Type':'application/json',...opts.headers}},{idempotent});
let data,sequence=0,pending=false,account='';
root.innerHTML=`<header class="page-title"><h2>Last Year Due</h2><p>Previous academic session only. Collect old dues using the actual receipt date. Payments appear in Daily Reports &amp; Entry automatically.</p></header>
<div class="form-row" style="align-items:end"><label>Search student <input id="rfPriorSearch" type="search" placeholder="Name, class, parent or ID"></label><button type="button" class="btn-secondary" id="rfPriorRefresh">Refresh</button></div>
<p id="rfPriorStatus" role="status"></p><div class="stats-grid" id="rfPriorStats"></div>
<details id="rfPriorLegacy" class="option-card hidden" style="padding:14px;margin:14px 0"><summary>Add verified old due (missing historical record only)</summary><p>Enter only a confirmed unpaid amount from last year. This creates an old opening balance, not a receipt. Existing historical charges and receipts cannot be overwritten here.</p>
<form id="rfPriorLegacyForm" class="form-row" style="align-items:end"><label>Student<select name="studentId" required></select></label><label>Fee type<select name="kind" required></select></label><label>Verified unpaid amount (₹)<input name="amount" type="number" min="0.01" max="100000000" step="0.01" required></label><button class="btn-primary" type="submit">Add Previous Due</button></form></details>
<section class="option-card" id="rfFormerDueSection" style="padding:14px;margin:14px 0"><h3>Former students · Last Year Due</h3><p>Set verified total old fees and record actual payments by name. Due is calculated automatically; no current student account is created.</p><div id="rfFormerDueList"></div></section>
<div id="rfPriorStudents" style="display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,260px),1fr));gap:10px;margin:14px 0"></div>
<section class="option-card hidden" id="rfPriorCollect" style="padding:16px;margin:14px 0"><h3 id="rfPriorCollectTitle"></h3><p id="rfPriorCollectInfo"></p>
<form id="rfPriorPaymentForm" class="form-row"><label>Actual amount (₹)<input type="number" min="0.01" step="0.01" name="amount" required></label><label>Actual date<input type="date" name="paymentDate" required></label><label>Time<input type="time" name="paymentTime" required></label><label>Payment mode<select name="paymentMode">${['Cash','UPI','PhonePe','Google Pay','Paytm','Bank Transfer','Cheque','Card','Other'].map(x=>'<option>'+x+'</option>').join('')}</select></label><label>Reference (optional)<input name="transactionId" maxlength="120"></label><label>Remarks (optional)<input name="remarks" maxlength="500"></label><button type="submit" class="btn-primary">Save Payment &amp; Generate Receipt</button><button type="button" class="btn-secondary" id="rfPriorCancel">Cancel</button></form></section>`;
let selected=null;
const paymentForm=$('rfPriorPaymentForm'),legacyForm=$('rfPriorLegacyForm');
function status(text){$('rfPriorStatus').textContent=text;}
function card(label,value){const c=node('div',null,'stat-card'),d=node('div',null,'stat-details');d.append(node('span',label,'stat-label'),node('strong',value,'stat-value'));c.append(d);return c;}
function closeForm(){$('rfPriorCollect').classList.add('hidden');selected=null;paymentForm.reset();delete paymentForm.dataset.requestId;}
function showCollect(s,k){
 if(pending||!data||data.closed||s.archived)return;
 const due=k==='school'?s.schoolDue:s.transportDue;if(due<=0)return;
 selected={id:s.id,kind:k,due,year:data.academicYear,name:s.name};
 $('rfPriorCollectTitle').textContent=s.name+' · '+label(k);$('rfPriorCollectInfo').textContent='Session '+selected.year+' · Previous due '+fmt(due)+' · Receipt date is today by default.';
 paymentForm.reset();const clock=window.rfReceiptClock();paymentForm.elements.amount.value=due;paymentForm.elements.amount.max=due;paymentForm.elements.paymentDate.value=clock.date;paymentForm.elements.paymentDate.min=window.rfCalendar.startDate(data.year);paymentForm.elements.paymentDate.max=clock.date;paymentForm.elements.paymentTime.value=clock.time;paymentForm.dataset.requestId=crypto.randomUUID();
 $('rfPriorCollect').classList.remove('hidden');$('rfPriorCollect').scrollIntoView({block:'nearest'});
}
function kinds(){
 const s=data?.candidates.find(r=>r.id===legacyForm.elements.studentId.value);
 legacyForm.elements.kind.replaceChildren(...(!s?[]:['school','transport'].filter(k=>s[k]).map(k=>new Option(label(k),k))));
}
function render(){
 if(!data)return;
 const rows=data.students,search=$('rfPriorSearch').value.toLowerCase().trim(),shown=rows.filter(r=>[r.name,r.class,r.father,r.id,r.admission].join(' ').toLowerCase().includes(search));
 const total=rows.reduce((n,r)=>n+Math.round((r.schoolDue+r.transportDue)*100),0)/100;
 $('rfPriorStats').replaceChildren(card('Session',data.academicYear),card(data.closed?'Original carried balance (not additional due)':'Previous dues',fmt(total)),card('Students',String(rows.length)));
 if(data.closed)status('This session was closed and its balance is carried forward. It is already included in the following session; do not collect it twice. Reopen the old session in School Fee → Fee Overview before receiving a historical payment.');
 else status('Dues are calculated automatically from recorded previous-year liabilities, receipts and discounts.'+(data.schoolOnly?' Transportation is locked.':''));
 const grid=$('rfPriorStudents');grid.replaceChildren();
 for(const r of shown){
  const tile=node('article',null,'option-card');tile.style.padding='14px';tile.append(node('h3',r.name),node('p',[r.class,r.father&&'Father: '+r.father,r.admission&&'Admission: '+r.admission].filter(Boolean).join(' · '),'mr-hint'));
  for(const k of ['school','transport']){
   const amt=k==='school'?r.schoolDue:r.transportDue;if(!amt)continue;
   const line=node('div',null,'form-row');line.style.alignItems='center';line.append(node('strong',label(k)+' · '+fmt(amt)));
   const b=node('button',data.closed?'Carried forward':r.archived?'Archived':r.review?'Review balance':'Receive '+label(k),'btn-primary');b.type='button';b.dataset.priorReceive=k;b.dataset.studentId=r.id;b.disabled=data.closed||r.archived||r.review;b.onclick=()=>showCollect(r,k);line.append(b);tile.append(line);
  }
  if(r.review)tile.append(node('p','Historical balance needs review. Check original records before collecting.','mr-hint'));
  grid.append(tile);
 }
 if(!shown.length)grid.append(node('p',search?'No matching students.':'No students with outstanding recorded previous-year fees.'));
 const former=(data.formerCollections||[]),formerAccounts=data.formerAccounts||[],formerList=$('rfFormerDueList');formerList.replaceChildren();
 const matches=text=>!search||String(text||'').toLowerCase().includes(search);
 const linked=new Set(formerAccounts.map(a=>String(a.id)));
 const updateTotal=async(a,legacy=false)=>{
  if(pending)return;
  const start=legacy?String(Number(a.amount)):String(Number(a.total));
  const amount=prompt('Enter the verified total old fee for '+a.name+' (₹). Amount already received stays unchanged.',start);
  if(amount===null)return;
  if(!/^\d{1,10}(?:\.\d{1,2})?$/.test(amount.trim())||Number(amount)<=0||Number(amount)<Number(legacy?a.amount:a.paid))return status('Total old fee cannot be below the amount already received.');
  pending=true;
  try{if(legacy)await request('/api/fee-ledger/last-year-due/former-account',{method:'POST',body:JSON.stringify({requestId:crypto.randomUUID(),legacyPaymentId:a.id,academicYear:data.academicYear,name:a.name,total:amount,amount:0})},true);
   else await request('/api/fee-ledger/last-year-due/former-account/'+encodeURIComponent(a.id),{method:'PUT',body:JSON.stringify({total:amount,expectedTotal:a.total})});
   window.dispatchEvent(new Event('resultForge:activity-updated'));await load();
  }catch(e){status(e.message);}finally{pending=false;}
 };
 for(const a of formerAccounts.filter(a=>matches(a.name))){
  const card=node('article',null,'option-card');card.style.padding='12px';card.style.margin='8px 0';card.dataset.formerAccount=a.id;
  card.append(node('h4',a.name),node('p',a.academicYear+' · ID '+String(a.id).slice(0,6),'mr-hint'));
  const amounts=node('div',null,'form-row');for(const [title,value,attr] of [['Total old fee',a.total,'total'],['Received',a.paid,'paid'],['Remaining due',a.remaining,'remaining']]){
   const box=node('div',null,'stat-card');box.style.flex='1 1 120px';box.dataset.formerAmount=attr;box.append(node('span',title,'stat-label'),node('strong',fmt(value),'stat-value'));amounts.append(box);}
  card.append(amounts);const b=node('button','Edit total','btn-secondary');b.type='button';b.onclick=()=>updateTotal(a);card.append(b);
  const history=node('details');history.append(node('summary','Payment history'));
  const payments=former.filter(r=>String(r.formerDueAccountId)===String(a.id));
  for(const r of payments)history.append(node('p',fmt(r.amount)+' · '+r.date+' · '+r.mode+(r.reference?' · '+r.reference:'')));
  if(!payments.length)history.append(node('p','No payment received yet.','mr-hint'));card.append(history);formerList.append(card);
 }
 // Preserve existing name-only cash entries that predate the total setting,
 // and link an exact selected payment only when the user supplies its total.
 for(const r of former.filter(r=>!linked.has(String(r.formerDueAccountId))&&matches([r.name,r.date,r.reference,r.notes].join(' ')))){
  const row=node('div',null,'form-row');row.style.alignItems='center';row.append(node('strong',r.name+' · Received '+fmt(r.amount)),node('small',r.date+' · '+r.mode+' · Total not set; remaining unknown','mr-hint'));const b=node('button','Set total old fee','btn-secondary');b.type='button';b.onclick=()=>updateTotal(r,true);row.append(b);formerList.append(row);
 }
 if(!formerList.childElementCount)formerList.append(node('p',search?'No matching former students.':'No former-student balances for this session. Add one from Daily Reports & Entry → Add Entry → Last Year Due · Former student.'));
 const candidates=data.candidates||[],old=legacyForm.elements.studentId.value;
 $('rfPriorLegacy').classList.toggle('hidden',!candidates.length||data.closed);
 legacyForm.elements.studentId.replaceChildren(new Option('Choose student',''),...candidates.map(s=>new Option(s.name+' · '+s.class+' · '+s.id,s.id)));
 legacyForm.elements.studentId.value=candidates.some(s=>s.id===old)?old:'';kinds();
}
async function load(){
 if(!active())return;
 const token=sessionStorage.getItem('authToken'),user=sessionStorage.currentUser,seq=++sequence;
 if(account!==user){data=null;account=user;closeForm();$('rfPriorSearch').value='';$('rfFormerDueList').replaceChildren();}
 try{if(!data)status('Loading previous session…');const fresh=await request('/api/fee-ledger/last-year-due');if(seq!==sequence||token!==sessionStorage.getItem('authToken')||!active())return;
  data=fresh;render();if(selected&&!pending){const r=data.students.find(x=>x.id===selected.id),due=selected.kind==='school'?r?.schoolDue:r?.transportDue;if(!due||data.closed||!r||r.archived)closeForm();}
 }catch(e){if(seq===sequence){data=null;$('rfPriorStudents').replaceChildren();$('rfPriorStats').replaceChildren();$('rfFormerDueList').replaceChildren();$('rfPriorLegacy').classList.add('hidden');closeForm();status(e.message);}}
}
window.openLastYearDue=()=>{closeForm();data=null;return load();};
$('rfPriorRefresh').onclick=load;$('rfPriorSearch').oninput=render;$('rfPriorCancel').onclick=()=>{if(!pending)closeForm();};legacyForm.elements.studentId.onchange=kinds;
legacyForm.onsubmit=async e=>{
 e.preventDefault();if(pending||!data||data.closed)return;
 const values=Object.fromEntries(new FormData(legacyForm));if(!confirm('Record '+fmt(values.amount)+' verified old due in '+data.academicYear+'? This is not a cash receipt and cannot overwrite existing historical records.'))return;
 pending=true;const b=e.submitter;b.disabled=true;
 try{await request('/api/fee-ledger/last-year-due',{method:'POST',body:JSON.stringify({...values,academicYear:data.academicYear})});legacyForm.reset();$('rfPriorLegacy').open=false;window.dispatchEvent(new Event('resultForge:activity-updated'));await load();}catch(err){status(err.message);}finally{pending=false;b.disabled=false;}
};
paymentForm.onsubmit=async e=>{
 e.preventDefault();if(pending||!selected||!active())return;
 const context={...selected},v=Object.fromEntries(new FormData(paymentForm)),amount=Number(v.amount);
 if(!Number.isFinite(amount)||amount<=0||amount>context.due)return status('Enter an amount not exceeding the outstanding fee.');
 if(!confirm('Receive '+fmt(amount)+' for '+context.name+' against '+context.year+' '+label(context.kind)+'?'))return;
 pending=true;const b=e.submitter;b.disabled=true;const receiptWindow=window.open('','_blank','width=760,height=800');if(receiptWindow)receiptWindow.document.body.textContent='Saving payment…';
 try{
  const type=context.kind,path=type==='school'?'fee-ledger':'transport-ledger',payload={...v,amount,academicYear:context.year,requestId:paymentForm.dataset.requestId,billingMonth:'auto',...(type==='school'?{paymentComponent:'regular',autoBulk:true}:{})};
  const result=await request('/api/'+path+'/'+encodeURIComponent(context.id)+'/payments?compact=1',{method:'POST',body:JSON.stringify(payload)},true);
  const receipts=(result.payments||[result.payment]).map(p=>({...p,type}));
  closeForm();window.dispatchEvent(new Event('resultForge:activity-updated'));await load();
  if(receiptWindow)window.rfProfessionalReceipt(receipts,{window:receiptWindow});else status('Payment saved. Open the previous session Payment History for the receipt.');
 }catch(err){receiptWindow?.close();status(err.message);}finally{pending=false;b.disabled=false;}
};
window.addEventListener('resultForge:activity-updated',()=>{if(active()&&!pending)void load();});window.addEventListener('focus',()=>{if(active()&&!pending)void load();});
})();
