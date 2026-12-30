(() => {
'use strict';
const $=s=>document.querySelector('#staffAttendanceView '+s),model='human-3.3.6-faceres';
let campusMap=null,campusPin=null,campusCircle=null,campusDot=null,campusMapLoad=null,campusMapEpoch=0,cancelCampusLocate=null,campusSearchSerial=0,campusSearchBusy=false;
let rulesDirty=false, locationDirty=false, cancelSchoolLocation=null, attendanceCategory="all", directoryFilter="all", directoryEditId=null, timeEdit=null;
const staffCategory=p=>{const role=String(p?.role||"").toLowerCase();if(/\bdriver\b/.test(role))return "driver";if(/\bpeon\b/.test(role))return "peon";if(/\b(teacher|teaching|faculty|pgt|tgt|prt)\b/.test(role))return "teacher";return "other";};
const categoryMatch=p=>attendanceCategory==="all"||staffCategory(p)===attendanceCategory;
// Directory categories are independent of the existing attendance categories.
const directoryDefaults=[{category_key:'teacher',label:'Teacher'},{category_key:'driver',label:'Driver'},{category_key:'peon',label:'Peon'},{category_key:'receptionist',label:'Receptionist'},{category_key:'other',label:'Other'}];
const directoryCategories=()=>[...directoryDefaults,...(data?.directoryCategories||[])];
const directoryKey=p=>p.directory_category||(/\breceptionist\b/i.test(p.role||'')?'receptionist':staffCategory(p));
const directoryLabel=p=>directoryCategories().find(c=>c.category_key===directoryKey(p))?.label||directoryKey(p);
function fillDirectoryCategories(select){const prev=select.value;select.replaceChildren(new Option('Auto by primary designation',''));for(const c of directoryCategories())select.add(new Option(c.label,c.category_key));if([...select.options].some(o=>o.value===prev))select.value=prev;}
function renderDirectoryControls(){
 const categories=directoryCategories();if(directoryFilter!=='all'&&!categories.some(c=>c.category_key===directoryFilter))directoryFilter='all';
 const tabs=$('#staffDirectoryTabs');tabs.replaceChildren();for(const c of [{category_key:'all',label:'All staff'},...categories]){const b=document.createElement('button');b.type='button';b.className='btn-secondary';b.dataset.directoryCategory=c.category_key;b.setAttribute('aria-pressed',String(directoryFilter===c.category_key));const num=data.staff.filter(p=>c.category_key==='all'||directoryKey(p)===c.category_key).length;b.textContent=c.label+' ('+num+')';tabs.append(b);}
 fillDirectoryCategories($('#staffAddForm').elements.directoryCategory);fillDirectoryCategories($('#staffDirectoryEditForm').elements.directoryCategory);
}
function closeDirectoryEdit(){directoryEditId=null;const f=$('#staffDirectoryEditForm');f.hidden=true;f.reset();$('#staffDirectoryEditMessage').textContent='';}
function openDirectoryEdit(id){const p=data?.staff.find(x=>x.id===id&&!x.archived);if(!p)return;const f=$('#staffDirectoryEditForm');directoryEditId=id;$('#staffDirectoryEditPerson').textContent=p.name+' · '+p.staff_code;f.elements.primary.value=p.role||'';f.elements.secondaryRole.value=p.secondary_role||'';f.elements.directoryCategory.value=p.directory_category||'';for(const check of f.querySelectorAll('[name=recordModules]'))check.checked=(p.record_modules||[]).includes(check.value);$('#staffDirectoryEditMessage').textContent='';f.hidden=false;syncControls();f.scrollIntoView({behavior:'smooth',block:'center'});}

const visibleRecords=()=>{const ids=new Set((data?.staff||[]).filter(categoryMatch).map(p=>p.id));return (data?.records||[]).filter(r=>ids.has(r.staff_id));};
let api,data,stream,referenceStream,capturedReference,engine,loadPromise,epoch=0,busy=false,activeMessage=null,revision=0,readSerial=0,pageMode='database',cutoffTimer=null,serverClockReceived=0;
const previews=new Map();
const isOpen=()=>!document.getElementById('staffAttendanceView').classList.contains('hidden');
const esc=v=>String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const india=()=>new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Kolkata',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date());
const time=v=>v?new Intl.DateTimeFormat('en-IN',{timeZone:'Asia/Kolkata',hour:'numeric',minute:'2-digit'}).format(new Date(v)):'—';
function status(message,error=false){for(const el of [$('#staffMessage'),activeMessage].filter(Boolean)){el.textContent=message;el.classList.toggle('error',error);}}
function preview(inputId,imgId,photo){const input=$('#'+inputId),img=$('#'+imgId),file=photo||input.files[0];if(previews.has(imgId)){URL.revokeObjectURL(previews.get(imgId));previews.delete(imgId);}img.hidden=true;img.removeAttribute('src');if(file){const url=URL.createObjectURL(file);previews.set(imgId,url);img.src=url;img.hidden=false;}}
const clockLabel=value=>value?time(new Date('2026-01-01T'+value+':00+05:30')):'—';
const entryLabel=r=>r?.entry_at?time(r.entry_at):r?.status==='Present'&&!r.shift_rules?'Legacy mark · '+time(r.recorded_at):'—';
const resultLabel=r=>r?.day_result||r?.status||'Not marked';
const statusClass=r=>resultLabel(r)==='Full Day'||resultLabel(r)==='Present'?'good':resultLabel(r)==='Half Day'?'half':resultLabel(r)==='Departure missing'?'review':resultLabel(r)==='Absent'?'absent':'';
function punchState(){if(data?.attendanceEnabled===false)return {record:null,entry:false,departure:false};const id=$('#staffScanPerson').value,record=data?.todayRecords?.find(r=>r.staff_id===id);return {record,entry:!!id&&!data?.cutoffClosed&&!record?.status,departure:!!id&&record?.status==='Present'&&!!record.entry_at&&!record.departure_at&&!record.day_override};}
function previewRules(){
 const f=$('#staffRulesForm').elements,arrival=clockLabel(f.halfArrival.value),departure=clockLabel(f.fullDeparture.value);
 $('#staffHalfDeparture').textContent=departure;
 $('#staffFullRulePreview').textContent='Entry at or before '+arrival+' AND departure at or after '+departure+'.';
 $('#staffHalfRulePreview').textContent='Entry after '+arrival+' OR departure before '+departure+'. Either condition is enough for Half Day.';
}
function renderLocation(){
 const config=data.schoolLocation,f=$('#staffLocationForm').elements;
 const duplicate=config&&config.latitude===config.longitude;
 $('#staffLocationCurrent').textContent=duplicate?'School location needs correction: latitude and longitude are identical. Capture GPS or paste the correct map coordinates.':config?'School location saved · '+config.radius+' m radius · '+(config.verificationMode==='flexible'?'Flexible GPS · accuracy limit '+(config.maxAccuracy??config.radius)+' m':'Strict GPS'):'Not configured. Self-attendance is blocked until a school location is saved.';
 if(!locationDirty){f.latitude.value=config?.latitude??'';f.longitude.value=config?.longitude??'';f.radius.value=config?.radius??100;f.verificationMode.value=config?.verificationMode==='flexible'?'flexible':'strict';f.maxAccuracy.value=config?.maxAccuracy??'';}
 previewLocationAccuracy();
}
function renderRules(){
 const rule=data.schedule,future=data.futureSchedule,show=future||rule;
 $('#staffRulesCurrent').textContent='Current: '+clockLabel(rule.opening)+' – '+clockLabel(rule.closing)+' · Half day after '+clockLabel(rule.halfArrival)+' or departure before '+clockLabel(rule.fullDeparture)+' · Entry cutoff '+clockLabel(rule.entryCutoff)+(future?' · New rules effective '+future.effectiveFrom:'');
 if(!rulesDirty)for(const key of ['opening','halfArrival','fullDeparture','closing','entryCutoff'])$('#staffRulesForm').elements[key].value=show[key];
 previewRules();renderLocation();
}
function syncControls(){for(const b of $('#staffReviewList').querySelectorAll('button'))b.disabled=busy||data?.attendanceEnabled===false;const attendanceOn=data?.attendanceEnabled!==false;for(const b of document.querySelectorAll("#staffList [data-edit-time]"))b.disabled=busy||!!data?.demo||!attendanceOn;const edit=$("#staffEditTimeForm");for(const el of edit.elements)el.disabled=busy||!!data?.demo||!attendanceOn; const add=$('#staffAddForm'),prior=$('#staffEnrollPerson');const ready=!!data&&!data.demo&&!busy;const punchReady=ready&&attendanceOn;$('#staffCategoryCreateOpen').disabled=!ready;$('#staffCategoryCreateSave').disabled=!ready;$('#staffDirectoryEditSave').disabled=!ready||!directoryEditId;$('#staffAttendanceSwitch').disabled=!ready;const optionalPhoto=['driver','peon'].includes(add.elements.role.value.trim().toLowerCase()),hasPhoto=!!$('#staffAddPhoto').files.length;$('#staffAddPhoto').required=!optionalPhoto;$('#staffAddConsent').required=!optionalPhoto||hasPhoto;$('#staffAddPhotoLabel').textContent=optionalPhoto?'Staff photo (optional)':'Staff photo (required)';$('#staffAddPhotoHint').textContent=optionalPhoto?'Drivers and peons may be saved without a photo. Enroll a photo later to enable face attendance.':'Staff details and a verified face photo are saved together. Photo is optional only for primary designation Driver or Peon.';$('#staffAddSave').textContent=optionalPhoto&&!hasPhoto?'Save staff':'Save staff and photo';$('#staffAddSave').disabled=!ready||!add.elements.name.value.trim()||!add.elements.code.value.trim()||(!optionalPhoto&&!hasPhoto)||((!optionalPhoto||hasPhoto)&&!$('#staffAddConsent').checked);const existing=ready&&data.staff.some(p=>p.id===prior.value&&!p.archived);$('#staffPhoto').disabled=!existing;$('#staffConsent').disabled=!existing;$('#staffEnrollSave').disabled=!existing||(!$('#staffPhoto').files.length&&!capturedReference)||!$('#staffConsent').checked;$('#staffRefStart').disabled=!existing||!$('#staffConsent').checked||!!referenceStream;$('#staffRefCapture').disabled=!existing||!referenceStream||!$('#staffConsent').checked;const punch=punchState();$('#staffStartCamera').disabled=!punchReady||(!punch.entry&&!punch.departure);$('#staffScan').disabled=!punchReady||!stream||!punch.entry;$('#staffScanDeparture').disabled=!punchReady||!stream||!punch.departure;
 $('#staffPunchStatus').textContent=punch.record?'Today: '+(punch.record.day_result||punch.record.status)+' · Entry '+entryLabel(punch.record)+' · Departure '+time(punch.record.departure_at):($('#staffScanPerson').value?(data?.cutoffClosed?'Entry cutoff passed. Ask the admin for a manual correction.':'Ready for Entry. Departure is marked when leaving the school.'):'Choose a staff member to see today’s entry and departure.');
 const form=$('#staffRulesForm');for(const el of form.elements)el.disabled=!ready;for(const el of $('#staffLocationForm').elements)el.disabled=!ready;$('#staffCampusUsePin').disabled=!ready||!campusPin;$('#staffCampusSearchBtn').disabled=!ready||!campusMap||campusSearchBusy;const manualStatus=$('#staffManualForm').elements.status.value;for(const el of $('#staffManualTimes').querySelectorAll('input'))el.disabled=['Absent','Leave'].includes(manualStatus);const working=data&&Object.hasOwn(data.workdays||{},data.date)?isSchoolDay(data.date):null;
for(const [selector,target] of [['#staffMarkWorking',true],['#staffMarkHoliday',false]]){const btn=$(selector),selected=working===target;btn.setAttribute('aria-pressed',String(selected));btn.disabled=!punchReady||selected;}$('#staffManualForm button').disabled=!punchReady||!$('#staffManualPerson').value;}
function clearPhotos(){capturedReference=null;for(const [input,img] of [['staffAddPhoto','staffAddPreview'],['staffPhoto','staffEnrollPreview']]){$('#'+input).value='';preview(input,img);}$('#staffAddConsent').checked=false;$('#staffConsent').checked=false;}
function stop(){epoch++;for(const s of [stream,referenceStream])s?.getTracks().forEach(t=>t.stop());stream=null;referenceStream=null;for(const v of [$('#staffCamera'),$('#staffReferenceCamera')])if(v){v.srcObject=null;v.hidden=true;}$('#staffScan').disabled=true;$('#staffScanDeparture').disabled=true;$('#staffRefCapture').disabled=true;$('#staffRefStop').hidden=true;}
window.closeStaffAttendance=()=>{$('#staffReviewPanel').hidden=true;$('#staffReviewList').replaceChildren();$('#staffReviewMessage').textContent='';clearHomework();window.rfResetClassTeacherAssignments?.();directoryFilter='all';closeDirectoryEdit();$('#staffCategoryCreateForm').hidden=true;$('#staffCategoryCreateForm').reset();$('#staffDirectoryTabs').replaceChildren();cancelSchoolLocation?.();closeCampusMap();closeTimeEdit();rulesDirty=false;locationDirty=false;$('#staffLocationPair').value='';$('#staffRulesMessage').textContent='';$('#staffLocationMessage').textContent='';clearTimeout(cutoffTimer);cutoffTimer=null;stop();data=null;clearPhotos();$('#staffAddMessage').textContent='';$('#staffEnrollMessage').textContent='';$('#staffDirectory').textContent='';$('#staffList').textContent='';$('#staffRecords').textContent='';$('#staffDatabaseWrite').hidden=true;$('#staffAttendanceWrite').hidden=true;$('#staffAddOpen').disabled=true;syncControls();};
async function request(path='',method='GET',body){const response=await api('/api/staff-attendance'+path,{method,headers:{'Content-Type':'application/json'},body:body===undefined?undefined:JSON.stringify(body)});let result;try{result=await response.json()}catch{throw Error('Attendance service unavailable. Retry.')}if(!response.ok)throw Object.assign(Error(result.error||'Request failed.'),{status:response.status});return result;}
function fillSelect(sel,items){const prev=sel.value;sel.replaceChildren(new Option('Choose staff member',''));for(const p of items)sel.add(new Option(`${p.name} · ${p.staff_code}`,p.id));if([...sel.options].some(o=>o.value===prev))sel.value=prev;}
const attendanceMethod=m=>m==='camera'?'Camera':m==='automatic'?'Automatic absence':'Manual';
function dateInIndia(value){try{return new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Kolkata',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date(value));}catch{return '';}}
const monthString=(y,m)=>String(y).padStart(4,'0')+'-'+String(m+1).padStart(2,'0');
function moveMonth(month,delta){const [y,m]=month.split('-').map(Number),d=new Date(Date.UTC(y,m-1+delta,1));return monthString(d.getUTCFullYear(),d.getUTCMonth());}
function isSchoolDay(date){if(data?.workdays&&Object.hasOwn(data.workdays,date))return data.workdays[date];if(data?.attendanceEnabled===false)return true;return new Date(date+'T12:00:00Z').getUTCDay()!==0;}
function schoolDayLabel(date){const working=isSchoolDay(date);if(data?.automaticWorkdays&&Object.hasOwn(data.automaticWorkdays,date))return working?'Auto working day':'Auto holiday';if(Object.hasOwn(data?.workdays||{},date))return working?'Working day':'School closed / holiday';if(data?.attendanceEnabled===false)return 'Attendance paused · Not classified';return (working?'Default working day':'Default holiday')+(date===data?.today&&!data.cutoffClosed?' · auto at '+clockLabel(data.schedule?.entryCutoff):' · not explicitly set');}
function renderCalendar(){
 const month=data.date.slice(0,7),[y,m]=month.split('-').map(Number),start=new Date(Date.UTC(y,m-1,1)),days=new Date(Date.UTC(y,m,0)).getUTCDate(),leading=(start.getUTCDay()+6)%7,counts=new Map();
 const type=r=>({'Full Day':'F','Half Day':'H','Departure missing':'R','Absent':'A','Leave':'L'})[resultLabel(r)]||'P';
 for(const r of visibleRecords()){const k=r.attendance_date;if(!counts.has(k))counts.set(k,{F:0,H:0,P:0,R:0,A:0,L:0});counts.get(k)[type(r)]++;}
 $('#staffMonth').value=month;$('#staffMonth').max=data.today.slice(0,7);$('#staffNextMonth').disabled=month>=data.today.slice(0,7);$('#staffCalendarMonthLabel').textContent=new Intl.DateTimeFormat('en-IN',{month:'long',year:'numeric',timeZone:'UTC'}).format(start);
 const cells=['Mon','Tue','Wed','Thu','Fri','Sat','Sun'].map(x=>`<span class="staffWeekday">${x}</span>`);for(let i=0;i<leading;i++)cells.push('<span class="staffCalendarSpacer" aria-hidden="true"></span>');
 const labels={F:'full day',H:'half day',P:'present or awaiting departure',R:'departure missing',A:'absent',L:'leave'};
 for(let d=1;d<=days;d++){const date=month+'-'+String(d).padStart(2,'0'),c=counts.get(date),sel=date===data.date,isToday=date===data.today,working=isSchoolDay(date),details=schoolDayLabel(date)+' · '+(c?Object.entries(c).filter(([,n])=>n).map(([k,n])=>n+' '+labels[k]).join(', '):'No recorded attendance');
 cells.push(`<button type="button" class="staffCalendarDay${sel?' selected':''}${isToday?' today':''}${working?'':' off'}" data-date="${date}" aria-label="${date}: ${details}" title="${details}" aria-pressed="${sel}" ${date>data.today?'disabled':''}><span class="staffDayNumber">${d}</span><span class="staffDayCounts">${c?Object.entries(c).filter(([,n])=>n).map(([k,n])=>`<span class="staff${k==='F'?'P':k}">${n}${k}</span>`).join(''):working?'<span class="staffNoEntries">·</span>':'<span class="staffNoEntries">Off</span>'}</span></button>`);}
 $('#staffCalendarGrid').innerHTML=cells.join('');$('#staffWorkdayLabel').textContent=data.date+' · '+schoolDayLabel(data.date);
}
function renderReviews(){
 const rows=data?.pendingReviews||[],root=$('#staffReviewList'),panel=$('#staffReviewPanel');
 panel.hidden=!rows.length||!!data?.demo;$('#staffReviewCount').textContent='('+rows.length+')';root.replaceChildren();
 for(const r of rows){
  const card=document.createElement('div');card.className='staffPanel';
  const name=document.createElement('strong');name.textContent=r.name+' · '+r.staff_code;
  const details=document.createElement('p');details.className='staffHint';details.textContent=(r.phase==='entry'?'Entry':'Departure')+' · '+r.date+' · '+time(r.requested_at)+' IST · Pending approval';
  const actions=document.createElement('div');actions.className='staffActions';
  for(const decision of ['approve','reject']){
   const b=document.createElement('button');b.type='button';b.className=decision==='approve'?'btn-primary':'btn-secondary';b.textContent=decision==='approve'?'Approve attendance':'Reject request';b.disabled=busy||data.attendanceEnabled===false;
   b.onclick=()=>{if(!confirm(decision==='approve'?'Confirm you personally verified '+r.name+' at the school at this request time. Approve attendance?':'Reject this attendance request?'))return;action(async()=>{
    const result=await request('/review','POST',{staffId:r.staff_id,date:r.date,phase:r.phase,decision,confirmPresence:decision==='approve'});
    applyConfirmed(d=>{d.pendingReviews=(d.pendingReviews||[]).filter(q=>q.staff_id!==r.staff_id||q.date!==r.date||q.phase!==r.phase);});
    if(result.record)applyRecord(result);else reconcile();
    status(decision==='approve'?'Attendance approved at the original request time.':'Attendance request rejected.');
   });};
   actions.append(b);
  }
  card.append(name,details,actions);root.append(card);
 }
}
function render(){renderReviews();const active=data.staff.filter(p=>!p.archived), selected=data.date, daily=new Map(data.records.filter(r=>r.attendance_date===selected).map(r=>[r.staff_id,r]));const dailyPeople=data.staff.filter(p=>categoryMatch(p)&&(daily.has(p.id)||((!p.archived||(p.archived_at&&dateInIndia(p.archived_at)>selected))&&(!p.created_at||dateInIndia(p.created_at)<=selected))));
 $('#staffDemo').hidden=!data.demo;$('#staffDatabaseWrite').hidden=data.demo;$('#staffAttendanceWrite').hidden=data.demo||data.attendanceEnabled===false;$('#staffAddOpen').hidden=data.demo;$('#staffAddOpen').disabled=data.demo;$('#staffDate').max=data.today;$('#staffManualDate').max=data.today;
 $('#staffSummary').innerHTML=[['Staff in register',dailyPeople.length],['Full Day',dailyPeople.filter(p=>resultLabel(daily.get(p.id))==='Full Day').length],['Half Day',dailyPeople.filter(p=>resultLabel(daily.get(p.id))==='Half Day').length],['Present / awaiting departure',dailyPeople.filter(p=>['Present','Awaiting departure'].includes(resultLabel(daily.get(p.id)))).length],['Departure missing',dailyPeople.filter(p=>resultLabel(daily.get(p.id))==='Departure missing').length],['Absent',dailyPeople.filter(p=>daily.get(p.id)?.status==='Absent').length],['Leave',dailyPeople.filter(p=>daily.get(p.id)?.status==='Leave').length],['Not marked',dailyPeople.filter(p=>!daily.has(p.id)).length]].map(([a,b])=>`<div><span>${a}</span><strong>${b}</strong></div>`).join('');
 $('#staffDatabaseSummary').innerHTML=[['Active staff',active.length],['Face enrolled',active.filter(p=>p.enrolled).length],['Not face enrolled',active.filter(p=>!p.enrolled).length],['Archived',data.staff.length-active.length]].map(([a,b])=>`<div><span>${a}</span><strong>${b}</strong></div>`).join('');
 fillSelect($('#staffEnrollPerson'),active);fillSelect($('#staffScanPerson'),active.filter(p=>p.enrolled&&categoryMatch(p)));fillSelect($('#staffManualPerson'),data.staff.filter(categoryMatch));
 renderDirectoryControls();const directoryPeople=data.staff.filter(p=>directoryFilter==='all'||directoryKey(p)===directoryFilter);
 $('#staffDirectory').innerHTML=directoryPeople.length?directoryPeople.map(p=>`<tr><td><b>${esc(p.name)}</b><small>${esc(p.staff_code)}</small></td><td><b>${esc(p.roll_number||"—")}</b>${data.demo||p.archived?"":`<div class="rf-portal-row-actions"><button type="button" data-portal-role="staff" data-portal-member="${esc(p.id)}" data-portal-action="${p.portal_enabled?"reveal":"issue"}" data-portal-name="${esc(p.name)}" class="btn-secondary">${p.portal_enabled?"View password":"Generate password"}</button><button type="button" class="btn-secondary" data-portal-view="${esc(p.id)}">View Portal</button></div>`}</td><td><b>${esc(p.role||'—')}</b>${p.secondary_role?`<small class="staffDirectorySecondRole">${esc(p.secondary_role)}</small>`:''}<small class="staffDirectoryCategoryLabel">${esc(directoryLabel(p))}</small>${(p.record_modules||[]).length?`<small>Assigned: ${esc(p.record_modules.map(k=>k==='material'?'Material Records':'Uniform Records').join(', '))}</small>`:''}</td><td><span class="staffTag ${p.enrolled?'good':''}">${p.archived?'Archived':p.enrolled?'Enrolled':['driver','peon'].includes(String(p.role||'').trim().toLowerCase())?'Photo optional':'Needs photo'}</span></td><td>${Number.isInteger(p.attendance_count)?p.attendance_count:'—'}</td><td><div class="staffTableActions">${data.demo?'—':`${!p.archived?`<button type="button" class="btn-secondary" data-directory-edit="${esc(p.id)}">Edit details</button><button type="button" class="btn-secondary" data-replace="${esc(p.id)}">${p.enrolled?'Change photo':'Enroll photo'}</button>${p.enrolled?`<button type="button" class="btn-secondary" data-revoke="${esc(p.id)}">Remove photo</button>`:''}<button type="button" class="btn-secondary" data-archive="${esc(p.id)}">Archive</button>`:''}<button type="button" class="btn-secondary staffDelete" data-delete="${esc(p.id)}">Delete</button>`}</div></td></tr>`).join(''):'<tr><td colspan="6">No staff in this category. Add staff or choose another category.</td></tr>';
 $('#staffList').innerHTML=dailyPeople.length?dailyPeople.map(p=>{const r=daily.get(p.id);return `<tr><td><b>${esc(p.name)}</b><small>${esc(p.staff_code)}${p.role?' · '+esc(p.role):''}${p.archived?' · Archived':''}</small></td><td><span class="staffTag ${statusClass(r)}">${esc(resultLabel(r))}</span>${r?.late?'<small>Late arrival</small>':''}</td><td>${entryLabel(r)}</td><td>${time(r?.departure_at)}${!data.demo&&(!p.archived||r)?`<button type="button" class="btn-secondary staffEditTimeBtn" data-edit-time="${esc(p.id)}" aria-label="Edit Time for ${esc(p.name)}" ${busy?'disabled':''}>Edit Time</button>`:""}</td><td>${r?attendanceMethod(r.method):'—'}${r?.departure_method?'<small>Departure: '+attendanceMethod(r.departure_method)+'</small>':''}<small>${esc(r?.note||'')}</small></td></tr>`;}).join(''):'<tr><td colspan="5">No staff to mark. Add staff in Staff Database first.</td></tr>';
 const byId=new Map(data.staff.map(p=>[p.id,p]));$('#staffRecords').innerHTML=visibleRecords().length?visibleRecords().map(r=>`<tr><td>${esc(r.attendance_date)}</td><td>${esc(byId.get(r.staff_id)?.name||'Archived staff')}<small>${esc(byId.get(r.staff_id)?.staff_code||'')}</small></td><td><span class="staffTag ${statusClass(r)}">${esc(resultLabel(r))}</span>${r.late?'<small>Late arrival</small>':''}</td><td>${entryLabel(r)}</td><td>${time(r.departure_at)}</td><td>${attendanceMethod(r.method)}${r.departure_method?'<small>Departure: '+attendanceMethod(r.departure_method)+'</small>':''}<small>${esc(r.note)}</small></td></tr>`).join(''):'<tr><td colspan="6">No attendance recorded this month.</td></tr>';
 renderCalendar();renderRules();const on=data.attendanceEnabled!==false;$('#staffAttendanceSwitch').setAttribute('aria-checked',String(on));$('#staffAttendanceSwitchLabel').textContent=on?'ON':'OFF';$('#staffAttendanceSwitchHint').textContent=on?'Entry, departure, manual attendance and automatic calendar rules are active.':'Staff attendance is paused. No new punches or automatic absences/holidays. Past records remain visible.';if(!on&&timeEdit)closeTimeEdit();
 $('#staffCutoffNotice').textContent=!on?'Staff attendance is OFF. Historical records can still be viewed and exported.':(data.cutoffClosed?'Attendance closed for Entry at ':'Entry attendance open until ')+clockLabel(data.schedule.entryCutoff)+' IST. Departure remains available for enrolled staff who entered. At entry cutoff, any Present means a working day; no Present means holiday, unless explicitly set. Missing departure after closing is flagged for review.';
 if(stream&&!punchState().entry&&!punchState().departure)stop();syncControls();scheduleCutoff();
}
function scheduleCutoff(){clearTimeout(cutoffTimer);cutoffTimer=null;if(!isOpen()||data?.demo||data?.attendanceEnabled===false||!data?.cutoffAt||!data?.serverNow)return;const now=Date.parse(data.serverNow)+Math.max(0,performance.now()-serverClockReceived);const boundaries=[Date.parse(data.cutoffAt),Date.parse(data.closingAt),Date.parse(data.today+'T00:00:00+05:30')+86400000].filter(x=>Number.isFinite(x)&&x>now);if(!boundaries.length)return;cutoffTimer=setTimeout(()=>{if(isOpen())refresh().catch(()=>scheduleCutoffRetry());},Math.max(300,Math.min(...boundaries)-now+150));}
function scheduleCutoffRetry(){clearTimeout(cutoffTimer);cutoffTimer=setTimeout(()=>{if(isOpen())refresh().catch(()=>scheduleCutoffRetry());},15000);}
async function refresh(){const token=epoch,selected=$('#staffDate').value||india(),version=revision,serial=++readSerial;const next=await request('?date='+encodeURIComponent(selected));if(token!==epoch||version!==revision||serial!==readSerial||$('#staffDate').value!==selected||!isOpen())return;data=next;serverClockReceived=performance.now();render();if(pageMode==='database')window.rfRefreshClassTeacherAssignments?.();}
// Apply only a committed server response. Slow background reads must never delay
// success, resurrect deleted staff, or override a newer mutation or date filter.
function applyConfirmed(change){revision++;if(!isOpen()||!data)return;change(data);data.staff.sort((a,b)=>Number(a.archived)-Number(b.archived)||a.name.localeCompare(b.name)||a.staff_code.localeCompare(b.staff_code));render();}
function reconcile(){if(isOpen())refresh().catch(()=>{});}
setInterval(()=>{if(api&&data&&isOpen()&&['attendance','rules'].includes(pageMode)&&!document.hidden&&!busy&&!referenceStream&&!timeEdit)refresh().catch(()=>{});},15000);
$('#staffCategoryTabs').addEventListener('click',e=>{const b=e.target.closest('[data-category]');if(!b||busy||!data)return;const key=b.dataset.category;if(!['all','teacher','driver','peon','other'].includes(key)||key===attendanceCategory)return;stop();closeTimeEdit();attendanceCategory=key;for(const item of $('#staffCategoryTabs').querySelectorAll('button'))item.setAttribute('aria-pressed',String(item===b));render();});

function applyRecord(result){applyConfirmed(d=>{const r=result.record;if(!r)return;const p=d.staff.find(x=>x.id===r.staff_id);if(p&&Number.isInteger(result.attendanceCount))p.attendance_count=result.attendanceCount;if(r.attendance_date===d.today){d.todayRecords=(d.todayRecords||[]).filter(x=>x.staff_id!==r.staff_id);d.todayRecords.push(r);}if(r.attendance_date.slice(0,7)===d.date.slice(0,7)){d.records=d.records.filter(x=>x.staff_id!==r.staff_id||x.attendance_date!==r.attendance_date);d.records.push(r);d.records.sort((a,b)=>b.attendance_date.localeCompare(a.attendance_date)||String(b.recorded_at).localeCompare(String(a.recorded_at)));}});reconcile();}
async function action(fn,panel=null){if(busy)return;busy=true;activeMessage=panel;const area=$('#staffWriteArea');area.setAttribute('aria-busy','true');syncControls();try{await fn()}catch(e){if(isOpen())status(e.message||'Something went wrong.',true)}finally{busy=false;activeMessage=null;area.removeAttribute('aria-busy');syncControls()}}
async function modelScript(){if(window.Human)return;await new Promise((resolve,reject)=>{const s=document.createElement('script');s.src='/attendance-model/human.js';s.onload=resolve;s.onerror=()=>{s.remove();reject(Error('Recognition model could not load. Check the connection and retry.'));};document.head.append(s);});}
async function createEngine(backend){await modelScript();const h=new window.Human.Human({backend,modelBasePath:'/attendance-model/',cacheModels:true,async:false,skipAllowed:false,filter:{enabled:true,autoBrightness:true},gesture:{enabled:false},face:{enabled:true,detector:{maxDetected:3,minConfidence:0.6,rotation:true},mesh:{enabled:true},iris:{enabled:false},attention:{enabled:false},emotion:{enabled:false},description:{enabled:true},antispoof:{enabled:true},liveness:{enabled:true}},body:{enabled:false},hand:{enabled:false},object:{enabled:false},segmentation:{enabled:false}});await h.init();await h.load();return h;}
async function getEngine(){if(engine)return engine;if(!loadPromise)loadPromise=(async()=>{status('Loading face recognition model. Please wait…');try{engine=await createEngine('webgl');}catch(e){status('Graphics acceleration unavailable. Trying compatible mode…');engine=await createEngine('cpu');}return engine;})().catch(()=>{loadPromise=null;engine=null;throw Error('Face recognition could not start on this device. Check your connection, reload, or try Chrome/Edge.');});return loadPromise;}
async function scanInput(canvas,live){if(canvas.width<64||canvas.height<64)throw Error('Photo is too small. Upload a clear front-facing photo.');let h=await getEngine(),result;status(live?'Checking live face…':'Checking that the photo contains exactly one face…');try{result=await h.detect(canvas);}catch(e){if(h.config.backend==='cpu')throw Error('Face recognition failed on this device. Try another browser.');status('Trying compatible face recognition mode…');engine=null;loadPromise=null;h=await createEngine('cpu');engine=h;loadPromise=Promise.resolve(h);result=await h.detect(canvas);}if(result.face?.length!==1)throw Error('Exactly one clearly visible face is required.');const face=result.face[0];if(Array.isArray(face.box)&&Math.min(face.box[2],face.box[3])<120)throw Error(live?'Face is too far from the camera. Move closer and look straight ahead.':'Face is too small in the photo. Use a clear close-up portrait.');const embedding=Array.from(face.embedding||[]);if(embedding.length<64||embedding.some(x=>!Number.isFinite(x)))throw Error('Face could not be read clearly. Try better lighting.');if(live&&(!(face.real>=0.65)||!(face.live>=0.65)))throw Error('Live-face check inconclusive. Look directly at the camera in good light, or use manual attendance.');return {...face,embedding};}
function canvasFrom(source,w,h,max=640){if(!w||!h)throw Error('Image is not ready.');const ratio=Math.min(1,max/Math.max(w,h));const c=document.createElement('canvas');c.width=Math.round(w*ratio);c.height=Math.round(h*ratio);c.getContext('2d').drawImage(source,0,0,c.width,c.height);return c;}
async function imageCanvas(file){if(!file||file.size>10*1024*1024||!(/^image\/(jpeg|png|webp)$/.test(file.type)||(!file.type&&/\.(jpe?g|png|webp)$/i.test(file.name))))throw Error('Choose a JPG, PNG or WebP photo under 10 MB.');try{if(typeof createImageBitmap==='function'){const img=await createImageBitmap(file);try{return canvasFrom(img,img.width,img.height)}finally{img.close()}}}catch{}const url=URL.createObjectURL(file);try{const img=new Image();await new Promise((resolve,reject)=>{img.onload=resolve;img.onerror=()=>reject(Error('This photo cannot be opened. Choose a JPG, PNG or WebP image.'));img.src=url;});return canvasFrom(img,img.naturalWidth,img.naturalHeight);}finally{URL.revokeObjectURL(url)}}
async function photoPayload(file,consent){if(!consent)throw Error('Confirm the staff member has consented.');const canvas=await imageCanvas(file),face=await scanInput(canvas,false);return {photo:canvas.toDataURL('image/jpeg',0.83),embedding:face.embedding,consent:true,model};}
let reportSerial=0,reportPending=false,reportSnapshot="";
const reportEl=(tag,text,cls)=>{const n=document.createElement(tag);if(text!=null)n.textContent=text;if(cls)n.className=cls;return n;};
async function loadDailyReports(quiet=false){
 const dateInput=$('#staffReportDate'),date=dateInput.value,serial=++reportSerial,root=$('#staffReportList'),message=$('#staffReportStatus');
 if(!date)return;reportPending=true;if(!quiet){reportSnapshot='';message.textContent='Loading reports…';}
 try{
  const response=await api('/api/portal-admin/daily-reports?date='+encodeURIComponent(date),{cache:'no-store'}),r=await response.json();
  if(serial!==reportSerial||!isOpen()||pageMode!=='reports')return;
  if(!response.ok)throw Error(r.error||'Could not load reports.');
  const snapshot=JSON.stringify([date,r.staff]);if(quiet&&snapshot===reportSnapshot)return;reportSnapshot=snapshot;
  const open=new Set([...root.querySelectorAll('details[open]')].map(x=>x.dataset.staffId));root.replaceChildren();dateInput.max=r.today;message.textContent=r.staff.filter(p=>p.reports.length).length+' of '+r.staff.length+' staff submitted reports.';
  for(const p of r.staff){
   const details=reportEl('details',null,'rf-report-dropdown');details.dataset.staffId=p.id;details.open=open.has(p.id);
   const summary=reportEl('summary'),name=reportEl('span',null,'rf-report-name');name.append(reportEl('strong',p.name),reportEl('small',[p.staff_code,p.archived?'Archived':''].filter(Boolean).join(' · ')));
   summary.append(name,reportEl('span',p.reports.length?p.reports.length+' report'+(p.reports.length===1?'':'s'):'Not submitted','rf-report-count '+(p.reports.length?'submitted':'pending')));details.append(summary);
   const list=reportEl('div',null,'rf-report-entries');
   if(!p.reports.length)list.append(reportEl('p','No report for this date.'));
   for(const item of p.reports){const card=reportEl('article',null,'rf-report-entry');card.append(reportEl('strong',item.class_key+' · '+item.subject_name),reportEl('p',item.details),reportEl('small','Updated '+time(item.updated_at)+' IST'));list.append(card);}
   details.append(list);root.append(details);
  }
  if(!r.staff.length)root.append(reportEl('p','No staff records or reports for this date.'));
 }catch(e){if(!quiet&&serial===reportSerial&&isOpen()&&pageMode==='reports')message.textContent=e.message;}finally{if(serial===reportSerial)reportPending=false;}
}
function openDailyReports(){const date=$('#staffReportDate');date.max=india();date.value=india();$('#staffReportList').replaceChildren();loadDailyReports();}
$('#staffReportDate').addEventListener('change',()=>{$('#staffReportList').replaceChildren();loadDailyReports();});$('#staffReportRefresh').addEventListener('click',()=>loadDailyReports());
setInterval(()=>{if(api&&isOpen()&&pageMode==='reports'&&!document.hidden&&!reportPending)loadDailyReports(true);},15000);
let homeworkSerial=0,homeworkPending=false,homeworkSnapshot='';
function clearHomework(){homeworkSerial++;homeworkPending=false;homeworkSnapshot='';$('#staffHomeworkList').replaceChildren();$('#staffHomeworkSummary').replaceChildren();$('#staffHomeworkSummary').hidden=true;$('#staffHomeworkStatus').textContent='';}
async function loadClassHomework(quiet=false){
 const dateInput=$('#staffHomeworkDate'),classInput=$('#staffHomeworkClass'),scope=$('#staffHomeworkPeriod').value,date=dateInput.value,classKey=classInput.value;
 if(!date)return;
 const serial=++homeworkSerial,root=$('#staffHomeworkList'),message=$('#staffHomeworkStatus'),summary=$('#staffHomeworkSummary');
 homeworkPending=true;
 if(!quiet){homeworkSnapshot='';root.replaceChildren();summary.hidden=true;message.textContent='Loading homework…';}
 try{
  const params=new URLSearchParams({date,classKey,scope}),response=await api('/api/portal-admin/class-homework?'+params,{cache:'no-store'}),r=await response.json();
  if(serial!==homeworkSerial||!isOpen()||pageMode!=='homework')return;
  if(!response.ok)throw Object.assign(Error(r.error||'Could not load homework.'),{status:response.status});
  dateInput.max=r.today;
  if(JSON.stringify([...classInput.options].map(x=>x.value))!==JSON.stringify(['',...r.classes])){classInput.replaceChildren(new Option('Choose class',''),...r.classes.map(x=>new Option(x,x)));classInput.value=r.classKey;}
  if(!r.classKey){message.textContent='Choose a class to see homework.';return;}
  const snapshot=JSON.stringify(r);
  const bySubject=new Map();for(const h of r.homework){if(!bySubject.has(h.subject_key))bySubject.set(h.subject_key,[]);bySubject.get(h.subject_key).push(h);}
  const configured=r.subjects.filter(x=>x.configured),pending=configured.filter(x=>!bySubject.has(x.key)),submitted=configured.length-pending.length;
  message.textContent=r.classKey+' · '+(scope==='session'?r.year+' session':r.date)+' · '+(pending.length?'Pending: '+pending.map(x=>x.name).join(', '):'All configured subjects submitted.')+' · Based on currently configured subjects.';
  if(quiet&&snapshot===homeworkSnapshot)return;homeworkSnapshot=snapshot;
  summary.replaceChildren(...[['Subjects',configured.length],['Submitted',submitted],['Pending',configured.length-submitted],['Homework entries',r.homework.length]].map(([label,count])=>{const box=reportEl('div');box.append(reportEl('span',label),reportEl('strong',String(count)));return box;}));summary.hidden=false;
  const prior=new Map([...root.querySelectorAll('details')].map(x=>[x.dataset.subject,x.open]));root.replaceChildren();
  for(const subject of r.subjects){
   const entries=bySubject.get(subject.key)||[],card=reportEl('details',null,'rf-report-dropdown rf-homework-subject');card.dataset.subject=subject.key;card.open=prior.has(subject.key)?prior.get(subject.key):true;
   const header=reportEl('summary'),name=reportEl('span',null,'rf-report-name');name.append(reportEl('strong',subject.name));if(!subject.configured)name.append(reportEl('small','Historical subject · no longer configured'));
   const label=entries.length?'Submitted · '+entries.length: 'Pending';
   header.append(name,reportEl('span',label,'rf-report-count '+(entries.length?'submitted':'rf-homework-pending')));card.append(header);
   const list=reportEl('div',null,'rf-report-entries');
   if(!entries.length){list.append(reportEl('p','No homework posted for this period.'));if(subject.assignedStaff.length)list.append(reportEl('small','Assigned staff: '+subject.assignedStaff.join(', ')));}
   for(const h of entries){const entry=reportEl('article',null,'rf-report-entry');entry.append(reportEl('strong',h.teacher_name||'Staff name not recorded'),reportEl('h4',h.title),reportEl('p',h.details),reportEl('small','Posted '+(h.published_date||'—')+' · Due '+h.due_date));list.append(entry);}
   card.append(list);root.append(card);
  }
  if(!r.subjects.length)root.append(reportEl('p','No subjects or homework for this class.'));
 }catch(e){if(serial===homeworkSerial&&isOpen()&&pageMode==='homework'){if(!quiet||[401,403,423].includes(e.status)){root.replaceChildren();summary.hidden=true;homeworkSnapshot='';message.textContent=e.message;}else message.textContent='Could not refresh homework. Showing last loaded records.';}}finally{if(serial===homeworkSerial)homeworkPending=false;}
}
function openClassHomework(){clearHomework();const date=$('#staffHomeworkDate');date.max=india();date.value=india();$('#staffHomeworkClass').replaceChildren(new Option('Choose class',''));$('#staffHomeworkPeriod').value='day';loadClassHomework();}
for(const id of ['staffHomeworkDate','staffHomeworkClass','staffHomeworkPeriod'])$('#'+id).addEventListener('change',()=>loadClassHomework());
$('#staffHomeworkRefresh').addEventListener('click',()=>loadClassHomework());
setInterval(()=>{if(api&&isOpen()&&pageMode==='homework'&&!document.hidden&&!homeworkPending&&$('#staffHomeworkClass').value)loadClassHomework(true);},15000);
const staffMode=mode=>['rules','attendance','database','reports','homework'].includes(mode)?mode:'database';
function setStaffPage(mode){if(mode!=='homework')clearHomework();closeDirectoryEdit();closeTimeEdit();pageMode=staffMode(mode);if(pageMode!=='database')window.rfResetClassTeacherAssignments?.();$('#staffAttendanceSwitchPanel').hidden=!['rules','attendance'].includes(pageMode);$('#staffReportsPage').hidden=pageMode!=='reports';$('#staffHomeworkPage').hidden=pageMode!=='homework';$('#staffRulesPage').hidden=pageMode!=='rules';$('#staffDatabasePage').hidden=pageMode!=='database';$('#staffAttendancePage').hidden=pageMode!=='attendance';$('#staffPageTitle').textContent=pageMode==='rules'?'Attendance Rules & School Timings':pageMode==='database'?'Staff Database':pageMode==='reports'?'Staff Reports':pageMode==='homework'?'Class Homework':'Staff Attendance';$('#staffPageDescription').textContent=pageMode==='rules'?'Configure school-specific opening, closing and full-day / half-day conditions. All times are IST.':pageMode==='database'?'Add and manage staff members and their face enrollment.':pageMode==='reports'?'Review daily class and subject teaching reports.':pageMode==='homework'?'See homework by class, staff and subject.':'Mark attendance, make supervised corrections and view daily and monthly registers. All times are IST.';}
function openAddForm(scroll=true){stop();if(data&&directoryFilter!=='all')$('#staffAddForm').elements.directoryCategory.value=directoryFilter;$('#staffAddForm').hidden=false;$('#staffEnrollForm').hidden=true;syncControls();if(scroll)$('#staffAddForm').scrollIntoView({behavior:'smooth',block:'start'});}
function openReplaceForm(id){stop();capturedReference=null;$('#staffPhoto').value='';$('#staffConsent').checked=false;preview('staffPhoto','staffEnrollPreview');$('#staffAddForm').hidden=true;$('#staffEnrollForm').hidden=false;$('#staffEnrollPerson').value=id;$('#staffEnrollMessage').textContent='';syncControls();$('#staffEnrollForm').scrollIntoView({behavior:'smooth',block:'start'});}
$('#staffAddOpen').addEventListener('click',()=>{if(!busy)openAddForm();});
window.openStaffAttendance=async(fn,mode='attendance')=>{$('#staffReviewPanel').hidden=true;$('#staffReviewList').replaceChildren();$('#staffReviewMessage').textContent='';api=fn;stop();data=null;directoryFilter='all';setStaffPage(mode);if(pageMode==='reports'){status('');openDailyReports();return;}if(pageMode==='homework'){status('');openClassHomework();return;}openAddForm(false);$('#staffDatabaseWrite').hidden=true;$('#staffAttendanceWrite').hidden=true;$('#staffDate').value=india();$('#staffManualDate').value=india();status('Loading staff records…');try{await refresh();status('');}catch(e){status(e.message,true);}};
window.switchStaffSection=async(mode)=>{const next=staffMode(mode);if(next===pageMode)return;closeCampusMap();stop();clearTimeout(cutoffTimer);setStaffPage(next);status('');if(next==='reports'){openDailyReports();return;}if(next==='homework'){openClassHomework();return;}if(!$('#staffDate').value)$('#staffDate').value=india();if(!$('#staffManualDate').value)$('#staffManualDate').value=india();if(data){render();if(next==='database')window.rfRefreshClassTeacherAssignments?.();}else{status('Loading staff records…');try{await refresh();status('');}catch(e){status(e.message,true);}}};
async function selectStaffDate(value){closeTimeEdit();const max=data?.today||india();if(!/^\d{4}-\d{2}-\d{2}$/.test(value)||value>max)return;$('#staffDate').value=value;$('#staffManualDate').value=value;const version=revision;if(data&&data.date.slice(0,7)===value.slice(0,7)){readSerial++;data.date=value;render();return;}status('Loading attendance for selected month…');try{await refresh();if(version===revision)status('');}catch(e){if(version===revision)status(e.message,true);}}
function selectStaffMonth(month){if(!/^\d{4}-\d{2}$/.test(month)||month>india().slice(0,7))return;const today=data?.today||india();selectStaffDate(month===today.slice(0,7)?today:month+'-01');}
$('#staffDate').addEventListener('change',()=>selectStaffDate($('#staffDate').value));$('#staffMonth').addEventListener('change',()=>selectStaffMonth($('#staffMonth').value));$('#staffPrevMonth').addEventListener('click',()=>selectStaffMonth(moveMonth(data?.date.slice(0,7)||india().slice(0,7),-1)));$('#staffNextMonth').addEventListener('click',()=>selectStaffMonth(moveMonth(data?.date.slice(0,7)||india().slice(0,7),1)));$('#staffToday').addEventListener('click',()=>selectStaffDate(data?.today||india()));$('#staffCalendarGrid').addEventListener('click',e=>{const day=e.target.closest('[data-date]');if(day&&!day.disabled)selectStaffDate(day.dataset.date);});
function setCalendarWorking(working){if(!data||data.demo||busy||data.attendanceEnabled===false||(Object.hasOwn(data.workdays||{},data.date)&&isSchoolDay(data.date)===working))return;const date=data.date;if(!confirm(working?'Mark '+date+' as a working school day? Missing eligible staff will be marked Absent if the entry cutoff has passed, even with no staff Present.':'Mark '+date+' as a school holiday? Automatic absences for this date will be removed. Manual records and present attendance will stay.'))return;action(async()=>{status('Updating school calendar…');await request('/calendar','PUT',{date,working});await refresh();status(working?'Working day saved.':'School holiday saved.');});}
$('#staffMarkWorking').addEventListener('click',()=>setCalendarWorking(true));$('#staffMarkHoliday').addEventListener('click',()=>setCalendarWorking(false));
for(const id of ['staffAddForm','staffEnrollForm']){$('#'+id).addEventListener('input',syncControls);$('#'+id).addEventListener('change',syncControls);}
$('#staffAddPhoto').addEventListener('change',()=>preview('staffAddPhoto','staffAddPreview'));
$('#staffPhoto').addEventListener('change',()=>{capturedReference=null;preview('staffPhoto','staffEnrollPreview');syncControls();});
$('#staffEnrollPerson').addEventListener('change',()=>{stop();capturedReference=null;$('#staffPhoto').value='';$('#staffConsent').checked=false;preview('staffPhoto','staffEnrollPreview');syncControls();});
$('#staffScanPerson').addEventListener('change',()=>{stop();syncControls();});
$('#staffManualPerson').addEventListener('change',syncControls);
$('#staffManualForm').elements.status.addEventListener('change',syncControls);
$('#staffAttendanceSwitch').addEventListener('click',()=>{
 if(!data||data.demo||busy)return;const enabled=data.attendanceEnabled===false;
 action(async()=>{status(enabled?'Turning staff attendance ON…':'Turning staff attendance OFF…');const result=await request('/enabled','PUT',{enabled});if(!result.attendanceEnabled)stop();applyConfirmed(d=>{d.attendanceEnabled=result.attendanceEnabled;});status(result.attendanceEnabled?'Staff attendance ON.':'Staff attendance OFF. Automatic marking stopped.');reconcile();});
});
$('#staffRulesForm').addEventListener('input',()=>{rulesDirty=true;previewRules();});
function locationValues(){
 const f=$('#staffLocationForm').elements;
 const p={latitude:Number(f.latitude.value),longitude:Number(f.longitude.value),radius:Number(f.radius.value),verificationMode:f.verificationMode.value,maxAccuracy:f.verificationMode.value==='flexible'&&f.maxAccuracy.value!==''?Number(f.maxAccuracy.value):null};
 if(!f.latitude.value.trim()||!f.longitude.value.trim()||!Number.isFinite(p.latitude)||Math.abs(p.latitude)>90||!Number.isFinite(p.longitude)||Math.abs(p.longitude)>180)throw Error('Enter the exact latitude and longitude of the school.');
 if(p.latitude===p.longitude)throw Error('Latitude and longitude are identical. Paste both coordinates from the school map pin.');
 if(!Number.isInteger(p.radius)||p.radius<25||p.radius>500)throw Error('Set the campus radius between 25 and 500 metres.');
 if(p.maxAccuracy!==null&&(!Number.isInteger(p.maxAccuracy)||p.maxAccuracy<25||p.maxAccuracy>500))throw Error('Set a GPS accuracy limit between 25 and 500 metres.');
 return p;
}
function previewLocationAccuracy(){
 const f=$('#staffLocationForm').elements,r=Number(f.radius.value),flex=f.verificationMode.value==='flexible',limit=f.maxAccuracy.value===''?r:Number(f.maxAccuracy.value);
 $('#staffFlexibleAccuracyField').hidden=!flex;
 $('#staffLocationAccuracyHelp').textContent=Number.isInteger(r)&&r>=25&&r<=500?'Campus radius: '+r+' m. '+(flex?'Flexible: estimated GPS point must be inside the campus radius; reported accuracy must be '+limit+' m or better. Larger accuracy allowance may accept nearby off-site staff if GPS is inaccurate.':'Strict: staff GPS estimated area must fit fully within this radius.')+' For setting the school centre by GPS, accuracy must be '+Math.min(50,r/2)+' m or better. Choose a radius that covers the actual school grounds.':'Set the actual campus radius (25–500 m).';
}
function openLocationMap(p){
 const url=p?'https://www.google.com/maps/search/?api=1&query='+encodeURIComponent(p.latitude+','+p.longitude):'https://www.google.com/maps';
 if(/ResultForgeAndroid/i.test(navigator.userAgent))window.location.href=url;else window.open(url,'_blank','noopener,noreferrer');
}
$('#staffOpenLocationMap').addEventListener('click',()=>openLocationMap(null));
$('#staffPreviewLocation').addEventListener('click',()=>{try{openLocationMap(locationValues());}catch(e){const n=$('#staffLocationMessage');n.textContent=e.message;n.classList.add('error');}});
$('#staffLocationForm').addEventListener('input',e=>{if(e.target.id!=='staffLocationPair')locationDirty=true;previewLocationAccuracy();});
$('#staffApplyLocationPair').addEventListener('click',()=>{
 const n=$('#staffLocationMessage'),raw=$('#staffLocationPair').value.trim(),m=raw.match(/^\(?\s*([+-]?\d+(?:\.\d+)?)\s*[,;]\s*([+-]?\d+(?:\.\d+)?)\s*\)?$/);
 const lat=m?Number(m[1]):NaN,lon=m?Number(m[2]):NaN;
 if(!Number.isFinite(lat)||Math.abs(lat)>90||!Number.isFinite(lon)||Math.abs(lon)>180||lat===lon){n.textContent='Copy the two different numeric coordinates of the school map pin (latitude, longitude), not a short Maps link.';n.classList.add('error');return;}
 const f=$('#staffLocationForm').elements;f.latitude.value=String(lat);f.longitude.value=String(lon);locationDirty=true;n.textContent='Map coordinates filled. Check the pin on the map, then save school location.';n.classList.remove('error');
});
$('#staffLocationPair').addEventListener('keydown',e=>{if(e.key==='Enter'){e.preventDefault();$('#staffApplyLocationPair').click();}});
// Select a campus centre and radius directly on a map. The pin is
// a draft until the admin explicitly applies and saves the school location.

function closeCampusMap(){
 campusMapEpoch++;campusSearchSerial++;campusSearchBusy=false;cancelCampusLocate?.();cancelCampusLocate=null;
 $('#staffCampusSearchResults').replaceChildren();$('#staffCampusSearchResults').hidden=true;$('#staffCampusSearchStatus').textContent='';$('#staffCampusSearch').value='';
 if(campusMap)campusMap.remove();campusMap=null;campusPin=null;campusCircle=null;campusDot=null;
 $('#staffCampusMapPanel').hidden=true;
}
function campusMapMessage(value){$('#staffCampusMapStatus').textContent=value;}
function campusRadius(){return Number($('#staffCampusRadiusSlider').value);}
function updateCampusRadius(){
 $('#staffCampusRadiusOutput').textContent=campusRadius()+' m';
 campusCircle?.setRadius(campusRadius());
}
function setCampusPin(point){
 if(!campusMap)return;
 const p=point.wrap();campusPin={latitude:p.lat,longitude:p.lng};
 if(!campusCircle){
  campusCircle=L.circle(p,{radius:campusRadius(),color:'#2459d4',fillColor:'#2459d4',fillOpacity:.22,interactive:false}).addTo(campusMap);
  campusDot=L.circleMarker(p,{radius:8,color:'#fff',weight:3,fillColor:'#2459d4',fillOpacity:1,interactive:false}).addTo(campusMap);
 }else{campusCircle.setLatLng(p);campusDot.setLatLng(p);}
 campusMapMessage('Selected campus centre. Adjust the circle to cover the school, then select Use selected pin.');
 $('#staffCampusUsePin').disabled=false;
}
function loadCampusMap(){
 if(window.L)return Promise.resolve();
 if(!campusMapLoad)campusMapLoad=new Promise((resolve,reject)=>{
  const css=document.createElement('link');css.rel='stylesheet';css.href='/assets/leaflet-1.9.4.css';document.head.append(css);
  const js=document.createElement('script');js.src='/assets/leaflet-1.9.4.js';js.onload=resolve;js.onerror=()=>{js.remove();css.remove();campusMapLoad=null;reject(Error('Map could not load. Use GPS or the other location setup options.'));};document.head.append(js);
 });return campusMapLoad;
}
$('#staffCampusMapOpen').addEventListener('click',async()=>{
 if(campusMap){closeCampusMap();return;}
 const token=++campusMapEpoch;
 $('#staffCampusMapPanel').hidden=false;$('#staffCampusUsePin').disabled=true;campusMapMessage('Loading campus map…');
 try{
  await loadCampusMap();if(token!==campusMapEpoch||!isOpen()||pageMode!=='rules')return;
  let p=null;try{p=locationValues();}catch{}
  const f=$('#staffLocationForm').elements,r=Number(f.radius.value);
  $('#staffCampusRadiusSlider').value=Number.isInteger(r)&&r>=25&&r<=500?r:100;updateCampusRadius();
  campusMap=L.map($('#staffCampusMap'),{scrollWheelZoom:false,maxZoom:19}).setView(p?[p.latitude,p.longitude]:[22.9,79],p?17:5);
  const tiles=L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png',{maxZoom:19,attribution:'&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors'}).addTo(campusMap);
  tiles.on('tileerror',()=>{if(campusMap&&token===campusMapEpoch)campusMapMessage('Some map tiles could not load. Retry with internet or use the Google Maps coordinates fallback.');});
  campusMap.on('click',e=>setCampusPin(e.latlng));
  if(p)setCampusPin(L.latLng(p.latitude,p.longitude));else campusMapMessage('Use Find my area, then tap the actual school building. No GPS accuracy requirement just for browsing the map.');
  campusMap.invalidateSize();syncControls();
 }catch(e){campusMapMessage(e.message);}
});
$('#staffCampusMapClose').addEventListener('click',closeCampusMap);
function campusSearchMessage(value){$('#staffCampusSearchStatus').textContent=value;}
$('#staffCampusSearchGoogle').addEventListener('click',()=>{
 const q=$('#staffCampusSearch').value.trim();if(!q){campusSearchMessage('Type the school name or address first.');return;}
 const url='https://www.google.com/maps/search/?api=1&query='+encodeURIComponent(q);
 if(/ResultForgeAndroid/i.test(navigator.userAgent))window.location.href=url;else window.open(url,'_blank','noopener,noreferrer');
});
$('#staffCampusSearch').addEventListener('keydown',e=>{if(e.key==='Enter'){e.preventDefault();$('#staffCampusSearchBtn').click();}});
$('#staffCampusSearchBtn').addEventListener('click',async()=>{
 if(!campusMap||campusSearchBusy)return;
 const query=$('#staffCampusSearch').value.trim();if(query.length<3){campusSearchMessage('Enter at least 3 characters.');return;}
 // A copied coordinate pair works even when external place search is down.
 const pair=query.match(/^\(?\s*([+-]?\d+(?:\.\d+)?)\s*[,;]\s*([+-]?\d+(?:\.\d+)?)\s*\)?$/);
 if(pair){
  const lat=Number(pair[1]),lon=Number(pair[2]);
  if(Math.abs(lat)>90||Math.abs(lon)>180||lat===lon){campusSearchMessage('Enter valid, different latitude and longitude values.');return;}
  $('#staffCampusSearchResults').replaceChildren();$('#staffCampusSearchResults').hidden=true;
  campusMap.setView([lat,lon],18);setCampusPin(L.latLng(lat,lon));campusSearchMessage('Coordinates located. Verify the school pin, then Use selected pin.');return;
 }
 const token=campusMapEpoch,serial=++campusSearchSerial,results=$('#staffCampusSearchResults');
 campusSearchBusy=true;syncControls();results.replaceChildren();results.hidden=true;campusSearchMessage('Searching public map places…');
 try{
  const response=await request('/location-search','POST',{query});
  if(token!==campusMapEpoch||serial!==campusSearchSerial||!campusMap)return;
  const places=Array.isArray(response.results)?response.results:[];
  if(!places.length){campusSearchMessage('No matching places. Try the village or city, or Search in Google Maps and paste the school coordinates here.');return;}
  results.hidden=false;
  for(const place of places){
   const b=document.createElement('button');b.type='button';b.className='btn-secondary';
   b.style.cssText='white-space:normal;text-align:left;width:100%;';
   const name=document.createElement('strong');name.textContent=place.title;
   const address=document.createElement('small');address.textContent=place.address||'Check the exact place on the map';
   b.append(name,address);results.append(b);
   b.onclick=()=>{
    if(!campusMap||token!==campusMapEpoch)return;
    const lat=Number(place.latitude),lon=Number(place.longitude);
    if(!Number.isFinite(lat)||Math.abs(lat)>90||!Number.isFinite(lon)||Math.abs(lon)>180)return;
    campusMap.setView([lat,lon],place.precise?18:15);
    if(place.precise){setCampusPin(L.latLng(lat,lon));campusSearchMessage('Map opened at '+place.title+'. Verify the pin is on the school grounds before saving.');}
    else{
     campusCircle?.remove();campusDot?.remove();campusCircle=campusDot=campusPin=null;$('#staffCampusUsePin').disabled=true;
     campusSearchMessage('Map centred near '+place.title+'. Tap the exact school building to place the pin.');
    }
    results.hidden=true;
   };
  }
  campusSearchMessage(places[0]?.source==='saved-school'?'Your saved school pin is available. Select it and verify the actual campus.':'Select a matching place, then check the exact school pin. Map results: OpenStreetMap via Photon.');
 }catch(e){if(token===campusMapEpoch&&serial===campusSearchSerial)campusSearchMessage(e.message||'Search unavailable. Use Google Maps or locate the pin manually.');}
 finally{if(token===campusMapEpoch&&serial===campusSearchSerial){campusSearchBusy=false;syncControls();}}
});

$('#staffCampusRadiusSlider').addEventListener('input',updateCampusRadius);
$('#staffCampusUsePin').addEventListener('click',()=>{
 if(!campusPin||!campusMap)return;
 const f=$('#staffLocationForm').elements;f.latitude.value=campusPin.latitude.toFixed(7);f.longitude.value=campusPin.longitude.toFixed(7);f.radius.value=String(campusRadius());locationDirty=true;previewLocationAccuracy();closeCampusMap();
 const n=$('#staffLocationMessage');n.textContent='Map pin and radius filled. Save school location to apply.';n.classList.remove('error');
});
$('#staffCampusLocate').addEventListener('click',()=>{
 if(!campusMap||cancelCampusLocate)return;
 const geo=window.RFAndroidLocation?.available()?window.RFAndroidLocation:navigator.geolocation;
 if(!geo){campusMapMessage('Location unavailable. Pan the map or use the other location options.');return;}
 let watch=null,finished=false;const token=campusMapEpoch;
 const end=()=>{if(finished)return;finished=true;clearTimeout(timer);if(watch!==null)geo.clearWatch(watch);cancelCampusLocate=null;};
 const timer=setTimeout(()=>{end();if(token===campusMapEpoch)campusMapMessage('Could not find your area. Pan or zoom manually, or use Google Maps coordinates.');},15000);
 cancelCampusLocate=end;campusMapMessage('Finding your approximate area for the map only…');
 try{
  watch=geo.watchPosition(p=>{
   if(finished||token!==campusMapEpoch||!campusMap)return;
   const {latitude,longitude,accuracy}=p.coords||{};
   if(!Number.isFinite(latitude)||!Number.isFinite(longitude)||!Number.isFinite(accuracy)||accuracy<=0)return;
   end();campusMap.setView([latitude,longitude],accuracy>1000?13:17);
   campusMapMessage('Map centred near your device. Tap the actual school building to select it; approximate GPS is not saved.');
  },e=>{if(e.code===1){end();campusMapMessage('Allow location, or pan the map manually.');}},{enableHighAccuracy:true,maximumAge:0,timeout:10000});
  if(finished&&watch!==null)geo.clearWatch(watch);
 }catch{end();campusMapMessage('Device location not available. Pan the map manually.');}
});
window.addEventListener('pagehide',closeCampusMap);
// Capture a single accurate point. A cold GPS fix can initially be coarse;
// wait for a better reading, then stop immediately. Never save automatically.
function captureSchoolLocation(){
 return new Promise((resolve,reject)=>{
  const geo=window.RFAndroidLocation?.available()?window.RFAndroidLocation:navigator.geolocation;
  if(!window.isSecureContext||!geo){reject(Error('Location requires HTTPS and a supported browser. Open your school portal in Chrome or enter verified map coordinates.'));return;}
  let watch=null,finished=false,best=Infinity,lastError=0;
  const radius=Number($('#staffLocationForm').elements.radius.value);const limit=Number.isInteger(radius)&&radius>=25&&radius<=500?Math.min(50,radius/2):50;
  const finish=(error,position)=>{
   if(finished)return;finished=true;clearTimeout(deadline);
   if(watch!==null)geo.clearWatch(watch);
   cancelSchoolLocation=null;
   if(error)reject(Error(error));else resolve(position);
  };
  const deadline=setTimeout(()=>finish(best<Infinity?'GPS accuracy is '+Math.ceil(best)+' m; '+limit+' m or better is required. Open Google Maps and paste the exact school pin coordinates, or retry outdoors with precise location and Google Location Accuracy on.':lastError===2?'GPS could not find your position. Turn on device Location and Google Location Accuracy, then retry. You can also enter verified map coordinates.':'GPS timed out. Turn on precise location, move outdoors and retry, or enter verified map coordinates.'),45000);
  cancelSchoolLocation=()=>finish('Location capture cancelled.');
  try{
   watch=geo.watchPosition(p=>{
    if(finished)return;
    const {latitude,longitude,accuracy}=p.coords;
    if(!Number.isFinite(latitude)||Math.abs(latitude)>90||!Number.isFinite(longitude)||Math.abs(longitude)>180||latitude===longitude||!Number.isFinite(accuracy)||accuracy<=0||!Number.isFinite(p.timestamp)||p.timestamp<Date.now()-60000||p.timestamp>Date.now()+10000)return;
    best=Math.min(best,accuracy);
    if(accuracy<=limit){finish(null,p);return;}
    status('GPS found your position ('+Math.round(accuracy)+' m accuracy). Waiting for a more precise school location…');
   },e=>{
    if(finished)return;
    lastError=e.code;
    if(e.code===1){finish(e.message||'Location permission denied. In Android Settings allow Precise location for Chrome or the updated school app; in Chrome site settings allow Location. Then retry.');return;}
    status(e.code===2?'GPS position unavailable. Keep device Location on; waiting for another reading…':'GPS is taking longer than usual. Waiting for a precise reading…');
   },{enableHighAccuracy:true,maximumAge:0,timeout:12000});
   if(finished&&watch!==null)geo.clearWatch(watch);
  }catch(e){finish('Location could not start. Check device and website Location permission, or enter verified map coordinates.');}
 });
}
window.addEventListener('pagehide',()=>cancelSchoolLocation?.());
$('#staffUseLocation').addEventListener('click',()=>action(async()=>{
 const token=epoch;
 status('Finding your current school location… Allow precise location when asked.');
 const p=await captureSchoolLocation();
 if(token!==epoch||!isOpen())return;
 const f=$('#staffLocationForm').elements;f.latitude.value=p.coords.latitude.toFixed(7);f.longitude.value=p.coords.longitude.toFixed(7);$('#staffLocationPair').value='';locationDirty=true;
 status('Location captured (accuracy '+Math.round(p.coords.accuracy)+' m). GPS stopped. Check the coordinates and save school location.');
},$('#staffLocationMessage')));
// Returning from Android settings retries only the previously requested
// admin location capture, never starts background tracking.
window.addEventListener('rf-native-location-settings-return',()=>{
 if(isOpen()&&pageMode==='rules'&&!$('#staffUseLocation').disabled)$('#staffUseLocation').click();
});
$('#staffLocationForm').addEventListener('submit',e=>{e.preventDefault();let body;try{body=locationValues();}catch(error){const n=$('#staffLocationMessage');n.textContent=error.message;n.classList.add('error');return;}if(!confirm('Save this verified school map pin?\nLatitude: '+body.latitude+'\nLongitude: '+body.longitude+'\nApproved radius: '+body.radius+' m\nGPS mode: '+(body.verificationMode==='flexible'?'Flexible — estimated point inside radius, GPS accuracy limit '+(body.maxAccuracy??body.radius)+' m; nearby off-site staff may be accepted if GPS is inaccurate.':'Strict — full estimated area inside radius.')))return;action(async()=>{const result=await request('/location','PUT',body);locationDirty=false;$('#staffLocationPair').value='';applyConfirmed(d=>{d.schoolLocation=result.schoolLocation;});status('School attendance location saved.');},$('#staffLocationMessage'));});

$('#staffRulesForm').addEventListener('submit',e=>{e.preventDefault();const f=Object.fromEntries(new FormData(e.currentTarget));action(async()=>{status('Saving school attendance rules…');const saved=await request('/schedule','PUT',f);rulesDirty=false;await refresh();status('Attendance rules saved. Effective '+saved.effectiveFrom+'.');},$('#staffRulesMessage'));});

$('#staffAddForm').addEventListener('submit',e=>{e.preventDefault();const form=e.currentTarget;action(async()=>{const token=epoch,f=new FormData(form),name=String(f.get('name')||'').trim(),code=String(f.get('code')||'').trim(),role=String(f.get('role')||'').trim(),secondaryRole=String(f.get('secondaryRole')||'').trim(),directoryCategory=String(f.get('directoryCategory')||''),recordModules=f.getAll('recordModules');if(!name||!/^[A-Za-z0-9_-]{1,30}$/.test(code))throw Error('Enter the staff name and valid staff ID.');const file=$('#staffAddPhoto').files[0],optionalPhoto=['driver','peon'].includes(role.toLowerCase());const face=optionalPhoto&&!file?{}:await photoPayload(file,$('#staffAddConsent').checked);if(token!==epoch||!isOpen())return;status(file?'Saving staff details and verified photo together…':'Saving staff details…');const saved=await request('/staff','POST',{name,code,role,secondaryRole,directoryCategory,recordModules,...face});if(!saved.id||saved.enrolled!==!!file)throw Error('Staff save was not confirmed. Refresh and check the register.');form.reset();preview('staffAddPhoto','staffAddPreview');if(isOpen()){applyConfirmed(d=>{d.staff=d.staff.filter(p=>p.id!==saved.id);d.staff.push({id:saved.id,name,staff_code:code.toUpperCase(),role:saved.role??role,secondary_role:saved.secondary_role||'',directory_category:saved.directory_category||'',record_modules:saved.record_modules||[],archived:false,enrolled:saved.enrolled,attendance_count:0,roll_number:saved.roll_number,portal_enabled:saved.portal_enabled,initial_available:saved.initial_available});});if(saved.enrolled)$('#staffScanPerson').value=saved.id;status(saved.enrolled?'Staff and photo saved. Ready for camera attendance.':'Staff saved without a photo. Use manual attendance or enroll a photo later.');reconcile();}},$('#staffAddMessage'));});
$('#staffEnrollForm').addEventListener('submit',e=>{e.preventDefault();action(async()=>{const id=$('#staffEnrollPerson').value;if(!id||!data?.staff.some(p=>p.id===id&&!p.archived))throw Error('Select an existing active staff member.');const token=epoch,face=await photoPayload(capturedReference||$('#staffPhoto').files[0],$('#staffConsent').checked);if(token!==epoch||!isOpen())return;await request('/staff/'+encodeURIComponent(id)+'/face','PUT',face);capturedReference=null;$('#staffPhoto').value='';$('#staffConsent').checked=false;preview('staffPhoto','staffEnrollPreview');applyConfirmed(d=>{const p=d.staff.find(x=>x.id===id);if(p)p.enrolled=true;});status('Replacement face photo saved securely.');reconcile();},$('#staffEnrollMessage'));});
async function acquireCamera(){if(!navigator.mediaDevices?.getUserMedia)throw Error('Camera requires HTTPS and a supported browser.');try{return await navigator.mediaDevices.getUserMedia({video:{facingMode:'user',width:{ideal:1280},height:{ideal:720}},audio:false});}catch(e){throw Error(e.name==='NotAllowedError'?'Camera permission was denied. Allow camera access in your browser and retry.':e.name==='NotFoundError'?'No camera was found. Connect a webcam or use manual attendance.':'Camera could not start. Close other camera apps and retry.');}}
async function nextFrame(video,token){await new Promise(r=>setTimeout(r,350));if(token!==epoch||!isOpen())throw Error('Camera was stopped.');if(video.readyState<2||!video.videoWidth)throw Error('Camera is still loading. Wait a moment and retry.');return canvasFrom(video,video.videoWidth,video.videoHeight,960);}
$('#staffRefStart').addEventListener('click',()=>action(async()=>{if(!$('#staffEnrollPerson').value||!$('#staffConsent').checked)throw Error('Select the staff member and confirm their consent first.');stop();const token=epoch,s=await acquireCamera();if(token!==epoch||!isOpen()){s.getTracks().forEach(t=>t.stop());return;}referenceStream=s;const v=$('#staffReferenceCamera');v.hidden=false;v.srcObject=s;$('#staffRefStop').hidden=false;try{await v.play();await getEngine();if(token===epoch)status('Look straight ahead in good light, then capture the reference photo.');}catch(e){stop();throw e;}},$('#staffEnrollMessage')));
$('#staffRefStop').addEventListener('click',()=>{stop();syncControls();$('#staffEnrollMessage').textContent='Camera stopped.';});
$('#staffRefCapture').addEventListener('click',()=>action(async()=>{const token=epoch,v=$('#staffReferenceCamera');if(!referenceStream)throw Error('Start the reference camera first.');const sample=await nextFrame(v,token);await scanInput(sample,false);if(token!==epoch)return;const canvas=canvasFrom(sample,sample.width,sample.height);const blob=await new Promise((resolve,reject)=>canvas.toBlob(b=>b?resolve(b):reject(Error('Could not capture the photo.')),'image/jpeg',0.9));if(token!==epoch)return;capturedReference=new File([blob],'staff-camera-reference.jpg',{type:'image/jpeg'});$('#staffPhoto').value='';preview('staffPhoto','staffEnrollPreview',capturedReference);stop();status('Photo captured. Save replacement photo to update the reference.');},$('#staffEnrollMessage')));
$('#staffStartCamera').addEventListener('click',()=>action(async()=>{if(!punchState().entry&&!punchState().departure)throw Error('Select a staff member with an available Entry or Departure.');stop();const token=epoch,newStream=await acquireCamera();if(token!==epoch||!isOpen()){newStream.getTracks().forEach(t=>t.stop());return;}stream=newStream;const video=$('#staffCamera');video.hidden=false;video.srcObject=stream;try{await video.play();await getEngine();if(token===epoch){status('Camera ready. Move close, look straight ahead.');}}catch(e){stop();throw e}},$('#staffScanMessage')));
$('#staffStopCamera').addEventListener('click',()=>{stop();syncControls();status('Camera stopped.');$('#staffScanMessage').textContent='Camera stopped.';});
function performScan(phase){return action(async()=>{const id=$('#staffScanPerson').value,video=$('#staffCamera'),token=epoch;if(!punchState()[phase])throw Error('This attendance action is not available.');if(!stream||!id)throw Error('Select staff and start camera.');try{const frames=[];let lastError;for(let attempt=0;attempt<3&&frames.length<2;attempt++){if(token!==epoch)return;try{const face=await scanInput(await nextFrame(video,token),true);if(token!==epoch)return;frames.push({embedding:face.embedding,real:face.real,live:face.live});status('Live face check '+frames.length+' of 2 complete…');}catch(e){lastError=e;if(token!==epoch)return;}}if(frames.length<2)throw lastError||Error('Could not get two clear live frames. Try again.');const result=await request('/scan','POST',{staffId:id,frames,model,phase});stop();applyRecord(result);status(result.already?(phase==='entry'?'Entry':'Departure')+' was already marked today.':(phase==='entry'?'Entry marked Present at '+time(result.recordedAt)+'.':'Departure marked at '+time(result.recordedAt)+' · '+result.record.day_result+'.'));}catch(e){if(token===epoch)stop();if(e.status===422&&isOpen())alert('Face does not match. Please try again.');throw e}},$('#staffScanMessage'));}
$('#staffScan').addEventListener('click',()=>performScan('entry'));$('#staffScanDeparture').addEventListener('click',()=>performScan('departure'));
const inputTime=v=>v?new Intl.DateTimeFormat('en-GB',{timeZone:'Asia/Kolkata',hour:'2-digit',minute:'2-digit',hourCycle:'h23'}).format(new Date(v)):'';
function closeTimeEdit(){timeEdit=null;const f=$('#staffEditTimeForm');f.hidden=true;f.reset();$('#staffEditTimeMessage').textContent='';}
$('#staffEditTimeCancel').addEventListener('click',closeTimeEdit);
$('#staffList').addEventListener('click',e=>{
 const b=e.target.closest('[data-edit-time]');if(!b||busy||!data||data.demo)return;
 const p=data.staff.find(x=>x.id===b.dataset.editTime),date=data.date;if(!p||date!==$('#staffDate').value)return;
 const r=data.records.find(x=>x.staff_id===p.id&&x.attendance_date===date);if(p.archived&&!r)return;
 const f=$('#staffEditTimeForm');f.reset();const entry=inputTime(r?.entry_at),departure=inputTime(r?.departure_at);
 timeEdit={id:p.id,date,entry,departure,recorded:r?.recorded_at||null,status:r?.status||null};
 f.elements.entryTime.value=entry;f.elements.departureTime.value=departure;
 $('#staffEditTimePerson').textContent=p.name+' · '+p.staff_code+' · '+date;
 $('#staffEditTimeHint').textContent=(r?.status==='Present'?'Saving recalculates Full Day / Half Day using this date’s rules.':'Saving records this staff member as Present and recalculates attendance.')+' A blank departure keeps any recorded departure; edits are logged as manual corrections.';
 $('#staffEditTimeMessage').textContent='';f.hidden=false;syncControls();f.scrollIntoView({block:'center'});f.elements.entryTime.focus({preventScroll:true});
});
$('#staffEditTimeForm').addEventListener('submit',e=>{
 e.preventDefault();const f=e.currentTarget,original=timeEdit;if(!original||!data||data.demo||busy)return;
 const entry=f.elements.entryTime.value,departure=f.elements.departureTime.value,note=f.elements.note.value.trim();
 const showError=message=>{const el=$('#staffEditTimeMessage');el.textContent=message;el.classList.add('error');};
 if(!entry||!note){showError('Enter an entry time and reason.');return;}
 if(data.date!==original.date||$('#staffDate').value!==original.date){closeTimeEdit();return;}
 const current=data.records.find(x=>x.staff_id===original.id&&x.attendance_date===original.date);
 if((current?.recorded_at||null)!==original.recorded||inputTime(current?.entry_at)!==original.entry||inputTime(current?.departure_at)!==original.departure){showError('Attendance changed. Cancel and open Edit Time again.');return;}
 if(original.departure&&!departure){showError('Enter a corrected departure time, or keep the existing time.');return;}
 if(departure&&departure<entry){showError('Departure cannot be before entry.');return;}
 if(entry===original.entry&&departure===original.departure&&original.status==='Present'){showError('Change at least one time before saving.');return;}
 action(async()=>{status('Saving corrected attendance times…');const result=await request('/manual','PUT',{staffId:original.id,date:original.date,status:'Present',note,entryTime:entry===original.entry?'':entry,departureTime:departure===original.departure?'':departure});if(timeEdit===original)closeTimeEdit();applyRecord(result);status('Attendance time updated. '+result.record.day_result+'.');},$('#staffEditTimeMessage'));
});
$('#staffManualForm').addEventListener('submit',e=>{e.preventDefault();const form=e.currentTarget,f=new FormData(form);action(async()=>{status('Saving attendance…');const result=await request('/manual','PUT',{staffId:f.get('staffId'),date:f.get('date'),status:f.get('status'),note:f.get('note'),entryTime:f.get('entryTime')||'',departureTime:f.get('departureTime')||''});$('#staffManualReason').value='';form.elements.entryTime.value='';form.elements.departureTime.value='';applyRecord(result);status('Manual attendance saved.');});});
$('#staffDirectoryTabs').addEventListener('click',e=>{const b=e.target.closest('[data-directory-category]');if(!b||!data||busy)return;directoryFilter=b.dataset.directoryCategory;render();});
$('#staffCategoryCreateOpen').addEventListener('click',()=>{if(busy||!data||data.demo)return;const f=$('#staffCategoryCreateForm');f.hidden=!f.hidden;if(!f.hidden)f.elements.label.focus();});
$('#staffCategoryCreateCancel').addEventListener('click',()=>{$('#staffCategoryCreateForm').hidden=true;$('#staffCategoryCreateForm').reset();$('#staffCategoryCreateMessage').textContent='';});
$('#staffCategoryCreateForm').addEventListener('submit',e=>{e.preventDefault();const f=e.currentTarget;action(async()=>{const saved=await request('/directory-categories','POST',{label:f.elements.label.value});directoryFilter=saved.category_key;applyConfirmed(d=>{d.directoryCategories=[...(d.directoryCategories||[]),saved];});$('#staffAddForm').elements.directoryCategory.value=saved.category_key;f.reset();f.hidden=true;status('Staff category created.');reconcile();},$('#staffCategoryCreateMessage'));});
$('#staffDirectoryEditCancel').addEventListener('click',closeDirectoryEdit);
$('#staffDirectoryEditForm').addEventListener('submit',e=>{e.preventDefault();const f=e.currentTarget,id=directoryEditId;if(!id)return;action(async()=>{const saved=await request('/staff/'+encodeURIComponent(id)+'/directory-profile','PUT',{secondaryRole:f.elements.secondaryRole.value,directoryCategory:f.elements.directoryCategory.value,recordModules:new FormData(f).getAll('recordModules')});applyConfirmed(d=>{const p=d.staff.find(p=>p.id===id);if(p)Object.assign(p,saved);});closeDirectoryEdit();status('Staff directory details saved.');reconcile();},$('#staffDirectoryEditMessage'));});
$('#staffDirectory').addEventListener('click',e=>{const b=e.target.closest('button');if(!b||busy)return;if(b.dataset.directoryEdit){openDirectoryEdit(b.dataset.directoryEdit);return;}if(b.dataset.replace){openReplaceForm(b.dataset.replace);return;}const deletion=b.dataset.delete,id=deletion||b.dataset.revoke||b.dataset.archive,p=data?.staff.find(x=>x.id===id);if(!p)return;
 if(deletion){const count=p.attendance_count;if(!Number.isInteger(count)){status('Refresh the staff register before deleting.',true);return;}const code=prompt(`Permanently delete ${p.name} (${p.staff_code})?\nThis removes the staff profile, enrolled photo and all ${count} attendance record(s) from this school database. Archive instead to retain attendance history. This cannot be undone in the register.\n\nType staff ID ${p.staff_code} to confirm:`);if(code===null)return;if(code.trim().toUpperCase()!==p.staff_code){status('Deletion cancelled: staff ID did not match.',true);return;}action(async()=>{stop();b.disabled=true;b.textContent='Deleting…';status('Deleting staff…');try{const result=await request('/staff/'+encodeURIComponent(id),'DELETE',{confirmCode:code,expectedRecordCount:count});const wasEditing=$('#staffEnrollPerson').value===id;applyConfirmed(d=>{d.staff=d.staff.filter(x=>x.id!==id);d.records=d.records.filter(x=>x.staff_id!==id);d.todayRecords=(d.todayRecords||[]).filter(x=>x.staff_id!==id);});if(wasEditing)openAddForm(false);status('Staff deleted. '+result.removedAttendance+' attendance record(s) removed.');reconcile();}finally{if(b.isConnected){b.disabled=false;b.textContent='Delete';}}});return;}
 const archive=!!b.dataset.archive;if(!confirm(archive?'Archive staff and permanently remove their enrolled face? Attendance history is retained.':'Remove this staff member’s enrolled face and photo? Attendance history stays.'))return;action(async()=>{stop();const label=b.textContent;b.disabled=true;b.textContent=archive?'Archiving…':'Removing…';status(archive?'Archiving staff…':'Removing face enrollment…');try{await request('/staff/'+encodeURIComponent(id)+(archive?'':'/face'),archive?'PATCH':'DELETE',archive?{archived:true}:undefined);applyConfirmed(d=>{const p=d.staff.find(x=>x.id===id);if(p){p.enrolled=false;if(archive)p.archived=true;}});status(archive?'Staff archived.':'Face enrollment removed.');reconcile();}finally{if(b.isConnected){b.disabled=false;b.textContent=label;}}});});
$('#staffExport').addEventListener('click',()=>{if(!data)return;const byId=new Map(data.staff.map(p=>[p.id,p]));const csv=v=>'"'+String(v??'').replace(/^[=+\-@\t\r]/,"'$&").replace(/"/g,'""')+'"';const rows=[['Date','Staff ID','Name','Status','Entry (IST)','Departure (IST)','Late arrival','Entry method','Departure method','Reason'],...visibleRecords().map(r=>[r.attendance_date,byId.get(r.staff_id)?.staff_code,byId.get(r.staff_id)?.name,resultLabel(r),entryLabel(r),time(r.departure_at),r.late?'Yes':'No',r.method,r.departure_method||'',r.note])];const url=URL.createObjectURL(new Blob(['\ufeff'+rows.map(r=>r.map(csv).join(',')).join('\r\n')],{type:'text/csv;charset=utf-8'})),a=document.createElement('a');a.href=url;a.download='staff-attendance-'+attendanceCategory+'-'+data.date.slice(0,7)+'.csv';a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);});
window.addEventListener('pagehide',()=>{clearTimeout(cutoffTimer);stop();});document.addEventListener('visibilitychange',()=>{if(document.hidden&&(stream||referenceStream))stop();});document.getElementById('logoutBtn').addEventListener('click',stop);
})();
