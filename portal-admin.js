(() => {
'use strict';
const $=id=>document.getElementById(id),panel=$('rfPortalAdmin'),dialog=$('rfPortalDialog'),body=$('rfPortalDialogBody');
let snapshot=null,requesting=false,accountRole="student",assignmentSnapshot=null,assignmentSerial=0;
const element=(tag,value,cls)=>{const e=document.createElement(tag);if(value!==undefined)e.textContent=value;if(cls)e.className=cls;return e;};
function button(label,handler){const e=element('button',label,'btn-secondary');e.type='button';e.onclick=handler;return e;}
async function api(path='',method='GET',payload){const token=sessionStorage.getItem('authToken');const r=await fetch('/api/portal-admin'+path,{method,cache:'no-store',headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},body:payload===undefined?undefined:JSON.stringify(payload)});const result=await r.json();if(!r.ok)throw Object.assign(Error(result.error||'Portal operation failed.'),{status:r.status});return result;}
function modal(title){$('rfPortalDialogTitle').textContent=title;body.replaceChildren();if(!dialog.open)dialog.showModal();return body;}
$('rfPortalDialogClose').onclick=()=>dialog.close();dialog.addEventListener('close',()=>body.replaceChildren());
async function copyCredential(value,feedback,source=null){
 let temp=null;const previous=document.activeElement;
 try{
  if(!source){temp=element('textarea');temp.readOnly=true;temp.value=value;temp.setAttribute('aria-label','Credentials to copy');temp.style.cssText='position:fixed;top:0;left:0;width:1px;height:1px;opacity:0;';body.append(temp);source=temp;}
  source.focus({preventScroll:true});source.select();source.setSelectionRange(0,source.value.length);
  // Android WebView may omit the modern Clipboard API; native selection and
  // the synchronous copy command still work on an explicit button press.
  let copied=false;try{copied=document.execCommand('copy');}catch{}
  if(!copied&&navigator.clipboard?.writeText){try{await navigator.clipboard.writeText(value);copied=true;}catch{}}
  if(copied){feedback.textContent='Copied. Paste in the login field or share privately.';if(temp)temp.remove();previous?.focus?.({preventScroll:true});return;}
  if(temp){temp.style.cssText='';temp.className='rf-credential-copy-fallback';temp.rows=3;}feedback.textContent='Copy manually: touch and hold the selected text, then choose Copy.';source.focus({preventScroll:true});source.select();
 }catch{if(temp)temp.remove();feedback.textContent='Copy manually: touch and hold the credential text.';}
}
function message(t){$('rfPortalAdminStatus').textContent=t;}
async function refresh(){if(!panel.open)return;message('Loading school portal settings…');try{snapshot=await api();render();message(snapshot.demo?'Shared demo is read-only.':'School portal settings · '+snapshot.year);}catch(e){message(e.message);}}
function refreshRows(role){if(role==='staff'&&window.switchStaffSection){/* staff directory refreshes on navigation and background sync */}if(panel.open)refresh();}
window.RFPortalCredential=async(role,id,action,name)=>{
 if(requesting)return;if(action==='reset'&&!confirm('Reset '+name+'’s password? Existing password and sessions will stop working.'))return;
 requesting=true;modal('Login credentials · '+name).append(element('p','Generating or retrieving temporary credentials…'));
 try{const result=await api('/credential','POST',{role,memberId:id,action});if(!dialog.open)return;body.replaceChildren();
  const copyStatus=element('p','','rf-credential-copy-status');copyStatus.setAttribute('role','status');
  if(result.rollNumber){body.append(element('p',(role==='staff'?'Staff':'Student')+' Roll Number'));const roll=element('input');roll.type='text';roll.readOnly=true;roll.value=result.rollNumber;roll.autocomplete='off';roll.setAttribute('aria-label','Roll number');body.append(roll,button('Copy roll number',()=>copyCredential(roll.value,copyStatus,roll)));}
  body.append(element('p',result.passwordIsRollNumber?'Password (student roll number):':'Temporary password (copy now):'));const secret=element('input');secret.type='text';secret.readOnly=true;secret.value=result.password;secret.autocomplete='off';secret.setAttribute('aria-label','Temporary password');body.append(secret,button('Copy password',()=>copyCredential(secret.value,copyStatus,secret)));
  if(role==='staff'&&result.rollNumber)body.append(button('Copy both credentials',()=>copyCredential('Staff Roll Number: '+result.rollNumber+'\nPassword: '+secret.value,copyStatus)));
  body.append(copyStatus);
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
window.RFViewStaffPortal=async id=>{modal('Staff portal · Admin view').append(element('p','Loading…'));try{const r=await api('/staff-view/'+encodeURIComponent(id));if(!dialog.open)return;body.replaceChildren();if(r.photo){const img=element('img');img.className='rf-portal-avatar';img.alt='Staff photo';img.src=r.photo;body.append(img);}body.append(element('h3',r.member.name),element('p','Staff ID: '+r.member.staff_code+' · Roll Number '+r.member.roll_number),element('p','Read-only school admin view. Staff password is not used.'),element('h3','Class teacher for'));const classes=r.classTeacherClasses||[];body.append(element('p',classes.length?classes.join(', '):'No class teacher assignments.'));if(r.assignments?.length){body.append(element('h3','Previous subject presets'));for(const a of r.assignments)body.append(element('p',a.class_key+' · '+a.subject_name));}body.append(element('h3','Homework'));const list=element('div');homeworkRows(list,r.homework);body.append(list);}catch(e){if(dialog.open)body.replaceChildren(element('p',e.message));}};
document.addEventListener('click',e=>{const b=e.target.closest('[data-portal-role]');if(b)window.RFPortalCredential(b.dataset.portalRole,b.dataset.portalMember,b.dataset.portalAction,b.dataset.portalName);const v=e.target.closest('[data-portal-view]');if(v)window.RFViewStaffPortal(v.dataset.portalView);});
function render(){const r=snapshot,qf=$('rfQrAdminForm'),locked=new Set(r.locked||[]);for(const e of qf.elements)e.disabled=r.demo||locked.has('fee_qr');$('rfQrRemove').disabled=r.demo||locked.has('fee_qr');
 const preview=$('rfQrAdminPreview');preview.hidden=!r.qr;if(r.qr)preview.src=r.qr;else preview.removeAttribute('src');
 renderAccounts();
}
const assignmentForm=$('rfPortalAssignmentForm'),assignmentList=$('rfPortalAssignments');
const assignmentMessage=t=>$('rfClassTeacherStatus').textContent=t;
const assignmentVisible=()=>!$('staffAttendanceView').classList.contains('hidden')&&!$('staffDatabasePage').hidden;
function assignmentDisabled(disabled){for(const e of assignmentForm.elements)e.disabled=disabled;}
window.rfResetClassTeacherAssignments=()=>{assignmentSerial++;assignmentSnapshot=null;assignmentDisabled(true);assignmentForm.elements.staffId.replaceChildren(new Option('Choose staff',''));assignmentForm.elements.classKey.replaceChildren(new Option('Choose class',''));assignmentList.replaceChildren();assignmentMessage('');};
function renderAssignments(){
 const r=assignmentSnapshot;if(!r)return;
 const oldStaff=assignmentForm.elements.staffId.value,oldClass=assignmentForm.elements.classKey.value;
 assignmentForm.elements.staffId.replaceChildren(new Option('Choose staff',''),...r.staff.map(p=>new Option(p.name+' · '+p.staff_code,p.id)));
 assignmentForm.elements.classKey.replaceChildren(new Option('Choose class',''),...r.classes.map(c=>new Option(c,c)));
 if([...assignmentForm.elements.staffId.options].some(o=>o.value===oldStaff))assignmentForm.elements.staffId.value=oldStaff;
 if([...assignmentForm.elements.classKey.options].some(o=>o.value===oldClass))assignmentForm.elements.classKey.value=oldClass;
 assignmentDisabled(!!r.demo||requesting);
 assignmentList.replaceChildren();
 if(!r.classTeachers.length)assignmentList.append(element('p','No class teachers assigned yet.','rf-portal-muted'));
 for(const a of r.classTeachers){
  const item=element('div',undefined,'rf-portal-admin-row'),label=element('div');label.append(element('strong',a.class_key),element('small',a.teacher_name));item.append(label);
  if(!r.demo)item.append(button('Remove',async()=>{
   if(requesting||!confirm('Remove '+a.teacher_name+' as class teacher for '+a.class_key+'? Earlier attendance will be kept.'))return;
   const token=sessionStorage.getItem('authToken');requesting=true;assignmentDisabled(true);
   try{await api('/class-teacher?classKey='+encodeURIComponent(a.class_key)+'&expectedStaffId='+encodeURIComponent(a.staff_id),'DELETE');await refreshAssignments();if(assignmentVisible()&&token===sessionStorage.getItem('authToken'))assignmentMessage('Class teacher removed.');}
   catch(e){if(e.status===409)await refreshAssignments();if(assignmentVisible()&&token===sessionStorage.getItem('authToken'))assignmentMessage(e.message);}
   finally{requesting=false;if(assignmentVisible()&&assignmentSnapshot)assignmentDisabled(!!assignmentSnapshot.demo);}
  }));
  assignmentList.append(item);
 }
}
async function refreshAssignments(){
 if(!assignmentVisible())return;const id=++assignmentSerial,token=sessionStorage.getItem('authToken');
 assignmentDisabled(true);assignmentMessage('Loading class teacher assignments…');
 try{const r=await api('/class-teacher');if(id!==assignmentSerial||token!==sessionStorage.getItem('authToken')||!assignmentVisible())return;assignmentSnapshot=r;renderAssignments();assignmentMessage(r.demo?'Shared demo is read-only.':'');}
 catch(e){if(id===assignmentSerial&&token===sessionStorage.getItem('authToken')&&assignmentVisible()){window.rfResetClassTeacherAssignments();assignmentMessage(e.message);}}
}
window.rfRefreshClassTeacherAssignments=refreshAssignments;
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
 if(!snapshot)return;const r=snapshot,role=accountRole;const roleLocked=(r.locked||[]).includes(role+'_portal');bulkButton.disabled=!!r.demo||requesting||(r.locked||[]).includes('student_portal');
 $('rfStudentAccountCount').textContent=r.students.length;$('rfStaffAccountCount').textContent=r.staff.length;
 const target=$(role==='student'?'rfPortalStudents':'rfPortalStaff'),inactive=$(role==='student'?'rfPortalStaff':'rfPortalStudents');target.replaceChildren();inactive.replaceChildren();
 const q=accountSearch.value.trim().toLowerCase(),people=(role==='student'?r.students:r.staff).filter(p=>[p.name,p.father,p.class_section,p.staff_code,p.roll_number].some(v=>String(v||'').toLowerCase().includes(q)));
 if(!people.length){target.append(element('p',q?'No matching accounts.':'No '+role+' login accounts yet.','rf-portal-muted'));return;}
 for(const p of people){const item=element('div',undefined,'rf-portal-admin-row');const label=element('div');label.append(element('strong',p.name),element('small',role==='staff'?'Staff ID '+p.staff_code+' · Roll '+p.roll_number:(p.class_section||'')+' · '+(p.father||'')+' · Roll '+p.roll_number));item.append(label);if(roleLocked)item.append(element('small','Login locked by VidyaAxis Support','rf-portal-muted'));else if(!r.demo){item.append(button(p.enabled?(p.initial_available?'Reveal password':'Reset password'):'Generate password',()=>window.RFPortalCredential(role,p.id,p.enabled?(p.initial_available?'reveal':'reset'):'issue',p.name)));if(role==='staff')item.append(button('View Portal',()=>window.RFViewStaffPortal(p.id)));if(p.enabled)item.append(button('Disable login',async()=>{if(!confirm('Disable '+p.name+'’s portal login?'))return;try{await api('/credential','POST',{role,memberId:p.id,action:'disable'});refresh();}catch(e){message(e.message);}}));}target.append(item);}
}

panel.addEventListener('toggle',()=>{if(panel.open)refresh();});
assignmentForm.addEventListener('submit',async e=>{
 e.preventDefault();const f=e.currentTarget,payload=Object.fromEntries(new FormData(f)),r=assignmentSnapshot;
 if(requesting||!r||r.demo||!payload.staffId||!payload.classKey||!assignmentVisible())return;
 const existing=r.classTeachers.find(a=>a.class_key===payload.classKey);
 if(existing&&String(existing.staff_id)===String(payload.staffId)){assignmentMessage('This staff member is already the assigned class teacher.');return;}
 const teacher=r.staff.find(a=>String(a.id)===String(payload.staffId));
 if(existing&&!confirm('Replace '+existing.teacher_name+' with '+(teacher?.name||'the selected staff member')+' as class teacher for '+payload.classKey+'? Earlier attendance will be kept.'))return;
 const token=sessionStorage.getItem('authToken');requesting=true;assignmentDisabled(true);
 try{await api('/class-teacher','POST',{...payload,expectedStaffId:existing?.staff_id??null});await refreshAssignments();if(assignmentVisible()&&token===sessionStorage.getItem('authToken'))assignmentMessage('Class teacher assigned.');}
 catch(err){if(err.status===409)await refreshAssignments();if(assignmentVisible()&&token===sessionStorage.getItem('authToken'))assignmentMessage(err.message);}
 finally{requesting=false;if(assignmentVisible()&&assignmentSnapshot)assignmentDisabled(!!assignmentSnapshot.demo);}
});
$('rfQrAdminForm').addEventListener('submit',async e=>{e.preventDefault();const file=e.currentTarget.elements.qr.files[0];if(!file||file.size>1024*1024||!['image/jpeg','image/png'].includes(file.type)){message('Choose a PNG or JPEG QR image up to 1 MB.');return;}try{const qr=await new Promise((res,rej)=>{const r=new FileReader();r.onload=()=>res(r.result);r.onerror=rej;r.readAsDataURL(file);});await api('/qr','PUT',{qr});await refresh();message('School QR saved.');}catch(err){message(err.message);}});
$('rfQrRemove').onclick=async()=>{if(!confirm('Remove the displayed school QR from student portals?'))return;try{await api('/qr','PUT',{qr:null});refresh();}catch(e){message(e.message);}};

// Admin-only attendance view; both reading and correcting use the authoritative daily roster.
const attendanceView=$('studentAttendanceView'),attendanceClass=$('rfStudentAttendanceClass'),attendanceDate=$('rfStudentAttendanceDate'),attendanceMonth=$('rfStudentAttendanceMonth'),attendanceStatus=$('rfStudentAttendanceStatus'),attendanceContent=$('rfStudentAttendanceContent');
let attendanceFetch=null,attendanceRequest=null,attendanceSerial=0,attendanceAccount=null,attendanceTimer=null,attendanceSignature="",attendanceSnapshot=null,attendanceEditing=null,attendanceSaving=false;
const schoolToday=()=>new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Kolkata',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date());
function setAttendanceDate(date,today=schoolToday()){
 const safe=date>today?today:date;
 attendanceDate.max=today;attendanceMonth.max=today.slice(0,7);
 attendanceDate.value=safe;attendanceMonth.value=safe.slice(0,7);
}
function setAttendanceEditControls(){
 const locked=!!attendanceEditing||attendanceSaving;
 for(const b of [attendanceClass,attendanceDate,attendanceMonth,$('rfStudentAttendanceToday'),$('rfStudentAttendanceRefresh')])b.disabled=locked;
 for(const b of $('rfStudentAttendanceRows').querySelectorAll('.rf-attendance-edit-button'))b.disabled=locked;
 for(const tick of $('rfStudentAttendanceRows').querySelectorAll('.rf-attendance-display-tick'))tick.disabled=locked||tick.dataset.editable!=='true';
}
function resetAttendanceEdit(){
 attendanceEditing=null;attendanceSaving=false;setAttendanceEditControls();
}
function editAttendance(student,r,desired){
 if(attendanceSaving||attendanceEditing||r.demo||!attendanceFetch)return;
 // A past correction is explicit: the row's edit button activates its
 // editor for that exact date, never changes the teacher portal's opt-in.
 attendanceRequest?.abort();attendanceRequest=null;attendanceSerial++;
 attendanceEditing={studentId:student.id,date:r.date,classKey:r.classKey,status:student.status,updatedAt:student.updated_at,draft:desired||student.status||'Not marked'};
 renderAttendance(r);setAttendanceEditControls();
 attendanceStatus.textContent='Editing '+student.name+' · '+r.date+'. Tick for Present, untick for Absent, then save or cancel.';
 $('rfStudentAttendanceEditor')?.focus();
}
async function saveAttendance(){
 const edit=attendanceEditing,fetcher=attendanceFetch,account=attendanceAccount,select=$('rfStudentAttendanceEditor');
 if(!edit||!select||attendanceSaving||!fetcher)return;
 // Retain the chosen status through a failed save; also pause background
 // refresh and prevent the selected date/class changing during the request.
 const desired=edit.draft;attendanceSaving=true;
 renderAttendance(attendanceSnapshot);setAttendanceEditControls();attendanceStatus.textContent='Saving attendance…';
 try{
  const response=await fetcher('/api/portal-admin/student-attendance',{method:'POST',cache:'no-store',headers:{'Content-Type':'application/json'},body:JSON.stringify({
   classKey:edit.classKey,date:edit.date,studentId:edit.studentId,status:desired,
   expectedStatus:edit.status,expectedUpdatedAt:edit.updatedAt,editPast:true
  })});
  const result=await response.json();
  if(!response.ok)throw Object.assign(Error(result.error||'Unable to save attendance.'),{status:response.status});
  if(attendanceFetch!==fetcher||attendanceAccount!==account||attendanceEditing!==edit)return;
  const changed=new Map((result.updates||[]).map(r=>[String(r.id),r]));
  const students=attendanceSnapshot.students.map(r=>changed.has(String(r.id))?{...r,...changed.get(String(r.id))}:r);
  const recordedTeachers=[...new Set(students.map(r=>r.teacher_name).filter(Boolean))];
  attendanceSnapshot={...attendanceSnapshot,students,teacher_name:recordedTeachers.join(', ')||attendanceSnapshot.teacher_name};
  resetAttendanceEdit();
  attendanceSignature=JSON.stringify([attendanceSnapshot.classKey,attendanceSnapshot.date,attendanceSnapshot.today,attendanceSnapshot.teacher_name,students,attendanceSnapshot.demo]);
  renderAttendance(attendanceSnapshot);
  attendanceStatus.textContent='Attendance saved. Staff and student portals will sync automatically.';
 }catch(err){
  if(attendanceFetch!==fetcher||attendanceAccount!==account||attendanceEditing!==edit)return;
  attendanceSaving=false;
  if(err.status===409){resetAttendanceEdit();renderAttendance(attendanceSnapshot);await loadStudentAttendance({preserve:true});attendanceStatus.textContent=err.message;}
  else{renderAttendance(attendanceSnapshot);setAttendanceEditControls();attendanceStatus.textContent=err.message;}
 }
}
function attendanceText(value){const d=new Date(value);return value&&Number.isFinite(d.getTime())?d.toLocaleString('en-IN',{timeZone:'Asia/Kolkata',day:'numeric',month:'short',year:'numeric',hour:'2-digit',minute:'2-digit'}):'—';}
function renderAttendance(r){
 const rows=Array.isArray(r.students)?r.students:[],total=rows.length,present=rows.filter(x=>x.status==='Present').length,absent=rows.filter(x=>x.status==='Absent').length;
 $('rfStudentAttendanceCaption').textContent=r.classKey+' · '+r.date;
 $('rfStudentAttendanceTeacher').textContent=r.teacher_name?(rows.some(x=>x.teacher_name)?'Recorded by for this date: ':'Assigned class teacher: ')+r.teacher_name:(r.date===r.today?'No currently assigned class teacher for this class.':'No teacher recorded for this date.');
 $('rfStudentAttendanceTotal').textContent=String(total);$('rfStudentAttendancePresent').textContent=String(present);$('rfStudentAttendanceAbsent').textContent=String(absent);$('rfStudentAttendanceUnmarked').textContent=String(total-present-absent);
 const tbody=$('rfStudentAttendanceRows'),key=r.classKey+'|'+r.date;
 if(tbody.dataset.attendanceKey!==key){tbody.replaceChildren();tbody.dataset.attendanceKey=key;}
 const existing=new Map([...tbody.children].map(row=>[row.dataset.studentId,row]));
 if(!total){
  tbody.replaceChildren();const row=element('tr'),cell=element('td','No students found for this class and date.');cell.colSpan=4;row.append(cell);tbody.append(row);
 }
 for(const student of rows){
  const id=String(student.id),status=student.status==='Present'||student.status==='Absent'?student.status:'Not marked';
  let row=existing.get(id);if(!row){row=element('tr');row.dataset.studentId=id;tbody.append(row);}
  existing.delete(id);
  const editing=attendanceEditing?.studentId===student.id;
  const signature=JSON.stringify([student.name,status,student.teacher_name,student.updated_at,r.demo,r.today,editing,editing?attendanceSaving:null]);
  if(row.dataset.attendanceSignature===signature)continue;
  row.dataset.attendanceSignature=signature;row.replaceChildren();
  const fields=[['Student',student.name||'Unnamed student'],['Attendance',status],['Recorded by',student.teacher_name||'—'],['Last updated',attendanceText(student.updated_at)]];
  for(const [label,text] of fields){const cell=element('td');cell.dataset.attendanceLabel=label;
   if(label==='Attendance'){
    const controls=element('div',undefined,'rf-attendance-edit-actions');
    if(editing){
     const tickLabel=element('label',undefined,'rf-attendance-check'),tick=element('input');tick.type='checkbox';tick.id='rfStudentAttendanceEditor';tick.className='rf-attendance-tick';tick.setAttribute('aria-label','Present — '+student.name);
     const indicator=element('span',''),clear=button('Not marked',()=>{if(attendanceEditing){attendanceEditing.draft='Not marked';sync();}});
     clear.classList.add('rf-attendance-clear');clear.setAttribute('aria-label','Not marked — '+student.name);
     const sync=()=>{const selected=attendanceEditing?.draft||'Not marked';tick.checked=selected==='Present';tick.indeterminate=selected==='Not marked';tick.setAttribute('aria-checked',tick.indeterminate?'mixed':String(tick.checked));indicator.textContent=selected;clear.setAttribute('aria-pressed',String(selected==='Not marked'));};
     tick.onchange=()=>{if(attendanceEditing){attendanceEditing.draft=tick.checked?'Present':'Absent';sync();}};tick.disabled=clear.disabled=attendanceSaving;sync();tickLabel.append(tick,indicator);
     const save=button('Save',saveAttendance),cancel=button('Cancel',()=>{resetAttendanceEdit();renderAttendance(r);attendanceStatus.textContent='';});
     save.className='btn-primary';save.id='rfStudentAttendanceSave';cancel.id='rfStudentAttendanceCancel';save.disabled=cancel.disabled=attendanceSaving;
     controls.append(tickLabel,clear,save,cancel);
    }else{
     const badge=element('span',text,'rf-student-attendance-badge');badge.dataset.status=status;
     const tickLabel=element('label',undefined,'rf-attendance-check'),tick=element('input');tick.type='checkbox';tick.className='rf-attendance-tick rf-attendance-display-tick';
     tick.checked=status==='Present';tick.indeterminate=status==='Not marked';tick.setAttribute('aria-checked',tick.indeterminate?'mixed':String(tick.checked));
     tick.setAttribute('aria-label','Quick attendance — '+student.name);tick.dataset.editable=String(!r.demo&&r.date===r.today);
     tick.disabled=!!attendanceEditing||attendanceSaving||tick.dataset.editable!=='true';
     tick.onchange=()=>editAttendance(student,attendanceSnapshot||r,tick.checked?'Present':'Absent');
     tickLabel.append(tick,badge);controls.append(tickLabel);
     if(!r.demo){const b=button('Edit',()=>editAttendance(student,attendanceSnapshot||r));b.classList.add('rf-attendance-edit-button');b.setAttribute('aria-label','Edit attendance — '+student.name);b.disabled=!!attendanceEditing||attendanceSaving;controls.append(b);}
    }
    cell.append(controls);
   }else cell.textContent=text;
   row.append(cell);
  }
 }
 if(total)for(const row of existing.values())row.remove();
 setAttendanceEditControls();
 attendanceContent.hidden=false;
}
async function loadStudentAttendance({preserve=false}={}){
 if(!attendanceFetch||attendanceEditing||attendanceSaving||attendanceView.classList.contains('hidden'))return;
 const date=attendanceDate.value,cls=attendanceClass.value;
 if(!date||!attendanceDate.validity.valid){attendanceStatus.textContent='Choose a valid date up to today.';attendanceContent.hidden=true;return;}
 attendanceRequest?.abort();const request=attendanceRequest=new AbortController(),seq=++attendanceSerial;
 if(!preserve){attendanceContent.hidden=true;attendanceStatus.textContent='Loading student attendance…';$('rfStudentAttendanceRefresh').disabled=true;}
 try{
  const query=new URLSearchParams({date});if(cls)query.set('classKey',cls);
  const response=await attendanceFetch('/api/portal-admin/student-attendance?'+query,{cache:'no-store',signal:request.signal});
  const r=await response.json();
  if(seq!==attendanceSerial||attendanceView.classList.contains('hidden'))return;
  if(!response.ok)throw Error(r.error||'Unable to load student attendance.');
  const classes=Array.isArray(r.classes)?r.classes:[],old=attendanceClass.value;
  const options=[...new Set([...classes,...(r.classKey?[r.classKey]:[])])];
  if(JSON.stringify([...attendanceClass.options].map(o=>o.value))!==JSON.stringify(['',...options]))
   attendanceClass.replaceChildren(new Option('Choose class',''),...options.map(c=>new Option(c,c)));
  const nextClass=r.classKey|| (options.includes(old)?old:'');
  if(attendanceClass.value!==nextClass)attendanceClass.value=nextClass;
  if(r.today){
   attendanceDate.max=r.today;attendanceMonth.max=r.today.slice(0,7);
   if(r.date&&r.date!==date)setAttendanceDate(r.date,r.today);
  }
  if(!r.classKey){
   attendanceContent.hidden=true;
   if(!cls&&options.length){attendanceClass.value=options[0];return loadStudentAttendance();}
   attendanceStatus.textContent=options.length?'Choose a class to view attendance.':'No classes found.';return;
  }
  attendanceSnapshot=r;const sig=JSON.stringify([r.classKey,r.date,r.today,r.teacher_name,r.students,r.demo]);
  if(sig!==attendanceSignature||attendanceContent.hidden){renderAttendance(r);attendanceSignature=sig;}
  attendanceStatus.textContent=r.demo?'Shared demo is read-only. Sign in to your school to edit attendance.':'';
 }catch(e){if(seq===attendanceSerial&&e.name!=='AbortError'){
  attendanceStatus.textContent=preserve&&!attendanceContent.hidden?'Live refresh interrupted; showing last loaded attendance. Retrying automatically.':e.message||'Unable to load student attendance. Refresh to retry.';
  if(!preserve)attendanceContent.hidden=true;
 }}
 finally{if(seq===attendanceSerial){attendanceRequest=null;setAttendanceEditControls();}}
}
window.openStudentAttendance=fetcher=>{
 resetAttendanceEdit();attendanceFetch=fetcher;
 const account=sessionStorage.getItem('currentUser');
 if(account!==attendanceAccount){attendanceAccount=account;attendanceSignature='';attendanceSnapshot=null;$('rfStudentAttendanceRows').replaceChildren();delete $('rfStudentAttendanceRows').dataset.attendanceKey;attendanceClass.replaceChildren(new Option('Choose class',''));setAttendanceDate(schoolToday());}
 if(!attendanceDate.value)setAttendanceDate(schoolToday());
 loadStudentAttendance();
 clearInterval(attendanceTimer);attendanceTimer=setInterval(()=>{
  if(!document.hidden&&attendanceFetch&&!attendanceRequest&&!attendanceView.classList.contains('hidden'))loadStudentAttendance({preserve:true});
 },10000);
};
window.closeStudentAttendance=()=>{clearInterval(attendanceTimer);attendanceTimer=null;attendanceSerial++;attendanceRequest?.abort();attendanceRequest=null;attendanceFetch=null;attendanceSnapshot=null;resetAttendanceEdit();};
attendanceClass.addEventListener('change',()=>loadStudentAttendance());
attendanceDate.addEventListener('change',()=>{if(attendanceDate.value)attendanceMonth.value=attendanceDate.value.slice(0,7);loadStudentAttendance();});
attendanceMonth.addEventListener('change',()=>{
 if(!attendanceMonth.value||!attendanceMonth.validity.valid)return;
 const month=attendanceMonth.value,today=schoolToday();
 const [year,number]=month.split('-').map(Number),lastDay=new Date(year,number,0).getDate();
 const chosenDay=Math.min(Number(attendanceDate.value.slice(8,10))||1,lastDay);
 setAttendanceDate(month+'-'+String(chosenDay).padStart(2,'0'),today);loadStudentAttendance();
});
$('rfStudentAttendanceToday').onclick=()=>{setAttendanceDate(schoolToday());loadStudentAttendance();};
$('rfStudentAttendanceRefresh').onclick=()=>loadStudentAttendance();
window.addEventListener('focus',()=>{if(attendanceFetch&&!attendanceRequest&&!attendanceView.classList.contains('hidden'))loadStudentAttendance({preserve:true});});
})();
