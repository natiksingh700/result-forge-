(() => {
 'use strict';
 const $=id=>document.getElementById(id),view=$('transportRegisterView');
 const money=n=>(Number(n)||0).toLocaleString('en-IN',{style:'currency',currency:'INR',minimumFractionDigits:0,maximumFractionDigits:2});
 const cents=n=>Math.round((Number(n)||0)*100),currentYear=()=>{const p=new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Kolkata',year:'numeric',month:'numeric'}).formatToParts(new Date());return Number(p.find(x=>x.type==='year').value)-(Number(p.find(x=>x.type==='month').value)<4?1:0);};
 const node=(tag,text='',cls='')=>{const e=document.createElement(tag);e.textContent=text;if(cls)e.className=cls;return e;};
 const set=(id,text)=>{$(id).textContent=text;};
 const seenKey=()=> 'resultForgeTransportSeen_'+sessionStorage.getItem('currentUser');
 const seen=()=>{try{return JSON.parse(localStorage.getItem(seenKey())||'{}')||{};}catch{return {};}};
 const unread=r=>!!r.latestPaymentId&&String(seen()[r.id]||'')!==String(r.latestPaymentId);
 const mark=r=>{const s=seen();if(r.latestPaymentId)s[r.id]=String(r.latestPaymentId);localStorage.setItem(seenKey(),JSON.stringify(s));};
 let data={students:[],rates:[],year:currentYear(),currentYear:currentYear(),years:[currentYear()]},year=currentYear(),route=null,seq=0,loaded=false,saving=false,account=null;
 const active=()=>!$('feeManagerView').classList.contains('hidden')&&$('navShowTransportBtn').getAttribute('aria-current')==='page';
 const request=(path,options={})=>window.rfFeeRequest('/api/transport-ledger/'+path,{...options,headers:{Authorization:'Bearer '+sessionStorage.getItem('authToken'),'Content-Type':'application/json',...options.headers}},{idempotent:options.method==='PUT',onRetry:()=>set('transportRouteStatus','Connection interrupted. Reconnecting…')});
 const balance=r=>{const net=Math.max(0,cents(r.feeAmount)-cents(r.discount)),paid=cents(r.paid);return {net,paid,due:Math.max(0,net-paid)};};
 const sums=rows=>rows.reduce((s,r)=>{const b=balance(r);s.net+=b.net;s.paid+=b.paid;s.due+=b.due;return s;},{net:0,paid:0,due:0});
 // Student balances and historic route collections are distinct dimensions.
 // One group per route, even when an old route has no current student.
 const groups=()=>{
  const map=new Map();
  const group=(key,name)=>{if(!map.has(key))map.set(key,{key,name:name||'Unassigned route',historyOnly:true,rows:[],collection:{paid:0,receipts:0,students:[]}});return map.get(key);};
  for(const r of data.students){
   const g=group(r.routeKey,r.routeName);
   g.rows.push(r);if(!r.historyOnly)g.historyOnly=false;
  }
  for(const entry of data.routeCollections||[]){
   const g=group(entry.routeKey,entry.routeName);g.collection=entry;
  }
  return [...map.values()].map(g=>({...g,id:(g.historyOnly?'history:':'route:')+g.key})).sort((a,b)=>Number(a.historyOnly)-Number(b.historyOnly)||a.name.localeCompare(b.name));
 };
 async function load(force=false){
  if(!active()&&!force)return;
  const v=++seq;
  if(!force){loaded=false;set('transportStatus','Loading transport routes…');set('transportRouteStatus','Loading…');}
  try{
   const result=await request('register?year='+year);if(v!==seq)return;data=result;loaded=true;
   $('transportRegisterYear').replaceChildren(...data.years.map(y=>new Option(y+'-'+(y+1)+(y===data.currentYear?' (current)':''),String(y))));
   $('transportRegisterYear').value=String(year);set('transportStatus',year===data.currentYear?'Current session · route fee is independent from school fee.':'Historical session · saved route and fee snapshots.');
   if(route&&!groups().some(g=>g.id===route)){route=null;}
   // Updating after a ledger mutation must not open the register over the ledger.
   if(!view.classList.contains('hidden'))render();
  }catch(e){if(v===seq){loaded=false;set('transportStatus',e.message);set('transportRouteStatus',e.message);}}
 }
 function routeBadge(g){
  const r=data.rates.find(r=>r.route_key===g.key);
  return r?money(r.rate)+(r.basis==='monthly'?'/month':' annual'):'Set Fee';
 }
 function render(){
  const all=groups();$('transportFoldersView').classList.toggle('hidden',!!route);$('transportDetailView').classList.toggle('hidden',!route);
  if(route){renderDetail(all.find(g=>g.id===route));return;}
  const rows=data.students,tot=sums(rows);set('transportTotalNet',money(tot.net/100));set('transportTotalPaid',money((data.routeCollections||[]).reduce((n,r)=>n+cents(r.paid),0)/100));set('transportTotalDue',money(tot.due/100));
  const box=$('transportRouteGrid');box.replaceChildren();
  if(!all.length){box.append(node('p','No transport students yet. Mark Transport Yes in Student Database and enter their route address.'));return;}
  for(const g of all){
   const t=sums(g.rows),card=node('button','','option-card fee-folder-card');card.type='button';card.dataset.transportRoute=g.id;
   if(g.rows.some(unread))card.classList.add('fee-payment-unread');
   const top=node('div','','fee-folder-top');top.append(node('span','🚌','fee-folder-icon'),node('span',g.historyOnly?'Past records':routeBadge(g),'fee-badge'));
   const summary=node('div','','fee-folder-summary');summary.append(node('span','Route collected: '+money(g.collection.paid),'fee-pill-paid'),node('span','Due: '+money(t.due/100),'fee-pill-due'));
   card.append(top,node('strong',(g.historyOnly?'Past records · ':'Route: ')+g.name,'fee-folder-title'),node('span',g.rows.length+' student(s) · All classes','fee-folder-meta'),summary);
   card.onclick=()=>{route=g.id;$('transportSearch').value='';render();};box.append(card);
  }
 }
 function rateHint(){
  const monthly=$('transportFeeBasis').value==='monthly';$('transportFeeMonthsLabel').classList.toggle('hidden',!monthly);
  const amount=Number($('transportFeeAmount').value)||0,count=monthly?Number($('transportFeeMonths').value)||12:1;
  set('transportRateHint','Annual route fee per student: '+money(amount*count)+(monthly?' ('+count+' chargeable months)':'')+'. Applies to billed months on this route and carries into the next session. For mid-month route transfers the new monthly rate begins next month; prior route charges stay fixed.');
 }
 function renderDetail(g){
  if(!g){route=null;render();return;}
  set('transportRouteTitle','Route: '+g.name+' — '+year+'-'+(year+1));
  const t=sums(g.rows);set('transportStudentCount',String(g.rows.length));set('transportRouteNet',money(t.net/100));set('transportRoutePaid',money(g.collection.paid));set('transportRouteDue',money(t.due/100));
  const canEdit=year===data.currentYear&&!g.historyOnly&&!!g.key;
  $('transportRateSettings').classList.toggle('hidden',!canEdit);
  set('transportRouteStatus',g.historyOnly?'Past route records and collections are shown below. Current student balances are separate from historical route collections.':!g.key?'Add these students’ addresses in Student Database to configure a route.':year!==data.currentYear?'Previous session: saved fees are read-only; existing payment history remains accessible.':'Route collection is attributed to the original receipt route; student balances include all session payments, even after a route change.');
  if(canEdit){const r=data.rates.find(x=>x.route_key===g.key);$('transportFeeBasis').value=r?.basis||'annual';$('transportFeeAmount').value=r?String(Number(r.rate)):'';$('transportFeeMonths').value=String(r?.basis==='monthly'?r.months:12);rateHint();}
  renderRows(g);
  renderRouteCollections(g);
 }
 function renderRouteCollections(g){
  const tbody=$('transportCollectionRows');tbody.replaceChildren();
  const people=g.collection.students||[];
  for(const p of people){
   const tr=node('tr'),name=node('td',p.studentName);
   const pupil=data.students.find(r=>r.id===p.id);
   if(pupil&&pupil.routeKey!==g.key)name.append(node('div','Current roster: '+(pupil.routeName||'Unassigned route')));
   const history=pupil&&node('button','Payment History','btn-secondary');
   if(history){history.type='button';history.style.cssText='margin-top:4px;padding:5px 8px;font-size:12px';history.onclick=()=>{mark(pupil);window.openStudentFeeLedger(pupil,'transport');};name.append(history);}
   tr.append(name,node('td',p.classSection||'Unknown historical class'),node('td',String(p.receipts)),node('td',money(p.paid)));tbody.append(tr);
  }
  if(!people.length){const row=node('tr'),cell=node('td','No receipts were issued for this route in the selected session.');cell.colSpan=4;row.append(cell);tbody.append(row);}
 }
 function renderRows(g){
  const query=$('transportSearch').value.trim().toLowerCase(),body=$('transportTableBody');body.replaceChildren();
  const rows=g.rows.filter(r=>[r.studentName,r.fatherName,r.classSection,r.admitCardNo].some(v=>String(v||'').toLowerCase().includes(query))).sort((a,b)=>String(a.studentName).localeCompare(String(b.studentName)));
  for(const r of rows){
   const tr=node('tr');tr.dataset.studentId=r.id;if(unread(r))tr.classList.add('fee-payment-unread');
   const name=node('td'),title=node('strong',r.studentName||'Unnamed student');
   if(r.historyOnly)title.append(node('small',' · Previous student'));
   if(unread(r))title.append(node('span','NEW PAYMENT','fee-payment-new-badge'));
   const line=node('div','Class: '+(r.classSection||'Unknown historical class')+(r.archived?' · Deleted student · Archived receipts':' · Father: '+(r.fatherName||'—')));line.style.cssText='font-size:12px;color:var(--text-muted);';
   const history=node('button','Payment History','btn-secondary');history.type='button';history.style.cssText='margin-top:7px;padding:6px 10px;font-size:12px;';
   history.onclick=()=>{mark(r);window.openStudentFeeLedger(r,'transport');};
   name.append(title,line,history);
   const d=node('td',money(r.discount));if(r.discountMonths?.length){const note=node('small','Months: '+r.discountMonths.map(m=>new Date(2000,Number(m.month)-1,1).toLocaleDateString('en-IN',{month:'short'})).join(', '));note.style.display='block';d.append(note);}
   const due=node('td'),b=balance(r);due.append(node('span',!r.configured?'Fee not set':b.due?money(b.due/100):r.feePartial?'₹0 known due':'₹0 · Paid',b.due?'fee-status-due':'fee-status-paid'));
   if(r.feePartial)due.append(node('small',' · Some months not configured'));
   const fee=node('td',r.configured?money(r.feeAmount):'Not set');if(r.billingSplit)fee.append(node('div','By billed month'));
   tr.append(node('td',r.admitCardNo||'—'),name,fee,d,node('td',money(r.paid)),due);body.append(tr);
  }
  if(!rows.length){const row=node('tr'),cell=node('td','No matching students.');cell.colSpan=6;row.append(cell);body.append(row);}
 }
 $('transportFeeMonths').replaceChildren(...Array.from({length:12},(_,i)=>new Option(String(i+1),String(i+1))));$('transportFeeMonths').value='12';
 $('transportFeeBasis').onchange=rateHint;$('transportFeeAmount').oninput=rateHint;$('transportFeeMonths').onchange=rateHint;
 $('saveTransportRate').onclick=async()=>{
  const g=groups().find(x=>x.id===route),btn=$('saveTransportRate'),amount=$('transportFeeAmount');
  if(saving||!g||!amount.value||!amount.reportValidity())return;
  saving=true;btn.disabled=true;
  try{await request('route-fee',{method:'PUT',body:JSON.stringify({routeKey:g.key,year,basis:$('transportFeeBasis').value,rate:amount.value,months:Number($('transportFeeMonths').value)})});await load(true);set('transportRouteStatus','Route fee saved. All students on this route are updated.');window.dispatchEvent(new Event('resultForge:activity-updated'));}
  catch(e){set('transportRouteStatus',e.message);}finally{saving=false;btn.disabled=false;}
 };
 $('backTransportRoutes').onclick=()=>{route=null;render();};
 $('transportSearch').oninput=()=>{const g=groups().find(x=>x.id===route);if(g)renderRows(g);};
 $('transportRegisterYear').onchange=()=>{year=Number($('transportRegisterYear').value);route=null;$('transportRouteGrid').textContent='Loading routes…';load();};
 window.openTransportRegister=()=>{
  const user=sessionStorage.getItem('currentUser');if(account!==user){account=user;year=currentYear();data={students:[],rates:[],year,currentYear:year,years:[year]};loaded=false;}
  route=null;view.classList.remove('hidden');$('transportFoldersView').classList.remove('hidden');$('transportDetailView').classList.add('hidden');load();
 };
 window.refreshTransportRegister=force=>load(!!force);
 window.addEventListener('focus',()=>{if(active()&&!view.classList.contains('hidden')&&loaded&&!saving)load(true);});
})();
