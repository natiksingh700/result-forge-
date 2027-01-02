/* ResultForge installed Android app: dedicated navigation and mobile workspace.
   All existing school views, forms and server operations remain the source of truth. */
(() => {
 'use strict';
 if (!document.documentElement.classList.contains('rf-android-app')) return;
 const $=id=>document.getElementById(id);
 const icons={
  home:'<path d="M3 10.5 12 3l9 7.5V21h-6v-7H9v7H3z"/>',
  students:'<path d="m2 9 10-5 10 5-10 5zM6 11v6c3 3 9 3 12 0v-6M22 9v6"/>',
  fees:'<rect x="3" y="5" width="18" height="15" rx="3"/><path d="M3 9h18m-5 6h3M7 5V3h10v2"/>',
  accounts:'<path d="M4 20V4m0 16h17M8 16v-4m5 4V8m5 8V4"/>',
  staff:'<circle cx="9" cy="8" r="3"/><path d="M3 20v-3a6 6 0 0 1 12 0v3M16 5a3 3 0 0 1 0 6m2 3a5 5 0 0 1 3 5"/>',
  more:'<circle cx="5" cy="12" r="1.4"/><circle cx="12" cy="12" r="1.4"/><circle cx="19" cy="12" r="1.4"/>',
  back:'<path d="m15 18-6-6 6-6"/>', arrow:'<path d="m9 18 6-6-6-6"/>',
  plus:'<path d="M12 5v14M5 12h14"/>', attendance:'<rect x="4" y="5" width="16" height="16" rx="2"/><path d="M8 3v4m8-4v4M4 10h16m-12 5 3 3 5-5"/>',
  doc:'<path d="M6 3h8l4 4v14H6zM14 3v5h4M9 12h6m-6 4h6"/>',
  bus:'<rect x="4" y="3" width="16" height="16" rx="4"/><path d="M4 11h16M7 19v2m10-2v2M8 15h.1m8-.1h.1"/>',
  shirt:'<path d="m8 3-5 4 3 5 3-2v11h6V10l3 2 3-5-5-4c-1 4-7 4-8 0z"/>',
  book:'<path d="M3 4h7l2 3 2-3h7v17h-7l-2-2-2 2H3zM12 7v12"/>',
  profile:'<circle cx="12" cy="8" r="4"/><path d="M4 21v-2a8 8 0 0 1 16 0v2"/>',
  theme:'<path d="M20 15A9 9 0 0 1 9 4a9 9 0 1 0 11 11z"/>',
  logout:'<path d="M13 4H5v16h8m-1-8h9m-3-3 3 3-3 3"/>',
  history:'<path d="M3 11a9 9 0 1 1 3 7m-3-7V5m0 6h6m3-4v5l3 2"/>',
  chat:'<path d="M4 17a10 10 0 1 1 4 4l-6 1zM8 10h8M8 14h5"/>',
  school:'<path d="m2 10 10-7 10 7M4 10v11h16V10M9 21v-6h6v6M12 8v3"/>'
 };
 function icon(n){return '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">'+(icons[n]||icons.doc)+'</svg>';}
 const groups={
  home:{title:'Home',icon:'home',description:'School workspace'},
  students:{title:'Students',icon:'students',description:'Admissions, results and school documents',items:[
   ['tabManageBtn','Student database','Add, edit and find students','students'],
   ['navStudentAttendanceBtn','Student attendance','Review class-wise daily attendance','attendance'],
   ['tabGenerateBtn','Generate results','Marks, grades and report cards','doc'],
   ['navStaffMarksBtn','Staff-uploaded Results','Review marks and generate results','doc'],
   ['navShowAdmitCardBtn','Generate admit cards','Prepare exam admit cards','doc'],
   ['navShowSavedResultsBtn','Saved results','Browse and print past results','book'],
   ['navShowSavedAdmitsBtn','Saved admit cards','Open saved exam cards','book'],
   ['tcOpen','Transfer certificate','Issue and print student TCs','doc'],
   ['gateOpen','Gate pass','Prepare a student exit pass','doc']
  ]},
  fees:{title:'Fees',icon:'fees',description:'Choose which type of fee to manage',items:[
   ['navShowFeeManagerBtn','School fee','Class-wise fees, receipts and dues','fees'],
   ['navFamilyFeeBtn','Family Fee','Combined sibling fee and receipts','fees'],
   ['navLastYearDueBtn','Last Year Due','Previous session outstanding and payment receipts','fees'],
   ['navShowTransportBtn','Transportation fee','Routes, monthly charges and payments','bus'],
   ['navShowUniformBtn','Uniform fee','Sizes, purchases and receipts','shirt'],
   ['navShowExamBtn','Examination fee','Half-yearly and yearly exam payments','doc'],
   ['navShowMaterialBtn','Material fee','Books and other materials','book']
  ]},
  accounts:{title:'Accounts',icon:'accounts',description:'School money and financial reports',items:[
   ['navShowReportBtn','Daily Reports & Entry','Income, expenses, salary and ledgers','fees'],
   ['navShowProfitLossBtn','Loss & profit','Monthly and yearly financial performance','accounts']
  ]},
  staff:{title:'Staff',icon:'staff',description:'Manage staff and attendance',items:[
   ['navStaffRulesBtn','Attendance rules & school timings','Opening, closing and full/half-day rules','attendance'],
   ['navStaffDatabaseBtn','Staff database','Staff details and face enrollment','staff'],
   ['navStaffAttendanceBtn','Staff attendance','Camera attendance, calendar and history','attendance'],
   ['navDriverLocationBtn','Driver Location','Live GPS shared by on-duty drivers','bus'],
   ['navStaffReportsBtn','Staff reports','Daily class and subject teaching reports','doc'],
   ['navClassHomeworkBtn','Class homework','Submitted and pending class subjects','doc']
  ]},
  more:{title:'More',icon:'more',description:'School account, documents and settings',items:[
   ['rfInbox','WhatsApp Inbox','Fee reminders and parent messages','chat'],
   ['navNoticeBoardBtn','Notice Board','Post school announcements','doc'],
   ['navShowActivityHistoryBtn','History & activity','Review edits and recorded events','history'],
   ['tcOpen','Transfer certificate','Create and print TCs','doc'],
   ['gateOpen','Gate pass','Create and print passes','doc'],
   ['instName','Institution details','School name, logo and signature','school'],
   ['themeToggleBtn','Appearance','Switch between light and dark theme','theme'],
   ['rfCheckUpdate','Check for updates','Check for new features or a new APK','history'],
   ['logoutBtn','Sign out','Return to the secure login screen','logout']
  ]}
 };
 const lookup=new Map();
 for(const [group,info] of Object.entries(groups))for(const item of info.items||[])if(!lookup.has(item[0]))lookup.set(item[0],{group,title:item[1]});
 lookup.set('userProfileWidget',{group:'more',title:'Account Settings'});
 const app=$('mainAppWrapper'),nav=$('portalNav'),workspace=app.querySelector('.app-container'),header=app.querySelector('.workspace-header');
 let group='home',mode='hub',wasLoggedIn=false,hub,bottom,title,school,back,avatar,updateBanner,bodyObserver,raf=0;
 const node=(tag,cls,text)=>{const n=document.createElement(tag);if(cls)n.className=cls;if(text!==undefined)n.textContent=text;return n;};
 const visible=el=>el&&!el.hidden&&el.getClientRects().length>0;
 function control(text,ico,fn,cls='rf-app-icon-btn'){
  const b=node('button',cls);b.type='button';b.setAttribute('aria-label',text);b.innerHTML=icon(ico);b.addEventListener('click',fn);return b;
 }
 function card(label,desc,ico,fn,cls='rf-app-list-item'){
  const b=node('button',cls);b.type='button';b.dataset.icon=ico;
  const glyph=node('span','rf-app-glyph');glyph.innerHTML=icon(ico);
  const copy=node('span','rf-app-card-copy');copy.append(node('strong','',label),node('small','',desc));
  const arrow=node('span','rf-app-chevron');arrow.innerHTML=icon('arrow');
  b.append(glyph,copy,arrow);b.addEventListener('click',fn);return b;
 }
 function trigger(id){const target=$(id);if(!target)return;const old=nav.inert;nav.inert=false;target.click();nav.inert=old;}
 function updateHeader(){
  const active=nav.querySelector('[aria-current="page"]')?.id;
  const info=lookup.get(active);
  if(mode==='workspace'&&info)group=info.group;
  title.textContent=mode==='workspace'?(info?.title||groups[group].title):group==='home'?(window.rfBrand?.name||'VidyaAxis'):groups[group].title;
  school.textContent=$('schoolName').textContent.trim()||'School workspace';
  back.hidden=mode==='hub'&&group==='home';
  avatar.hidden=!back.hidden;
  for(const b of bottom.querySelectorAll('button')){const on=b.dataset.group===group;b.setAttribute('aria-current',on?'page':'false');b.classList.toggle('current',on);}
 }
 function clearWorkspace(){if(app.classList.contains('drawer-open'))$('closeNav').click();trigger('tabManageBtn');}
 function showHub(key,{reset=true}={}){
  if(!groups[key])key='home';mode='hub';group=key;app.dataset.rfAppPage='hub';
  if(reset)clearWorkspace();
  renderHub();updateHeader();window.scrollTo(0,0);
 }
 function open(id){
  if(id==='themeToggleBtn'){trigger(id);return;}
  if(id==='rfCheckUpdate'){window.RFCheckAppUpdate?.();return;}
  if(id==='logoutBtn'){trigger(id);return;}
  if(['rfInbox','tcOpen','gateOpen'].includes(id)){trigger(id);return;}
  mode='workspace';app.dataset.rfAppPage='workspace';
  if(id==='instName'){trigger('tabGenerateBtn');const toggle=$('rfInstitutionSettings')?.querySelector('.rf-app-settings-toggle');if(toggle?.getAttribute('aria-expanded')==='false')toggle.click();requestAnimationFrame(()=>$('instName').scrollIntoView({block:'center'}));}
  else if(id==='newStudent'){trigger('tabManageBtn');$('newStudent').click();}
  else trigger(id);
  updateHeader();if(id!=='instName')window.scrollTo(0,0);scheduleTables();
 }
 function addToolSearch(){
  const wrap=node('section','rf-app-tool-search');const label=node('label','rf-app-search-label','Find a tool');label.htmlFor='rfAppToolSearch';
  const field=node('div','rf-app-search-field'),glyph=node('span','rf-app-search-glyph');glyph.innerHTML='<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><circle cx="10.5" cy="10.5" r="6.5"/><path d="m16 16 4 4"/></svg>';
  const input=node('input');input.id='rfAppToolSearch';input.type='search';input.placeholder='Search fees, receipts, attendance…';input.autocomplete='off';input.setAttribute('aria-controls','rfAppToolResults');
  const results=node('div','rf-app-search-results');results.id='rfAppToolResults';results.hidden=true;const status=node('p','rf-app-search-status');status.setAttribute('role','status');status.hidden=true;
  const all=[...new Map(Object.values(groups).flatMap(g=>g.items||[]).map(i=>[i[0],i])).values()].filter(i=>i[0]!=='logoutBtn');
  const sorted=()=>{
   const q=input.value.trim().toLowerCase(),tokens=q.split(/\s+/).filter(Boolean);results.replaceChildren();results.hidden=!q;status.hidden=!q;if(!q){status.textContent='';return;}
   const found=all.filter(([id,title,desc])=>tokens.every(t=>(title+' '+desc+' '+(lookup.get(id)?.group||'')).toLowerCase().includes(t)));
   status.textContent=found.length?found.length+' matching tool'+(found.length===1?'':'s'):'No tools found. Try a different word.';
   for(const [id,title,desc,ico] of found){const b=card(title,desc,ico,()=>open(id));b.dataset.rfRoute=id;results.append(b);}
  };
  input.addEventListener('input',sorted);input.addEventListener('search',sorted);
  field.append(glyph,input);wrap.append(label,field,status,results);hub.append(wrap);
 }
 function home(){
  const hero=node('section','rf-app-hero');
  hero.append(node('span','rf-app-eyebrow','SCHOOL ADMIN • WORKSPACE'),node('h1','rf-app-home-school',$('schoolName').textContent.trim()||'Your school'),node('p','','Everything you need to run your school, in one place.'),node('span','rf-app-date',$('schoolDate').textContent||''));
  hub.append(hero);
  const stats=node('section','rf-app-stats');
  for(const [id,label] of [['statTotalStudents','Students'],['statTotalClasses','Classes'],['statTotalResults','Results']]){
   const stat=node('div');const value=node('strong','rf-app-stat-value',$(id)?.textContent||'—');value.dataset.rfStat=id;stat.append(value,node('span','',label));stats.append(stat);
  }hub.append(stats);
  addToolSearch();
  hub.append(node('h2','rf-app-section-title','Quick actions'));
  const quick=node('div','rf-app-quick');
  for(const [id,label,desc,ico] of [['newStudent','Add student','Admissions','plus'],['navShowFeeManagerBtn','Collect fees','School fees','fees'],['navStaffAttendanceBtn','Attendance','Mark staff','attendance'],['navShowReportBtn','Daily Reports & Entry','Money ledger','accounts'],['navNoticeBoardBtn','Notice Board','School announcements','doc']]){const b=card(label,desc,ico,()=>open(id),'rf-app-quick-card');b.dataset.rfRoute=id;quick.append(b);}
  hub.append(quick,node('h2','rf-app-section-title','School sections'));
  const list=node('div','rf-app-list');
  for(const [key,label,desc] of [['students','Students & academics','Student records, results, admit cards'],['fees','Fee management','School, transport, uniform and other fees'],['accounts','Account section','Daily Reports & Entry, expenses and profit'],['staff','Staff management','Staff database and attendance'],['more','More tools','Documents, history and account']]){
   list.append(card(label,desc,groups[key].icon,()=>showHub(key)));
  }hub.append(list);
 }
 function renderHub(){
  hub.replaceChildren();
  if(group==='home'){home();return;}
  const intro=node('section','rf-app-section-intro');intro.append(node('span','rf-app-eyebrow','YOUR SCHOOL'),node('h1','',groups[group].title),node('p','',groups[group].description));hub.append(intro);
  if(group==='more'){
   const profile=node('button','rf-app-profile');profile.type='button';profile.setAttribute('aria-label','School Admin account settings');profile.addEventListener('click',()=>window.openAccountSettings?.());const picture=node('span','rf-app-glyph');picture.innerHTML=icon('profile');
   const info=node('span','rf-app-card-copy');info.append(node('strong','','School Admin · Settings'),node('small','',$('userEmailText').textContent||''));profile.append(picture,info);hub.append(profile);
  }
  const list=node('div','rf-app-list');for(const [id,label,desc,ico] of groups[group].items){const b=card(label,desc,ico,()=>open(id));b.dataset.rfRoute=id;if(id==='rfInbox'&&$('rfInbox')?.dataset.count)b.querySelector('small').textContent=$('rfInbox').dataset.count+' unread messages';list.append(b);}
  hub.append(list);
 }
 function backAction(){
  if(window.rfInboxBack?.())return true;
  const dialog=[...document.querySelectorAll('dialog[open]')].pop();
  if(dialog){if(typeof dialog.requestClose==='function')dialog.requestClose();else dialog.close();return true;}
  if(mode==='hub'){if(group==='home')return false;showHub('home');return true;}
  if(visible($('moneyReportView'))&&!$('reportBackLabel').hidden){$('reportBack').click();return true;}
  for(const id of ['ledgerBackMonths','ledgerBackYears','ledgerBackClass','extraFeeClose','backTransportRoutes','backToFeeFoldersBtn','backToSavedAdmitClassesBtn','backToSavedAdmitFoldersBtn','backToSavedTermsBtn']){
   const el=$(id);if(visible(el)&&!el.disabled){el.click();window.scrollTo(0,0);return true;}
  }
  showHub(group==='home'?'home':group);return true;
 }
 function scheduleTables(){if(raf)return;raf=requestAnimationFrame(()=>{raf=0;decorateTables();});}
 const tableBodies=['feeTableBody','transportTableBody','transportCollectionRows','extraFeeRows','staffDirectory','staffList','staffRecords'];
 function decorateTables(){
  for(const id of tableBodies){
   const body=$(id),table=body?.closest('table');if(!table||!table.tHead?.rows.length)continue;
   const headers=[...table.tHead.rows[table.tHead.rows.length-1].cells].map(c=>c.textContent.trim());
   table.classList.add('rf-app-record-table');
   for(const row of body.rows){
    const single=row.cells.length===1&&row.cells[0].colSpan>1;
    row.classList.toggle('rf-app-empty-row',single);
    if(single)continue;
    for(let i=0;i<row.cells.length;i++){
     const cell=row.cells[i];cell.dataset.rfLabel=headers[i]||'';
     const isName=/staff \/ id|student name|student at collection|^staff$/i.test(headers[i]||'');
     cell.classList.toggle('rf-app-record-name',isName);
     cell.classList.toggle('rf-app-record-actions',/^action/i.test(headers[i]||''));
    }
   }
  }
 }
 function setupSettings(){
  const result=$('resultForm'),head=result?.querySelector(':scope > h3');
  if(head){const section=node('section','rf-app-settings-panel');section.id='rfInstitutionSettings';result.insertBefore(section,head);let next=head;while(next&&(next===head||next.tagName!=='H3')){const following=next.nextElementSibling;section.append(next);next=following;}}
  for(const [id,label] of [['rfInstitutionSettings','Institution details'],['feeClassSettings','Class fee settings'],['transportRateSettings','Route fee settings'],['materialCatalogPanel','Materials & books catalog']]){
   const panel=$(id);if(!panel)continue;panel.classList.add('rf-app-settings-panel');panel.dataset.rfSettingsFolded='true';
   const toggle=node('button','rf-app-settings-toggle',label);toggle.type='button';toggle.setAttribute('aria-expanded','false');
   toggle.onclick=()=>{const folded=panel.dataset.rfSettingsFolded!=='true';panel.dataset.rfSettingsFolded=String(folded);toggle.setAttribute('aria-expanded',String(!folded));};
   panel.prepend(toggle);
  }
 }
 function setupFolders(){
  const pairs=[['paymentModeSection','paymentModeFolders','Payment modes'],['feeTypeSection','feeTypeFolders','Additional fees'],['expenseFolderSection','expenseFolders','Expense categories'],['personFolderSection','ledgerFolders','Staff & people']];
  for(const [sectionId,contentId,label] of pairs){
   const section=$(sectionId),content=$(contentId);if(!section||!content)continue;
   const btn=node('button','rf-app-folder-toggle');btn.type='button';btn.setAttribute('aria-controls',contentId);
   const set=fold=>{section.dataset.rfFolded=String(fold);btn.setAttribute('aria-expanded',String(!fold));btn.textContent=(fold?'Show ':'Hide ')+label.toLowerCase();};
   btn.addEventListener('click',()=>set(section.dataset.rfFolded!=='true'));
   section.insertBefore(btn,content);set(true);
   document.querySelector('[data-report-jump="'+sectionId+'"]')?.addEventListener('click',()=>set(false),{capture:true});
  }
  // In the native app the toolbar Back button owns root navigation.
  $('reportBack').addEventListener('click',e=>{if(mode==='workspace'&&$('reportBackLabel').hidden){e.stopImmediatePropagation();showHub('accounts');}},{capture:true});
 }
 function synchronize(){
  const loggedIn=!app.classList.contains('hidden');
  if(loggedIn&&!wasLoggedIn){wasLoggedIn=true;showHub('home',{reset:false});}
  else if(!loggedIn&&wasLoggedIn){wasLoggedIn=false;group='home';mode='hub';app.dataset.rfAppPage='hub';}
  if(loggedIn){updateHeader();if(mode==='hub'&&group==='home'){
   const h=hub.querySelector('.rf-app-home-school');if(h)h.textContent=$('schoolName').textContent.trim()||'Your school';
   const d=hub.querySelector('.rf-app-date');if(d)d.textContent=$('schoolDate').textContent||'';
   for(const s of hub.querySelectorAll('[data-rf-stat]'))s.textContent=$(s.dataset.rfStat)?.textContent||'—';
  }}
 }
 function build(){
  if(!app||!workspace)return;
  hub=node('main','rf-app-hub no-print');hub.id='rfAppHub';header.after(hub);
  bottom=node('nav','rf-app-bottom no-print');bottom.id='rfAppBottom';bottom.setAttribute('aria-label','App navigation');
  for(const key of ['home','students','fees','accounts','staff']){
   const g=groups[key],b=node('button','rf-app-tab');b.type='button';b.dataset.group=key;b.innerHTML=icon(g.icon);b.append(node('span','',g.title));b.addEventListener('click',()=>showHub(key));bottom.append(b);
  }app.append(bottom);
  const top=node('div','rf-app-header');back=control('Back','back',backAction);avatar=node('img','rf-app-logo');avatar.src=window.rfBrand?.logo||'school-mark.svg';avatar.alt='';
  const text=node('div','rf-app-header-copy');title=node('strong','',window.rfBrand?.name||'VidyaAxis');school=node('small','','School workspace');text.append(title,school);
  const more=control('More tools','more',()=>showHub('more'));
  top.append(back,avatar,text);if(window.RFAppTheme)top.append(window.RFAppTheme.makeButton());top.append(more);header.prepend(top);
  app.classList.add('rf-app-ready');
  window.RFAndroidBack=backAction;
  window.RFOpenAccountSettings=()=>open('userProfileWidget');
  setupFolders();setupSettings();
  new MutationObserver(synchronize).observe(app,{attributes:true,attributeFilter:['class']});
  new MutationObserver(synchronize).observe(nav,{subtree:true,attributes:true,attributeFilter:['aria-current']});
  for(const id of ['schoolName','schoolDate','statTotalStudents','statTotalClasses','statTotalResults'])new MutationObserver(synchronize).observe($(id),{childList:true,characterData:true,subtree:true});
  bodyObserver=new MutationObserver(scheduleTables);bodyObserver.observe(workspace,{childList:true,subtree:true});scheduleTables();synchronize();
 }
 if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',build,{once:true});else build();
})();
