(()=>{
'use strict';
const currency=n=>Number(n).toLocaleString('en-IN',{style:'currency',currency:'INR',minimumFractionDigits:2,maximumFractionDigits:2});
const titles={school:'School Fee',transport:'Transportation Fee',uniform:'Uniform Fee',exam:'Examination Fee',material:'Material Fee','former-due':'Last Year Due'};
const words=value=>{
 const units='Zero One Two Three Four Five Six Seven Eight Nine Ten Eleven Twelve Thirteen Fourteen Fifteen Sixteen Seventeen Eighteen Nineteen'.split(' '),tens='- - Twenty Thirty Forty Fifty Sixty Seventy Eighty Ninety'.split(' ');
 function say(n){if(n<20)return units[n];for(const [size,label] of [[10000000,'Crore'],[100000,'Lakh'],[1000,'Thousand'],[100,'Hundred'],[10,'']])if(n>=size)return (label?say(Math.floor(n/size))+' '+label:tens[Math.floor(n/10)])+(n%size?' '+say(n%size):'');}
 const p=Math.round(Number(value)*100);return say(Math.floor(p/100))+' Rupees'+(p%100?' and '+say(p%100)+' Paise':'')+' Only';
};
const fmtMonth=m=>/^\d{4}-\d{2}$/.test(m||'')?new Date(m+'-01T12:00:00Z').toLocaleDateString('en-IN',{month:'long',year:'numeric',timeZone:'UTC'}):m;
const fmtDate=d=>/^\d{4}-\d{2}-\d{2}/.test(d||'')?new Date(String(d).slice(0,10)+'T12:00:00Z').toLocaleDateString('en-IN',{day:'2-digit',month:'short',year:'numeric',timeZone:'UTC'}):d;
const safeImage=data=>typeof data==='string'&&/^data:image\/(png|jpeg|webp|jpg);base64,[a-zA-Z0-9+/=]+$/.test(data);
const adminLoad=async p=>{
 const query=new URLSearchParams({type:p.type});if(p.id!=null)query.set('id',p.id);if(p.receipt_no)query.set('receipt',p.receipt_no);
 const r=await fetch('/api/receipt-document?'+query,{cache:'no-store',headers:{Authorization:'Bearer '+sessionStorage.getItem('authToken')}});
 const j=await r.json();if(!r.ok)throw Error(j.error||'Unable to retrieve receipt.');return j;
};
const css=`
*{box-sizing:border-box}body{font:14px Arial,sans-serif;color:#182c45;background:#edf1f6;margin:0;padding:16px;line-height:1.32}
.toolbar{display:flex;gap:8px;position:sticky;top:0;z-index:2;background:white;border:1px solid #cad3e0;padding:10px;border-radius:8px;align-items:center;flex-wrap:wrap;max-width:800px;margin:0 auto 12px}
button,select{font:inherit;padding:7px 9px;border-radius:5px;border:1px solid #8b9cb1;background:white;color:#182c45}button{background:#173b64;color:white;font-weight:bold;cursor:pointer}
.receipt{background:white;color:#14263a;border:1px solid #8999aa;padding:18px 22px;max-width:780px;margin:0 auto 14px;break-inside:avoid;position:relative}
.brand{display:flex;justify-content:center;align-items:center;gap:12px;text-align:center;border-bottom:1px solid #d7e0e8;padding-bottom:8px;margin-bottom:12px}.brand img{object-fit:contain;max-width:62px;max-height:62px}.brand h1{font-size:20px;margin:0;overflow-wrap:anywhere}.brand p{font-size:11px;margin:3px 0 0}
.heading{display:flex;justify-content:space-between;align-items:center;gap:7px;margin:8px 0 10px}.heading h2{font-size:17px;margin:0}.tag{font-size:10px;letter-spacing:.05em;border:1px solid #a2afbc;padding:4px 6px;white-space:nowrap}.cancel{color:#a8272a;border-color:#a8272a;font-weight:bold}
.grid{display:grid;grid-template-columns:1fr 1fr;gap:2px 16px}.field{min-width:0;padding:5px 0;border-bottom:1px solid #e1e6ee;overflow-wrap:anywhere;display:flex;gap:6px;justify-content:space-between}.field b{flex-shrink:0;max-width:48%;font-size:11px;color:#465974;font-weight:600}.field span{text-align:right;font-size:12px}.full{grid-column:1/-1}.amount{margin:12px 0 7px;padding:11px 10px;border:1px solid #99a9bc;display:flex;justify-content:space-between;align-items:center;gap:7px}.amount strong{font-size:20px}.amount span{font-size:11px}.words{font-size:11px;margin:4px 0}.batch-summary{border:1px solid #b1c3d0;padding:7px 9px;margin:7px 0;font-size:11px;break-inside:avoid}.batch-summary strong{display:block;font-size:13px}.batch-summary p{margin:3px 0}.note{font-size:11px;color:#4b5c70;margin:8px 0}.signature{display:flex;justify-content:space-between;align-items:flex-end;margin-top:14px;font-size:11px}.signature img{max-width:100px;max-height:45px;object-fit:contain}.signature div{text-align:center}.signature span{display:block;padding-top:2px;border-top:1px solid #8d9daf;min-width:90px}.footer{font-size:10px;text-align:center;letter-spacing:.02em;color:#5e6a78;margin-top:13px}.compact .receipt{max-width:148mm;padding:10px 12px}.compact .brand h1{font-size:15px}.compact .brand img{max-width:45px;max-height:45px}.compact .grid{gap:0 10px}.compact .field{padding:3px 0}.compact .heading h2{font-size:14px}.compact .amount{margin:7px 0;padding:8px}.compact .amount strong{font-size:17px}
@media(max-width:440px){body{padding:8px}.receipt{padding:10px}.grid{display:block}.heading h2{font-size:15px}.brand h1{font-size:17px}}
@media print{body{padding:0;background:white}.toolbar,.version-controls{display:none!important}.receipt{width:100%;max-width:none;margin:0 0 10mm;break-inside:avoid;page-break-inside:avoid}.receipt:not(:last-child){break-after:page}.compact .receipt{max-width:none;margin-bottom:0}.grid{display:grid;grid-template-columns:1fr 1fr}.field{break-inside:avoid}}
`;
function render(doc,container,record,version,allocation,duplicate){
 const field=(label,value,full=false)=>{const row=doc.createElement('div');row.className='field'+(full?' full':'');const b=doc.createElement('b'),span=doc.createElement('span');b.textContent=label;span.textContent=value===null||value===undefined||value===''?'Not recorded':String(value);row.append(b,span);return row;};
 const text=(tag,value,cls)=>{const e=doc.createElement(tag);e.textContent=value;if(cls)e.className=cls;return e;};
 const image=key=>{const value=record.assets?.[key];if(!safeImage(value))return null;const i=doc.createElement('img');i.src=value;i.alt='';return i;};
 const f=version.fields||{},s=version.student||{},school=version.school||{};
 container.replaceChildren();
 const brand=text('div','','brand'),logo=image(version.logoKey),brandText=text('div','');if(logo)brand.append(logo);
 brandText.append(text('h1',school.name||'School fee receipt'));if(school.address||school.phone||school.contact)brandText.append(text('p',[school.address,school.phone,school.contact].filter(Boolean).join(' · ')));brand.append(brandText);container.append(brand);
 const current=version.number===record.versions.at(-1).number,cancelled=record.state!=='ACTIVE',derived=allocation?.allocation_view&&current&&!cancelled,heading=text('div','','heading'),fee=f.payment_component==='late_fee'?'Late Fee':titles[record.type]||'Fee';
 heading.append(text('h2',fee+(derived?' Allocation Receipt':' Payment Receipt')),text('span',cancelled?record.state:duplicate?'DUPLICATE COPY':current?'Version '+version.number:'SUPERSEDED · Version '+version.number,'tag'+(cancelled?' cancel':'')));container.append(heading);
 if(cancelled)container.append(text('p','This receipt has been '+record.state.toLowerCase()+'. It is not proof of an active payment. '+(record.cancellation?.reason||''),'note'));
 else if(!current)container.append(text('p','This earlier version has been superseded by a correction.','note'));
 if(version.state==='LEGACY')container.append(text('p','Historical receipt. Details not originally recorded are intentionally omitted.','note'));
 const grid=text('div','','grid');
 grid.append(field('Receipt No.',derived?allocation.allocation_reference:f.receipt_no,true),field('Academic session',f.academic_year),field('Date & time (IST)',[fmtDate(f.payment_date),f.payment_time].filter(Boolean).join(' · ')),field('Student',s.name),field('Class',s.class),field('Father',s.father),field('Admission No.',s.admission),field(record.type==='former-due'||record.feeMode==='annual'?'Fee basis':'Fee month',record.type==='former-due'?'Former student · previous-year collection':record.feeMode==='annual'?'Annual session fee':fmtMonth(derived?allocation.allocated_month:Array.isArray(f.manual_allocations)?null:f.billing_month)||(Array.isArray(f.manual_allocations)?'See corrected allocation':'Not specified')),field('Payment mode',f.payment_mode),field('Transaction reference',f.transaction_id,true));
 if(record.type==='transport')grid.append(field('Transport route',s.route,true));
 if(record.type==='uniform')grid.append(field('Uniform item',f.uniform_item),field('Size / quantity',[f.uniform_size!=null?'Size '+Number(f.uniform_size):'',f.quantity!=null?'Qty '+f.quantity:''].filter(Boolean).join(' · ')));
 if(record.type==='material')grid.append(field('Material item',[f.material_category,f.material_item].filter(Boolean).join(' · ')),field('Quantity',f.quantity));
 if(record.type==='exam')grid.append(field('Exam term',f.exam_term==='half-yearly'?'Half Yearly':f.exam_term==='yearly'?'Yearly':f.exam_term));
 if(f.remarks)grid.append(field('Remarks',f.remarks,true));
 if(version.balance)grid.append(field('Previous outstanding',currency(version.balance.previous)),field('Remaining balance',currency(version.balance.remaining)));
 else grid.append(field('Outstanding / remaining',record.type==='former-due'?'Not recorded · name-only payment':'Not recorded on original receipt',true));
 if(version.balance?.label)grid.append(field('Balance basis',version.balance.label+' at time of issue',true));
 if(Array.isArray(f.manual_allocations)&&f.manual_allocations.length)grid.append(field('Corrected month allocation',f.manual_allocations.map(a=>fmtMonth(a.month)+': '+currency(a.amount)).join(' · '),true));
 if(derived)grid.append(field('Original cash receipt',allocation.original_receipt_no+' · '+currency(allocation.original_amount),true),field('Current allocation',allocation.allocation_breakdown?.map(a=>fmtMonth(a.month)+': '+currency(a.amount)).join(' · '),true));
 const received=derived?allocation.amount:f.amount,batch=version.batch,amount=text('div','','amount');amount.append(text('span',derived?'Amount allocated to this month':batch?'This receipt allocation · '+fee:'Amount received · '+fee),text('strong',currency(received)));
 container.append(grid);
 if(batch?.family){const f=batch.family,box=text('div','','batch-summary');box.append(text('strong','Family payment: '+currency(f.total)),text('p',f.memberCount+' students · This student’s allocated share: '+currency(f.share)),text('p','Family payment reference: '+f.paymentId.slice(-12).toUpperCase()+' · '+(f.mode==='annual'?'Annual':'Monthly')+' family plan'));container.append(box);}
 if(batch&&Array.isArray(batch.parts)){
  const summary=text('div','','batch-summary');
  summary.append(text('strong','Original payment total: '+currency(batch.total)+' · '+fmtDate(batch.date)),text('p','One payment · Reference '+batch.reference+' · '+(batch.time||'')+' IST'));
  if(Number(batch.lateFee)>0)summary.append(text('p','Late fee deducted: '+currency(batch.lateFee)+(batch.lateMonths?.length?' ('+batch.lateMonths.map(x=>fmtMonth(x.month)+': '+currency(x.amount)).join(' · ')+')':'')));
  const regular=batch.parts.filter(x=>x.component!=='late_fee');
  if(regular.length)summary.append(text('p',(record.feeMode==='annual'?'Annual fee amount: ':'Regular fee split: ')+regular.map(x=>(fmtMonth(x.month)||(record.feeMode==='annual'?'Annual session':'Session credit'))+': '+currency(x.amount)).join(' · ')));
  summary.append(text('p','This breakup shows the original payment, not additional cash. Corrections or cancellations are shown on their individual receipts.'));
  container.append(summary);
 }
 container.append(amount,text('p',words(received),'words'));if(derived)container.append(text('p','Allocation document only. Do not count this amount as another cash receipt.','note'));
 if(version.correctedBy||version.reason)container.append(text('p',['Corrected by '+(version.correctedBy||'School office'),version.recordedAt?new Date(version.recordedAt).toLocaleString('en-IN',{timeZone:'Asia/Kolkata'}):'',version.reason].filter(Boolean).join(' · '),'note'));
 const signature=text('div','','signature'),receiver=text('div',''),auth=text('div',''),sig=image(version.signatureKey);
 receiver.append(text('span','Received by '+(version.receiver||'Not recorded')));if(sig)auth.append(sig);auth.append(text('span','Authorized signature'));signature.append(receiver,auth);container.append(signature,text('p','Computer-generated receipt','footer'));
}
window.rfProfessionalReceipt=async function(receipts,options={}){
 const list=Array.isArray(receipts)?receipts:[receipts],w=options.window||window.open('','_blank','width=800,height=900');if(!w||w.closed){alert('Allow pop-ups to view the receipt.');return;}
 const doc=w.document;
 doc.open();doc.write('<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Fee receipt</title></head><body></body></html>');doc.close();
 const node=(tag,value)=>{const e=doc.createElement(tag);if(value!==undefined)e.textContent=value;return e;},style=node('style',css);doc.head.append(style);
 const pageStyle=node('style','@page{size:A4;margin:12mm}');doc.head.append(pageStyle);
 const toolbar=node('div');toolbar.className='toolbar';const preview=node('main');const msg=node('p','Loading original receipt…');doc.body.append(toolbar,preview,msg);
 const size=node('select');size.setAttribute('aria-label','Paper size');for(const [v,t]of [['a4','A4 receipt'],['compact','Compact receipt (A5)']])size.append(new w.Option(t,v));
 const duplicate=node('input');duplicate.type='checkbox';const label=node('label');label.append(duplicate,' Duplicate copy');
 const print=node('button','Print / Save PDF');print.type='button';print.disabled=true;print.onclick=()=>w.print();toolbar.append(size,label,print);
 size.onchange=()=>{doc.body.classList.toggle('compact',size.value==='compact');pageStyle.textContent=size.value==='compact'?'@page{size:A5;margin:8mm}':'@page{size:A4;margin:12mm}';};
 try{
  const records=await Promise.all(list.map(p=>(options.load||adminLoad)(p)));if(w.closed)return;
  msg.remove();const rerenders=[];
  records.forEach((record,index)=>{
   const p=list[index],holder=node('section');holder.className='receipt';const content=node('div'),select=node('select'),controls=node('div');controls.className='version-controls';select.setAttribute('aria-label','Receipt version');
   for(const v of record.versions)select.append(new w.Option('Version '+v.number+' · '+(v.state==='LEGACY'?'Historical':v.state==='CORRECTED'?'Corrected':'Original'),String(v.number)));
   select.value=String(record.versions.at(-1).number);controls.append(select);holder.append(controls,content);preview.append(holder);
   const update=()=>render(doc,content,record,record.versions.find(v=>String(v.number)===select.value),p,duplicate.checked);select.onchange=update;rerenders.push(update);update();
  });duplicate.onchange=()=>rerenders.forEach(f=>f());print.disabled=false;w.focus();
 }catch(e){if(!w.closed){msg.textContent=e.message||'Receipt could not be loaded. Return to the ledger and try again.';toolbar.hidden=true;}}
};
window.rfPrintFormerDue=function(id,w){return window.rfProfessionalReceipt({id,type:'former-due'},{window:w,load:async p=>{const r=await fetch('/api/fee-ledger/last-year-due/former-receipt/'+encodeURIComponent(p.id),{cache:'no-store',headers:{Authorization:'Bearer '+sessionStorage.getItem('authToken')}});const j=await r.json();if(!r.ok)throw Error(j.error||'Unable to retrieve receipt.');return j;}});};
})();
