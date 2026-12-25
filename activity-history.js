(() => {
'use strict';
const $ = id => document.getElementById(id);
const esc = value => String(value == null ? '' : value).replace(/[&<>"']/g, ch => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[ch]));
const labels = {fee:'Fee & Payment Changes',student:'Student Changes',result:'Result Changes',admit:'Admit Card Changes',import:'Import / Export',settings:'Account & Settings',other:'Other Activities'};
const icons = {fee:'ph-wallet',student:'ph-student',result:'ph-chart-line-up',admit:'ph-identification-card',import:'ph-arrows-left-right',settings:'ph-gear',other:'ph-activity'};
let events=[], totalEvents=0, level='categories', category='', searchText='';
let seen={};
const account=()=>sessionStorage.getItem('currentUser')||'default';
const seenKey=()=> 'resultForgeAuditSeen_'+account();
const loadSeen=()=>{try{seen=JSON.parse(localStorage.getItem(seenKey())||'{}')||{};}catch(_){seen={};}};
const saveSeen=()=>{seen.page=maxId(events);try{localStorage.setItem(seenKey(),JSON.stringify(seen));}catch(_){}};
const maxId=list=>list.reduce((m,e)=>Math.max(m,Number(e.id)||0),0);
const unread=list=>maxId(list)>Number(seen.page||0);
const folder=(title,sub,icon,key,list,attrs='')=>'<button type="button" class="option-card audit-folder '+(unread(list)?'audit-unread':'')+'" '+attrs+'><div class="audit-folder-top"><span class="audit-folder-icon"><i class="ph '+icon+'"></i></span><span class="fee-badge">'+list.length+'</span></div><strong class="fee-folder-title">'+esc(title)+'</strong>'+(unread(list)?'<span class="fee-payment-new-badge">NEW ACTIVITY</span>':'')+'<span class="fee-folder-meta">'+esc(sub)+'</span></button>';
const jsonPretty=v=>{if(v==null)return 'No previous data recorded';try{return JSON.stringify(typeof v==='string'?JSON.parse(v):v,null,2)}catch(_){return String(v)}};
const actionLabel=e=>({added:'Added',created:'Created',edited:'Edited',deleted:'Deleted',updated:'Updated',imported:'Imported',exported:'Exported',reset:'Reset',changed:'Changed'}[String(e.action||'').toLowerCase()]||e.action||'Changed');
const categoryLabel=c=>labels[c]||'Other Activities';
const formatTime=v=>{const d=new Date(v);return isNaN(d)?'Unknown date':d.toLocaleString(undefined,{dateStyle:'medium',timeStyle:'medium'});};
async function api(){
 const token=sessionStorage.getItem('authToken');if(!token)throw Error('Please log in again to view activity history.');
 const all=[];let offset=0,total=0;
 do{
  const r=await fetch('/api/audit-events?limit=1000&offset='+offset,{headers:{Authorization:'Bearer '+token}});
  const d=await r.json().catch(()=>({}));if(!r.ok)throw Error(d.error||'Could not load history');
  const batch=Array.isArray(d.events)?d.events:[];all.push(...batch);total=Number(d.total)||0;offset+=batch.length;
  if(!batch.length)break;
 }while(offset<total);
 events=all;totalEvents=total;
}
function eventCard(e){
 return '<article class="audit-event"><div class="audit-event-line"><span class="audit-action">'+esc(actionLabel(e))+' · '+esc(categoryLabel(e.category))+'</span><span class="audit-time">'+esc(formatTime(e.created_at))+'</span></div><h3>'+esc(e.summary||'Activity recorded')+'</h3><p class="audit-meta">By '+esc(e.actor_email||'Unknown user')+' · '+esc(e.student_name||'No student linked')+' · Class '+esc(e.class_section||'—')+' · '+esc(e.entity_type||'record')+' #'+esc(e.entity_id||e.id)+'</p><div class="audit-diff"><section><h4>Before</h4><pre>'+esc(jsonPretty(e.before_data))+'</pre></section><section><h4>After</h4><pre>'+esc(jsonPretty(e.after_data))+'</pre></section></div></article>';
}
function render(){
 const root=$('activityHistoryView');if(!root)return;
 const isEvents=level==='events';
 const selected=events.filter(e=>(!category||e.category===category)&&(!searchText||[e.summary,e.student_name,e.class_section,e.actor_email,e.entity_type,e.entity_id,e.action].join(' ').toLowerCase().includes(searchText)));
 const head='<div class="audit-head"><div><div class="audit-kicker">SCHOOL TRANSPARENCY</div><h2 style="margin:4px 0 5px;">History &amp; Activity Center</h2><p style="margin:0;color:var(--text-muted);">Complete recorded activity, with actor, timestamp, student, class and before/after details.</p></div><button class="btn-secondary" id="auditRefresh"><i class="ph ph-arrows-clockwise"></i> Refresh</button></div>';
 let body='';
 if(!isEvents){
  const cats=['fee','student','result','admit','import','settings','other'];
  body='<div class="audit-stats"><div class="stat-card"><span class="stat-label">Total recorded activities</span><span class="stat-value">'+totalEvents+'</span></div><div class="stat-card"><span class="stat-label">Fee-related records</span><span class="stat-value">'+events.filter(e=>e.category==='fee').length+'</span></div><div class="stat-card"><span class="stat-label">Latest activity</span><span class="stat-value" style="font-size:15px;">'+(events[0]?esc(formatTime(events[0].created_at)):'—')+'</span></div></div><div class="audit-grid">'+folder('All Activity',events.length+' records · newest first','ph-list-bullets','all',events,'data-all="1"')+cats.map(c=>{const list=events.filter(e=>e.category===c);return folder(labels[c],list.length+' recorded change(s)',icons[c],c,list,'data-cat="'+c+'"');}).join('')+'</div>';
 }else{
  body='<div class="audit-breadcrumb"><button class="btn-secondary" id="auditBack">← All categories</button><span>'+esc(category?categoryLabel(category):'All Activity')+'</span><span>'+selected.length+' matching record(s)</span></div><div style="margin:0 0 14px;"><input id="auditSearch" type="search" placeholder="Search student, class, action, user or details..." value="'+esc(searchText)+'" style="width:100%;max-width:560px;"></div><div class="audit-event-list">'+(selected.map(eventCard).join('')||'<p class="audit-empty">No matching activity records found.</p>')+'</div>';
 }
 root.innerHTML='<style>'+ "#activityHistoryView{width:100%;margin:0;padding:0}.audit-head{display:flex;justify-content:space-between;align-items:center;gap:14px;flex-wrap:wrap;margin-bottom:18px}.audit-kicker{font-size:11px;letter-spacing:1.5px;font-weight:800;color:var(--text-muted)}.audit-stats{display:grid;grid-template-columns:repeat(auto-fit,minmax(160px,1fr));gap:12px;margin-bottom:18px}.audit-grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(220px,1fr));gap:14px}.audit-folder{width:100%;text-align:left;cursor:pointer;position:relative;transition:transform .18s,box-shadow .18s}.audit-folder:hover{transform:translateY(-2px)}.audit-folder-top{display:flex;justify-content:space-between;align-items:center;margin-bottom:12px}.audit-folder-icon{width:42px;height:42px;border-radius:12px;background:rgba(59,130,246,.12);display:grid;place-items:center;font-size:23px;color:#3b82f6}.audit-unread{border:1px solid #22c55e!important;box-shadow:0 0 0 2px rgba(34,197,94,.12)}.audit-breadcrumb{display:flex;align-items:center;gap:10px;flex-wrap:wrap;margin:0 0 16px;color:var(--text-muted);font-weight:600}.audit-event-list{display:grid;gap:14px}.audit-event{background:var(--card-bg,rgba(148,163,184,.08));border:1px solid var(--border-color,rgba(148,163,184,.25));border-radius:14px;padding:16px}.audit-event-line{display:flex;justify-content:space-between;gap:10px;flex-wrap:wrap}.audit-action{font-size:12px;font-weight:800;text-transform:uppercase;color:#2563eb}.audit-time,.audit-meta{font-size:12px;color:var(--text-muted)}.audit-event h3{font-size:16px;margin:9px 0 5px}.audit-diff{display:grid;grid-template-columns:repeat(auto-fit,minmax(220px,1fr));gap:10px;margin-top:12px}.audit-diff section{min-width:0;border-radius:10px;background:rgba(148,163,184,.09);padding:10px}.audit-diff h4{margin:0 0 7px;font-size:12px}.audit-diff pre{white-space:pre-wrap;overflow-wrap:anywhere;max-height:260px;overflow:auto;font-size:11px;margin:0;color:var(--text-color)}.audit-empty{padding:20px;color:var(--text-muted)}@media(max-width:600px){.audit-diff{grid-template-columns:1fr}}" +'</style>'+head+body;
 $('auditRefresh')?.addEventListener('click',refresh);
 $('auditBack')?.addEventListener('click',()=>{level='categories';category='';searchText='';render();});
 $('auditSearch')?.addEventListener('input',e=>{const pos=e.target.selectionStart;searchText=e.target.value.toLowerCase();const value=e.target.value;render();const input=$('auditSearch');input?.focus();input?.setSelectionRange(pos,pos);});
 root.querySelectorAll('[data-cat]').forEach(b=>b.addEventListener('click',()=>{category=b.dataset.cat;level='events';render();}));
 root.querySelector('[data-all]')?.addEventListener('click',()=>{category='';level='events';render();});
}
async function refresh(){
 const root=$('activityHistoryView');if(root)root.innerHTML='<div class="option-card" style="padding:20px;">Loading complete activity history…</div>';
 try{await api();render();}catch(e){if(root)root.innerHTML='<div class="option-card" style="padding:20px;">'+esc(e.message)+' <button class="btn-secondary" id="auditRetry">Retry</button></div>';root?.querySelector('#auditRetry')?.addEventListener('click',refresh);}
}
async function refreshBadge(){
 const token=sessionStorage.getItem('authToken');const btn=$('navShowActivityHistoryBtn');const badge=$('activityHistoryBadge');if(!token||!btn)return;
 try{const r=await fetch('/api/audit-events?limit=1',{headers:{Authorization:'Bearer '+token}});if(!r.ok)return;const d=await r.json();loadSeen();const hasNew=Number(d.events?.[0]?.id||0)>Number(seen.page||0);if(!document.getElementById('auditNavPulseStyle')){const style=document.createElement('style');style.id='auditNavPulseStyle';style.textContent='.audit-nav-unread{border-color:#22c55e!important;box-shadow:0 0 0 2px rgba(34,197,94,.12)}';document.head.appendChild(style);}btn.classList.toggle('audit-nav-unread',hasNew);if(badge)badge.classList.toggle('hidden',!hasNew);}catch(_){}
}
window.openActivityHistory=async()=>{loadSeen();level='categories';category='';searchText='';await refresh();saveSeen();refreshBadge();};
window.refreshActivityHistory=refresh;
const refreshIfVisible=()=>{const view=$('activityHistoryView');if(view&&!view.classList.contains('hidden'))refresh();else refreshBadge();};
document.addEventListener('visibilitychange',()=>{if(!document.hidden)refreshIfVisible();});
window.addEventListener('focus',refreshIfVisible);
window.addEventListener('resultForge:activity-updated',refreshIfVisible);
document.addEventListener('DOMContentLoaded',()=>{refreshBadge();setInterval(()=>{const view=$('activityHistoryView');if(view&&!view.classList.contains('hidden'))refresh();else refreshBadge();},5000);});
})();