(() => {
'use strict';
const $ = id => document.getElementById(id);
const esc = value => String(value == null || value === '' ? '—' : value).replace(/[&<>"']/g, ch => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[ch]));
const labels = {report:'Daily Reports & Entry',fee:'Fees & Payments',student:'Student Records',result:'Exam Results',admit:'Admit Cards',import:'Data Imports',other:'Other Changes'};
const icons = {report:'ph-book-open',fee:'ph-wallet',student:'ph-student',result:'ph-chart-line-up',admit:'ph-identification-card',import:'ph-arrows-left-right',other:'ph-activity'};
const fieldLabels = {
 studentName:'Student name',fatherName:'Father name',motherName:'Mother name',classSection:'Class',dob:'Date of birth',
 address:'Address',subjects:'Subjects',opening_balance:'Opening balance',amount:'Amount',payment_date:'Payment date',
 payment_time:'Payment time',payment_mode:'Payment method',transaction_id:'Transaction ID',remarks:'Remarks',
 academic_year:'Academic year',month:'Month',email:'Email address',school_name:'School name',school_address:'School address',
 phone:'Phone number',logo_settings:'Logo settings',has_logo:'School logo',has_watermark:'Watermark',has_principal_signature:'Principal signature'
};
let events=[], totalEvents=0, level='categories', category='', studentKey='', searchText='', loading=false, clearing=false;
let seen={};
const account=()=>sessionStorage.getItem('currentUser')||'default';
const seenKey=()=> 'resultForgeAuditSeen_'+account();
const loadSeen=()=>{try{seen=JSON.parse(localStorage.getItem(seenKey())||'{}')||{};}catch(_){seen={};}};
const saveSeen=()=>{seen.page=maxId(events);try{localStorage.setItem(seenKey(),JSON.stringify(seen));}catch(_){}};
const maxId=list=>list.reduce((m,e)=>Math.max(m,Number(e.id)||0),0);
const unread=list=>maxId(list)>Number(seen.page||0);
const actionLabel=e=>({added:'Added',created:'Created',edited:'Updated',deleted:'Deleted',archived:'Archived',restored:'Restored',updated:'Updated',imported:'Imported',exported:'Exported',reset:'Reset',changed:'Changed'}[String(e.action||'').toLowerCase()]||'Updated');
const displayCategory=c=>c==='settings'?'other':c;
const categoryLabel=c=>labels[displayCategory(c)]||'Other Changes';
const formatTime=v=>{const d=new Date(v);return isNaN(d)?'Date not available':d.toLocaleString(undefined,{dateStyle:'medium',timeStyle:'short'});};
const humanKey=k=>fieldLabels[k]||String(k).replace(/([A-Z])/g,' $1').replace(/[_-]/g,' ').replace(/^./,s=>s.toUpperCase());
const prettyValue=(v)=>{
 if(v==null||v==='')return '—';
 if(typeof v==='boolean')return v?'Yes':'No';
 if(Array.isArray(v))return v.length?v.map(prettyValue).join(', '):'None';
 if(typeof v==='object')return Object.entries(v).map(([k,val])=>humanKey(k)+': '+prettyValue(val)).join(' · ');
 const s=String(v);
 if(s.length>500)return s.slice(0,500)+'…';
 return s;
};
const parseData=v=>{if(v==null)return {};try{return typeof v==='string'?JSON.parse(v):v;}catch(_){return {};}};
const ignoredKeys=new Set(['version','id','user_email','student_id','created_at','updated_at','password_hash','voucher_data','resultData','student_snapshot','request_key','archive_key','archive_id']);
function changes(e){
 const before=parseData(e.before_data), after=parseData(e.after_data);
 const keys=[...new Set([...Object.keys(before||{}),...Object.keys(after||{})])].filter(k=>!ignoredKeys.has(k)&&!/^has_/.test(k) ? true : /^has_/.test(k));
 const rows=[];
 for(const k of keys){
  const a=before?.[k], b=after?.[k];
  if(JSON.stringify(a)===JSON.stringify(b))continue;
  if(e.category==='report' && k==='direction'){
   const label=d=>d==='in'?'You Got':d==='out'?'You Gave':'—';
   rows.push('<div class="audit-change"><span>Direction</span><div><del>'+label(a)+'</del><b>→</b><strong>'+label(b)+'</strong></div></div>');
   continue;
  }
  rows.push('<div class="audit-change"><span>'+esc(humanKey(k))+'</span><div><del>'+esc(prettyValue(a))+'</del><b>→</b><strong>'+esc(prettyValue(b))+'</strong></div></div>');
 }
 if(!rows.length){
  const fallback=e.category==='fee'?'Fee record was '+(e.action==='deleted'?'removed':e.action==='added'||e.action==='created'?'added':'updated')+'.':e.category==='student'?'Student record was '+(e.action==='deleted'?'deleted':e.action==='added'?'added':'updated')+'.':'This change was saved successfully.';
  return '<p class="audit-no-diff">'+esc(fallback)+'</p>';
 }
 return '<div class="audit-changes">'+rows.join('')+'</div>';
}
const friendlyTitle=e=>{
 const n=e.student_name?' for '+e.student_name:'';
 const a=String(e.action||'').toLowerCase();
 if(e.entity_type==='payment')return (a==='deleted'?'Payment deleted':a==='added'?'Fee payment received':'Fee payment updated')+n;
 if(e.entity_type==='opening_balance')return 'Opening balance '+(a==='deleted'?'removed':a==='created'?'added':'updated')+n;
 if(e.entity_type==='monthly_discount')return 'Monthly fee discount '+(a==='deleted'?'removed':'updated')+n;
 if(e.entity_type==='student')return 'Student '+(a==='deleted'?'removed':a==='added'?'added':'details updated')+n;
 if(e.category==='result')return 'Exam result updated'+n;
 if(e.category==='admit')return 'Admit card information updated'+n;
 if(e.category==='import')return 'School data imported';
 if(e.category==='settings')return 'School settings updated';
 return e.summary||'School record updated';
};
const folder=(title,sub,icon,key,list,attrs='')=>'<button type="button" class="option-card audit-folder '+(unread(list)?'audit-unread':'')+'" '+attrs+'><div class="audit-folder-top"><span class="audit-folder-icon"><i class="ph '+icon+'"></i></span><span class="fee-badge">'+list.length+'</span></div><strong class="fee-folder-title">'+esc(title)+'</strong>'+(unread(list)?'<span class="fee-payment-new-badge">NEW</span>':'')+'<span class="fee-folder-meta">'+esc(sub)+'</span></button>';
async function api(){
 const token=sessionStorage.getItem('authToken');if(!token)throw Error('Please log in again to view this page.');
 const all=[];let offset=0,total=0;
 do{
  const r=await fetch('/api/audit-events?hideSettings=1&limit=1000&offset='+offset,{headers:{Authorization:'Bearer '+token}});
  const d=await r.json().catch(()=>({}));if(!r.ok)throw Error(d.error||'Could not load activity.');
  const batch=Array.isArray(d.events)?d.events:[];all.push(...batch);total=Number(d.total)||0;offset+=batch.length;
  if(!batch.length)break;
 }while(offset<total);
 events=all.filter(e=>String(e.category||'').toLowerCase()!=='settings');totalEvents=events.length;
}
const studentGroupKey=e=>String(e.student_id||'')+'|'+String(e.student_name||'Unknown student')+'|'+String(e.class_section||'Class not recorded');
function feeStudentGroups(){const groups=new Map();events.filter(e=>e.category==='fee').forEach(e=>{const key=studentGroupKey(e);if(!groups.has(key))groups.set(key,{key,name:e.student_name||'Student name unavailable',className:e.class_section||'Class not recorded',events:[]});groups.get(key).events.push(e);});return [...groups.values()].sort((a,b)=>a.name.localeCompare(b.name));}
function eventCard(e){
 return '<article class="audit-event"><div class="audit-event-line"><span class="audit-action">'+esc(actionLabel(e))+' · '+esc(categoryLabel(e.category))+'</span><time class="audit-time">'+esc(formatTime(e.created_at))+'</time></div><h3>'+esc(friendlyTitle(e))+'</h3><p class="audit-meta">'+(e.student_name?'Student: '+esc(e.student_name)+' · ':'')+(e.class_section?'Class: '+esc(e.class_section)+' · ':'')+'Updated by: '+esc(e.actor_email||'School account')+'</p>'+changes(e)+'</article>';
}
function render(){
 const root=$('activityHistoryView');if(!root)return;
 const isEvents=level==='events';
 const isStudentList=level==='students';
 const selected=events.filter(e=>(!category||displayCategory(e.category)===category)&&(!searchText||[e.summary,e.student_name,e.class_section,e.actor_email,e.entity_type,e.entity_id,e.action].join(' ').toLowerCase().includes(searchText)));
 const studentEvents=events.filter(e=>e.category==='fee'&&studentGroupKey(e)===studentKey);
 const head='<div class="audit-head"><div><div class="audit-kicker">SCHOOL RECORD</div><h2 style="margin:4px 0 5px;">History &amp; Activity</h2><p style="margin:0;color:var(--text-muted);">See what was changed, when it happened and which school account made the change.</p></div><div class="audit-refresh-wrap"><span id="auditLastUpdated">Activity history</span><button class="btn-secondary" id="auditRefresh" '+(loading||clearing?'disabled':'')+'><i class="ph ph-arrows-clockwise"></i> Refresh</button>'+ (account()!=='demo@school.com'?'<button class="btn-secondary" id="auditClearHistory" style="color:#dc2626;border-color:#dc2626;" '+(loading||clearing?'disabled':'')+'><i class="ph ph-trash"></i> Clear all history</button>':'')+'</div></div>';
 let body='';
 if(isStudentList){
  const groups=feeStudentGroups();
  body='<div class="audit-breadcrumb"><button class="btn-secondary" id="auditBack">← Back</button><strong>Fees &amp; Payments · Students</strong><span>'+groups.length+' students</span></div><div class="audit-grid">'+(groups.map(g=>folder(g.name,'Class: '+g.className+' · '+g.events.length+' fee changes','ph-student',g.key,g.events,'data-student="'+esc(g.key)+'"')).join('')||'<p class="audit-empty">No student-wise fee activity found.</p>')+'</div>';
 }else if(!isEvents){
  const cats=['fee','report','student','result','admit','import','other'];
  body='<div class="audit-stats"><div class="stat-card"><span class="stat-label">Total changes</span><span class="stat-value">'+totalEvents+'</span></div><div class="stat-card"><span class="stat-label">Fee and payment changes</span><span class="stat-value">'+events.filter(e=>e.category==='fee').length+'</span></div><div class="stat-card"><span class="stat-label">Most recent change</span><span class="stat-value" style="font-size:15px;">'+(events[0]?esc(formatTime(events[0].created_at)):'None yet')+'</span></div></div><div class="audit-grid">'+folder('All Changes',events.length+' changes, newest first','ph-list-bullets','all',events,'data-all="1"')+cats.map(c=>{const list=events.filter(e=>displayCategory(e.category)===c);return folder(labels[c],list.length+' changes',(icons[c]||'ph-activity'),c,list,'data-cat="'+c+'"');}).join('')+'</div>';
 }else{
  const listToShow=category==='fee'&&studentKey?studentEvents:selected;
  const detailTitle=category==='fee'&&studentKey?(studentEvents[0]?.student_name||'Student fee activity'):(category?categoryLabel(category):'All Changes');
  body='<div class="audit-breadcrumb"><button class="btn-secondary" id="auditBack">← Back</button><strong>'+esc(detailTitle)+'</strong><span>'+listToShow.length+' changes'+(category==='fee'&&studentEvents[0]?.class_section?' · Class: '+esc(studentEvents[0].class_section):'')+'</span></div><div style="margin:0 0 14px;"><input id="auditSearch" type="search" placeholder="Search by student, class or change..." value="'+esc(searchText)+'" style="width:100%;max-width:560px;"></div><div class="audit-event-list">'+(listToShow.map(eventCard).join('')||'<p class="audit-empty">No changes found.</p>')+'</div>';
 }
 root.innerHTML='<style>'+ "#activityHistoryView{width:100%;margin:0;padding:0}.audit-head{display:flex;justify-content:space-between;align-items:center;gap:14px;flex-wrap:wrap;margin-bottom:18px}.audit-kicker{font-size:11px;letter-spacing:1.2px;font-weight:800;color:var(--text-muted)}.audit-refresh-wrap{display:flex;align-items:center;flex-wrap:wrap;gap:10px;color:var(--text-muted);font-size:12px}.audit-stats{display:grid;grid-template-columns:repeat(auto-fit,minmax(160px,1fr));gap:12px;margin-bottom:18px}.audit-grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(220px,1fr));gap:14px}.audit-folder{width:100%;text-align:left;cursor:pointer;position:relative}.audit-folder-top{display:flex;justify-content:space-between;align-items:center;margin-bottom:12px}.audit-folder-icon{width:42px;height:42px;border-radius:12px;background:rgba(59,130,246,.12);display:grid;place-items:center;font-size:23px;color:#3b82f6}.audit-unread{border:1px solid #22c55e!important}.audit-breadcrumb{display:flex;align-items:center;gap:10px;flex-wrap:wrap;margin:0 0 16px;color:var(--text-muted)}.audit-event-list{display:grid;gap:14px}.audit-event{background:var(--card-bg,rgba(148,163,184,.08));border:1px solid var(--border-color,rgba(148,163,184,.25));border-radius:14px;padding:16px}.audit-event-line{display:flex;justify-content:space-between;gap:10px;flex-wrap:wrap}.audit-action{font-size:12px;font-weight:800;color:#2563eb}.audit-time,.audit-meta{font-size:12px;color:var(--text-muted)}.audit-event h3{font-size:16px;margin:9px 0 5px}.audit-changes{display:grid;gap:8px;margin-top:12px}.audit-change{display:flex;justify-content:space-between;gap:14px;align-items:flex-start;padding:9px 10px;border-radius:9px;background:rgba(148,163,184,.09)}.audit-change>span{font-size:12px;font-weight:700;min-width:125px}.audit-change>div{display:flex;gap:8px;flex-wrap:wrap;justify-content:flex-end;font-size:12px;text-align:right}.audit-change del{color:#dc6b6b}.audit-change b{color:var(--text-muted)}.audit-no-diff,.audit-change strong{color:var(--text-color)}.audit-empty{padding:20px;color:var(--text-muted)}@media(max-width:600px){.audit-change{display:block}.audit-change>div{justify-content:flex-start;text-align:left;margin-top:5px}}" +'</style>'+head+body;
 $('auditRefresh')?.addEventListener('click',refresh);
 $('auditClearHistory')?.addEventListener('click',clearHistory);

 $('auditBack')?.addEventListener('click',()=>{if(level==='events'&&category==='fee'&&studentKey){level='students';studentKey='';searchText='';render();return;}level='categories';category='';studentKey='';searchText='';render();});
 $('auditSearch')?.addEventListener('input',e=>{const pos=e.target.selectionStart;searchText=e.target.value.toLowerCase();render();const input=$('auditSearch');input?.focus();input?.setSelectionRange(pos,pos);});
 root.querySelectorAll('[data-cat]').forEach(b=>b.addEventListener('click',()=>{category=b.dataset.cat;studentKey='';level=category==='fee'?'students':'events';render();}));
 root.querySelectorAll('[data-student]').forEach(b=>b.addEventListener('click',()=>{studentKey=b.dataset.student;level='events';render();}));
 root.querySelector('[data-all]')?.addEventListener('click',()=>{category='';level='events';render();});
}
async function clearHistory(){
 if(loading||clearing)return;
 if(!confirm('Clear all displayed History & Activity records for this school? Students, fees, payments, receipts, results and settings will remain unchanged. Internal audit records are retained for safe recovery.'))return;
 const token=sessionStorage.getItem('authToken');
 if(!token){alert('Please log in again.');return;}
 clearing=true;
 const button=$('auditClearHistory'),refreshButton=$('auditRefresh');
 if(button){button.disabled=true;button.textContent='Clearing…';}
 if(refreshButton)refreshButton.disabled=true;
 try{
  const response=await fetch('/api/audit-events',{method:'DELETE',headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},body:JSON.stringify({confirm:true})});
  const data=await response.json().catch(()=>({}));
  if(!response.ok||!data.success)throw Error(data.error||'Could not clear history.');
  if(token!==sessionStorage.getItem('authToken'))return;
  events=[];totalEvents=0;level='categories';category='';studentKey='';searchText='';
  seen={page:0};try{localStorage.setItem(seenKey(),JSON.stringify(seen));}catch(_){}
  clearing=false;render();refreshBadge();
  await refresh();
  alert('History & Activity cleared. School data has not been changed.');
 }catch(error){alert(error.message||'Could not clear history.');}
 finally{clearing=false;const current=$('auditClearHistory');if(current){current.disabled=loading;current.innerHTML='<i class="ph ph-trash"></i> Clear all history';}const b=$('auditRefresh');if(b)b.disabled=loading;}
}

async function refresh(silent=false){
 if(loading||clearing)return;loading=true;
 const previous=JSON.stringify(events);
 const clear=$('auditClearHistory');if(clear)clear.disabled=true;
 const button=$('auditRefresh');if(button){button.disabled=true;button.innerHTML='<i class="ph ph-arrows-clockwise"></i> Loading…';}
 try{
  await api();
  const changed=previous!==JSON.stringify(events);
  if(changed||!silent)render();
  const stamp=$('auditLastUpdated');if(stamp)stamp.textContent='Updated '+new Date().toLocaleTimeString([], {hour:'2-digit',minute:'2-digit'});
  refreshBadge();
 }
 catch(e){const root=$('activityHistoryView');if(root){const old=root.querySelector('.audit-event-list');if(old)old.insertAdjacentHTML('beforebegin','<p class="audit-empty">'+esc(e.message)+'</p>');else root.insertAdjacentHTML('beforeend','<p class="audit-empty">'+esc(e.message)+'</p>');}}
 finally{loading=false;const b=$('auditRefresh');if(b){b.disabled=clearing;b.innerHTML='<i class="ph ph-arrows-clockwise"></i> Refresh';}const clear=$('auditClearHistory');if(clear)clear.disabled=clearing;}
}
async function refreshBadge(){
 const token=sessionStorage.getItem('authToken');const btn=$('navShowActivityHistoryBtn');const badge=$('activityHistoryBadge');if(!token||!btn)return;
 try{const r=await fetch('/api/audit-events?hideSettings=1&limit=1',{headers:{Authorization:'Bearer '+token}});if(!r.ok)return;const d=await r.json();loadSeen();const hasNew=Number(d.events?.[0]?.id||0)>Number(seen.page||0);btn.classList.toggle('audit-nav-unread',hasNew);if(badge)badge.classList.toggle('hidden',!hasNew);}catch(_){}
}
window.openActivityHistory=async()=>{loadSeen();level='categories';category='';studentKey='';searchText='';await refresh();saveSeen();refreshBadge();};
window.refreshActivityHistory=refresh;
const startSilentRefresh=()=>setInterval(()=>{
 const root=$('activityHistoryView');
 if(root&&root.offsetParent!==null&&!document.hidden)refresh(true);
},15000);
startSilentRefresh();
window.addEventListener('resultForge:activity-updated',()=>{refreshBadge();});
document.addEventListener('DOMContentLoaded',()=>{refreshBadge();});
})();