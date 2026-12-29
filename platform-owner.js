(()=>{'use strict';
const $=id=>document.getElementById(id),form=$('form'),el=(tag,text,cls)=>{const n=document.createElement(tag);if(text!==undefined)n.textContent=text;if(cls)n.className=cls;return n;};
let model={features:{},schools:[],plans:[]},selected='',setup=false,busy=false,deleteTarget=null,deleting=false,currentSection='overview',currentDetail='access';
const statusName={active:'Active',expired:'Expired',suspended:'Suspended'};const planName=k=>k?k[0].toUpperCase()+k.slice(1):'Custom';const cap=x=>x===null?'Unlimited':x;const fmtDate=x=>x?new Date(x).toLocaleString('en-IN',{timeZone:'Asia/Kolkata'}):'Not recorded';
const fragment=new URLSearchParams(location.hash.slice(1)),code=fragment.get('setup')||'';if(location.hash)history.replaceState(null,'',location.pathname);
async function api(path,method='GET',body,timeout=0){const c=timeout?new AbortController():null,timer=c?setTimeout(()=>c.abort(),timeout):null;try{const res=await fetch('/api/platform-control'+path,{method,cache:'no-store',headers:{'Content-Type':'application/json'},body:body===undefined?undefined:JSON.stringify(body),...(c?{signal:c.signal}:{})});const r=await res.json();if(!res.ok)throw Object.assign(Error(r.error||'Request failed.'),{status:res.status});return r;}finally{if(timer)clearTimeout(timer);}}
const feedback=$('ownerSaveFeedback');
$('ownerSaveDone').onclick=()=>feedback.close();
feedback.addEventListener('cancel',e=>{if(feedback.dataset.state==='saving')e.preventDefault();});
function showSaveFeedback(state,title,message){
 feedback.dataset.state=state;$('ownerSaveTitle').textContent=title;$('ownerSaveMessage').textContent=message;
 $('ownerSaveIcon').textContent=state==='success'?'✓':state==='error'?'!':'';
 $('ownerSaveDone').hidden=state==='saving';if(!feedback.open)feedback.showModal();
 if(state!=='saving')$('ownerSaveDone').focus();
}
const saveRejected=e=>e.status>=400&&e.status<500;
function saveFailure(e){return saveRejected(e)?e.message:'The server did not confirm the save. Refresh and check the saved setting before trying again.';}
async function saveOwnerSetting(path,payload,schoolName,success){
 if(busy)return;busy=true;renderFeatures(true);const message='Saving '+(schoolName?schoolName+' settings':'settings')+'…';
 $('status').textContent=message;showSaveFeedback('saving','Saving…',message);
 try{
  const result=await api(path,'PUT',payload,25000),message=typeof success==='function'?success(result):success,done=schoolName&&!message.includes(schoolName)?message+' School: '+schoolName+'.':message;
  $('status').textContent=done;let warning='';
  try{await refresh(true);}catch(e){warning='\nSaved on the server, but the displayed settings could not refresh. Refresh the page to check.';if(e.status===401)auth(true);}
  $('status').textContent=done+warning;showSaveFeedback('success','Saved successfully',done+warning);
 }catch(e){const msg=saveFailure(e);$('status').textContent=msg;if(e.status===401)auth(true);showSaveFeedback('error',saveRejected(e)?'Could not save':'Save not confirmed',msg);}
 finally{busy=false;renderFeatures(true);}
}

function auth(show){if(show&&$('schoolLogoutDialog').open)$('schoolLogoutDialog').close();if(show&&$('schoolPasswordDialog').open)$('schoolPasswordDialog').close();if(show&&$('deleteDialog').open)$('deleteDialog').close();$('auth').hidden=!show;$('app').hidden=show;$('logout').hidden=show;if(show){if(localStorage.getItem('rfLastDeviceRole')==='owner')localStorage.removeItem('rfLastDeviceRole');}else localStorage.setItem('rfLastDeviceRole','owner');window.rfSessionStartup?.finish();}
async function setupMode(){const r=await api('/status');setup=r.setupRequired;$('authTitle').textContent=setup?'Set up your private owner account':'Platform sign in';$('authExplain').textContent=setup?'Use your one-time setup code and choose a strong private password. This account is separate from every school.':'Use your private owner account. School credentials cannot access this workspace.';$('setupLabel').hidden=!setup;form.elements.code.required=setup;form.elements.code.value=setup?code:'';form.elements.password.autocomplete=setup?'new-password':'current-password';form.elements.password.minLength=setup?14:1;$('submit').textContent=setup?'Create private owner account':'Sign in';}
function renderSchools(){const raw=$('search').value.toLowerCase().trim(),root=$('schools');root.replaceChildren();for(const s of model.schools.filter(x=>(x.email+' '+x.name).toLowerCase().includes(raw))){const b=el('button');b.type='button';b.setAttribute('aria-selected',String(s.email===selected));b.append(el('strong',s.name),el('small',s.email),el('small',s.locked.length+' features locked'),el('small','Students: '+s.student_count+' / '+cap(s.student_limit)+' · Staff: '+s.staff_count+' / '+cap(s.staff_limit)),el('small',(statusName[s.access_status]||'Active')+' · '+planName(s.plan_key),'status-tag access-'+s.access_status));b.onclick=()=>{selected=s.email;renderSchools();renderFeatures();};root.append(b);}if(!root.children.length)root.append(el('p','No matching schools.'));}
function renderFeatures(preserveBrandingDraft=false){const s=model.schools.find(x=>x.email===selected),root=$('features');root.replaceChildren();$('selected').textContent=s?s.name:'Select a school';$('selectionDetail').textContent=s?s.email+' · '+s.locked.length+' locked features':'Choose a school to manage its feature access.';$('dangerZone').hidden=!s;$('deleteSchool').disabled=busy;renderQuota(s);renderStaffQuota(s);renderAccess(s);renderSchoolActivity(s);renderBranding(s,preserveBrandingDraft);showDetail(currentDetail);if(!s)return;renderFeeMode(s,root);renderFeeMode(s,root,'transport');for(const [key,label] of Object.entries(model.features)){const locked=s.locked.some(x=>x.feature===key),row=el('div',undefined,'feature'+(locked?' locked':'')),info=el('div');info.append(el('strong',label),el('div',locked?'Locked':'Available','badge'));const b=el('button',locked?'Unlock':'Lock');b.type='button';b.dataset.feature=key;b.setAttribute('aria-label',(locked?'Unlock ':'Lock ')+label);b.disabled=busy;b.onclick=async()=>{if(busy||!confirm((locked?'Unlock ':'Lock ')+label+' for '+s.name+' ('+s.email+')? Existing data will remain saved.'))return;await saveOwnerSetting('/lock',{email:s.email,feature:key,locked:!locked},s.name,label+' '+(locked?'unlocked':'locked')+' for '+s.name+'.');};row.append(info,b);root.append(row);}}
function renderFeeMode(s,root,kind='school'){
 const transport=kind==='transport',feature=transport?'transport_fee':'regular_fee';
 const m=Number(s.academic_start_month)||4,now=new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Kolkata',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date()),year=Number(now.slice(0,4))-(Number(now.slice(5,7))<m?1:0),at=y=>{const k=Object.keys(s.regular_fee_modes||{}).filter(k=>(transport?/^transport:\d{4}$/:/^\d{4}$/).test(k)&&Number(k.slice(-4))<=y).sort().at(-1);return k&&s.regular_fee_modes[k]==='annual'?'annual':'monthly';};
 const box=el('div',undefined,'control-box'),locked=s.locked.some(x=>x.feature===feature);box.append(el('h3',transport?'Transport Fee system':'Regular Fee system'),el('p','Current session '+year+'-'+(year+1)+' · '+(locked?'Locked':at(year)==='annual'?'Annual unlocked · Monthly locked':'Monthly unlocked · Annual locked')),el('small','Next session: '+(at(year+1)==='annual'?'Annual':'Monthly')));
 const when=el('select');when.replaceChildren(new Option('Current academic session','current'),new Option('Next academic session','next'));when.setAttribute('aria-label','Effective academic session');box.append(when);
 for(const mode of ['monthly','annual']){const b=el('button',mode==='monthly'?'Unlock Monthly':'Unlock Annual');b.type='button';if(transport)b.dataset.transportFeeMode=mode;else b.dataset.feeMode=mode;b.disabled=busy;b.onclick=async()=>{if(busy||!confirm('Unlock '+mode+' '+(transport?'transport':'school')+' fees for '+s.name+' from the '+when.value+' academic session? Original receipts and payments stay unchanged. Outstanding and late fees will be recalculated using the selected mode.'))return;const effective=when.value;await saveOwnerSetting('/fee-mode',{email:s.email,schoolId:Number(s.id),mode,effective,kind},s.name,result=>(transport?'Transport Fee':'Regular Fee')+' set to '+(result.mode==='annual'?'Annual':'Monthly')+' for '+s.name+' · '+result.year+'–'+(result.year+1)+' academic session.');};box.append(b);}
 box.append(el('p',transport?'Annual: one session balance and actual dated receipts, no monthly payment split. Route rates and transport start dates remain unchanged.':'Annual: one full session fee, actual dated receipts, no monthly payment split. Late fee applies only to past eligible months without a payment while a balance remains. Monthly: existing installments. You can switch this session; existing receipts stay intact.','quota-note'));root.append(box);
}
async function refresh(preserveBrandingDraft=false){model=await api('/schools');if(!model.schools.some(x=>x.email===selected))selected=model.schools[0]?.email||'';renderSchools();renderFeatures(preserveBrandingDraft);renderOverview();renderTemplates();showSection(currentSection);auth(false);const h=await api('/history');const events=[...(h.history||[]).map(x=>({...x,description:(/^(regular|transport)_fee_(annual|monthly)_\d{4}$/.test(x.feature)?'Unlocked '+x.feature.split('_')[2]+' '+x.feature.split('_')[0]+' fee for session '+x.feature.split('_')[3]:(x.locked?'Locked ':'Unlocked ')+(model.features[x.feature]||x.feature))})),...(h.limitHistory||[]).map(x=>({...x,description:'Student limit: '+cap(x.previous_limit)+' → '+cap(x.student_limit)})),...(h.staffLimitHistory||[]).map(x=>({...x,description:'Staff limit: '+cap(x.previous_limit)+' → '+cap(x.staff_limit)})),...(h.accessHistory||[]).map(x=>({...x,description:x.details}))].sort((a,b)=>String(b.changed_at).localeCompare(String(a.changed_at))).slice(0,200);
 $('history').replaceChildren(...events.map(x=>{const row=el('div',undefined,'history-row');row.append(el('strong',x.description+' · '+x.user_email),el('span',new Date(x.changed_at).toLocaleString('en-IN',{timeZone:'Asia/Kolkata'})+' IST'));return row;}));if(!events.length)$('history').append(el('p','No access changes yet.'));}
function renderQuota(s){$('quotaPanel').hidden=!s;if(!s)return;const capped=s.student_limit!==null,full=capped&&s.student_count>=s.student_limit;
 $('quotaUsage').textContent='Active students: '+s.student_count+' / '+(capped?s.student_limit:'Unlimited')+(full?' · Limit reached':'');$('quotaUsage').classList.toggle('quota-full',full);
 $('studentLimit').value=capped?String(s.student_limit):'';$('studentLimit').disabled=busy;$('saveStudentLimit').disabled=busy;$('unlimitedStudents').disabled=busy||!capped;}
async function updateQuota(studentLimit){if(busy)return;const s=model.schools.find(s=>s.email===selected);if(!s)return;
 if(!confirm('Set the student limit for '+s.name+' ('+s.email+') to '+(studentLimit===null?'Unlimited':studentLimit)+'? Existing students will not be deleted.'))return;
 await saveOwnerSetting('/student-limit',{email:s.email,schoolId:s.id,studentLimit},s.name,'Student limit set to '+cap(studentLimit)+' for '+s.name+'.');}
$('quotaForm').onsubmit=e=>{e.preventDefault();const f=$('studentLimit');if(!f.value||!f.validity.valid)return;const n=Number(f.value);if(Number.isSafeInteger(n)&&n>=0&&n<=1000000)updateQuota(n);};
$('unlimitedStudents').onclick=()=>updateQuota(null);
function showSection(key){if(!['overview','schools','plans','activity'].includes(key))return;currentSection=key;
 for(const k of ['overview','schools','plans','activity'])$(k+'Section').hidden=k!==key;
 for(const b of document.querySelectorAll('[data-section]'))b.setAttribute('aria-current',String(b.dataset.section===key));}
function showDetail(key){if(!['access','limits','features','branding','activity','danger'].includes(key))return;currentDetail=key;const has=!!model.schools.find(s=>s.email===selected);$('schoolTabs').hidden=!has;
 for(const k of ['access','limits','features','branding','activity','danger'])$(k+'Detail').hidden=!has||k!==key;
 for(const b of document.querySelectorAll('[data-detail]'))b.setAttribute('aria-current',String(b.dataset.detail===key));}
for(const b of document.querySelectorAll('[data-section]'))b.onclick=()=>{showSection(b.dataset.section);window.scrollTo(0,0);};
for(const b of document.querySelectorAll('[data-detail]'))b.onclick=()=>showDetail(b.dataset.detail);
$('goSchools').onclick=()=>{showSection('schools');window.scrollTo(0,0);};
for(const id of ['refreshOverview','refreshSchools','refreshActivity'])$(id).onclick=()=>refresh().catch(e=>{$('status').textContent=e.message;});
window.RFAndroidBack=()=>{if(currentSection!=='overview'){showSection('overview');window.scrollTo(0,0);return true;}return false;};
function renderOverview(){
 const all=model.schools,root=$('overviewStats');root.replaceChildren();
 const counts=[['Schools',all.length],['Active access',all.filter(x=>x.access_status==='active').length,'active'],['Suspended',all.filter(x=>x.access_status==='suspended').length,'inactive'],['Expired',all.filter(x=>x.access_status==='expired').length,'inactive'],['Active students',all.reduce((n,s)=>n+Number(s.student_count||0),0)],['Active staff',all.reduce((n,s)=>n+Number(s.staff_count||0),0)]];
 for(const [label,value,cls] of counts){const card=el('div',undefined,'owner-stat '+(cls||''));card.append(el('small',label),el('strong',Number(value).toLocaleString('en-IN')));root.append(card);}
 const recent=all.map(s=>({s,time:[s.last_admin_login,s.last_staff_login,s.last_student_login].filter(Boolean).sort().at(-1)})).filter(x=>x.time).sort((a,b)=>String(b.time).localeCompare(String(a.time))).slice(0,8);const list=$('recentLogins');list.replaceChildren();
 for(const {s,time} of recent){const row=el('div',undefined,'login-row'),info=el('div');info.append(el('strong',s.name),el('small',' · '+s.email));row.append(info,el('small',fmtDate(time)));list.append(row);}
 if(!recent.length)list.append(el('p','No successful school sign-ins recorded yet.'));
}
function renderStaffQuota(s){$('staffQuotaPanel').hidden=!s;if(!s)return;const full=s.staff_limit!==null&&s.staff_count>=s.staff_limit;$('staffQuotaUsage').textContent='Active staff: '+s.staff_count+' / '+cap(s.staff_limit)+(full?' · Limit reached':'');$('staffQuotaUsage').classList.toggle('quota-full',full);$('staffLimit').value=s.staff_limit===null?'':String(s.staff_limit);$('staffLimit').disabled=busy;$('saveStaffLimit').disabled=busy;$('unlimitedStaff').disabled=busy||s.staff_limit===null;}
async function schoolAction(path,payload,confirmation,success){if(busy)return;if(!confirm(confirmation))return;await saveOwnerSetting(path,payload,currentSchool()?.name,success);}
const currentSchool=()=>model.schools.find(s=>s.email===selected);
function updateStaffLimit(n){const s=currentSchool();if(s)schoolAction('/staff-limit',{email:s.email,schoolId:s.id,staffLimit:n},'Set the staff limit for '+s.name+' ('+s.email+') to '+cap(n)+'? Existing staff will not be deleted.','Staff limit updated for '+s.name+'.');}
$('staffQuotaForm').onsubmit=e=>{e.preventDefault();const f=$('staffLimit'),n=Number(f.value);if(f.value&&f.validity.valid&&Number.isSafeInteger(n))updateStaffLimit(n);};
$('unlimitedStaff').onclick=()=>updateStaffLimit(null);
function renderAccess(s){if(!s)return;$('schoolLoginEmail').value=s.email;$('resetSchoolPassword').disabled=busy;$('logoutSchoolDevices').disabled=busy;$('schoolAccessState').textContent=(statusName[s.access_status]||'Active')+' · '+(s.expires_on?'Valid through '+s.expires_on+' IST':'No expiry')+' · '+planName(s.plan_key)+' plan';$('schoolAccessState').className='access-'+s.access_status;
 $('schoolExpiry').value=s.expires_on||'';$('schoolExpiry').disabled=busy;$('saveExpiry').disabled=busy;$('clearExpiry').disabled=busy||!s.expires_on;
 $('toggleSuspend').textContent=s.suspended?'Reactivate school':'Suspend school';$('toggleSuspend').className=s.suspended?'primary':'danger';$('toggleSuspend').disabled=busy;
 $('schoolPlan').replaceChildren(new Option('Custom — keep current controls',''),...(model.plans||[]).map(p=>new Option(planName(p.plan_key),p.plan_key)));$('schoolPlan').value=s.plan_key||'';$('schoolPlan').disabled=busy;$('applyPlan').disabled=busy;renderPlanPreview();
}
function renderPlanPreview(){const p=model.plans?.find(p=>p.plan_key===$('schoolPlan').value);$('planPreview').textContent=p?'Template: '+cap(p.student_limit)+' students · '+cap(p.staff_limit)+' staff · '+p.locked_features.length+' feature locks. '+(p.locked_features.length?'Locked: '+p.locked_features.map(k=>model.features[k]||k).join(', '):'All listed features available.'):'Custom keeps the current limits and feature locks.';}
$('schoolPlan').onchange=renderPlanPreview;
$('saveExpiry').onclick=()=>{const s=currentSchool(),v=$('schoolExpiry').value;if(s&&v&&$('schoolExpiry').validity.valid)schoolAction('/school-access',{email:s.email,schoolId:s.id,suspended:s.suspended,expiresOn:v},'Set '+s.name+' subscription valid through '+v+' IST? Past dates block access immediately.','Subscription expiry updated.');};
$('clearExpiry').onclick=()=>{const s=currentSchool();if(s)schoolAction('/school-access',{email:s.email,schoolId:s.id,suspended:s.suspended,expiresOn:null},'Remove the expiry date for '+s.name+'? Manual suspension remains unchanged.','Subscription expiry removed.');};
$('toggleSuspend').onclick=()=>{const s=currentSchool();if(s)schoolAction('/school-access',{email:s.email,schoolId:s.id,suspended:!s.suspended,expiresOn:s.expires_on},(s.suspended?'Remove manual suspension for ':'Suspend all access for ')+s.name+' ('+s.email+')? Existing school records stay intact. An expired subscription must still be renewed.','School access status updated.');};
$('applyPlan').onclick=()=>{const s=currentSchool(),key=$('schoolPlan').value||null,p=model.plans?.find(x=>x.plan_key===key);if(!s)return;schoolAction('/school-plan',{email:s.email,schoolId:s.id,planKey:key,applyTemplate:key!==null},key===null?'Use Custom plan for '+s.name+'? Keep existing controls.':'Apply '+planName(key)+' to '+s.name+'? This replaces current limits and locks with '+cap(p.student_limit)+' students, '+cap(p.staff_limit)+' staff and '+p.locked_features.length+' feature locks.','School plan updated.');};
function renderSchoolActivity(s){const root=$('schoolActivity');root.replaceChildren();if(!s)return;for(const [label,value] of [['Last Admin sign-in',fmtDate(s.last_admin_login)],['Last Staff sign-in',fmtDate(s.last_staff_login)],['Last Student sign-in',fmtDate(s.last_student_login)],['Active students',s.student_count],['Active staff',s.staff_count]]){const row=el('div',undefined,'school-activity-tile');row.append(el('small',label),el('strong',String(value)));root.append(row);}}
function renderTemplates(){const sel=$('templatePlan'),previous=sel.value;sel.replaceChildren(...(model.plans||[]).map(p=>new Option(planName(p.plan_key),p.plan_key)));if([...sel.options].some(o=>o.value===previous))sel.value=previous;const cards=$('planCards');cards.replaceChildren();for(const p of model.plans||[]){const b=el('button',undefined,'plan-card'+(p.plan_key===sel.value?' selected':''));b.type='button';b.append(el('strong',planName(p.plan_key)),el('small','Students '+cap(p.student_limit)),el('small','Staff '+cap(p.staff_limit)),el('small',p.locked_features.length+' feature locks'));b.onclick=()=>{sel.value=p.plan_key;renderTemplates();};cards.append(b);}const p=model.plans?.find(x=>x.plan_key===sel.value);if(!p)return;$('templateStudentLimit').value=p.student_limit??'';$('templateStaffLimit').value=p.staff_limit??'';const root=$('templateFeatures');root.replaceChildren();for(const [key,label] of Object.entries(model.features)){const l=el('label'),input=el('input');input.type='checkbox';input.value=key;input.checked=p.locked_features.includes(key);l.append(input,el('span',label));root.append(l);}}
$('templatePlan').onchange=renderTemplates;
$('planTemplateForm').onsubmit=async e=>{e.preventDefault();if(busy)return;const v=id=>$(id).value===''?null:Number($(id).value),planKey=$('templatePlan').value,lockedFeatures=[...$('templateFeatures').querySelectorAll('input:checked')].map(x=>x.value);if(!confirm('Save '+planName(planKey)+' template? Existing schools will not change until you explicitly apply this plan again.'))return;$('saveTemplate').disabled=true;try{await saveOwnerSetting('/plan-template',{planKey,studentLimit:v('templateStudentLimit'),staffLimit:v('templateStaffLimit'),lockedFeatures},null,'Plan template saved. '+planName(planKey)+' template updated.');}finally{$('saveTemplate').disabled=false;}};
function brandPreview(){const root=$('brandPreview');root.style.background='linear-gradient(125deg,'+$('brandPrimary').value+','+$('brandAccent').value+')';$('brandPreviewName').textContent=$('brandName').value||'School name';}
let brandPendingLogo,brandSchool='',brandSlugAuto=false,brandDirty=false;
const makeBrandSlug=(name,id)=>((name.toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g,'-').replace(/^-|-$/g,'').slice(0,34).replace(/-$/,'')||'school')+'-'+id);
function renderBranding(s,preserveDraft=false){
 if(!s)return;
 const b=s.branding,keepDraft=preserveDraft&&brandSchool===s.email&&brandDirty;
 if(!keepDraft){brandDirty=false;brandSchool=s.email;brandPendingLogo=undefined;$('brandLogo').value='';$('brandRemoveLogo').checked=false;
 $('brandEnabled').checked=!!b?.enabled;$('brandName').value=b?.display_name||s.name;
 $('brandSlug').value=b?.slug||makeBrandSlug(s.name,s.id);$('brandSlug').readOnly=!!b;brandSlugAuto=!b;
 $('brandPrimary').value=b?.primary_color||'#15365f';$('brandAccent').value=b?.accent_color||'#235fe2';$('brandDomain').value=b?.custom_domain||'';$('brandAPKUrl').value=b?.apk_download_url&&!b.apk_download_url.startsWith('https://result-forge.onrender.com/')?b.apk_download_url:'';$('brandAPKVersion').value=b?.apk_version||'';
 }
 const link=location.origin+'/school/'+(b?.slug||'')+'/';if(!keepDraft)$('brandPreviewLogo').src=b?.enabled&&b?.has_logo?link+'brand-logo':'/school-mark.svg';
 $('brandLinks').hidden=!b?.enabled;$('brandAPKLinks').hidden=!b?.enabled;$('brandAPKStatus').textContent=b?.apk_ready?(b.apk_hosted?'Published · Hosted by VidyaAxis · Version ':'Published · External download · Version ')+b.published_apk_version:'Not published yet · The link will activate when the signed school APK is ready.';$('brandAPKLink').href=b?.apk_ready?link+'download/android.apk':'#';$('brandAPKLink').textContent=link+'download/android.apk';$('brandAPKLink').setAttribute('aria-disabled',String(!b?.apk_ready));$('copyBrandAPK').disabled=!b?.apk_ready;$('brandPortalLink').href=link;$('brandPortalLink').textContent=link;
 $('brandDomainHint').textContent=b?.custom_domain?'Configured hostname: '+b.custom_domain+' (DNS/TLS must be set up separately).':'No custom domain required for this link.';
 for(const input of $('brandingForm').querySelectorAll('input,select,textarea'))input.disabled=busy;
 $('saveBranding').disabled=busy;const build=b?.generated_apk;$('saveAndBuildAPK').disabled=busy||build?.status==='building';$('brandBuildAPK').disabled=busy||!b?.enabled||!b?.apk_builder_ready||build?.status==='building';$('brandBuildAPK').textContent=build?.status==='building'?'Building APK…':b?.apk_ready?'Generate updated APK':'Generate APK';$('brandBuildStatus').textContent=build?.status==='building'?'Building and signing the school app…':b?.apk_update_pending?'School app update queued automatically. The same APK link will update when ready.':build?.status==='failed'?(build.error||'Build failed. Try again.'):b?.apk_builder_ready?(b?.apk_ready?'APK published and ready to share.':'Ready to generate a signed APK.'):'Build tools are not ready. Try again later.';brandPreview();if(build?.status==='building'||b?.apk_update_pending)pollAPK();
}
$('brandingForm').addEventListener('input',()=>{brandDirty=true;});$('brandingForm').addEventListener('change',()=>{brandDirty=true;});
for(const id of ['brandPrimary','brandAccent'])$(id).addEventListener('input',brandPreview);$('brandName').addEventListener('input',()=>{const s=currentSchool();if(s&&brandSlugAuto&&!s.branding)$('brandSlug').value=makeBrandSlug($('brandName').value,s.id);brandPreview();});$('brandSlug').addEventListener('input',()=>{brandSlugAuto=false;});
$('brandLogo').onchange=async()=>{const f=$('brandLogo').files[0],target=brandSchool;if(!f)return;if(f.size>250*1024||!['image/png','image/jpeg'].includes(f.type)){$('status').textContent='Choose a PNG/JPEG logo no larger than 250 KB.';$('brandLogo').value='';return;}const reader=new FileReader();reader.onload=()=>{if(target!==brandSchool)return;brandPendingLogo=reader.result;$('brandPreviewLogo').src=reader.result;$('brandRemoveLogo').checked=false;};reader.readAsDataURL(f);};
$('brandRemoveLogo').onchange=()=>{if($('brandRemoveLogo').checked){brandPendingLogo=null;$('brandLogo').value='';$('brandPreviewLogo').src='/school-mark.svg';}else brandPendingLogo=undefined;};
$('brandingForm').onsubmit=async e=>{e.preventDefault();const s=currentSchool();if(!s||busy)return;const b={email:s.email,schoolId:s.id,enabled:$('brandEnabled').checked,slug:$('brandSlug').value.trim().toLowerCase(),displayName:$('brandName').value,primaryColor:$('brandPrimary').value,accentColor:$('brandAccent').value,customDomain:$('brandDomain').value,apkDownloadUrl:$('brandAPKUrl').value.trim(),apkVersion:$('brandAPKVersion').value.trim()};if(brandPendingLogo!==undefined)b.logo=brandPendingLogo;
 const generate=e.submitter?.id==='saveAndBuildAPK';if(generate)b.deferAutomaticBuild=true;
 if(generate&&!b.enabled){$('status').textContent='Enable White Label before generating the school app.';return;}
 if(!confirm(generate?'Save the school branding and generate a signed APK for '+s.name+'?':'Save White Label settings for '+s.name+'? Only this school will be affected.'))return;
 busy=true;renderBranding(s,true);let saved=false;showSaveFeedback('saving','Saving…','Saving branding for '+s.name+'…');
 try{await api('/branding','PUT',b);saved=true;if(brandSchool===s.email)brandDirty=false;
  $('status').textContent=generate?'Branding saved. Starting Android build…':'School branding saved.';
  if(generate){await api('/build-apk','POST',{email:s.email,schoolId:s.id});$('status').textContent='Build started. The APK link will activate automatically.';}
  await refresh(true);showSaveFeedback('success','Saved successfully',generate?'Branding saved for '+s.name+'. Android build started; the APK is not ready yet.':'School branding saved for '+s.name+'.');if(generate)pollAPK();
 }catch(e){if(saved){try{await refresh(true);}catch{}}const message=saved?'Branding saved. '+(generate?'Check whether the APK build started before trying again.':'Refresh to see the saved branding.'):saveFailure(e);$('status').textContent=message;if(e.status===401)auth(true);showSaveFeedback(saved?'success':'error',saved?'Branding saved':saveRejected(e)?'Could not save':'Save not confirmed',message);}
 finally{busy=false;renderBranding(currentSchool(),true);}
};
$('copyBrandLink').onclick=async()=>{try{await navigator.clipboard.writeText($('brandPortalLink').href);$('status').textContent='School portal link copied.';}catch{$('status').textContent='Select and copy the portal link above.';}};
$('copyBrandAPK').onclick=async()=>{try{await navigator.clipboard.writeText($('brandAPKLink').href);$('status').textContent='School APK download link copied.';}catch{$('status').textContent='Select and copy the school APK link above.';}};
let apkPolling=false;
async function pollAPK(){
 if(apkPolling)return;apkPolling=true;
 try{
  for(let i=0;i<150;i++){await new Promise(r=>setTimeout(r,4000));const next=await api('/schools');model.schools=next.schools;const building=model.schools.some(s=>s.branding?.generated_apk?.status==='building'||s.branding?.apk_update_pending);renderSchools();if(currentSection==='schools'&&currentDetail==='branding')renderBranding(currentSchool(),true);if(!building){$('status').textContent='School APK build finished. Check the school’s download status.';return;}}
 }catch(e){$('status').textContent=e.message;}finally{apkPolling=false;}
}
$('brandBuildAPK').onclick=async()=>{const s=currentSchool();if(!s?.branding?.enabled||busy||!confirm('Generate and publish a signed Android APK for '+s.name+' using saved branding?'))return;busy=true;renderBranding(s,true);try{await api('/build-apk','POST',{email:s.email,schoolId:s.id});$('status').textContent='Android build started. The link will activate automatically when it is ready.';await refresh(true);pollAPK();}catch(e){$('status').textContent=e.message;}finally{busy=false;renderBranding(currentSchool(),true);}};
$('brandAppConfig').onclick=async()=>{const s=currentSchool(),b=s?.branding;if(!b?.enabled)return;const settings={name:b.display_name,slug:b.slug,packageId:'com.resultforge.school.s'+s.id,homeUrl:$('brandPortalLink').href,primaryColor:b.primary_color,accentColor:b.accent_color};
 if(b.has_logo){try{const blob=await (await fetch(settings.homeUrl+'brand-logo')).blob();settings.logo=await new Promise((ok,no)=>{const r=new FileReader();r.onload=()=>ok(r.result);r.onerror=no;r.readAsDataURL(blob);});}catch{$('status').textContent='Could not retrieve the school logo. Try again.';return;}}
 const a=el('a'),u=URL.createObjectURL(new Blob([JSON.stringify(settings,null,2)],{type:'application/json'}));a.href=u;a.download=b.slug+'-android-branding.json';a.click();setTimeout(()=>URL.revokeObjectURL(u),3000);};
const passwordDialog=$('schoolPasswordDialog'),passwordForm=$('schoolPasswordForm');
let passwordTarget=null,resettingPassword=false;
function updatePasswordButton(){const f=passwordForm.elements;$('confirmSchoolPassword').disabled=resettingPassword||!passwordTarget||f.confirmEmail.value!==passwordTarget.email||!f.ownerPassword.value||f.newPassword.value.length<8||f.newPassword.value!==f.confirmPassword.value;}
$('resetSchoolPassword').onclick=()=>{if(busy)return;passwordTarget=currentSchool();if(!passwordTarget)return;passwordForm.reset();$('schoolPasswordTarget').textContent=passwordTarget.name+' · '+passwordTarget.email;$('schoolPasswordStatus').textContent='';updatePasswordButton();passwordDialog.showModal();};
passwordForm.addEventListener('input',updatePasswordButton);
$('cancelSchoolPassword').onclick=()=>{if(!resettingPassword)passwordDialog.close();};
passwordDialog.addEventListener('cancel',e=>{if(resettingPassword)e.preventDefault();});
passwordDialog.addEventListener('close',()=>{passwordForm.reset();passwordTarget=null;updatePasswordButton();});
passwordForm.onsubmit=async e=>{
 e.preventDefault();if(resettingPassword||$('confirmSchoolPassword').disabled||!passwordTarget)return;
 const target=passwordTarget,f=passwordForm.elements,payload={email:target.email,schoolId:target.id,confirmEmail:f.confirmEmail.value,ownerPassword:f.ownerPassword.value,newPassword:f.newPassword.value};
 resettingPassword=true;busy=true;updatePasswordButton();$('cancelSchoolPassword').disabled=true;$('schoolPasswordStatus').textContent='Resetting school password…';
 try{await api('/school-password','POST',payload);passwordDialog.close();$('status').textContent='School Admin password reset for '+target.name+'. Previous Admin sessions ended.';try{await refresh(true);}catch(err){$('status').textContent='School Admin password reset successfully. Refresh to view the new activity.';if(err.status===401)auth(true);}}
 catch(err){$('schoolPasswordStatus').textContent=err.message;if(err.status===401){passwordDialog.close();auth(true);$('authStatus').textContent=err.message;}}
 finally{f.ownerPassword.value='';resettingPassword=false;busy=false;$('cancelSchoolPassword').disabled=false;updatePasswordButton();renderFeatures(true);}
};
const logoutDialog=$('schoolLogoutDialog'),logoutForm=$('schoolLogoutForm');
let logoutTarget=null,loggingOutSchool=false;
function updateLogoutButton(){const f=logoutForm.elements;$('confirmSchoolLogout').disabled=loggingOutSchool||!logoutTarget||f.confirmEmail.value!==logoutTarget.email||!f.ownerPassword.value;}
$('logoutSchoolDevices').onclick=()=>{if(busy)return;logoutTarget=currentSchool();if(!logoutTarget)return;logoutForm.reset();$('schoolLogoutTarget').textContent=logoutTarget.name+' · '+logoutTarget.email;$('schoolLogoutStatus').textContent='';updateLogoutButton();logoutDialog.showModal();};
logoutForm.addEventListener('input',updateLogoutButton);
$('cancelSchoolLogout').onclick=()=>{if(!loggingOutSchool)logoutDialog.close();};
logoutDialog.addEventListener('cancel',e=>{if(loggingOutSchool)e.preventDefault();});
logoutDialog.addEventListener('close',()=>{logoutForm.reset();logoutTarget=null;updateLogoutButton();});
logoutForm.onsubmit=async e=>{
 e.preventDefault();if(loggingOutSchool||$('confirmSchoolLogout').disabled||!logoutTarget)return;
 const target=logoutTarget,f=logoutForm.elements,payload={email:target.email,schoolId:target.id,confirmEmail:f.confirmEmail.value,ownerPassword:f.ownerPassword.value};
 loggingOutSchool=true;busy=true;updateLogoutButton();$('cancelSchoolLogout').disabled=true;$('schoolLogoutStatus').textContent='Revoking School Admin sessions…';
 try{const result=await api('/school-logout','POST',payload);logoutDialog.close();$('status').textContent='School Admin devices logged out for '+target.name+' ('+result.revoked+' sessions). Password unchanged.';try{await refresh(true);}catch(err){$('status').textContent='School Admin sessions revoked successfully. Refresh to view the new activity.';if(err.status===401)auth(true);}}
 catch(err){$('schoolLogoutStatus').textContent=err.message;if(err.status===401){logoutDialog.close();auth(true);$('authStatus').textContent=err.message;}}
 finally{f.ownerPassword.value='';loggingOutSchool=false;busy=false;$('cancelSchoolLogout').disabled=false;updateLogoutButton();renderFeatures(true);}
};
const deleteDialog=$('deleteDialog'),deleteForm=$('deleteForm');
function updateDeleteButton(){const f=deleteForm.elements;$('confirmDelete').disabled=deleting||!deleteTarget||f.confirmEmail.value!==deleteTarget.email||!f.password.value||!f.permanent.checked;}
$('deleteSchool').onclick=()=>{if(busy||deleting)return;deleteTarget=model.schools.find(s=>s.email===selected)||null;if(!deleteTarget)return;deleteForm.reset();$('deleteTarget').textContent=deleteTarget.name+' · '+deleteTarget.email;$('deleteStatus').textContent='';updateDeleteButton();deleteDialog.showModal();};
deleteForm.addEventListener('input',updateDeleteButton);
$('cancelDelete').onclick=()=>{if(!deleting)deleteDialog.close();};
deleteDialog.addEventListener('cancel',e=>{if(deleting)e.preventDefault();});
deleteDialog.addEventListener('close',()=>{deleteForm.reset();deleteTarget=null;updateDeleteButton();});
deleteForm.onsubmit=async e=>{
 e.preventDefault();if(deleting||$('confirmDelete').disabled||!deleteTarget)return;
 const target=deleteTarget,fields=deleteForm.elements,payload={email:target.email,schoolId:target.id,confirmEmail:fields.confirmEmail.value,password:fields.password.value,permanent:fields.permanent.checked};
 deleting=true;busy=true;updateDeleteButton();$('cancelDelete').disabled=true;$('deleteStatus').textContent='Permanently deleting school…';
 try{const result=await api('/school','DELETE',payload);deleteDialog.close();selected='';$('search').value='';$('status').textContent=target.name+' ('+target.email+') was permanently deleted. Reference: '+result.deletionId;await refresh();}
 catch(err){$('deleteStatus').textContent=err.message;if(err.status===401){deleteDialog.close();auth(true);$('authStatus').textContent=err.message;}}
 finally{deleteForm.elements.password.value='';deleting=false;busy=false;$('cancelDelete').disabled=false;updateDeleteButton();renderFeatures();}
};
form.onsubmit=async e=>{e.preventDefault();$('submit').disabled=true;try{await api(setup?'/setup':'/login','POST',{email:form.elements.email.value,password:form.elements.password.value,code:form.elements.code.value});form.reset();await refresh();}catch(e){$('authStatus').textContent=e.message;}finally{$('submit').disabled=false;}};
$('search').oninput=renderSchools;$('logout').onclick=async()=>{try{await api('/logout','POST',{});auth(true);sessionStorage.removeItem('currentUser');sessionStorage.removeItem('authToken');location.replace('/?portal=admin');}catch(e){$('status').textContent=e.message;}};
(async()=>{try{await refresh();}catch(e){if(e.status===401){try{await setupMode();auth(true);}catch(err){window.rfSessionStartup?.fail('Could not connect to Platform Control. Try again.');}}else if(window.rfSessionStartup?.active){window.rfSessionStartup.fail('Could not open your saved owner workspace. Try again.');}else $('status').textContent=e.message;}})();
})();
