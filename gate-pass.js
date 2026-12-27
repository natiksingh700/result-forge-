(() => {
    'use strict';
    const desk = document.createElement('dialog');
    desk.id = 'gateDesk';
    desk.setAttribute('aria-labelledby','gateTitle');
    desk.innerHTML = `<style>
    #gateDesk{width:min(940px,95vw);max-height:92dvh;margin:auto;padding:clamp(14px,3vw,26px);border:none;border-radius:18px;
        background:var(--paper);color:var(--ink);font:14px/1.45 var(--portal-font);overflow:auto}
    #gateDesk,#gateDesk *{box-sizing:border-box;min-width:0}
    #gateDesk::backdrop{background:#091e38aa}
    #gateDesk [hidden]{display:none!important}
    #gateDesk .gpBar{display:flex;flex-wrap:wrap;gap:8px;align-items:center;justify-content:space-between}
    #gateDesk h2,#gateDesk h3{margin:0;letter-spacing:0;color:var(--ink);font-size:20px}
    #gateDesk h3{font-size:15px}
    #gateDesk small,#gateDesk p{display:block;font-size:12px;color:var(--muted);margin:6px 0 10px}
    #gateDesk label{display:grid;gap:4px;font-weight:650;font-size:13px;margin:10px 0}
    #gateDesk input,#gateDesk select,#gateDesk button{display:block;margin:0;background:var(--paper);color:var(--ink);
        font:inherit;border:1px solid var(--line);border-radius:9px;width:100%;padding:10px;box-shadow:none}
    #gateDesk button{width:auto;cursor:pointer;font-weight:650;font-size:13px}
    #gateDesk button:hover{border-color:var(--action)}
    #gateDesk button:disabled{opacity:.55;cursor:default}
    #gateDesk .gpPrimary{background:var(--action);color:white;border-color:transparent}
    #gateDesk .gpBody{display:grid;grid-template-columns:1fr 1fr;gap:22px;margin-top:14px}
    #gateDesk .gpPanel{background:var(--wash);padding:14px;border-radius:14px;border:1px solid var(--line)}
    #gateDesk #gpPeople{max-height:156px;overflow:auto}
    #gateDesk #gpPeople label{display:flex;gap:8px;align-items:center;overflow-wrap:anywhere;padding:8px;margin:0;border-bottom:1px solid var(--line)}
    #gateDesk input[type=checkbox]{width:17px;height:17px;flex:none;accent-color:var(--action)}
    #gateDesk #gpSlots{display:grid;grid-template-columns:1fr 1fr;gap:6px;margin:8px 0}
    #gateDesk #gpSlots button{width:100%;padding:9px 3px;font-size:12px;color:var(--muted)}
    #gateDesk #gpSlots .next{background:var(--soft-blue);color:var(--action-ink);border-color:var(--action-ink)}
    #gateDesk #gpSlots [aria-pressed=true]{background:var(--line);text-decoration:line-through}
    #gateDesk #gpPreview svg{width:100%;display:block}
    #gateDesk #gpStatus{margin:12px 0;font-weight:650}
    #gateDesk #gpCheck{padding:14px;background:var(--soft-blue);border-radius:12px}
    @media(max-width:700px){#gateDesk .gpBody{grid-template-columns:minmax(0,1fr);gap:12px}}
    </style>
    <div class="gpBar"><h2 id="gateTitle">Gate Pass</h2><button id="gpClose">Close</button></div>
    <div class="gpBody" id="gpBody">
      <div>
        <h3>Pass details</h3>
        <label>School name<input id="gpSchool" maxlength="160" placeholder="Set your school name in Institute Details"></label>
        <label>Location / tagline<input id="gpLocation" maxlength="160"></label>
        <label>Print for<select id="gpMode"><option value="manual">Enter student details</option><option value="students">Choose students</option></select></label>
        <div id="gpManual">
          <label>Student name<input id="gpName" maxlength="120" required autocomplete="off" placeholder="Enter student name"></label>
          <label>Class / Section<input id="gpClass" maxlength="60" required autocomplete="off" placeholder="e.g. 5th A"></label>
        </div>
        <div id="gpPicker" hidden>
          <input id="gpSearch" aria-label="Find students" placeholder="Search name, class or admission no." type="search">
          <div class="gpBar"><button id="gpAll">Select matches</button><button id="gpNone">Clear selection</button></div>
          <div id="gpPeople"></div>
        </div>
        <label><span id="gpQtyLabel">Copies of this pass</span><input type="number" id="gpQty" min="1" step="1" max="300" value="1"></label>
        <label>Date<input id="gpDate" type="date" min="1000-01-01" max="9999-12-31" required></label>
        <label>Reason<input id="gpReason" maxlength="110" required placeholder="e.g. Early pickup"></label>
        <small>School details come from Institute Details. Edits here apply only to this print job.</small>
      </div>
      <div class="gpPanel">
        <div class="gpBar"><h3>Preview</h3><small>94 × 71 mm</small></div>
        <div id="gpPreview"></div>
        <div class="gpBar"><h3>First A4 sheet</h3><button id="gpReset">New sheet</button></div>
        <p>Tap positions already used or cut out. Tap again to free them. Blue positions print first, from top left.</p>
        <div id="gpSlots"></div>
        <small>A4 portrait · 100% scale · headers and footers off. Keep the same top edge. Only reuse sheets your printer accepts.</small>
      </div>
    </div>
    <div class="gpBar" id="gpActions"><div role="status" id="gpStatus"></div><button class="gpPrimary" id="gpPrint">Print / Save PDF</button></div>
    <div id="gpCheck" hidden><h3>Did the passes print correctly?</h3><p>Confirm to remember the remaining space on the last sheet in this browser. For cancelled prints or PDF only, keep the current positions.</p>
    <div class="gpBar"><button id="gpCancel">Keep positions</button><button class="gpPrimary" id="gpDone">Printed · update sheet</button></div></div>`;
    document.body.append(desk);
    const $ = id => desk.querySelector('#gp'+id);
    let schoolKey, used, people, selected, pending, fetchState, generation=0;
    const positions = [0,1,2,3,4,5];
    const byStudent = () => $('Mode').value==='students';
    const manualStudent = () => ({studentName:$('Name').value.trim(),classSection:$('Class').value.trim()});
    const selectedStudents = () => [...selected].map(i=>people[i]).filter(Boolean);
    const completeStudent = s => !!String(s?.studentName||'').trim() && !!String(s?.classSection||'').trim();
    const todayInIndia = () => {
        const parts=new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Kolkata',year:'numeric',month:'2-digit',day:'2-digit'}).formatToParts(new Date());
        return ['year','month','day'].map(k=>parts.find(p=>p.type===k).value).join('-');
    };

    const slots = positions.map(i=>{
        const button=document.createElement('button');
        button.onclick=()=>{
            if (used.has(i)) used.delete(i);
            else used.add(i);
            remember();
            refresh();
        };
        $('Slots').append(button);
        return button;
    });
    function remember(){
        try {localStorage.setItem(schoolKey,JSON.stringify([...used]));} catch {}
    }
    function restore(){
        try {return new Set(JSON.parse(localStorage.getItem(schoolKey)).filter(i=>positions.includes(i)));}
        catch {return new Set();}
    }
    function list(){
        const q=$('Search').value.trim().toLowerCase();
        const box=$('People');
        box.replaceChildren();
        people.forEach((s,i)=>{
            const name=[s.studentName,s.classSection,s.admitCardNo||s.id].filter(Boolean).join(' · ');
            if(!name.toLowerCase().includes(q)) return;
            const label=document.createElement('label'), tick=document.createElement('input');
            tick.type='checkbox';
            tick.checked=selected.has(i);
            tick.value=i;
            tick.onchange=()=>{if(tick.checked)selected.add(i);else selected.delete(i);refresh();};
            label.append(tick,name);
            box.append(label);
        });
        if (!box.children.length) box.textContent=fetchState||'No students found.';
    }
    // A fixed SVG viewBox gives the preview and every print slot identical proportions.
    function pass(student){
        const svg=document.createElementNS('http://www.w3.org/2000/svg','svg');
        svg.setAttribute('viewBox','0 0 470 355');
        svg.setAttribute('role','img');
        svg.setAttribute('aria-label','School gate pass');
        svg.innerHTML='<rect x="2" y="2" width="466" height="351" fill="white" stroke="#3385c6" stroke-width="3"/>';
        const ctx=document.createElement('canvas').getContext('2d');
        function text(value,x,y,size,width,center=false){
            const el=document.createElementNS(svg.namespaceURI,'text');
            el.textContent=value;
            ctx.font='bold '+size+'px Arial';
            const fit=Math.min(size,size*width/Math.max(1,ctx.measureText(value).width));
            if (fit<11) svg.dataset.long='true';
            for(const [k,v] of Object.entries({x,y,'font-size':fit,'font-weight':700,'font-family':'Arial, sans-serif',
                'text-anchor':center?'middle':'start',fill:'#101820'})) el.setAttribute(k,v);
            svg.append(el);
        }
        function lines(value,x,y,size,width){
            ctx.font='bold '+size+'px Arial';
            let split=value.length;
            if(ctx.measureText(value).width>width){
                split=Math.floor(value.length/2);
                const space=value.lastIndexOf(' ',split), next=value.indexOf(' ',split);
                if(space>split*.7) split=space;
                else if(next>0 && next<split*1.3) split=next;
            }
            const center=x===235;
            text(value.slice(0,split),x,y,size,width,center);
            if(split<value.length)text(value.slice(split).trim(),x,y+size+2,size,width,center);
        }
        lines($('School').value.trim(),235,26,19,438);
        text($('Location').value.trim(),235,67,14,438,true);
        text('GATE PASS',235,109,36,430,true);
        const row=(label,value,y)=>{
            text(label,16,y,17,133);
            // Incomplete details preview a prompt only; printing is disabled.
            lines(value||'Required',155,y,17,298);
        };
        row('Name:',student?.studentName||'',144);
        row('Class / Section:',student?.classSection||'',183);
        row('Date:',$('Date').value.split('-').reverse().join('/'),222);
        row('Reason:',$('Reason').value.trim(),250);
        svg.insertAdjacentHTML('beforeend','<path stroke="#172737" d="M104 312h262"/>');
        text('Teacher’s Name and Signature',235,336,16,430,true);
        return svg;
    }
    function refresh(){
        const qty=Number($('Qty').value);
        const count=(byStudent()?selected.size:1)*qty;
        const free=6-used.size;
        const pages=1+Math.ceil(Math.max(0,count-free)/6);
        let issue='';
        if(!$('School').value.trim()) issue='Enter the school name.';
        else if(!free) issue='Sheet full. Select New sheet or free a position.';
        else if(!qty||!$('Qty').validity.valid||count>300) issue='Choose 1 to 300 passes in total.';
        else if(!byStudent()&&!manualStudent().studentName) issue='Enter the student name.';
        else if(!byStudent()&&!manualStudent().classSection) issue='Enter the class / section.';
        else if(!count) issue='Choose at least one student.';
        else if(byStudent()&&selectedStudents().some(s=>!completeStudent(s))) issue='Every selected student needs a name and class / section. Update the student record or enter their details manually.';
        else if(!$('Date').value||!$('Date').validity.valid) issue='Choose a valid date.';
        else if(!$('Reason').value.trim()) issue='Enter the reason for the gate pass.';
        const sample=pass(byStudent()?people[selected.values().next().value]:manualStudent());
        $('Preview').replaceChildren(sample);
        if(!issue&&sample.dataset.long) issue='Shorten the school details, student name, class or reason to fit the pass.';
        let available=0;
        slots.forEach((btn,i)=>{
            const taken=used.has(i), next=!taken&&!issue&&available++<count;
            btn.setAttribute('aria-pressed',String(taken));
            btn.classList.toggle('next',next);
            btn.textContent=(i+1)+' · '+(taken?'Used':next?'Print':'Free');
        });
        $('Print').disabled=!!issue;
        $('Status').textContent=issue||count+' pass'+(count===1?'':'es')+' · '+pages+' A4 sheet'+(pages===1?'':'s');
        return !issue;
    }
    $('Mode').onchange=()=>{
        $('Picker').hidden=!byStudent();
        $('Manual').hidden=byStudent();
        $('Name').disabled=$('Class').disabled=byStudent();
        $('QtyLabel').textContent=byStudent()?'Copies per student':'Copies of this pass';
        refresh();
    };
    $('Search').oninput=list;
    $('All').onclick=()=>{for(const tick of $('People').querySelectorAll('input'))selected.add(+tick.value);list();refresh();};
    $('None').onclick=()=>{selected.clear();list();refresh();};
    $('Reset').onclick=()=>{used.clear();remember();refresh();};
    for(const id of ['School','Location','Name','Class','Date','Reason','Qty']) $(id).oninput=refresh;
    function review(value){
        $('Body').hidden=$('Actions').hidden=value;
        $('Check').hidden=!value;
        desk.scrollTop=0;
    }
    $('Close').onclick=()=>desk.close();
    $('Cancel').onclick=()=>{pending=null;review(false);refresh();};
    $('Done').onclick=()=>{
        used=pending.size===6?new Set():pending;
        remember();
        selected.clear();
        $('Qty').value=1;
        $('Reason').value=$('Name').value=$('Class').value='';
        list();
        $('Cancel').click();
    };
    document.getElementById('gateOpen').onclick=async()=>{
        const account=sessionStorage.currentUser, current=++generation;
        schoolKey='gate-sheet-v1_'+account;
        used=restore();
        selected=new Set();
        people=[];
        fetchState='Loading students…';
        $('School').value=localStorage.getItem('instName_'+account)||'';
        $('Location').value=localStorage.getItem('instTagline_'+account)||'';
        $('Mode').value='manual';
        $('Qty').value=1;
        $('Search').value=$('Reason').value=$('Name').value=$('Class').value='';
        $('Date').value=todayInIndia();
        review(false);
        list();
        $('Mode').onchange();
        desk.showModal();
        try {
            const response=await fetch('/api/students',{headers:{Authorization:'Bearer '+sessionStorage.authToken},cache:'no-store'});
            const data=await response.json();
            if(!response.ok||!Array.isArray(data))throw Error();
            if(current!==generation||account!==sessionStorage.currentUser)return;
            people=data.filter(s=>!s.academicCompleted);
            fetchState='';
        } catch {
            if(current!==generation)return;
            fetchState='Could not load students. Reopen Gate Pass to retry.';
        }
        list();
    };
    $('Print').onclick=()=>{
        if(!refresh())return;
        const batch=byStudent()?selectedStudents():[manualStudent()];
        const cards=batch.map(pass);
        if(cards.some(card=>card.dataset.long)){
            $('Status').textContent='A selected name or class is too long. Shorten it using Enter student details and try again.';
            return;
        }
        const win=window.open('','_blank');
        if(!win){$('Status').textContent='Allow pop-ups and try again.';return;}
        const doc=win.document;
        doc.title='Gate passes';
        const style=doc.createElement('style');
        style.textContent=`@page{size:A4 portrait;margin:0}
            body{margin:0;background:#e6edf4}
            section{position:relative;width:210mm;height:296mm;background:white;margin:0 auto;break-inside:avoid}
            section+section{break-before:page}
            svg{position:absolute;width:94mm;height:71mm;display:block}
            @media screen{section{margin:8px auto}}
            @media print{body{background:white}}`;
        doc.head.append(style);
        let page;
        pending=new Set(used);
        for(const card of cards)for(let copy=0;copy<Number($('Qty').value);copy++){
            if(!page||pending.size===6){
                if(page)pending.clear();
                page=doc.createElement('section');
                doc.body.append(page);
            }
            const i=positions.find(slot=>!pending.has(slot));
            const node=card.cloneNode(true);
            node.style.left=(9+98*(i%2))+'mm';
            node.style.top=(12+75*Math.floor(i/2))+'mm';
            page.append(node);
            pending.add(i);
        }
        review(true);
        win.focus();
        win.print();
    };
})();
