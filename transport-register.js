(() => {
 'use strict';
 const $=id=>document.getElementById(id),view=$('transportRegisterView');
 const money=n=>(Number(n)||0).toLocaleString('en-IN',{style:'currency',currency:'INR',minimumFractionDigits:0,maximumFractionDigits:2});
 const cents=n=>Math.round((Number(n)||0)*100),currentMonth=()=>new Intl.DateTimeFormat('en-CA',{year:'numeric',month:'2-digit',day:'2-digit',timeZone:'Asia/Kolkata'}).format(new Date()).slice(0,7),currentYear=()=>{const p=new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Kolkata',year:'numeric',month:'numeric'}).formatToParts(new Date());return Number(p.find(x=>x.type==='year').value)-(Number(p.find(x=>x.type==='month').value)<window.rfCalendar.month?1:0);};
 const node=(tag,text='',cls='')=>{const e=document.createElement(tag);e.textContent=text;if(cls)e.className=cls;return e;};
 const set=(id,text)=>{$(id).textContent=text;};
 const seenKey=()=> 'resultForgeTransportSeen_'+sessionStorage.getItem('currentUser');
 const seen=()=>{try{return JSON.parse(localStorage.getItem(seenKey())||'{}')||{};}catch{return {};}};
 const unread=r=>r.unread!=null?r.unread>0:!!r.latestPaymentId&&String(seen()[r.id]||'')!==String(r.latestPaymentId);
 const mark=r=>{const s=seen();if(r.latestPaymentId)s[r.id]=String(r.latestPaymentId);localStorage.setItem(seenKey(),JSON.stringify(s));};
 let data={students:[],rates:[],year:currentYear(),currentYear:currentYear(),years:[currentYear()]},year=currentYear(),billingMonth=currentMonth(),route=null,seq=0,loaded=false,saving=false,account=null;
 const active=()=>!$('feeManagerView').classList.contains('hidden')&&$('navShowTransportBtn').getAttribute('aria-current')==='page';
 const request=(path,options={})=>window.rfFeeRequest('/api/transport-ledger/'+path,{...options,headers:{Authorization:'Bearer '+sessionStorage.getItem('authToken'),'Content-Type':'application/json',...options.headers}},{idempotent:options.method==='PUT',onRetry:()=>set('transportRouteStatus','Connection interrupted. Reconnecting…')});
 const months=y=>window.rfCalendar.months(y);
 const monthLabel=m=>new Date(m+'-01T12:00:00Z').toLocaleDateString('en-IN',{month:'long',year:'numeric',timeZone:'UTC'});
 const monthly=r=>r.monthly?.months?.find(m=>m.month===billingMonth);
 const balance=r=>{if(billingMonth){const m=monthly(r);return {net:cents(m?.net),paid:cents(m?.paid),due:cents(m?.due),configured:!!m?.configured};}const net=Math.max(0,cents(r.openingBalance)+Math.max(0,cents(r.previous))-cents(r.discount)),paid=cents(r.paid);return {net,paid,due:Math.max(0,net-paid+Math.min(0,cents(r.previous))),configured:!!r.configured||!!r.previous||!!r.openingBalance};};
 const sums=rows=>rows.reduce((s,r)=>{const b=balance(r);s.net+=b.net;s.paid+=b.paid;s.due+=b.due;s.unknown+=b.configured?0:1;return s;},{net:0,paid:0,due:0,unknown:0});
 const amountText=(v,unknown)=>money(v/100)+(unknown?' (known)':'');
 function renderMonthPicker(reset=false){
  const opts=months(year),annual=data.year===year?data.feeMode==='annual':window.rfCalendar.feeMode(year,'transport')==='annual';
  if(reset||billingMonth&&!opts.includes(billingMonth))billingMonth=year===currentYear()?currentMonth():opts[0];
  if(annual)billingMonth='';$('transportRegisterMonth').disabled=annual;$('transportRegisterMonth').replaceChildren(...(annual?[]:opts.map(m=>new Option(monthLabel(m),m))),new Option(annual?'Annual session':'Whole session (annual contracts)',''));
  $('transportRegisterMonth').value=billingMonth;
  const monthly=!!billingMonth;
  set('transportMonthHint',monthly?'Monthly fee, paid and due for '+monthLabel(billingMonth)+'. Payments first cover the recorded month; excess and late payments settle other unpaid months.':'Whole-session balances are retained for schools with existing annual transport contracts.');
  for(const [id,label] of [['transportTotalNetLabel',monthly?'Monthly net transport fee':'Session net transport fee'],['transportTotalPaidLabel',monthly?'Paid toward month':'Session receipts'],['transportTotalDueLabel',monthly?'Monthly due':'Session due'],['transportRouteNetLabel',monthly?'Monthly net fee':'Session net fee'],['transportRoutePaidLabel',monthly?'Actual route receipts (month)':'Route collected (session)'],['transportRouteDueLabel',monthly?'Monthly due':'Session due'],['transportFeeColumn',monthly?'Monthly Fee (₹)':'Session Fee (₹)'],['transportPaidColumn',monthly?'Paid toward month (₹)':'Student Paid (all routes)'],['transportDueColumn',monthly?'Monthly Due (₹)':'Remaining (₹)']])set(id,label);
 }
 // Student balances and historic route collections are distinct dimensions.
 // One group per route, even when an old route has no current student.
 const groups=()=>{
  const map=new Map();
  const group=(key,name)=>{if(!map.has(key))map.set(key,{key,name:name||'Unassigned route',historyOnly:true,rows:[],collection:{paid:0,receipts:0,students:[]}});return map.get(key);};
  for(const r of data.students){
   const g=group(r.routeKey,r.routeName);
   g.rows.push(r);if(!r.historyOnly)g.historyOnly=false;
  }
  for(const entry of data.routeCollections||[])group(entry.routeKey,entry.routeName);
  for(const entry of (billingMonth?data.monthlyCollections?.[billingMonth]:data.routeCollections)||[]){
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
   $('transportRegisterYear').value=String(year);renderMonthPicker();set('transportStatus',year===data.currentYear?'Current session · route fee is independent from school fee.':'Historical session · saved route and fee snapshots.');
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
  const rows=data.students,tot=sums(rows);set('transportTotalNet',amountText(tot.net,tot.unknown));set('transportTotalPaid',money(tot.paid/100));set('transportTotalDue',amountText(tot.due,tot.unknown));
  const box=$('transportRouteGrid');box.replaceChildren();
  if(!all.length){box.append(node('p','No transport students yet. Mark Transport Yes in Student Database and enter their route address.'));return;}
  for(const g of all){
   const t=sums(g.rows),card=node('button','','option-card fee-folder-card');card.type='button';card.dataset.transportRoute=g.id;
   if(g.rows.some(unread))card.classList.add('fee-payment-unread');
   const top=node('div','','fee-folder-top');top.append(node('span','🚌','fee-folder-icon'),node('span',g.historyOnly?'Past records':routeBadge(g),'fee-badge'));
   const opening=g.rows.reduce((n,r)=>n+cents(r.openingBalance),0);const summary=node('div','','fee-folder-summary');summary.append(node('span','Opening balance: '+money(opening/100),'fee-folder-meta'),node('span',(billingMonth?'Monthly fee (net): ':'Session fee (net): ')+amountText(t.net,t.unknown),'fee-folder-meta'),node('span',(billingMonth?'Paid toward month: ':'Route collected: ')+(billingMonth?money(t.paid/100):money(g.collection.paid)),'fee-pill-paid'),node('span','Due: '+amountText(t.due,t.unknown),'fee-pill-due'));
   card.append(top,node('strong',(g.historyOnly?'Past records · ':'Route: ')+g.name,'fee-folder-title'),node('span',g.rows.length+' student(s) · All classes','fee-folder-meta'),summary);
   card.onclick=()=>{route=g.id;$('transportSearch').value='';render();};box.append(card);
  }
 }
 function rateHint(){
  const monthly=$('transportFeeBasis').value==='monthly';$('transportFeeMonthsLabel').classList.remove('hidden');
  const amount=Number($('transportFeeAmount').value)||0,count=Number($('transportFeeMonths').value)||12;
  const base=monthly?'Monthly route fee per student: '+money(amount)+' · '+count+' chargeable months from '+window.rfCalendar.monthLabel(window.rfCalendar.month)+'. Mid-month transfers keep the old charge for that month; the new rate starts next month.':'Annual route fee: '+money(amount)+' · '+count+' chargeable months from '+window.rfCalendar.monthLabel(window.rfCalendar.month)+' · '+money(Math.floor(amount*100/count)/100)+'/month (final charge adjusts rounding).';
  set('transportRateHint',base+($('rfAutoOpening').checked?' Automatic opening follows eligible months. Manual balances are preserved.':' Opening amounts stay unchanged. Set each balance manually.'));
 }
 function renderDetail(g){
  if(!g){route=null;render();return;}
  set('transportRouteTitle','Route: '+g.name+' — '+(billingMonth?monthLabel(billingMonth):year+'-'+(year+1)));
  const t=sums(g.rows);set('transportStudentCount',String(g.rows.length));set('transportRouteNet',amountText(t.net,t.unknown));set('transportRoutePaid',money(g.collection.paid));$('transportRouteMonthlyPaidCard').classList.toggle('hidden',!billingMonth);set('transportRouteMonthlyPaid',money(t.paid/100));set('transportRouteDue',amountText(t.due,t.unknown));
  const canEdit=year===data.currentYear&&!g.historyOnly&&!!g.key;
  $('transportRateSettings').classList.toggle('hidden',!canEdit);
  set('transportRouteStatus',g.historyOnly?'Past route records and collections are shown below. Current student balances are separate from historical route collections.':!g.key?'Add these students’ addresses in Student Database to configure a route.':year!==data.currentYear?'Previous session: saved fees are read-only; existing payment history remains accessible.':'Route collection is attributed to the original receipt route; student balances include all session payments, even after a route change.');
  if(canEdit){const r=data.rates.find(x=>x.route_key===g.key);$('rfAutoOpening').checked=r?.auto_opening!==false;$('transportFeeBasis').value=r?.basis||'monthly';$('transportFeeAmount').value=r?String(Number(r.rate)):'';$('transportFeeMonths').value=String(r?.basis==='monthly'?r.months:r?.annual_split_months||12);rateHint();}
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
  if(!people.length){const row=node('tr'),cell=node('td','No receipts were issued for this route in the selected period.');cell.colSpan=4;row.append(cell);tbody.append(row);}
 }
 function editMonthlyFee(r,billed){
  if(!billingMonth||r.archived)return;
  const existing=$('transportMonthlyFeeDialog');if(existing?.open)return;existing?.remove();
  const dialog=node('dialog');dialog.id='transportMonthlyFeeDialog';dialog.className='rf-portal-dialog';
  const title=node('h2','Edit Monthly Transport Fee'),desc=node('p',r.studentName+' · '+monthLabel(billingMonth));
  const form=node('form');const label=node('label','Monthly fee (₹)'),input=node('input');input.id='transportMonthlyFeeInput';input.inputMode='decimal';input.required=true;input.value=billed?.configured?String(billed.amount):'';label.append(input);
  const note=node('p','This sets only the selected student and month. Other routes, monthly fees and actual payment receipts are unchanged.'),status=node('p');status.id='transportMonthlyFeeStatus';status.setAttribute('role','status');
  const save=node('button','Save Monthly Fee','btn-primary'),cancel=node('button','Cancel','btn-secondary');save.type='submit';cancel.type='button';form.append(label,note,status,save,cancel);dialog.append(title,desc,form);document.body.append(dialog);
  let busy=false;const y=year,m=billingMonth;cancel.onclick=()=>{if(!busy)dialog.close();};dialog.addEventListener('cancel',e=>{if(busy)e.preventDefault();});dialog.addEventListener('close',()=>dialog.remove(),{once:true});
  form.onsubmit=async e=>{e.preventDefault();if(busy)return;const amount=input.value.trim().replace(/,/g,'');if(!/^\d{1,10}(\.\d{1,2})?$/.test(amount)){status.textContent='Enter a valid monthly fee.';return;}
   busy=true;save.disabled=cancel.disabled=input.disabled=true;status.textContent='Saving…';
   try{await request(encodeURIComponent(r.id)+'/monthly-fee/'+y+'-'+(y+1)+'/'+m.slice(5),{method:'PUT',body:JSON.stringify({amount})});busy=false;dialog.close();await load(true);set('transportRouteStatus','Monthly fee saved. Paid and due updated.');window.dispatchEvent(new Event('resultForge:activity-updated'));}
   catch(e){status.textContent=e.message;busy=false;save.disabled=cancel.disabled=input.disabled=false;}
  };dialog.showModal();input.focus();input.select();
 }
 function renderRows(g){
  const query=$('transportSearch').value.trim().toLowerCase(),body=$('transportTableBody');body.replaceChildren();
  const rows=g.rows.filter(r=>[r.studentName,r.fatherName,r.classSection,r.admitCardNo].some(v=>String(v||'').toLowerCase().includes(query))).sort((a,b)=>String(a.studentName).localeCompare(String(b.studentName)));
  for(const r of rows){
   const tr=node('tr');tr.dataset.studentId=r.id;if(unread(r))tr.classList.add('fee-payment-unread');
   const name=node('td'),title=node('strong',r.studentName||'Unnamed student');
   if(r.historyOnly)title.append(node('small',' · Previous student'));
   if(unread(r))title.append(node('span',(r.unread||1)+' NEW','fee-payment-new-badge'));
   const line=node('div','Class: '+(r.classSection||'Unknown historical class')+(r.archived?' · Deleted student · Archived receipts':' · Father: '+(r.fatherName||'—')));line.style.cssText='font-size:12px;color:var(--text-muted);';
   const history=node('button','Payment History','btn-secondary');history.type='button';history.style.cssText='margin-top:7px;padding:6px 10px;font-size:12px;';
   history.onclick=()=>{mark(r);window.openStudentFeeLedger(r,'transport');};
   name.append(title,line,history);
   const m=monthly(r),b=balance(r),d=node('td',money(billingMonth?m?.discount:r.discount));
   if(!billingMonth&&r.discountMonths?.length){const note=node('small','Months: '+r.discountMonths.map(m=>new Date(2000,Number(m.month)-1,1).toLocaleDateString('en-IN',{month:'short'})).join(', '));note.style.display='block';d.append(note);}
   const due=node('td'),future=!!billingMonth&&billingMonth>currentMonth();
   const dueText=!b.configured?'Monthly fee not set':b.due?(future?'Upcoming ':'DUE ')+money(b.due/100):'₹0 · Paid';
   due.append(node('span',dueText,b.configured&&b.due&&!future?'rf-fee-due-pulse':b.due?'fee-status-due':'fee-status-paid'));
   const fee=node('td',billingMonth?m?.configured?money(m.amount):'Not set':r.configured||r.openingBalance?money(r.openingBalance):'Not set');
   if(billingMonth&&m?.route&&m.route!==r.routeName)fee.append(node('small',' · Billed route: '+m.route));
   if(billingMonth&&m?.manual)fee.append(node('small',' · Manually set'));
   if(billingMonth&&!r.archived){const edit=node('button','Edit Monthly Fee','btn-secondary');edit.type='button';edit.dataset.editTransportMonth=r.id;edit.style.cssText='display:block;margin-top:6px;padding:5px 8px;font-size:12px';edit.onclick=()=>editMonthlyFee(r,m);fee.append(edit);}

   const opening=node('small','Opening balance: '+money(r.openingBalance));opening.style.cssText='display:block;font-weight:750;margin-top:6px;';fee.append(opening);if(r.previous)fee.append(node('small',(r.previous>0?'Previous dues ':'Prior credit ')+money(Math.abs(r.previous))));
   const paidCell=node('td',money(b.paid/100));if(billingMonth&&m&&cents(m.received)!==b.paid){const note=node('small','Actual receipts in month: '+money(m.received));note.style.display='block';paidCell.append(note);}
   tr.append(node('td',r.admitCardNo||'—'),name,fee,d,paidCell,due);body.append(tr);
  }
  if(!rows.length){const row=node('tr'),cell=node('td','No matching students.');cell.colSpan=6;row.append(cell);body.append(row);}
 }
 $('transportFeeMonths').replaceChildren(...Array.from({length:12},(_,i)=>new Option(String(i+1),String(i+1))));$('transportFeeMonths').value='12';
 $('transportFeeBasis').onchange=rateHint;$('transportFeeAmount').oninput=rateHint;$('transportFeeMonths').onchange=rateHint;
 $('rfAutoOpening').onchange=rateHint;
 $('saveTransportRate').onclick=async()=>{
  const g=groups().find(x=>x.id===route),btn=$('saveTransportRate'),amount=$('transportFeeAmount');
  amount.value=amount.value.trim().replace(/,/g,'');if(saving||!g||!amount.value||!amount.reportValidity())return;
  const autoOpening=$('rfAutoOpening').checked;
  if(!confirm([g.name+' · '+g.rows.length+' students',$('transportRateHint').textContent,'Save this route fee?'].join('\n')))return;
  saving=true;btn.disabled=true;
  try{const result=await request('route-fee',{method:'PUT',body:JSON.stringify({routeKey:g.key,autoOpening,year,basis:$('transportFeeBasis').value,rate:amount.value.trim().replace(/,/g,''),months:Number($('transportFeeMonths').value)})});await load(true);set('transportRouteStatus','Route fee saved. '+result.initialized+' new opening balance(s) initialized. Manual balances preserved.');window.dispatchEvent(new Event('resultForge:activity-updated'));}
  catch(e){set('transportRouteStatus',e.message);}finally{saving=false;btn.disabled=false;}
 };
 $('backTransportRoutes').onclick=()=>{route=null;render();};
 $('transportSearch').oninput=()=>{const g=groups().find(x=>x.id===route);if(g)renderRows(g);};
 $('transportRegisterMonth').onchange=()=>{billingMonth=$('transportRegisterMonth').value;renderMonthPicker();render();};
 $('transportRegisterYear').onchange=()=>{year=Number($('transportRegisterYear').value);renderMonthPicker(true);route=null;$('transportRouteGrid').textContent='Loading routes…';load();};
 window.openTransportRegister=()=>{
  const user=sessionStorage.getItem('currentUser');if(account!==user){account=user;year=currentYear();billingMonth=currentMonth();data={students:[],rates:[],year,currentYear:year,years:[year]};loaded=false;}
  route=null;view.classList.remove('hidden');$('transportFoldersView').classList.remove('hidden');$('transportDetailView').classList.add('hidden');load();
 };
 window.refreshTransportRegister=force=>load(!!force);
 window.addEventListener('focus',()=>{if(active()&&!view.classList.contains('hidden')&&loaded&&!saving)load(true);});
})();
