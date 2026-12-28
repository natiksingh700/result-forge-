(() => {
'use strict';
const $=id=>document.getElementById(id);
const el=(tag,txt)=>{const x=document.createElement(tag);if(txt!==undefined)x.textContent=txt;return x;};
async function api(path,body){
 const r=await fetch('/api/students/duplicates'+path,{method:body?'POST':'GET',headers:{Authorization:'Bearer '+sessionStorage.getItem('authToken'),'Content-Type':'application/json'},body:body?JSON.stringify(body):undefined,cache:'no-store'});
 const data=await r.json();if(!r.ok)throw Error(data.error||'Could not review student records.');return data;
}
const description=r=>[r.name,r.classSection,'Father: '+r.fatherName,'Mother: '+r.motherName,r.dob?'DOB: '+r.dob:'',r.admission?'Admission: '+r.admission:'','ID: '+r.id].filter(Boolean).join(' · ');
function dialog(){
 const box=el('dialog');box.id='rfDuplicateDialog';box.style.cssText='width:min(94vw,760px);max-height:86vh;overflow:auto;padding:1.25rem;border:1px solid #cbd5e1;border-radius:14px;color:var(--text-primary,#18314c);background:var(--card-bg,#fff);';
 const close=el('button','Close');close.type='button';close.className='btn-secondary';close.onclick=()=>box.close();
 const content=el('div');content.id='rfDuplicateContent';content.setAttribute('aria-live','polite');
 box.append(el('h2','Review Duplicate Students'),el('p','Potential matches require the same student, class, father and mother names, ignoring letter case and extra spaces. Review first; a merge only runs after explicit confirmation.'),content,close);box.addEventListener('close',()=>box.remove());document.body.append(box);box.showModal();return content;
}
async function show(){
 const content=dialog();
 content.replaceChildren(el('p','Loading possible duplicates…'));
 try{
  const d=await api('');
  content.replaceChildren();
  if(!d.groups.length){content.append(el('p','No matching duplicate groups found.'));return;}
  for(const group of d.groups){
   const section=el('section');section.style.cssText='margin:0.8rem 0;padding:0.8rem;border:1px solid #cbd5e1;border-radius:9px;display:grid;gap:0.5rem';
   section.append(el('strong',group[0].name+' · '+group[0].classSection+' ('+group.length+' records)'));
   const fields=[['Candidate to retain',el('select')],['Potential duplicate',el('select')]];
   for(const [name,field] of fields){
    const label=el('label',name);field.setAttribute('aria-label',name);field.style.cssText='display:block;width:100%;max-width:100%;';for(const r of group){const option=el('option',description(r));option.value=r.id;field.append(option);}label.append(field);section.append(label);
   }
   fields[1][1].selectedIndex=1;
   const btn=el('button','Review selected pair');btn.className='btn-primary';
   const result=el('div');result.setAttribute('role','status');
   btn.onclick=async()=>{
    btn.disabled=true;result.replaceChildren(el('p','Checking linked records…'));
    try{
     await window.rfStudents?.flush?.();
     const ids={targetId:fields[0][1].value,sourceId:fields[1][1].value};
     const p=await api('/preview',ids);
     result.replaceChildren(el('p','Candidate to retain: '+description(p.target)),el('p','Potential duplicate: '+description(p.source)));
     for(const r of p.roll||[])result.append(el('p','Roll '+r.roll_number+': '+(r.enabled?'active login':'no active login')));
     const linked=el('ul');for(const [key,count] of Object.entries(p.counts))linked.append(el('li',count+' '+key.replace(/_/g,' ')));if(linked.children.length)result.append(el('strong','Linked records to review:'),linked);
     const currency=n=>Number(n).toLocaleString('en-IN',{style:'currency',currency:'INR'});
     for(const [kind,totals] of Object.entries(p.totals||{}))result.append(el('p',kind.replace(/_/g,' ')+': retained '+currency(totals.retained)+' · duplicate '+currency(totals.duplicate)));
     if(p.conflicts.length){const list=el('ul');p.conflicts.forEach(x=>list.append(el('li',x)));result.append(el('strong','Conflicts to resolve before any future merge'),list);}else result.append(el('p','No conflicting links were found in this review.'));
     result.append(el('p','Review only. No student data, login, receipt or fee record has been changed.'));
     if(!p.conflicts.length){
      result.append(el('p','The duplicate is retired from the active roster after its records are linked to the retained student. Its original identity stays in the archive. Receipt numbers, payments, vouchers and retained login are unchanged.'));
      const merge=el('button','Confirm merge');merge.className='btn-primary';
      merge.onclick=async()=>{
       if(ids.targetId!==fields[0][1].value||ids.sourceId!==fields[1][1].value){result.append(el('p','Selection changed; review again.'));return;}
       if(!window.confirm('Merge this duplicate into the retained student? Both identities and linked records have been shown.'))return;
       merge.disabled=true;try{await api('/merge',{...ids,confirmation:p.confirmation,confirm:true});await window.rfStudents?.reload?.();$('rfDuplicateDialog')?.close();await show();$('rfDuplicateContent')?.prepend(el('p','Student merge completed. Receipt amounts and numbers were preserved.'));}catch(e){result.append(el('p',e.message));merge.disabled=false;}
      };result.append(merge);
     }

    }catch(e){result.replaceChildren(el('p',e.message));}finally{btn.disabled=false;}
   };section.append(btn,result);content.append(section);
  }
 }catch(e){content.replaceChildren(el('p',e.message));}
}
document.addEventListener('DOMContentLoaded',()=>$('rfReviewDuplicates')?.addEventListener('click',show));
})();
