'use strict';
(()=>{
 const card=document.getElementById('rfFeeReminders');if(!card)return;
 const $=id=>document.getElementById(id),config=$('rfRemindConfig'),form=$('rfRemindStudentForm'),status=$('rfRemindStatus');
 let data=null,busy=false;
 function say(s){status.textContent=s;}
 async function api(path,method='GET',body){
  const token=sessionStorage.getItem('authToken');const r=await fetch('/api/fee-reminders/'+path,{method,headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},cache:'no-store',body:body===undefined?undefined:JSON.stringify(body)});
  const d=await r.json();if(!r.ok)throw Error(d.error||'Unable to access fee reminders. Sign in again.');return d;
 }
 const selected=()=>data?.students.find(s=>s.id===form.studentId.value);
 function clearToken(){$('rfRemindTokenValue').value='';$('rfRemindTokenBox').hidden=true;}
 function displayStudent(){
  const s=selected();$('rfRemindPhone').textContent=s?.phoneEnding?'Registered number ends in '+s.phoneEnding:'No valid registered parent contact';
  form.optedIn.checked=!!s?.optedIn;form.optedIn.disabled=!s?.phoneEnding||!!data?.demo;form.confirmConsent.checked=false;
  form.uniformAmount.value=s?.uniformAmount??'';form.uniformDue.value=s?.uniformDue??'';$('rfRemindDue').textContent='';
 }
 async function load(){
  const prior=form.studentId.value;data=await api('settings');const c=data.settings;
  config.enabled.checked=c.enabled;config.endOffset.value=String(c.endOffset);config.templateName.value=c.templateName;config.language.value=c.language;
  config.examHalfDue.value=c.examHalfDue||'';config.examYearDue.value=c.examYearDue||'';config.confirmActivation.checked=false;
  form.studentId.replaceChildren(new Option('Select student',''),...data.students.map(s=>new Option(s.className+' · '+s.name,s.id)));form.studentId.value=data.students.some(s=>s.id===prior)?prior:'';
  for(const el of card.querySelectorAll('button,input,select'))if(!el.closest('#rfRemindTokenBox'))el.disabled=!!data.demo;
  displayStudent();$('rfRemindCounts').textContent='This month: '+(data.jobs.map(x=>x.count+' '+x.status).join(' · ')||'No reminders reserved');
  say((c.enabled?'Enabled':'Disabled')+' · n8n worker credential '+(c.tokenConfigured?'configured':'not configured')+' · '+data.students.filter(s=>s.optedIn).length+' opted-in students');
 }
 async function act(fn){if(busy)return;busy=true;try{await fn();}catch(e){say(e.message);}finally{busy=false;}}
 card.addEventListener('toggle',()=>{if(card.open)act(load);else{clearToken();data=null;}});form.studentId.addEventListener('change',displayStudent);
 config.addEventListener('submit',e=>{e.preventDefault();act(async()=>{await api('settings','PUT',{enabled:config.enabled.checked,endOffset:Number(config.endOffset.value),templateName:config.templateName.value.trim(),language:config.language.value.trim(),examHalfDue:config.examHalfDue.value||null,examYearDue:config.examYearDue.value||null,confirmActivation:config.confirmActivation.checked});await load();});});
 $('rfRemindToken').onclick=()=>act(async()=>{if(!confirm('This pauses reminders and replaces the existing school worker credential. Continue?'))return;clearToken();const d=await api('rotate-token','POST',{});await load();$('rfRemindTokenValue').value=d.token;$('rfRemindTokenBox').hidden=false;say('Worker credential created once. Copy securely into n8n. Reminders are paused.');});
 $('rfRemindCopy').onclick=()=>act(async()=>{const v=$('rfRemindTokenValue').value;if(v){await navigator.clipboard.writeText(v);say('Credential copied. Clear it and paste only into your n8n credential.');}});
 $('rfRemindHide').onclick=clearToken;
 form.addEventListener('submit',e=>{e.preventDefault();act(async()=>{const s=selected();if(!s)throw Error('Choose a student.');await api('consent','PUT',{studentId:s.id,optedIn:form.optedIn.checked,confirmConsent:form.confirmConsent.checked,phoneEnding:s.phoneEnding,uniformAmount:form.uniformAmount.value===''?null:form.uniformAmount.value,uniformDue:form.uniformDue.value||null});await load();say('Student consent and uniform obligation saved.');});});
 $('rfRemindPreview').onclick=()=>act(async()=>{const s=selected();if(!s)throw Error('Choose a student.');const d=await api('preview/'+encodeURIComponent(s.id));$('rfRemindDue').textContent=(Object.entries(d.amounts).map(([k,v])=>k+' ₹'+v.toFixed(2)).join(' · ')||'No eligible amount due')+' · Total ₹'+d.total.toFixed(2)+' as of '+d.asOf;});
})();
