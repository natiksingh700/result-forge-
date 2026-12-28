(()=>{'use strict';
const $=id=>document.getElementById(id),el=(tag,text,cls)=>{const n=document.createElement(tag);if(text!==undefined)n.textContent=text;if(cls)n.className=cls;return n;};
function build(root,request,admin,afterGenerate){
 root.replaceChildren();const section=el('div',undefined,'rf-marks-panel'),h=el('h2',admin?'Staff-uploaded Results':'Upload Marks'),desc=el('p',admin?'Choose class and exam. Review staff marks, edit individual students, and generate the existing marksheet directly into Saved Results. Admin corrections update the matching saved result automatically.':'Choose class, exam and subject. Enter marks for its students and save together.');section.append(h,desc);
 const filters=el('div',undefined,'rf-marks-filters'),cls=el('select'),exam=el('input'),term=el('select'),sub=el('select'),session=el('strong','Loading session…'),exams=el('datalist');exams.id=admin?'adminStaffExamNames':'staffExamNames';exam.setAttribute('list',exams.id);exam.value='FINAL EXAM Marks Statement';exam.maxLength=120;term.replaceChildren(...['Term - 1','Term - 2','Term - 3','Other'].map(t=>new Option(t,t)));
 const label=(name,input)=>{const l=el('label',name);l.append(input);return l;};
 filters.append(label('Class',cls),label('Exam name',exam),label('Term',term));if(!admin)filters.append(label('Subject',sub));section.append(session,filters,exams);
 const refresh=el('button','Load marks','btn-secondary'),save=el('button','Save marks','btn-primary'),controls=el('div',undefined,'rf-marks-controls');refresh.type=save.type='button';save.hidden=admin;save.disabled=true;controls.append(refresh,save);section.append(controls);
 const notice=el('p','', 'rf-marks-status');notice.setAttribute('role','status');const grid=el('div',undefined,'rf-marks-grid');section.append(el('p','Use 0–100, A/AB for absent, A+, A1, B, C, etc. For a literal grade A enter Grade A. Letter-only grades do not count as numerical marks.','rf-marks-note'),notice,grid);
 const dialog=el('dialog',undefined,'rf-marks-dialog');section.append(dialog);root.append(section);const ptm=admin?window.rfResultPublication?.mountAdmin(root,request):null;
 let model=null,requestNo=0,working=false,closed=false,inputs=[],changed=false,lastSelection={};
 function say(s){notice.textContent=s;}
 function choose(select,options,prompt){const old=select.value;select.replaceChildren(new Option(prompt,''),...options.map(x=>new Option(x,x)));if(options.includes(old))select.value=old;}
 function params(){return {classKey:cls.value,examName:exam.value.trim(),termName:term.value,sessionYear:model?.sessionYear||'',...(!admin?{subject:sub.value}:{})};}
 function canLoad(){return cls.value&&exam.value.trim()&&(admin||sub.value);}
 function modal(title,message){dialog.replaceChildren(el('h3',title),el('p',message));const close=el('button','OK','btn-secondary');close.type='button';close.onclick=()=>dialog.close();dialog.append(close);dialog.showModal();}
 async function load(initial=false){const seq=++requestNo;if(closed)return;refresh.disabled=true;save.disabled=true;say('Loading marks…');
 try{const q=new URLSearchParams(initial?{}:Object.fromEntries(Object.entries(params()).filter(([,v])=>v)));const data=await request('/staff-marks?'+q.toString());if(closed||seq!==requestNo)return;model=data;session.textContent='Academic session: '+data.sessionYear;choose(cls,data.classes,'Choose class');exams.replaceChildren(...[...new Set(data.examOptions.map(x=>x.exam_name))].map(v=>{const o=el('option');o.value=v;return o;}));if(!admin&&data.subjects)choose(sub,data.subjects,'Choose subject');
 grid.replaceChildren();inputs=[];changed=false;lastSelection={cls:cls.value,exam:exam.value,term:term.value,sub:sub.value};if(!data.students||(!admin&&!sub.value)){say(data.subjects&&!admin?'Choose a subject and load students.':'Choose class, exam and term.');return;}
 if(!data.students.length){say('No active students in this class.');return;}render();say(data.students.length+' students · '+data.subjects.length+' configured subjects.');
 }catch(e){if(!closed&&seq===requestNo)say(e.message);}finally{if(seq===requestNo&&!closed){refresh.disabled=false;save.disabled=!admin&&!inputs.some(x=>!x.field.disabled);}}}
 function editInput(entry,id){const f=el('input');f.type='text';f.autocomplete='off';f.maxLength=12;f.value=entry.value;f.placeholder='Not entered';f.setAttribute('aria-label',entry.subject+' marks');f.disabled=!entry.editable;f.addEventListener('input',()=>{changed=true;});return {field:f,studentId:id,subject:entry.subject,version:entry.version,original:entry.value};}
 function edits(list){return list.filter(x=>!x.field.disabled&&x.field.value.trim().toUpperCase()!==String(x.original).toUpperCase()).map(x=>({studentId:x.studentId,subject:x.subject,value:x.field.value.trim(),version:x.version}));}
 function followup(){if(afterGenerate)Promise.resolve().then(afterGenerate).catch(()=>{});ptm?.refresh();}
 async function send(entries,formStatus=notice){
  if(!entries.length){formStatus.textContent='No marks changed.';return false;}
  working=true;refresh.disabled=true;save.disabled=true;formStatus.textContent='Saving marks…';const fields=[...grid.querySelectorAll('input:not(:disabled)'),...dialog.querySelectorAll('input:not(:disabled)')];fields.forEach(f=>f.disabled=true);
  try{const result=await request('/staff-marks','POST',{...params(),entries});if(closed)return true;
   // Update from the committed response rather than reloading the whole class.
   const saved=new Map((result.savedEntries||[]).map(m=>[JSON.stringify([m.studentId,m.subject.toUpperCase()]),m]));
   for(const student of model.students||[]){for(const ent of student.entries){const m=saved.get(JSON.stringify([student.id,ent.subject.toUpperCase()]));if(m)Object.assign(ent,{value:m.value,version:m.version,actor:m.actor});}if(admin)student.missing=student.entries.filter(m=>!m.value).map(m=>m.subject);}
   grid.replaceChildren();inputs=[];changed=false;render();say(result.updatedResults?'Marks and existing Saved Result updated.':'Marks saved.');
   if(admin)followup();return true;
  }catch(e){formStatus.textContent=e.message;return false;}
  finally{working=false;fields.forEach(f=>f.disabled=false);if(!closed){refresh.disabled=false;save.disabled=!admin&&!inputs.some(x=>!x.field.disabled);}}
 }
 function editStudent(student){dialog.replaceChildren(el('h3','Edit marks · '+student.name),el('p','All configured subjects for this exam. Empty values are marked missing.'));const list=el('div',undefined,'rf-marks-edit-list'),local=[];
 for(const ent of student.entries){const item=editInput(ent,student.id);local.push(item);list.append(label(ent.subject,item.field));}
 const status=el('p','','rf-marks-status'),buttons=el('div',undefined,'rf-marks-controls'),cancel=el('button','Cancel','btn-secondary'),submit=el('button','Save marks','btn-primary');cancel.type=submit.type='button';buttons.append(cancel,submit);dialog.append(list,status,buttons);cancel.onclick=()=>dialog.close();submit.onclick=async()=>{submit.disabled=true;try{if(await send(edits(local),status))dialog.close();}finally{submit.disabled=false;}};dialog.showModal();}
 function render(){
 for(const student of model.students){const row=el('article',undefined,'rf-marks-row'),info=el('div',undefined,'rf-marks-student');info.append(el('strong',student.name),el('small',student.father?'Father: '+student.father:''));row.append(info);
 if(admin){if(student.saved)info.append(el('span','DONE · Result saved','rf-marks-done'));const progress=el('div',undefined,'rf-marks-summary');const filled=student.entries.length-student.missing.length;progress.append(el('strong',filled+'/'+student.entries.length+' marks entered'),el('small',student.missing.length?'Missing: '+student.missing.join(', '):student.saved?'Result saved · regenerate if marks changed':'Ready to generate',student.missing.length?'rf-marks-missing':''));
 const details=el('details');details.append(el('summary','View subjects'));for(const m of student.entries)details.append(el('div',m.subject+' · '+(m.value||'Not entered')+(m.actor?' · '+m.actor:'')));progress.append(details);row.append(progress);
 const btns=el('div',undefined,'rf-marks-controls'),edit=el('button','Edit','btn-secondary'),generate=el('button','Generate','btn-primary');edit.type=generate.type='button';edit.onclick=()=>{if(!working)editStudent(student);};generate.onclick=async()=>{
  if(working)return;if(student.missing.length){modal('Missing marks',student.name+' — '+student.missing.join(', '));return;}
  if(student.saved&&!confirm('Regenerate and replace only this exam result for '+student.name+'?'))return;
  generate.disabled=true;working=true;say('Generating result…');try{const r=await request('/staff-marks/generate','POST',{...params(),studentId:student.id});if(closed)return;student.saved=true;grid.replaceChildren();inputs=[];render();say(student.name+' · Result saved successfully ('+r.result.resultStatus+').');followup();}catch(e){modal('Result not generated',e.message);}finally{working=false;generate.disabled=false;}
 };btns.append(edit,generate);row.append(btns);
 }else{const entry=student.entries[0];if(entry){const item=editInput(entry,student.id);inputs.push(item);const field=el('div',undefined,'rf-marks-entry');field.append(label(entry.subject,item.field),el('small',entry.actor?(entry.editable?'Last saved by ':'Locked · entered by ')+entry.actor:'Not entered'));row.append(field);}}
 grid.append(row);}
 }
 refresh.onclick=()=>{if(!changed||confirm('Reload and discard unsaved marks?'))load();};
 const switchFilter=()=>{if(working||changed&&!confirm('Discard unsaved marks and change selection?')){cls.value=lastSelection.cls||'';exam.value=lastSelection.exam||exam.value;term.value=lastSelection.term||term.value;sub.value=lastSelection.sub||'';return;}if(!admin&&cls.value!==lastSelection.cls)sub.replaceChildren(new Option('Choose subject',''));load();};cls.onchange=sub.onchange=exam.onchange=term.onchange=switchFilter;save.onclick=()=>{if(!working)send(edits(inputs));};
 load(true);return {close(){closed=true;requestNo++;if(dialog.open)dialog.close();root.replaceChildren();},refresh(){if(!changed&&!working)load();}};
}
let adminUI=null,staffUI=null;
window.openStaffMarks=(apiFetch,fetchRoster)=>{const root=$('staffMarksView');root.classList.remove('hidden');adminUI?.close();adminUI=build(root,async(path,method='GET',body)=>{const r=await apiFetch('/api/portal-admin'+path,{method,headers:{'Content-Type':'application/json'},body:body===undefined?undefined:JSON.stringify(body)});const j=await r.json();if(!r.ok)throw Error(j.error||'Request failed.');return j;},true,fetchRoster);};
window.closeStaffMarks=()=>{adminUI?.close();adminUI=null;};
window.rfStaffMarks={show(api){const root=$('rpStaffMarks');if(!root)return;root.hidden=false;if(!staffUI)staffUI=build(root,api,false);},hide(){staffUI?.close();staffUI=null;const root=$('rpStaffMarks');if(root)root.hidden=true;}};
})();
