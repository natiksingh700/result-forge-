(() => {
    'use strict';
    const dialog = document.createElement('dialog');
    dialog.id = 'tcDesk';
    dialog.setAttribute('aria-labelledby','tcTitle');
    const header = {school:'School name',address:'School address',phone:'Phone',email:'School email',board:'Board / affiliation'};
    const rows = {
        serial:'Certificate No.',admission:'Admission No.',pen:'PEN No.',apaar:'APAAR No.',
        name:'Student’s Name',father:'Father’s Name',mother:'Mother’s Name',guardian:'Guardian’s Name (if applicable)',
        nationality:'Nationality',religion:'Religion',category:'Caste & Category (Gen/OBC/SC/ST)',dob:'Date of Birth',
        birthplace:'Place of Birth',joined:'Date of Admission',firstClass:'Class in Which Admitted',
        lastClass:'Class Last Attended',subjects:'Subjects Studied',left:'Date of Leaving the School',
        failed:'Whether Failed in Any Class',reason:'Reason for Leaving the School',
        result:'Whether Qualified for Promotion to Higher Class',attendance:'Attendance Record',
        boardExam:'Board Exam Details',conduct:'Conduct & Behavior',dues:'Fee Dues Status',
        outstanding:'Any Outstanding Fees/Dues',discipline:'Disciplinary Actions Taken (if any)',
        activities:'Participation in Co-Curricular Activities',sports:'Games & Sports Participation',
        medium:'Medium of Instruction',migration:'Migration Certificate Issued',
        character:'Character Certificate Issued',remarks:'Additional Remarks'
    };
    const fields = {...header,...rows,issued:'Date of issue'};
    delete fields.serial;
    const number = (serial,c) => 'TC-'+String(serial).padStart(c.layout===2?6:1,'0');
    const dates = ['dob','joined','left','issued'];
    const required = ['school','name','lastClass','reason','left','issued'];
    const paperStyle = `
        .tcPaper{box-sizing:border-box;background:#fff;color:#111;font:600 12px/1.25 Arial,sans-serif;
            padding:2.6%;border:2px solid #111;overflow-wrap:anywhere;text-align:left}
        .tcPaper .tcHead{display:flex;align-items:center;justify-content:center;gap:4%;font:bold 12px/1.4 Georgia,serif;text-transform:uppercase}
        .tcPaper .tcHead img{width:17%;aspect-ratio:1;object-fit:contain}
        .tcPaper .tcHead div{min-width:0}
        .tcPaper .tcHead div div{margin-top:6px}
        .tcPaper .tcSchool{font-size:1.28em}
        .tcPaper .tcHeading{font:bold 2em Georgia,serif;text-align:center;text-decoration:underline;margin:1em 0 .55em}
        .tcPaper .tcPair{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:4%;break-inside:avoid}
        .tcPaper .tcLine{display:grid;grid-template-columns:55% 45%;padding:.46em 0;border-bottom:1px solid #d5d5d5;break-inside:avoid}
        .tcPaper .tcLine span{padding-right:6px}
        .tcPaper .tcSign{display:flex;justify-content:space-between;align-items:end;padding-top:5.5em;break-inside:avoid;text-align:center;font-weight:400}
        .tcPaper .tcSign div{width:28%;padding-top:.8em;border-top:2px solid;position:relative}
        .tcPaper .tcSign .tcPrincipalSignature{position:absolute;bottom:calc(100% + 4px);left:50%;transform:translateX(-50%);max-width:95%;max-height:3.8em;object-fit:contain;mix-blend-mode:multiply}
        .tcPaper .tcSign b{position:absolute;bottom:calc(100% + 5px);left:0;width:100%}
        @media print{
            body{margin:0}
            .tcPaper{font-size:9pt;min-height:280mm;display:flex;flex-direction:column;box-decoration-break:clone}
            .tcPaper .tcSign{margin-top:auto}
        }
        @page{size:A4;margin:8mm}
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
        #tcDesk .tcGrid h3{grid-column:1/-1;font-size:15px;color:var(--action-ink);margin:10px 0 0;border-bottom:1px solid var(--line);padding-bottom:6px}
        @media screen and (max-width:670px){
            #tcDesk .tcPair{display:block}
            #tcDesk .tcHeading{font-size:16px}
            #tcDesk .tcHead,#tcDesk .tcSign{font-size:10px}
            #tcDesk .tcSign div{width:32%}
        }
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
        const section = {school:'School details',admission:'Student particulars',firstClass:'Academic record',
            dues:'Fees & activities',migration:'Certificates & issue'}[key];
        if (section) {
            const heading = document.createElement('h3');
            heading.textContent = section;
            $('.tcGrid').append(heading);
        }
        const field = document.createElement('input'), wrap = document.createElement('label');
        field.name = key;
        field.type = dates.includes(key) ? 'date' : 'text';
        field.maxLength = 160;
        if (key==='email') field.type='email';
        if (key==='attendance') field.placeholder='Total working days: … | Days attended: …';
        if (key==='boardExam') field.placeholder='Roll no.: … | Year: …';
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
    const pretty = date => date.split('-').reverse().join('/');
    const match = (text,q) => text.toLowerCase().includes(q.trim().toLowerCase());
    function fillStudent() {
        const s = students.find(r=>String(r.id)===select.value);
        const values = {name:s?.studentName,admission:s?.admitCardNo,pen:s?.studentPen||s?.panId,apaar:s?.apaar||s?.apaarId||s?.apaarNumber,father:s?.fatherName,mother:s?.motherName,
            category:s?.category, dob:iso(s?.dob),joined:s?.admissionDatePrecision==='month'?'':s?.admissionDate,lastClass:s?.classSection};
        const monthOnly=s?.admissionDatePrecision==='month'&&s.admissionDate;
        input('joined').required=!!monthOnly;
        input('joined').title=monthOnly?'Recorded admission month '+s.admissionDate.slice(0,7)+'. Enter the verified actual day before issuing.':'';
        for (const key of Object.keys(fields)) if (!Object.hasOwn(header,key) && !['issued','left'].includes(key))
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
            input('address').value = localStorage.getItem('instAddress_'+account)||'';
            input('phone').value = localStorage.getItem('instPhone_'+account)||'';
            input('email').value = localStorage.getItem('instContactEmail_'+account)||'';
            input('board').value = ['boardSelect_','instAffiliation_'].map(k=>localStorage.getItem(k+account)).filter(x=>x&&x!=='none').join(' · ');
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
        const head = add('div','');
        head.className='tcHead';
        const logo = Object.hasOwn(data,'schoolLogo')?data.schoolLogo:localStorage.getItem('logoImg_'+account);
        if (/^data:image\/(png|jpeg|jpg|webp|gif);base64,/i.test(logo)) {
            const img = add('img','',head);
            img.alt=''; img.src=logo;
            img.onerror=()=>img.remove();
        }
        const info = add('div','',head);
        add('b',data.school,info).className='tcSchool';
        if (data.address) add('div',data.address,info);
        const contact = [data.phone && 'Phone: '+data.phone,data.email && 'Email: '+data.email].filter(Boolean);
        if (contact.length) add('div',contact.join(' | '),info);
        if (data.board) add('div','('+data.board+')',info);
        add('div','TRANSFER CERTIFICATE (TC)').className='tcHeading';
        let pair;
        Object.entries(rows).forEach(([key,label],i)=>{
            if (i<14 && i%2===0) {
                pair = add('div','');
                pair.className='tcPair';
            }
            const line = add('div','',i<14?pair:paper);
            line.className='tcLine';
            if (key==='result' && !data.layout) label='Last Examination / Promotion';
            add('span',(i+1)+'. '+label+':',line);
            let value = data[key];
            if (key==='serial') value = serial ? number(serial,data) : 'DRAFT';
            if (value && dates.includes(key)) value=pretty(value);
            add('strong',value||'—',line);
        });
        const footer = add('div','');
        footer.className='tcSign';
        add('div','Signature of Class Teacher',footer);
        const principal = add('div','Signature of Principal with Seal',footer);
        // Same school-scoped saved signature used by Generate Results / Admit Card.
        // Newly issued certificates keep the signature saved at issue time.
        const signature = Object.hasOwn(data,'principalSignature')
            ? data.principalSignature
            : localStorage.getItem('principalSig_'+account);
        if (/^data:image\/(png|jpeg|jpg|webp|gif);base64,/i.test(signature)) {
            const img = add('img','',principal);
            img.className = 'tcPrincipalSignature';
            img.alt = 'Principal Signature';
            img.src = signature;
            img.onerror = () => img.remove();
        }
        add('b',pretty(data.issued),add('div','Date of Issue',footer));
        $('#tcPrint').hidden = !serial;
        issue.hidden = !!serial;
        $('#tcBack').textContent = serial?'Saved TCs':'Edit details';
        $('#tcBack').onclick = () => serial ? archive() : show('tcForm');
    }
    form.onsubmit = e => {
        e.preventDefault();
        draft = {...Object.fromEntries(new FormData(form)),studentId:select.value};
        const selected=students.find(r=>String(r.id)===select.value);
        if(selected?.admissionDatePrecision==='month'&&draft.joined?.slice(0,7)!==selected.admissionDate.slice(0,7))return error('Enter the verified admission date within the recorded month '+selected.admissionDate.slice(0,7)+'.');
        if (draft.left > draft.issued || draft.joined > draft.left || (draft.dob && draft.dob >= (draft.joined||draft.left)))
            return error('Check the order of birth, admission, leaving and issue dates.');
        const old = saved.find(row=>row.student_id===draft.studentId);
        if (old) return error(number(old.serial,old.certificate)+' already exists. Open Saved TCs to print it.');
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
            const label = [number(serial,c),c.name,c.lastClass,c.admission,pretty(c.issued)].filter(Boolean).join(' · ');
            if (!match(label+' TC-'+serial,$('#tcSearch').value)) continue;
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
        // Measure at printable A4 width before the print dialog opens.
        const print = () => {
            const page = win.document.querySelector('.tcPaper');
            page.style.width='193mm';
            page.style.display='flex';
            page.style.flexDirection='column';
            for (let size=9;size>=7;size-=0.25) {
                page.style.fontSize=size+'pt';
                if (page.getBoundingClientRect().height <= 279*96/25.4) break;
            }
            page.style.width='';
            win.focus();
            win.print();
        };
        // Both the logo and signature must finish decoding before print/PDF.
        Promise.allSettled(Array.from(win.document.images, image => image.decode())).then(print);
    };
})();
