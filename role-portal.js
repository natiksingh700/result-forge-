(() => {
'use strict';
const $=id=>document.getElementById(id),role=new URLSearchParams(location.search).get('role')==='staff'?'staff':'student',key='rfMemberSession:'+role;
let token=sessionStorage.getItem(key)||'',dash;
const el=(tag,text,cls)=>{const n=document.createElement(tag);if(text!==undefined)n.textContent=text;if(cls)n.className=cls;return n;};
const msg=t=>{$('rpMessage').textContent=t;};
function page(name){for(const k of ['Login','Change','Dashboard'])$('rp'+k).hidden=k!==name;$('rpLogout').hidden=name==='Login';}
function signout(){sessionStorage.removeItem(key);token='';dash=null;$('rpDashboard').querySelectorAll('img').forEach(x=>{x.removeAttribute('src');x.hidden=true;});page('Login');}
async function api(path,method='GET',body){const result=await fetch('/api/portal'+path,{method,cache:'no-store',headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},body:body===undefined?undefined:JSON.stringify(body)});const data=await result.json();if(!result.ok){if(result.status===401)signout();throw Object.assign(Error(data.error||'Portal request failed.'),{status:result.status});}return data;}
$('rpTitle').textContent=role==='staff'?'Staff Login':'Student Login';$('rpRollLabel').hidden=role!=='staff';$('rpStudentLabel').hidden=$('rpFatherLabel').hidden=role!=='student';
const lf=$('rpLoginForm');lf.elements.rollNumber.required=role==='staff';lf.elements.studentName.required=lf.elements.fatherName.required=role==='student';
lf.onsubmit=async e=>{e.preventDefault();try{msg('Signing in…');const payload=Object.fromEntries(new FormData(lf));const r=await api('/login','POST',{...payload,role});token=r.token;sessionStorage.setItem(key,token);lf.reset();msg('');if(r.mustChange)page('Change');else await load();}catch(err){msg(err.message);}};
$('rpLogout').onclick=async()=>{try{await api('/logout','POST');}catch{}finally{signout();msg('Signed out.');}};
$('rpChangePassword').onclick=()=>page('Change');
$('rpChangeForm').onsubmit=async e=>{e.preventDefault();const f=e.currentTarget,p=f.elements.password.value;if(p!==f.elements.confirm.value){msg('Passwords do not match.');return;}try{await api('/password','POST',{password:p});f.reset();await load();msg('Password updated.');}catch(err){msg(err.message);}};
function render(r){
 dash=r;const m=r.member;$('rpSchool').textContent=r.profile.school_name||'Your school';$('rpName').textContent=m.name;$('rpYear').textContent='Academic session '+r.year;$('rpDetails').textContent=r.role==='staff'?'Staff ID '+m.staff_code+' · Roll Number '+m.roll_number+' · '+(m.designation||'Staff'):m.class_section+' · '+(m.admission||'');
 $('rpPhoto').hidden=!r.photo;if(r.photo)$('rpPhoto').src=r.photo;else $('rpPhoto').removeAttribute('src');
 $('rpChangePassword').hidden=r.role!=='staff';$('rpAcademic').hidden=r.role!=='student';$('rpStaffWork').hidden=r.role!=='staff';$('rpQr').hidden=!r.qr;const qr=$('rpQrImage');qr.hidden=!r.qr;if(r.qr)qr.src=r.qr;else qr.removeAttribute('src');
 const p=$('rpProfile');p.replaceChildren();if(r.role==='student')for(const [label,value] of [['Class',m.class_section],['Father',m.father],['Mother',m.mother],['Mobile number',m.phone],['Date of birth',m.dob],['Address',m.address],['Admission number',m.admission]]){const item=el('div');item.append(el('small',label),el('strong',value||'—'));p.append(item);}
 if(r.role==='staff'){const list=$('rpAssignments');list.replaceChildren();for(const a of r.assignments)list.append(el('span',a.class_key+' · '+a.subject_name,'rf-portal-chip'));const select=$('rpHomeworkForm').elements.assignmentId;select.replaceChildren(new Option('Choose class / subject',''),...r.assignments.map(a=>new Option(a.class_key+' · '+a.subject_name,a.id)));$('rpHomeworkForm').querySelector('button').disabled=!r.assignments.length;}
 $('rpHomeworkTitle').textContent=r.role==='staff'?'My published homework':'Class homework (all subjects)';const list=$('rpHomework');list.replaceChildren();if(!r.homework.length)list.append(el('p','No homework yet.','rf-portal-muted'));for(const h of r.homework){const card=el('article',undefined,'rf-portal-entry');card.append(el('strong',h.subject_name+(h.class_key?' · '+h.class_key:'')),el('h3',h.title),el('p',h.details),el('small','Due '+h.due_date+(h.teacher_name?' · '+h.teacher_name:'')));if(r.role==='staff'){const b=el('button','Remove homework');b.type='button';b.onclick=async()=>{if(!confirm('Remove this homework?'))return;try{await api('/homework/'+encodeURIComponent(h.id),'DELETE');await load();}catch(e){msg(e.message);}};card.append(b);}list.append(card);}
 page('Dashboard');
}
async function load(){try{const r=await api('/dashboard');if(r.role!==role){signout();return;}render(r);msg('');}catch(err){if(err.status===403&&role==='staff'){page('Change');msg(err.message);}else msg(err.message);}}
$('rpHomeworkForm').onsubmit=async e=>{e.preventDefault();const f=e.currentTarget;try{await api('/homework','POST',Object.fromEntries(new FormData(f)));f.reset();await load();msg('Homework published to this class.');}catch(err){msg(err.message);}};
if(token)load();else page('Login');window.addEventListener('focus',()=>{if(role==='student'&&token&&dash&&!$('rpDashboard').hidden)load();});setInterval(()=>{if(role==='student'&&token&&dash&&!document.hidden&&!$('rpDashboard').hidden)load();},30000);
})();
