(()=>{'use strict';
const root=document.getElementById('familyFeeView');if(!root)return;
const make=(tag,t,cls)=>{const e=document.createElement(tag);if(t!=null)e.textContent=t;if(cls)e.className=cls;return e;};
const rupee=v=>Number(v||0).toLocaleString('en-IN',{style:'currency',currency:'INR',maximumFractionDigits:2});
const btn=(text,fn,primary=false)=>{const b=make('button',text,primary?'btn-primary':'btn-secondary');b.type='button';b.onclick=fn;return b;};
const api=async(path='',method='GET',body)=>{const r=await fetch('/api/family-fee'+path,{method,cache:'no-store',headers:{Authorization:'Bearer '+sessionStorage.getItem('authToken'),'Content-Type':'application/json'},...(body?{body:JSON.stringify(body)}:{})});const j=await r.json();if(!r.ok)throw Error(j.error||'Family fee could not be loaded.');return j;};
const css=make('style',`
:is(#familyFeeView,#reportFamilyEntry){color:var(--text,#152742)}:is(#familyFeeView,#reportFamilyEntry) .ff-card{background:var(--card,#fff);border:1px solid #8297af55;border-radius:14px;padding:16px;margin:12px 0;min-width:0}
:is(#familyFeeView,#reportFamilyEntry) .ff-line{display:flex;gap:10px;align-items:center;flex-wrap:wrap}:is(#familyFeeView,#reportFamilyEntry) h2,:is(#familyFeeView,#reportFamilyEntry) h3{margin:0 0 10px}
:is(#familyFeeView,#reportFamilyEntry) .ff-fields{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(180px,100%),1fr));gap:12px}:is(#familyFeeView,#reportFamilyEntry) label{display:grid;gap:4px;font-weight:600;font-size:13px;min-width:0}
:is(#familyFeeView,#reportFamilyEntry) input,:is(#familyFeeView,#reportFamilyEntry) select{box-sizing:border-box;min-width:0;width:100%;padding:10px;border:1px solid #8297af77;border-radius:8px;background:var(--card,#fff);color:inherit;font:inherit}
:is(#familyFeeView,#reportFamilyEntry) .ff-picker{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(230px,100%),1fr));max-height:260px;overflow:auto;gap:6px;margin:10px 0}
:is(#familyFeeView,#reportFamilyEntry) .ff-picker label{display:flex;align-items:center;gap:8px;overflow-wrap:anywhere;padding:8px;border-radius:8px;border:1px solid #8297af55}:is(#familyFeeView,#reportFamilyEntry) .ff-picker input{width:18px;height:18px;flex-shrink:0}
:is(#familyFeeView,#reportFamilyEntry) .ff-kpis{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(135px,100%),1fr));gap:8px;margin:12px 0}:is(#familyFeeView,#reportFamilyEntry) .ff-kpis div{background:#7899be15;border-radius:9px;padding:10px;overflow-wrap:anywhere}
:is(#familyFeeView,#reportFamilyEntry) .ff-kpis strong{display:block;font-size:20px;margin-top:5px}:is(#familyFeeView,#reportFamilyEntry) .ff-note{color:var(--text-muted,#64748b);font-size:13px}
:is(#familyFeeView,#reportFamilyEntry) .ff-row{border-bottom:1px solid #8297af55;padding:9px 0;overflow-wrap:anywhere}:is(#familyFeeView,#reportFamilyEntry) .ff-error{color:#dc2626;font-weight:600}:is(#familyFeeView,#reportFamilyEntry) .ff-success{color:#13865e;font-weight:600}
body.dark :is(#familyFeeView,#reportFamilyEntry) .ff-card,[data-theme=dark] :is(#familyFeeView,#reportFamilyEntry) .ff-card{background:#172438;color:#e8eef7}body.dark :is(#familyFeeView,#reportFamilyEntry) input,body.dark :is(#familyFeeView,#reportFamilyEntry) select,[data-theme=dark] :is(#familyFeeView,#reportFamilyEntry) input,[data-theme=dark] :is(#familyFeeView,#reportFamilyEntry) select{background:#162236;color:#e8eef7}
`);root.append(css);
let epoch=0,last=null,selected=null,busy=false;
const main=make('div');root.append(main);
const msg=make('p',null,'ff-note');msg.setAttribute('role','status');
function status(t,error=false){msg.textContent=t;msg.className=error?'ff-error':'ff-success';}
function field(parent,label,type,value,choices=[]){const l=make('label',label),el=make(type==='select'?'select':'input');if(type==='select')for(const [v,t] of choices)el.append(new Option(t,v));else el.type=type;el.value=value??'';l.append(el);parent.append(l);return el;}
function kpis(parent,items){const d=make('div',null,'ff-kpis');for(const [label,value] of items){const c=make('div',label);c.append(make('strong',value));d.append(c);}parent.append(d);}
function card(parent,title){const c=make('div',null,'ff-card');if(title)c.append(make('h3',title));parent.append(c);return c;}
function header(title){main.replaceChildren(make('h2',title),msg);msg.textContent='';}
function clock(){return window.rfReceiptClock();}
async function refresh(id){const token=++epoch;try{header('Family Fee');status('Loading…');const data=await api();if(token!==epoch)return;last=data;selected=id||null;msg.textContent='';if(selected){const g=await api('/'+encodeURIComponent(selected));if(token===epoch)showDetail(g);}else showList(data);}catch(e){if(token===epoch)status(e.message,true);}}
function showList(data){
 const bar=make('div',null,'ff-line');bar.append(make('p','Select a family to view its combined fee, payments and balance.','ff-note'),btn('Add family',()=>showCreate(data),true),btn('Refresh',()=>refresh()));main.append(bar);
 if(!data.groups.length)main.append(make('p','No family fee plans yet. Create one for siblings from different classes.','ff-note'));
 for(const g of data.groups){const c=card(main,g.name);c.append(make('p','Agreed annual fee '+rupee(g.annualTotal)+' · '+(g.mode==='monthly'?'Monthly installments':'Annual installments')+' · '+g.academic_year,'ff-note'),btn('Open Family',()=>refresh(g.id),true));}
}
function showCreate(data){
 header('Create Family Fee');main.append(btn('Back to families',()=>refresh()));
 const c=card(main,'Family details'),f=make('div',null,'ff-fields');c.append(f);const name=field(f,'Parent / family name','text',''),modes=[['annual','Annual'],['monthly','Monthly']].filter(([v])=>!window.rfFeatureAccess?.isLocked('family_fee_'+v));if(!modes.length){status('Both family fee modes are locked by Super Admin.',true);return;}const mode=field(f,'Fee mode','select',modes[0][0],modes),amount=field(f,'Agreed annual family fee (₹)','number','');amount.min='0.01';amount.step='0.01';const search=field(c,'Find students (name, class, father)','search','');const picked=new Set(),list=make('div',null,'ff-picker'),count=make('p','0 students selected','ff-note');c.append(count,list);const paint=()=>{list.replaceChildren();const q=search.value.trim().toLowerCase();for(const r of data.students.filter(r=>!r.family_id&&[r.name,r.class,r.father,r.id].join(' ').toLowerCase().includes(q))){const l=make('label'),check=make('input');check.type='checkbox';check.checked=picked.has(r.id);check.onchange=()=>{check.checked?picked.add(r.id):picked.delete(r.id);count.textContent=picked.size+' students selected';};l.append(check,make('span',r.name+' · '+r.class+' · '+(r.father||'—')));list.append(l);}};search.oninput=paint;paint();
 const previewBox=make('div');c.append(btn('Preview combined fee',async()=>{if(busy)return;busy=true;try{previewBox.replaceChildren();const body={name:name.value,mode:mode.value,amountBasis:'annual',allocationBasis:'class-fee',amount:amount.value,academicYear:data.academicYear,studentIds:[...picked]};const p=await api('/preview','POST',body);const pv=card(previewBox,'Confirm agreed family fee');pv.append(make('p','Class fee amounts and existing receipts stay unchanged. A negotiated reduction is recorded as a separate family discount; any excess agreed fee stays only in Family Fee. The amount is the total agreed for the whole session. Monthly mode automatically divides it into 12 installments; Annual mode keeps one yearly balance.','ff-note'));kpis(pv,[['Agreed annual fee',rupee(p.total)],['Actual class fees',rupee(p.originalClassTotal)],['Family discount',rupee(p.familyDiscount)],['Family-only extra',rupee(p.extraDue)],['Children',p.members.length],['Already received',rupee(p.members.reduce((n,x)=>n+x.paid+x.latePaid,0))]]);for(const s of p.members)pv.append(make('p',s.name+' · '+s.class+' · Class fee '+rupee(s.openingShare)+' · Existing discount '+rupee(s.discount)+' · Family discount '+rupee(s.familyDiscount)+' · Net due before payments '+rupee(s.netShare)+' · Already paid '+rupee(s.paid),'ff-row'));const id=crypto.randomUUID();pv.append(btn('Save Family Fee',async()=>{if(busy)return;busy=true;try{await api('','POST',{...body,id,revision:p.revision});void window.refreshFeeRegisterLedgerTotals?.(true);await refresh(id);}catch(e){status(e.message,true);}finally{busy=false;}},true));status('Review the selected children and fee before saving.');}catch(e){status(e.message,true);}finally{busy=false;}},true),previewBox);
}
function showDetail(g){
 header('Family Fee · '+g.name);main.append(btn('All families',()=>refresh()),make('p',g.academic_year+' · Agreed annual fee '+rupee(g.annualTotal)+' · '+(g.mode==='monthly'?'Monthly installments':'Annual installments')+' · '+g.people.length+' children','ff-note'));
 kpis(main,[['Agreed annual fee',rupee(g.annualTotal)],['Actual class fees',rupee(g.originalClassTotal)],['Family discount',rupee(g.familyDiscount)],['Family-only extra',rupee(g.extraDue)],['Extra paid',rupee(g.extraPaid)],['Extra due',rupee(g.extraRemaining)],['Net fee',rupee(g.net)],['Total paid',rupee(g.paid)],['Remaining due',rupee(g.remaining)],['Late fee due',rupee(g.lateDue)],['Advance',rupee(g.advance)]]);
 const children=card(main,'Linked students');for(const m of g.people){children.append(make('p',m.current_name+' · '+m.current_class+' · Class fee '+rupee(m.opening)+' · Family discount '+rupee(m.family_discount)+' · Net share '+rupee(Number(m.opening)-Number(m.discount))+' · Paid '+rupee(Number(m.paid)+Number(m.late_paid)),'ff-row'));}
 if(g.months.length){const d=card(main,'Monthly family balance');for(const m of g.months)d.append(make('p',m.month+' · Fee '+rupee(m.charge)+' · Paid '+rupee(m.paid)+' · Due '+rupee(m.due),'ff-row'));}
 if(g.academic_year===last?.academicYear&&g.people.every(m=>m.active)){
 const p=card(main,'Receive family payment'),f=make('div',null,'ff-fields');p.append(f);const now=clock(),amount=field(f,'Amount received (₹)','number',''),date=field(f,'Actual payment date','date',now.date),time=field(f,'Actual time (IST)','time',now.time),mode=field(f,'Payment mode','select','Cash',['Cash','UPI','PhonePe','Google Pay','Paytm','Bank Transfer','Cheque','Card','Other'].map(x=>[x,x])),ref=field(f,'Reference (optional)','text',''),remark=field(f,'Notes (optional)','text','');amount.step='0.01';amount.min='0.01';const text=make('p','Enter the actual amount received. New plans allocate across class dues first, then family-only extra. Existing equal-share plans retain their original behavior.','ff-note');p.append(text);amount.oninput=()=>{const n=Math.round(Number(amount.value)*100),base=Math.floor(n/g.people.length),rem=n%g.people.length;text.textContent=n>0?(g.allocationBasis==='equal'?'Each child receives '+rupee(base/100)+(rem?' · '+rem+' child(ren) receive 1 extra paise':''):'Split based on each child’s remaining class fee; any remainder clears family-only extra.')+' One original payment: '+rupee(n/100):'Enter the actual amount received.';};const requestId=crypto.randomUUID();let frozen=null;
 const save=btn('Save payment & generate receipts',async()=>{if(busy)return;busy=true;save.disabled=true;try{const body={requestId,amount:amount.value,paymentDate:date.value,paymentTime:time.value,paymentMode:mode.value,transactionId:ref.value,remarks:remark.value};if(frozen&&JSON.stringify(body)!==frozen)throw Error('Retry the original payment details, or refresh and first verify whether it was saved.');frozen=JSON.stringify(body);await api('/'+g.id+'/payments','POST',body);void window.refreshFeeRegisterLedgerTotals?.(true);await refresh(g.id);status('Payment saved successfully. Individual receipts generated.');}catch(e){status(e.message,true);}finally{busy=false;save.disabled=false;}},true);p.append(save);
 }
 const h=card(main,'Payment history');if(!g.payments.length)h.append(make('p','No payments yet.','ff-note'));for(const b of g.payments){const d=make('details',null,'ff-row'),summary=make('summary',b.date+' · '+rupee(b.amount)+' · '+b.mode+(b.family?' · Family payment':' · Existing individual receipt'));d.append(summary);if(b.originalTotal&&Number(b.originalTotal)!==b.amount)d.append(make('p','Original family payment '+rupee(b.originalTotal),'ff-note'));for(const r of b.parts){const line=make('p',r.studentName+' · '+rupee(r.amount)+(r.component==='late_fee'?' · Late fee':'')+(r.receipt?' · '+r.receipt:''),'ff-note');d.append(line);}const bar=make('div',null,'ff-line');if(b.parts.some(r=>r.receipt))bar.append(btn('View student receipts',()=>window.rfProfessionalReceipt(b.parts.filter(r=>r.receipt).map(r=>({type:'school',receipt_no:r.receipt})))));if(b.family)bar.append(btn('Cancel full family payment',async()=>{if(busy||!confirm('Cancel the entire '+rupee(b.amount)+' family payment and all linked individual receipts?'))return;busy=true;try{await api('/'+g.id+'/payments/'+b.id,'DELETE',{amount:b.amount});void window.refreshFeeRegisterLedgerTotals?.(true);await refresh(g.id);status('Original family payment cancelled.');}catch(e){status(e.message,true);}finally{busy=false;}}));d.append(bar);h.append(d);}
}

window.openFamilyFee=id=>refresh(id);
window.rfFamilyEntry=async function(container,{onBack,onSaved,onBusy}){
 container.replaceChildren();
 const top=make('div',null,'ff-line'),note=make('p','Select a saved family. Enter only the actual money received.','ff-note');top.append(btn('Change entry type',onBack));container.append(top,note);
 const status=make('p','Loading families…','ff-note');status.setAttribute('role','status');container.append(status);
 const fields=make('div',null,'ff-fields'),payment=make('div');container.append(fields,payment);
 let token=0;
 try{
  const data=await api(),options=data.groups.filter(g=>g.academic_year===data.academicYear);
  if(!container.isConnected||container.hidden)return;
  status.textContent='';
  if(!options.length){status.textContent='No family has been created for this session. First set the agreed annual fee in Fee Management → Family Fee.';return;}
  const choose=field(fields,'Family','select','',[['','Select family'],...options.map(g=>[g.id,g.name+' · '+rupee(g.annualTotal)])]);
  choose.onchange=async()=>{const seq=++token;payment.replaceChildren();if(!choose.value)return;status.textContent='Loading family balance…';try{
    const g=await api('/'+encodeURIComponent(choose.value));if(seq!==token||container.hidden)return;
    status.textContent='';if(!g.people.every(m=>m.active)){status.textContent='One or more family members no longer belong to the current session.';return;}
    kpis(payment,[['Annual fee',rupee(g.annualTotal)],['Family-only extra due',rupee(g.extraRemaining)],['Paid',rupee(g.paid)],['Remaining due',rupee(g.remaining)],['Children',g.people.length]]);
    const f=make('div',null,'ff-fields');payment.append(f);const n=clock();const amount=field(f,'Actual amount received (₹)','number',''),date=field(f,'Payment date','date',n.date),time=field(f,'Time (IST)','time',n.time),mode=field(f,'Payment mode','select','Cash',['Cash','UPI','PhonePe','Google Pay','Paytm','Bank Transfer','Cheque','Card','Other'].map(x=>[x,x])),ref=field(f,'Reference (optional)','text',''),remark=field(f,'Notes (optional)','text','');
    amount.min='0.01';amount.step='0.01';const splitNote=make('p','Amount will be split across outstanding class fees, then family-only extra.','ff-note');payment.append(splitNote);
    amount.oninput=()=>{const total=Math.round(Number(amount.value)*100),each=Math.floor(total/g.people.length),remainder=total%g.people.length;splitNote.textContent=total>0?g.people.length+' children · '+(g.allocationBasis==='equal'?rupee(each/100)+' each'+(remainder?' · '+remainder+' receive 1 extra paise':''):'Class fee allocation first, family-only extra second')+' · Total cash '+rupee(total/100):'Enter actual payment amount.';};
    const requestId=crypto.randomUUID();let frozen=null;
    const save=btn('Save family payment',async()=>{if(save.disabled)return;save.disabled=true;choose.disabled=true;onBusy?.(true);
      try{const body={requestId,amount:amount.value,paymentDate:date.value,paymentTime:time.value,paymentMode:mode.value,transactionId:ref.value,remarks:remark.value};if(!(Number(amount.value)>0))throw Error('Enter the actual amount received.');if(frozen&&JSON.stringify(body)!==frozen)throw Error('Retry using the same payment details or verify the original payment in the report first.');frozen=JSON.stringify(body);await api('/'+g.id+'/payments','POST',body);status.textContent='Payment saved successfully. Individual receipts generated.';await onSaved?.();}catch(e){status.textContent=e.message;status.className='ff-error';}finally{save.disabled=false;choose.disabled=false;onBusy?.(false);}
    },true);payment.append(save);
  }catch(e){if(seq===token){status.textContent=e.message;status.className='ff-error';}}};
 }catch(e){status.textContent=e.message;status.className='ff-error';}
};

// Edit the original report payment, never an individual child's allocation.
window.rfFamilyEdit=async function(container,row,{onBack,onSaved,onBusy}){
 container.replaceChildren();
 const status=make('p','Loading original payment…','ff-note');status.setAttribute('role','status');container.append(btn('Back to payment',onBack),status);
 const path='/'+encodeURIComponent(row.familyId)+'/payments/'+encodeURIComponent(row.familyPaymentId);
 try{
  const p=await api(path);
  if(!container.isConnected||container.hidden||!container.contains(status))return;
  status.textContent='';
  const c=card(container,p.name),f=make('form',null,'ff-fields');c.append(make('p',p.academicYear+' · Original amount '+rupee(p.amount),'ff-note'),f);
  const amount=field(f,'Actual amount received (₹)','number',p.amount),date=field(f,'Payment date','date',p.date),time=field(f,'Time (IST)','time',p.time),mode=field(f,'Payment mode','select',p.mode,['Cash','UPI','PhonePe','Google Pay','Paytm','Bank Transfer','Cheque','Card','Other'].map(x=>[x,x])),ref=field(f,'Reference (optional)','text',p.reference),notes=field(f,'Notes (optional)','text',p.notes);
  amount.min='0.01';amount.step='0.01';amount.required=date.required=time.required=mode.required=true;date.max=clock().date;ref.maxLength=120;notes.maxLength=500;
  if(!p.canReallocate)amount.disabled=date.disabled=time.disabled=true;
  const hint=make('p','Mode, reference and notes corrections keep receipt numbers. Changing amount, date or time recalculates the split and issues replacement receipts; old receipts remain in history.','ff-note');
  c.append(hint);
  const save=make('button','Save Entry','btn-primary');save.type='submit';f.append(save);const back=container.querySelector('button');
  f.onsubmit=async e=>{
   e.preventDefault();if(save.disabled)return;
   save.disabled=back.disabled=true;onBusy?.(true);status.className='ff-note';status.textContent='Saving…';
   try{
    const body={revision:p.revision,amount:amount.value,paymentDate:date.value,paymentTime:time.value,paymentMode:mode.value,transactionId:ref.value,remarks:notes.value};
    const result=await api(path,'PUT',body);
    if(!result.success)throw Error('Could not confirm the correction. Refresh the report before retrying.');
    await onSaved?.(result);
   }catch(e){status.className='ff-error';status.textContent=e.message;}
   finally{onBusy?.(false);save.disabled=back.disabled=false;}
  };
 }catch(e){status.className='ff-error';status.textContent=e.message;}
};

})();
