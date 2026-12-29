(()=>{
 'use strict';
 const labels={school:'School Fee',transport:'Transport Fee',exam:'Examination Fee',material:'Material Fee',uniform:'Uniform Fee'};
 const node=(tag,text)=>{const e=document.createElement(tag);if(text!==undefined)e.textContent=text;return e;};
 const money=n=>Number(n).toLocaleString('en-IN',{style:'currency',currency:'INR'});
 const field=(title,input)=>{const label=node('label',title);label.style.cssText='display:grid;gap:5px;margin:10px 0';label.append(input);return label;};
 const api=async(path,method='GET',body)=>{const r=await fetch('/api/'+path,{method,headers:{Authorization:'Bearer '+sessionStorage.getItem('authToken'),'Content-Type':'application/json'},body:body?JSON.stringify(body):undefined,cache:'no-store'});const data=await r.json();if(!r.ok)throw Error(data.error||'Could not update payment.');return data;};
 window.rfEditFeeCategory=async function(entry,onSaved){
  if(document.getElementById('rfFeeCategoryDialog'))return;
  const dlg=node('dialog');dlg.id='rfFeeCategoryDialog';dlg.className='rf-portal-dialog';dlg.style.cssText='width:min(440px,calc(100vw - 26px));max-height:90dvh;overflow:auto;padding:20px;border-radius:14px';
  const form=node('form'),summary=node('p',labels[entry.from]+' · '+money(entry.amount)+' · '+entry.date),target=node('select');target.name='to';target.required=true;target.append(new Option('Choose correct fee category',''));for(const [k,v] of Object.entries(labels))if(k!==entry.from)target.append(new Option(v,k));
  const more=node('div'),error=node('p');error.setAttribute('role','alert');error.style.color='var(--danger,#c62828)';
  const actions=node('div');actions.style.cssText='display:flex;gap:10px;justify-content:flex-end;flex-wrap:wrap';const cancel=node('button','Cancel');cancel.type='button';cancel.className='btn-secondary';const save=node('button','Save correction');save.type='submit';save.className='btn-primary';save.disabled=true;actions.append(cancel,save);
  form.append(node('h2','Edit fee category'),summary,field('Correct fee category',target),more,node('p','The actual amount, date, payment mode and voucher stay unchanged. Original receipt is archived and a corrected receipt is generated. Stock and issued items are not deleted.'),error,actions);
  dlg.append(form);document.body.append(dlg);dlg.addEventListener('close',()=>dlg.remove());cancel.onclick=()=>dlg.close();dlg.showModal();
  let seq=0,busy=false;
  const input=(name,type='text',value='')=>{const e=node('input');e.name=name;e.type=type;e.value=value;e.required=true;return e;};
  target.onchange=async()=>{
   const version=++seq,kind=target.value;more.replaceChildren();error.textContent='';save.disabled=!kind;
   if(kind==='exam'){const term=node('select');term.name='examTerm';term.required=true;term.append(new Option('Half Yearly','half-yearly'),new Option('Yearly','yearly'));more.append(field('Exam term',term));}
   if(kind==='uniform'||kind==='material'){
    save.disabled=true;const issue=node('select');issue.name='issueId';issue.append(new Option('General payment (no new stock issue)',''));more.append(field('Existing purchase (optional)',issue));const meta=node('div');more.append(meta);
    const item=input(kind==='uniform'?'uniformItem':'materialItem','text','');const qty=input('quantity','number','1');qty.min='1';qty.max='999';qty.step='1';
    let fields=[field('Item',item),field('Quantity',qty)];if(kind==='uniform'){const size=input('uniformSize','number','');size.min='0.01';size.step='0.01';fields.unshift(field('Size',size));}else fields.unshift(field('Material category',input('materialCategory','text','Books')));
    meta.append(...fields);issue.onchange=()=>{meta.hidden=!!issue.value;for(const e of meta.querySelectorAll('input'))e.disabled=!!issue.value;};
    try{const data=await api('extra-fees/'+kind+'/'+encodeURIComponent(entry.studentId));if(version!==seq)return;for(const i of (kind==='uniform'?data.uniformIssues:data.materialIssues)||[])if(i.academic_year===entry.year)issue.append(new Option(i.item+(kind==='uniform'?' · Size '+i.size:'')+' × '+i.quantity+' · '+money(i.amount),i.id));}catch(e){if(version===seq)error.textContent='Existing purchases unavailable. '+e.message;}finally{if(version===seq)save.disabled=false;}
   }
  };
  dlg.addEventListener('cancel',e=>{if(busy)e.preventDefault();});
  form.onsubmit=async e=>{e.preventDefault();if(busy||!target.value)return;busy=true;save.disabled=cancel.disabled=target.disabled=true;error.textContent='Saving correction…';const values=Object.fromEntries(new FormData(form));values.to=target.value;
   try{const result=await api('fee-category/'+encodeURIComponent(entry.studentId),'POST',{...values,from:entry.from,receipts:entry.receipts,amount:entry.amount});dlg.close();window.dispatchEvent(new Event('resultForge:activity-updated'));try{await onSaved?.(result);}catch(_){}alert('Payment corrected to '+labels[result.to]+'. Total received unchanged.');}
   catch(err){error.textContent=err.message;busy=false;save.disabled=cancel.disabled=target.disabled=false;}
  };
 };
})();
