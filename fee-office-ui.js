(()=>{
'use strict';
const node=(tag,label)=>Object.assign(document.createElement(tag),{textContent:label||''});
const button=(text,fn)=>Object.assign(node('button',text),{className:'btn-secondary',type:'button',onclick:fn});
const select=options=>{const x=node('select');for(const [label,value] of options)x.add(new Option(label,value));return x;};
const field=(name,input)=>{const l=node('label',name);l.append(input);return l;};
const input=(placeholder,attrs={})=>Object.assign(node('input'),{placeholder,...attrs});
const money=x=>'₹'+Number(x||0).toLocaleString('en-IN',{maximumFractionDigits:2});
const paymentModes=['Cash','PhonePe','UPI','Google Pay','Paytm','Cheque','Bank Transfer','Card','Other'];
const modes=()=>select(paymentModes.map(x=>[x,x]));
const admin=document.getElementById('rfAccounts');
if(admin){
 const launch=button('Staff fee permissions',async()=>{
  const api=async(body)=>window.rfFeeRequest('/api/portal-admin/fee-staff',{method:body?'PUT':'GET',headers:{Authorization:'Bearer '+sessionStorage.authToken,'Content-Type':'application/json'},body:JSON.stringify(body)});
  try{
   const {rows,presets,defaults,labels}=await api();
   if(!rows.length)return alert('Enable a staff portal account first.');
   const modal=node('dialog'),staff=select(rows.map(p=>[p.name+' · '+p.staff_code,p.id])),role=select(['None',...Object.keys(presets)].map(x=>[x,x])),rights=node('div');
   modal.className='rf-fee-access-dialog';modal.style.cssText='width:min(530px,92vw);max-height:85vh;overflow:auto;border:1px solid #d2e1f4;border-radius:14px;padding:24px';staff.style.width=role.style.width='100%';
   function show(saved){
    rights.replaceChildren();
    for(const name of presets[role.value]||[]){
     const line=node('label'),box=node('input');box.type='checkbox';box.value=name;box.style.width='auto';box.checked=(saved||defaults[role.value]||[]).includes(name);
     line.style.cssText='display:flex;align-items:center;gap:8px;padding:4px 0;';if(name==='opening'||name==='transport_opening'){line.style.display='none';box.checked=!!saved?.includes(name);}line.append(box,labels[name]||name);rights.append(line);
    }
   }
   staff.onchange=()=>{const p=rows[staff.selectedIndex];role.value=p.access_role||'None';show(p.rights);};role.onchange=()=>show();staff.onchange();
   const save=button('Save access',async()=>{
    const body={id:staff.value,role:role.value,rights:[...rights.querySelectorAll(':checked')].map(x=>x.value)};
    if(!confirm(staff.selectedOptions[0].text+' · '+body.role+'\n'+body.rights.map(x=>labels[x]).join('\n')+'\nSave access?'))return;
    save.disabled=true;try{await api(body);const p=rows[staff.selectedIndex];p.access_role=body.role;p.rights=body.rights;modal.close();}catch(e){alert(e.message);}finally{save.disabled=false;}
   });
   modal.append(node('h3','School & transport fee permissions'),field('Staff account',staff),field('Role',role),rights,node('p','Only checked permissions apply. Staff cannot manage accounts, reopen sessions, or change roles. Liability changes require an explicit preview. Existing grants do not automatically expand.'),button('Cancel',()=>modal.close()),save);
   document.body.append(modal);modal.onclose=()=>modal.remove();modal.showModal();
  }catch(e){alert(e.message);}
 });
 admin.after(launch);
}
let generation=0;
window.rfStaffFees=async(api,member)=>{
 const current=++generation;
 const box=document.getElementById('rpFeeOffice');
 if(!box)return false;
 box.hidden=true;box.replaceChildren();
 if(member.role!=='staff')return false;
 let config;try{config=await api('/fee-office');}catch{return false;}
 if(current!==generation||!config.role||!config.rights.length)return false;
 box.hidden=false;
 const run=(action,data={})=>api('/fee-office','POST',{action,...data});
 const can=x=>config.rights.includes(x),prefix=t=>t==='transport'?'transport_':'';
 box.append(node('h2','Fee office · '+config.role),node('p','Academic session '+config.academicYear+' · only your assigned powers are available.'));
 function studentChooser(transport){
  const wrap=node('div'),student=select([]),filter=input('Search student or class');
  const students=config.students.filter(s=>!transport||s.transport);
  const refresh=()=>{const previous=student.value,q=filter.value.toLowerCase();student.replaceChildren(new Option('Choose student',''),...students.filter(s=>(s.name+' '+s.class+' '+s.id).toLowerCase().includes(q)).map(s=>new Option(s.class+' · '+s.name+' · '+s.id,s.id)));if([...student.options].some(o=>o.value===previous))student.value=previous;};
  filter.oninput=refresh;refresh();wrap.append(field('Find student',filter),field('Student',student));return {wrap,student};
 }
 function details(title){const section=node('details');section.className='rf-fee-office-section';section.append(node('summary',title));return section;}
 function controls(t){
  const pre=prefix(t),title=t==='transport'?'Transportation fees':'School fees';
  if(!config.rights.some(x=>x===pre+'receive'||x===pre+'history'||x===pre+'export'||x===pre+'discount'))return;
  const section=details(title),list=node('div'),canAct=x=>can(pre+x);
  async function history(){
   if(!canAct('history'))return;
   const {rows}=await run(pre+'history');if(current!==generation)return;list.replaceChildren();
   const q=input('Filter receipts by name, class, ID or receipt number'),content=node('div');list.append(q,content);
   function show(){
    content.replaceChildren();const needle=q.value.toLowerCase(),matching=rows.filter(r=>[r.name,r.class,r.student_id,r.receipt_no,r.state,r.payment_mode].join(' ').toLowerCase().includes(needle));
    if(!matching.length){content.append(node('p','No matching fee receipts this session.'));return;}
    for(const r of matching){
     const row=node('article');row.className='rf-fee-office-receipt';row.append(node('strong',[r.class,r.name||r.student_id,money(r.amount)].filter(Boolean).join(' · ')),node('p',[r.date,r.payment_mode,r.state,r.receiver].filter(Boolean).join(' · ')),node('small',r.receipt_no));
     if(r.reason)row.append(node('p','Reason: '+r.reason));
     if(typeof window.rfProfessionalReceipt==='function')row.append(button('Print receipt',()=>window.rfProfessionalReceipt([{type:t,receipt_no:r.receipt_no}],{load:p=>api('/fee-office/receipt?type='+encodeURIComponent(p.type)+'&receipt='+encodeURIComponent(p.receipt_no))})));
     for(const action of ['edit','reverse']){
      const right=canAct(action+'_any')?action+'_any':r.correctable&&canAct(action)?action:null;
      if(!right||r.state!=='ACTIVE'||!r.regular)continue;
      row.append(button(action==='edit'?'Correct receipt':'Cancel receipt',async()=>{
       const amount=action==='edit'?prompt('Correct amount',r.amount):undefined;
       if(action==='edit'&&!amount)return;
       const mode=action==='edit'?prompt('Payment mode ('+paymentModes.join(', ')+')',r.payment_mode):undefined;
       if(action==='edit'&&!mode)return;
       const reason=prompt('Reason for '+action+' · '+r.receipt_no);
       if(!reason||!confirm('Confirm '+action+' for '+r.receipt_no+'?'))return;
       try{await run(pre+right,{id:r.student_id,receipt:r.receipt_no,previous:r.amount,previousMode:r.payment_mode,amount,mode,reason});await history();}catch(e){alert(e.message);}
      }));
     }
     content.append(row);
    }
   }
   q.oninput=show;show();
  }
  if(canAct('receive')){
   const receive=details('Receive payment'),{wrap,student}=studentChooser(t==='transport'),amount=input('Amount in rupees',{inputMode:'decimal'}),mode=modes(),component=select(config.regularFeeMode==='annual'?[['Annual school fee (late fee deducted first)','regular'],['Late fee only','late_fee']]:[['School fee (automatic allocation)','regular'],['Late fee','late_fee']]);
   let key=crypto.randomUUID();
   const submit=button('Record payment',async()=>{
    if(!student.value||!(Number(amount.value)>0)||!confirm('Record '+money(amount.value)+' for '+student.selectedOptions[0].text+' · '+mode.value+'?'))return;
    submit.disabled=true;
    try{const r=await run(pre+'receive',{id:student.value,amount:amount.value,mode:mode.value,key,component:t==='transport'?'regular':component.value});
     key=crypto.randomUUID();amount.value='';alert(r.name+' · '+money(r.amount)+' received · '+(r.receipts?.length||1)+' receipt(s). View history for late fee and month allocations.');if(list.childElementCount)await history();
    }catch(e){alert(e.message);}finally{submit.disabled=false;}
   });receive.append(wrap,field('Amount',amount),field('Payment mode',mode));if(t==='school')receive.append(field('Fee category',component));receive.append(submit);section.append(receive);
  }
  for(const action of ['discount'])if(canAct(action)){
   const form=details(config.labels[pre+action]),{wrap,student}=studentChooser(t==='transport'),amount=input('Amount in rupees',{inputMode:'decimal'}),reason=input('Required explanation'),month=select(((t==='school'?config.regularFeeMode:config.transportFeeMode)==='annual'?config.months.slice(0,1):config.months).map(m=>[new Date(m+'-01T12:00:00Z').toLocaleDateString('en-IN',{month:'long',year:'numeric',timeZone:'UTC'}),m.slice(5)]));
   const submit=button('Preview change',async()=>{
    if(!student.value||!amount.value.trim()||!reason.value.trim())return alert('Choose a student, amount and reason.');
    const body={id:student.value,amount:amount.value,reason:reason.value,category:'General',...(action==='discount'?{month:month.value}:{})};
    submit.disabled=true;try{const r=await run(pre+action,{...body,preview:true}),p=r.preview;
     if(confirm(p.student+' · '+config.labels[pre+action]+'\nPrevious: '+(p.oldAmount==null?'Not configured':money(p.oldAmount))+'\nNew: '+money(p.newAmount)+'\nSave this change?')){await run(pre+action,{...body,confirm:r.revision});alert('Saved.');}
    }catch(e){alert(e.message);}finally{submit.disabled=false;}
   });form.append(wrap,field('New amount',amount));if(action==='discount'&&(t==='school'?config.regularFeeMode:config.transportFeeMode)!=='annual')form.append(field('Fee month',month));form.append(field('Reason',reason),submit);section.append(form);
  }
  if(canAct('history'))section.append(button('View receipts',()=>history().catch(e=>alert(e.message))));
  if(canAct('export'))section.append(button('Export JSON',async()=>{try{const data=await run(pre+'export'),a=node('a');a.href=URL.createObjectURL(new Blob([JSON.stringify(data.rows,null,2)],{type:'application/json'}));a.download=t+'-fee-history-'+config.academicYear+'.json';a.click();setTimeout(()=>URL.revokeObjectURL(a.href),1000);}catch(e){alert(e.message);}}));
  section.append(list);box.append(section);
 }
 controls('school');controls('transport');
 if(can('route_fee')){
  const section=details('Transport route rates'),route=select([['Choose route',''],...config.routes.map(r=>[r.route_name,r.route_key])]),basis=select([['Annual','annual'],['Monthly','monthly']]),amount=input('Route fee',{inputMode:'decimal'}),months=select(Array.from({length:12},(_,i)=>[String(i+1),String(i+1)])),auto=input('',{type:'checkbox',checked:true}),reason=input('Required explanation');
  route.onchange=()=>{const r=config.routes.find(r=>r.route_key===route.value);if(r){basis.value=r.basis||'annual';amount.value=r.rate??'';months.value=String(r.months||12);auto.checked=r.auto_opening!==false;}};
  const submit=button('Preview route rate',async()=>{
   if(!route.value||!amount.value.trim()||!reason.value.trim())return alert('Choose a route, fee and reason.');
   const body={routeKey:route.value,basis:basis.value,amount:amount.value,months:Number(months.value),autoOpening:auto.checked,reason:reason.value};
   submit.disabled=true;try{const r=await run('route_fee',{...body,preview:true}),p=r.preview;
    if(confirm(p.route+' · '+p.updatedStudents+' active students\nPrevious rate: '+(p.oldRate==null?'Not configured':money(p.oldRate))+'\nNew: '+money(p.newRate)+' / '+p.basis+' · '+p.months+' months\nSave this route setting?')){await run('route_fee',{...body,confirm:r.revision});alert('Saved.');const item=config.routes.find(x=>x.route_key===route.value);Object.assign(item,{basis:basis.value,rate:amount.value,months:Number(months.value),auto_opening:auto.checked});}
   }catch(e){alert(e.message);}finally{submit.disabled=false;}
  });section.append(field('Route',route),field('Basis',basis),field('Rate',amount),field('Chargeable months',months),field('Automatically apply route fee as opening balance',auto),field('Reason',reason),submit);box.append(section);
 }
 return true;
};
})();
