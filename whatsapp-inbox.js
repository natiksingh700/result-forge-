'use strict';
(()=>{
 const trigger=document.getElementById('rfInbox');
 if(!trigger)return;
 const host=document.createElement('div'),root=host.attachShadow({mode:'open'});
 document.body.append(host);
 root.innerHTML=`<style>
 *{box-sizing:border-box}dialog{--ink:#111b21;--muted:#586970;--surface:#fff;--bar:#f0f2f5;--line:#e3e9eb;--wall:#efeae2;--out:#d9fdd3;--green:#00775d;--selected:#e8f5ef;
 border:0;color:var(--ink);background:var(--surface);padding:0;margin:auto;width:min(1280px,97vw);height:94vh;height:94dvh;max-width:none;max-height:none;overflow:hidden;border-radius:16px;font:15px/1.4 system-ui,sans-serif;box-shadow:0 15px 70px #071d2540}
 @media print{dialog[open]{display:none!important}}dialog::backdrop{background:#071e25a8}dialog[open]{display:grid;grid-template-columns:clamp(310px,32%,410px) minmax(0,1fr)}
 button,input,textarea{font:inherit;color:inherit;border:0;background:none}button{cursor:pointer;display:flex;align-items:center;justify-content:center;gap:7px;padding:9px;border-radius:22px}button:hover{background:var(--line)}button:disabled{opacity:.5;cursor:default}
 :focus-visible{outline:2px solid #009a72;outline-offset:-2px}svg{width:23px;height:23px;flex:none;fill:none;stroke:currentColor;stroke-width:1.8;stroke-linecap:round;stroke-linejoin:round}
 aside,main{min-height:0;min-width:0;display:flex;flex-direction:column}aside{border-right:1px solid var(--line)}header,.search,.filters,footer,.contact,.preview{display:flex;align-items:center;gap:10px}
 header{padding:10px 16px;min-height:68px}h1{font-size:24px;letter-spacing:-.8px;margin:0;flex:1}h2{font-size:21px;margin:12px 0 4px;font-weight:550}p{margin:5px auto;color:var(--muted);max-width:340px}
 .search{margin:0 14px 10px;padding:0 14px;border-radius:22px;background:var(--bar);color:var(--muted)}.search input{width:100%;height:40px;color:var(--ink);min-width:0}.search svg{width:18px}
 .filters{padding:0 14px 12px;border-bottom:1px solid var(--line)}.filters button{padding:5px 15px;background:var(--bar);font-size:14px}.filters .on{background:var(--out);color:var(--green)}
 #list,#log{overflow-y:auto;overscroll-behavior:contain;flex:1;scrollbar-width:thin;min-height:0}.contact{padding:11px 14px;width:100%;justify-content:start;text-align:left;gap:12px;border-radius:0}.contact.active{background:var(--selected)}
 .avatar{background:#d7ede9;color:#075e54;border-radius:50%;width:46px;height:46px;display:grid;place-items:center;flex:none;font-weight:600;font-size:17px}.copy{min-width:0;flex:1}.copy>*{display:block;white-space:nowrap;text-overflow:ellipsis;overflow:hidden}.copy b{font-size:16px;font-weight:550}.copy small,.time{color:var(--muted);font-size:13px;margin-top:3px}.time{font-size:11px;align-self:flex-start;white-space:nowrap}.badge{background:#00865f;color:white;border-radius:16px;min-width:19px;padding:2px 6px;display:block;width:fit-content;margin:6px 0 0 auto;text-align:center}
 main{background:var(--bar)}main header{background:var(--surface);box-shadow:0 1px 4px #0001;z-index:1}.empty{margin:auto;text-align:center;padding:24px;font-size:14px}.empty svg{width:62px;height:62px;stroke-width:1.2;color:var(--green)}
 #log{display:flex;flex-direction:column;gap:5px;padding:16px clamp(16px,5%,62px);background-color:var(--wall);position:relative;isolation:isolate}
 #log:before{content:'';inset:0;position:absolute;min-height:100%;opacity:.085;background-image:url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='144' height='125' fill='none' stroke='%23777777' stroke-width='1.5'%3E%3Cpath d='M17 20q0-7 8-7h10q8 0 8 7v5q0 7-9 7h-4l-8 5v-6q-5 0-5-6zM76 51l25-10-8 24-6-10zM87 55l14-14M116 86l4 9 10 2-8 6 2 10-8-5-9 5 2-10-7-6 10-2zM10 77l9-8 7 6-8 8zM55 109q7 8 14 0M58 100v4m8-4v4'/%3E%3Ccircle cx='62' cy='105' r='14'/%3E%3Ccircle cx='121' cy='18' r='5'/%3E%3C/svg%3E");z-index:-1;pointer-events:none}
 .bubble{flex:none;align-self:flex-start;max-width:80%;border-radius:0 12px 12px 12px;padding:7px 10px;background:var(--surface);box-shadow:0 1px 2px #0002;white-space:pre-wrap;overflow-wrap:anywhere;font-size:15px}.out{align-self:flex-end;border-radius:12px 0 12px 12px;background:var(--out)}
 .meta{float:right;margin:6px 0 -3px 12px;color:var(--muted);font-size:11px}.tick{letter-spacing:-4px;margin:0 4px;font-size:14px}.read{color:#008bc9}.failed{color:#c63737}.date,#older{flex:none;align-self:center;background:var(--surface);padding:5px 12px;font-size:12px;color:var(--muted);box-shadow:0 1px 3px #0001;border-radius:9px;margin:9px 0}
 footer,.preview{padding:10px 14px;background:var(--bar)}footer{padding-bottom:max(10px,env(safe-area-inset-bottom))}textarea{background:var(--surface);border-radius:22px;resize:none;min-width:0;flex:1;padding:11px 16px;line-height:22px;height:44px;max-height:124px}#send{background:#008664;color:white;width:44px;height:44px;flex:none}#send:hover{background:#006f54}
 .preview span{overflow-wrap:anywhere;flex:1}.file{display:flex;padding:8px;background:#68877b17;border-radius:7px;font-size:14px;max-width:100%;overflow-wrap:anywhere}.hint,#notice{padding:10px 16px;font-size:13px;text-align:center;color:var(--muted);background:var(--surface)}#notice{background:#fff0c8;color:#553700}#notice:empty,[hidden],#back{display:none!important}
 @media(max-width:740px){dialog[open]{width:100vw;height:100vh;height:100dvh;border-radius:0;display:flex}aside,main{width:100%}dialog:not(.chat) main,dialog.chat aside{display:none}dialog.chat #back{display:flex!important}main header{gap:6px;padding:8px;min-height:60px}.avatar{height:41px;width:41px}.bubble{max-width:88%}footer{gap:4px;padding-inline:7px}textarea{font-size:16px}}
 @media(prefers-color-scheme:dark){dialog{--ink:#edf4f6;--muted:#afc0c7;--surface:#1f2c34;--line:#33434b;--bar:#111b21;--wall:#0b141a;--out:#005c4b;--green:#62e2b0;--selected:#31474a}.read{color:#6ddaff}.failed{color:#ffaaaa}}
 #manualFilters{display:flex;align-items:center;gap:6px;padding:6px 14px 14px;border-bottom:1px solid var(--line)}
 #manualFilters select{max-width:46%}select{border:1px solid var(--line);border-radius:18px;padding:8px 12px;background:var(--bar);color:inherit;font:inherit;font-size:14px}
 #sender{font-size:13px;padding:0 15px 12px;color:var(--green);font-weight:600}
 #sum,.amount{font-size:13px;color:var(--green);font-weight:650;margin-left:auto}
 #review{padding:12px 16px max(14px,env(safe-area-inset-bottom));background:var(--surface);display:grid;gap:9px;font-size:13px;overflow-y:auto;max-height:50%;flex-shrink:0}
 #review label{display:flex;align-items:center;gap:8px}#review select{margin-left:auto}#review input{accent-color:var(--green);width:18px;height:18px;flex:none}
 #periods summary{cursor:pointer;color:var(--green);font-weight:600;padding:7px 0}
 #periods label{min-height:36px;cursor:pointer;border-bottom:1px solid var(--line)}
 #periodList strong{margin-left:auto}
 #draftNote:empty{display:none}#sendAs,#draftNote{color:var(--muted)}
 #openWA{display:flex;gap:10px;align-items:center;justify-content:center;background:#00775d;color:white;padding:12px 14px;border-radius:25px;font-weight:600;text-decoration:none;font-size:15px}
 #openWA[aria-disabled]{opacity:.48;cursor:not-allowed}.draft{max-width:94%;padding:14px;line-height:1.55}
 @media(max-height:540px){#review{gap:4px;padding:6px 10px}#openWA{padding:6px}main header{min-height:46px;padding:2px 8px}}
 </style>
 <dialog aria-label="WhatsApp Inbox"><aside><header><h1>WhatsApp</h1><button id="refresh" aria-label="Refresh"></button><button id="close" aria-label="Close inbox"></button></header>
 <div id="sender" hidden></div><label class="search"><span id="lens"></span><input id="search" type="search" placeholder="Search student, parent or number" aria-label="Search chats"></label>
 <div class="filters"><button class="on" id="all">All</button><button id="unread">Unread</button></div><div id="manualFilters" hidden><select id="grade" aria-label="Filter by class"></select><span id="sum"></span></div><div id="list"></div></aside>
 <main><div id="welcome" class="empty"></div>
 <header hidden><button id="back" aria-label="Back to chats"></button><div class="avatar"></div><div class="copy"><b></b><small></small></div><button id="exit" aria-label="Close"></button></header>
 <div id="log" hidden></div><div role="status" id="notice"></div><div class="hint" hidden></div>
 <div class="preview" hidden><span></span><button id="remove" aria-label="Remove file"></button></div>
 <footer hidden><input type="file" id="pick" hidden accept="image/png,image/jpeg,application/pdf"><button id="attach" aria-label="Attach image or PDF"></button>
 <textarea rows="1" maxlength="4096" placeholder="Type a message" aria-label="Message"></textarea><button id="send" aria-label="Send"></button></footer>
 <section hidden id="review">
 <details id="periods"><summary id="periodSummary"></summary>
 <label><input type="checkbox" id="allDues">All dues</label><div id="periodList"></div></details>
 <label>Message template<select id="language"><option value="en">English</option><option value="hi">हिन्दी</option><option value="hinglish">Hinglish</option><option value="short">Short reminder</option></select></label>
 <div id="sendAs"></div>
 <label><input type="checkbox" id="consent">I checked the parent’s number and permission to receive reminders.</label>
 <div id="draftNote" role="status"></div>
 <a id="openWA" rel="noopener noreferrer" referrerpolicy="no-referrer" aria-disabled="true">Open WhatsApp ↗</a>
 </section></main></dialog>`;
 const $=s=>root.querySelector(s),d=$('dialog'),list=$('#list'),log=$('#log'),input=$('textarea'),pick=$('#pick'),badge=trigger.querySelector('b');
 const paths={close:'M6 6l12 12M6 18L18 6',back:'M20 12H4m7-7-7 7 7 7',lens:'M17 10a7 7 0 1 1-14 0 7 7 0 1 1 14 0zm-2 5 6 6',refresh:'M21 11a9 9 0 1 0-2 7M21 4v7h-7',send:'M3 3l18 9-18 9 3-9zM6 12h15',attach:'M9 13l7-7a3 3 0 0 1 4 4L10 20A5 5 0 0 1 3 13L14 2',chat:'M4 17a10 10 0 1 1 4 4l-6 1zM8 10h8M8 14h5'};
 function icon(k){const svg=document.createElementNS('http://www.w3.org/2000/svg','svg'),p=document.createElementNS(svg.namespaceURI,'path');svg.setAttribute('viewBox','0 0 24 24');p.setAttribute('d',paths[k]);svg.append(p);return svg;}
 for(const id of ['back','close','exit','remove','refresh','lens','send','attach'])$('#'+id).append(icon(['exit','remove'].includes(id)?'close':id));
 function el(tag,cls='',text=''){const e=document.createElement(tag);e.className=cls;e.textContent=text;return e;}
 const empty=(title,text)=>{const a=el('div','empty');a.append(icon('chat'),el('h2','',title),el('p','',text));return a;};
 const token=()=>sessionStorage.getItem('authToken');
 let session,peer='',chats=[],onlyUnread=false,seq=0,epoch=0,until=0,busy=false,messages=[],more=false,configured=false;
 function showBadge(n){
   trigger.dataset.count=n?String(n):'';
   for(const item of document.querySelectorAll('[data-rf-route="rfInbox"] small'))item.textContent=n?n+' unread messages':'Fee reminders and parent messages';
   badge.hidden=!n;badge.textContent=n>99?'99+':String(n);}
 async function api(url,body,blob=false){
   const auth=token();
   if(!auth||d.open&&auth!==session){close();throw Error('Sign in again.');}
   const r=await fetch(url.startsWith('manual')?'/api/fee-reminders/'+url:'/api/whatsapp/'+url,{method:body?'POST':'GET',cache:'no-store',headers:{Authorization:'Bearer '+auth,...(body?{'Content-Type':'application/json'}:{})},body:body?JSON.stringify(body):undefined});
   if(auth!==token()||r.status===401){close();throw Error('Sign in again.');}
   if(!r.ok)throw Error((await r.json().catch(()=>null))?.error||'Connection interrupted.');
   return blob?r.blob():r.json();
 }
 function close(){clearDue();if(!token()||token()!==session)showBadge(0);epoch++;seq++;session=null;chats=[];peer='';messages=[];input.value='';pick.value='';$('#search').value='';log.replaceChildren();list.replaceChildren();$('main b').textContent=$('main small').textContent=$('main .avatar').textContent=$('.preview span').textContent='';d.close();}
 const name=x=>x.profile||x.students?.[0]||'+'+x.peer;
 const initials=x=>name(x).split(/\s+/).slice(0,2).map(s=>Array.from(s)[0]).join('').toUpperCase();
 const time=s=>new Date(s).toLocaleTimeString('en-IN',{hour:'2-digit',minute:'2-digit'});
 const date=s=>new Date(s).toLocaleDateString('en-IN',{day:'numeric',month:'short',year:'numeric'});
 function drawList(){
   const q=$('#search').value.trim().toLowerCase(),items=chats.filter(x=>(!onlyUnread||x.unread)&&[x.profile,'+'+x.peer,...(x.students||[])].join(' ').toLowerCase().includes(q));
   const scroll=list.scrollTop;list.replaceChildren();
   for(const x of items){
     const btn=el('button','contact'+(x.peer===peer?' active':'')),copy=el('div','copy'),meta=el('span','time',date(x.stamp)===date(Date.now())?time(x.stamp):date(x.stamp));
     copy.append(el('b','',name(x)));
     if(x.students?.length)copy.append(el('small','',x.students.join(', ')));
     copy.append(el('small','',(x.incoming?'':'You: ')+(x.body||x.filename||'Attachment')));
     if(x.unread)meta.append(el('b','badge',x.unread));
     btn.append(el('span','avatar',initials(x)),copy,meta);btn.onclick=()=>select(x);list.append(btn);
   }
   list.scrollTop=scroll;
   if(!items.length)list.append(empty(!configured?'Connect WhatsApp':q?'No matching chats':onlyUnread?'All caught up':'No chats yet',!configured?'Connect the school’s WhatsApp account on Render, then subscribe to messages in Meta. No messages have been sent.':q?'Try a student name or phone number.':'New messages will appear here.'));
   showBadge(chats.reduce((n,x)=>n+x.unread,0));
 }
 function filter(flag){onlyUnread=flag;$('#all').classList.toggle('on',!flag);$('#unread').classList.toggle('on',flag);drawList();}
 $('#all').onclick=()=>filter(false);$('#unread').onclick=()=>filter(true);
 function compose(){
   const active=!!peer&&Date.now()<until;
   $('footer').hidden=!active;$('.hint').hidden=!peer||active;
   $('.hint').textContent='Reply window closed. Wait for a new WhatsApp message from this contact.';
   $('.preview').hidden=!active||!pick.files.length;$('.preview span').textContent=pick.files[0]?.name||'';
   input.maxLength=pick.files.length?1024:4096;
   $('#send').disabled=busy||!active||(!input.value.trim()&&!pick.files.length);
   input.disabled=pick.disabled=$('#attach').disabled=$('#remove').disabled=busy;
 }
 function select(x){
   if(busy)return;
   seq++;peer=x?.peer||'';until=0;more=false;messages=[];log.replaceChildren();d.classList.toggle('chat',!!x);
   $('main header').hidden=log.hidden=!x;$('#welcome').hidden=!!x;$('#notice').textContent='';input.value='';input.style.height='';pick.value='';compose();drawList();
   if(!x)return;
   $('main .avatar').textContent=initials(x);$('main b').textContent=name(x);
   const detail='+'+peer+(x.students?.length?'  •  '+x.students.join(', '):'');
   $('main small').textContent=detail;$('main small').title=detail;
   thread();
 }
 function paint(older){
   const bottom=log.scrollHeight-log.scrollTop-log.clientHeight,prev=log.scrollTop;
   log.replaceChildren();
   if(more){const b=el('button','','Earlier messages');b.id='older';b.onclick=()=>thread(true);log.append(b);}
   let day='';
   for(const m of messages){
     if(day!==date(m.stamp)){day=date(m.stamp);log.append(el('span','date',day));}
     const box=el('div','bubble'+(m.incoming?'':' out'));
     if(m.attachment){
       const b=el('button','file',m.filename||'Download image'),p=peer;
       b.prepend(icon('attach'));b.onclick=async()=>{
         try{
           const file=await api('chat/'+p+'/file/'+m.id,null,true);
           if(peer!==p)return;
           const a=el('a');a.download=m.filename||'photo.'+(m.mime==='image/png'?'png':'jpg');a.href=URL.createObjectURL(file);a.click();setTimeout(()=>URL.revokeObjectURL(a.href),30000);
         }catch(e){$('#notice').textContent=e.message;}
       };box.append(b);
     }
     box.append(document.createTextNode(m.body));
     const meta=el('span','meta',time(m.stamp));
     if(!m.incoming){
       const state=m.state,mark={read:'✓✓',delivered:'✓✓',sent:'✓',failed:'Failed',accepted:'Accepted',pending:'Pending',unknown:'Unconfirmed'}[state]||state;
       const t=el('span',state+(mark.startsWith('✓')?' tick':''),' '+mark);t.title=state;t.setAttribute('aria-label',state);meta.append(t);
     }
     box.append(meta);log.append(box);
   }
   log.scrollTop=older?log.scrollHeight-bottom-log.clientHeight:bottom<80?log.scrollHeight:prev;
 }
 async function thread(older=false){
   if(!peer)return;
   const n=++seq,p=peer,base='chat/'+p;
   try{
     const r=await api(base+(older?'?before='+messages[0].id:''));
     if(n!==seq||!d.open)return;
     if(!older&&messages.length&&r.messages.length&&messages.at(-1)?.id===r.messages.at(-1)?.id&&
       JSON.stringify(messages.slice(-60))===JSON.stringify(r.messages)&&!r.messages.some(m=>m.incoming&&!m.seen)){
       until=r.until;compose();return;
     }
     until=r.until;compose();
     if(older){messages=[...r.messages,...messages];more=r.more;}
     else{
       const overlap=messages.findIndex(m=>m.id===r.messages[0]?.id);
       messages=overlap>0?[...messages.slice(0,overlap),...r.messages]:r.messages;
       if(overlap<=0)more=r.more;
     }
     paint(older);
     const ids=r.messages.filter(m=>m.incoming&&!m.seen).map(m=>m.id);
     if(ids.length&&!document.hidden){
       await api(base+'/seen',{ids});
       if(n!==seq)return;
       const chat=chats.find(x=>x.peer===p);if(chat)chat.unread=Math.max(0,chat.unread-ids.length);drawList();
     }
   }catch(e){if(n===seq)$('#notice').textContent=e.message;}
 }
 let refreshId=0;
 async function refresh(){
   const e=epoch,n=++refreshId;
   try{
     const data=await api('chats');if(!d.open||e!==epoch||n!==refreshId)return;
     configured=data.configured;chats=data.chats;
     if(peer&&!chats.some(x=>x.peer===peer)){busy=false;select(null);}
     drawList();if(peer)await thread();
   }catch(err){if(e===epoch)list.replaceChildren(empty('Could not load chats',err.message));}
 }
 input.oninput=()=>{input.style.height='44px';input.style.height=input.scrollHeight+'px';compose();};
 input.onkeydown=e=>{if(e.key==='Enter'&&!e.shiftKey&&!e.isComposing&&matchMedia('(pointer:fine)').matches){e.preventDefault();$('#send').click();}};
 $('#attach').onclick=()=>pick.click();$('#remove').onclick=()=>{pick.value='';compose();};
 pick.onchange=()=>{if(pick.files[0]?.size>5242880){pick.value='';$('#notice').textContent='Choose a file up to 5 MB.';}compose();};
 $('#send').onclick=async()=>{
   if(busy||!peer||Date.now()>=until)return compose();
   const e=epoch,p=peer,f=pick.files[0],text=input.value.trim();
   if(f&&text.length>1024){$('#notice').textContent='Shorten the attachment caption to 1024 characters.';return;}
   busy=true;compose();$('#notice').textContent='Sending…';
   try{
     const body={requestId:crypto.randomUUID(),text};
     if(f)body.file={mime:f.type,name:f.name,data:await new Promise((resolve,reject)=>{
       const reader=new FileReader();reader.onload=()=>resolve(reader.result.split(',')[1]);reader.onerror=()=>reject(Error('Could not open file.'));reader.readAsDataURL(f);
     })};
     if(epoch!==e||p!==peer)return;
     await api('chat/'+p+'/reply',body);
     if(epoch!==e)return;
     input.value='';pick.value='';input.style.height='';$('#notice').textContent='';log.scrollTop=log.scrollHeight;
   }catch(err){if(epoch===e)$('#notice').textContent=err.message;}
   finally{if(epoch===e){busy=false;compose();await refresh();}}
 };
 // In manual mode we hand a reviewed draft to the logged-in WhatsApp account.
 // No Cloud API request, automated dispatch, or synthetic delivery receipt.
 let manual=null,selected=null,generation=0,readyUntil=0;
 const money=paise=>'₹'+(paise/100).toLocaleString('en-IN',{maximumFractionDigits:2});
 const tel=s=>s?'+'+s.replace(/^91(\d{5})(\d{5})$/,'91 $1 $2'):'No valid mobile number';
 const fmtDay=s=>new Date(s+'T12:00:00+05:30').toLocaleDateString('en-IN',{day:'numeric',month:'short',year:'numeric',timeZone:'Asia/Kolkata'});
 const language=$('#language'),grade=$('#grade'),review=$('#review'),openWA=$('#openWA'),confirm=$('#consent'),note=$('#draftNote');
 const allDues=$('#allDues'),periodList=$('#periodList');
 let choices=[];
 const subtotal=items=>Object.values(items).reduce((a,b)=>a+b,0);
 function periodLabel(key,hi=false){
   if(key==='other')return hi?'अन्य शुल्क':'Other fees';
   if(key.startsWith('annual-')){
     const year=Number(key.slice(7));
     return (hi?'वार्षिक शुल्क ':'Annual ')+year+'–'+(year+1);
   }
   return new Date(key+'-01T12:00:00Z').toLocaleDateString(hi?'hi-IN':'en-IN',{month:'short',year:'numeric',timeZone:'UTC'});
 }
 function resetChoices(row){
   periodList.replaceChildren();choices=[];$('#periods').open=false;
   if(!row)return;
   for(const key of Object.keys(row.periods).sort()){
     const box=el('input'),label=el('label');
     box.type='checkbox';box.checked=true;box.onchange=previewDue;
     label.append(box,el('span','',periodLabel(key)),el('strong','',money(subtotal(row.periods[key]))));
     choices.push({box,key});periodList.append(label);
   }
 }
 allDues.onchange=()=>{for(const {box} of choices)box.checked=allDues.checked;previewDue();};
 function portion(row){
   const keys=choices.filter(x=>x.box.checked).map(x=>x.key);
   const total=keys.reduce((n,key)=>n+subtotal(row.periods[key]),0);
   return {keys,total,partial:keys.length!==choices.length};
 }
 function template(row,data,lang){
   const school=data.school||'School office',name=[row.name,row.grade].filter(Boolean).join(' · '),day=fmtDay(data.today);
   const {keys,total,partial}=portion(row),amount=money(total);
   const heading=partial?'Selected dues':'Total due';
   const labels={'Regular fee':'स्कूल फीस','Late fee':'विलंब शुल्क','Transport fee':'वाहन शुल्क','Half-yearly exam fee':'अर्धवार्षिक परीक्षा शुल्क','Yearly exam fee':'वार्षिक परीक्षा शुल्क','Material fee':'सामग्री शुल्क','Uniform fee':'यूनिफॉर्म शुल्क'};
   const lines=keys.map(key=>{
     const items=row.periods[key];
     const breakdown=Object.entries(items).map(([k,v])=>(lang==='hi'?labels[k]||k:k)+' '+money(v)).join(' + ');
     const detail=lang==='short'||(Object.keys(items).length===1&&items['Regular fee'])?'':' ('+breakdown+')';
     return periodLabel(key,lang==='hi')+' – '+money(subtotal(items))+detail;
   }).join('\n');
   if(lang==='hi')return '*'+school+'*\n\nआदरणीय अभिभावक,\n'+name+' की '+day+' तक की बकाया फीस का विवरण\n\n'+lines+'\n*'+(partial?'चयनित बकाया':'कुल बकाया')+' – '+amount+'*\n\nकृपया यह राशि जमा करें। यदि भुगतान हो चुका है, तो कृपया स्कूल कार्यालय को सूचित करें।\nधन्यवाद।';
   if(lang==='short')return '*'+school+'*\n'+name+' · '+day+'\n'+lines+'\n*'+heading+' – '+amount+'*\nPlease pay or inform the school if already paid.';
   if(lang==='hinglish')return '*'+school+'*\n\nNamaste,\n'+name+' ki '+day+' tak ki pending fees\n\n'+lines+'\n*'+heading+' – '+amount+'*\n\nKripya baaki fees jama kar dein. Agar payment ho gaya hai toh school office ko bata dein. Dhanyavaad.';
   return '*'+school+'*\n\nDear Parent,\nFee reminder for '+name+' as of '+day+'.\n\n'+lines+'\n*'+heading+' – '+amount+'*\n\nPlease clear the balance. If you have already paid, please let the school office know. Thank you.';
 }
 function invalidate(){
   generation++;readyUntil=0;confirm.checked=false;confirm.disabled=false;
   openWA.removeAttribute('href');openWA.setAttribute('aria-disabled','true');note.textContent='';
 }
 function manualList(){
   const query=$('#search').value.toLowerCase().trim(),filter=grade.value;
   const rows=manual.students.filter(x=>(!filter||x.grade===filter)&&
     ([x.name,x.grade,x.id,x.phone].join(' ').toLowerCase().includes(query)||
      (/^[+\d -]+$/.test(query)&&query.replace(/\D/g,'')&&x.phone?.includes(query.replace(/\D/g,'')))));
   $('#sum').textContent=rows.length+' due · '+money(rows.reduce((n,r)=>n+r.total,0));
   const offset=list.scrollTop;list.replaceChildren();
   for(const row of rows){
     const btn=el('button','contact'+(selected?.id===row.id?' active':''));
     const copy=el('div','copy');
     copy.append(el('b','',row.name),el('small','',[row.grade,tel(row.phone)].filter(Boolean).join(' · ')));
     btn.append(el('span','avatar',Array.from(row.name||'?')[0].toUpperCase()),copy,el('strong','amount',money(row.total)));
     btn.onclick=()=>chooseDue(row);list.append(btn);
   }
   list.scrollTop=offset;
   if(!rows.length)list.append(empty(query||filter?'No matching dues':'No fees due',query||filter?'Try another name or class.':'No unpaid fees are due through '+fmtDay(manual.today)+'.'));
 }
 function chooseDue(row){
   invalidate();selected=row;review.hidden=!row;log.hidden=!row;
   d.classList.toggle('chat',!!row);$('main header').hidden=!row;$('#welcome').hidden=!!row;
   log.replaceChildren();manualList();resetChoices(row);
   if(!row)return;
   $('main .avatar').textContent=Array.from(row.name||'?')[0].toUpperCase();

   $('main small').textContent=[row.grade,tel(row.phone)].filter(Boolean).join(' · ');
   $('main small').title=$('main small').textContent;
   previewDue();
 }
 function previewDue(){
   invalidate();log.replaceChildren();
   const row=selected,{keys,total,partial}=portion(row);
   allDues.checked=!partial;allDues.indeterminate=partial&&keys.length>0;
   $('main b').textContent=row.name+' · '+money(total);
   $('#periodSummary').textContent='Choose months · '+(partial?keys.length+' of '+choices.length:'All dues')+' · '+money(total);
   if(!keys.length){
     confirm.disabled=true;log.append(empty('Select at least one due','Choose the months to include in this reminder.'));return;
   }
   log.append(el('span','date','Draft · '+fmtDay(manual.today)),el('div','bubble out draft',template(row,manual,language.value)));
   $('#sendAs').textContent='Use WhatsApp Business '+tel(manual.sender)+'. Check the sender, then press Send in WhatsApp.';
   confirm.disabled=!row.phone||row.phone===manual.sender;
   if(confirm.disabled)note.textContent='Update the parent’s mobile number in Student Database first.';
   log.scrollTop=0;
 }
 function clearDue(){
   invalidate();manual=selected=null;resetChoices(null);$('#periodSummary').textContent='';
   review.hidden=$('#manualFilters').hidden=$('#sender').hidden=true;
   $('main small').title='';$('#sender').textContent=$('#sendAs').textContent=$('#sum').textContent='';
   grade.replaceChildren();$('.filters').hidden=false;$('#search').placeholder='Search student, parent or number';
 }
 async function loadDue(){
   const e=epoch;generation++;
   if(manual){chooseDue(null);list.replaceChildren(empty('Updating dues…',''));}
   const guard=generation;
   try{
     const data=await api('manual');
     if(e!==epoch||guard!==generation||!d.open)return;
     if(!data.manual){clearDue();return refresh();}
     manual=data;$('.filters').hidden=true;$('#manualFilters').hidden=$('#sender').hidden=false;
     $('#search').placeholder='Search student, class or mobile';
     $('#sender').textContent='WhatsApp Business  ·  '+tel(data.sender);
     if(!document.documentElement.classList.contains('rf-android-app')){
       const web=el('a','','Open WhatsApp Web ↗');
       web.href='https://web.whatsapp.com/';web.target='_blank';web.rel='noopener noreferrer';
       web.style.cssText='display:block;color:inherit;margin-top:5px;width:fit-content';
       $('#sender').append(web);
     }
     $('#welcome').replaceChildren(empty('Fee reminders','Choose a student to preview their balance. Send manually from the school’s WhatsApp Business account. Replies stay in WhatsApp.'));
     const old=grade.value;
     grade.replaceChildren(new Option('All classes',''));
     for(const name of [...new Set(data.students.map(x=>x.grade).filter(Boolean))].sort((a,b)=>a.localeCompare(b,'en',{numeric:true})))grade.add(new Option(name,name));
     grade.value=old||'';if(grade.selectedIndex<0)grade.selectedIndex=0;
     chooseDue(null);
   }catch(err){
     if(e===epoch&&d.open){clearDue();list.replaceChildren(empty('Could not load fees',err.message));}
   }
 }
 language.onchange=()=>{if(selected)previewDue();};
 grade.onchange=()=>chooseDue(null);
 $('#search').oninput=()=>manual?chooseDue(null):drawList();
 confirm.onchange=async()=>{
   if(!confirm.checked||!selected||!portion(selected).total)return invalidate();
   const n=++generation,old=selected;
   confirm.disabled=true;note.textContent='Checking today’s balance…';
   try{
     const data=await api('manual?student='+encodeURIComponent(old.id));
     if(generation!==n||!d.open)return;
     if(!data.manual||data.sender!==manual.sender||data.today!==manual.today||data.school!==manual.school){await loadDue();return;}
     const row=data.students[0];
     if(!row){
       manual.students=manual.students.filter(x=>x.id!==old.id);chooseDue(null);
       list.prepend(el('div','hint','No balance due for '+old.name+'. Draft removed.'));return;
     }
     if(JSON.stringify(row)!==JSON.stringify(old)){
       manual.students=manual.students.map(x=>x.id===old.id?row:x);chooseDue(row);
       note.textContent='Details changed. Check the updated draft and confirm again.';return;
     }
     if(!/^[1-9]\d{7,14}$/.test(row.phone)||row.phone===data.sender)throw Error('Check the registered parent number.');
     readyUntil=Date.now()+60000;
     openWA.href='https://wa.me/'+row.phone+'?text='+encodeURIComponent(template(row,data,language.value));
     openWA.removeAttribute('aria-disabled');note.textContent='Balance checked. Ready to open WhatsApp.';
   }catch(err){if(generation===n){invalidate();note.textContent=err.message;}}
   finally{if(generation===n)confirm.disabled=false;}
 };
 openWA.onclick=e=>{
   if(!readyUntil||Date.now()>=readyUntil||session!==token()||!confirm.checked){
     e.preventDefault();invalidate();note.textContent='Confirm the parent and recheck the balance.';return;
   }
   const n=generation;
   setTimeout(()=>{if(n===generation){invalidate();note.textContent='Check WhatsApp to confirm whether you sent the message.';}},0);
 };
 if(!document.documentElement.classList.contains('rf-android-app'))openWA.target='_blank';
 $('#close').onclick=$('#exit').onclick=close;$('#back').onclick=()=>manual?chooseDue(null):select(null);$('#refresh').onclick=()=>manual||!configured?loadDue():refresh();
 window.rfInboxBack=()=>{if(!d.open)return false;if(manual&&selected)chooseDue(null);else if(peer&&!busy)select(null);else close();return true;};
 d.oncancel=e=>{e.preventDefault();window.rfInboxBack();};
 trigger.onclick=()=>{
   if(d.open||!token())return;
   if(document.getElementById('mainAppWrapper')?.classList.contains('drawer-open'))document.getElementById('closeNav')?.click();
   session=token();busy=false;epoch++;d.showModal();filter(false);select(null);
   $('#welcome').replaceChildren(empty('WhatsApp Inbox','Select a conversation to read and reply.'));
   list.replaceChildren(empty('Loading…',''));loadDue();$('#close').focus();
 };
 let last='';
 async function poll(){
   if(token()!==last){if(d.open&&session!==token())close();showBadge(0);last=token();}
   if(document.hidden||!last)return;
   if(d.open){if(!manual&&configured&&!busy)await refresh();}
   else try{const r=await api('count');if(!d.open&&token()===last)showBadge(r.count);}catch{showBadge(0);}
 }
 document.addEventListener('visibilitychange',poll);
 function resize(){
   const v=window.visualViewport;
   if(v&&window.innerWidth<=740&&v.scale===1){
     d.style.height=v.height+'px';d.style.top=v.offsetTop+'px';d.style.bottom='auto';
   }else if(v){d.style.height=d.style.top=d.style.bottom='';}
 }
 window.visualViewport?.addEventListener('resize',resize);
 window.visualViewport?.addEventListener('scroll',resize);
 resize();
 setInterval(()=>{if(d.open&&token()!==session)close();if(readyUntil&&Date.now()>=readyUntil){invalidate();note.textContent='Check the balance again before sending.';}if(d.open&&until&&Date.now()>=until){until=0;compose();}if(!token()&&!badge.hidden)showBadge(0);},1000);
 poll();
 setInterval(()=>{if(d.open)poll();},6000);
 setInterval(()=>{if(!d.open)poll();},40000);
})();
