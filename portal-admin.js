(() => {
'use strict';
const $=id=>document.getElementById(id),panel=$('rfPortalAdmin'),dialog=$('rfPortalDialog'),body=$('rfPortalDialogBody');
let snapshot=null,requesting=false,accountRole="student";
const element=(tag,value,cls)=>{const e=document.createElement(tag);if(value!==undefined)e.textContent=value;if(cls)e.className=cls;return e;};
function button(label,handler){const e=element('button',label,'btn-secondary');e.type='button';e.onclick=handler;return e;}
async function api(path='',method='GET',payload){const token=sessionStorage.getItem('authToken');const r=await fetch('/api/portal-admin'+path,{method,cache:'no-store',headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},body:payload===undefined?undefined:JSON.stringify(payload)});const result=await r.json();if(!r.ok)throw Error(result.error||'Portal operation failed.');return result;}
function modal(title){$('rfPortalDialogTitle').textContent=title;body.replaceChildren();if(!dialog.open)dialog.showModal();return body;}
$('rfPortalDialogClose').onclick=()=>dialog.close();dialog.addEventListener('close',()=>body.replaceChildren());
function message(t){$('rfPortalAdminStatus').textContent=t;}
async function refresh(){if(!panel.open)return;message('Loading school portal settings…');try{snapshot=await api();render();message(snapshot.demo?'Shared demo is read-only.':'School portal settings · '+snapshot.year);}catch(e){message(e.message);}}
function refreshRows(role){if(role==='staff'&&window.switchStaffSection){/* staff directory refreshes on navigation and background sync */}if(panel.open)refresh();}
window.RFPortalCredential=async(role,id,action,name)=>{
 if(requesting)return;if(action==='reset'&&!confirm('Reset '+name+'’s password? Existing password and sessions will stop working.'))return;
 requesting=true;modal('Login credentials · '+name).append(element('p','Generating or retrieving temporary credentials…'));
 try{const result=await api('/credential','POST',{role,memberId:id,action});if(!dialog.open)return;body.replaceChildren();
  if(result.rollNumber)body.append(element('p',(role==='staff'?'Staff':'Student')+' Roll Number: '+result.rollNumber));
  body.append(element('p',result.passwordIsRollNumber?'Password (student roll number):':'Temporary password (copy now):'));const secret=element('input');secret.type='text';secret.readOnly=true;secret.value=result.password;secret.autocomplete='off';body.append(secret,button('Copy password',async()=>{try{await navigator.clipboard.writeText(secret.value);}catch{secret.select();}}));
  body.append(element('p',role==='staff'?'Staff must change this password at first login. The new password is private. Use Reset if needed.':result.passwordIsRollNumber?'Student login uses student name, father name and the 12-digit roll number as password. Share it privately with the parent.':'Give this password privately to the parent. Student login uses student name, father name and this password.','rf-portal-muted'));
  document.querySelectorAll('[data-portal-member]').forEach(b=>{if(b.dataset.portalMember===id&&b.dataset.portalRole===role){b.dataset.portalAction='reset';b.textContent='Reset password';}});
  const rowBtn=document.querySelectorAll('.rf-portal-row-button');for(const b of rowBtn)if(b.dataset.member===id){b.textContent='Reset password';b.dataset.action='reset';}
  refreshRows(role);
 }catch(e){if(dialog.open)body.replaceChildren(element('p',e.message));}finally{requesting=false;}
};
const bulkButton=$('rfBulkStudentPasswords');
bulkButton.onclick=async()=>{
 if(requesting)return;if(sessionStorage.currentUser==='demo@school.com'){alert('The demo account is read-only.');return;}
 if(!confirm('Generate roll-number passwords for all active students? Old random student passwords will be replaced and their sessions signed out. Already correct passwords and disabled logins will be left unchanged.'))return;
 requesting=true;bulkButton.disabled=true;
 const modalBody=modal('Bulk Generate Student Passwords'),progress=element('p','Preparing student accounts…'),note=element('p','Passwords are the existing 12-digit student roll numbers. Keep this window open until the operation finishes.','rf-portal-muted');
 progress.setAttribute('role','status');modalBody.append(progress,note);$('rfPortalDialogClose').disabled=true;
 const onCancel=e=>e.preventDefault();dialog.addEventListener('cancel',onCancel);
 const totals={generated:0,converted:0,already:0,disabled:0,missingFather:0,processed:0};
 let after='',failed=false;
 try{
  do{
   const result=await api('/student-passwords/bulk','POST',{after});
   for(const k of Object.keys(totals))totals[k]+=Number(result[k])||0;
   progress.textContent='Processed '+totals.processed+' students · '+(totals.generated+totals.converted)+' passwords updated';
   after=result.next;
  }while(after);
 }catch(e){failed=true;note.textContent=e.message+' You can safely run Bulk Generate again to finish.';}
 finally{
  progress.textContent=(failed?'Partially completed':'Completed')+' · '+totals.processed+' students checked';
  const grid=element('div',undefined,'rf-profile-grid');
  for(const [label,value] of [['New passwords',totals.generated],['Old passwords converted',totals.converted],['Already correct',totals.already],['Disabled logins skipped',totals.disabled],['Missing father name',totals.missingFather]]){const item=element('div');item.append(element('small',label),element('strong',String(value)));grid.append(item);}
  modalBody.append(grid);if(!failed)note.textContent='Students can sign in with their name, father name and roll number. Existing correct passwords were not reset.';
  dialog.removeEventListener('cancel',onCancel);$('rfPortalDialogClose').disabled=false;bulkButton.disabled=false;requesting=false;
  refreshRows('student');window.rfStudents?.fetchRoster().then(()=>window.rfStudents?.renderDbTable()).catch(()=>{});
 }
};
function homeworkRows(target,list){target.replaceChildren();if(!list.length){target.append(element('p','No homework yet.','rf-portal-muted'));return;}for(const h of list){const card=element('article',undefined,'rf-portal-entry');card.append(element('strong',h.subject_name+' · '+(h.class_key||'')),element('h3',h.title),element('p',h.details),element('small','Due '+h.due_date));target.append(card);}}
window.RFViewStaffPortal=async id=>{modal('Staff portal · Admin view').append(element('p','Loading…'));try{const r=await api('/staff-view/'+encodeURIComponent(id));if(!dialog.open)return;body.replaceChildren();if(r.photo){const img=element('img');img.className='rf-portal-avatar';img.alt='Staff photo';img.src=r.photo;body.append(img);}body.append(element('h3',r.member.name),element('p','Staff ID: '+r.member.staff_code+' · Roll Number '+r.member.roll_number),element('p','Read-only school admin view. Staff password is not used.'),element('h3','Assigned classes and subjects'));for(const a of r.assignments)body.append(element('p',a.class_key+' · '+a.subject_name));body.append(element('h3','Homework'));const list=element('div');homeworkRows(list,r.homework);body.append(list);}catch(e){if(dialog.open)body.replaceChildren(element('p',e.message));}};
document.addEventListener('click',e=>{const b=e.target.closest('[data-portal-role]');if(b)window.RFPortalCredential(b.dataset.portalRole,b.dataset.portalMember,b.dataset.portalAction,b.dataset.portalName);const v=e.target.closest('[data-portal-view]');if(v)window.RFViewStaffPortal(v.dataset.portalView);});
function render(){const r=snapshot,af=$('rfPortalAssignmentForm'),qf=$('rfQrAdminForm');for(const f of [af,qf])for(const e of f.elements)e.disabled=r.demo;
 const preview=$('rfQrAdminPreview');preview.hidden=!r.qr;if(r.qr)preview.src=r.qr;else preview.removeAttribute('src');
 af.elements.staffId.replaceChildren(new Option('Choose staff',''),...r.staff.map(p=>new Option(p.name+' · '+p.staff_code,p.id)));af.elements.classKey.replaceChildren(new Option('Choose class',''),...r.classes.map(c=>new Option(c,c)));
 const assignment=$('rfPortalAssignments');assignment.replaceChildren();for(const a of r.assignments){const item=element('div',undefined,'rf-portal-admin-row');item.append(element('span',a.teacher_name+' · '+a.class_key+' · '+a.subject_name));if(!r.demo)item.append(button('Remove',async()=>{if(!confirm('Remove this teaching assignment? Existing homework remains.'))return;try{await api('/assignment/'+encodeURIComponent(a.id),'DELETE');refresh();}catch(e){message(e.message);}}));assignment.append(item);}
 renderAccounts();
}
const accountTabs={student:$('rfStudentAccountsTab'),staff:$('rfStaffAccountsTab')},accountSearch=$('rfPortalAccountSearch');
function chooseAccounts(role,focus=false){
 if(role!=='student'&&role!=='staff')return;
 if(accountRole!==role)accountSearch.value='';
 accountRole=role;
 for(const r of ['student','staff']){accountTabs[r].setAttribute('aria-selected',String(r===role));accountTabs[r].tabIndex=r===role?0:-1;}
 $('rfStudentAccountsPanel').hidden=role!=='student';$('rfStaffAccountsPanel').hidden=role!=='staff';
 accountSearch.placeholder=role==='student'?'Search by student name, class or roll number':'Search by staff name, staff ID or roll number';
 renderAccounts();if(focus)accountTabs[role].focus();
}
for(const role of ['student','staff']){
 accountTabs[role].onclick=()=>chooseAccounts(role);
 accountTabs[role].onkeydown=e=>{if(['ArrowLeft','ArrowRight','Home','End'].includes(e.key)){e.preventDefault();chooseAccounts(e.key==='Home'?'student':e.key==='End'?'staff':accountRole==='student'?'staff':'student',true);}};
}
accountSearch.oninput=()=>renderAccounts();
function renderAccounts(){
 if(!snapshot)return;const r=snapshot,role=accountRole;bulkButton.disabled=!!r.demo||requesting;
 $('rfStudentAccountCount').textContent=r.students.length;$('rfStaffAccountCount').textContent=r.staff.length;
 const target=$(role==='student'?'rfPortalStudents':'rfPortalStaff'),inactive=$(role==='student'?'rfPortalStaff':'rfPortalStudents');target.replaceChildren();inactive.replaceChildren();
 const q=accountSearch.value.trim().toLowerCase(),people=(role==='student'?r.students:r.staff).filter(p=>[p.name,p.father,p.class_section,p.staff_code,p.roll_number].some(v=>String(v||'').toLowerCase().includes(q)));
 if(!people.length){target.append(element('p',q?'No matching accounts.':'No '+role+' login accounts yet.','rf-portal-muted'));return;}
 for(const p of people){const item=element('div',undefined,'rf-portal-admin-row');const label=element('div');label.append(element('strong',p.name),element('small',role==='staff'?'Staff ID '+p.staff_code+' · Roll '+p.roll_number:(p.class_section||'')+' · '+(p.father||'')+' · Roll '+p.roll_number));item.append(label);if(!r.demo){item.append(button(p.enabled?(p.initial_available?'Reveal password':'Reset password'):'Generate password',()=>window.RFPortalCredential(role,p.id,p.enabled?(p.initial_available?'reveal':'reset'):'issue',p.name)));if(role==='staff')item.append(button('View Portal',()=>window.RFViewStaffPortal(p.id)));if(p.enabled)item.append(button('Disable login',async()=>{if(!confirm('Disable '+p.name+'’s portal login?'))return;try{await api('/credential','POST',{role,memberId:p.id,action:'disable'});refresh();}catch(e){message(e.message);}}));}target.append(item);}
}

panel.addEventListener('toggle',()=>{if(panel.open)refresh();});
$('rfPortalAssignmentForm').addEventListener('submit',async e=>{e.preventDefault();const f=e.currentTarget,payload=Object.fromEntries(new FormData(f));try{await api('/assignment','POST',payload);f.elements.subject.value='';refresh();}catch(err){message(err.message);}});
$('rfQrAdminForm').addEventListener('submit',async e=>{e.preventDefault();const file=e.currentTarget.elements.qr.files[0];if(!file||file.size>1024*1024||!['image/jpeg','image/png'].includes(file.type)){message('Choose a PNG or JPEG QR image up to 1 MB.');return;}try{const qr=await new Promise((res,rej)=>{const r=new FileReader();r.onload=()=>res(r.result);r.onerror=rej;r.readAsDataURL(file);});await api('/qr','PUT',{qr});await refresh();message('School QR saved.');}catch(err){message(err.message);}});
$('rfQrRemove').onclick=async()=>{if(!confirm('Remove the displayed school QR from student portals?'))return;try{await api('/qr','PUT',{qr:null});refresh();}catch(e){message(e.message);}};
})();
