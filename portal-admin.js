(() => {
'use strict';
const $=id=>document.getElementById(id),panel=$('rfPortalAdmin'),dialog=$('rfPortalDialog'),body=$('rfPortalDialogBody');
let snapshot=null,snapshotAccount='',requesting=false,accountRole="student",assignmentSnapshot=null,assignmentSerial=0;
const element=(tag,value,cls)=>{const e=document.createElement(tag);if(value!==undefined)e.textContent=value;if(cls)e.className=cls;return e;};
function button(label,handler){const e=element('button',label,'btn-secondary');e.type='button';e.onclick=handler;return e;}
async function api(path='',method='GET',payload){const token=sessionStorage.getItem('authToken');const r=await fetch('/api/portal-admin'+path,{method,cache:'no-store',headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},body:payload===undefined?undefined:JSON.stringify(payload)});const result=await r.json();if(!r.ok)throw Object.assign(Error(result.error||'Portal operation failed.'),{status:r.status});return result;}
function modal(title){$('rfPortalDialogTitle').textContent=title;body.classList.remove('rf-staff-bulk-body');body.replaceChildren();if(!dialog.open)dialog.showModal();return body;}
$('rfPortalDialogClose').onclick=()=>dialog.close();dialog.addEventListener('close',()=>{body.classList.remove('rf-staff-bulk-body');body.replaceChildren();});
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
const schoolAccount=()=>String(sessionStorage.getItem('currentUser')||'').trim().toLowerCase();
let snapshotSerial=0;
async function refresh(){if(!panel.open)return;const account=schoolAccount(),serial=++snapshotSerial;message('Loading school portal settings…');try{const fresh=await api();if(serial!==snapshotSerial||account!==schoolAccount()||fresh.schoolEmail!==account)return;snapshot=fresh;snapshotAccount=account;render();message(snapshot.demo?'Shared demo is read-only.':'School portal settings · '+snapshot.year);}catch(e){if(serial===snapshotSerial&&schoolAccount()===account)message(e.message);}}
function refreshRows(role){if(role==='staff'&&window.switchStaffSection){/* staff directory refreshes on navigation and background sync */}if(panel.open)refresh();}
window.RFPortalCredential=async(role,id,action,name)=>{
 if(requesting)return;if(action==='reset'&&!confirm(role==='staff'?'Reissue '+name+'’s permanent roll-number password and sign out existing staff sessions?':'Reset '+name+'’s password? Existing password and sessions will stop working.'))return;
 requesting=true;modal('Login credentials · '+name).append(element('p',role==='staff'?'Loading assigned staff credentials…':'Generating or retrieving temporary credentials…'));
 try{const result=await api('/credential','POST',{role,memberId:id,action});if(!dialog.open)return;body.replaceChildren();
  const copyStatus=element('p','','rf-credential-copy-status');copyStatus.setAttribute('role','status');
  if(result.rollNumber){body.append(element('p',(role==='staff'?'Staff':'Student')+' Roll Number'));const roll=element('input');roll.type='text';roll.readOnly=true;roll.value=result.rollNumber;roll.autocomplete='off';roll.setAttribute('aria-label','Roll number');body.append(roll,button('Copy roll number',()=>copyCredential(roll.value,copyStatus,roll)));}
  body.append(element('p',result.passwordIsRollNumber?(role==='staff'?'Permanent password (staff roll number):':'Password (student roll number):'):'Temporary password (copy now):'));const secret=element('input');secret.type='text';secret.readOnly=true;secret.value=result.password;secret.autocomplete='off';secret.setAttribute('aria-label',role==='staff'?'Permanent password':'Temporary password');body.append(secret,button('Copy password',()=>copyCredential(secret.value,copyStatus,secret)));
  if(role==='staff'&&result.rollNumber)body.append(button('Copy both credentials',()=>copyCredential('Staff Roll Number: '+result.rollNumber+'\nPassword: '+secret.value,copyStatus)));
  body.append(copyStatus);
  body.append(element('p',role==='staff'?'The staff password is permanently their own 12-digit roll number. Staff cannot change it. Share login credentials privately; you can disable access in Login Accounts.':result.passwordIsRollNumber?'Student login uses student name, father name and the 12-digit roll number as password. Share it privately with the parent.':'Give this password privately to the parent. Student login uses student name, father name and this password.','rf-portal-muted'));
  document.querySelectorAll('[data-portal-member]').forEach(b=>{if(b.dataset.portalMember===id&&b.dataset.portalRole===role){b.dataset.portalAction=role==='staff'?'reveal':'reset';b.textContent=role==='staff'?'View password':'Reset password';}});
  const rowBtn=document.querySelectorAll('.rf-portal-row-button');for(const b of rowBtn)if(b.dataset.member===id){b.textContent=role==='staff'?'View password':'Reset password';b.dataset.action=role==='staff'?'reveal':'reset';}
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
const bulkStaffButton=$('rfBulkStaffPasswords'),regenerateStaffButton=$('rfRegenerateStaffPasswords');
const regenStorageKey=()=> 'rf.staff.regenerate.'+String(sessionStorage.currentUser||'');
const pendingRegeneration=()=>{try{return sessionStorage.getItem(regenStorageKey())||'';}catch{return '';}};
function storeRegeneration(value){try{if(value)sessionStorage.setItem(regenStorageKey(),value);else sessionStorage.removeItem(regenStorageKey());}catch{}}
function syncStaffBulkButtons(){
 const locked=!snapshot||snapshotAccount!==schoolAccount()||!!snapshot.demo||requesting||(snapshot.locked||[]).includes('staff_portal');
 const resume=!!pendingRegeneration();bulkStaffButton.disabled=locked||resume;regenerateStaffButton.disabled=locked;
 regenerateStaffButton.textContent=resume?'Resume Password Regeneration':'Regenerate All Passwords';
}
function viewReadyPasswords(){dialog.close();chooseAccounts('staff');accountSearch.value='';renderAccounts();const ready=$('rfPortalStaff').querySelector('button');ready?.focus();}
function assertStaffAccount(expected){
 const current=schoolAccount();
 if(!current||current!==expected)throw Object.assign(Error(current?'School account changed. Return to the original school to continue.':'School session ended. Sign back in to the same school to continue.'),{accountChanged:true});
}
async function staffBatch(expected,payload){
 assertStaffAccount(expected);
 const request={...payload,expectedSchool:expected},sentToken=sessionStorage.getItem('authToken');
 let result;
 try{result=await api('/staff-passwords/bulk','POST',request);}
 catch(e){
  if(e.status!==401)throw e;
  assertStaffAccount(expected);
  // A normal bearer refresh is not a school change. Retry the exact same
  // cursor/operation after a refresh, only if still authenticated to this school.
  const latest=sessionStorage.getItem('authToken');
  if(!latest||latest===sentToken){
   let renewed=false;try{renewed=await window.rfResumeAdminSession?.();}catch{}
   assertStaffAccount(expected);
   if(!renewed)throw Error('School session expired. Sign back in to the same school to continue.');
  }
  assertStaffAccount(expected);
  result=await api('/staff-passwords/bulk','POST',request);
 }
 assertStaffAccount(expected);return result;
}
async function bulkStaff(regenerate=false){
 const account=schoolAccount();
 if(requesting||!snapshot||snapshot.demo||(snapshot.locked||[]).includes('staff_portal'))return;
 if(!account||snapshotAccount!==account){void refresh();return;}
 let operationId=regenerate?pendingRegeneration():'';
 if(!regenerate&&pendingRegeneration())return;
 // Resuming the exact operation is safe. A new regeneration always requires
 // explicit confirmation because it revokes every current staff password.
 if(regenerate&&!operationId){
  if(!confirm('Reissue ALL active staff passwords as their permanent 12-digit roll numbers, including staff outside the current search? The roll number does not change, but active staff sessions will be signed out. Disabled and archived logins stay unchanged. Continue?'))return;
  operationId=crypto.randomUUID();storeRegeneration(operationId);
 }else if(!regenerate&&!confirm('Synchronize permanent roll-number passwords for all active staff, including staff outside the current search? Legacy stored passwords will be updated to the staff member’s own roll number, and affected staff sessions will be signed out. Already-correct credentials and disabled logins stay unchanged.'))return;
 requesting=true;syncStaffBulkButtons();
 const modalBody=modal(regenerate?'Regenerate All Staff Passwords':'Bulk Generate Staff Passwords'),progress=element('p','Preparing staff accounts…'),note=element('p','Keep this window open until the operation finishes.','rf-staff-bulk-note');
 modalBody.classList.add('rf-staff-bulk-body');progress.setAttribute('role','status');modalBody.append(progress,note);$('rfPortalDialogClose').disabled=true;
 const onCancel=e=>e.preventDefault();dialog.addEventListener('cancel',onCancel);
 const totals={generated:0,reset:0,pending:0,disabled:0,processed:0};
 const storageKey=regenStorageKey();
 let after='',failed=false,superseded=false,accountChanged=false;
 try{
  do{
   const result=await staffBatch(account,regenerate?{after,mode:'regenerate',operationId,confirm:true}:{after});
   for(const k of Object.keys(totals))totals[k]+=Number(result[k])||0;
   progress.textContent='Processed '+totals.processed+' staff · '+(totals.generated+totals.reset)+' passwords updated';
   after=result.next;
  }while(after);
 }catch(e){
  failed=true;superseded=regenerate&&e.status===409&&/superseded/i.test(e.message);accountChanged=!!e.accountChanged||schoolAccount()!==account||e.status===409&&/school account changed/i.test(e.message);
  note.textContent=e.message+(regenerate?(accountChanged?' Return to the same school and use Resume Password Regeneration. Saved batches will not be repeated.':superseded?' Review Staff Login Accounts before starting a fresh operation.':' Choose Resume Password Regeneration to safely finish this operation without regenerating completed batches again.'):' Refresh before trying again. Unrevealed temporary passwords will be preserved.');
 }finally{
  if(regenerate&&(!failed||superseded))try{if(sessionStorage.getItem(storageKey)===operationId)sessionStorage.removeItem(storageKey);}catch{}
  progress.textContent=(failed?'Partially completed':'Completed')+' · '+totals.processed+' staff checked';
  const grid=element('div',undefined,'rf-profile-grid');
  for(const [label,value] of [['New passwords',totals.generated],['Passwords reset',totals.reset],['Already ready (unchanged)',totals.pending],['Disabled logins skipped',totals.disabled]]){const item=element('div');item.append(element('small',label),element('strong',String(value)));grid.append(item);}
  modalBody.append(grid);const actions=element('div',undefined,'rf-staff-bulk-result-actions');
  if(!failed){
   const ready=totals.generated+totals.reset+totals.pending;
   note.textContent=ready?(totals.generated+totals.reset===0?'Success: '+ready+' active staff password(s) are already ready. Nothing needed to change. ':ready+' staff permanent roll-number password(s) ready. ')+'The permanent password is the staff member’s own 12-digit roll number. Use View password next to each staff member to copy it and share privately. Staff cannot change their password.':'No active staff passwords needed generation. Disabled logins were left unchanged.';
   actions.append(button('View Staff Passwords',viewReadyPasswords));
  }else if(regenerate&&!superseded&&!accountChanged)actions.append(button('Resume Password Regeneration',()=>bulkStaff(true)));
  if(actions.childElementCount)modalBody.append(actions);
  dialog.removeEventListener('cancel',onCancel);$('rfPortalDialogClose').disabled=false;requesting=false;syncStaffBulkButtons();
  refreshRows('staff');
 }
}
bulkStaffButton.onclick=()=>bulkStaff(false);regenerateStaffButton.onclick=()=>bulkStaff(true);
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
 if(!snapshot)return;const r=snapshot,role=accountRole;const roleLocked=(r.locked||[]).includes(role+'_portal');bulkButton.disabled=!!r.demo||requesting||(r.locked||[]).includes('student_portal');syncStaffBulkButtons();
 $('rfStudentAccountCount').textContent=r.students.length;$('rfStaffAccountCount').textContent=r.staff.length;
 const target=$(role==='student'?'rfPortalStudents':'rfPortalStaff'),inactive=$(role==='student'?'rfPortalStaff':'rfPortalStudents');target.replaceChildren();inactive.replaceChildren();
 const q=accountSearch.value.trim().toLowerCase(),people=(role==='student'?r.students:r.staff).filter(p=>[p.name,p.father,p.class_section,p.staff_code,p.roll_number].some(v=>String(v||'').toLowerCase().includes(q)));
 if(!people.length){target.append(element('p',q?'No matching accounts.':'No '+role+' login accounts yet.','rf-portal-muted'));return;}
 for(const p of people){const item=element('div',undefined,'rf-portal-admin-row');const label=element('div');label.append(element('strong',p.name),element('small',role==='staff'?'Staff ID '+p.staff_code+' · Roll '+p.roll_number:(p.class_section||'')+' · '+(p.father||'')+' · Roll '+p.roll_number));item.append(label);if(roleLocked)item.append(element('small','Login locked by VidyaAxis Support','rf-portal-muted'));else if(!r.demo){item.append(button(p.enabled?(role==='staff'?'View password':p.initial_available?'Reveal password':'Reset password'):'Generate password',()=>window.RFPortalCredential(role,p.id,p.enabled?(role==='staff'?'reveal':p.initial_available?'reveal':'reset'):'issue',p.name)));if(role==='staff')item.append(button('View Portal',()=>window.RFViewStaffPortal(p.id)));if(p.enabled)item.append(button('Disable login',async()=>{if(!confirm('Disable '+p.name+'’s portal login?'))return;try{await api('/credential','POST',{role,memberId:p.id,action:'disable'});refresh();}catch(e){message(e.message);}}));}target.append(item);}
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

// Admin-only class roll call. All marks are local drafts until one atomic save.
const attendanceView=$('studentAttendanceView'),attendanceClass=$('rfStudentAttendanceClass'),attendanceDate=$('rfStudentAttendanceDate'),attendanceMonth=$('rfStudentAttendanceMonth'),attendanceStatus=$('rfStudentAttendanceStatus'),attendanceContent=$('rfStudentAttendanceContent');
const attendancePast=$('rfStudentAttendancePastEdit'),attendanceSave=$('rfStudentAttendanceSave'),attendanceCancel=$('rfStudentAttendanceCancel'),attendanceAll=$('rfStudentAttendanceMarkAll');
let attendanceFetch=null,attendanceRequest=null,attendanceSerial=0,attendanceAccount=null,attendanceTimer=null,attendanceSignature="",attendanceSnapshot=null,attendanceSaving=false,attendanceDraft=new Map();
const schoolToday=()=>new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Kolkata',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date());
const attendanceRows=()=>attendanceSnapshot?.students||[];
const attendanceReady=()=>!!attendanceSnapshot&&!attendanceContent.hidden&&attendanceClass.value===attendanceSnapshot.classKey&&attendanceDate.value===attendanceSnapshot.date;
const attendanceCanEdit=()=>attendanceReady()&&!attendanceSnapshot.demo&&(attendanceSnapshot.date===attendanceSnapshot.today||attendancePast.checked);
const attendanceDirty=()=>attendanceDraft.size>0;
const statusFor=student=>{
 const id=String(student.id);
 if(attendanceDraft.has(id))return attendanceDraft.get(id);
 // First roll call: unopened/unchecked pupils are absent only when the user
 // explicitly saves today's class. A saved Not marked remains explicit.
 return student.status===null&&attendanceCanEdit()&&attendanceSnapshot.date===attendanceSnapshot.today?'Absent':student.status||'Not marked';
};
const pendingEntries=()=>attendanceRows().flatMap(s=>{
 const status=statusFor(s);
 if(!attendanceCanEdit()||status===s.status||s.status===null&&status==='Not marked'&&!attendanceDraft.has(String(s.id)))return [];
 return [{studentId:String(s.id),status,expectedStatus:s.status,expectedUpdatedAt:s.updated_at}];
});
function setAttendanceDate(date,today=schoolToday()){
 const safe=date>today?today:date;attendanceDate.max=today;attendanceMonth.max=today.slice(0,7);attendanceDate.value=safe;attendanceMonth.value=safe.slice(0,7);
}
function attendanceText(value){const d=new Date(value);return value&&Number.isFinite(d.getTime())?d.toLocaleString('en-IN',{timeZone:'Asia/Kolkata',day:'numeric',month:'short',year:'numeric',hour:'2-digit',minute:'2-digit'}):'—';}
function setAttendanceControls(){
 const editable=attendanceCanEdit()&&!attendanceSaving,ready=attendanceReady(),demo=!!attendanceSnapshot?.demo;
 for(const control of [attendanceClass,attendanceDate,attendanceMonth,$('rfStudentAttendanceToday'),$('rfStudentAttendanceRefresh')])control.disabled=attendanceSaving;
 attendancePast.disabled=attendanceSaving||!ready||demo||attendanceSnapshot.date===attendanceSnapshot.today;
 attendancePast.closest('label').hidden=!attendanceSnapshot||attendanceSnapshot.date===attendanceSnapshot.today;
 attendanceAll.disabled=!editable||!attendanceRows().length;
 attendanceSave.disabled=!editable||!pendingEntries().length;
 attendanceSave.textContent=attendanceSaving?'Saving attendance…':'Save Attendance';
 attendanceCancel.disabled=attendanceSaving||!attendanceDirty();
 $('rfStudentAttendanceBatchTools').hidden=demo;
 $('rfStudentAttendanceSavebar').hidden=demo;
 for(const control of $('rfStudentAttendanceRows').querySelectorAll('input,button'))control.disabled=!editable;
 if(ready)$('rfStudentAttendanceHint').textContent=demo?'':attendanceCanEdit()?(attendanceSnapshot.date===attendanceSnapshot.today?'Tick = Present. Unticked new pupils = Absent when you save. Use Not marked to leave a pupil unmarked.':'Tick = Present; untick = Absent. Use Not marked if needed. Save once for the selected date.'):'Past attendance is read-only. Enable Past Attendance Changes to edit.';
}
function updateAttendanceCounts(){
 const rows=attendanceRows(),present=rows.filter(s=>statusFor(s)==='Present').length,absent=rows.filter(s=>statusFor(s)==='Absent').length;
 $('rfStudentAttendanceTotal').textContent=String(rows.length);$('rfStudentAttendancePresent').textContent=String(present);$('rfStudentAttendanceAbsent').textContent=String(absent);$('rfStudentAttendanceUnmarked').textContent=String(rows.length-present-absent);
 setAttendanceControls();
}
function syncAttendanceRow(row,student){
 const status=statusFor(student),raw=attendanceDraft.get(String(student.id)),tick=row.querySelector('.rf-attendance-tick'),badge=row.querySelector('.rf-student-attendance-badge'),clear=row.querySelector('.rf-attendance-clear');
 row.querySelector('[data-attendance-label="Student"]').textContent=student.name||'Unnamed student';
 badge.textContent=student.status===null&&raw===undefined&&status==='Absent'?'Absent on save':status;badge.dataset.status=status;
 tick.checked=status==='Present';tick.indeterminate=status==='Not marked';tick.setAttribute('aria-checked',tick.indeterminate?'mixed':String(tick.checked));tick.setAttribute('aria-label','Present — '+student.name);
 clear.setAttribute('aria-pressed',String(raw==='Not marked'));clear.setAttribute('aria-label','Not marked — '+student.name);clear.hidden=!!attendanceSnapshot.demo;
 row.querySelector('[data-attendance-label="Recorded by"]').textContent=student.teacher_name||'—';
 row.querySelector('[data-attendance-label="Last updated"]').textContent=attendanceText(student.updated_at);
}
function setAttendanceMark(id,status,row){
 if(!attendanceCanEdit()||attendanceSaving)return;
 // Invalidate an in-flight quiet refresh; never discard marks mid-roll-call.
 if(attendanceRequest){attendanceRequest.abort();attendanceRequest=null;attendanceSerial++;}
 const student=attendanceRows().find(s=>String(s.id)===id);if(!student)return;
 if(student.status===status)attendanceDraft.delete(id);else attendanceDraft.set(id,status);
 syncAttendanceRow(row,student);updateAttendanceCounts();
 attendanceStatus.textContent=attendanceDirty()?'Unsaved changes. Save once after marking the class.':'';
}
function renderAttendance(r){
 const rows=r.students||[],tbody=$('rfStudentAttendanceRows'),key=r.classKey+'|'+r.date;
 attendanceContent.hidden=false;
 $('rfStudentAttendanceCaption').textContent=r.classKey+' · '+r.date;
 $('rfStudentAttendanceTeacher').textContent=r.teacher_name?(rows.some(x=>x.teacher_name)?'Recorded by for this date: ':'Assigned class teacher: ')+r.teacher_name:(r.date===r.today?'No currently assigned class teacher for this class.':'No teacher recorded for this date.');
 if(tbody.dataset.attendanceKey!==key){tbody.replaceChildren();tbody.dataset.attendanceKey=key;}
 const existing=new Map([...tbody.children].map(row=>[row.dataset.studentId,row]));
 if(!rows.length){
  tbody.replaceChildren();const row=element('tr'),cell=element('td','No students found for this class and date.');cell.colSpan=4;row.append(cell);tbody.append(row);
 }
 for(const student of rows){
  const id=String(student.id);let row=existing.get(id);
  if(!row){
   row=element('tr');row.dataset.studentId=id;
   for(const label of ['Student','Attendance','Recorded by','Last updated']){
    const cell=element('td');cell.dataset.attendanceLabel=label;
    if(label==='Attendance'){
     const controls=element('div',undefined,'rf-attendance-edit-actions'),tickLabel=element('label',undefined,'rf-attendance-check'),tick=element('input');
     tick.type='checkbox';tick.className='rf-attendance-tick';
     const badge=element('span','','rf-student-attendance-badge');tickLabel.append(tick,badge);
     const clear=button('Not marked',()=>setAttendanceMark(id,'Not marked',row));clear.classList.add('rf-attendance-clear');
     tick.onchange=()=>setAttendanceMark(id,tick.checked?'Present':'Absent',row);controls.append(tickLabel,clear);cell.append(controls);
    }
    row.append(cell);
   }
   tbody.append(row);
  }
  existing.delete(id);syncAttendanceRow(row,student);
 }
 if(rows.length)for(const row of existing.values())row.remove();
 attendanceContent.hidden=false;updateAttendanceCounts();
}
async function saveAttendance(){
 if(!attendanceCanEdit()||attendanceSaving||!attendanceFetch)return;
 const entries=pendingEntries();if(!entries.length)return;
 const snapshot=attendanceSnapshot,fetcher=attendanceFetch,account=attendanceAccount;
 attendanceRequest?.abort();attendanceRequest=null;const seq=++attendanceSerial;
 attendanceSaving=true;setAttendanceControls();attendanceStatus.textContent='Saving attendance…';
 try{
  const response=await fetcher('/api/portal-admin/student-attendance',{method:'POST',cache:'no-store',headers:{'Content-Type':'application/json'},body:JSON.stringify({classKey:snapshot.classKey,date:snapshot.date,entries,editPast:attendancePast.checked})});
  const result=await response.json();if(!response.ok)throw Object.assign(Error(result.error||'Unable to save attendance.'),{status:response.status});
  if(attendanceFetch!==fetcher||attendanceAccount!==account||seq!==attendanceSerial)return;
  const changed=new Map((result.updates||[]).map(r=>[String(r.id),r]));
  const students=snapshot.students.map(r=>changed.has(String(r.id))?{...r,...changed.get(String(r.id))}:r);
  const recordedTeachers=[...new Set(students.map(r=>r.teacher_name).filter(Boolean))];
  attendanceSnapshot={...snapshot,students,teacher_name:recordedTeachers.join(', ')||snapshot.teacher_name};
  attendanceDraft.clear();attendanceSignature=JSON.stringify([snapshot.classKey,snapshot.date,snapshot.today,attendanceSnapshot.teacher_name,students,snapshot.demo]);
  attendanceSaving=false;renderAttendance(attendanceSnapshot);
  attendanceStatus.textContent='Attendance saved. Staff and student portals will sync automatically.';
 }catch(err){
  if(attendanceFetch!==fetcher||attendanceAccount!==account||seq!==attendanceSerial)return;
  attendanceStatus.textContent=err.message+(err.status===409?' Refresh the class before saving again.':' Your unsaved marks are retained.');
 }finally{if(attendanceFetch===fetcher&&attendanceAccount===account&&seq===attendanceSerial){attendanceSaving=false;setAttendanceControls();}}
}
async function loadStudentAttendance({preserve=false}={}){
 if(!attendanceFetch||attendanceSaving||attendanceView.classList.contains('hidden')||preserve&&attendanceDirty())return;
 const date=attendanceDate.value,cls=attendanceClass.value;
 if(!date||!attendanceDate.validity.valid){attendanceStatus.textContent='Choose a valid date up to today.';attendanceContent.hidden=true;return;}
 attendanceRequest?.abort();const request=attendanceRequest=new AbortController(),seq=++attendanceSerial;
 if(!preserve){attendanceContent.hidden=true;attendanceStatus.textContent='Loading student attendance…';setAttendanceControls();}
 try{
  const query=new URLSearchParams({date});if(cls)query.set('classKey',cls);
  const response=await attendanceFetch('/api/portal-admin/student-attendance?'+query,{cache:'no-store',signal:request.signal});
  const r=await response.json();
  if(seq!==attendanceSerial||attendanceView.classList.contains('hidden')||preserve&&attendanceDirty())return;
  if(!response.ok)throw Error(r.error||'Unable to load student attendance.');
  const classes=Array.isArray(r.classes)?r.classes:[],old=attendanceClass.value;
  const options=[...new Set([...classes,...(r.classKey?[r.classKey]:[])])];
  if(JSON.stringify([...attendanceClass.options].map(o=>o.value))!==JSON.stringify(['',...options]))attendanceClass.replaceChildren(new Option('Choose class',''),...options.map(c=>new Option(c,c)));
  const nextClass=r.classKey||(options.includes(old)?old:'');
  if(attendanceClass.value!==nextClass)attendanceClass.value=nextClass;
  if(r.today){attendanceDate.max=r.today;attendanceMonth.max=r.today.slice(0,7);if(r.date&&r.date!==date)setAttendanceDate(r.date,r.today);}
  if(!r.classKey){attendanceContent.hidden=true;if(!cls&&options.length){attendanceClass.value=options[0];return loadStudentAttendance();}attendanceStatus.textContent=options.length?'Choose a class to view attendance.':'No classes found.';return;}
  if(attendanceSnapshot?.classKey!==r.classKey||attendanceSnapshot?.date!==r.date||attendanceSnapshot?.today!==r.today)attendancePast.checked=false;
  attendanceSnapshot=r;const sig=JSON.stringify([r.classKey,r.date,r.today,r.teacher_name,r.students,r.demo]);
  if(sig!==attendanceSignature||attendanceContent.hidden){renderAttendance(r);attendanceSignature=sig;}
  if(r.demo)attendanceStatus.textContent='Shared demo is read-only. Sign in to your school to edit attendance.';
  else if(!preserve)attendanceStatus.textContent='';
 }catch(e){if(seq===attendanceSerial&&e.name!=='AbortError'){
  attendanceStatus.textContent=preserve&&!attendanceContent.hidden?'Live refresh interrupted; showing last loaded attendance. Retrying automatically.':e.message||'Unable to load student attendance. Refresh to retry.';
  if(!preserve)attendanceContent.hidden=true;
 }}finally{if(seq===attendanceSerial){attendanceRequest=null;setAttendanceControls();}}
}
function discardForNavigation(){
 if(attendanceSaving)return false;
 if(attendanceDirty()&&!confirm('Discard unsaved attendance changes?'))return false;
 attendanceDraft.clear();attendancePast.checked=false;return true;
}
function restoreAttendanceSelection(){if(attendanceSnapshot){attendanceClass.value=attendanceSnapshot.classKey;setAttendanceDate(attendanceSnapshot.date,attendanceSnapshot.today);}}
window.openStudentAttendance=fetcher=>{
 attendanceDraft.clear();attendancePast.checked=false;attendanceSaving=false;attendanceFetch=fetcher;
 const account=sessionStorage.getItem('currentUser');
 if(account!==attendanceAccount){attendanceAccount=account;attendanceSignature='';attendanceSnapshot=null;$('rfStudentAttendanceRows').replaceChildren();delete $('rfStudentAttendanceRows').dataset.attendanceKey;attendanceClass.replaceChildren(new Option('Choose class',''));setAttendanceDate(schoolToday());}
 if(!attendanceDate.value)setAttendanceDate(schoolToday());
 loadStudentAttendance();
 clearInterval(attendanceTimer);attendanceTimer=setInterval(()=>{if(!document.hidden&&attendanceFetch&&!attendanceRequest&&!attendanceView.classList.contains('hidden'))loadStudentAttendance({preserve:true});},10000);
};
window.closeStudentAttendance=()=>{clearInterval(attendanceTimer);attendanceTimer=null;attendanceSerial++;attendanceRequest?.abort();attendanceRequest=null;attendanceFetch=null;attendanceSnapshot=null;attendanceDraft.clear();attendancePast.checked=false;attendanceSaving=false;setAttendanceControls();};
attendanceClass.addEventListener('change',()=>{if(!discardForNavigation())return restoreAttendanceSelection();loadStudentAttendance();});
attendanceDate.addEventListener('change',()=>{if(!discardForNavigation())return restoreAttendanceSelection();if(attendanceDate.value)attendanceMonth.value=attendanceDate.value.slice(0,7);loadStudentAttendance();});
attendanceMonth.addEventListener('change',()=>{if(!attendanceMonth.value||!attendanceMonth.validity.valid)return;if(!discardForNavigation())return restoreAttendanceSelection();const month=attendanceMonth.value,today=schoolToday();const [year,number]=month.split('-').map(Number),lastDay=new Date(year,number,0).getDate();const chosenDay=Math.min(Number(attendanceDate.value.slice(8,10))||1,lastDay);setAttendanceDate(month+'-'+String(chosenDay).padStart(2,'0'),today);loadStudentAttendance();});
$('rfStudentAttendanceToday').onclick=()=>{if(!discardForNavigation())return;setAttendanceDate(schoolToday());loadStudentAttendance();};
$('rfStudentAttendanceRefresh').onclick=()=>{if(!discardForNavigation())return;loadStudentAttendance();};
attendancePast.onchange=()=>{
 if(!attendancePast.checked&&attendanceDirty()){if(!confirm('Discard unsaved past attendance changes?')){attendancePast.checked=true;return;}attendanceDraft.clear();}
 if(attendanceSnapshot)renderAttendance(attendanceSnapshot);
};
attendanceAll.onclick=()=>{
 if(!attendanceCanEdit()||attendanceSaving)return;
 if(attendanceRequest){attendanceRequest.abort();attendanceRequest=null;attendanceSerial++;}
 for(const student of attendanceRows()){const id=String(student.id);if(student.status==='Present')attendanceDraft.delete(id);else attendanceDraft.set(id,'Present');}
 renderAttendance(attendanceSnapshot);attendanceStatus.textContent='All pupils selected as Present. Untick any absent pupils, then save.';
};
attendanceCancel.onclick=()=>{if(attendanceSaving)return;attendanceDraft.clear();if(attendanceSnapshot)renderAttendance(attendanceSnapshot);attendanceStatus.textContent='Changes discarded.';};
attendanceSave.onclick=saveAttendance;
window.addEventListener('focus',()=>{if(attendanceFetch&&!attendanceRequest&&!attendanceView.classList.contains('hidden'))loadStudentAttendance({preserve:true});});
// Notice Board owns only its own form and uses the existing authenticated
// admin fetcher. Repeated POST attempts reuse the request id until confirmed.
const noticeForm=$('schoolNoticeForm'),noticeList=$('schoolNoticeList'),noticeStatus=$('schoolNoticeStatus');
let noticeFetch=null,noticeSerial=0,noticeBusy=false,noticeReadOnly=true,noticeRequest=null;
function noticeControls(){for(const el of noticeForm.elements)el.disabled=noticeBusy||noticeReadOnly;for(const el of noticeList.querySelectorAll('button'))el.disabled=noticeBusy||noticeReadOnly;$('schoolNoticeRefresh').disabled=noticeBusy;}
const noticeOpen=()=>noticeFetch&&!$('schoolNoticeView').classList.contains('hidden');
async function noticeApi(path='',method='GET',payload){
 const response=await noticeFetch('/api/portal-admin/notices'+path,{method,cache:'no-store',headers:{'Content-Type':'application/json'},body:payload===undefined?undefined:JSON.stringify(payload)});
 const d=await response.json();if(!response.ok)throw Error(d.error||'Notice operation failed. Try again.');return d;
}
function renderNoticeAdmin(d){
 noticeReadOnly=!!d.demo;noticeList.replaceChildren();$('schoolNoticeCount').textContent='('+d.notices.length+')';
 if(!d.notices.length)noticeList.append(element('p','No active notices.'));
 for(const n of d.notices){
  const article=element('article',undefined,'rf-school-notice'),header=element('div',undefined,'rf-notice-header');
  header.append(element('h4',n.title),button('Remove',()=>removeNotice(n.id)));
  article.append(header,element('p',n.message),element('small','Posted '+new Intl.DateTimeFormat('en-IN',{day:'numeric',month:'short',year:'numeric',hour:'numeric',minute:'2-digit',timeZone:'Asia/Kolkata'}).format(new Date(n.created_at))+' IST'));
  noticeList.append(article);
 }
 noticeControls();
}
async function refreshNotices(message=null){
 const run=++noticeSerial,account=schoolAccount();
 if(!noticeOpen())return;
 if(!message)noticeStatus.textContent='Loading notices…';
 try{const d=await noticeApi();if(run!==noticeSerial||!noticeOpen()||account!==schoolAccount())return;renderNoticeAdmin(d);noticeStatus.textContent=message||(d.demo?'This account is read-only.':'');}
 catch(e){if(run===noticeSerial&&noticeOpen()&&account===schoolAccount()){noticeStatus.textContent=message?message+' Could not refresh the list. Tap Refresh.':e.message;noticeControls();}}
}
window.openSchoolNotices=fetcher=>{noticeFetch=fetcher;noticeReadOnly=true;noticeBusy=false;noticeControls();refreshNotices();};
window.closeSchoolNotices=()=>{noticeSerial++;noticeFetch=null;noticeBusy=false;noticeReadOnly=true;noticeRequest=null;noticeForm.reset();noticeStatus.textContent='';noticeList.replaceChildren();$('schoolNoticeCount').textContent='';noticeControls();};
noticeForm.onsubmit=async e=>{
 e.preventDefault();if(!noticeOpen()||noticeBusy||noticeReadOnly)return;
 const title=noticeForm.elements.title.value.trim(),message=noticeForm.elements.message.value.trim();
 if(!message){noticeStatus.textContent='Enter a notice message.';return;}
 const signature=JSON.stringify([title,message]);if(noticeRequest?.signature!==signature)noticeRequest={signature,id:crypto.randomUUID()};
 const account=schoolAccount(),serial=noticeSerial;noticeBusy=true;noticeControls();noticeStatus.textContent='Posting notice…';
 try{await noticeApi('','POST',{id:noticeRequest.id,title,message});if(!noticeOpen()||serial!==noticeSerial||schoolAccount()!==account)return;noticeForm.reset();noticeRequest=null;await refreshNotices('Notice posted successfully.');}
 catch(e){if(noticeOpen()&&serial===noticeSerial&&schoolAccount()===account)noticeStatus.textContent=e.message;}
 finally{if(noticeOpen()&&schoolAccount()===account){noticeBusy=false;noticeControls();}}
};
async function removeNotice(id){
 if(!noticeOpen()||noticeBusy||noticeReadOnly||!confirm('Remove this notice from all staff and student home pages?'))return;
 const account=schoolAccount(),serial=noticeSerial;noticeBusy=true;noticeControls();noticeStatus.textContent='Removing notice…';
 try{await noticeApi('/'+encodeURIComponent(id),'DELETE');if(!noticeOpen()||serial!==noticeSerial||schoolAccount()!==account)return;await refreshNotices('Notice removed.');}
 catch(e){if(noticeOpen()&&serial===noticeSerial&&schoolAccount()===account)noticeStatus.textContent=e.message;}
 finally{if(noticeOpen()&&schoolAccount()===account){noticeBusy=false;noticeControls();}}
}
$('schoolNoticeRefresh').onclick=()=>{if(!noticeBusy)refreshNotices();};
})();
