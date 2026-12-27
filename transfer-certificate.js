(() => {
    'use strict';
    const dialog = document.createElement('dialog');
    dialog.id = 'tcDesk';
    dialog.setAttribute('aria-labelledby','tcTitle');
    const fields = {
        school:'School name', address:'School address', name:'Student name', admission:'Admission no.',
        father:'Father’s name', mother:'Mother’s name', dob:'Date of birth', joined:'Admission date',
        firstClass:'Class at admission', lastClass:'Last class attended', result:'Last examination / promotion',
        conduct:'General conduct', reason:'Reason for leaving', left:'Date of leaving', issued:'Date of issue', remarks:'Remarks'
    };
    const dates = ['dob','joined','left','issued'];
    const required = ['school','name','lastClass','reason','left','issued'];
    const paperStyle = `
        .tcPaper{box-sizing:border-box;background:white;color:#152c43;font:14px/1.4 Georgia,serif;
            padding:5%;border:4px double #24506b;overflow-wrap:anywhere;text-align:center}
        .tcPaper h1{font: bold 24px Georgia,serif;margin:0 0 4px}
        .tcPaper h2{font:bold 19px Georgia,serif;text-transform:uppercase;letter-spacing:1px;margin:18px 0}
        .tcPaper dl{display:grid;grid-template-columns:43% 57%;text-align:left;margin-top:14px}
        .tcPaper dt,.tcPaper dd{margin:0;padding:7px 3px;border-bottom:1px solid #d2dee4}
        .tcPaper dd{font-weight:bold}
        .tcPaper footer{display:flex;gap:10px;justify-content:space-between;margin-top:55px;break-inside:avoid}
        @page{size:A4;margin:14mm}
    `;
    dialog.innerHTML = `<style>
        ${paperStyle.replace(/@page[^}]+}/,'')}
        #tcDesk{margin:auto;width:min(820px,94vw);max-height:91dvh;box-sizing:border-box;border:0;
            border-radius:18px;background:var(--paper);color:var(--ink);padding:clamp(14px,3vw,28px);font:14px/1.5 var(--portal-font);overflow:auto}
        #tcDesk::backdrop{background:#081f39aa}
        #tcDesk [hidden]{display:none!important}
        #tcDesk header,#tcDesk nav,#tcDesk .tcActions{display:flex;align-items:center;gap:10px;flex-wrap:wrap;margin-bottom:16px}
        #tcDesk header{justify-content:space-between}
        #tcDesk h2{font-size:20px;margin:0}
        #tcDesk button,#tcDesk input,#tcDesk select{box-sizing:border-box;font:inherit;border:1px solid var(--line);
            border-radius:9px;background:var(--wash);color:var(--ink);padding:10px;width:100%;min-width:0;margin:0}
        #tcDesk button{cursor:pointer;width:auto;font-weight:650;white-space:normal;overflow-wrap:anywhere}
        #tcDesk button.primary{background:var(--action);color:white}
        #tcDesk button:disabled{opacity:.5;cursor:wait}
        #tcDesk label{display:grid;gap:4px;min-width:0;font-size:13px;font-weight:650}
        #tcDesk .tcGrid{display:grid;gap:13px;grid-template-columns:repeat(auto-fit,minmax(min(245px,100%),1fr));margin:16px 0}
        #tcDesk #tcList button{display:block;width:100%;text-align:left;margin-top:8px}
        #tcDesk .tcActions{margin:18px 0 0;justify-content:flex-end}
        #tcDesk input:read-only{color:var(--muted)}
        #tcDesk #tcError{color:var(--danger);margin-top:12px}
        #tcDesk .tcPaper h2{color:#152c43}
    </style>
    <header><h2 id="tcTitle">Transfer Certificate</h2><button type="button" id="tcClose">Close</button></header>
    <nav><button id="tcNew">New TC</button><button id="tcSaved">Saved TCs</button></nav>
    <form id="tcForm" hidden>
        <label>Find a student<input id="tcFind" type="search" placeholder="Name, class or admission number"></label>
        <label>Student *<select id="tcStudent" required></select></label>
        <div class="tcGrid"></div>
        <div class="tcActions">* Required fields<button class="primary">Preview certificate</button></div>
    </form>
    <section id="tcArchive" hidden><input id="tcSearch" type="search" aria-label="Search certificates" placeholder="Search by TC number, name, class or admission number"><div id="tcList"></div></section>
    <section id="tcReview" hidden><article class="tcPaper"></article><div class="tcActions">
    <button id="tcBack">Edit details</button><button class="primary" id="tcIssue">Issue &amp; save TC</button>
    <button class="primary" id="tcPrint">Print / Save PDF</button></div></section>
    <div role="status" id="tcError"></div>`;
    document.body.append(dialog);
    const $ = s => dialog.querySelector(s);
    const form = $('#tcForm'), select = $('#tcStudent'), issue = $('#tcIssue');
    const input = key => form.elements.namedItem(key);
    for (const [key,label] of Object.entries(fields)) {
        const field = document.createElement('input'), wrap = document.createElement('label');
        field.name = key;
        field.type = dates.includes(key) ? 'date' : 'text';
        field.maxLength = 160;
        field.required = required.includes(key);
        field.readOnly = ['name','lastClass'].includes(key);
        wrap.append(label + (field.required ? ' *' : ''),field);
        $('.tcGrid').append(wrap);
    }
    let students, saved, draft, busy = false, account;
    const error = msg => { $('#tcError').textContent = msg; if (msg) $('#tcError').scrollIntoView({block:'nearest'}); };
    function show(panel) {
        for (const id of ['tcForm','tcReview','tcArchive']) $('#'+id).hidden = id !== panel;
        $('#tcNew').classList.toggle('primary',panel==='tcForm');
        $('#tcSaved').classList.toggle('primary',panel==='tcArchive');
        error('');
        dialog.scrollTop = 0;
    }
    async function api(path,body) {
        if (!account || account !== sessionStorage.currentUser) throw Error('Reopen the school account.');
        const res = await fetch('/api/'+path,{cache:'no-store',method:body?'POST':'GET',
            headers:{Authorization:'Bearer '+sessionStorage.authToken,'Content-Type':'application/json'},
            body:JSON.stringify(body)});
        const data = await res.json();
        if (!res.ok) throw Error(data.error || 'Could not load school records.');
        return data;
    }
    function lock(value) {
        busy = value;
        dialog.querySelectorAll('button').forEach(btn=>btn.disabled=value);
    }
    const iso = value => String(value||'').replace(/^(\d\d)[./-](\d\d)[./-](\d{4})$/,'$3-$2-$1');
    const pretty = date => date.split('-').reverse().join('-');
    const match = (text,q) => text.toLowerCase().includes(q.trim().toLowerCase());
    function fillStudent() {
        const s = students.find(r=>String(r.id)===select.value);
        const values = {name:s?.studentName,admission:s?.admitCardNo,father:s?.fatherName,mother:s?.motherName,
            dob:iso(s?.dob),joined:s?.admissionDate,lastClass:s?.classSection};
        for (const key of Object.keys(fields)) if (!['school','address','issued','left'].includes(key))
            input(key).value = values[key] || '';
    }
    function options() {
        const previous = select.value;
        select.replaceChildren(new Option('Choose student',''));
        for (const s of students) {
            const label = [s.studentName,s.classSection,s.admitCardNo||s.id,s.fatherName].filter(Boolean).join(' · ');
            if (match(label,$('#tcFind').value)) select.add(new Option(label,s.id));
        }
        select.value = previous;
        if (!select.value) { select.selectedIndex = 0; fillStudent(); }
    }
    select.onchange = fillStudent;
    $('#tcFind').oninput = options;
    $('#tcNew').onclick = () => show('tcForm');
    $('#tcClose').onclick = () => dialog.close();
    dialog.oncancel = e => { if (busy) e.preventDefault(); };
    document.getElementById('tcOpen').onclick = async () => {
        if (busy) return;
        account = sessionStorage.currentUser;
        form.reset();
        show('');
        dialog.showModal();
        lock(true);
        error('Loading students…');
        try {
            [students,saved] = await Promise.all([api('students'),api('transfer-certificates')]);
            select.replaceChildren();
            options();
            input('school').value = localStorage.getItem('instName_'+account)||'';
            const today = new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Kolkata',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date());
            input('issued').value = input('left').value = today;
            dates.forEach(k=>input(k).max=today);
            show('tcForm');
        } catch(e) {dialog.close(); alert(e.message);}
        finally {lock(false);}
    };
    function preview(data,serial) {
        show('tcReview');
        const paper = $('.tcPaper');
        paper.replaceChildren();
        const add = (tag,text,parent=paper) => {
            const node = document.createElement(tag);
            node.textContent = text;
            parent.append(node);
            return node;
        };
        add('h1',data.school);
        add('div',data.address);
        add('h2','Transfer Certificate');
        add('strong',serial?'TC-'+serial:'DRAFT · Not issued');
        const list = add('dl','');
        for (const [key,label] of Object.entries(fields)) {
            if (['school','address'].includes(key) || !data[key]) continue;
            add('dt',label,list);
            add('dd',dates.includes(key)?pretty(data[key]):data[key],list);
        }
        const footer = add('footer','');
        for (const text of ['Prepared by','School seal','Principal’s signature']) add('span',text,footer);
        $('#tcPrint').hidden = !serial;
        issue.hidden = !!serial;
        $('#tcBack').textContent = serial?'Saved TCs':'Edit details';
        $('#tcBack').onclick = () => serial ? archive() : show('tcForm');
    }
    form.onsubmit = e => {
        e.preventDefault();
        draft = {...Object.fromEntries(new FormData(form)),studentId:select.value};
        if (draft.left > draft.issued || draft.joined > draft.left || (draft.dob && draft.dob >= (draft.joined||draft.left)))
            return error('Check the order of birth, admission, leaving and issue dates.');
        const old = saved.find(row=>row.student_id===draft.studentId);
        if (old) return error('TC-'+old.serial+' already exists. Open Saved TCs to print it.');
        preview(draft);
    };
    issue.onclick = async () => {
        if (busy || !confirm('Issue a permanent TC for '+draft.name+'? Saved certificates are read-only. The student will remain in the database.')) return;
        lock(true);
        try {
            const row = await api('transfer-certificates',draft);
            saved.unshift(row);
            preview(row.certificate,row.serial);
            window.dispatchEvent(new Event('resultForge:activity-updated'));
        } catch(e) {error(e.message);}
        finally {lock(false);}
    };
    function archive() {
        show('tcArchive');
        const list = $('#tcList');
        list.replaceChildren();
        for (const {serial,certificate:c} of saved) {
            const label = ['TC-'+serial,c.name,c.lastClass,c.admission,pretty(c.issued)].filter(Boolean).join(' · ');
            if (!match(label,$('#tcSearch').value)) continue;
            const btn = document.createElement('button');
            btn.textContent = label;
            btn.onclick = () => preview(c,serial);
            list.append(btn);
        }
        if (!list.children.length) list.textContent = saved.length?'No matching certificates.':'No certificates issued yet.';
    }
    $('#tcSaved').onclick = async () => {
        lock(true);
        try { saved = await api('transfer-certificates'); $('#tcSearch').value=''; archive(); }
        catch(e) {error(e.message);}
        finally {lock(false);}
    };
    $('#tcSearch').oninput = archive;
    $('#tcPrint').onclick = () => {
        const win = window.open('','_blank');
        if (!win) return error('Allow pop-ups to print this certificate.');
        const style = win.document.createElement('style');
        style.textContent = paperStyle;
        win.document.head.append(style);
        win.document.title = $('.tcPaper strong').textContent;
        win.document.body.append($('.tcPaper').cloneNode(true));
        win.focus();
        win.print();
    };
})();
