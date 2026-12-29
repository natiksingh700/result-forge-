(() => {
'use strict';
const $=id=>document.getElementById(id),form=$('extraFeeForm'),view=$('extraFeeView');
const modes=['Cash','UPI','PhonePe','Google Pay','Paytm','Bank Transfer','Cheque','Card','Other'];
const money=n=>Number(n||0).toLocaleString('en-IN',{style:'currency',currency:'INR',maximumFractionDigits:2,minimumFractionDigits:0});
const create=(tag,text='',cls='')=>{const e=document.createElement(tag);e.textContent=text;if(cls)e.className=cls;return e;};
const day=()=>new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Kolkata',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date());
const start=d=>window.rfCalendar.startYear(d);
const current=()=>start(day())+'-'+(start(day())+1);
const termName=t=>t==='half-yearly'?'Half Yearly':'Yearly';
const active=()=>!$('feeManagerView').classList.contains('hidden')&&!view.classList.contains('hidden');
let type='uniform',year=current(),data={students:[]},selected=null,seq=0,histSeq=0,account=null,saving=false,requestId=null,examDirty=false,materialDirty=false,materialClass=null;
const status=(message,details=false)=>$(details?'extraFeeDetailStatus':'extraFeeStatus').textContent=message;
const api=async(path,method='GET',body)=>{
 const idempotent=method==='PUT'||method==='POST'&&(path==='material/catalog'||path.endsWith('/payments')&&!!body?.requestId);
 return window.rfFeeRequest('/api/extra-fees/'+path,{method,headers:{Authorization:'Bearer '+sessionStorage.getItem('authToken'),'Content-Type':'application/json'},body:body===undefined?undefined:JSON.stringify(body)},{idempotent,onRetry:()=>{if(path==='material/catalog'&&method==='POST')$('materialCatalogStatus').textContent='Connection interrupted. Reconnecting…';else status('Connection interrupted. Reconnecting…',method!=='GET');}});
};
const supplies=window.RFSupplyUI?.create($('extraSupplyPanel'),async(path,method='GET',body)=>window.rfFeeRequest('/api'+path,{method,headers:{Authorization:'Bearer '+sessionStorage.getItem('authToken'),'Content-Type':'application/json'},body:body===undefined?undefined:JSON.stringify(body)},{idempotent:method==='PUT'||!!body?.requestId}),()=>{load(true);if(selected)loadHistory(true);},{admin:true});
// Keep the former fee register out of the inventory workspace. Back restores it.
const syncSupplyBack=()=>{const students=$('extraSupplyPanel').hidden;$('extraSupplyOpen').textContent=students?(type==='uniform'?'Set uniform stock & size-wise fee':'Set material stock & item-wise fee'):'Records & Stock';$('extraAllStudentsOpen').setAttribute('aria-pressed',String(students));$('extraSupplyOpen').setAttribute('aria-pressed',String(!students));};
new MutationObserver(syncSupplyBack).observe($('extraSupplyPanel'),{attributes:true,attributeFilter:['hidden']});

$('extraAllStudentsOpen').onclick=()=>{if(type==='exam')return;supplies?.reset();materialClass=null;closeStudent();$('extraFeeSearch').value='';$('extraFeeClass').value='';render();load(true);view.scrollIntoView({block:'start'});};
$('extraSupplyOpen').onclick=()=>{if(!supplies||type==='exam')return;if(!$('extraSupplyPanel').hidden){supplies.reset();return;}supplies.configure([type],true);$('extraSupplyPanel').scrollIntoView({block:'nearest'});if(type==='uniform'||type==='material')supplies.openStockSettings();};
$('extraSupplyPurchasesOpen').onclick=()=>{if(!supplies||type==='exam')return;supplies.configure([type],true);supplies.openPurchaseRecords();$('extraSupplyPanel').scrollIntoView({block:'nearest'});};
$('materialIssueOpen').onclick=()=>{if(!supplies||type!=='material'||!selected||selected.archived||selected.former||year!==current())return;supplies.configure(['material'],true);supplies.openIssueFor(selected.id);};
$('uniformIssueOpen').onclick=()=>{if(!supplies||type!=='uniform'||!selected||selected.archived||selected.former)return;supplies.configure(['uniform'],true);supplies.openIssueFor(selected.id);};
const title=()=>({uniform:'Uniform Fee',exam:'Examination Fee',material:'Material Fee'})[type];
let materialCatalog=[{name:'Books',items:[]}],catalogSeq=0;
const labelFor=p=>type==='uniform'?'Item: '+(p.uniform_item||'Not recorded')+' · Size '+p.uniform_size+' × '+p.quantity:type==='material'?p.material_category+' · '+p.material_item+' × '+p.quantity:termName(p.exam_term);
const selectedPath=()=>type+'/'+encodeURIComponent(selected.id);
const materialKey=s=>s.class||'__unknown__',materialLabel=k=>k==='__unknown__'?'Class not recorded':k;
const rows=()=>data.students.filter(s=>(type==='material'?(materialClass===null||materialKey(s)===materialClass):(!$('extraFeeClass').value||s.class===$('extraFeeClass').value))&&[s.name,s.class,s.admission,s.father].join(' ').toLowerCase().includes($('extraFeeSearch').value.trim().toLowerCase()));
const termDue=info=>info.amount==null?0:Math.max(0,Math.round((Number(info.amount)-Number(info.paid))*100)/100);
function makeDueBadge(info){
 const due=termDue(info),badge=create('span',due>0?'DUE '+money(due):info.amount==null?'Fee not set':info.paid>info.amount?'Paid · Credit '+money(info.paid-info.amount):'Paid',due>0?'rf-fee-due-pulse':'rf-fee-term-state');
 return badge;
}
function termCell(info){
 const td=create('td');td.append(create('strong',money(info.paid)),create('small',' collected'));
 if(info.amount!==null)td.append(create('div','Fee '+money(info.amount)));
 td.append(makeDueBadge(info));return td;
}
const uniformDue=s=>s.uniformAmount==null?null:Math.max(0,Math.round((Number(s.uniformAmount)-Number(s.paid))*100)/100);
const uniformBadge=s=>{const due=uniformDue(s);return create('span',due==null?'No issued balance':due>0?'DUE '+money(due):'Paid',due>0?'rf-fee-due-pulse':'rf-fee-term-state');};
const materialDue=s=>s.openingBalance==null?null:Math.max(0,Math.round((Number(s.openingBalance)-Number(s.materialPaid))*100)/100);
function materialBalanceBadge(s){
 const due=materialDue(s);return create('span',due==null?'Opening balance not set':due>0?'DUE '+money(due):'Paid',due>0?'rf-fee-due-pulse':'rf-fee-term-state');
}
function renderMaterialFolders(){
 const show=type==='material'&&materialClass===null&&!selected;
 $('materialClassFolders').classList.toggle('hidden',!show);
 $('extraFeeTableBox').classList.toggle('hidden',!!selected||show);
 $('materialClassBar').classList.toggle('hidden',type!=='material'||materialClass===null||!!selected);
 $('extraFeeClass').closest('label').classList.toggle('hidden',type==='material');
 $('extraFeeSearch').closest('label').classList.toggle('hidden',show);
 if(type==='material'&&materialClass!==null)$('materialClassTitle').textContent='Class: '+materialLabel(materialClass);
 if(!show)return;
 const grid=$('materialClassGrid');grid.replaceChildren();
 const groups=new Map();for(const r of data.students){const k=materialKey(r);if(!groups.has(k))groups.set(k,[]);groups.get(k).push(r);}
 for(const [k,people] of [...groups].sort(([a],[b])=>materialLabel(a).localeCompare(materialLabel(b),undefined,{numeric:true}))){
  const card=create('button','','option-card fee-folder-card');card.type='button';card.dataset.materialClass=k;
  const paid=people.reduce((n,r)=>n+Math.round(Number(r.materialPaid)*100),0)/100,due=people.reduce((n,r)=>n+Math.round(Number(materialDue(r)||0)*100),0)/100;
  card.append(create('span','📁','fee-folder-icon'),create('strong','Class: '+materialLabel(k),'fee-folder-title'),create('span',people.length+' student(s)','fee-folder-meta'),create('span','Paid '+money(paid),'fee-pill-paid'));
  if(due>0)card.append(create('span','DUE '+money(due),'rf-fee-due-pulse'));
  card.onclick=()=>{materialClass=k;$('extraFeeSearch').value='';render();};grid.append(card);
 }
 if(!groups.size)grid.append(create('p','No students in this session.'));
}
function render(){
 const visible=rows(),head=create('tr');
 for(const name of type==='material'?['Admission no.','Student','Opening Balance','Paid (all materials)','Due']:type!=='exam'?['Admission no.','Student','Receipts','Quantity','Total collected','Opening balance / Due']:['Admission no.','Student','Half Yearly','Yearly','Total collected'])head.append(create('th',name));
 $('extraFeeHead').replaceChildren(head);const body=$('extraFeeRows');body.replaceChildren();
 for(const s of visible){
  const tr=create('tr');tr.dataset.extraStudent=s.id;
  const name=create('td'),btn=create('button',type==='material'?'Open student':'Payment History','btn-secondary');btn.type='button';btn.style.cssText='margin-top:6px;padding:6px 10px;font-size:12px';btn.onclick=()=>openStudent(s);
  name.append(create('strong',s.name),create('div','Class: '+(s.class||'Unknown historical class')+(s.archived?' · Deleted student · Archived receipts':s.former?' · Former student':'')),btn);
  if(type==='material'){const due=create('td');due.append(materialBalanceBadge(s));tr.append(create('td',s.admission||'—'),name,create('td',s.openingBalance==null?'Not set':money(s.openingBalance)),create('td',money(s.materialPaid)),due);}
  else {tr.append(create('td',s.admission||'—'),name,...(type!=='exam'?[create('td',String(s.count)),create('td',String(s.uniformIssuedQuantity??s.quantity))]:[termCell(s.terms['half-yearly']),termCell(s.terms.yearly)]),create('td',money(s.paid)));if(type==='uniform'){const td=create('td');if(s.uniformAmount!=null)td.append(create('div',money(s.uniformAmount)));td.append(uniformBadge(s));tr.append(td);}}
  body.append(tr);
 }
 if(!visible.length){const tr=create('tr'),td=create('td','No matching students.');td.colSpan=type==='uniform'?6:5;tr.append(td);body.append(tr);}
 $('extraStudentCount').textContent=visible.length;$('extraFeeCollected').textContent=money(visible.reduce((n,s)=>n+Math.round(s.paid*100),0)/100);
 const due=visible.reduce((n,s)=>n+(type==='material'?Math.round(Number(materialDue(s)||0)*100):type==='uniform'?Math.round(Number(uniformDue(s)||0)*100):Math.round(termDue(s.terms['half-yearly'])*100)+Math.round(termDue(s.terms.yearly)*100)),0)/100;
 $('extraExamDueCard').classList.toggle('hidden',!['exam','material','uniform'].includes(type));$('extraExamDueCard').querySelector('.stat-label').textContent=type==='material'?'Material Fee Due':type==='uniform'?'Uniform Fee Due':'Examination Fee Due';$('extraExamDueTotal').textContent=money(due);$('extraExamDueTotal').classList.toggle('rf-fee-due-pulse',due>0);renderMaterialFolders();
 $('extraExamEarlierSession').classList.toggle('hidden',type!=='exam');$('extraExamSessionInput').max=String(start(day()));
}
async function load(silent=false){
 const v=++seq;if(!silent)status('Loading students…');
 try{
  const category=type==='material'?$('materialCategory').value:'';
  const result=await api(type+'/register?year='+year.slice(0,4)+(category?'&category='+encodeURIComponent(category):''));if(v!==seq)return;if(silent&&JSON.stringify(result)===JSON.stringify(data))return;data=result;year=result.year;
  $('extraFeeYear').replaceChildren(...result.years.map(y=>new Option(y+(y===current()?' (current)':''),y)));$('extraFeeYear').value=year;
  const cls=$('extraFeeClass'),old=cls.value;cls.replaceChildren(new Option('All classes',''),...[...new Set(result.students.map(s=>s.class).filter(Boolean))].sort((a,b)=>a.localeCompare(b,undefined,{numeric:true})).map(c=>new Option(c,c)));cls.value=[...cls.options].some(o=>o.value===old)?old:'';
  render();status('');if(selected){selected=data.students.find(s=>s.id===selected.id)||selected;renderStudent();}
 }catch(e){if(v===seq&&!silent)status(e.message);}
}
const syncReceiptTime=()=>window.rfReceiptTimeLimit(form.elements.paymentDate,form.elements.paymentTime);
form.elements.paymentDate.addEventListener('change',syncReceiptTime);
for(const event of ['focus','input','change'])form.elements.paymentTime.addEventListener(event,syncReceiptTime);
function resetForm(){
 form.reset();requestId=crypto.randomUUID();const today=day(),chosen=type==='exam'||year===current()?today:window.rfCalendar.endDate(year);form.elements.paymentDate.value=chosen;
 form.elements.paymentDate.min=window.rfCalendar.startDate(year);form.elements.paymentDate.max=type==='exam'?today:[today,window.rfCalendar.endDate(year)].sort()[0];
 form.elements.paymentTime.value=window.rfReceiptClock().time;syncReceiptTime();
 for(const [id,field,show] of [['extraSizeLabel','uniformSize',type==='uniform'],['extraQtyLabel','quantity',type!=='exam'],['extraMaterialCategoryLabel','materialCategory',type==='material'],['extraMaterialItemLabel','materialItem',type==='material'],['extraTermLabel','examTerm',type==='exam']]){
  $(id).classList.toggle('hidden',!show);form.elements[field].disabled=!show;form.elements[field].required=show;
 }
 $('extraUniformItemLabel').classList.toggle('hidden',type!=='uniform');form.elements.uniformItem.disabled=type!=='uniform';
 if(type==='material'){renderCatalog();$('extraMaterialCategory').value=$('materialCategory').value||'Books';$('extraMaterialCategory').disabled=!!$('materialCategory').value;syncMaterialItems();}
}
function renderStudent(){
 $('extraFeeStudent').textContent=selected.name;$('extraFeeStudentMeta').textContent='Class: '+(selected.class||'Unknown historical class')+' · '+year+' · Collected '+money(type==='material'?selected.materialPaid:selected.paid)+(selected.archived?' · Archived receipts (mode correction only)':'');
 $('extraExamAmounts').classList.toggle('hidden',type!=='exam'||selected.archived||selected.former&&year===current());
 $('materialOpeningPanel').classList.toggle('hidden',type!=='material');$('materialIssueOpen').classList.toggle('hidden',type!=='material'||selected.archived||selected.former||year!==current());$('materialIssuedHistory').classList.toggle('hidden',type!=='material');
 $('uniformSupplyBalance').classList.toggle('hidden',type!=='uniform');$('uniformIssueOpen').classList.toggle('hidden',type!=='uniform'||selected.archived||selected.former);$('uniformIssuedHistory').classList.toggle('hidden',type!=='uniform');if(type==='uniform'){$('uniformSupplyBalance').replaceChildren(create('strong','Opening balance: '+(selected.uniformAmount==null?'Not set':money(selected.uniformAmount))),create('span','Paid: '+money(selected.paid)),uniformBadge(selected));}
 if(type==='material'){
  if(!materialDirty)$('materialOpeningAmount').value=selected.openingBalance??'';
  $('materialSaveOpening').disabled=!!selected.archived||selected.former&&year===current()||saving;
  $('materialOpeningAmount').disabled=!!selected.archived||selected.former&&year===current()||saving;
  const root=$('materialOpeningSummary');root.replaceChildren();
  for(const [label,value] of [['Opening Balance',selected.openingBalance==null?'Not set':money(selected.openingBalance)],['Paid',money(selected.materialPaid)]]){const item=create('div');item.append(create('strong',label),create('span',value));root.append(item);}
  const due=create('div');due.append(create('strong','Remaining'),materialBalanceBadge(selected));root.append(due);
 }

 if(!examDirty){$('extraHalfAmount').value=selected.terms['half-yearly'].amount??'';$('extraYearAmount').value=selected.terms.yearly.amount??'';}
 $('extraExamSessionLabel').textContent=year;const dueBox=$('extraExamStudentDue');dueBox.replaceChildren();for(const term of ['half-yearly','yearly']){const item=create('div');const info=selected.terms[term];item.append(create('strong',termName(term)),create('span','Fee: '+(info.amount==null?'Not set':money(info.amount))),create('span','Received: '+money(info.paid)),makeDueBadge(info));dueBox.append(item);}
 form.classList.toggle('hidden',selected.archived||selected.former&&year===current());
 $('extraFeeFormTitle').classList.toggle('hidden',selected.archived||selected.former&&year===current());
 $('extraFeeFormTitle').textContent=type==='uniform'?'Record uniform payment only (stock unchanged)':type==='material'?'Record material payment only (stock unchanged)':'Record examination payment for '+year+' (actual receipt date)';
}
function openStudent(s){
 selected=s;examDirty=false;materialDirty=false;renderMaterialFolders();$('extraFeeDetail').classList.remove('hidden');$('extraFeeTableBox').classList.add('hidden');renderStudent();resetForm();status('',true);loadHistory();
 $('extraFeeDetail').scrollIntoView({block:'start'});
}
function closeStudent(){
 selected=null;examDirty=false;materialDirty=false;histSeq++;$('extraFeeDetail').classList.add('hidden');$('extraFeeTableBox').classList.remove('hidden');renderMaterialFolders();
}
function print(p){
 return window.rfProfessionalReceipt({...p,type});
}
async function deleteUniformSale(i,receipts,button){
 if(type!=='uniform'||!selected||selected.archived||selected.former&&year===current())return;
 const linked=receipts.filter(p=>p.issue_id===i.id),paid=linked.reduce((n,p)=>n+Number(p.amount),0);
 if(!confirm('Delete the entire sale of '+i.item+' · Size '+Number(i.size)+' × '+i.quantity+'? This removes the charge '+money(i.amount)+' and '+linked.length+' linked receipt(s) totaling '+money(paid)+', and returns '+i.quantity+' pieces to stock. Other receipts stay unchanged. This cancels a record; it does not send a bank refund.'))return;
 button.disabled=true;
 try{
  await window.rfFeeRequest('/api/supply/uniform/void-sale',{method:'PUT',headers:{Authorization:'Bearer '+sessionStorage.getItem('authToken'),'Content-Type':'application/json'},body:JSON.stringify({issueId:i.id,expectedReceiptIds:linked.map(p=>p.id)})},{idempotent:true});
  window.dispatchEvent(new Event('resultForge:activity-updated'));await Promise.all([load(),loadHistory(true),supplies?.refresh(true)]);status('Uniform sale deleted. Linked receipts, charge and stock updated.',true);
 }catch(e){if(e.status===409)await loadHistory(true);status(e.message,true);button.disabled=false;}
}
function voidSaleButton(i,receipts){const b=create('button','Delete sale + receipts','btn-danger');b.type='button';b.dataset.voidUniformSale=i.id;b.disabled=selected.archived||selected.former&&year===current();b.onclick=()=>deleteUniformSale(i,receipts,b);return b;}
async function loadHistory(silent=false){
 if(!selected)return;const v=++histSeq,path=selectedPath(),box=$('extraFeeHistory');if(!silent)box.textContent='Loading payment history…';
 try{
  const result=await api(path);if(v!==histSeq)return;if(result.archived&&!selected.archived){selected.archived=true;renderStudent();}
  const uniformItems=(result.uniformIssues||[]).filter(i=>i.academic_year===year);
  if(type==='uniform'){const target=$('uniformIssuedHistory'),items=uniformItems;target.replaceChildren(create('h4','Issued uniforms · '+year));for(const i of items){const row=create('article','','supply-card');row.append(create('strong',i.item+' · Size '+Number(i.size)+' × '+i.quantity+' · '+money(i.amount)),create('small',(i.issued_unit_price==null?'Recorded issue total':money(i.issued_unit_price)+' per piece at issue')+' · '+new Date(i.issued_at).toLocaleDateString('en-IN',{timeZone:'Asia/Kolkata'})),voidSaleButton(i,result.payments));target.append(row);}if(!items.length)target.append(create('p','No uniform stock issues in this session.'));}
  if(type==='material'){const target=$('materialIssuedHistory'),items=(result.materialIssues||[]).filter(i=>i.academic_year===year&&(!$('materialCategory').value||i.category===$('materialCategory').value));target.replaceChildren(create('h4','Issued materials · '+year));for(const i of items){const row=create('article','','supply-card');row.append(create('strong',i.category+' · '+i.item+' × '+i.quantity+' · '+money(i.amount)),create('small',(i.issued_unit_price==null?'Recorded issue total':money(i.issued_unit_price)+' per piece at issue')+' · '+new Date(i.issued_at).toLocaleDateString('en-IN',{timeZone:'Asia/Kolkata'})));target.append(row);}if(!items.length)target.append(create('p','No material stock issues in this session.'));}
  const payments=result.payments.filter(p=>p.academic_year===year&&(type!=='material'||!$('materialCategory').value||p.material_category===$('materialCategory').value));box.replaceChildren();
  const groups=new Map();for(const p of payments){const m=type==='material'?'all':String(p.payment_date).slice(0,7);if(!groups.has(m))groups.set(m,[]);groups.get(m).push(p);}
  if(!groups.size)box.append(create('p','No payments in this session.'));
  for(const [month,list] of groups){const details=create(type==='material'?'section':'details');if(type==='material')details.append(create('h4','Payments · '+money(list.reduce((n,p)=>n+Number(p.amount),0))));else{details.open=true;details.append(create('summary',new Date(month+'-01T12:00:00').toLocaleDateString('en-IN',{month:'long',year:'numeric'})+(month>=year.slice(5)+'-04'?' · Late receipt':'')+' · '+money(list.reduce((n,p)=>n+Number(p.amount),0))));}
   for(const p of list){const item=create('div','','extra-history-row');item.dataset.extraReceipt=p.id;
    const text=create('div');text.append(create('strong',money(p.amount)+' · '+labelFor(p)),create('div',String(p.payment_date).slice(0,10)+' '+p.payment_time+' · '+p.receipt_no),create('small',p.remarks||''));
    const actions=create('div','','extra-history-actions'),mode=create('select');mode.setAttribute('aria-label','Receipt payment mode');for(const m of modes)mode.add(new Option(m,m));mode.value=p.payment_mode;
    mode.onchange=async()=>{mode.disabled=true;try{await api(path+'/payments/'+p.id,'PUT',{paymentMode:mode.value});window.dispatchEvent(new Event('resultForge:activity-updated'));await loadHistory();}catch(e){status(e.message,true);mode.value=p.payment_mode;}finally{mode.disabled=false;}};
    const receipt=create('button','Receipt','btn-secondary');receipt.type='button';receipt.onclick=()=>print(p);
    const sale=type==='uniform'&&uniformItems.find(i=>i.id===p.issue_id);const remove=create('button',sale?'Delete payment only':'Delete','btn-danger');remove.type='button';remove.disabled=selected.archived||selected.former&&year===current();remove.onclick=async()=>{const isExam=type==='exam';const reason=isExam?'Examination fee payment cancelled from Payment History':prompt('Enter the reason for cancelling this receipt.');if(!reason||!reason.trim()||!confirm(isExam?'Cancel '+money(p.amount)+' · '+termName(p.exam_term)+' · '+String(p.payment_date).slice(0,10)+'? This removes the received amount, restores any unpaid fee due, and updates linked totals. This does not send a bank refund.':'Cancel this receipt and update all linked totals?'))return;remove.disabled=true;try{await api(path+'/payments/'+p.id,'DELETE',{reason:reason.trim()});window.dispatchEvent(new Event('resultForge:activity-updated'));await load();await loadHistory();if(isExam)status('Payment cancelled. Received amount and term balance updated.',true);}catch(e){status(e.message,true);remove.disabled=false;}};
    actions.append(mode,receipt);if(!selected.archived&&!(selected.former&&year===current())){const edit=create('button','Edit category','btn-secondary');edit.type='button';edit.dataset.editFeeCategory=p.id;edit.onclick=()=>{const scope=type;window.rfEditFeeCategory({studentId:p.student_id,from:scope,amount:p.amount,date:String(p.payment_date).slice(0,10),year:p.academic_year,receipts:[p.receipt_no]},async result=>{await load();await loadHistory();void window.refreshTransportRegister?.(true);void window.refreshFeeRegisterLedgerTotals?.(true);});};actions.append(edit);}if(sale)actions.append(voidSaleButton(sale,payments));actions.append(remove);
    if(p.hasVoucher){const vp=create('button','Voucher','btn-secondary');vp.type='button';vp.onclick=async()=>{try{const r=await api(path+'/payments/'+p.id+'/voucher'),blob=await (await fetch(r.voucher)).blob(),url=URL.createObjectURL(blob);window.open(url,'_blank');setTimeout(()=>URL.revokeObjectURL(url),60000);}catch(e){status(e.message,true);}};actions.append(vp);}
    item.append(text,actions);details.append(item);
   }box.append(details);
  }
  const reversed=(result.cancelled||[]).filter(p=>p.academic_year===year);
  if(reversed.length){const details=create('details');details.append(create('summary','Cancelled receipts · '+reversed.length));
   for(const p of reversed){const row=create('div','','extra-history-row'),label=create('div'),b=create('button','View cancelled receipt','btn-secondary');label.append(create('strong',money(p.amount)+' · '+p.state),create('div',p.receipt_no),create('small',p.reason||''));b.type='button';b.onclick=()=>print(p);row.append(label,b);details.append(row);}box.append(details);}
 }catch(e){if(v===histSeq)box.textContent=e.message;}
}
function syncCatalogItems(){
 const group=materialCatalog.find(g=>g.name===$('materialItemCategory').value);
 $('materialSavedItems').replaceChildren(new Option('Saved items',''),...(group?.items||[]).map(x=>new Option(x,x)));
}
function syncMaterialItems(){
 const group=materialCatalog.find(g=>g.name===$('extraMaterialCategory').value);
 $('extraMaterialItems').replaceChildren(...(group?.items||[]).map(x=>new Option(x,x)));
}
function renderCatalog(){
 for(const [id,all] of [['materialCategory',true],['materialItemCategory',false],['extraMaterialCategory',false]]){
  const el=$(id),prev=el.value;
  el.replaceChildren(...(all?[new Option('All materials','')]:[]),...materialCatalog.map(g=>new Option(g.name,g.name)));
  el.value=[...el.options].some(o=>o.value===prev)?prev:all?'':'Books';
 }
 syncCatalogItems();syncMaterialItems();
}
async function loadCatalog(){
 const v=++catalogSeq;try{const result=await api('material/catalog');if(v!==catalogSeq||type!=='material')return;materialCatalog=result.categories;renderCatalog();}catch(e){if(v===catalogSeq)$('materialCatalogStatus').textContent=e.message;}
}
async function saveCatalog(item){
 if(type!=='material'||saving)return;const category=item?$('materialItemCategory').value:$('materialNewCategory').value.trim(),name=item?$('materialNewItem').value.trim():'';
 if(!category||item&&!name){$('materialCatalogStatus').textContent='Enter a name first.';return;}
 const btn=$(item?'materialSaveItem':'materialSaveCategory');saving=true;btn.disabled=true;
 try{const result=await api('material/catalog','POST',{category,item:name});materialCatalog=result.categories;renderCatalog();const label=materialCatalog.find(g=>g.name.toLowerCase()===category.toLowerCase())?.name||category;
  if(item){$('materialItemCategory').value=label;syncCatalogItems();$('materialNewItem').value='';}
  else{$('materialNewCategory').value='';$('materialCategory').value=label;$('materialItemCategory').value=label;syncCatalogItems();closeStudent();await load();}
  $('materialCatalogStatus').textContent=item?'Item saved. It is now available in the payment dropdown.':'Category saved.';
 }catch(e){$('materialCatalogStatus').textContent=e.retryable?'Connection interrupted. Retry Save Category or Save Item; duplicates will be skipped.':e.message;}finally{saving=false;btn.disabled=false;}
}
$('materialSaveCategory').onclick=()=>saveCatalog(false);$('materialSaveItem').onclick=()=>saveCatalog(true);
$('materialItemCategory').onchange=syncCatalogItems;$('extraMaterialCategory').onchange=()=>{$('extraMaterialItem').value='';syncMaterialItems();};
$('materialCategory').onchange=()=>{closeStudent();load();};
$('extraFeeClose').onclick=closeStudent;
$('extraFeeTransfer').onclick=()=>window.openResultForgeTransfer(type,selected?.id);
$('extraFeeStudentTransfer').onclick=()=>window.openResultForgeTransfer(type,selected?.id);
window.refreshExtraFeeRegister=async scope=>{if(scope!==type||!active())return;if(type==='material')await loadCatalog();await load();if(selected)await loadHistory();};

$('extraFeeClass').onchange=()=>{closeStudent();render();};$('extraFeeSearch').oninput=()=>{closeStudent();render();};
$('extraFeeYear').onchange=()=>{year=$('extraFeeYear').value;materialClass=null;closeStudent();load();};
$('materialBackClasses').onclick=()=>{materialClass=null;$('extraFeeSearch').value='';closeStudent();render();};
$('extraExamSessionGo').onclick=()=>{if(type!=='exam')return;const raw=$('extraExamSessionInput').value,y=Number(raw);if(!/^\d{4}$/.test(raw)||y<1000||y>start(day()))return status('Choose a valid current or earlier session starting year.');year=y+'-'+(y+1);closeStudent();load();};
for(const id of ['extraHalfAmount','extraYearAmount'])$(id).addEventListener('input',()=>{examDirty=true;});

$('extraSaveAmounts').onclick=async()=>{
 if(!selected||saving)return;
 const target=selected,path=selectedPath(),session=year;
 const items=[['half-yearly',$('extraHalfAmount').value],['yearly',$('extraYearAmount').value]].map(([examTerm,value])=>[examTerm,value.trim().replace(/,/g,'')]).filter(([,amount])=>amount!=='');
 if(!items.length)return status('Enter at least one term fee.',true);
 if(items.some(([,amount])=>!/^\d{1,10}(\.\d{1,2})?$/.test(amount)))return status('Enter valid non-negative amounts with up to two decimal places.',true);
 saving=true;$('extraSaveAmounts').disabled=$('extraHalfAmount').disabled=$('extraYearAmount').disabled=true;status('Saving session fees…',true);
 try{
  const result=await api(path+'/amounts','PUT',{academicYear:session,amounts:items.map(([examTerm,amount])=>({examTerm,amount}))});
  window.dispatchEvent(new Event('resultForge:activity-updated'));
  if(selected===target&&year===session){for(const row of result.fees)selected.terms[row.exam_term].amount=Number(row.amount);examDirty=false;renderStudent();render();status('✓ Term fees saved for '+session+'.',true);}
  if(year===session&&type==='exam')load();
 }catch(e){if(selected===target&&year===session)status(e.message,true);}
 finally{saving=false;$('extraSaveAmounts').disabled=$('extraHalfAmount').disabled=$('extraYearAmount').disabled=false;}
};
$('materialOpeningAmount').oninput=()=>{materialDirty=true;};
$('materialSaveOpening').onclick=async()=>{
 if(type!=='material'||!selected||saving)return;
 const target=selected,session=year,path=selectedPath(),input=$('materialOpeningAmount'),btn=$('materialSaveOpening'),amount=input.value.trim().replace(/,/g,'');
 if(!/^\d{1,10}(\.\d{1,2})?$/.test(amount))return status('Enter a valid opening balance.',true);
 saving=true;btn.disabled=input.disabled=true;status('Saving opening balance…',true);
 try{const r=await api(path+'/balance','PUT',{academicYear:session,amount});window.dispatchEvent(new Event('resultForge:activity-updated'));if(selected===target&&year===session){selected.openingBalance=Number(r.balance.amount);materialDirty=false;renderStudent();render();status('✓ Opening balance saved.',true);}if(type==='material'&&year===session)load();}
 catch(e){if(selected===target&&year===session)status(e.message,true);}
 finally{saving=false;btn.disabled=input.disabled=false;}
};
form.onsubmit=async e=>{
 e.preventDefault();if(!selected||saving||!form.reportValidity())return;const path=selectedPath(),payload=Object.fromEntries(new FormData(form));if(type==='exam')payload.academicYear=year;if(type==='material')payload.materialCategory=$('extraMaterialCategory').value;delete payload[''];payload.requestId=requestId;
 if(!(Number(payload.amount)>0))return status('Enter a payment greater than zero.',true);
 saving=true;const button=form.querySelector('button[type=submit]');button.disabled=true;status('Saving…',true);
 try{
  const file=$('extraVoucher').files[0];if(file){if(file.size>8*1024*1024)throw Error('Voucher must be under 8 MB.');payload.voucherData=await new Promise((resolve,reject)=>{const f=new FileReader();f.onload=()=>resolve(f.result);f.onerror=reject;f.readAsDataURL(file);});}
  const r=await api(path+'/payments','POST',payload);
  window.dispatchEvent(new Event('resultForge:activity-updated'));
  if(selected&&selectedPath()===path){
    resetForm();status('Saved · '+r.payment.receipt_no+' · Updating totals…',true);
    // Confirm the committed receipt immediately; keep earlier history visible.
    await Promise.all([load(),loadHistory(true),...(type==='material'?[loadCatalog()]:[])]);
    if(selected&&selectedPath()===path)status('Payment saved · '+r.payment.receipt_no,true);
  }
 }catch(e){status(e.message||'Payment could not be confirmed. Retry the same entry.',true);}finally{button.disabled=false;saving=false;}
};
window.openExtraFeeRegister=t=>{
 const user=sessionStorage.getItem('currentUser');if(account!==user||type!==t){account=user;year=current();data={students:[]};materialCatalog=[{name:'Books',items:[]}];$('materialCategory').value='';}
 type=t;supplies?.reset();$('extraAllStudentsOpen').classList.toggle('hidden',type==='exam');$('extraSupplyOpen').classList.toggle('hidden',type==='exam');$('extraSupplyPurchasesOpen').classList.toggle('hidden',type==='exam');$('extraSupplyOpen').textContent=type==='uniform'?'Set uniform stock & size-wise fee':'Set material stock & item-wise fee';materialClass=null;catalogSeq++;closeStudent();view.classList.remove('hidden');$('materialCatalogPanel').classList.toggle('hidden',type!=='material');if(type==='material'){renderCatalog();loadCatalog();}$('extraFeeTitle').textContent=title();$('extraFeeHint').textContent=type==='uniform'?'Set size-wise stock and per-piece fee above. Open a student to issue uniforms at the saved rate, or record a payment against the existing due.':type==='material'?'Set Books, Notebooks, Diary or other stock at item-wise rates. Open a student to issue material or record a payment against the existing balance. No monthly folders.':'All students in one list. Half Yearly and Yearly examination fees are tracked separately for each academic session.';
 $('extraFeeSearch').value='';$('extraFeeClass').value='';render();load();
};
window.addEventListener('focus',()=>{if(active()&&!saving){load();if(selected)loadHistory();}});
setInterval(()=>{if(active()&&!document.hidden&&!saving&&!materialDirty&&!examDirty){load(true);if(selected)loadHistory(true);}},15000);
})();
