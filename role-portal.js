(() => {
'use strict';
const $=id=>document.getElementById(id),role=new URLSearchParams(location.search).get('role')==='staff'?'staff':'student',key='rfMemberSession:'+role;
const deviceKey=window.rfDeviceKey||((x)=>x),logoutKey=deviceKey('rfMemberLogoutPending:'+role);
let token=localStorage.getItem(logoutKey)?'':sessionStorage.getItem(key)||'',dash,appView='home',dashboardRequest=0,feeOfficeAvailable=false;
let feeData=null,feeOpen=false,feeLoading=false,feeCategory='regular',feeGeneration=0,feeTransportMonth='',feeTransportAll=false,feeRegularMonth='',feeRegularAll=false;
const inApp=document.documentElement.classList.contains('rf-android-app');
const supply=window.RFSupplyUI?.create($('rpSupplyRecords'),api);
const el=(tag,text,cls)=>{const n=document.createElement(tag);if(text!==undefined)n.textContent=text;if(cls)n.className=cls;return n;};
const msg=t=>{$('rpMessage').textContent=t;$('rpAuthMessage').textContent=t;};
function page(name){for(const k of ['Login','Dashboard'])$('rp'+k).hidden=k!==name;const inDashboard=name==='Dashboard';$('authWrapper').hidden=inDashboard;$('rpTop').hidden=!inDashboard;$('rpMain').hidden=!inDashboard;$('rpLogout').hidden=!inDashboard;window.rfSessionStartup?.finish();}
function signout(){resetDriverRecords();delete document.body.dataset.driverOnly;window.rfDriverLocation?.configure(false,api);renderSchoolNotices([]);feeOfficeAvailable=false;void window.rfStaffFees?.(api,{});if(localStorage.getItem(deviceKey('rfLastDeviceRole'))===role)localStorage.removeItem(deviceKey('rfLastDeviceRole'));sessionStorage.removeItem(key);token='';dash=null;appView='home';dashboardRequest++;resetFeeDetails();supply?.reset();window.rfResultPublication?.reset();resetDailyReport();window.rfStaffMarks?.hide();window.rfSelfAttendance?.configure(false,api,false);resetAttendance();subjectOptions=[];subjectClass='';subjectRequest++;$('rpLoginForm').reset();clearCredentialClipboard();for(const b of document.querySelectorAll('[data-password-toggle]')){$(b.dataset.passwordToggle).type='password';b.setAttribute('aria-label','Show password');b.setAttribute('aria-pressed','false');}$('rpMissingFields').replaceChildren();$('rpStaffProfile').replaceChildren();$('rpProfileMessage').textContent='';$('rpHomeworkRows').replaceChildren();$('rpDashboard').querySelectorAll('img').forEach(x=>{x.removeAttribute('src');x.hidden=true;});page('Login');}
async function api(path,method='GET',body){const active=token,result=await fetch('/api/portal'+path,{method,cache:'no-store',headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},body:body===undefined?undefined:JSON.stringify(body)});const data=await result.json();if(!result.ok){if(result.status===401&&token===active)signout();throw Object.assign(Error(data.error||'Portal request failed.'),{status:result.status,code:data.code});}return data;}
$('rpTitle').textContent=role==='staff'?'Staff Login':'Student Login';
$('rpRoleLabel').textContent=role==='staff'?'Teacher & staff portal':'Student & parent portal';
$('rpHeroBadge').textContent=role==='staff'?'STAFF WORKSPACE':'STUDENT WORKSPACE';
$('rpHeroTitle').innerHTML=role==='staff'?'Teach, connect,<br><span>inspire.</span>':'Learn, grow,<br><span>shine.</span>';
$('rpHeroDescription').textContent=role==='staff'?'Your classes, subject assignments and homework. All in one school workspace.':'Your classroom, homework and academic information. All in one school workspace.';
$('rpWelcomeText').textContent=role==='staff'?'Use your staff roll number and password to access your school workspace.':'Use your name, father’s name and password to access your school workspace.';
$(role==='staff'?'rpStaffTab':'rpStudentTab').setAttribute('aria-current','page');
document.title=(window.rfBrand?.name||'VidyaAxis')+(role==='staff'?' | Staff Login':' | Student Login');
for(const b of document.querySelectorAll('[data-password-toggle]'))b.addEventListener('click',()=>{const f=$(b.dataset.passwordToggle),on=f.type==='password';f.type=on?'text':'password';b.setAttribute('aria-label',on?'Hide password':'Show password');b.setAttribute('aria-pressed',String(on));});
$('rpRollLabel').hidden=role!=='staff';$('rpStudentLabel').hidden=$('rpFatherLabel').hidden=role!=='student';
const lf=$('rpLoginForm');lf.elements.rollNumber.required=role==='staff';lf.elements.studentName.required=lf.elements.fatherName.required=role==='student';
// Clipboard reads occur only after an explicit Paste button tap. The native
// long-press paste menu remains available even if Android WebView does not
// expose navigator.clipboard.readText. Never persist or submit pasted secrets.
const clipboardPanel=$('rpStaffClipboard'),clipboardFallback=$('rpClipboardFallback'),clipboardText=$('rpCredentialText'),clipboardStatus=$('rpClipboardStatus');
let pasteTarget='both';
function clearCredentialClipboard(){clipboardText.value='';clipboardFallback.hidden=true;clipboardStatus.textContent='';}
function parseStaffCredentials(raw){
 const lines=String(raw??'').replace(/\r\n/g,'\n').split('\n');
 const roll=lines.map(x=>x.match(/^\s*(?:Staff\s+)?Roll\s*Number\s*:\s*([0-9]{12})\s*$/i)).find(Boolean);
 const password=lines.map(x=>x.match(/^\s*(?:Temporary\s+)?Password:[ \t]?(.*)$/i)).find(Boolean);
 return roll&&password&&password[1]?{roll:roll[1],password:password[1]}:null;
}
function setCredential(input,value){input.value=value;input.dispatchEvent(new Event('input',{bubbles:true}));input.dispatchEvent(new Event('change',{bubbles:true}));}
function applyStaffClipboard(raw,target){
 if(role!=='staff')return false;
 const value=String(raw??'');if(!value)return false;
 const pair=parseStaffCredentials(value);
 if(pair){setCredential($('rpRollNumber'),pair.roll);setCredential($('rpPassword'),pair.password);}
 else if(target==='roll'){const m=value.trim().match(/^(?:(?:Staff\s+)?Roll\s*Number\s*:\s*)?([0-9]{12})$/i);if(!m)return false;setCredential($('rpRollNumber'),m[1]);}
 else if(target==='password'){if(/[\r\n]/.test(value))return false;setCredential($('rpPassword'),value);}
 else return false;
 clearCredentialClipboard();clipboardStatus.textContent=pair?'Both credentials pasted. Tap Sign in.':target==='roll'?'Roll number pasted.':'Password pasted.';return true;
}
if(role==='staff'){
 clipboardPanel.hidden=false;for(const b of document.querySelectorAll('[data-staff-paste]'))b.hidden=false;
 for(const [id,target] of [['rpRollNumber','roll'],['rpPassword','password']])$(id).addEventListener('paste',e=>{
  const raw=e.clipboardData?.getData('text/plain');if(!raw)return;
  // Leave ordinary password paste to the OS unchanged, including spaces.
  if(parseStaffCredentials(raw)||target==='roll'&&/^\s*(?:(?:Staff\s+)?Roll\s*Number\s*:\s*)?[0-9]{12}\s*$/i.test(raw)){if(applyStaffClipboard(raw,target))e.preventDefault();}
 });
 for(const b of document.querySelectorAll('[data-staff-paste]'))b.addEventListener('click',async()=>{
  pasteTarget=b.dataset.staffPaste;clearCredentialClipboard();
  try{if(navigator.clipboard?.readText){const raw=await navigator.clipboard.readText();if(applyStaffClipboard(raw,pasteTarget))return;}}catch{}
  clipboardFallback.hidden=false;clipboardStatus.textContent='Touch and hold the box below, choose Paste, then tap Use pasted text.';clipboardText.focus();
 });
 $('rpClipboardApply').onclick=()=>{if(!applyStaffClipboard(clipboardText.value,pasteTarget))clipboardStatus.textContent=pasteTarget==='both'?'Paste the Staff Roll Number and Password together, or use the separate Paste buttons.':pasteTarget==='roll'?'Paste a valid 12-digit staff roll number.':'Paste your password.';};
 $('rpClipboardCancel').onclick=clearCredentialClipboard;
 clipboardText.addEventListener('paste',e=>{const raw=e.clipboardData?.getData('text/plain');if(raw&&applyStaffClipboard(raw,pasteTarget))e.preventDefault();});
}
lf.onsubmit=async e=>{e.preventDefault();clearCredentialClipboard();try{msg('Signing in…');const payload=Object.fromEntries(new FormData(lf));const r=await api('/login','POST',{...payload,role});token=r.token;localStorage.removeItem(logoutKey);sessionStorage.setItem(key,token);localStorage.setItem(deviceKey('rfLastDeviceRole'),role);if(inApp){location.reload();return;}lf.reset();lf.elements.password.type='password';document.querySelector('[data-password-toggle=rpPassword]').setAttribute('aria-label','Show password');msg('');await load();}catch(err){msg(err.message);}};
$('rpLogout').onclick=async()=>{const old=token;localStorage.setItem(logoutKey,'1');signout();msg('Signed out.');try{await fetch('/api/portal/logout',{method:'POST',cache:'no-store',headers:{Authorization:'Bearer '+old,'Content-Type':'application/json'},body:JSON.stringify({role})});}catch{}};
$('rpAppSignout').onclick=$('rpDriverSignout').onclick=$('rpLogout').onclick;
const appIcons={results:'<rect x="4" y="3" width="16" height="18" rx="2"/><path d="M8 8h8m-8 4h8m-8 4h5"/>',selfAttendance:'<path d="M12 22s7-6 7-12a7 7 0 1 0-14 0c0 6 7 12 7 12z"/><circle cx="12" cy="10" r="2"/>',marks:'<rect x="4" y="3" width="16" height="18" rx="2"/><path d="M8 8h8m-8 4h8m-8 4h5"/>',attendance:'<rect x="3" y="5" width="18" height="16" rx="2"/><path d="M7 3v4m10-4v4M3 10h18m-12 5 2 2 4-4"/>',home:'<path d="m3 10 9-7 9 7v11h-6v-7H9v7H3z"/>',homework:'<path d="M3 4h7l2 3 2-3h7v16h-7l-2 2-2-2H3zM12 7v14"/>',profile:'<circle cx="12" cy="8" r="3"/><path d="M5 21v-3a7 7 0 0 1 14 0v3"/>',fees:'<rect x="3" y="4" width="18" height="16" rx="2"/><path d="M3 9h18m-5 6h3"/>',feeDetails:'<rect x="5" y="3" width="14" height="18" rx="2"/><path d="M8 8h8M8 12h8M8 16h5"/>',publish:'<rect x="4" y="3" width="16" height="18" rx="2"/><path d="M8 8h8m-8 4h8m-8 4h5"/>',reports:'<rect x="4" y="3" width="16" height="18" rx="2"/><path d="M8 8h8m-8 4h8m-8 4h5"/>',account:'<circle cx="12" cy="8" r="3"/><path d="M5 21v-3a7 7 0 0 1 14 0v3"/>'};
const driverOnly=()=>role==='staff'&&(dash?.driverOnly===true||[dash?.member?.designation,dash?.member?.secondary_designation].some(x=>/\bdriver\b/i.test(String(x||''))));
const driverLocationAvailable=()=>driverOnly()&&!lockedFeature('driver_location')&&!lockedFeature('staff_management');
const viewFeature={driverLocation:'driver_location',results:"academics",selfAttendance:'staff_management',marks:'staff_marks',homework:'homework',publish:'homework',reports:'staff_reports',attendance:'student_attendance',fees:'fee_qr'};
const lockedFeature=key=>!!dash?.locked?.includes(key);
const feeLockKeys={regular:'regular_fee',transport:'transport_fee',uniform:'uniform_fee',exam:'exam_fee',material:'material_fee'};
const allFeesLocked=()=>Object.values(feeLockKeys).every(lockedFeature);
const supplyTypes=()=>role==='staff'?(dash?.member?.record_modules||[]).filter(t=>['material','uniform'].includes(t)&&!lockedFeature(feeLockKeys[t])):[];
const allowedView=key=>key==='records'?supplyTypes().length>0:key==='feeDetails'?!allFeesLocked():!lockedFeature(viewFeature[key]);
const appTabs=()=>driverOnly()?[['driverLocation','Driver Location'],...(!lockedFeature('staff_management')?[['driverAttendance','Attendance']]:[]),...(!lockedFeature('accounting')?[['driverSalary','Salary']]:[])]:(role==='staff'?[['home','Home'],['homework','Homework'],['publish','Publish'],['reports','Daily Report'],['marks','Marks'],['selfAttendance','My attendance'],...(driverLocationAvailable()?[['driverLocation','Driver Location']]:[]),...(attendanceClasses.length?[['attendance','Attendance']]:[]),...(supplyTypes().length?[['records','Records']]:[]),...(feeOfficeAvailable?[['feeOffice','Fees']]:[]),['account','Account']]:[['home','Home'],['homework','Homework'],['profile','Profile'],['fees','Fee QR'],['feeDetails','Fee Details'],['attendance','Attendance'],['results','Results']]).filter(([key])=>allowedView(key));
function appGlyph(k){const span=el('span');span.innerHTML='<svg viewBox="0 0 24 24" aria-hidden="true">'+(appIcons[k]||appIcons.fees)+'</svg>';return span;}
function chooseAppView(view,scroll=true){if(!inApp||!appTabs().some(x=>x[0]===view))return;if(!driverOnly()&&!['home','driverLocation'].includes(view))window.rfDriverLocation?.leave();appView=view;supply?.configure(supplyTypes(),view==='records');window.rfSelfAttendance?.configure(role==='staff'&&!driverOnly()&&!lockedFeature('staff_management'),api,view==='selfAttendance',view==='selfAttendance'&&scroll);$('rpDashboard').dataset.rpView=view;for(const b of $('rpAppNav').querySelectorAll('button')){if(b.dataset.view===view)b.setAttribute('aria-current','page');else b.removeAttribute('aria-current');}if(driverOnly()){const label=appTabs().find(x=>x[0]===view)[1];$('rpDashboardHeading').textContent=label;renderDriverRecords();}if(dash&&!driverOnly()){const label=appTabs().find(x=>x[0]===view)[1];$('rpDashboardHeading').textContent=view==='home'?(role==='staff'?'Teaching dashboard':'My student dashboard'):label==='Fee QR'?'School fee QR':label;$('rpDashboardDescription').textContent=view==='home'?(role==='staff'?'Your classes, teaching and homework.':'Your academics, homework and school information.'):'Your school workspace';}if(role==='staff'&&view==='marks')window.rfStaffMarks?.show(api);if(role==='staff'&&view==='reports'&&scroll)loadMyDailyReports();if(view==='attendance'&&scroll)load();if(role==='student'&&view==='feeDetails'){ $('rpFeeContents').hidden=false; if(scroll||!feeData)loadFeeHistory(); }if(role==='student')window.rfResultPublication?.configureStudent(!!dash&&!lockedFeature('academics'),api,view==='results');if(scroll){window.scrollTo(0,0);const nav=$('rpAppNav'),active=nav.querySelector('[aria-current=page]');if(active){const a=active.getBoundingClientRect(),n=nav.getBoundingClientRect();if(a.left<n.left)nav.scrollLeft-=n.left-a.left+5;else if(a.right>n.right)nav.scrollLeft+=a.right-n.right+5;}}}
function renderAppNavigation(r){if(!inApp)return;const nav=$('rpAppNav'),tabs=appTabs();if(!tabs.some(x=>x[0]===appView))appView=tabs[0]?.[0]||'home';nav.dataset.tabCount=String(tabs.length);if([...nav.children].map(b=>b.dataset.view).join('|')!==tabs.map(x=>x[0]).join('|')){nav.replaceChildren();for(const [key,label] of tabs){const b=el('button');b.type='button';b.dataset.view=key;b.append(appGlyph(key),el('span',label));b.onclick=()=>chooseAppView(key);nav.append(b);}}
 const cards=$('rpAppQuick');cards.replaceChildren();const labels=driverOnly()?[]:role==='staff'?[['publish','Post homework','Select class and subjects'],['homework','My homework',r.homework.length+' published assignments'],['reports','Daily report','Record what you taught'],['marks','Upload marks','Class, exam and subject'],['selfAttendance','My attendance','Face + school location'],...(driverLocationAvailable()?[['driverLocation','Driver Location','Share GPS during duty']]:[]),...(attendanceClasses.length?[['attendance','Class attendance','Mark today’s attendance']]:[]),...(supplyTypes().length?[['records','Stock & purchase records','Assigned material / uniform duties']]:[]),...(feeOfficeAvailable?[['feeOffice','Fee collection','Assigned fee office duties']]:[]),['account','My account','Profile and school access']]:[['homework','Class homework',r.homework.length+' assignments'],['profile','My profile','Academic and contact details'],['fees','School fee QR',r.qr?'View school QR':'QR not uploaded yet'],['feeDetails','Fee details','Payments and transaction history'],['attendance','My attendance','Today: '+(r.todayAttendance?.status||'Not marked')],['results','Results','View released exam marksheets']];
 for(const [key,title,desc] of labels.filter(([key])=>allowedView(key))){const b=el('button');b.type='button';b.append(appGlyph(key),el('strong',title),el('small',desc));b.onclick=()=>chooseAppView(key);cards.append(b);}
 $('rpAppIntro').textContent=role==='staff'?'Publish homework for multiple subjects in one class. Your school’s students will see their class assignments.':'Homework and school information are automatically updated by your school.';
 chooseAppView(appView,false);
}
if(inApp)window.RFAndroidBack=()=>{if(token&&driverOnly()&&appView!=='driverLocation'){chooseAppView('driverLocation');return true;}if(token&&!driverOnly()&&appView!=='home'){chooseAppView('home');return true;}return false;};
// Personal driver records. Refresh only visible panels, retain the selected
// month and never allow an older response to populate a different session.
const driverRecordKinds=['Attendance','Salary'],driverRecordRequests={Attendance:0,Salary:0},driverRecordLoading={};
function resetDriverRecords(){
 for(const k of driverRecordKinds){
  driverRecordRequests[k]++;driverRecordLoading[k]=null;
  $('rpDriver'+k).hidden=true;$('rpDriver'+k+'Month').value='';$('rpDriver'+k+'Status').textContent='';
 }
 $('rpDriverToday').replaceChildren();$('rpDriverAttendanceRows').replaceChildren();$('rpDriverSalaryTotals').replaceChildren();$('rpDriverSalaryHistory').replaceChildren();
}
function driverRecordVisible(k){return !!token&&driverOnly()&&!lockedFeature(k==='Attendance'?'staff_management':'accounting')&&(!inApp||appView==='driver'+k);}
function driverDate(d){return new Date(d+'T00:00:00Z').toLocaleDateString('en-IN',{day:'numeric',month:'short',year:'numeric',timeZone:'UTC'});}
function driverTime(d){return d?new Date(d).toLocaleTimeString('en-IN',{hour:'numeric',minute:'2-digit',timeZone:'Asia/Kolkata'}):'—';}
function drawDriverAttendance(data){
 const byDate=new Map(data.records.map(r=>[r.date,r])),holidays=new Set(data.holidays),rows=$('rpDriverAttendanceRows'),todayBox=$('rpDriverToday');
 const status=d=>byDate.get(d)?.status||(holidays.has(d)?'Holiday':'Not marked');
 todayBox.textContent='Today · '+status(data.today);
 todayBox.hidden=data.month!==data.today.slice(0,7);
 const [y,m]=data.month.split('-').map(Number),last=new Date(Date.UTC(y,m,0)).getUTCDate();
 const frag=document.createDocumentFragment();
 for(let n=last;n>=1;n--){const date=data.month+'-'+String(n).padStart(2,'0');if(date>data.today)continue;const r=byDate.get(date),row=el('article',undefined,'rf-portal-entry rp-driver-day');
  const head=el('div',undefined,'rp-homework-meta');head.append(el('strong',driverDate(date)),el('strong',status(date),'rp-driver-day-status'));row.append(head);
  if(r?.entry||r?.departure)row.append(el('small','Entry: '+driverTime(r.entry)+' · Departure: '+driverTime(r.departure)+' IST'));frag.append(row);
 }
 rows.replaceChildren(frag);
}
function drawDriverSalary(data){
 const root=$('rpDriverSalaryTotals'),money=n=>new Intl.NumberFormat('en-IN',{style:'currency',currency:'INR'}).format(n);
 root.replaceChildren();for(const [label,value] of [['Total Salary',data.totalSalary==null?'Not set':money(data.totalSalary)],['Salary Received',money(data.salaryReceived)]]){const item=el('div');item.append(el('small',label),el('strong',value));root.append(item);}
 const history=$('rpDriverSalaryHistory'),labels={salary:'Salary payment',advance:'Advance payment',refund:'Salary refund','advance-refund':'Advance refund'};
 const frag=document.createDocumentFragment();
 for(const p of data.payments||[]){
  const row=el('article',undefined,'rf-portal-entry rp-driver-day'),head=el('div',undefined,'rp-homework-meta');
  head.append(el('strong',labels[p.kind]||'Payment'),el('strong',money(p.amount),'rp-driver-day-status'));
  row.append(head,el('small',[p.date?driverDate(p.date):'Date not recorded',p.time?feeTime(p.time):'',p.mode||'Mode not recorded'].filter(Boolean).join(' · ')));
  frag.append(row);
 }
 if(!frag.childNodes.length)frag.append(el('p','No salary payments recorded for this month.'));
 history.replaceChildren(frag);
}
async function loadDriverRecord(k,force=false){
 if(!driverRecordVisible(k))return;
 const input=$('rpDriver'+k+'Month'),status=$('rpDriver'+k+'Status'),month=input.value,active=token;
 if(driverRecordLoading[k]===month&&!force)return;
 const generation=++driverRecordRequests[k];driverRecordLoading[k]=month;
 if(force){if(k==='Attendance'){$('rpDriverAttendanceRows').replaceChildren();$('rpDriverToday').replaceChildren();}else {$('rpDriverSalaryTotals').replaceChildren();$('rpDriverSalaryHistory').replaceChildren();}status.textContent='Loading…';}
 try{
  const r=await api('/driver-records/'+k.toLowerCase()+'?month='+encodeURIComponent(month));
  if(token!==active||generation!==driverRecordRequests[k]||input.value!==month||!driverRecordVisible(k))return;
  if(k==='Attendance')drawDriverAttendance(r);else drawDriverSalary(r);
  status.textContent=k==='Attendance'&&!r.attendanceEnabled?'Attendance is currently switched off by your school.':'';
 }catch(e){if(token===active&&generation===driverRecordRequests[k]&&driverRecordVisible(k)){status.textContent=e.message;if(k==='Attendance'){$('rpDriverAttendanceRows').replaceChildren();$('rpDriverToday').replaceChildren();}else {$('rpDriverSalaryTotals').replaceChildren();$('rpDriverSalaryHistory').replaceChildren();}}}
 finally{if(generation===driverRecordRequests[k])driverRecordLoading[k]=null;}
}
function renderDriverRecords(){
 for(const k of driverRecordKinds){
  const panel=$('rpDriver'+k),input=$('rpDriver'+k+'Month'),visible=driverRecordVisible(k),wasHidden=panel.hidden;
  panel.hidden=!visible;
  if(!visible){driverRecordRequests[k]++;driverRecordLoading[k]=null;continue;}
  const month=dash.today.slice(0,7);input.max=month;if(!input.value||input.value>month)input.value=month;
  void loadDriverRecord(k,wasHidden);
 }
}
for(const k of driverRecordKinds){$('rpDriver'+k+'Month').onchange=() => {const input=$('rpDriver'+k+'Month');if(!input.value)input.value=dash.today.slice(0,7);void loadDriverRecord(k,true);};$('rpDriver'+k+'Refresh').onclick=()=>void loadDriverRecord(k,true);}
let noticeSnapshot='';
function renderSchoolNotices(items){
 const list=$('rpSchoolNoticeList'),board=$('rpSchoolNotices'),notices=Array.isArray(items)?items:[],snapshot=JSON.stringify(notices);
 board.hidden=!notices.length;
 if(snapshot===noticeSnapshot)return;noticeSnapshot=snapshot;list.replaceChildren();
 for(const notice of notices){
  const article=el('article',undefined,'rf-school-notice');
  const date=new Date(notice.created_at);
  article.append(el('h3',notice.title),el('p',notice.message));
  if(Number.isFinite(date.getTime()))article.append(el('small','Posted '+new Intl.DateTimeFormat('en-IN',{day:'numeric',month:'short',year:'numeric',timeZone:'Asia/Kolkata'}).format(date)+' · School Admin'));
  list.append(article);
 }
}
function render(r){
 const wasDriver=driverOnly();
 dash=r;
 const onlyDriver=driverOnly();
 document.body.dataset.driverOnly=String(onlyDriver);
 if(onlyDriver){
  if(!wasDriver){void window.rfStaffFees?.(api,{});feeOfficeAvailable=false;resetDailyReport();resetAttendance();supply?.reset();window.rfStaffMarks?.hide();window.rfSelfAttendance?.configure(false,api,false);window.rfResultPublication?.reset();}
  window.rfDriverLocation?.configure(driverLocationAvailable(),api,()=>token);
  renderSchoolNotices([]);
  $('rpDashboard').dataset.role='staff';if(!wasDriver||!appTabs().some(x=>x[0]===appView))appView='driverLocation';$('rpDashboard').dataset.rpView=appView;
  $('rpTopLabel').textContent='Driver workspace';$('rpDashboardKicker').textContent='DRIVER WORKSPACE';
  $('rpDashboardHeading').textContent='Driver Location';$('rpDashboardDescription').textContent=r.member.name+' · '+(r.profile.school_name||'Your school');
  $('rpDriverUnavailable').hidden=driverLocationAvailable();
  renderAppNavigation(r);if(!inApp)renderDriverRecords();page('Dashboard');return;
 }
 if(wasDriver){appView='home';}resetDriverRecords();
 void window.rfStaffFees?.(api,r).then(available=>{if(dash===r){feeOfficeAvailable=available;renderAppNavigation(r);}});
 dash=r;window.rfDriverLocation?.configure(driverLocationAvailable(),api,()=>token);renderSchoolNotices(r.notices);window.rfCalendar.set(r.academicStartMonth);const m=r.member;$('rpDashboard').dataset.role=r.role;
 $('rpTopLabel').textContent=r.role==='staff'?'Staff workspace':'Student workspace';
 $('rpDashboardKicker').textContent=r.role==='staff'?'STAFF WORKSPACE':'STUDENT WORKSPACE';
 $('rpDashboardHeading').textContent=r.role==='staff'?'Teaching dashboard':'My student dashboard';
 $('rpDashboardDescription').textContent=r.role==='staff'?'Your classes, teaching assignments and homework.':'Your academic details, homework and school information.';
 $('rpInitials').textContent=String(m.name||'').trim().split(/\s+/).slice(0,2).map(x=>x.charAt(0).toUpperCase()).join('')||'RF';
 $('rpInitials').hidden=!!r.photo;$('rpHomeworkCount').textContent=r.homework.length+' assignment'+(r.homework.length===1?'':'s');
 $('rpSchool').textContent=r.profile.school_name||'Your school';$('rpName').textContent=m.name;$('rpYear').textContent='Academic session '+r.year;$('rpDetails').textContent=r.role==='staff'?'Staff ID '+m.staff_code+' · Roll Number '+m.roll_number+' · '+([m.designation,m.secondary_designation].filter(Boolean).join(' · ')||'Staff'):[m.class_section,m.admission].filter(Boolean).join(' · ');
 $('rpPhoto').hidden=!r.photo;if(r.photo)$('rpPhoto').src=r.photo;else $('rpPhoto').removeAttribute('src');
 $('rpAcademic').hidden=r.role!=='student';$('rpStaffWork').hidden=r.role!=='staff'||lockedFeature('homework');$('rpDailyReport').hidden=r.role!=='staff'||lockedFeature('staff_reports');$('rpHomeworkCard').hidden=lockedFeature('homework');$('rpQr').hidden=r.role!=='student'||lockedFeature('fee_qr');$('rpFeeDetails').hidden=r.role!=='student'||allFeesLocked();$('rpQrEmpty').hidden=!!r.qr;const qr=$('rpQrImage');qr.hidden=!r.qr;if(r.qr)qr.src=r.qr;else qr.removeAttribute('src');
 const p=$('rpProfile');p.replaceChildren();if(r.role==='student')for(const [label,value] of [['Class',m.class_section],['Father',m.father],['Mother',m.mother],['Mobile number',m.phone],['Date of birth',m.dob],['Address',m.address],['Admission number',m.admission]]){const item=el('div');item.append(el('small',label),el('strong',value||'—'));p.append(item);}
 const staffProfile=$('rpStaffProfile');staffProfile.replaceChildren();
 if(r.role==='staff')for(const [label,value] of [['Full name',m.name],['Staff ID',m.staff_code],['Staff roll number',m.roll_number],['Designation',m.designation],...(m.secondary_designation?[['Second designation',m.secondary_designation]]:[]),['School',r.profile.school_name||'Your school'],['Academic session',r.year]]){const item=el('div');item.append(el('small',label),el('strong',value||'—'));staffProfile.append(item);}
 if(r.role==='student'){renderProfileEditor(m);if(lockedFeature('academics'))$('rpProfileForm').hidden=true;}
 if(lockedFeature('student_attendance'))resetAttendance();else initAttendance(r);if(r.role==='staff'){supply?.configure(supplyTypes(),!inApp||appView==='records');if(lockedFeature('staff_marks'))window.rfStaffMarks?.hide();else if(!inApp||appView==='marks')window.rfStaffMarks?.show(api);if(!lockedFeature('staff_reports'))initDailyReport(r);else resetDailyReport();const select=$('rpHomeworkForm').elements.classKey,previous=select.value;select.replaceChildren(new Option('Choose class',''),...(r.classes||[]).map(c=>new Option(c,c)));if((r.classes||[]).includes(previous))select.value=previous;if(!$('rpHomeworkRows').children.length)addSubject(r.today);if(!lockedFeature('homework')&&select.value!==subjectClass)loadClassSubjects(select.value);updateRows();}
 $('rpHomeworkTitle').textContent=r.role==='staff'?'My published homework':'Class homework (all subjects)';const list=$('rpHomework');list.replaceChildren();if(!r.homework.length){const empty=el('div',undefined,'rp-empty');empty.append(el('span','✓','rp-empty-icon'),el('strong','All caught up'),el('p',r.role==='staff'?'Published homework will appear here.':'Your teachers’ homework will appear here as soon as it is published.'));list.append(empty);}for(const h of r.homework){const card=el('article',undefined,'rf-portal-entry');const head=el('div',undefined,'rp-homework-meta');head.append(el('strong',h.subject_name+(h.class_key?' · '+h.class_key:''),'rf-portal-chip'),el('small','Due '+h.due_date,'rp-due'));card.append(head,el('h3',h.title),el('p',h.details));if(h.teacher_name)card.append(el('small','Teacher: '+h.teacher_name));if(r.role==='staff'){const b=el('button','Remove homework');b.type='button';b.onclick=async()=>{if(!confirm('Remove this homework?'))return;try{await api('/homework/'+encodeURIComponent(h.id),'DELETE');await load();}catch(e){msg(e.message);}};card.append(b);}list.append(card);}
 window.rfSelfAttendance?.configure(r.role==='staff'&&!lockedFeature('staff_management'),api,!inApp||appView==='selfAttendance');renderAppNavigation(r);page('Dashboard');if(!inApp)window.rfResultPublication?.configureStudent(role==='student'&&!lockedFeature('academics'),api,true);
}
async function load(){const active=token;if(!active)return;const generation=++dashboardRequest;try{const r=await api('/dashboard');if(token!==active||generation!==dashboardRequest)return;if(r.role!==role){signout();return;}render(r);msg('');}catch(err){if(token!==active||generation!==dashboardRequest)return;if(err.status===423){signout();msg(err.message);}else{msg(err.message);if(window.rfSessionStartup?.active)window.rfSessionStartup.fail('Could not open your saved workspace. Try again.');}}}
const feeTypes=[['regular','Regular Fee'],['uniform','Uniform Fee'],['transport','Transport Fee'],['material','Material Fee'],['exam','Exam Fee']];
const feeCurrency=new Intl.NumberFormat('en-IN',{style:'currency',currency:'INR',maximumFractionDigits:2});
function feeDetailsVisible(){return role==='student'&&!!token&&!!dash&&!$('rpMain').hidden&&(inApp?appView==='feeDetails':feeOpen);}
function resetFeeDetails(){
 feeGeneration++;feeLoading=false;feeData=null;feeOpen=false;feeCategory='regular';feeTransportMonth='';feeTransportAll=false;feeRegularMonth='';feeRegularAll=false;
 $('rpFeeContents').hidden=true;$('rpOpenFeeDetails').textContent='View fee details →';$('rpOpenFeeDetails').setAttribute('aria-expanded','false');
 $('rpFeeCategories').replaceChildren();$('rpFeeHistory').replaceChildren();$('rpFeeStatus').textContent='';$('rpFeeYear').replaceChildren(new Option('All academic years',''));$('rpFeeRefresh').disabled=false;
}
const feeDate=d=>{const x=new Date(String(d).slice(0,10)+'T00:00:00Z');return Number.isNaN(x.valueOf())?String(d||'Date not recorded'):x.toLocaleDateString('en-IN',{day:'numeric',month:'short',year:'numeric',timeZone:'UTC'});};
function feeTime(t){const m=String(t||'').match(/^([01]\d|2[0-3]):([0-5]\d)(?::([0-5]\d))?$/);if(!m)return 'Time not recorded';const h=+m[1];return (h%12||12)+':'+m[2]+(m[3]&&m[3]!=='00'?':'+m[3]:'')+' '+(h>=12?'PM':'AM')+' IST';}
function renderFees(){
 if(!feeData)return;
 const root=$('rpFeeCategories'),history=$('rpFeeHistory'),yearSelect=$('rpFeeYear'),oldYear=yearSelect.value;
 const all=feeData.payments||[],exams=feeData.examFees||[],regular=feeData.regularFees||[],transport=feeData.transportMonths||[],material=feeData.materialFees||[],uniform=feeData.uniformFees||[],materialIssues=feeData.materialIssues||[],years=[...new Set([...all,...exams,...regular,...transport,...material,...uniform,...materialIssues].map(p=>p.academic_year).filter(Boolean).map(y=>y.slice(0,4)+'-'+(Number(y.slice(0,4))+1)))].sort().reverse();
 if(JSON.stringify([...yearSelect.options].map(o=>o.value))!==JSON.stringify(['',...years]))yearSelect.replaceChildren(new Option('All academic years',''),...years.map(y=>new Option(y,y)));
 yearSelect.value=years.includes(oldYear)?oldYear:'';
 const activeRows=all.filter(p=>!yearSelect.value||p.academic_year?.slice(0,4)===yearSelect.value.slice(0,4));
 const activeExams=exams.filter(p=>!yearSelect.value||p.academic_year===yearSelect.value),examDue=activeExams.reduce((sum,p)=>sum+Math.round(Number(p.due)*100),0)/100;
 const materialYears=material.filter(p=>!yearSelect.value||p.academic_year===yearSelect.value),materialDue=materialYears.reduce((sum,p)=>sum+Math.round(Number(p.due||0)*100),0)/100;
 const uniformYears=uniform.filter(p=>!yearSelect.value||p.academic_year===yearSelect.value),uniformDue=uniformYears.reduce((sum,p)=>sum+Math.round(Number(p.due||0)*100),0)/100;
 const regularYears=regular.filter(p=>!yearSelect.value||p.academic_year===yearSelect.value);
 const familyYears=regularYears.filter(y=>y.family_fee),familyPrimary=!!regularYears[0]?.family_fee,familyPaid=familyYears.reduce((n,y)=>n+Number(y.paid||0)+Number(y.late_fee_paid||0),0),familyDue=familyYears.reduce((n,y)=>n+Number(y.due||0),0),familyShare=familyYears.reduce((n,y)=>n+Number(y.family_fee.agreed_share||0),0);
 const annualYears=regularYears.filter(y=>y.fee_mode==='annual'&&!y.family_fee),annualPrimary=regularYears[0]?.fee_mode==='annual'&&!familyPrimary,annualDue=annualYears.reduce((n,y)=>n+Number(y.due||0),0),annualPaid=annualYears.reduce((n,y)=>n+Number(y.paid||0)+Number(y.late_fee_paid||0),0);
 const transportYears=transport.filter(p=>!yearSelect.value||p.academic_year===yearSelect.value),transportAnnualYears=transportYears.filter(y=>y.fee_mode==='annual'),transportAnnualPrimary=transportYears[0]?.fee_mode==='annual',transportOptions=transportYears.filter(y=>y.fee_mode!=='annual').flatMap(y=>y.months.map(m=>({...m,academic_year:y.academic_year}))).sort((a,b)=>a.month.localeCompare(b.month));
 const nowMonth=new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Kolkata',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date()).slice(0,7);
 if(!transportOptions.some(m=>m.month===feeTransportMonth))feeTransportMonth=transportOptions.some(m=>m.month===nowMonth)?nowMonth:transportOptions.at(-1)?.month||'';
 const transportMonth=transportOptions.find(m=>m.month===feeTransportMonth);
 // The student view is monthly only. Preserve the selected billing month when
 // fresh receipts arrive; leave the annual totals untouched in the admin API.
 const regularOptions=regularYears.filter(y=>y.fee_mode!=='annual'&&!y.family_fee).flatMap(y=>{
  const start=Number(y.academic_year.slice(0,4)),byMonth=new Map((y.late_fee_months||[]).map(m=>[m.month,m]));
  return Array.from({length:12},(_,i)=>{
   const m=window.rfCalendar.months(start)[i],charge=byMonth.get(m);
   if(charge)return {...charge,academic_year:y.academic_year};
   const paid=activeRows.filter(p=>p.category==='regular'&&p.item!=='Late Fee'&&p.academic_year?.slice(0,4)===String(start)&&(p.billing_month||String(p.payment_date).slice(0,7))===m).reduce((n,p)=>n+Math.round(Number(p.amount)*100),0)/100;
   return {month:m,academic_year:y.academic_year,installment:null,regular_paid:paid,regular_due:null,late_fee:0,late_paid:0,late_due:0};
  });
 }).sort((a,b)=>a.month.localeCompare(b.month));
 if(!regularOptions.some(m=>m.month===feeRegularMonth)){
  const past=regularOptions.filter(m=>m.month<=nowMonth);
  feeRegularMonth=regularOptions.some(m=>m.month===nowMonth)?nowMonth:(past.at(-1)?.month||regularOptions[0]?.month||'');
 }
 const regularMonth=regularOptions.find(m=>m.month===feeRegularMonth),regularDue=regularMonth?.regular_due==null?null:(Math.round(Number(regularMonth.regular_due)*100)+Math.round(Number(regularMonth.late_due||0)*100))/100;

 const monthLabel=m=>m?new Date(m+'-01T12:00:00Z').toLocaleDateString('en-IN',{month:'long',year:'numeric',timeZone:'UTC'}):'Selected month';
 const actualFor=(category,month,year)=>activeRows.filter(p=>p.category===category&&p.academic_year?.slice(0,4)===year?.slice(0,4)&&String(p.payment_date).slice(0,7)===month);
 const actualTotal=rows=>rows.reduce((n,p)=>n+Math.round(Number(p.amount||0)*100),0)/100;
 function actualHistory(category,month,year){
  const receipts=actualFor(category,month,year),box=el('section',undefined,'rp-fee-payment'),detail=el('div');
  box.dataset.actualMonthReceipts=month;detail.append(el('strong','Actual payments received: '+feeCurrency.format(actualTotal(receipts))),el('small','By payment date, not fee month. Do not add this total to the adjusted fee amount.'));
  for(const p of receipts){
   const entry=el('div',undefined,'rp-fee-status'),view=(feeData.monthlyReceipts||[]).find(x=>x.category===p.category&&String(x.id)===String(p.id)&&x.academic_year?.slice(0,4)===year?.slice(0,4));
   entry.append(el('strong',feeDate(p.payment_date)+' · '+feeCurrency.format(Number(p.amount))),el('small',[p.payment_mode,p.receipt_no].filter(Boolean).join(' · ')));
   if(view?.allocation_breakdown?.length)entry.append(el('small','Adjusted: '+view.allocation_breakdown.map(x=>monthLabel(x.month)+': '+feeCurrency.format(Number(x.amount))+(Number(x.unallocated)>0?' (credit '+feeCurrency.format(Number(x.unallocated))+')':'')).join(' · ')));
   if(p.receipt_no){const b=el('button','Original receipt','btn-secondary');b.type='button';b.onclick=()=>window.rfProfessionalReceipt({...p,type:p.category==='regular'?'school':p.category},{load:item=>api('/receipt-document?'+new URLSearchParams({type:item.type,id:item.id,receipt:item.receipt_no}))});entry.append(b);}
   detail.append(entry);
  }
  box.append(detail);history.append(box);
 }
 const categories=feeTypes.filter(([type])=>!feeData.locked?.includes(feeLockKeys[type])&&(type!=='transport'||feeData.transportEnabled||transport.length||all.some(p=>p.category==='transport')));
 if(!categories.length){root.replaceChildren();history.replaceChildren(el('p','Fee details are currently locked.'));return;}
 if(!categories.some(([type])=>type===feeCategory))feeCategory=categories[0][0];
 root.replaceChildren();
 for(const [type,label] of categories){
  const rows=activeRows.filter(p=>p.category===type),total=rows.reduce((sum,p)=>sum+Math.round(Number(p.amount)*100),0)/100;
  const card=el('button');card.type='button';card.dataset.feeType=type;card.setAttribute('aria-pressed',String(type===feeCategory));
  const paid=type==='transport'&&transportAnnualPrimary?transportAnnualYears.reduce((n,y)=>n+Number(y.annual_balance?.paid||0),0):type==='transport'&&transportMonth?Number(transportMonth.paid):type==='regular'?(familyPrimary?familyPaid:annualPrimary?annualPaid:Number(regularMonth?.regular_paid||0)):total;
  card.append(el('strong',label),el('span',feeCurrency.format(paid)),el('small',type==='transport'&&transportAnnualPrimary?'Paid · Annual session':type==='transport'&&transportMonth?'Paid · '+monthLabel(feeTransportMonth):type==='regular'?(familyPrimary?'Paid · Your family fee share':annualPrimary?'Paid · Annual session':'Paid · '+monthLabel(feeRegularMonth)):rows.length+' payment'+(rows.length===1?'':'s')+' recorded'));
  if(type==='transport'&&transportAnnualPrimary)card.append(el('small','Session fee '+feeCurrency.format(transportAnnualYears.reduce((n,y)=>n+Number(y.annual_balance?.fee||0),0))));
  if(type==='transport'&&!transportAnnualPrimary&&transportMonth?.configured)card.append(el('small','Monthly fee '+feeCurrency.format(Number(transportMonth.amount))));
  if(type==='regular'&&familyPrimary)card.append(el('small','Your agreed annual share '+feeCurrency.format(familyShare)));
  if(type==='regular'&&!familyPrimary&&!annualPrimary&&regularMonth?.installment!=null)card.append(el('small','Monthly fee '+feeCurrency.format(Number(regularMonth.installment))));
  const due=type==='exam'?examDue:type==='regular'?(familyPrimary?familyDue:annualPrimary?annualDue:regularDue):type==='material'?materialDue:type==='uniform'?uniformDue:type==='transport'?(transportAnnualPrimary?transportAnnualYears.reduce((n,y)=>n+Number(y.annual_balance?.due||0),0):Number(transportMonth?.due||0)):0;
  const upcoming=type==='transport'&&!transportAnnualPrimary&&feeTransportMonth>nowMonth||type==='regular'&&!familyPrimary&&!annualPrimary&&feeRegularMonth>nowMonth;
  if(due>0)card.append(el('small',(upcoming?'Upcoming ':'DUE ')+feeCurrency.format(due),upcoming?'':'rf-fee-due-pulse'));
  if(type==='regular'&&!familyPrimary&&!annualPrimary&&regularDue==null)card.append(el('small','Monthly fee not set'));
  card.onclick=()=>{feeCategory=type;renderFees();root.querySelector('[data-fee-type="'+type+'"]')?.focus();};root.append(card);
 }
 const name=categories.find(([k])=>k===feeCategory)?.[1]||'Fee';let visible=activeRows.filter(p=>p.category===feeCategory);
 history.replaceChildren();
 if(feeCategory==='regular'){
  if(familyYears.length){
   history.append(el('h3','Your family fee share'));
   for(const y of familyYears){
    const row=el('article',undefined,'rp-fee-payment'),d=el('div');row.dataset.familyFeeShare=y.academic_year;
    d.append(el('strong',y.academic_year+' · '+(y.family_fee.mode==='monthly'?'Monthly family plan':'Annual family plan')),el('small','Class annual fee: '+feeCurrency.format(Number(y.opening_balance))),el('small','Discount: '+feeCurrency.format(Number(y.discount||0))),el('small','Your agreed annual fee: '+feeCurrency.format(y.family_fee.agreed_share)),el('small','Your paid amount: '+feeCurrency.format(Number(y.paid||0)+Number(y.late_fee_paid||0))),el('small','Your outstanding amount only; siblings’ balances are not added to yours.'));
    if(Number(y.late_fee_due)>0)d.append(el('small','Late fee due: '+feeCurrency.format(Number(y.late_fee_due))));
    row.append(d,el('strong',Number(y.due)>0?'DUE '+feeCurrency.format(Number(y.due)):'Paid',Number(y.due)>0?'rf-fee-due-pulse':'rp-fee-amount'));history.append(row);
   }
   const familyPayments=(feeData.annualCashGroups||[]).filter(g=>familyYears.some(y=>y.academic_year.slice(0,4)===g.academic_year.slice(0,4)));
   if(familyPayments.length)history.append(el('h3','Your payments received'));
   for(const g of familyPayments){const row=el('article',undefined,'rp-fee-payment'),d=el('div');row.dataset.familyPayment=g.id;d.append(el('strong',feeDate(g.payment_date)+' · '+feeCurrency.format(g.amount)),el('small',g.modes.join(' / ')));if(g.family)d.append(el('small','Family received '+feeCurrency.format(g.family.total)+' · '+g.family.memberCount+' children · Your share '+feeCurrency.format(g.family.share)));const receipt=el('button','View original receipt','btn-secondary');receipt.type='button';receipt.onclick=()=>window.rfProfessionalReceipt(g.receipts.map(r=>({...r,type:'school'})),{load:item=>api('/receipt-document?'+new URLSearchParams({type:item.type,id:item.id,receipt:item.receipt_no}))});d.append(receipt);row.append(d);history.append(row);}
   visible=visible.filter(p=>!familyYears.some(y=>y.academic_year.slice(0,4)===p.academic_year?.slice(0,4)));
  }
  if(annualYears.length){
   history.append(el('h3','Annual school fee balance'));
   for(const y of annualYears){const row=el('article',undefined,'rp-fee-payment'),detail=el('div');row.dataset.annualFee=y.academic_year;detail.append(el('strong',y.academic_year),el('small','Session fee: '+(y.fee==null?'Not set':feeCurrency.format(Number(y.opening_balance)))),el('small','Discount: '+feeCurrency.format(Number(y.discount||0))),el('small','Regular fee paid: '+feeCurrency.format(Number(y.paid||0))),el('small','Late fee charged: '+feeCurrency.format(Number(y.late_fee||0))+' · Paid: '+feeCurrency.format(Number(y.late_fee_paid||0))+' · Due: '+feeCurrency.format(Number(y.late_fee_due||0))),el('small','Payments count against the entire academic session. No monthly split.'));row.append(detail,el('strong',y.due==null?'Fee not set':Number(y.due)>0?'DUE '+feeCurrency.format(Number(y.due)):'Paid',Number(y.due)>0?'rf-fee-due-pulse':'rp-fee-amount'));history.append(row);}
  }
  if(annualYears.length){
   const annualGroups=(feeData.annualCashGroups||[]).filter(g=>annualYears.some(y=>y.academic_year.slice(0,4)===g.academic_year.slice(0,4)));
   if(annualGroups.length)history.append(el('h3','Annual payments received'));
   for(const g of annualGroups){const row=el('article',undefined,'rp-fee-payment'),detail=el('div');row.dataset.annualPayment=g.id;detail.append(el('strong',feeDate(g.payment_date)+' · '+feeCurrency.format(g.amount)),el('small',g.modes.join(' / ')));if(g.late)detail.append(el('small','Annual fee '+feeCurrency.format(g.amount-g.late)+' · Late fee '+feeCurrency.format(g.late)));const print=el('button','View original receipt','btn-secondary');print.type='button';print.onclick=()=>window.rfProfessionalReceipt(g.receipts.map(r=>({...r,type:'school'})),{load:item=>api('/receipt-document?'+new URLSearchParams({type:item.type,id:item.id,receipt:item.receipt_no}))});detail.append(print);row.append(detail);history.append(row);}
   visible=visible.filter(p=>!annualYears.some(y=>y.academic_year.slice(0,4)===p.academic_year?.slice(0,4)));
  }
  if(regularOptions.length){
   history.append(el('h3','Monthly school fee balance'));
   const bar=el('div',undefined,'rp-fee-toolbar'),label=el('label','Billing month (calendar)'),calendar=el('input');
   calendar.type='month';calendar.id='rpRegularCalendar';calendar.value=feeRegularMonth;calendar.min=regularOptions[0].month;calendar.max=regularOptions.at(-1).month;
   calendar.onchange=()=>{if(regularOptions.some(m=>m.month===calendar.value)){feeRegularMonth=calendar.value;feeRegularAll=false;renderFees();}else calendar.value=feeRegularMonth;};
   label.append(calendar);bar.append(label);history.append(bar);
   const row=el('article',undefined,'rp-fee-payment'),detail=el('div');row.dataset.regularMonthSummary=feeRegularMonth;
   detail.append(el('strong',monthLabel(feeRegularMonth)),el('small','Monthly regular fee: '+(regularMonth.installment==null?'Not set':feeCurrency.format(Number(regularMonth.installment)))),el('small','Regular paid: '+feeCurrency.format(Number(regularMonth.regular_paid||0))),el('small','Regular due: '+(regularMonth.regular_due==null?'Not set':feeCurrency.format(Number(regularMonth.regular_due)))));
   detail.append(el('small','Discount applied: '+feeCurrency.format(Number(regularMonth.discount||0))),el('small','Regular paid means amount adjusted to this fee month.'));
   if(Number(regularMonth.admission_charge)>0)detail.append(el('small','One-time admission fee included: '+feeCurrency.format(Number(regularMonth.admission_charge))));
   if(regularMonth.installment!=null||Number(regularMonth.late_fee)>0){
    detail.append(el('small','Monthly late fee: '+feeCurrency.format(Number(regularMonth.late_fee||0))),el('small','Late paid: '+feeCurrency.format(Number(regularMonth.late_paid||0))+' · Late due: '+feeCurrency.format(Number(regularMonth.late_due||0))));
    if(regularMonth.due_date)detail.append(el('small','Due date: '+regularMonth.due_date));
   }
   const upcoming=feeRegularMonth>nowMonth;
   row.append(detail,el('strong',regularDue==null?'Monthly fee not set':regularDue>0?(upcoming?'Upcoming ':'DUE ')+feeCurrency.format(regularDue):Number(regularMonth.regular_paid||0)>0?'Paid':'No balance due',regularDue>0&&!upcoming?'rf-fee-due-pulse':'rp-fee-amount'));history.append(row);
   if(!feeRegularAll)actualHistory('regular',feeRegularMonth,regularMonth.academic_year);
   const toggle=el('button',feeRegularAll?'Show selected month receipts':'Show all receipt dates');toggle.type='button';toggle.onclick=()=>{feeRegularAll=!feeRegularAll;renderFees();};history.append(toggle);
   if(!feeRegularAll)visible=(feeData.monthlyReceipts||visible).filter(p=>p.category==='regular'&&p.academic_year?.slice(0,4)===regularMonth.academic_year.slice(0,4)&&(p.billing_month||String(p.payment_date).slice(0,7))===feeRegularMonth);
  }else if(!annualYears.length&&!familyYears.length)history.append(el('p','Your school has not configured monthly regular fees.','rp-fee-status'));
 }
 if(feeCategory==='transport'){
  if(transportAnnualYears.length){
   history.append(el('h3','Annual transport balance'));
   for(const y of transportAnnualYears){const b=y.annual_balance,row=el('article',undefined,'rp-fee-payment'),detail=el('div');detail.append(el('strong',y.academic_year),el('small','Session fee: '+feeCurrency.format(b.fee)),el('small','Discount: '+feeCurrency.format(b.discount)),el('small','Paid: '+feeCurrency.format(b.paid)));row.append(detail,el('strong',b.due==null?'Fee not set':b.due>0?'DUE '+feeCurrency.format(b.due):'Paid',b.due>0?'rf-fee-due-pulse':'rp-fee-amount'));history.append(row);}
   const groups=(feeData.annualTransportCashGroups||[]).filter(g=>transportAnnualYears.some(y=>y.academic_year.slice(0,4)===g.academic_year.slice(0,4)));
   if(groups.length)history.append(el('h3','Annual payments received'));
   for(const g of groups){const row=el('article',undefined,'rp-fee-payment'),detail=el('div');row.dataset.annualTransportPayment=g.id;detail.append(el('strong',feeDate(g.payment_date)+' · '+feeCurrency.format(g.amount)),el('small',g.modes.join(' / ')));const print=el('button','View original receipt','btn-secondary');print.type='button';print.onclick=()=>window.rfProfessionalReceipt(g.receipts.map(r=>({...r,type:'transport'})),{load:item=>api('/receipt-document?'+new URLSearchParams({type:item.type,id:item.id,receipt:item.receipt_no}))});detail.append(print);row.append(detail);history.append(row);}
   visible=visible.filter(p=>!transportAnnualYears.some(y=>y.academic_year.slice(0,4)===p.academic_year?.slice(0,4)));
  }
  if(transportOptions.length){
   history.append(el('h3','Monthly transport balance'));
   const toolbar=el('div',undefined,'rp-fee-toolbar'),label=el('label','Billing month'),select=el('select');select.id='rpTransportMonth';select.replaceChildren(...transportOptions.map(m=>new Option(monthLabel(m.month),m.month)));select.value=feeTransportMonth;select.onchange=()=>{feeTransportMonth=select.value;feeTransportAll=false;renderFees();};label.append(select);toolbar.append(label);
   const calLabel=el('label','Calendar'),cal=el('input');cal.type='month';cal.id='rpTransportCalendar';cal.min=transportOptions[0].month;cal.max=transportOptions.at(-1).month;cal.value=feeTransportMonth;cal.onchange=()=>{if(transportOptions.some(m=>m.month===cal.value)){feeTransportMonth=cal.value;feeTransportAll=false;renderFees();}else cal.value=feeTransportMonth;};calLabel.append(cal);toolbar.append(calLabel);history.append(toolbar);
   const row=el('article',undefined,'rp-fee-payment'),detail=el('div');detail.append(el('strong',monthLabel(feeTransportMonth)),el('small','Monthly fee: '+(transportMonth?.configured?feeCurrency.format(Number(transportMonth.amount)):'Not set')),el('small','Paid toward month: '+feeCurrency.format(Number(transportMonth?.paid||0))));
   detail.append(el('small','Discount applied: '+feeCurrency.format(Number(transportMonth?.discount||0))));
   if(transportMonth?.route)detail.append(el('small','Billed route: '+transportMonth.route));if(transportMonth?.manual)detail.append(el('small','Monthly fee set by school'));
   const due=transportMonth?.due??null;row.append(detail,el('strong',due==null?'Monthly fee not set':due>0?(feeTransportMonth>nowMonth?'Upcoming ':'DUE ')+feeCurrency.format(Number(due)):Number(transportMonth?.paid||0)>0?'Paid':'No balance due',due>0&&feeTransportMonth<=nowMonth?'rf-fee-due-pulse':'rp-fee-amount'));history.append(row);
   history.append(el('p','Payments first cover their recorded month; extra or late payments cover other unpaid months. Receipt dates remain unchanged.','rp-fee-status'));
   if(!feeTransportAll)actualHistory('transport',feeTransportMonth,transportMonth.academic_year);
   const toggle=el('button',feeTransportAll?'Show selected month receipts':'Show all transport receipts');toggle.type='button';toggle.onclick=()=>{feeTransportAll=!feeTransportAll;renderFees();};history.append(toggle);
   if(!feeTransportAll)visible=(feeData.monthlyReceipts||visible).filter(p=>p.category==='transport'&&p.academic_year?.slice(0,4)===transportMonth.academic_year.slice(0,4)&&(p.billing_month||String(p.payment_date).slice(0,7))===feeTransportMonth);
  }else if(!transportAnnualYears.length)history.append(el('p','Your school has not configured a monthly transport rate.','rp-fee-status'));
 }
 if(feeCategory==='uniform'&&uniformYears.length){
  history.append(el('h3','Uniform fee balance'));
  for(const e of uniformYears){
   const row=el('article',undefined,'rp-fee-payment rp-uniform-balance'),details=el('div');
   details.append(el('strong',e.academic_year),el('small','Opening balance: '+feeCurrency.format(Number(e.amount))),el('small','Paid: '+feeCurrency.format(Number(e.paid))));
   if(e.sizes?.length)details.append(el('small','Size: '+e.sizes.map(Number).join(', ')));
   row.append(details,el('strong',Number(e.due)>0?'DUE '+feeCurrency.format(Number(e.due)):'Paid',Number(e.due)>0?'rf-fee-due-pulse':'rp-fee-amount'));history.append(row);
  }
 }
 if(feeCategory==='material'){
  history.append(el('h3','Material fee balance'));
  if(!materialYears.length)history.append(el('p','Opening balance has not been set by your school.','rp-fee-status'));
  for(const e of materialYears){const row=el('article',undefined,'rp-fee-payment'),details=el('div');details.append(el('strong',e.academic_year),el('small','Opening balance: '+feeCurrency.format(Number(e.amount))+' · Paid: '+feeCurrency.format(Number(e.paid))));row.append(details,el('strong',Number(e.due)>0?'DUE '+feeCurrency.format(Number(e.due)):'Paid',Number(e.due)>0?'rf-fee-due-pulse':'rp-fee-amount'));history.append(row);}
 }
 if(feeCategory==='material'){
  const issues=materialIssues.filter(i=>!yearSelect.value||i.academic_year===yearSelect.value);
  if(issues.length)history.append(el('h3','Materials issued'));
  for(const i of issues){const row=el('article',undefined,'rp-fee-payment'),details=el('div');row.dataset.materialIssue=i.id;details.append(el('strong',i.category+' · '+i.item+' × '+i.quantity),el('small',(i.issued_unit_price==null?'Recorded issue total':feeCurrency.format(Number(i.issued_unit_price))+' per piece at issue')+' · '+new Date(i.issued_at).toLocaleDateString('en-IN',{timeZone:'Asia/Kolkata'})));row.append(details,el('strong',feeCurrency.format(Number(i.amount)),'rp-fee-amount'));history.append(row);}
 }
 if(feeCategory==='exam'){
  history.append(el('h3','Examination fee balance'));
  if(!activeExams.length)history.append(el('p','Your school has not set examination term fees for this session.','rp-fee-status'));
  for(const e of activeExams){const row=el('article',undefined,'rp-fee-payment'),detail=el('div');detail.append(el('strong',(e.exam_term==='half-yearly'?'Half Yearly':'Yearly')+' · '+e.academic_year),el('small','Set fee '+feeCurrency.format(Number(e.amount))+' · Paid '+feeCurrency.format(Number(e.paid))));row.append(detail,el('strong',Number(e.due)>0?'DUE '+feeCurrency.format(Number(e.due)):'Paid',Number(e.due)>0?'rf-fee-due-pulse':'rp-fee-amount'));history.append(row);}
 }
 if(feeCategory==='transport'&&transportAnnualYears.length&&!transportOptions.length)return;
 history.append(el('h3',name+' · payment history'));
 if(feeCategory==='regular'||feeCategory==='transport')history.append(el('h3',(feeCategory==='regular'?feeRegularAll:feeTransportAll)?'Original receipt history':'Fee allocation history'));
 if(!visible.length&&feeCategory==='regular'&&[...familyYears,...annualYears].some(y=>(feeData.annualCashGroups||[]).some(g=>g.academic_year.slice(0,4)===y.academic_year.slice(0,4))))return;
 if(!visible.length){const empty=el('div',undefined,'rp-empty'),hasPayments=activeRows.some(p=>p.category===feeCategory),monthly=feeCategory==='regular'||feeCategory==='transport';empty.append(el('strong',hasPayments?'No receipts in this view':'No payments recorded'));if(hasPayments&&monthly)empty.append(el('p','Actual payments may be adjusted to other fee months.'));history.append(empty);return;}
 for(const p of visible){const row=el('article',undefined,'rp-fee-payment'),details=el('div');row.dataset.feeReceipt=p.id;details.append(el('strong',feeDate(p.payment_date)+' · '+feeTime(p.payment_time)),el('small',[p.payment_mode,p.academic_year].filter(Boolean).join(' · ')));if(p.billing_month)details.append(el('small','Fee month: '+monthLabel(p.billing_month)));if(p.allocation_view)details.append(el('small','From '+feeCurrency.format(p.original_amount)+' receipt · '+p.allocation_breakdown.map(a=>monthLabel(a.month)+' '+feeCurrency.format(a.amount)).join(' · ')));if(p.item)details.append(el('small',p.item));if(feeCategory==='uniform'){
   const exact=p.uniform_purchase,groups=exact?[exact]:(uniformYears.find(y=>y.academic_year===p.academic_year)?.price_breakdown||[]).filter(g=>Number(g.size)===Number(p.uniform_size));
   if(groups.length){const breakdown=el('div',undefined,'rp-uniform-price-line');breakdown.dataset.uniformPriceGroup='1';breakdown.append(el('small',exact?'Purchase amount (not payment amount)':'Fee breakup for this size · session total'));
    for(const g of groups)breakdown.append(el('small',g.item+' · Size '+Number(g.size)),el('small',g.unit_price==null?'Qty '+g.quantity+' · '+feeCurrency.format(Number(g.amount))+' (old rate not recorded)':feeCurrency.format(Number(g.unit_price))+' × '+g.quantity+' = '+feeCurrency.format(Number(g.amount))));
    details.append(breakdown);
   }
  }if(p.receipt_no){
   details.append(el('small','Receipt: '+(p.allocation_reference||p.receipt_no)));
   const print=el('button','View receipt','btn-secondary');print.type='button';print.onclick=()=>window.rfProfessionalReceipt({...p,type:p.category==='regular'?'school':p.category},{load:item=>api('/receipt-document?'+new URLSearchParams({type:item.type,id:item.id,receipt:item.receipt_no}))});details.append(print);
  }row.append(details,el('span',feeCurrency.format(Number(p.amount)),'rp-fee-amount'));history.append(row);}
}
async function loadFeeHistory(){
 if(role!=='student'||!token||feeLoading||allFeesLocked())return;
 const active=token,version=feeGeneration;feeLoading=true;$('rpFeeRefresh').disabled=true;if(!feeData)$('rpFeeStatus').textContent='Loading payments…';
 try{
  const r=await api('/fees');
  if(token!==active||version!==feeGeneration)return;
  const dirty=!feeData||JSON.stringify([feeData.transportEnabled,feeData.payments,feeData.examFees,feeData.regularFees,feeData.transportMonths,feeData.materialFees,feeData.uniformFees,feeData.materialIssues,feeData.locked])!==JSON.stringify([r.transportEnabled,r.payments,r.examFees,r.regularFees,r.transportMonths,r.materialFees,r.uniformFees,r.materialIssues,r.locked]);feeData=r;
  if(dirty)renderFees();
  $('rpFeeStatus').textContent='Synced with school · '+new Date(r.asOf).toLocaleTimeString('en-IN',{timeZone:'Asia/Kolkata',hour:'numeric',minute:'2-digit'})+' IST';
 }catch(e){if(token===active&&version===feeGeneration)$('rpFeeStatus').textContent=(feeData?'Could not refresh. Showing last synced records. ': '')+e.message;}
 finally{if(version===feeGeneration){feeLoading=false;$('rpFeeRefresh').disabled=false;}}
}
$('rpOpenFeeDetails').onclick=()=>{feeOpen=!feeOpen;$('rpFeeContents').hidden=!feeOpen;$('rpOpenFeeDetails').setAttribute('aria-expanded',String(feeOpen));$('rpOpenFeeDetails').textContent=feeOpen?'Hide fee details':'View fee details →';if(feeOpen)loadFeeHistory();};
$('rpFeeYear').onchange=()=>{feeRegularMonth='';feeRegularAll=false;feeTransportAll=false;renderFees();};$('rpFeeRefresh').onclick=loadFeeHistory;
let profileSaving=false;
function renderProfileEditor(m){
 const form=$('rpProfileForm'),root=$('rpMissingFields'),existing=Object.fromEntries([...root.querySelectorAll('input,textarea')].map(x=>[x.name,x.value]));
 const fields=[['motherName','Mother name',m.mother,'text',100],['mobileNumber','Mobile number',m.phone,'tel',30],['dob','Date of birth',m.dob,'date',10],['address','Address',m.address,'textarea',500]].filter(x=>!String(x[2]??'').trim());
 if(root.contains(document.activeElement)&&JSON.stringify(Object.keys(existing))===JSON.stringify(fields.map(x=>x[0])))return;
 root.replaceChildren();for(const [key,label,,type,max] of fields){const l=el('label',label),field=el(type==='textarea'?'textarea':'input');field.name=key;if(type!=='textarea')field.type=type;else field.rows=3;field.maxLength=max;if(type==='date')field.max=new Date().toLocaleDateString('en-CA',{timeZone:'Asia/Kolkata'});field.value=existing[key]||'';field.disabled=profileSaving;l.append(field);root.append(l);}
 form.hidden=fields.length===0;const b=form.querySelector('button[type=submit]');b.disabled=profileSaving;
}
$('rpProfileForm').onsubmit=async e=>{e.preventDefault();if(profileSaving)return;const f=e.currentTarget,payload=Object.fromEntries([...$('rpMissingFields').querySelectorAll('input,textarea')].map(x=>[x.name,x.value.trim()]).filter(([,v])=>v));const status=$('rpProfileMessage');if(!Object.keys(payload).length){status.textContent='Fill at least one missing detail.';return;}
 profileSaving=true;const button=f.querySelector('button[type=submit]');button.disabled=true;button.textContent='Saving…';for(const x of $('rpMissingFields').querySelectorAll('input,textarea'))x.disabled=true;
 try{await api('/profile','PATCH',payload);await load();msg('Your details were saved to the school database.');status.textContent='Saved.';}catch(err){status.textContent=err.message;}finally{profileSaving=false;button.textContent='Save my details';button.disabled=false;for(const x of $('rpMissingFields').querySelectorAll('input,textarea'))x.disabled=false;}
};
// Date-only attendance records are rendered on the school calendar (IST).
let attendanceClasses=[],attendanceMember=null,attendanceDate='',attendanceToday='',attendanceRows=[],attendanceOriginal=new Map(),attendanceDraft=new Map(),attendanceLoading=false,attendanceRefreshing=false,attendanceSaving=false,attendanceRequest=0,attendanceLoadedClass='';
let studentAttendanceRecords=[],studentAttendanceToday='',studentAttendanceFrom='',studentAttendanceRequest=0,studentAttendanceMonth='';
const attendanceClass=$('rpAttendanceClass'),attendanceStatus=$('rpClassAttendanceStatus'),attendanceSave=$('rpSaveAttendance'),attendanceAll=$('rpMarkAllPresent'),attendanceMonth=$('rpAttendanceMonth');
const validAttendance=status=>status==='Present'||status==='Absent';
const attendanceDateInput=$('rpAttendanceDate'),pastAttendanceEdit=$('rpPastAttendanceEdit');
const attendanceEditable=()=>attendanceDateInput.value===attendanceToday||pastAttendanceEdit.checked;
const formatAttendanceDate=iso=>{const d=new Date(iso+'T00:00:00Z');return Number.isNaN(+d)?iso:new Intl.DateTimeFormat('en-IN',{day:'numeric',month:'short',year:'numeric',timeZone:'UTC'}).format(d);};
const attendanceDirty=()=>[...attendanceDraft].some(([id,status])=>status!==attendanceOriginal.get(id));
const attendanceDraftStatus=id=>{
 const status=attendanceDraft.get(id);
 // First roll call: an untouched blank, unchecked pupil is recorded Absent
 // only when the teacher explicitly presses Save for today. Previously saved
 // Not marked and past-day unmarked pupils remain distinguishable.
 return status===null&&attendanceDate===attendanceToday?'Absent':status;
};
const pendingAttendance=()=>[...attendanceDraft].map(([studentId])=>({studentId,status:attendanceDraftStatus(studentId)})).filter(x=>x.status!==null&&x.status!==attendanceOriginal.get(x.studentId));
const attendanceHint=()=>attendanceEditable()?(attendanceDate===attendanceToday?'Tick = Present. Unticked new pupils = Absent when you save. Choose Not marked to leave a pupil unmarked.':'Tick = Present; untick = Absent. Use Not marked to clear a past entry. Save to confirm.'):'Past attendance is read-only. Enable Past Attendance Changes to edit.';
function attendancePill(status){return el('span',validAttendance(status)?status:'Not marked','rp-at-pill '+(validAttendance(status)?status.toLowerCase():'unmarked'));}
function attendanceCounts(target,records){
 const counts={Present:0,Absent:0,unmarked:0};for(const status of records)counts[validAttendance(status)?status:'unmarked']++;
 if(target.children.length===3){for(const [i,key] of ['Present','Absent','unmarked'].entries())target.children[i].querySelector('strong').textContent=String(counts[key]);return;}
 target.replaceChildren();
 for(const [name,key] of [['Present','Present'],['Absent','Absent'],['Not marked','unmarked']]){const item=el('div',undefined,'rp-at-count '+key.toLowerCase());item.append(el('strong',String(counts[key])),el('small',name));target.append(item);}
}
function resetAttendance(){
 attendanceRequest++;studentAttendanceRequest++;attendanceClasses=[];attendanceMember=null;attendanceDate='';attendanceToday='';attendanceDateInput.value='';pastAttendanceEdit.checked=false;attendanceRows=[];attendanceOriginal.clear();attendanceDraft.clear();attendanceLoading=attendanceRefreshing=attendanceSaving=false;attendanceLoadedClass='';
 studentAttendanceRecords=[];studentAttendanceToday='';studentAttendanceFrom='';studentAttendanceMonth='';$('rpAttendanceBeforeLegend').hidden=true;attendanceMonth.value='';attendanceMonth.removeAttribute('max');attendanceClass.replaceChildren();
 for(const id of ['rpClassAttendanceRows','rpClassAttendanceCounts','rpStudentAttendanceCounts','rpAttendanceCalendar','rpAttendanceHistory','rpTodayAttendance'])$(id).replaceChildren();
 attendanceStatus.textContent=$('rpStudentAttendanceStatus').textContent='';attendanceSave.disabled=attendanceAll.disabled=true;$('rpClassAttendance').hidden=$('rpStudentAttendance').hidden=true;
}
function initAttendance(r){
 const member=String(r.member?.id||r.member?.name||'');
 if(attendanceMember!==member){resetAttendance();attendanceMember=member;}
 if(r.role==='staff'){
  const classes=[...new Set((Array.isArray(r.classTeacherClasses)?r.classTeacherClasses:[]).filter(c=>typeof c==='string'&&c.trim()))];
  const previous=attendanceClass.value,oldToday=attendanceToday;
  attendanceClasses=classes;attendanceToday=r.today||'';attendanceDateInput.max=attendanceToday;
  if(!attendanceDateInput.value||(oldToday&&oldToday!==attendanceToday&&attendanceDateInput.value===oldToday&&!attendanceDirty())){
   attendanceDateInput.value=attendanceToday;pastAttendanceEdit.checked=false;
  }
  const changedDate=!!attendanceDate&&attendanceDate!==attendanceDateInput.value;
  $('rpClassAttendance').hidden=!classes.length;
  if(JSON.stringify([...attendanceClass.options].map(o=>o.value))!==JSON.stringify(classes))attendanceClass.replaceChildren(...classes.map(c=>new Option(c,c)));
  if(classes.includes(previous))attendanceClass.value=previous;
  if(!classes.length||!classes.includes(previous)||changedDate){
   attendanceRequest++;attendanceLoading=attendanceRefreshing=attendanceSaving=false;attendanceLoadedClass='';attendanceRows=[];attendanceOriginal.clear();attendanceDraft.clear();renderClassAttendance();
  }
  if(!classes.length){attendanceStatus.textContent='';return;}
  if((!inApp||appView==='attendance')&&!attendanceLoading&&!attendanceRefreshing&&!attendanceSaving){
   if(attendanceDirty())attendanceStatus.textContent='You have unsaved changes. Save them before refreshing.';
   else loadClassAttendance(attendanceLoadedClass===attendanceClass.value);
  }
 }else{
  $('rpStudentAttendance').hidden=false;const dashboardToday=r.today||'';
  const todayCard=$('rpTodayAttendance');todayCard.replaceChildren();
  const details=el('div');details.append(el('small','Today · '+formatAttendanceDate(dashboardToday)),attendancePill(r.todayAttendance?.status));
  if(r.todayAttendance?.teacher_name)details.append(el('small','Marked by '+r.todayAttendance.teacher_name));
  todayCard.append(details);
  // Keep studentAttendanceToday as the date of the last rendered calendar,
  // not the dashboard's latest day. Otherwise quiet refresh skips a midnight
  // change when the returned attendance records have not changed.
  attendanceMonth.max=dashboardToday.slice(0,7);if(!attendanceMonth.value||attendanceMonth.value>attendanceMonth.max)attendanceMonth.value=attendanceMonth.max;
  if(!inApp||appView==='attendance')loadStudentAttendance(studentAttendanceMonth===attendanceMonth.value);
 }
}
function setAttendanceControls(){
 const enabled=!!attendanceLoadedClass&&attendanceLoadedClass===attendanceClass.value&&!attendanceLoading&&!attendanceSaving&&attendanceClasses.includes(attendanceLoadedClass);
 const canEdit=enabled&&attendanceDate===attendanceDateInput.value&&attendanceEditable();
 attendanceAll.disabled=!canEdit||!attendanceRows.length;attendanceSave.disabled=!canEdit||!pendingAttendance().length;attendanceClass.disabled=attendanceSaving||!attendanceClasses.length;
 attendanceDateInput.disabled=attendanceSaving;pastAttendanceEdit.disabled=attendanceSaving;
 for(const b of $('rpClassAttendanceRows').querySelectorAll('button,input[type=checkbox]'))b.disabled=!canEdit;
}
function updateAttendanceCounts(){
 attendanceCounts($('rpClassAttendanceCounts'),attendanceRows.map(s=>attendanceDraftStatus(String(s.id))));
 setAttendanceControls();
}
function syncClassAttendanceRow(row,student){
 const id=String(student.id),selected=attendanceDraftStatus(id),raw=attendanceDraft.get(id);
 const badge=row.querySelector('.rp-at-pill'),tick=row.querySelector('.rp-attendance-tick');
 badge.textContent=raw===null&&selected==='Absent'?'Absent on save':validAttendance(selected)?selected:'Not marked';
 badge.className='rp-at-pill '+(validAttendance(selected)?selected.toLowerCase():'unmarked');
 tick.setAttribute('aria-label','Present — '+(student.name||'Student'));row.querySelector('.rp-attendance-unmarked').setAttribute('aria-label','Not marked — '+(student.name||'Student'));
 tick.checked=selected==='Present';tick.indeterminate=!validAttendance(selected);
 tick.setAttribute('aria-checked',tick.indeterminate?'mixed':String(tick.checked));
 row.querySelector('.rp-attendance-tick-label').textContent=selected==='Present'?'Present':selected==='Absent'?'Absent':'Not marked';
 row.querySelector('.rp-attendance-unmarked').setAttribute('aria-pressed',String(raw==='Not marked'));
 const last=row.querySelector('.rp-attendance-last');
 last.textContent=student.teacher_name&&attendanceOriginal.get(id)===raw?'Last marked by '+student.teacher_name:'';
 last.hidden=!last.textContent;
}
function renderClassAttendance({preserve=false}={}){
 const root=$('rpClassAttendanceRows');
 const existing=new Map([...root.children].map(row=>[row.dataset.studentId,row]));
 if(!preserve)root.replaceChildren();
 for(const student of attendanceRows){
  const id=String(student.id);let row=preserve?existing.get(id):null;
  if(!row){
   row=el('div',undefined,'rp-attendance-row');row.dataset.studentId=id;
   const info=el('div',undefined,'rp-attendance-person');
   const name=el('strong',student.name||'Student');name.className='rp-attendance-name';
   info.append(name,attendancePill(null),el('small','','rp-attendance-last'));
   const controls=el('div',undefined,'rp-attendance-buttons'),label=el('label',undefined,'rp-attendance-check');
   const tick=el('input');tick.type='checkbox';tick.className='rp-attendance-tick';tick.setAttribute('aria-label','Present — '+(student.name||'Student'));
   const text=el('span','','rp-attendance-tick-label');label.append(tick,text);
   const clear=el('button','Not marked','rp-attendance-unmarked rp-attendance-choice unmarked');clear.type='button';clear.setAttribute('aria-label','Not marked — '+(student.name||'Student'));
   const change=status=>{attendanceDraft.set(id,status);syncClassAttendanceRow(row,attendanceRows.find(s=>String(s.id)===id)||student);updateAttendanceCounts();};
   tick.onchange=()=>change(tick.checked?'Present':'Absent');clear.onclick=()=>change('Not marked');
   controls.append(label,clear);row.append(info,controls);root.append(row);
  }
  row.querySelector('.rp-attendance-name').textContent=student.name||'Student';
  syncClassAttendanceRow(row,student);existing.delete(id);
 }
 if(preserve)for(const row of existing.values())row.remove();
 updateAttendanceCounts();
}
async function loadClassAttendance(quiet=false){
 const cls=attendanceClass.value,requestedDate=attendanceDateInput.value,active=token;if(!requestedDate||requestedDate>attendanceToday||!cls||!attendanceClasses.includes(cls)||!active||attendanceSaving)return;
 const retaining=quiet&&attendanceLoadedClass===cls&&attendanceDate===requestedDate;
 if(retaining&&(attendanceRefreshing||attendanceDirty()))return;
 const generation=++attendanceRequest;
 if(retaining)attendanceRefreshing=true;
 else{
  attendanceRefreshing=false;attendanceLoading=true;attendanceLoadedClass='';attendanceRows=[];attendanceDraft.clear();attendanceOriginal.clear();renderClassAttendance();
  attendanceStatus.textContent='Loading attendance…';
 }
 try{
  const result=await api('/class-attendance?classKey='+encodeURIComponent(cls)+'&date='+encodeURIComponent(requestedDate));
  if(generation!==attendanceRequest||token!==active||!attendanceClasses.includes(cls)||attendanceClass.value!==cls||attendanceDateInput.value!==requestedDate||attendanceSaving)return;
  if(retaining&&attendanceDirty())return; // A selection made during polling is never discarded.
  const rows=Array.isArray(result.students)?result.students:[];
  if(retaining&&result.date===attendanceDate&&JSON.stringify(rows)===JSON.stringify(attendanceRows))return;
  attendanceDate=result.date;attendanceLoadedClass=cls;
  attendanceRows=rows;attendanceOriginal.clear();attendanceDraft.clear();
  for(const student of attendanceRows){const status=student.status||null;attendanceOriginal.set(String(student.id),status);attendanceDraft.set(String(student.id),status);}
  attendanceStatus.textContent=attendanceRows.length?(attendanceHint()):(requestedDate===attendanceToday?'No students are enrolled in this class.':'No eligible students were enrolled in this class for this date.');
  if(retaining)renderClassAttendance({preserve:true});
 }catch(e){if(generation===attendanceRequest&&active===token&&!retaining)attendanceStatus.textContent=e.message;}
 finally{if(generation===attendanceRequest&&active===token){attendanceLoading=false;attendanceRefreshing=false;if(!retaining)renderClassAttendance();}}
}
attendanceClass.onchange=()=>{
 if(attendanceDirty()&&!confirm('Discard unsaved attendance changes for the previous class?')){attendanceClass.value=attendanceLoadedClass;return;}
 pastAttendanceEdit.checked=false;loadClassAttendance();
};
attendanceDateInput.onchange=()=>{
 if(!attendanceDateInput.value||!attendanceDateInput.validity.valid||attendanceDateInput.value>attendanceToday){attendanceDateInput.value=attendanceDate||attendanceToday;return;}
 if(attendanceDirty()&&!confirm('Discard unsaved attendance changes for the previous date?')){attendanceDateInput.value=attendanceDate;return;}
 pastAttendanceEdit.checked=false;loadClassAttendance();
};
pastAttendanceEdit.onchange=()=>{
 if(!pastAttendanceEdit.checked&&attendanceDate!==attendanceToday&&attendanceDirty()){
  if(!confirm('Discard unsaved past attendance changes?')){pastAttendanceEdit.checked=true;return;}
  attendanceDraft=new Map(attendanceOriginal);renderClassAttendance({preserve:true});
 }
 setAttendanceControls();
 if(attendanceRows.length)attendanceStatus.textContent=attendanceHint();
};
attendanceAll.onclick=()=>{if(attendanceAll.disabled)return;for(const student of attendanceRows)attendanceDraft.set(String(student.id),'Present');renderClassAttendance({preserve:true});attendanceStatus.textContent='All pupils selected as Present. Make any corrections, then save.';};
attendanceSave.onclick=async()=>{
 if(attendanceSave.disabled||attendanceSaving)return;
 const classKey=attendanceLoadedClass,date=attendanceDate,active=token,generation=++attendanceRequest;attendanceRefreshing=false;
 const entries=pendingAttendance();
 if(!entries.length)return;
 attendanceSaving=true;setAttendanceControls();attendanceStatus.textContent='Saving attendance…';
 try{
  const result=await api('/class-attendance','POST',{classKey,date,entries,editPast:pastAttendanceEdit.checked});
  if(active!==token||generation!==attendanceRequest)return;
  // POST returns the exact changed rows, including first-save roster snapshots.
  // Keep the list and scroll position intact; later polling reconciles quietly.
  const updates=new Map((result.updates||[]).map(r=>[String(r.id),r]));
  attendanceRows=attendanceRows.map(r=>updates.has(String(r.id))?{...r,...updates.get(String(r.id))}:r);
  for(const r of attendanceRows){const id=String(r.id);attendanceOriginal.set(id,r.status||null);attendanceDraft.set(id,r.status||null);}
  attendanceSaving=false;renderClassAttendance({preserve:true});
  attendanceStatus.textContent='Attendance saved. All portals will sync automatically.';
 }catch(e){if(active===token&&generation===attendanceRequest)attendanceStatus.textContent=e.message;}
 finally{if(active===token&&generation===attendanceRequest){attendanceSaving=false;setAttendanceControls();}}
};
function renderStudentAttendance(){
 const root=$('rpAttendanceCalendar'),history=$('rpAttendanceHistory');root.replaceChildren();history.replaceChildren();
 const month=studentAttendanceMonth;if(!/^\d{4}-\d{2}$/.test(month))return;
 const [y,m]=month.split('-').map(Number),start=new Date(Date.UTC(y,m-1,1)),days=new Date(Date.UTC(y,m,0)).getUTCDate();
 const byDate=new Map(studentAttendanceRecords.map(r=>[String(r.attendance_date).slice(0,10),r]));
 for(const day of ['Mon','Tue','Wed','Thu','Fri','Sat','Sun'])root.append(el('b',day,'rp-calendar-weekday'));
 for(let i=0;i<(start.getUTCDay()+6)%7;i++)root.append(el('span',undefined,'rp-calendar-blank'));
 const counts=[];let hasBefore=false;
 for(let i=1;i<=days;i++){
  const date=month+'-'+String(i).padStart(2,'0'),record=byDate.get(date),status=record?.status;
  const future=date>studentAttendanceToday,before=!record&&!!studentAttendanceFrom&&date<studentAttendanceFrom;
  if(before)hasBefore=true;
  const cell=el('div',undefined,'rp-calendar-day '+(validAttendance(status)?status.toLowerCase():future?'future':before?'before-admission':'unmarked'));
  const label=validAttendance(status)?status:future?'Upcoming':before?'Before admission':'Not marked';
  cell.append(el('strong',String(i)),el('small',validAttendance(status)?status==='Present'?'P':'A':future?'':before?'N/E':'—'));
  cell.setAttribute('aria-label',formatAttendanceDate(date)+': '+label+(record?.teacher_name?', marked by '+record.teacher_name:''));cell.title=cell.getAttribute('aria-label');
  if(date===studentAttendanceToday)cell.classList.add('today');root.append(cell);
  if(!future&&!before)counts.push(status);
 }
 $('rpAttendanceBeforeLegend').hidden=!hasBefore;
 attendanceCounts($('rpStudentAttendanceCounts'),counts);
 const marked=studentAttendanceRecords.filter(r=>validAttendance(r.status)||r.status==='Not marked').sort((a,b)=>String(b.attendance_date).localeCompare(String(a.attendance_date)));
 if(!marked.length){history.append(el('p','No attendance has been marked for this month.','rp-empty'));return;}
 history.append(el('h3','Recorded attendance'));
 for(const record of marked){
  const row=el('div',undefined,'rp-attendance-row'),info=el('div',undefined,'rp-attendance-person');info.append(el('strong',formatAttendanceDate(String(record.attendance_date).slice(0,10))));
  if(record.class_key)info.append(el('small','Class '+record.class_key));if(record.teacher_name)info.append(el('small','Marked by '+record.teacher_name));
  row.append(info,attendancePill(record.status));history.append(row);
 }
}
async function loadStudentAttendance(quiet=false){
 const month=attendanceMonth.value,active=token;if(role!=='student'||!active||!month)return;
 const retaining=quiet&&studentAttendanceMonth===month;
 const generation=++studentAttendanceRequest;
 if(!retaining){studentAttendanceMonth='';studentAttendanceRecords=[];renderStudentAttendance();$('rpStudentAttendanceCounts').replaceChildren();$('rpStudentAttendanceStatus').textContent='Loading attendance…';}
 try{
  const result=await api('/student-attendance?month='+encodeURIComponent(month));
  if(generation!==studentAttendanceRequest||active!==token||attendanceMonth.value!==month)return;
  const nextToday=result.today||studentAttendanceToday,nextFrom=result.enrollmentStart||'',rows=Array.isArray(result.records)?result.records:[];
  if(retaining&&studentAttendanceToday===nextToday&&studentAttendanceFrom===nextFrom&&JSON.stringify(rows)===JSON.stringify(studentAttendanceRecords))return;
  studentAttendanceMonth=result.month||month;studentAttendanceToday=nextToday;studentAttendanceFrom=nextFrom;studentAttendanceRecords=rows;
  renderStudentAttendance();$('rpStudentAttendanceStatus').textContent='';
 }catch(e){if(generation===studentAttendanceRequest&&active===token&&!retaining)$('rpStudentAttendanceStatus').textContent=e.message;}
}
attendanceMonth.onchange=()=>loadStudentAttendance();$('rpAttendanceRefresh').onclick=()=>loadStudentAttendance(true);

let dailyRequest=0,dailySubjectsRequest=0,dailySaving=false,dailyMember=null,dailyLoadedDate='',dailyReports=[];
const dailyForm=$('rpDailyReportForm'),dailyFields=dailyForm.elements,dailyButton=dailyForm.querySelector('button[type=submit]'),dailyMessage=$('rpDailyReportMessage');
function resetDailyReport(){dailyRequest++;dailySubjectsRequest++;dailyMember=null;dailyLoadedDate='';dailyReports=[];dailyForm.reset();dailyFields.classKey.replaceChildren();dailyFields.subject.replaceChildren(new Option('Choose class first',''));dailyFields.subject.disabled=true;dailyButton.disabled=true;$('rpDailyReportList').replaceChildren();dailyMessage.textContent='';}
function initDailyReport(r){
 if(dailyMember!==r.member.id){resetDailyReport();dailyMember=r.member.id;}
 dailyFields.date.max=r.today;if(!dailyFields.date.value)dailyFields.date.value=r.today;
 syncDailyClasses(r.classes||[]);
 if(dailyLoadedDate!==dailyFields.date.value&&!inApp)loadMyDailyReports();
}
function syncDailyClasses(current=dash?.classes||[]){
 // Keep only actual report classes for the selected date in addition to
 // current school options. A retired class is editable through saved reports.
 const historical=dailyLoadedDate===dailyFields.date.value?dailyReports.map(x=>x.class_key):[];
 const options=[...new Set([...current,...historical])],cls=dailyFields.classKey,prior=cls.value;
 if(JSON.stringify([...cls.options].map(o=>o.value))!==JSON.stringify(['',...options]))cls.replaceChildren(new Option('Choose class',''),...options.map(c=>new Option(c,c)));
 if(options.includes(prior))cls.value=prior;
}
function renderMyReports(){
 const root=$('rpDailyReportList');root.replaceChildren();
 if(!dailyReports.length)root.append(el('p','No reports saved for this date.','rp-empty'));
 for(const report of dailyReports){
  const card=el('article',undefined,'rf-report-entry'),head=el('div',undefined,'rf-report-toolbar'),actions=el('div',undefined,'rp-report-actions');head.append(el('strong',report.class_key+' · '+report.subject_name));
  const edit=el('button','Edit');edit.type='button';edit.onclick=async()=>{if(dailySaving)return;dailyFields.classKey.value=report.class_key;await dailyLoadSubjects(report.subject_name);dailyFields.details.value=report.details;dailyForm.scrollIntoView({behavior:'smooth',block:'start'});};
  const remove=el('button','Delete','rp-report-delete');remove.type='button';remove.setAttribute('aria-label','Delete '+report.class_key+' '+report.subject_name+' report');remove.onclick=()=>deleteDailyReport(report);
  actions.append(edit,remove);head.append(actions);card.append(head,el('p',report.details),el('small','Updated '+new Date(report.updated_at).toLocaleTimeString('en-IN',{hour:'numeric',minute:'2-digit',timeZone:'Asia/Kolkata'})+' IST'));root.append(card);
 }
}
async function deleteDailyReport(report){
 if(dailySaving||!confirm('Delete the '+report.class_key+' · '+report.subject_name+' report for '+report.report_date+'? It will also be removed from your school admin’s reports.'))return;
 const active=token;dailySaving=true;for(const control of dailyFields)control.disabled=true;
 for(const control of $('rpDailyReportList').querySelectorAll('button'))control.disabled=true;
 dailyMessage.textContent='Deleting report…';
 try{
  await api('/daily-reports','DELETE',{date:report.report_date,classKey:report.class_key,subject:report.subject_name});
  if(token!==active)return;
  if(dailyFields.date.value===report.report_date&&dailyFields.classKey.value===report.class_key&&dailyFields.subject.value===report.subject_name){
   dailyFields.classKey.value='';dailyFields.subject.replaceChildren(new Option('Choose class first',''));dailyFields.details.value='';dailyButton.textContent='Save report';
  }
  await loadMyDailyReports();if(token===active)dailyMessage.textContent='Report deleted. Your school admin’s list has been updated.';
 }catch(e){if(token===active)dailyMessage.textContent=e.message;}
 finally{dailySaving=false;for(const control of dailyFields)control.disabled=false;dailyFields.subject.disabled=!dailyFields.classKey.value;dailyButton.disabled=!dailyFields.subject.value;for(const control of $('rpDailyReportList').querySelectorAll('button'))control.disabled=false;}
}
function selectDailyReport(){const existing=dailyReports.find(x=>x.class_key===dailyFields.classKey.value&&x.subject_name===dailyFields.subject.value);dailyFields.details.value=existing?.details||'';dailyButton.textContent=existing?'Update report':'Save report';dailyButton.disabled=dailySaving||!dailyFields.subject.value;}
async function loadMyDailyReports(){
 if(role!=='staff'||!token||!dailyFields.date.value)return;
 const version=++dailyRequest,date=dailyFields.date.value,active=token;dailyLoadedDate='';dailyReports=[];$('rpDailyReportList').replaceChildren(el('p','Loading reports…'));
 try{const r=await api('/daily-reports?date='+encodeURIComponent(date));if(version!==dailyRequest||active!==token)return;dailyLoadedDate=date;dailyReports=r.reports;syncDailyClasses();renderMyReports();if(dailyFields.subject.value&&!dailyFields.details.value)selectDailyReport();}
 catch(e){if(version===dailyRequest&&active===token)$('rpDailyReportList').textContent=e.message;}
}
async function dailyLoadSubjects(selected=''){
 const version=++dailySubjectsRequest,cls=dailyFields.classKey.value,select=dailyFields.subject;select.replaceChildren(new Option(cls?'Loading subjects…':'Choose class first',''));select.disabled=true;dailyButton.disabled=true;dailyFields.details.value='';if(!cls)return;
 const saved=dailyLoadedDate===dailyFields.date.value?dailyReports.filter(x=>x.class_key===cls).map(x=>x.subject_name):[];
 try{
  const current=(dash?.classes||[]).includes(cls)?(await api('/subjects?classKey='+encodeURIComponent(cls))).subjects:[];
  if(version!==dailySubjectsRequest)return;
  const subjects=[...new Set([...current,...saved])];
  select.replaceChildren(new Option(subjects.length?'Choose subject':'No subjects available',''),...subjects.map(x=>new Option(x,x)));select.disabled=!subjects.length;
  if(subjects.includes(selected)){select.value=selected;selectDailyReport();}
 }catch(e){
  if(version!==dailySubjectsRequest)return;
  // If the school configuration changed since the dashboard loaded, a saved
  // historical report is still editable without inventing new subject options.
  if(saved.length){select.replaceChildren(new Option('Choose saved subject',''),...saved.map(x=>new Option(x,x)));select.disabled=false;if(saved.includes(selected)){select.value=selected;selectDailyReport();}}
  else dailyMessage.textContent=e.message;
 }
}
dailyFields.date.addEventListener('change',()=>{dailyFields.details.value='';dailyFields.classKey.value='';syncDailyClasses();dailyLoadSubjects();loadMyDailyReports();});
dailyFields.classKey.addEventListener('change',()=>dailyLoadSubjects());
dailyFields.subject.addEventListener('change',selectDailyReport);
dailyForm.onsubmit=async e=>{
 e.preventDefault();if(dailySaving||!dailyFields.subject.value)return;
 const payload={date:dailyFields.date.value,classKey:dailyFields.classKey.value,subject:dailyFields.subject.value,details:dailyFields.details.value.trim()};
 const active=token;dailySaving=true;for(const control of dailyFields)control.disabled=true;dailyMessage.textContent='Saving report…';
 try{await api('/daily-reports','POST',payload);if(token!==active)return;await loadMyDailyReports();dailyMessage.textContent='Report saved. Your school admin can view it now.';dailyFields.classKey.value='';dailyFields.subject.replaceChildren(new Option('Choose class first',''));dailyFields.details.value='';dailyButton.textContent='Save report';}
 catch(err){if(token===active)dailyMessage.textContent=err.message;}
 finally{dailySaving=false;for(const control of dailyFields)control.disabled=false;dailyFields.subject.disabled=!dailyFields.classKey.value;dailyButton.disabled=!dailyFields.subject.value;}
};
let batchId=null,batchSignature=null,savingHomework=false,subjectOptions=[],subjectClass="",subjectRequest=0;
const rows=$('rpHomeworkRows');
function updateRows(){[...rows.children].forEach((row,index)=>{row.querySelector('.rp-subject-number').textContent='Subject '+(index+1);row.querySelector('.rp-remove-subject').hidden=rows.children.length===1;});$('rpAddSubject').disabled=rows.children.length>=20||savingHomework||!subjectOptions.length;}
function addSubject(today=dash?.today){if(rows.children.length>=20)return;const row=el('section',undefined,'rp-subject-row');row.innerHTML='<header><strong class="rp-subject-number"></strong><button type="button" class="rp-remove-subject">Remove</button></header><div class="rp-subject-fields"><label>Subject<select name="subject" required><option value="">Choose class first</option></select></label><label>Title (optional)<input name="title" maxlength="150" placeholder="e.g. Chapter 3"></label><label class="rp-wide-field">Homework details<textarea name="details" rows="3" maxlength="4000" placeholder="Write homework for this subject" required></textarea></label><label>Due date<input type="date" name="dueDate" required></label></div>';const d=row.querySelector('[name=dueDate]');if(today){d.min=today;d.value=today;}row.querySelector('.rp-remove-subject').onclick=()=>{if(rows.children.length>1){row.remove();updateRows();}};rows.append(row);renderSubjectOptions(row.querySelector('[name=subject]'));updateRows();}
function renderSubjectOptions(select){
 const prior=select.value;select.replaceChildren(new Option(subjectClass?(subjectOptions.length?'Choose subject':'No subjects available'):'Choose class first',''),...subjectOptions.map(name=>new Option(name,name)));if(subjectOptions.includes(prior))select.value=prior;select.disabled=!subjectOptions.length||savingHomework;
}
async function loadClassSubjects(classKey){
 const version=++subjectRequest;subjectClass=classKey;subjectOptions=[];for(const select of rows.querySelectorAll('[name=subject]'))renderSubjectOptions(select);
 const hint=$('rpSubjectHint');hint.textContent=classKey?'Loading subjects for '+classKey+'…':'Select a class to load its result subjects.';updateRows();
 const btn=$('rpHomeworkForm').querySelector('button[type=submit]');btn.disabled=true;
 if(!classKey)return;
 try{const r=await api('/subjects?classKey='+encodeURIComponent(classKey));if(version!==subjectRequest)return;subjectOptions=r.subjects||[];hint.textContent=subjectOptions.length?'Showing '+subjectOptions.length+' subjects from Generate Results for '+classKey+'.':'No subjects configured. Ask your school admin to set this class’s result subjects.';}
 catch(e){if(version===subjectRequest)hint.textContent=e.message;}
 if(version===subjectRequest){for(const select of rows.querySelectorAll('[name=subject]'))renderSubjectOptions(select);btn.disabled=!subjectOptions.length||savingHomework;updateRows();}
}
$('rpHomeworkForm').elements.classKey.addEventListener('change',()=>loadClassSubjects($('rpHomeworkForm').elements.classKey.value));
$('rpAddSubject').onclick=()=>{addSubject();rows.lastElementChild.querySelector('[name=subject]').focus();};
$('rpHomeworkForm').onsubmit=async e=>{e.preventDefault();if(savingHomework||!subjectOptions.length)return;const f=e.currentTarget,classKey=f.elements.classKey.value,entries=[...rows.children].map(row=>Object.fromEntries([...row.querySelectorAll('input,textarea,select')].map(input=>[input.name,input.value.trim()])));const signature=JSON.stringify({classKey,entries});if(signature!==batchSignature){batchSignature=signature;batchId=crypto.randomUUID();}savingHomework=true;const btn=f.querySelector('button[type=submit]');btn.disabled=true;btn.textContent='Publishing homework…';updateRows();for(const control of f.elements)control.disabled=true;
 try{const result=await api('/homework/batch','POST',{classKey,entries,requestId:batchId});batchId=batchSignature=null;rows.replaceChildren();f.reset();subjectClass='';subjectOptions=[];subjectRequest++;$('rpSubjectHint').textContent='Select a class to load its result subjects.';addSubject(dash?.today);await load();msg(result.saved+' subject'+(result.saved===1?'':'s')+' published to '+classKey+'. Choose another class to continue.');}
 catch(err){msg(err.message);}
 finally{savingHomework=false;for(const control of f.elements)control.disabled=false;btn.disabled=!subjectOptions.length;btn.textContent='Publish all homework →';for(const select of rows.querySelectorAll('[name=subject]'))renderSubjectOptions(select);updateRows();}
};
$('rpRefresh').onclick=()=>{load();if(role==='staff'&&!driverOnly()&&(!inApp||appView==='reports'))loadMyDailyReports();if(feeDetailsVisible())loadFeeHistory();};
async function resumeMember(){
 if(localStorage.getItem(logoutKey))return false;
 const r=await fetch('/api/portal/resume',{method:'POST',cache:'no-store',headers:{'Content-Type':'application/json'},body:JSON.stringify({role})});
 if(r.status===401)return false;if(r.status===423){signout();const d=await r.json();msg(d.error);return false;}if(!r.ok)throw Error('Saved session is temporarily unavailable. Please retry.');
 const data=await r.json();if(localStorage.getItem(logoutKey)||data.role!==role||!data.token||(token&&token!==data.token))return false;
 token=data.token;sessionStorage.setItem(key,token);localStorage.setItem(deviceKey('rfLastDeviceRole'),role);return true;
}
(async()=>{
 if(localStorage.getItem(logoutKey)){signout();fetch('/api/portal/logout',{method:'POST',cache:'no-store',headers:{'Content-Type':'application/json'},body:JSON.stringify({role})}).catch(()=>{});return;}
 if(!token){
  try{const restored=await resumeMember();if(!restored){if(localStorage.getItem(deviceKey('rfLastDeviceRole'))===role)localStorage.removeItem(deviceKey('rfLastDeviceRole'));page('Login');return;}}
  catch(e){msg(e.message);if(window.rfSessionStartup?.active)window.rfSessionStartup.fail('Could not connect to your saved session. Try again.');else page('Login');return;}
 }else resumeMember().catch(()=>{});
 if(token)await load();else page('Login');
})();
window.addEventListener('focus',()=>{if(token)resumeMember().catch(()=>{});if(token&&dash&&!$('rpDashboard').hidden&&(role==='student'||(!savingHomework&&!dailySaving&&!attendanceSaving)))load();if(feeDetailsVisible())loadFeeHistory();});setInterval(()=>{if(token&&dash&&!document.hidden&&!$('rpDashboard').hidden&&(role==='student'||(!savingHomework&&!dailySaving&&!attendanceSaving)))load();},15000);
setInterval(()=>{if(!document.hidden&&feeDetailsVisible())loadFeeHistory();},15000);
})();
