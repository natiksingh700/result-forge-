(() => {
'use strict';
const $ = id => document.getElementById(id);
const esc = value => String(value == null ? '' : value).replace(/[&<>"']/g, ch => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[ch]));
const labels = {fee:'Fee Changes',student:'Student Changes',result:'Result Changes',admit:'Admit Card Changes',import:'Import / Export',settings:'Account & Settings',other:'Other Activities'};
const icons = {fee:'ph-wallet',student:'ph-student',result:'ph-chart-line-up',admit:'ph-identification-card',import:'ph-arrows-left-right',settings:'ph-gear',other:'ph-activity'};
let events=[], level='categories', category='', className='', studentId='', studentName='';
let seen={};
const account=()=>sessionStorage.getItem('currentUser')||'default';
const seenKey=()=> 'resultForgeAuditSeen_'+account();
const loadSeen=()=>{try{seen=JSON.parse(localStorage.getItem(seenKey())||'{}')||{};}catch(_){seen={};}};
const saveSeen=(key,list=events)=>{seen[key]=Math.max(Number(seen[key]||0),maxId(list));try{localStorage.setItem(seenKey(),JSON.stringify(seen));}catch(_){}};
const maxId=list=>list.reduce((m,e)=>Math.max(m,Number(e.id)||0),0);
const unread=(key,list)=>maxId(list)>Number(seen[key]||0);
const folder=(title,sub,icon,key,list,attrs='')=>'<button type="button" class="option-card audit-folder '+(unread(key,list)?'audit-unread':'')+'" '+attrs+'><div class="audit-folder-top"><span class="audit-folder-icon"><i class="ph '+icon+'"></i></span><span class="fee-badge">'+list.length+'</span></div><strong class="fee-folder-title">'+esc(title)+'</strong>'+(unread(key,list)?'<span class="fee-payment-new-badge">NEW ACTIVITY</span>':'')+'<span class="fee-folder-meta">'+esc(sub)+'</span></button>';
const api=async()=>{const token=sessionStorage.getItem('authToken');const r=await fetch('/api/audit-events?limit=1000',{headers:token?{Authorization:'Bearer '+token}:{}});const d=await r.json().catch(()=>({}));if(!r.ok)throw Error(d.error||'Could not load history');events=Array.isArray(d.events)?d.events:[];};
const back=()=>{if(level==='events'){level='students';render();}else if(level==='students'){level='classes';render();}else if(level==='classes'){level='categories';render();}};
const actionLabel=e=>({added:'Added',created:'Created',edited:'Edited',deleted:'Deleted',updated:'Updated',imported:'Imported',exported:'Exported'}[e.action]||e.action||'Changed');
const jsonPretty=v=>{if(v==null)return 'No previous data recorded';try{return JSON.stringify(typeof v==='string'?JSON.parse(v):v,null,2)}catch(_){return String(v)}};
function render(){
 const root=$('activityHistoryView');if(!root)return;
 const backBtn=level==='categories'?'':'<button class="btn-secondary" id="auditBack">← Back</button>';
 let head='<div class="audit-head"><div><div class="audit-kicker">SCHOOL TRANSPARENCY</div><h2 style="margin:4px 0 5px;">History &amp; Activity Center</h2><p style="margin:0;color:var(--text-muted);">Every recorded change, with the person, student, class and exact before/after details.</p></div><button class="btn-secondary" id="auditRefresh"><i class="ph ph-arrows-clockwise"></i> Refresh</button></div>';
 let body='';
 if(level==='categories'){
  const cats=['fee','student','result','admit','import','settings','other'];
  body=(events.length?'':'<div class="option-card" style="padding:14px;margin-bottom:14px;border-left:4px solid #d97706;"><strong>No activity records found yet.</strong><p style="margin:5px 0 0;color:var(--text-muted);font-size:13px;">History tracking starts after this version is deployed. Earlier changes are not recreated retroactively. After deployment, every supported fee/student change will appear here.</p></div>')+'<div class="audit-stats"><div class="stat-card"><span class="stat-label">Total activities</span><span class="stat-value">'+events.length+'</span></div><div class="stat-card"><span class="stat-label">New activities</span><span class="stat-value">'+events.filter(e=>Number(e.id)>Number(seen.page||0)).length+'</span></div><div class="stat-card"><span class="stat-label">Latest activity</span><span class="stat-value" style="font-size:15px;">'+(events[0]?esc(new Date(events[0].created_at).toLocaleString()):'—')+'</span></div></div><div class="audit-grid">'+cats.map(cat=>{const list=events.filter(e=>e.category===cat);return folder(labels[cat],list.length+' recorded change(s)',icons[cat],'cat:'+cat,list,'data-cat="'+cat+'"');}).join('')+'</div>';
 } else if(level==='classes'){
  const list=events.filter(e=>e.category===category);
  const classes=[...new Set(list.map(e=>e.class_section||'Unassigned'))].sort((a,b)=>a.localeCompare(b,undefined,{numeric:true}));
  body='<div class="audit-breadcrumb">'+backBtn+' <span>'+esc(labels[category])+'</span></div><div class="audit-grid">'+(classes.map(cls=>{const group=list.filter(e=>(e.class_section||'Unassigned')===cls);return folder(cls,group.length+' activity record(s)','ph-folder','class:'+category+':'+cls,group,'data-class="'+esc(cls)+'"');}).join('')||'<p class="audit-empty">No activity recorded in this section yet.</p>')+'</div>';
 } else if(level==='students'){
  const list=events.filter(e=>e.category===category&&(e.class_section||'Unassigned')===className);
  const map=new Map();list.forEach(e=>{const id=String(e.student_id||e.entity_id||e.id);if(!map.has(id))map.set(id,{id,name:e.student_name||'Student record',events:[]});map.get(id).events.push(e);});
  body='<div class="audit-breadcrumb">'+backBtn+' <span>'+esc(labels[category])+'</span><span>›</span><span>'+esc(className)+'</span></div><div class="audit-grid">'+([...map.values()].map(s=>folder(s.name,s.events.length+' change(s)','ph-user','student:'+category+':'+className+':'+s.id,s.events,'data-student="'+esc(s.id)+'" data-name="'+esc(s.name)+'"')).join('')||'<p class="audit-empty">No student activity in this class.</p>')+'</div>';
 } else {
  const list=events.filter(e=>e.category===category&&(e.class_section||'Unassigned')===className&&String(e.student_id||e.entity_id||e.id)===studentId);
  body='<div class="audit-breadcrumb">'+backBtn+' <span>'+esc(labels[category])+'</span><span>›</span><span>'+esc(className)+'</span><span>›</span><span>'+esc(studentName)+'</span></div><div class="audit-event-list">'+list.map(e=>'<article class="audit-event"><div class="audit-event-line"><span class="audit-action">'+esc(actionLabel(e))+'</span><span class="audit-time">'+esc(new Date(e.created_at).toLocaleString())+'</span></div><h3>'+esc(e.summary)+'</h3><p class="audit-meta">By '+esc(e.actor_email)+' · '+esc(e.entity_type)+' #'+esc(e.entity_id||e.id)+'</p><div class="audit-diff"><section><h4>Before</h4><pre>'+esc(jsonPretty(e.before_data))+'</pre></section><section><h4>After</h4><pre>'+esc(jsonPretty(e.after_data))+'</pre></section></div></article>').join('')||'<p class="audit-empty">No activity details found.</p>')+'</div>';
 }
 root.innerHTML='<style>
#activityHistoryView{width:100%;margin:0;padding:0}.audit-head{display:flex;justify-content:space-between;align-items:center;gap:14px;flex-wrap:wrap;margin-bottom:18px}.audit-kicker{font-size:11px;letter-spacing:1.5px;font-weight:800;color:var(--text-muted)}.audit-stats{display:grid;grid-template-columns:repeat(auto-fit,minmax(160px,1fr));gap:12px;margin-bottom:18px}.audit-grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(220px,1fr));gap:14px}.audit-folder{width:100%;text-align:left;cursor:pointer;position:relative;transition:transform .18s,box-shadow .18s}.audit-folder:hover{transform:translateY(-2px)}.audit-folder-top{display:flex;justify-content:space-between;align-items:center;margin-bottom:12px}.audit-folder-icon{width:42px;height:42px;border-radius:12px;background:rgba(59,130,246,.12);display:grid;place-items:center;font-size:23px;color:#3b82f6}.audit-unread{animation:auditPulse 1.15s ease-in-out infinite;border:1px solid #22c55e!important;box-shadow:0 0 0 2px rgba(34,197,94,.12)}@keyframes auditPulse{0%,100%{box-shadow:0 0 0 0 rgba(34,197,94,.2)}50%{box-shadow:0 0 0 6px rgba(34,197,94,.08)}}.audit-breadcrumb{display:flex;align-items:center;gap:10px;flex-wrap:wrap;margin:0 0 16px;color:var(--text-muted);font-weight:600}.audit-event-list{display:grid;gap:14px}.audit-event{background:var(--card-bg,rgba(148,163,184,.08));border:1px solid var(--border-color,rgba(148,163,184,.25));border-radius:14px;padding:16px}.audit-event-line{display:flex;justify-content:space-between;gap:10px;flex-wrap:wrap}.audit-action{font-size:12px;font-weight:800;text-transform:uppercase;color:#2563eb}.audit-time,.audit-meta{font-size:12px;color:var(--text-muted)}.audit-event h3{font-size:16px;margin:9px 0 5px}.audit-diff{display:grid;grid-template-columns:repeat(auto-fit,minmax(220px,1fr));gap:10px;margin-top:12px}.audit-diff section{min-width:0;border-radius:10px;background:rgba(148,163,184,.09);padding:10px}.audit-diff h4{margin:0 0 7px;font-size:12px}.audit-diff pre{white-space:pre-wrap;overflow-wrap:anywhere;max-height:240px;overflow:auto;font-size:11px;margin:0;color:var(--text-color)}.audit-empty{padding:20px;color:var(--text-muted)}@media(max-width:600px){.audit-diff{grid-template-columns:1fr}}
</style>'+head+body;
 $('auditRefresh')?.addEventListener('click',refresh);
 $('auditBack')?.addEventListener('click',back);
 root.querySelectorAll('[data-cat]').forEach(b=>b.addEventListener('click',()=>{category=b.dataset.cat;saveSeen('cat:'+category,events.filter(e=>e.category===category));level='classes';render();}));
 root.querySelectorAll('[data-class]').forEach(b=>b.addEventListener('click',()=>{className=b.dataset.class;saveSeen('class:'+category+':'+className,events.filter(e=>e.category===category&&(e.class_section||'Unassigned')===className));level='students';render();}));
 root.querySelectorAll('[data-student]').forEach(b=>b.addEventListener('click',()=>{studentId=b.dataset.student;studentName=b.dataset.name;saveSeen('student:'+category+':'+className+':'+studentId,events.filter(e=>e.category===category&&(e.class_section||'Unassigned')===className&&String(e.student_id||e.entity_id||e.id)===studentId));level='events';render();}));
}
async function refresh(){const root=$('activityHistoryView');if(root)root.innerHTML='<div class="option-card" style="padding:20px;">Loading activity history…</div>';try{await api();render();}catch(e){if(root)root.innerHTML='<div class="option-card" style="padding:20px;">'+esc(e.message)+' <button class="btn-secondary" id="auditRetry">Retry</button></div>';root?.querySelector('#auditRetry')?.addEventListener('click',refresh);}}
async function refreshBadge(){
 const token=sessionStorage.getItem('authToken');const btn=$('navShowActivityHistoryBtn');const badge=$('activityHistoryBadge');
 if(!token||!btn)return;
 try{const r=await fetch('/api/audit-events?limit=1000',{headers:{Authorization:'Bearer '+token}});if(!r.ok)return;const d=await r.json();const list=Array.isArray(d.events)?d.events:[];loadSeen();const hasNew=maxId(list)>Number(seen.page||0);if(!document.getElementById('auditNavPulseStyle')){const style=document.createElement('style');style.id='auditNavPulseStyle';style.textContent='@keyframes auditNavPulse{0%,100%{box-shadow:0 0 0 0 rgba(34,197,94,.12)}50%{box-shadow:0 0 0 5px rgba(34,197,94,.25)}}.audit-nav-unread{animation:auditNavPulse 1.15s ease-in-out infinite;border-color:#22c55e!important}';document.head.appendChild(style);}btn.classList.toggle('audit-nav-unread',hasNew);if(badge)badge.classList.toggle('hidden',!hasNew);}
 catch(_){}
}
window.openActivityHistory=async()=>{loadSeen();level='categories';category='';className='';studentId='';await refresh();saveSeen('page');refreshBadge();};
// Keep the open activity screen in sync with server-side audit events.
window.refreshActivityHistory = refresh;
const refreshIfVisible = () => {
 const view = $('activityHistoryView');
 if (view && !view.classList.contains('hidden')) refresh();
 else refreshBadge();
};
document.addEventListener('visibilitychange',()=>{if(!document.hidden)refreshIfVisible();});
window.addEventListener('focus',refreshIfVisible);
window.addEventListener('resultForge:activity-updated',refreshIfVisible);
document.addEventListener('DOMContentLoaded',()=>{
 refreshBadge();
 setInterval(()=>{
  const view=$('activityHistoryView');
  if(view && !view.classList.contains('hidden')) refresh();
  else refreshBadge();
 },5000);
});
})();
