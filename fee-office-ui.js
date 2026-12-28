(()=>{
'use strict';
const node=(tag,label)=>Object.assign(document.createElement(tag),{textContent:label||''});
const button=(text,fn)=>Object.assign(node('button',text),{className:'btn-secondary',type:'button',onclick:fn});
const admin=document.getElementById('rfAccounts');
if(admin){
 const launch=button('Staff fee permissions',async()=>{
  const api=async(body)=>window.rfFeeRequest('/api/portal-admin/fee-staff',{method:body?'PUT':'GET',headers:{Authorization:'Bearer '+sessionStorage.authToken,'Content-Type':'application/json'},body:JSON.stringify(body)});
  try{
   const {rows,presets}=await api();
   if(!rows.length)return alert('Enable a staff portal account first.');
   const modal=node('dialog'),staff=node('select'),role=node('select'),rights=node('div');
   modal.style.cssText='width:min(440px,92vw);border:0;border-radius:14px;padding:24px';staff.style.width=role.style.width='100%';
   for(const p of rows)staff.add(new Option(p.name+' · '+p.staff_code,p.id));
   for(const label of ['None',...Object.keys(presets)])role.add(new Option(label,label));
   function show(saved){
    rights.replaceChildren();
    for(const name of presets[role.value]||[]){
     const line=node('label'),box=node('input');box.type='checkbox';box.value=name;box.style.width='auto';box.checked=!saved||saved.includes(name);
     line.style.display='block';line.append(box,' '+name);rights.append(line);
    }
   }
   staff.onchange=()=>{const p=rows[staff.selectedIndex];role.value=p.access_role||'None';show(p.rights);};role.onchange=()=>show();staff.onchange();
   modal.append(node('h3','School fee permissions'),staff,role,rights,node('p','History covers the current school fee ledger. Staff can correct staff-issued receipts only. Discounts, opening balances and route changes stay with the administrator.'),button('Cancel',()=>modal.close()),button('Save access',async()=>{
    const body={id:staff.value,role:role.value,rights:[...rights.querySelectorAll(':checked')].map(x=>x.value)};
    if(!confirm(staff.selectedOptions[0].text+' · '+body.role+' · '+body.rights.join(', ')+' — save access?'))return;
    try{await api(body);modal.close();}catch(e){alert(e.message);}
   }));
   document.body.append(modal);modal.onclose=()=>modal.remove();modal.showModal();
  }catch(e){alert(e.message);}
 });
 admin.after(launch);
}
let generation=0;
window.rfStaffFees=async(api,member)=>{
 const current=++generation;
 const box=document.getElementById('rpFeeOffice');
 if(!box)return;
 box.hidden=true;box.replaceChildren();
 if(member.role!=='staff'||member.locked?.includes('regular_fee'))return;
 let config;try{config=await api('/fee-office');}catch{return;}
 if(current!==generation||!config.role)return;
 box.hidden=false;
 const run=(action,data={})=>api('/fee-office','POST',{action,...data});
 box.append(node('h3','School fees · '+config.role));
 const list=node('div'),can=x=>config.rights.includes(x);
 async function history(){
  if(!can('history'))return;
  const {rows}=await run('history');list.replaceChildren();
  for(const r of rows){
   const line=node('p',[r.date,r.name,r.student_id,r.receipt_no,r.payment_mode,'₹'+r.amount].join(' · '));
   for(const action of ['edit','reverse'])if(r.correctable&&can(action))line.append(button(action==='edit'?'Correct':'Cancel receipt',async()=>{
    const amount=action==='edit'?prompt('Correct amount',r.amount):undefined;
    if(action==='edit'&&!amount)return;
    const reason=prompt('Reason for '+action+' · '+r.receipt_no);
    if(!reason||!confirm('Confirm '+action+' for '+r.receipt_no+'?'))return;
    try{await run(action,{id:r.student_id,receipt:r.receipt_no,previous:r.amount,amount,reason});await history();}catch(e){alert(e.message);}
   }));
   list.append(line);
  }
  if(!rows.length)list.append(node('p','No school fee receipts this session.'));
 }
 if(can('receive')){
  const id=node('input'),amount=node('input'),mode=node('select');
  id.placeholder='Student unique ID';amount.placeholder='Amount in rupees';amount.inputMode='decimal';
  for(const label of ['Cash','PhonePe','UPI','Google Pay','Paytm','Cheque','Bank Transfer','Card','Other'])mode.add(new Option(label,label));
  let key=crypto.randomUUID();
  const submit=button('Record payment',async()=>{
   if(!id.value.trim()||!Number(amount.value)||!confirm('Record ₹'+amount.value+' for student ID '+id.value+' · '+mode.value+'?'))return;
   submit.disabled=true;
   try{
    const r=await run('receive',{id:id.value.trim(),amount:amount.value,mode:mode.value,key});
    key=crypto.randomUUID();amount.value='';alert(r.name+' · ₹'+r.amount+' · Receipt '+r.receipt);
    if(list.childElementCount)await history();
   }catch(e){alert(e.message);}finally{submit.disabled=false;}
  });
  box.append(id,amount,mode,submit);
 }
 if(can('history'))box.append(button('View receipts',()=>history().catch(e=>alert(e.message))));
 if(can('export'))box.append(button('Export JSON',async()=>{try{
  const data=await run('export'),a=node('a');a.href=URL.createObjectURL(new Blob([JSON.stringify(data)]));a.download='school-fees.json';a.click();setTimeout(()=>URL.revokeObjectURL(a.href),1000);
 }catch(e){alert(e.message);}}));
 box.append(list);
};
})();
