(() => {
    'use strict';

    const $ = (id) => document.getElementById(id);
    const view = $('moneyReportView');
    const endpoint = '/api/money-report';
    const form = $('reportForm');
    const dialog = $('reportDialog');
    const filters = ['reportSource', 'reportClass', 'reportFlow', 'reportSearch'];
    const pageSize = 75;
    let request, normalizeClass, controller, selected;
    let formerAccounts=[],formerAccountsYear=null,formerAccountsSerial=0,formerLoading=false, studentRoster = [], oldDueData=null, pickerWasPrior=false, pickerVersion = 0, pickerLoading=false, directory=[], registeredStaff=[], activeAccount=null, archivedFolders=[], cashbookName='Expenses';
    let entries = [],
        filtered = [],
        visible = pageSize,
        loaded = false,
        saving = false;
    const classes = new Map(Array.from($('dbClass').options, (option) => [option.value, option.textContent]));
    classes.delete('');
    const classLabel = (row) => classes.get(normalizeClass(row.className)) || row.className;
    const party = (direction) => (direction === 'in' ? 'Received from' : 'Paid to');
    const feeTypes={school:'School Fee',transport:'Transportation Fee',uniform:'Uniform Fee',exam:'Examination Fee',material:'Material Fee'};
    const feeTypeOf=e=>e.source==='fee'?({'Transportation fee':'transport','Uniform fee':'uniform','Examination fee':'exam','Material fee':'material'})[e.purpose]||'school':'';
    const feeMonthLabel = month => month ? new Date(month+'-01T12:00:00Z').toLocaleDateString('en-IN',{month:'long',year:'numeric',timeZone:'UTC'}) : 'See details for fee month';
    function allocationText(row, allocations=row.allocations) {
        if(!allocations?.length)return '';
        const groups=new Map();
        for(const part of allocations){
            const key=JSON.stringify([part.component,part.month]),p=groups.get(key)||{...part,amount:0,unallocated:0};
            p.amount+=Math.round(Number(part.amount||0)*100);p.unallocated+=Math.round(Number(part.unallocated||0)*100);groups.set(key,p);
        }
        return [...groups.values()].sort((a,b)=>(a.component==='late_fee'?0:1)-(b.component==='late_fee'?0:1)||String(a.month).localeCompare(String(b.month))).map(p=>
            (p.component==='late_fee'?'Late fee'+(p.month?' ('+feeMonthLabel(p.month)+')':''):feeMonthLabel(p.month))+': '+rupees(p.amount/100)+(p.unallocated?' (credit '+rupees(p.unallocated/100)+')':'')).join(' · ');
    }
    const adjustmentLine=row=>row.feeMode==='annual'&&row.annualBreakdown?'Annual fee: '+rupees(row.annualBreakdown.regular)+(row.purpose==='Transportation fee'?'':' · Late fee: '+rupees(row.annualBreakdown.late)):allocationText(row)?'Fee month adjustment: '+allocationText(row):'';
    const originalPaymentLine=row=>row.originalPaymentAmount&&Math.round(row.originalPaymentAmount*100)!==Math.round(Number(row.amount)*100)?
        'Original payment '+rupees(row.originalPaymentAmount)+' · shown amount reflects active receipts in this payment mode':'';
    const receiptLabel=row=>row.receiptNumbers?.length>1?row.receiptNumbers.length+(row.familyId?' linked student receipts':row.feeMode==='annual'?' linked original receipts':' linked monthly receipts')+(row.batchReference?' · Payment ref '+row.batchReference:''):row.receipt;
    const sourceLabel=e=>e.formerDueYear?'Former student · Last Year Due payment':e.source==='fee'?feeTypes[feeTypeOf(e)]+' receipt':'Manual entry';
    const join = (parts) => parts.filter(Boolean).join(' · ');
    const day = (date) =>
        [date.getFullYear(), date.getMonth() + 1, date.getDate()]
            .map((part) => String(part).padStart(2, '0'))
            .join('-');
    const receiptToday = () => new Date().toLocaleDateString('en-CA',{timeZone:'Asia/Kolkata'});
    const actualDate = date => [date, receiptToday()].sort()[0];
    const dateLabel = (date) =>
        new Date(date + 'T00:00:00').toLocaleDateString('en-GB', {
            day: '2-digit',
            month: 'short',
            year: '2-digit',
        });
    const salaryPeriodLabel = (value) => {
        const raw=String(value||'');
        if(/^\d{4}-(0[1-9]|1[012])$/.test(raw))return new Date(raw+'-01T12:00:00Z').toLocaleDateString('en-IN',{month:'long',year:'numeric',timeZone:'UTC'})+' ('+raw+')';
        if(/^\d{4}-\d{2}-\d{2}$/.test(raw))return dateLabel(raw)+' ('+raw+')';
        return raw;
    };
    const timeLabel = (time) => {
        const [h, m] = time.split(':');
        return (Number(h) % 12 || 12) + ':' + m + (Number(h) >= 12 ? ' PM' : ' AM');
    };
    const rupees = (amount) =>
        Number(amount).toLocaleString('en-IN', {
            style: 'currency',
            currency: 'INR',
            minimumFractionDigits: Number.isInteger(Number(amount)) ? 0 : 2,
            maximumFractionDigits: 2,
        });
    const element = (tag, text, style) => {
        const node = document.createElement(tag);
        node.textContent = text;
        if (style) node.className = style;
        return node;
    };
    let advancedFiltersOpen=false;
    function syncFilterVisibility(){
        $('reportDateFields').hidden=!advancedFiltersOpen&&$('reportPeriod').value!=='custom';
        $('reportAdvancedFilters').hidden=!advancedFiltersOpen;
        const active=['reportSource','reportClass','reportFlow'].filter(id=>$(id).value).length;
        $('reportFilterToggle').textContent=advancedFiltersOpen?'Less filters':'More filters'+(active?' ('+active+')':'');
        $('reportFilterToggle').setAttribute('aria-expanded',String(advancedFiltersOpen));
    }
    $('reportFilterToggle').onclick=()=>{advancedFiltersOpen=!advancedFiltersOpen;syncFilterVisibility();};
    function setPeriod(period) {
        // Date filters use the school's India calendar, even for a browser abroad.
        const [year, month, date] = receiptToday().split('-').map(Number);
        const now = new Date(year, month - 1, date);
        const y = now.getFullYear(),
            m = now.getMonth();
        const academic = m < window.rfCalendar.month-1 ? y - 1 : y;
        const ranges = {
            month: [new Date(y, m, 1), new Date(y, m + 1, 0)],
            today: [now, now],
            week: [new Date(y, m, now.getDate() - 6), now],
            previous: [new Date(y, m - 1, 1), new Date(y, m, 0)],
            session: [new Date(academic, window.rfCalendar.month-1, 1), new Date(academic + 1, window.rfCalendar.month-1, 0)],
        };
        $('reportPeriod').value = period;
        syncFilterVisibility();
        if (period === 'custom') {
            $('reportFrom').focus();
            return;
        }
        $('reportFrom').value = ranges[period] ? day(ranges[period][0]) : '';
        $('reportTo').value = ranges[period] ? day(ranges[period][1]) : '';
    }

    function message(text) {
        $('reportMessage').hidden = !text;
        $('reportMessage').textContent = text;
    }
    function updateClasses() {
        const select = $('reportClass');
        const previous = select.value;
        const labels = new Set(entries.map(classLabel).filter(Boolean));
        if (previous) labels.add(previous);
        select.replaceChildren(new Option('All classes', ''));
        [...labels]
            .sort((a, b) => a.localeCompare(b, 'en', { numeric: true }))
            .forEach((label) => select.add(new Option(label, label)));
        select.value = previous;
        $('reportClasses').replaceChildren(
            ...[...new Set([...classes.values(), ...labels])].map((label) => new Option(label, label)),
        );
    }

    // A late response for another date range must never replace the current totals.
    async function load(silent = false) {
        if (view.classList.contains('hidden') || (silent && (controller || saving || dialog.open || $('reportRenameDialog').open))) return;
        syncFilterVisibility();
        controller?.abort();
        controller = null;
        const from = $('reportFrom').value,
            to = $('reportTo').value;
        if (!silent) {
            loaded = false;
            entries = [];
            render();
            message('Loading entries…');
        }
        if (
            $('reportPeriod').value !== 'all' &&
            (!from || !to || from > to || !$('reportFrom').validity.valid || !$('reportTo').validity.valid)
        ) {
            message('Choose both dates. The start date must be on or before the end date.');
            return;
        }
        const active = (controller = new AbortController());
        const timer = setTimeout(() => active.abort(), 20000);
        try {
            const response = await request(endpoint + (from ? '?' + new URLSearchParams({ from, to }) : ''), {
                signal: active.signal,
                cache: 'no-store',
            });
            const data = await response.json();
            if (controller !== active) return;
            if (!response.ok || !Array.isArray(data.entries)) throw Error();
            if (
                !loaded ||
                JSON.stringify([entries, salaries, payroll,automaticSalaryPayments,directory,archivedFolders,cashbookName,registeredStaff]) !==
                    JSON.stringify([data.entries, data.salaries, data.payroll,data.automaticSalaryPayments||[],data.directory||[],data.archivedFolders||[],data.cashbookName||'Expenses',data.registeredStaff||[]])
            ) {
                directory=data.directory||[];registeredStaff=data.registeredStaff||[];
                archivedFolders=data.archivedFolders||[];
                cashbookName=data.cashbookName||'Expenses';
                if(isExpenseFolder()&&!folder.category)folder.name=cashbookName;
                salaries = data.salaries || [];
                payroll = data.payroll || [];
                automaticSalaryPayments=data.automaticSalaryPayments||[];
                entries = data.entries;
                updateClasses();
                loaded = true;
                render();if(dialog.open&&!form.hidden){syncReportStaff(false);syncOtherFolder();}if($('salaryDialog').open)syncSalaryStaff(false);
            }
        } catch (_) {
            if (controller !== active) return;
            loaded = false;
            entries = [];
            render();
            message('Could not load entries. Tap the refresh button to try again.');
        } finally {
            clearTimeout(timer);
            if (controller === active) controller = null;
        }
    }

    function totals(list = filtered, personView = isPersonFolder()) {
        // Add in paise so fractional payments do not accumulate rounding errors.
        const sums = { in: 0, out: 0 };
        for (const e of list) sums[viewDirection(e.direction,personView)] += Math.round(Number(e.amount) * 100);
        return { received: sums.in / 100, paid: sums.out / 100, net: (sums.in - sums.out) / 100 };
    }
    const clean = (s) =>
        String(s || '')
            .normalize('NFC')
            .trim()
            .replace(/\s+/gu, ' ');
    const key = (row) => JSON.stringify([row.name, row.staffRef].map((x) => clean(x).toLowerCase()));
    const caption = (row) => join([clean(row.name), clean(row.staffRef)]);
    const schoolParty=()=>clean(localStorage.getItem('instName_'+sessionStorage.getItem('currentUser')))||clean(window.rfBrand?.name)||'School';
    const transferParties=row=>row.direction==='out'?{from:schoolParty(),to:clean(row.name)}:{from:clean(row.name),to:schoolParty()};
    const transferLine=row=>{const {from,to}=transferParties(row);return 'From: '+from+' → To: '+to;};
    function personChoices(){
        const choices=new Map();
        for(const r of [...directory,...salaries.map(s=>({...s,partyType:'staff'}))]){
            if(!clean(r.name))continue;
            const id=key(r);if(!choices.has(id))choices.set(id,{name:clean(r.name),staffRef:clean(r.staffRef)});
        }
        return [...choices.values()].sort((a,b)=>caption(a).localeCompare(caption(b),'en',{sensitivity:'base'}));
    }
    function otherMatch(name,ref){
        const sameName=personChoices().filter(r=>clean(r.name).toLowerCase()===clean(name).toLowerCase());
        const exact=sameName.find(r=>key(r)===key({name,staffRef:ref}));
        if(exact)return {match:exact};
        if(clean(ref))return {match:null};
        return sameName.length===1?{match:sameName[0]}:sameName.length>1?{ambiguous:true}:{match:null};
    }
    let linkedOther=null;
    function syncOtherFolder({apply=false}={}){
        const show=form.elements.partyType.value==='other'&&!form.elements.payKind.value;
        const wrapper=$('reportTransferFields'),picker=$('reportExistingPerson'),hint=$('reportPersonFolderHint');
        wrapper.dataset.other=String(show);
        $('reportExistingPersonLabel').hidden=!show;
        $('reportSchoolPartyLabel').hidden=!show;hint.hidden=!show;
        if(!show){$('reportNameLabel').style.order='';$('reportSchoolPartyLabel').style.order='';return;}
        const direction=viewDirection(form.elements.direction.value),out=direction==='out';
        $('reportParty').textContent=out?'To (person / item)':'From (person / item)';
        $('reportSchoolPartyTitle').textContent=out?'From (school)':'To (school)';
        $('reportSchoolParty').value=schoolParty();
        $('reportNameLabel').style.order=out?'1':'0';
        $('reportSchoolPartyLabel').style.order=out?'0':'1';
        const options=personChoices().filter(r=>!isArchived('person',r.name,r.staffRef));
        const signature=JSON.stringify(options.map(r=>[key(r),caption(r)]));
        if(picker.dataset.signature!==signature){picker.replaceChildren(new Option('Type a new name or choose a folder',''),...options.map(r=>new Option(caption(r),key(r))));picker.dataset.signature=signature;}
        const name=form.elements.name.value,ref=form.elements.staffRef.value,result=otherMatch(name,ref),match=result.match;
        if(match&&apply){form.elements.name.value=match.name;form.elements.staffRef.value=match.staffRef;linkedOther=match;}
        picker.value=match&&!isArchived('person',match.name,match.staffRef)?key(match):'';
        hint.textContent=!clean(name)?'Choose an existing folder or enter a new person / item name.':result.ambiguous?'More than one folder has this name. Select the correct folder or enter its unique ID.':
            match?(isArchived('person',match.name,match.staffRef)?'This folder is archived. Restore it to see new entries.':'This entry will be recorded in the existing folder: '+caption(match)+'.'):
            'A new folder will be created automatically: '+caption({name,staffRef:ref})+'.';
    }
    $('reportExistingPerson').onchange=()=>{
        const match=personChoices().find(r=>key(r)===$('reportExistingPerson').value);
        if(match){form.elements.name.value=match.name;form.elements.staffRef.value=match.staffRef;linkedOther=match;}else{form.elements.name.value='';form.elements.staffRef.value='';linkedOther=null;}
        syncOtherFolder();
    };
    form.elements.name.addEventListener('input',()=>{if(form.elements.partyType.value==='other'){if(linkedOther&&clean(form.elements.name.value).toLowerCase()!==linkedOther.name.toLowerCase()){if(clean(form.elements.staffRef.value)===linkedOther.staffRef)form.elements.staffRef.value='';linkedOther=null;}syncOtherFolder();}});
    form.elements.staffRef.addEventListener('input',()=>{if(form.elements.partyType.value==='other'){if(linkedOther&&clean(form.elements.staffRef.value)!==linkedOther.staffRef)linkedOther=null;syncOtherFolder();}});
    const registeredPair=row=>row&&registeredStaff.find(p=>key(p)===key(row));
    const activeNameMatches=name=>registeredStaff.filter(p=>!p.archived&&clean(p.name).toLowerCase()===clean(name).toLowerCase());
    const activeRegisteredPair=row=>{const p=registeredPair(row);return p&&!p.archived?p:null;};
    const legacyStaffFolder=()=>isPersonFolder()&&isStaff(folder)&&!registeredPair(folder);
    function populateStaffPicker(sel){const previous=sel.value,active=registeredStaff.filter(p=>!p.archived),signature=JSON.stringify(active.map(p=>[p.id,p.name,p.staffRef]));if(sel.dataset.staffSignature!==signature){sel.replaceChildren(new Option('Select registered staff or enter legacy staff',''));for(const p of active)sel.add(new Option(caption(p),p.id));sel.dataset.staffSignature=signature;if(active.some(p=>p.id===previous))sel.value=previous;}}
    function selectRegisteredStaff(target,sel,staff){if(staff){target.elements.name.value=staff.name;target.elements.staffRef.value=staff.staffRef;sel.value=staff.id;}else sel.value='';target.elements.name.readOnly=target.elements.staffRef.readOnly=!!staff;}
    function syncRegisteredStaff(target,sel,visible,auto=false){populateStaffPicker(sel);sel.disabled=!visible;if(!visible){selectRegisteredStaff(target,sel,null);return null;}let person=activeRegisteredPair({name:target.elements.name.value,staffRef:target.elements.staffRef.value});if(!person&&auto&&!clean(target.elements.staffRef.value)){const matches=activeNameMatches(target.elements.name.value);if(matches.length===1)person=matches[0];}selectRegisteredStaff(target,sel,person||null);return person;}
    function syncReportStaff(auto=false){const show=form.elements.partyType.value==='staff';$('reportStaffPickerLabel').hidden=!show;$('reportStaffHint').hidden=!show;$('reportStaffRefText').textContent=show?'Staff ID (auto-filled for registered staff)':'Staff or item ID (optional, separates namesakes)';const person=syncRegisteredStaff(form,$('reportStaffPicker'),show,auto);$('reportStaffHint').textContent=person?'Linked to Staff Database · '+person.staffRef:legacyStaffFolder()?'Legacy folder: use Link to Staff Database to update its complete finance history.':'Select a registered staff member to use the same Staff ID as Attendance. Legacy staff can still be entered manually.';}

    const expenseName = (row) => clean(row.expenseCategory)||'Expenses';
    const categoryKey = (name) => clean(name).toLowerCase();
    const normalExpense = (row) => row.direction==='out'&&!row.payKind&&row.source!=='fee';
    // The stored direction always belongs to the school. A recipient sees the inverse.
    const isModeFolder = () => folder?.kind==='mode';
    const isFeeFolder = () => folder?.kind==='fee';
    const isPersonFolder = () => !!folder && folder.kind!=='expense' && !isModeFolder()&&!isFeeFolder();
    const paymentModes = ['Cash','UPI','PhonePe','Google Pay','Paytm','Bank Transfer','Cheque','Card','Other'];
    const modeOf = row => paymentModes.find(mode=>mode.toLowerCase()===clean(row.mode).toLowerCase()) || 'Other';
    const modeFolder = mode => ({kind:'mode',name:mode,mode});
    const viewDirection = (direction,personView=isPersonFolder()) => personView ? (direction==='out'?'in':'out') : direction;
    const expenseTransaction = row => row.source!=='fee' && (row.direction==='out'||!!row.payKind);
    // The protected Expenses folder is the complete school cash book: receipts
    // are incoming and payments are outgoing. Custom expense categories remain expense-only.
    const byCategory = (row,category) => !category || (expenseTransaction(row)&&categoryKey(expenseName(row))===categoryKey(category));
    // A monthly row carries forward until a later monthly or date-wise setup.
    // A dated row is never a recurring salary amount; it belongs to its work date only.
    function salarySchedule(person,month) {
        const relevant=salaries.filter(x=>key(x)===key(person)&&x.period.slice(0,7)<=month);
        const monthly=relevant.filter(x=>x.period.length===7).sort((a,b)=>b.period.localeCompare(a.period))[0];
        const dated=relevant.filter(x=>x.period.length===10).sort((a,b)=>b.period.localeCompare(a.period));
        const datewise=!!dated[0]&&(!monthly||dated[0].period.slice(0,7)>=monthly.period);
        const dailyRows=datewise?dated.filter(x=>x.period.slice(0,7)===month).sort((a,b)=>a.period.localeCompare(b.period)):[];
        const amount=datewise?dailyRows.reduce((n,r)=>n+Math.round(Number(r.amount)*100),0)/100:monthly?Number(monthly.amount):null;
        return {type:datewise?'datewise':'monthly',monthly:datewise?null:monthly,dailyRows,amount};
    }
    const selectedReportMonth = () => {
        const from=$('reportFrom').value,to=$('reportTo').value;
        return from&&to&&from.slice(0,7)===to.slice(0,7)?from.slice(0,7):receiptToday().slice(0,7);
    };
    function dateInMonth(date,month) {
        if(!/^\d{4}-\d{2}$/.test(month))return date;
        const [y,m]=month.split('-').map(Number);
        if(y<1000||m<1||m>12)return date;
        const d=Math.min(Number(date?.slice(8,10))||1,new Date(y,m,0).getDate());
        return month+'-'+String(d).padStart(2,'0');
    }
    function isStaff(row) {
        return !!row&&row.kind!=='expense'&&row.kind!=='mode'&&row.kind!=='fee'&&(row.partyType==='staff'||!!row.payKind||
            !!registeredPair(row)||directory.some(x=>key(x)===key(row)&&(x.partyType==='staff'||x.payKind))||
            salaries.some(x=>key(x)===key(row))||payroll.some(x=>key(x)===key(row)));
    }
    // Use the same primary-designation fallback as Staff Database. A person's
    // exact name + ID identifies the folder; never merge or guess by name alone.
    const staffFolderLabels={teacher:'Teacher',driver:'Driver',peon:'Peon',receptionist:'Receptionist',other:'Other staff'};
    function folderPartition(row,history=directory.filter(r=>key(r)===key(row))) {
        if(isStaff(row)){
            const staff=registeredPair(row);
            if(!staff)return {id:'staff:unclassified',label:'Staff without a linked category',order:6};
            const role=clean(staff.role).toLowerCase();
            const category=clean(staff.directoryCategory).toLowerCase()||
                (/\breceptionist\b/.test(role)?'receptionist':/\bdriver\b/.test(role)?'driver':/\bpeon\b/.test(role)?'peon':/\b(teacher|teaching|faculty|pgt|tgt|prt)\b/.test(role)?'teacher':'other');
            return {id:'staff:'+category,label:(Object.hasOwn(staffFolderLabels,category)?staffFolderLabels[category]:staff.directoryCategoryLabel||category),order:Math.max(0,['teacher','driver','peon','receptionist'].indexOf(category)+1)||5};
        }
        // Use all-date directory rows, not the selected cash-date filter.
        // One folder appears exactly once, even if its payments span categories.
        const categories=new Map();
        for(const r of history)if(r.direction==='out'){
            const name=expenseName(r),id=categoryKey(name);
            if(id!=='expenses')categories.set(id,name);
        }
        if(categories.size===1){const [id,label]=categories.entries().next().value;return {id:'expense:'+id,label,order:7};}
        if(categories.size>1)return {id:'other:multiple',label:'Multiple expense categories',order:8};
        if(history.some(r=>r.direction==='out'))return {id:'other:general',label:'General expenses',order:9};
        return {id:'other:people',label:'Other people & items',order:10};
    }
    const isExpenseFolder=()=>folder?.kind==='expense';
    const archiveKey=(kind,name,ref='')=>JSON.stringify([kind,clean(name).toLowerCase(),kind==='person'?clean(ref).toLowerCase():'']);
    const isArchived=(kind,name,ref='')=>archivedFolders.some(x=>x.key===archiveKey(kind,name,ref));
    const canDeleteFolder=()=>!!folder&&!isModeFolder()&&!isFeeFolder()&&(!isExpenseFolder()||!!folder.category);
    const canRenameFolder=()=>!!folder&&!isModeFolder()&&!isFeeFolder()&&!(isPersonFolder()&&registeredPair(folder));
    let archiveSaving=false;
    async function changeFolderVisibility(row,archive){
        if(archiveSaving)return;
        const kind=row.kind==='expense'?'expense':'person',name=kind==='expense'?row.category||row.name:row.name;
        const ref=kind==='person'?row.staffRef||'':'';
        if(archive&&!confirm('Delete folder "'+name+'" from the folder list? All payments, totals and audit history will be kept. You can restore the folder from Archived folders.'))return;
        archiveSaving=true;
        const button=$('reportDeleteFolder');button.disabled=true;
        for(const b of $('reportArchiveRows').querySelectorAll('button'))b.disabled=true;
        try{
            const res=await request('/api/report-folders/visibility',{method:'PUT',headers:{'Content-Type':'application/json'},body:JSON.stringify({kind,name,staffRef:ref,archived:archive})});
            const data=await res.json();if(!res.ok||!data.success)throw Error(data.error||'Unable to change folder visibility.');
            if(archive)folder=null;
            window.dispatchEvent(new Event('resultForge:activity-updated'));
            await load();
            if($('reportArchiveDialog').open)renderArchived();
        }catch(err){alert(err.message||'Unable to change folder visibility.');}
        finally{archiveSaving=false;button.disabled=false;for(const b of $('reportArchiveRows').querySelectorAll('button'))b.disabled=false;}
    }
    function renderArchived(){
        const box=$('reportArchiveRows');box.replaceChildren();
        if(!archivedFolders.length){box.append(element('p','No archived folders.'));return;}
        for(const row of archivedFolders){
            const line=element('div',''),label=element('span',(row.kind==='expense'?'Expense · ':'Person · ')+caption(row)),button=element('button','Restore');
            button.onclick=()=>changeFolderVisibility(row,false);
            line.append(label,button);box.append(line);
        }
    }
    const renameDialog=$('reportRenameDialog'),renameForm=$('reportRenameForm');
    let renameTarget=null,renameSaving=false;
    $('reportRenameFolder').onclick=()=>{
        if(!canRenameFolder())return;
        renameTarget={...folder};
        renameForm.elements.newName.value=folder.name;
        $('reportRenameError').hidden=true;
        renameDialog.showModal();renameForm.elements.newName.select();
    };
    $('reportRenameCancel').onclick=()=>{if(!renameSaving)renameDialog.close();};
    renameDialog.addEventListener('cancel',e=>{if(renameSaving)e.preventDefault();});
    renameForm.onsubmit=async e=>{
        e.preventDefault();if(renameSaving||!renameTarget)return;
        const target=renameTarget,kind=target.kind==='expense'?(target.category?'expense':'cashbook'):'person';
        const name=kind==='expense'?target.category:target.name,newName=clean(renameForm.elements.newName.value);
        const error=$('reportRenameError');
        if(!newName){error.textContent='Enter a folder name.';error.hidden=false;return;}
        renameSaving=true;error.hidden=true;
        for(const b of renameForm.querySelectorAll('button,input'))b.disabled=true;
        try{
            const res=await request('/api/report-folders/rename',{method:'PUT',headers:{'Content-Type':'application/json'},body:JSON.stringify({kind,name,newName,staffRef:target.staffRef||''})});
            const data=await res.json();if(!res.ok||!data.success)throw Error(data.error||'Unable to rename folder.');
            if(kind==='cashbook')cashbookName=data.name;
            folder={...target,name:data.name,...(kind==='expense'?{category:data.name}:{})};
            renameDialog.close();
            window.dispatchEvent(new Event('resultForge:activity-updated'));
            await load();
        }catch(err){error.textContent=err.message;error.hidden=false;}
        finally{renameSaving=false;for(const b of renameForm.querySelectorAll('button,input'))b.disabled=false;}
    };
    $('reportLinkStaff').onclick=async()=>{if(!legacyStaffFolder())return;const old={...folder},matches=activeNameMatches(old.name);if(!matches.length)return;let person=matches[0];if(matches.length>1){const id=prompt('More than one registered staff member has this name. Type the correct Staff ID: '+matches.map(p=>p.staffRef).join(', '));if(id===null)return;person=matches.find(p=>clean(p.staffRef).toLowerCase()===clean(id).toLowerCase());if(!person)return alert('Choose a valid Staff ID.');}if(!confirm('Link the entire historical folder '+caption(old)+' to registered staff '+caption(person)+'? All previous transactions and salary settings keep their amounts and dates. Existing separate finance folders will not be merged.'))return;const button=$('reportLinkStaff');button.disabled=true;try{const res=await request('/api/report-folders/link-staff',{method:'PUT',headers:{'Content-Type':'application/json'},body:JSON.stringify({name:old.name,staffRef:old.staffRef||'',registeredStaffId:person.id,confirm:true})});const data=await res.json();if(!res.ok||!data.success)throw Error(data.error||'Unable to link staff folder.');folder={...old,name:data.name,staffRef:data.staffRef,partyType:'staff'};window.dispatchEvent(new Event('resultForge:activity-updated'));await load();alert('Staff folder linked to Staff ID '+data.staffRef+'.');}catch(e){alert(e.message);}finally{button.disabled=false;}};
    let deleteSaving=false;
    $('reportDeleteFolder').onclick=async()=>{
        if(!canDeleteFolder()||deleteSaving)return;
        const target={...folder},kind=target.kind==='expense'?'expense':'person',name=kind==='expense'?target.category:target.name;
        const body={kind,name,staffRef:target.staffRef||''};
        const button=$('reportDeleteFolder');deleteSaving=true;button.disabled=true;
        const send=async extra=>{
            const res=await request('/api/report-folders/delete',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({...body,...extra})});
            const data=await res.json();if(!res.ok)throw Error(data.error||'Unable to delete folder.');return data;
        };
        try{
            const preview=await send({preview:true});
            const warning='Permanently delete "'+caption(target)+'" and ALL its entries, across every date?\n\n'+
                preview.entries+' transaction(s) · School received '+rupees(preview.received)+' · School paid '+rupees(preview.paid)+
                (preview.salaries?'\n'+preview.salaries+' salary setting(s) will also be removed.':'')+
                '\n\nThese payments will disappear from every linked folder and school totals will change. Student fee receipts and audit history will be kept. This cannot be undone.';
            if(!confirm(warning))return;
            const data=await send({confirmation:preview.confirmation});
            if(!data.success)throw Error('Unable to delete folder.');
            window.dispatchEvent(new Event('resultForge:activity-updated'));
            openFolder(null);
        }catch(err){alert(err.message||'Unable to delete folder.');}
        finally{deleteSaving=false;button.disabled=false;}
    };
    $('reportArchivedFoldersBtn').onclick=()=>{renderArchived();$('reportArchiveDialog').showModal();};
    $('reportArchiveClose').onclick=()=>$('reportArchiveDialog').close();

    const payLabels = {
        advance: 'Advance',
        salary: 'Salary payment',
        refund: 'Salary refund',
        'advance-refund': 'Advance refund',
    };
    let folder = null,
        salaries = [],
        payroll = [], automaticSalaryPayments=[];
    const period = $('salaryPeriod'), workPeriod=$('salaryWorkPeriod');
    let selectedWorkPeriod='', salaryViewMode='', salaryMonthChosen=false, periodModeManual=false, monthlyPeriodPinned=false, cashDateTouched=false;
    period.value = receiptToday().slice(0, 7);
    function openFolder(row, month) {
        if(!row||!folder||key(row)!==key(folder)||row.kind!==folder.kind) {selectedWorkPeriod='';salaryViewMode='';salaryMonthChosen=false;}
        if(row && row.kind!=='expense' && row.kind!=='mode' && row.kind!=='fee' && !isPersonFolder()) period.value=month||selectedReportMonth();
        folder = row;
        advancedFiltersOpen=false;
        visible = pageSize;
        for (const id of filters) $(id).value = '';
        // A folder is another view of the same selected date range, not a
        // different report period. Preserve preset and custom bounds on entry
        // and exit; only the folder-specific search and other filters reset.
        load();
        // Opening or leaving a folder always brings its location heading back into view.
        view.scrollIntoView({block:'start',behavior:'instant'});
        $('reportFolderTitle').focus({preventScroll:true});
    }
    $('allFolders').onclick = () => openFolder(null);
    window.backMoneyReportFolder = () => {
        if(!folder) return false;
        openFolder(null);
        return true;
    };
    // Handle the actual header arrow at the report boundary BEFORE any workspace listener,
    // including a previously loaded document.js. It may never escape a nested folder.
    $('reportBack').addEventListener('click',event=>{
        if(!folder)return;
        event.preventDefault();
        event.stopImmediatePropagation();
        window.backMoneyReportFolder();
    },true);
    for(const button of $('reportFolderShortcuts').querySelectorAll('[data-report-jump]')){
        button.onclick=()=>$(button.dataset.reportJump).scrollIntoView({block:'start',behavior:'smooth'});
    }
    const setup = $('salaryForm');
    const syncSalaryStaff=(auto=false)=>{const p=syncRegisteredStaff(setup,$('salaryStaffPicker'),true,auto);$('salaryStaffHint').textContent=p?'Linked to Staff Database · '+p.staffRef:legacyStaffFolder()?'Legacy salary folder. Link its full history to Staff Database first if desired.':'Select registered staff to auto-fill the Staff ID used in Attendance.';};
    $('salaryStaffPicker').onchange=()=>{const p=registeredStaff.find(x=>x.id===$('salaryStaffPicker').value&&!x.archived);if(!p){setup.elements.name.value='';setup.elements.staffRef.value='';}selectRegisteredStaff(setup,$('salaryStaffPicker'),p||null);salaryAmountDirty=false;syncSalaryType(true);syncSalaryStaff(false);};
    let salaryAmountDirty=false;
    setup.elements.amount.addEventListener('input',()=>{salaryAmountDirty=true;});
    function setSalaryDateRange() {
        const date=setup.elements.date;
        if(!date.value)date.value=selectedWorkPeriod||receiptToday();
        setup.elements.period.value=date.value.slice(0,7);
    }
    function syncSalaryType(prefill=false) {
        const daily=setup.elements.salaryType.value==='datewise';
        $('salaryDateLabel').hidden=!daily;
        $('salarySetupMonthLabel').hidden=daily;
        setup.elements.period.disabled=daily;
        setup.elements.period.required=!daily;
        setup.elements.date.disabled=!daily;
        setup.elements.date.required=daily;
        $('salaryAmountLabel').textContent=daily?'Salary for this work date (₹)':'Monthly salary (₹)';
        $('salarySetupHint').textContent=daily?'This is a one-time wage for the chosen work date. Add another date separately. It never repeats next month.':'Salary applies every month from the selected month until changed. Only actual payments affect expenses.';
        if(daily)setSalaryDateRange();
        if(prefill&&!salaryAmountDirty){
            const person={name:setup.elements.name.value,staffRef:setup.elements.staffRef.value};
            const match=daily?salaries.find(x=>key(x)===key(person)&&x.period===setup.elements.date.value):salarySchedule(person,setup.elements.period.value).monthly;
            setup.elements.amount.value=match?.amount??'';
        }
    }
    function openSalarySetup(workDate) {
        const person=isPersonFolder()?folder:null;
        setup.reset();
        salaryAmountDirty=false;
        setup.elements.name.value=person?.name||'';
        setup.elements.staffRef.value=person?.staffRef||'';syncSalaryStaff(false);
        setup.elements.period.value=workDate?workDate.slice(0,7):person?period.value:selectedReportMonth();
        const schedule=person?salarySchedule(person,setup.elements.period.value):{type:'monthly'};
        setup.elements.salaryType.value=workDate||(person&&salaryViewMode==='date')?'datewise':schedule.type;
        setup.elements.date.value=workDate||(person&&selectedWorkPeriod)||receiptToday();
        syncSalaryType(true);
        $('salaryDialog').showModal();
    }
    $('salarySetup').onclick=()=>openSalarySetup();
    setup.elements.salaryType.onchange=()=>syncSalaryType(true);
    setup.elements.period.onchange=()=>syncSalaryType(true);
    setup.elements.date.onchange=()=>syncSalaryType(true);
    // Selecting a known staff member on the overview restores their latest setup.
    for(const field of ['name','staffRef'])setup.elements[field].addEventListener('change',()=>{
        syncSalaryStaff(!isPersonFolder());const schedule=salarySchedule({name:setup.elements.name.value,staffRef:setup.elements.staffRef.value},setup.elements.period.value);
        if(schedule.monthly||schedule.type==='datewise'){
            setup.elements.salaryType.value=schedule.type;
            syncSalaryType(true);
        }
    });
    $('salaryClose').onclick = () => $('salaryDialog').close();
    setup.onsubmit = async (e) => {
        e.preventDefault();
        const data = Object.fromEntries(new FormData(setup));data.legacyFolder=legacyStaffFolder()&&!data.registeredStaffId;
        if(data.salaryType==='datewise')data.period=data.date.slice(0,7);
        const current=salarySchedule(data,data.period);
        if(data.salaryType==='datewise'&&current.monthly&&current.monthly.period<data.period&&
            !confirm('Switch this staff member from recurring monthly salary to date-wise wages from '+data.period+'? Previous months remain unchanged.'))return;
        const button = setup.querySelector('button');
        button.disabled = true;
        try {
            const response = await request('/api/salary', {
                method: 'PUT',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify(data),
            });
            const result = await response.json();
            if (!response.ok) throw Error(result.error);
            $('salaryDialog').close();
            period.value = data.period;
            openFolder({...data,name:result.name||data.name,staffRef:result.staff_ref??data.staffRef,partyType:'staff'},data.period);
            salaryViewMode=data.salaryType==='datewise'?'date':'month';
            selectedWorkPeriod=data.salaryType==='datewise'?data.date:'';
            render();
            window.dispatchEvent(new Event('resultForge:activity-updated'));
        } catch (err) {
            alert(err.message);
        } finally {
            button.disabled = false;
        }
    };
    // Derived salary allocations are views of original general payments, never new transactions.
    const salaryPayments=()=>[...payroll,...automaticSalaryPayments.map(row=>({...row,payKind:'salary',period:row.date,autoSalary:true}))];
    const salaryDetail=row=>details({...row,source:'manual',...(row.autoSalary?{payKind:'',period:'',autoSalary:false}:{})});
    function salarySummary(person, scope) {
        const month=scope.slice(0,7), specific=scope.length===10;
        const monthSetting=salarySchedule(person,month);
        const wage=specific?monthSetting.dailyRows.find(x=>x.period===scope):null;
        const setting=specific?{...monthSetting,amount:wage?Number(wage.amount):null,dailyRows:wage?[wage]:[]}:monthSetting;
        const configured=setting.amount!==null;
        const monthRows=salaryPayments().filter(x=>key(x)===key(person)&&x.period.slice(0,7)===month);
        const rows=specific?monthRows.filter(x=>x.period===scope):monthRows;
        const sum = (k,list=rows) =>
            list.reduce((n, r) => n + (r.payKind === k ? Math.round(Number(r.amount) * 100) : 0), 0);
        const advance = sum('advance') - sum('advance-refund'),
            other = sum('salary') - sum('refund');
        const unallocated=monthRows.filter(x=>x.period===month);
        const unallocatedNet=sum('advance',unallocated)-sum('advance-refund',unallocated)+sum('salary',unallocated)-sum('refund',unallocated);
        const remaining = Math.round(Number(setting.amount || 0) * 100) - advance - other;
        const labels = [
            'Total Salary',
            'Advance Paid',
            'Other Salary Paid',
            configured && remaining < 0 ? 'Overpaid' : 'Remaining Salary',
        ];
        const values = [
            configured ? rupees(setting.amount) : 'Not set',
            rupees(advance / 100),
            rupees(other / 100),
            configured ? rupees(Math.abs(remaining) / 100) : '—',
        ];
        return { labels, values, rows, setting, monthRows, monthSetting, unallocated, unallocatedNet };
    }
    function staffDates(person) {
        return [...new Set([
            ...salaries.filter(x=>key(x)===key(person)&&x.period.length===10).map(x=>x.period),
            ...payroll.filter(x=>key(x)===key(person)&&x.period.length===10).map(x=>x.period)
        ])].sort();
    }
    function preferredWorkDate(person) {
        const dates=staffDates(person),today=receiptToday();
        return dates.includes(today)?today:dates.filter(d=>d<=today).at(-1)||dates[0]||today;
    }
    function datewiseDueRows(today=receiptToday()) {
        const paid=new Map();
        for(const r of salaryPayments()){
            if(r.period.length!==10||r.date>today)continue;
            const id=key(r)+r.period;
            const amount=Math.round(Number(r.amount)*100)*(r.payKind.endsWith('refund')?-1:1);
            paid.set(id,(paid.get(id)||0)+amount);
        }
        return salaries.filter(r=>r.period.length===10&&r.period<=today).map(r=>({...r,due:Math.round(Number(r.amount)*100)-(paid.get(key(r)+r.period)||0)})).filter(r=>r.due>0).sort((a,b)=>a.period.localeCompare(b.period));
    }
    function openDueDate(row) {
        openFolder({...row,kind:'person',partyType:'staff'},row.period.slice(0,7));
        salaryViewMode='date';
        selectedWorkPeriod=row.period;
        period.value=row.period.slice(0,7);
        render();
    }
    function dueBadge(amount) {
        const badge=element('span','Due '+rupees(amount/100),'mr-due-badge');
        badge.setAttribute('aria-label','Salary due '+rupees(amount/100));
        return badge;
    }
    function renderDuePanel(dueRows) {
        const rows=folder?(isPersonFolder()?dueRows.filter(x=>key(x)===key(folder)):[]):dueRows;
        $('salaryDuePanel').hidden=!rows.length;
        $('salaryDueRows').replaceChildren(...rows.map(r=>{
            const btn=element('button','','mr-due-row');
            btn.type='button';
            btn.append(element('strong',caption(r)),element('span',dateLabel(r.period)),dueBadge(r.due));
            btn.onclick=()=>openDueDate(r);
            return btn;
        }));
    }
    function renderSalary(dueRows=datewiseDueRows()) {
        const staff=isStaff(folder);
        $('salarySetup').hidden=isFeeFolder();
        $('salaryPanel').hidden = !staff;
        if (!staff) return;
        const personSalaries=salaries.filter(x=>key(x)===key(folder));
        const hasMonthly=personSalaries.some(x=>x.period.length===7);
        const hasDaily=staffDates(folder).length>0;
        if(!salaryViewMode){
            const latest=personSalaries.map(x=>x.period).sort().at(-1);
            const schedule=salarySchedule(folder,latest?latest.slice(0,7):period.value);
            salaryViewMode=schedule.type==='datewise'||(!hasMonthly&&hasDaily)?'date':'month';
        }
        const isDate=salaryViewMode==='date';
        if(isDate&&!selectedWorkPeriod)selectedWorkPeriod=preferredWorkDate(folder);
        if(isDate)period.value=selectedWorkPeriod.slice(0,7);
        $('salaryPeriodKindLabel').hidden=!(hasMonthly&&hasDaily);
        $('salaryPeriodKind').value=salaryViewMode;
        $('salaryMonthPeriodLabel').hidden=isDate;
        $('salaryWorkPeriodLabel').hidden=!isDate;
        workPeriod.value=selectedWorkPeriod||receiptToday();
        const scope=isDate?selectedWorkPeriod:period.value;
        const {labels,values,rows,setting,unallocated,unallocatedNet}=salarySummary(folder,scope);
        const due=dueRows.find(x=>key(x)===key(folder)&&x.period===scope);
        $('salaryTypeSummary').textContent=isDate?'Date-wise wages · '+dateLabel(scope):setting.amount===null?'Salary not set':'Monthly recurring salary · '+salaryPeriodLabel(scope);
        if(due)$('salaryTypeSummary').append(' ',dueBadge(due.due));
        $('salaryPeriodHint').textContent=isDate?'Salary and payments for this work date, including same-day general payments unless excluded.':'Full salary period, including all dated and whole-month payments.';
        $('salaryAllocationHint').hidden=!(isDate&&unallocated.length);
        $('salaryAllocationHint').textContent=isDate&&unallocated.length?rupees(unallocatedNet/100)+' in older whole-month payments is not assigned to a work date. Edit an entry below to link it.':'';
        $('salaryUnassignedRows').hidden=!(isDate&&unallocated.length);
        $('salaryUnassignedRows').replaceChildren(...unallocated.map(r=>{
            const button=element('button',join([r.date,payLabels[r.payKind],rupees(r.amount),'Assign work date']));
            button.type='button';
            button.onclick=()=>details({...r,source:'manual'});
            return button;
        }));
        $('salaryDateSection').hidden=!isDate;
        const dailyRows=personSalaries.filter(r=>r.period.length===10).sort((a,b)=>b.period.localeCompare(a.period));
        $('salaryWorkDates').replaceChildren(...dailyRows.map(r=>{
            const button=element('button','');
            button.type='button';
            const due=dueRows.find(x=>key(x)===key(r)&&x.period===r.period);
            button.append(element('span',dateLabel(r.period)),element('strong',rupees(r.amount)),due?dueBadge(due.due):element('small','Edit'));
            button.onclick=()=>openSalarySetup(r.period);
            return button;
        }));
        $('salaryDateEmpty').hidden=dailyRows.length>0;
        $('salaryAddWorkDate').onclick=()=>openSalarySetup(receiptToday());
        $('salaryStats').replaceChildren(...labels.map((text,i)=>{
            const block=element('div',text);
            block.append(element('strong',values[i]));
            return block;
        }));
        $('salaryRows').replaceChildren(...rows.map(r=>{
            const btn=element('button',join([r.date,r.period.length===10?'Work date '+dateLabel(r.period):salaryPeriodLabel(r.period),r.autoSalary?'Other salary paid (automatic)':payLabels[r.payKind],rupees(r.amount),r.mode,r.notes]));
            btn.onclick=()=>salaryDetail(r);
            return btn;
        }));
    }
    period.onchange=()=>{salaryViewMode='month';selectedWorkPeriod='';salaryMonthChosen=true;render();};
    workPeriod.onchange=()=>{if(!workPeriod.value)return;salaryViewMode='date';selectedWorkPeriod=workPeriod.value;period.value=selectedWorkPeriod.slice(0,7);render();};
    $('salaryPeriodKind').onchange=()=>{
        salaryViewMode=$('salaryPeriodKind').value;
        if(salaryViewMode==='date')selectedWorkPeriod=preferredWorkDate(folder);
        else selectedWorkPeriod='';
        render();
    };
    function ledgers(words) {
        const groups=new Map(), categories=new Map(), breakdown=new Map();
        const dueRows=datewiseDueRows();
        const group=(row)=>{
            const id=key(row);
            if(!groups.has(id)) groups.set(id,{row:{...row,kind:'person'},items:[],history:[]});
            if(isStaff(row)) groups.get(id).row.partyType='staff';
            return groups.get(id);
        };
        const rememberCategory=(row)=>{
            if(expenseTransaction(row)) categories.set(categoryKey(expenseName(row)),expenseName(row));
        };
        // Directory stays visible across range changes. Only matching transactions contribute to the totals.
        for(const r of directory){group(r).history.push(r);rememberCategory(r);}
        for(const r of salaries) group({...r,partyType:'staff'});
        for(const e of filtered){
            if(e.source==='manual'&&!e.formerDueYear){group(e).items.push(e);rememberCategory(e);}
            const category=e.source==='fee'?(feeTypes[feeTypeOf(e)]+' receipts'):payLabels[e.payKind]||(normalExpense(e)?expenseName(e):clean(e.purpose));
            const label=(viewDirection(e.direction)==='out'?'Paid · ':'Received · ')+category;
            breakdown.set(label,(breakdown.get(label)||0)+Math.round(Number(e.amount)*100));
        }
        $('cashBreakdown').replaceChildren(...[...breakdown].map(([k,v])=>element('span',k+' '+rupees(v/100))));
        const kind=!folder?'overview':isModeFolder()?'mode':isFeeFolder()?'fee':isExpenseFolder()?'expense':isStaff(folder)?'staff':'person';
        const folderName=folder?caption(folder):'All folders';
        const kindLabel={overview:'School overview',mode:'Payment mode folder',fee:'Fee type folder',expense:'Expense folder',staff:'Staff folder',person:'Person / item folder'}[kind];
        view.dataset.folderView=kind;
        $('reportLocationKind').textContent=kindLabel;
        $('reportLocationTrail').textContent=folder?'Daily Reports & Entry / '+(kind==='mode'?'Payment modes':kind==='fee'?'Additional fees':kind==='expense'?'Expense categories':'Staff, people & items / '+folderPartition(folder).label)+' / '+folderName:'Daily Reports & Entry / All folders';
        $('reportFolderTitle').textContent=folderName;
        $('reportLocationDescription').textContent=folder?'Folder open':'Choose a folder below.';
        $('reportBackLabel').hidden=!folder;
        $('reportFolderShortcuts').hidden=!!folder;
        $('reportPerspective').hidden=!folder;
        syncFilterVisibility();
        $('reportEntriesHeading').textContent=folder?'Transactions in '+folderName:'All school transactions';
        $('reportFolderActionsTitle').textContent=folder?'Folder actions':'Manage folders';
        $('reportBack').setAttribute('aria-label',folder?'Back to all report folders':'Back to previous workspace');
        $('reportBack').title=folder?'Back to folders':'Back';
        $('reportAdd').setAttribute('aria-label',folder?'Add entry to '+folderName:'Add Entry');
        $('allFolders').hidden=!folder;
        $('reportDeleteFolder').hidden=!canDeleteFolder();
        $('reportRenameFolder').hidden=!canRenameFolder();$('reportLinkStaff').hidden=!(legacyStaffFolder()&&activeNameMatches(folder?.name).length);
        $('reportArchivedFoldersBtn').hidden=!!folder||!archivedFolders.length;
        $('reportArchivedFoldersBtn').textContent='Archived folders ('+archivedFolders.length+')';
        $('expenseFolderSection').hidden=!!folder;
        $('personFolderSection').hidden=!!folder;
        $('paymentModeSection').hidden=!!folder;
        $('feeTypeSection').hidden=!!folder;
        const box=$('ledgerFolders'), catBox=$('expenseFolders'), modeBox=$('paymentModeFolders'),feeBox=$('feeTypeFolders');
        box.replaceChildren();catBox.replaceChildren();modeBox.replaceChildren();feeBox.replaceChildren();
        // Every card is a view of the same underlying rows; never duplicate transactions.
        const btnFor=(label,subtitle,callback)=>{
            const btn=element('button','');
            btn.append(element('strong','📁 '+label),element('small',subtitle));
            btn.onclick=callback;
            return btn;
        };
        if(!folder){
            const schoolTotals=totals(filtered,false);
            const root=btnFor(cashbookName,'School cash book · Got '+rupees(schoolTotals.received)+' · Gave '+rupees(schoolTotals.paid),()=>openFolder({kind:'expense',name:cashbookName,category:null}));
            root.dataset.expenseFolder='all';
            catBox.append(root);
            for(const mode of paymentModes){
                const t=totals(filtered.filter(e=>modeOf(e)===mode),false);
                const btn=element('button','');
                btn.type='button';
                const header=element('span','','mr-mode-card-head');
                const icon=element('span',{'Cash':'₹','UPI':'UPI','PhonePe':'PP','Google Pay':'GP','Paytm':'PT','Bank Transfer':'BANK','Cheque':'CHQ','Card':'CARD','Other':'•••'}[mode],'mr-mode-icon');
                icon.setAttribute('aria-hidden','true');
                header.append(icon,element('strong',mode),element('span','›','mr-mode-chevron'));
                const amounts=element('span','','mr-mode-amounts');
                for(const [label,amount,css] of [['Got',t.received,'mr-in'],['Gave',t.paid,'mr-out'],['Net',t.net,t.net<0?'mr-out':'mr-in']]){
                    const line=element('span','','mr-mode-amount');
                    line.append(element('small',label),element('b',rupees(amount),css));
                    amounts.append(line);
                }
                btn.append(header,amounts);
                btn.dataset.paymentMode=mode;
                btn.onclick=()=>openFolder(modeFolder(mode));
                modeBox.append(btn);
            }
            for(const type of ['transport','uniform','exam','material']){
                const rows=filtered.filter(e=>feeTypeOf(e)===type),t=totals(rows,false);
                const btn=element('button','');btn.type='button';btn.dataset.feeType=type;
                const header=element('span','','mr-mode-card-head');
                header.append(element('span',{transport:'BUS',uniform:'SIZE',exam:'EXAM',material:'MAT'}[type],'mr-mode-icon'),element('strong',feeTypes[type]),element('span','›','mr-mode-chevron'));
                const amounts=element('span','','mr-mode-amounts');
                for(const [label,value] of [['Collected',rupees(t.received)],['Receipts',String(rows.length)]]){const line=element('span','','mr-mode-amount');line.append(element('small',label),element('b',value,'mr-in'));amounts.append(line);}
                btn.append(header,amounts);btn.onclick=()=>openFolder({kind:'fee',name:feeTypes[type],feeType:type});feeBox.append(btn);
            }
            for(const [id,name] of [...categories].sort(([a],[b])=>a.localeCompare(b))){
                if(id==='expenses'||isArchived('expense',name))continue;
                const rows=filtered.filter(e=>byCategory(e,name));
                const btn=btnFor(name,'Category · '+rupees(totals(rows).paid),()=>openFolder({kind:'expense',name,category:name}));
                btn.dataset.expenseFolder=id;
                catBox.append(btn);
            }
            const groupList=[...groups.values()].sort((a,b)=>caption(a.row).localeCompare(caption(b.row),'en',{sensitivity:'base'}));
            const partitions=new Map();
            for(const {row,items,history} of groupList){
                if(isArchived('person',row.name,row.staffRef))continue;
                // Search is applied to transactions as well as names; a date filter never removes a folder.
                if(words.length&&!items.length&&!words.every(w=>caption(row).toLowerCase().includes(w)))continue;
                const t=totals(items,true);
                const btn=btnFor(caption(row),(isStaff(row)?'Staff · ':'')+'Got '+rupees(t.received)+' · Gave '+rupees(t.paid)+' · Net '+rupees(t.net),()=>openFolder(row));
                btn.dataset.personKind=isStaff(row)?'staff':'other';
                const due=dueRows.filter(r=>key(r)===key(row)).reduce((n,r)=>n+r.due,0);
                if(due>0)btn.append(dueBadge(due));
                const partition=folderPartition(row,history);
                if(!partitions.has(partition.id))partitions.set(partition.id,{...partition,cards:[]});
                partitions.get(partition.id).cards.push(btn);
            }
            for(const group of [...partitions.values()].sort((a,b)=>a.order-b.order||a.label.localeCompare(b.label,'en',{sensitivity:'base'}))){
                const section=element('section','','mr-person-category');section.dataset.folderCategory=group.id;
                const heading=element('div','','mr-person-category-heading');
                heading.append(element('h4',group.label),element('span',group.cards.length+' folder'+(group.cards.length===1?'':'s')));
                const cards=element('div','','mr-person-category-grid');cards.append(...group.cards);
                section.append(heading,cards);box.append(section);
            }
            if(loaded&&!partitions.size)box.append(element('p','No matching folders.','mr-hint'));
        }
        $('expenseCategoryOptions').replaceChildren(...['Expenses',...[...categories].filter(([k,name])=>k!=='expenses'&&!isArchived('expense',name)).map(([,name])=>name)].map(x=>new Option(x,x)));
        renderSalary(dueRows);
        renderDuePanel(dueRows);
    }
    function render() {
        const [source, cls, direction, search] = filters.map((id) => $(id).value.trim());
        const words = search.toLowerCase().split(/\s+/).filter(Boolean);
        filtered = entries.filter((e) => {
            if (isModeFolder() && modeOf(e)!==folder.mode) return false;
            if (isFeeFolder() && feeTypeOf(e)!==folder.feeType) return false;
            if (isExpenseFolder() && !byCategory(e,folder.category)) return false;
            if (isPersonFolder() && (e.source!=='manual'||e.formerDueYear||key(e)!==key(folder))) return false;
            if (
                (source && (source.endsWith('-fee')?feeTypeOf(e)!==source.slice(0,-4):e.source!==source)) ||
                (cls && classLabel(e) !== cls) ||
                (direction && viewDirection(e.direction) !== direction)
            )
                return false;
            if (!words.length) return true;
            const fields = [
                caption(e),
                e.admission,
                salaryPeriodLabel(e.period),
                payLabels[e.payKind],
                e.purpose,
                expenseTransaction(e)?expenseName(e):'',
                e.className,
                classLabel(e),
                e.mode,
                e.reference,
                e.receipt,
                e.batchReference,
                e.year,
                e.notes,
                adjustmentLine(e),
                e.source==='manual'?transferLine(e):'',
                e.date,
                e.time,
                e.amount,
                rupees(e.amount),
                e.studentId,
                sourceLabel(e),
            ]
                .join(' ')
                .toLowerCase();
            return words.every((word) => fields.includes(word));
        });
        const { received, paid, net } = totals();
        $('reportInLabel').textContent=isPersonFolder()?'You Got (recipient)':'Total Income';
        $('reportOutLabel').textContent=isPersonFolder()?'You Gave (recipient)':'Total Expenses';
        $('reportPerspective').textContent=isPersonFolder()?'Recipient perspective: money received from the school is You Got.':(isModeFolder()?folder.mode+' ledger · ':'')+'School perspective: money paid by the school is You Gave.';
        $('reportNet').textContent = loaded ? rupees(net) : '—';
        $('reportNet').className = net < 0 ? 'mr-out' : 'mr-in';
        $('reportIn').textContent = loaded ? rupees(received) : '—';
        $('reportOut').textContent = loaded ? rupees(paid) : '—';
        $('reportCount').textContent = loaded
            ? filtered.length + (filtered.length === 1 ? ' Entry' : ' Entries')
            : '—';
        $('reportExcel').disabled = $('reportPDF').disabled = !filtered.length && !(isStaff(folder)&&salarySummary(folder,salaryViewMode==='date'?(selectedWorkPeriod||preferredWorkDate(folder)):period.value).setting.amount!==null);
        if (loaded)
            message(
                filtered.length
                    ? ''
                    : entries.length
                      ? 'No matching entries. Try another search or filter.'
                      : 'No entries for these dates. Add an entry or change the date range.',
            );
        ledgers(words);
        const rows = document.createDocumentFragment();
        for (const row of filtered.slice(0, visible)) {
            const button = element('button', '', 'mr-grid mr-entry');
            button.type = 'button';
            const info = element('span', '');
            const title = join([caption(row), classLabel(row), row.admission]);
            info.append(element('b', title), element('small', join([dateLabel(row.date), timeLabel(row.time)])));
            const purpose = clean(row.purpose) || (row.source === 'fee' ? 'School fee' : 'Other transaction');
            // Give the purpose its own line so it stays prominent even with long receipt IDs.
            const label = element('span', purpose, 'mr-purpose');
            info.append(label);
            if(row.source==='manual')info.append(element('small',transferLine(row),'mr-transfer-line'));
            const metadata = join([
                payLabels[row.payKind] === row.purpose ? '' : payLabels[row.payKind],
                row.payKind?salaryPeriodLabel(row.period):row.period,
                expenseTransaction(row)?expenseName(row):'',
                row.mode,
                receiptLabel(row) || row.reference,
                row.notes,
            ]);
            if (metadata) info.append(element('small', metadata));
            if(adjustmentLine(row))info.append(element('small',adjustmentLine(row),'mr-transfer-line'));
            if(originalPaymentLine(row))info.append(element('small',originalPaymentLine(row)));
            const amount = rupees(row.amount);
            button.setAttribute(
                'aria-label',
                join([party(viewDirection(row.direction)), title, amount, row.purpose, row.date, row.time]),
            );
            button.append(
                info,
                element('span', viewDirection(row.direction) === 'out' ? amount : '', 'mr-out'),
                element('span', viewDirection(row.direction) === 'in' ? amount : '', 'mr-in'),
            );
            button.addEventListener('click', () => details(row));
            rows.append(button);
        }
        $('reportRows').replaceChildren(rows);
        $('reportMore').hidden = visible >= filtered.length;
    }

    function showDialog(title, editing) {
        $('reportDialogTitle').textContent = title;
        $('reportDetails').hidden = editing;
        $('reportFamilyEntry').hidden=true;$('reportFamilyEntry').replaceChildren();
        $('reportFeeModeForm').hidden = true;
        const canEditFee=selected.source==='fee'&&((selected.studentId&&selected.receipt)||(selected.familyId&&selected.familyPaymentId));
        $('reportActions').hidden = editing || !(selected.source==='manual'||canEditFee);
        $('reportDelete').hidden=selected.source!=='manual';
        $('reportConfirm').hidden = $('reportError').hidden = true;
        form.hidden = !editing;
        if (!dialog.open) dialog.showModal();
        dialog.scrollTop = 0;
    }
    function details(row) {
        selected = row;
        const box = $('reportDetails');
        box.replaceChildren(element('strong', rupees(row.amount), viewDirection(row.direction) === 'in' ? 'mr-in' : 'mr-out'));
        const values = [
            [party(viewDirection(row.direction)), isPersonFolder()?'School':caption(row)],
            ['From',row.source==='manual'?transferParties(row).from:''],
            ['To',row.source==='manual'?transferParties(row).to:''],
            ['Admission ID', row.admission],
            ['Type', payLabels[row.payKind]],
            ['Salary period', salaryPeriodLabel(row.period)],
            ['Salary allocation', automaticSalaryPayments.some(r=>r.id===row.id)&&row.source==='manual'?'Date-wise salary · '+dateLabel(row.date)+' (automatic)':row.salaryExcluded?'Excluded from date-wise salary':''],
            ['Purpose', row.purpose],
            ['Expense category',expenseTransaction(row)?expenseName(row):''],
            ['Class', classLabel(row)],
            ['Route', feeTypeOf(row)==='transport' ? (row.transportRoutes?.length ? row.transportRoutes.map(r=>r||'Not recorded').join(' · ') : 'Not recorded') : ''],
            ['Date & time', join([dateLabel(row.date), timeLabel(row.time)])],
            ['Mode', row.mode],
            ['Payment reference',row.batchReference],
            ['Receipt(s)', row.receipt],
            ['Original payment',originalPaymentLine(row)],
            ['Reference', row.reference],
            ['Academic year', row.year],
            ['Notes', row.notes],
            ['Source', sourceLabel(row)],
        ];
        for (const [label, value] of values) {
            if (!value) continue;
            const field = element('div', '');
            field.append(element('span', label), element('b', value));
            box.append(field);
        }
        if(row.source==='fee'&&['school','transport'].includes(feeTypeOf(row))&&row.studentId&&row.feeMode!=='annual'){
            const trace=element('p',adjustmentLine(row)||'Loading month adjustment…','mr-hint');box.append(trace);
            const path=feeTypeOf(row)==='transport'?'transport-ledger':'fee-ledger';
            request('/api/'+path+'/'+encodeURIComponent(row.studentId)+'?compact=1',{cache:'no-store'}).then(r=>r.json()).then(d=>{
                if(selected!==row)return;
                const referenceSet=new Set(row.receiptNumbers||[row.receipt]),seen=new Set(),parts=[];
                for(const p of d.monthly_receipts||[]){
                    if(!referenceSet.has(p.receipt_no)||seen.has(p.receipt_no))continue;
                    seen.add(p.receipt_no);
                    const original=row.allocations?.filter(a=>a.receipt===p.receipt_no&&a.component==='late_fee')||[];
                    parts.push(...(original.length?original:(p.allocation_breakdown||[]).map(a=>({...a,component:'regular'}))));
                }
                // Archived or cancelled receipts are never counted again.
                for(const a of row.allocations||[])if(!seen.has(a.receipt))parts.push(a);
                trace.textContent=parts.length?'Fee month adjustment: '+allocationText(row,parts):'Original cash receipt; no monthly allocation recorded.';
            }).catch(()=>{if(selected===row&&!adjustmentLine(row))trace.textContent='Unable to load month adjustment. Open Fee Management to check.';});

        }
        if(row.familyAllocations?.length){const head=element('p','Family payment · allocated shares','mr-hint');box.append(head);for(const a of row.familyAllocations)box.append(element('p',a.student+' · '+a.className+' · '+rupees(a.amount)+(a.receipt?' · '+a.receipt:''),'mr-hint'));const manage=element('button','Open Family Fee','mr-primary');manage.type='button';manage.onclick=()=>{dialog.close();$('navFamilyFeeBtn')?.click();window.openFamilyFee?.(row.familyId);};box.append(manage);}
        if(row.formerDueYear){
            box.append(element('p','Former student previous-year payment. Manage the total and remaining due in Fee Management → Last Year Due. Current student fees are unchanged.','mr-hint'));
        }
        if (row.source === 'fee' && !row.familyId) {
            box.append(
                element('p', 'This receipt updates automatically. Manage it in Fee Management → '+feeTypes[feeTypeOf(row)]+'.', 'mr-hint'),
            );
            if(row.studentId&&row.receipt){const edit=element('button','Edit fee category','mr-primary');edit.type='button';edit.dataset.editFeeCategory='report';edit.onclick=()=>window.rfEditFeeCategory({studentId:row.studentId,from:feeTypeOf(row),amount:row.amount,date:row.date,year:row.year,receipts:row.receiptNumbers||[row.receipt]},async()=>{dialog.close();await load(true);void window.refreshTransportRegister?.(true);void window.refreshFeeRegisterLedgerTotals?.(true);});box.append(edit);}
        }
        showDialog(viewDirection(row.direction) === 'in' ? 'You Got' : 'You Gave', false);
    }
    function edit(row) {
        linkedOther=null;form.reset();form.elements.name.readOnly=form.elements.staffRef.readOnly=false;
        periodModeManual=!!row;monthlyPeriodPinned=!!row||(!row&&isStaff(folder)&&salaryViewMode==='month'&&salaryMonthChosen);cashDateTouched=!!row;
        selected = row || {
            name: isPersonFolder()?folder.name:'',
            staffRef: isPersonFolder()?folder.staffRef:'',
            expenseCategory:isExpenseFolder()?(folder.category||'Expenses'):'',
            period: isStaff(folder)?period.value:selectedReportMonth(),
            id: crypto.randomUUID(),
            direction: isExpenseFolder()?'out':'in',
            date: actualDate(dateInMonth(receiptToday(),isStaff(folder)?period.value:selectedReportMonth())),
            time: window.rfReceiptClock().time,
            mode: isModeFolder()?folder.mode:'Cash',
        };
        for (const key of [
            'name',
            'staffRef',
            'payKind',
            'period',
            'purpose',
            'expenseCategory',
            'direction',
            'date',
            'time',
            'className',
            'mode',
            'amount',
            'reference',
            'notes',
        ]) {
            form.elements.namedItem(key).value = key==='direction'&&row ? viewDirection(row.direction) : key==='period'?String(selected.period||'').slice(0,7):selected[key] ?? '';
        }
        form.elements.date.max=row&&row.date>receiptToday()?row.date:receiptToday();
        form.elements.salaryExcluded.checked=!!selected.salaryExcluded;
        form.elements.payPeriodMode.value=selected.period?.length===10?'date':'month';
        form.elements.payWorkDate.value=selected.period?.length===10?selected.period:'';
        if(!row&&selectedWorkPeriod&&isStaff(folder)){
            form.elements.payPeriodMode.value='date';
            form.elements.payWorkDate.value=selectedWorkPeriod;
            periodModeManual=true;
        }
        // A salary folder or an existing payroll entry defaults to Staff. Student fees always use a roster ID.
        form.elements.partyType.value = selected.formerDueYear?'former-due':isFeeFolder()&&!row?'student':(selected.partyType==='staff'||selected.payKind||isStaff(folder)) ? 'staff':'other';
        form.elements.feeType.value=isFeeFolder()?folder.feeType:'school';
        form.elements.feeAllocationStart.value='';form.elements.billingMonth.value='';delete form.elements.billingMonth.dataset.feeSession;
        form.elements.partyType.disabled=!!selected.formerDueYear||isFeeFolder()&&!row;
        $('reportMaterialCategory').replaceChildren(new Option('Books','Books'));materialOptions=[{name:'Books',items:[]}];materialVersion++;
        form.elements.partyType.querySelector('option[value="former-due"]').disabled=!!row&&!row.formerDueYear||isPersonFolder()||isExpenseFolder()&&!!folder.category;
        form.elements.partyType.querySelector('option[value="student"]').disabled = (isPersonFolder()||(isExpenseFolder()&&!!folder.category))||!!(row && (row.direction !== 'in' || row.payKind));
        $('reportStudentClass').value = '';
        $('reportStudent').replaceChildren(new Option('Select student',''));
        $('reportStudentHint').hidden=true;
        pickerVersion++;oldDueData=null;pickerWasPrior=false;pickerLoading=false;studentRoster=[];formerAccounts=[];formerAccountsYear=null;formerAccountsSerial++;formerLoading=false;$('reportFormerAccount').replaceChildren(new Option('New former student',''));$('reportFormerTotal').value='';
        if(!row&&isStaff(folder)){form.elements.payKind.value='salary';syncDateToPeriod();}
        syncType();
        if(!row&&form.elements.payKind.value)syncDateToPeriod();
        syncReceiptTime();
        showDialog(row ? 'Edit Entry' : (isModeFolder()||isFeeFolder())?'Add '+folder.name+' Entry':'Add Entry', true);
        if(form.elements.partyType.value==='student'){loadStudents();if(form.elements.feeType.value==='material')loadMaterialOptions();}else if(form.elements.partyType.value==='former-due')loadFormerAccounts();
        form.elements.namedItem('name').focus();
    }
    function showError(text) {
        $('reportError').textContent = text;
        $('reportError').hidden = false;
        $('reportError').scrollIntoView({ block: 'nearest' });
    }
    const transportYears=student=>Array.isArray(student?.transportHistoryYears)?student.transportHistoryYears.map(Number):[];
    const sessionForReceipt=date=>date?window.rfCalendar.startYear(date):null;
    function syncTransportHistorySelection(chooseDefault=false){
        if(form.elements.partyType.value!=='student'||form.elements.feeType.value!=='transport')return;
        const student=studentRoster.find(s=>String(s.id)===$('reportStudent').value);
        if(!student||student.usesTransport===true){
            if(!$('reportStudent').disabled)$('reportStudentHint').textContent=$('reportStudent').options.length>1?'Select the exact student to credit their transport fee ledger.':'No eligible transport students or past transport records.';
            return;
        }
        const years=transportYears(student).sort((a,b)=>b-a),start=sessionForReceipt(form.elements.date.value),input=form.elements.feeAllocationStart;
        const chosen=input.value?Number(input.value):start;
        if(chooseDefault&&start&&!years.includes(chosen)){
            const next=years.find(y=>y<=start);
            if(next!==undefined)input.value=next===start?'':String(next);
        }
        $('reportStudentHint').hidden=false;
        $('reportStudentHint').textContent='Past transport only · Recorded sessions: '+years.map(y=>y+'-'+(y+1)).join(', ')+'. Choose an existing session; no new transport charge is created.';
    }
    function priorDueMode(){return form.elements.partyType.value==='student'&&form.elements.feeType.value==='last-year-due';}
    const dueFor=(s,kind)=>Number(kind==='school'?s?.schoolDue:kind==='transport'?s?.transportDue:0)||0;
    function syncPriorDueSelection(){
        const oldDue=priorDueMode(),el=$('reportPriorDueKind'),prior=el.value;
        $('reportPriorDueKindLabel').hidden=!oldDue;
        const s=oldDue?studentRoster.find(s=>String(s.id)===$('reportStudent').value):null;
        const options=s?['school','transport'].filter(k=>dueFor(s,k)>0):[];
        el.replaceChildren(new Option('Choose previous-year fee',''),...options.map(k=>new Option(feeTypes[k]+' · Due '+rupees(dueFor(s,k)),k)));
        el.value=options.includes(prior)?prior:options.length===1?options[0]:'';
        el.disabled=!oldDue||!s||!options.length||pickerLoading;
        el.required=oldDue;
        $('reportPriorDueAmount').textContent=el.value?'Outstanding '+rupees(dueFor(s,el.value))+' · only this old fee is reduced.':options.length?'Choose which outstanding fee to receive.':'Select a student with a verified old due.';
    }
    function fillStudents() {
        const cls=$('reportStudentClass').value, select=$('reportStudent'), previous=select.value, transport=form.elements.feeType.value==='transport',oldDue=priorDueMode();
        select.replaceChildren(new Option('Select student',''));
        for(const student of studentRoster.filter(s=>(!cls||s.class===cls)&&(!transport||s.usesTransport===true||transportYears(s).length))){
            const details=[student.name, student.class, student.admission?'ID '+student.admission:'', student.father?'Father: '+student.father:'',transport&&!student.usesTransport?'Past transport':'',oldDue?'Due '+rupees(dueFor(student,'school')+dueFor(student,'transport')):''].filter(Boolean).join(' · ');
            select.add(new Option(details,String(student.id)));
        }
        select.value=[...select.options].some(o=>o.value===previous)?previous:'';
        syncTransportHistorySelection(true);syncPriorDueSelection();
    }
    async function loadStudents(){
        const version=++pickerVersion,oldDue=priorDueMode(),token=sessionStorage.getItem('authToken');
        pickerLoading=true;pickerWasPrior=oldDue;
        $('reportStudent').disabled=true;
        $('reportStudentHint').hidden=false;
        $('reportStudentHint').textContent=oldDue?'Loading verified previous-year balances…':'Loading school students…';
        $('reportStudent').replaceChildren(new Option('Select student',''));
        studentRoster=[];oldDueData=null;syncPriorDueSelection();
        try {
            const response=await request(oldDue?'/api/fee-ledger/last-year-due':'/api/fee-ledger/student-picker',{cache:'no-store'});
            const data=await response.json();
            if(version!==pickerVersion||token!==sessionStorage.getItem('authToken')||oldDue!==priorDueMode()) return;
            if(!response.ok||!Array.isArray(data.students)) throw Error(data.error||'Unable to load students.');
            oldDueData=oldDue?data:null;
            studentRoster=oldDue?(data.closed?[]:data.students.filter(s=>!s.archived&&!s.review&&(dueFor(s,'school')>0||dueFor(s,'transport')>0))):data.students;
            const cls=$('reportStudentClass'),previousClass=cls.value;
            cls.replaceChildren(new Option('All classes',''),...[...new Set(studentRoster.map(s=>s.class))].map(x=>new Option(x,x)));
            if([...cls.options].some(o=>o.value===previousClass))cls.value=previousClass;
            pickerLoading=false;fillStudents();
            $('reportStudentHint').textContent=oldDue?(data.closed?'Previous session is closed; its balances are already carried forward. Reopen it in Fee Overview before collection.':studentRoster.length?'Select a student with an outstanding verified prior-session balance.':'No verified outstanding previous-year balances. Add or review old dues in Fee Management → Last Year Due.'):$('reportStudent').options.length>1?'Select the exact student to credit their fee ledger.':'No eligible students. Check Student Database and transport history.';
            syncTransportHistorySelection(true);syncType();
        } catch(err){
            if(version===pickerVersion){pickerLoading=false;$('reportStudentHint').textContent=err.message || 'Unable to load students. Reopen this entry to retry.';syncType();}
        }
    }
    $('reportStudentClass').onchange=()=>{fillStudents();syncType();};
    $('reportStudent').addEventListener('change',()=>{syncTransportHistorySelection(true);syncType();});
    $('reportPriorDueKind').onchange=syncType;
    let materialOptions=[{name:'Books',items:[]}],materialVersion=0;
    function syncReportMaterials(){
        const selected=$('reportMaterialCategory').value,custom=selected==='__custom__',material=form.elements.partyType.value==='student'&&form.elements.feeType.value==='material';
        $('reportMaterialCustomLabel').hidden=!material||!custom;
        form.elements.materialCustomCategory.disabled=!material||!custom;
        form.elements.materialCustomCategory.required=material&&custom;
        $('reportMaterialItems').replaceChildren(...(materialOptions.find(g=>g.name===selected)?.items||[]).map(x=>new Option(x,x)));
    }
    async function loadMaterialOptions(){
        const v=++materialVersion;
        try{
            const data=await window.rfFeeRequest('/api/extra-fees/material/catalog',{headers:{Authorization:'Bearer '+sessionStorage.getItem('authToken')}});
            if(v!==materialVersion||form.elements.feeType.value!=='material')return;
            if(!Array.isArray(data.categories))throw Error(data.error||'Could not load material categories.');
            materialOptions=data.categories;const el=$('reportMaterialCategory'),prev=el.value;
            el.replaceChildren(...materialOptions.map(g=>new Option(g.name,g.name)),new Option('+ New custom category','__custom__'));
            el.value=[...el.options].some(o=>o.value===prev)?prev:'Books';syncReportMaterials();
        }catch(e){if(v===materialVersion)showError(e.message);}
    }
    $('reportMaterialCategory').onchange=()=>{form.elements.materialItem.value='';syncReportMaterials();};
    form.elements.paymentComponent.onchange=syncType;
    form.elements.feeType.onchange=()=>{if(form.elements.feeType.value==='former-due'){form.elements.partyType.value='former-due';pickerVersion++;pickerLoading=false;syncType();void loadFormerAccounts();return;}if(priorDueMode()||pickerWasPrior||pickerLoading){void loadStudents();}else{syncType();fillStudents();}if(form.elements.feeType.value==='material')loadMaterialOptions();};
    form.elements.partyType.onchange=()=>{
        if(form.elements.partyType.value==='staff'&&!form.elements.payKind.value&&viewDirection(form.elements.direction.value)==='out') {
            form.elements.payKind.value='salary';
            if(!selected?.source) syncDateToPeriod();
        } else if(form.elements.partyType.value==='other') form.elements.payKind.value='';
        if(form.elements.partyType.value!=='former-due'&&!selected?.formerDueYear&&form.elements.purpose.value==='Last Year Due')form.elements.purpose.value='';
        if(form.elements.feeType.value==='former-due'&&form.elements.partyType.value==='student')form.elements.feeType.value='last-year-due';
        syncType();syncReportStaff(!selected?.source&&!isPersonFolder());
        if(form.elements.partyType.value==='student') loadStudents();
        else{pickerVersion++;pickerLoading=false;oldDueData=null;studentRoster=[];if(form.elements.partyType.value==='former-due')void loadFormerAccounts();}
    };
    $('reportStaffPicker').onchange=()=>{const p=registeredStaff.find(x=>x.id===$('reportStaffPicker').value&&!x.archived);if(!p){form.elements.name.value='';form.elements.staffRef.value='';}selectRegisteredStaff(form,$('reportStaffPicker'),p||null);syncType();};
    function saveStudentFee(values){
        const student=studentRoster.find(x=>String(x.id)===values.studentId);
        if(!student||!values.studentId) return showError('Select a student from your school.');
        const converting=selected.source==='manual';
        if(!converting&&!(Number(values.amount)>0)) return showError('Enter an amount greater than zero.');
        const oldDue=values.feeType==='last-year-due',type=oldDue?values.priorDueKind:values.feeType||'school';
        if(oldDue&&(converting||!oldDueData||oldDueData.closed||!['school','transport'].includes(type)||Number(values.amount)>dueFor(student,type)||dueFor(student,type)<=0))return showError('Choose a verified previous-year fee and enter an amount not exceeding its outstanding balance.');
        if(converting&&!confirm('Convert this existing income entry into a fee receipt for '+student.name+'? The original amount, date and payment mode will be preserved. It will no longer appear as a manual entry.')) return;
        saving=true;
        const buttons=dialog.querySelectorAll('button');
        buttons.forEach(b=>b.disabled=true);
        const timeout=new AbortController(), timer=setTimeout(()=>timeout.abort(),20000);
        if(!oldDue&&type==='transport'&&!student.usesTransport){
            const allocated=values.feeAllocationStart?Number(values.feeAllocationStart):sessionForReceipt(values.date);
            if(!transportYears(student).includes(allocated)){saving=false;buttons.forEach(b=>b.disabled=false);clearTimeout(timer);return showError('Select a recorded transport session for this former transport student.');}
        }
        const path=type==='school'?'fee-ledger':type==='transport'?'transport-ledger':'extra-fees/'+type;
        const url=oldDue?'/api/fee-ledger/last-year-due/payment':'/api/'+path+'/'+encodeURIComponent(values.studentId)+(converting?'/convert-report':'/payments');
        const payYear=values.feeAllocationStart?Number(values.feeAllocationStart):null;
        const academicYear=oldDue?oldDueData.academicYear:payYear?payYear+'-'+(payYear+1):undefined;
        const receiptWindow=!converting&&['school','transport'].includes(type)&&window.rfPrintFeeReceipts?window.open('','_blank','width=760,height=800'):null;
        if(receiptWindow)receiptWindow.document.body.textContent='Saving payment… Receipt will appear after confirmation.';
        let receiptCommitted=false;
        const payload=converting?{reportEntryId:selected.id,version:selected.version,academicYear,paymentComponent:values.paymentComponent}:{
            ...(oldDue?{studentId:values.studentId,kind:type}:{}),requestId:selected.id,academicYear,billingMonth:values.billingMonth||undefined,...(type==='school'&&values.paymentComponent!=='late_fee'&&values.billingMonth?{autoBulk:true,...(values.billingMonth!=='auto'?{reportSelectedFirst:true}:{})}:{}),paymentComponent:values.paymentComponent,paymentDate:values.date,paymentTime:values.time,amount:values.amount,paymentMode:values.mode,transactionId:values.reference,remarks:values.notes,uniformSize:values.uniformSize,quantity:values.quantity,examTerm:values.examTerm,materialCategory:$('reportMaterialCategory').value==='__custom__'?values.materialCustomCategory:$('reportMaterialCategory').value,materialItem:values.materialItem
        };
        return (async()=>{
            try {
                let result;
                if(converting){
                    const res=await request(url,{method:'POST',headers:{'Content-Type':'application/json'},signal:timeout.signal,body:JSON.stringify(payload)});
                    result=await res.json();if(!res.ok)return showError(result.error||'Could not convert the entry.');
                }else{
                    result=await window.rfFeeRequest(url,{method:'POST',headers:{Authorization:'Bearer '+sessionStorage.getItem('authToken'),'Content-Type':'application/json'},body:JSON.stringify(payload)},{idempotent:true,onRetry:()=>showError('Connection interrupted. Reconnecting without creating a duplicate…')});
                }
                if(!result.payment) return showError(result.error||'Could not save the student fee.');
                receiptCommitted=true;if(receiptWindow&&!receiptWindow.closed)try{window.rfPrintFeeReceipts(result.payments||result.payment,receiptWindow,{type:type==='transport'?'transport':'school',student:{studentName:student.name,fatherName:student.fatherName||student.father,classSection:student.className||student.class},years:[]});}catch(_){}
                dialog.close();
                if(isModeFolder())folder=modeFolder(modeOf({mode:result.payment.payment_mode||values.mode||selected.mode}));
                else if(!isExpenseFolder()&&!isFeeFolder())folder=null;
                const recorded=String(result.payment.payment_date).slice(0,10);
                if($('reportPeriod').value!=='all' && (recorded<$('reportFrom').value||recorded>$('reportTo').value||!$('reportFrom').value)){
                    $('reportPeriod').value='custom';$('reportFrom').value=$('reportTo').value=recorded;
                }
                for(const id of filters) $(id).value='';
                window.dispatchEvent(new Event('resultForge:activity-updated'));
                if(type==='school')window.refreshFeeRegisterLedgerTotals?.(true);else if(type==='transport')window.refreshTransportRegister?.(true);
                // The receipt is committed; confirmation does not wait on a
                // second report request. Refresh the report immediately afterward.
                const refresh=load();loadBillingReport();
                alert(oldDue?'Last Year Due payment saved for '+academicYear+'. Receipt available in Fee Management.':'Student fee saved. '+(result.payments?.length||1)+' receipt(s) available in Fee Management.');
                await refresh;
            } catch(err){showError(err.message||'Could not confirm the fee receipt. Check its history before creating another payment.');}
            finally{if(receiptWindow&&!receiptCommitted&&!receiptWindow.closed)receiptWindow.close();clearTimeout(timer);buttons.forEach(b=>b.disabled=false);saving=false;}
        })();
    }
    const selectedFormerAccount=()=>formerAccounts.find(a=>String(a.id)===$('reportFormerAccount').value);
    function updateFormerPreview(){
        const existing=selected?.formerDueYear,linked=!!selected?.formerDueAccountId,select=$('reportFormerAccount'),total=$('reportFormerTotal'),a=selectedFormerAccount();
        if(form.elements.partyType.value!=='former-due')return;
        if(existing&&!linked){$('reportFormerBalanceFields').hidden=true;return;}
        $('reportFormerBalanceFields').hidden=false;
        select.disabled=!!existing||formerLoading;
        form.elements.name.readOnly=!!a;if(a)form.elements.name.value=a.name;
        total.readOnly=!!a;total.disabled=formerLoading;total.required=!existing;
        const previous=a?Math.max(0,Number(a.paid)-(existing?Number(selected.amount||0):0)):0;
        const charge=a?Number(a.total):Number(total.value||0),incoming=Number(form.elements.amount.value||0);
        $('reportFormerBalanceHint').textContent=formerLoading?'Loading previous-year balances…':'Total '+rupees(charge)+' · Already received '+rupees(previous)+' · Remaining after this payment '+rupees(Math.max(0,charge-previous-incoming))+(incoming+previous>charge?' · Amount exceeds total.':'');
    }
    function chooseFormerAccount(clear=true){
        const a=selectedFormerAccount(),total=$('reportFormerTotal');
        form.elements.name.readOnly=!!a;
        if(a){form.elements.name.value=a.name;total.value=String(a.total);}
        else if(clear&&!selected?.formerDueYear){form.elements.name.value='';total.value='';}
        updateFormerPreview();
    }
    async function loadFormerAccounts(){
        const serial=++formerAccountsSerial,account=sessionStorage.getItem('currentUser');formerLoading=true;updateFormerPreview();
        try{
            const response=await request('/api/fee-ledger/last-year-due/former-accounts',{cache:'no-store'}),data=await response.json();
            if(serial!==formerAccountsSerial||account!==sessionStorage.getItem('currentUser')||form.elements.partyType.value!=='former-due')return;
            if(!response.ok||!Array.isArray(data.accounts))throw Error(data.error||'Unable to load former student balances.');
            formerAccounts=data.accounts;formerAccountsYear=data.academicYear;
            $('reportFormerAccount').replaceChildren(new Option('New former student',''),...formerAccounts.filter(a=>Number(a.remaining)>0||String(a.id)===selected?.formerDueAccountId).map(a=>new Option(a.name+' · Due '+rupees(a.remaining)+' · '+String(a.id).slice(0,6),a.id)));
            $('reportFormerAccount').value=selected?.formerDueAccountId||'';
            formerLoading=false;chooseFormerAccount(false);
        }catch(e){if(serial===formerAccountsSerial){formerLoading=false;formerAccountsYear=null;showError(e.message);updateFormerPreview();}}
    }
    $('reportFormerAccount').onchange=chooseFormerAccount;
    $('reportFormerTotal').oninput=updateFormerPreview;
    form.elements.amount.addEventListener('input',updateFormerPreview);
    async function saveFormerDue(){
        if(saving)return;
        const f=form.elements,existing=!!selected.formerDueYear,a=selectedFormerAccount(),name=f.name.value.trim(),amount=Number(f.amount.value),total=Number($('reportFormerTotal').value);
        if(!name||f.amount.value===''||!Number.isFinite(amount)||amount<0||existing&&amount<=0)return showError('Enter the former student’s name and valid amount received.');
        if(!existing&&(formerLoading||!formerAccountsYear||(!a&&(!(total>0)||amount>total))||a&&(!(amount>0)||amount>Number(a.remaining))))return showError('Enter the total old fee and a payment not exceeding its actual outstanding balance.');
        let confirmNamesake=false;
        if(!existing&&!a&&formerAccounts.some(x=>clean(x.name).toLowerCase()===clean(name).toLowerCase())){
            if(!confirm('A former student with this name already has a balance. Choose that balance for another payment, or confirm a different student with the same name.'))return;
            confirmNamesake=true;
        }
        const values={name,amount:f.amount.value,date:f.date.value,time:f.time.value,mode:f.mode.value,reference:f.reference.value,notes:f.notes.value};
        saving=true;const buttons=dialog.querySelectorAll('button');buttons.forEach(b=>b.disabled=true);$('reportError').hidden=true;
        try{
            const url=existing?endpoint+'/'+selected.id:'/api/fee-ledger/last-year-due/former-account';
            const payload=existing?{...values,partyType:'former-due',direction:'in',purpose:'Last Year Due',className:selected.className||'',version:selected.version,id:selected.id}:{...values,requestId:selected.id,academicYear:formerAccountsYear,accountId:a?.id,total:$('reportFormerTotal').value,confirmNamesake};
            const data=await window.rfFeeRequest(url,{method:existing?'PUT':'POST',headers:{Authorization:'Bearer '+sessionStorage.getItem('authToken'),'Content-Type':'application/json'},body:JSON.stringify(payload)},{idempotent:!existing,onRetry:()=>showError('Reconnecting without creating a duplicate payment…')});
            if(!data.success)throw Error('Could not confirm the entry. Refresh and check Last Year Due.');
            dialog.close();folder=null;for(const id of filters)$(id).value='';
            if($('reportPeriod').value!=='all'&&(values.date<$('reportFrom').value||values.date>$('reportTo').value)){$('reportPeriod').value='custom';$('reportFrom').value=$('reportTo').value=values.date;}
            window.dispatchEvent(new Event('resultForge:activity-updated'));await load();
            alert('Former student Last Year Due saved successfully.');
        }catch(err){showError(err.message||'Could not confirm this payment. Refresh before retrying.');}
        finally{buttons.forEach(b=>b.disabled=false);saving=false;}
    }
    async function save(remove) {
        if (saving || selected.source === 'fee') return;
        if(!remove&&form.elements.partyType.value==='former-due')return saveFormerDue();
        const values = remove ? {} : Object.fromEntries(new FormData(form));if(!remove)values.legacyFolder=legacyStaffFolder()&&!values.registeredStaffId;
        if(!remove&&form.elements.partyType.value==='student') return saveStudentFee({...values,partyType:'student',feeType:form.elements.feeType.value});
        if(!remove) {
            if(values.partyType==='other'&&!values.payKind){
                const result=otherMatch(values.name,values.staffRef);
                if(result.ambiguous)return showError('More than one folder has this name. Select the correct existing folder or enter a unique ID.');
                if(result.match){
                    if(isArchived('person',result.match.name,result.match.staffRef)&&(!selected.source||key(selected)!==key(result.match)))return showError('Restore this existing archived folder before adding a new entry.');
                    values.name=result.match.name;values.staffRef=result.match.staffRef;
                }
            }
            values.payKind ||= '';
            if(values.payKind&&values.payPeriodMode!=='date'&&!monthlyPeriodPinned)values.period=String(values.date||'').slice(0,7);
            values.salaryExcluded=!values.payKind&&form.elements.salaryExcluded.checked&&!form.elements.salaryExcluded.disabled;
            if(values.payKind&&values.payPeriodMode==='date'){
                if(!values.payWorkDate)return showError('Choose the work date this salary payment applies to.');
                values.period=values.payWorkDate;
            }
            delete values.payPeriodMode;
            delete values.payWorkDate;
            values.direction=viewDirection(values.direction);
        }
        if (!remove && (!values.name.trim() || !values.purpose.trim() || !(Number(values.amount) > 0))) {
            return showError('Enter a name, purpose and amount greater than zero.');
        }
        if (
            !remove &&
            !selected.source &&
            (values.payKind ? payroll : entries).some(
                (r) =>
                    r.source !== 'fee' &&
                    key(r) === key(values) &&
                    r.date === values.date &&
                    r.direction === values.direction &&
                    Number(r.amount) === Number(values.amount) &&
                    r.payKind === values.payKind &&
                    r.period === (values.payKind ? values.period : ''),
            ) &&
            !confirm('A similar payment already exists. Record a separate transaction?')
        )
            return;
        saving = true;
        const buttons = dialog.querySelectorAll('button');
        buttons.forEach((b) => (b.disabled = true));
        $('reportError').hidden = true;
        const existing = selected.source === 'manual';
        const timeout = new AbortController();
        const timer = setTimeout(() => timeout.abort(), 20000);
        try {
            const res = await request(endpoint + (existing ? '/' + selected.id : ''), {
                method: remove ? 'DELETE' : existing ? 'PUT' : 'POST',
                headers: { 'Content-Type': 'application/json' },
                signal: timeout.signal,
                body: JSON.stringify({ ...values, id: selected.id, version: selected.version }),
            });
            const data = await res.json();
            if (!res.ok || !data.success) return showError(data.error || 'Could not save the change.');
            dialog.close();
            window.dispatchEvent(new Event('resultForge:activity-updated'));
            if (!remove) {
                if(isPersonFolder()) folder={...values,name:data.entry?.name||values.name,staffRef:data.entry?.staffRef??values.staffRef,kind:'person'};
                else if(isModeFolder()) folder=modeFolder(values.mode);
                else if(isExpenseFolder()&&folder.category&&categoryKey(values.expenseCategory)!==categoryKey(folder.category)) folder={kind:'expense',name:values.expenseCategory||'Expenses',category:values.expenseCategory||null};
                if (values.payKind) {
                    period.value = values.period.slice(0,7);
                    if(isPersonFolder()&&values.period.length===10){salaryViewMode='date';selectedWorkPeriod=values.period;}
                }
                if (
                    $('reportPeriod').value !== 'all' &&
                    (values.date < $('reportFrom').value ||
                        values.date > $('reportTo').value ||
                        !$('reportFrom').value)
                ) {
                    $('reportPeriod').value = 'custom';
                    $('reportFrom').value = $('reportTo').value = values.date;
                }
                // Keep the saved entry visible if a previous filter excluded it.
                if (['fee','school-fee','transport-fee','uniform-fee','exam-fee','material-fee'].includes($('reportSource').value)) $('reportSource').value = '';
                if ($('reportClass').value !== classLabel(values)) $('reportClass').value = '';
                if ($('reportFlow').value !== viewDirection(values.direction)) $('reportFlow').value = '';
                $('reportSearch').value = '';
            }
            load();
        } catch (_) {
            showError('Could not confirm the change. Close and refresh the report before trying again.');
        } finally {
            clearTimeout(timer);
            buttons.forEach((b) => (b.disabled = false));
            saving = false;
        }
    }

    $('reportRefresh').onclick = () => load();
    $('reportAdd').onclick = () => edit();
    $('reportPartyType').addEventListener('change',e=>{if(e.target.value!=='family-fee')return;e.stopImmediatePropagation();form.hidden=true;const parent=$('reportFamilyEntry');parent.hidden=false;$('reportDialogTitle').textContent='Add Family Payment';window.rfFamilyEntry(parent,{onBack:()=>{if(!saving)edit();},onBusy:v=>{saving=v;},onSaved:async()=>{saving=false;dialog.close();await load(false);message('Family payment saved successfully.');void window.refreshFeeRegisterLedgerTotals?.(true);}});},true);
    $('reportClose').onclick = () => {if(!saving)dialog.close();};
    dialog.addEventListener('close',()=>{$('reportFamilyEntry').hidden=true;$('reportFamilyEntry').replaceChildren();});
    dialog.oncancel = (event) => {
        if (saving) event.preventDefault();
    };
    function editFeeMode(row){
        showDialog('Edit Entry',true);
        form.hidden=true;
        $('reportFeeModeSummary').textContent=join([row.name,row.purpose,rupees(row.amount),dateLabel(row.date)]);
        const select=$('reportFeeEditMode');
        select.replaceChildren(...paymentModes.map(mode=>new Option(mode,mode)));
        if(!paymentModes.includes(row.mode))select.prepend(new Option('Choose payment mode',''));
        select.value=paymentModes.includes(row.mode)?row.mode:'';
        const amount=$('reportFeeEditAmount'),reason=$('reportFeeEditReason');
        amount.value=Number(row.amount).toFixed(2);reason.value='';
        amount.oninput=()=>{const changed=Math.round(Number(amount.value)*100)!==Math.round(Number(row.amount)*100);$('reportFeeEditReasonLabel').hidden=!changed;reason.required=changed;$('reportFeeAmountHint').textContent=changed?(['school','transport'].includes(feeTypeOf(row))?'The corrected total is allocated again; old receipts remain in cancellation history. No refund is recorded.':'The same receipt and purchase details remain; paid and due update.'):'Correct the payment amount or mode. Actual payment date and student stay unchanged.';};
        amount.oninput();$('reportFeeModeForm').hidden=false;
        amount.focus();
    }
    $('reportFeeModeForm').onsubmit=async event=>{
        event.preventDefault();
        if(saving||selected?.source!=='fee')return;
        const row=selected,mode=$('reportFeeEditMode').value;
        if(!paymentModes.includes(mode))return showError('Choose a payment mode.');
        const amount=$('reportFeeEditAmount').value,reason=$('reportFeeEditReason').value.trim(),amountChanged=Math.round(Number(amount)*100)!==Math.round(Number(row.amount)*100);
        if(!/^\d{1,10}(\.\d{1,2})?$/.test(amount)||Number(amount)<=0)return showError('Enter a valid positive amount.');
        if(amountChanged&&!reason)return showError('Enter the reason for correcting the amount.');
        if(mode===row.mode&&!amountChanged){details(row);return;}
        saving=true;
        const buttons=dialog.querySelectorAll('button');buttons.forEach(b=>b.disabled=true);$('reportError').hidden=true;
        const timeout=new AbortController(),timer=setTimeout(()=>timeout.abort(),20000);
        try{
            const res=await request(endpoint+'/fee-mode',{method:'PUT',headers:{'Content-Type':'application/json'},signal:timeout.signal,body:JSON.stringify({kind:feeTypeOf(row),studentId:row.studentId,year:row.year,mode,previousMode:row.mode,amount:row.amount,...(amountChanged?{newAmount:amount,reason}:{}),receipts:row.receiptRevisions||[{receipt:row.receipt,version:row.version}]})});
            const result=await res.json();
            if(!res.ok||!result.success)return showError(result.error||'Could not save the payment correction.');
            dialog.close();
            if(isModeFolder())folder=modeFolder(mode);
            window.dispatchEvent(new Event('resultForge:activity-updated'));
            await load(true);
            void window.refreshTransportRegister?.(true);
            void window.refreshFeeRegisterLedgerTotals?.(true);
            void window.refreshExtraFeeRegister?.(feeTypeOf(row));
            if(amountChanged)message('Payment amount updated successfully.');
        }catch(_){showError('Could not confirm the change. Close and refresh the report before trying again.');}
        finally{clearTimeout(timer);buttons.forEach(b=>b.disabled=false);saving=false;}
    };
    function editFamilyPayment(row){
        showDialog('Edit Family Payment',true);form.hidden=true;
        const parent=$('reportFamilyEntry');parent.hidden=false;
        window.rfFamilyEdit(parent,row,{onBack:()=>details(row),onBusy:v=>{saving=v;},onSaved:async()=>{
            saving=false;dialog.close();window.dispatchEvent(new Event('resultForge:activity-updated'));
            await load(true);message('Family payment updated successfully.');
            void window.refreshFeeRegisterLedgerTotals?.(true);
            if(document.getElementById('familyFeeView')?.classList.contains('hidden')===false)void window.openFamilyFee?.(row.familyId);
        }});
    }
    $('reportEdit').onclick = () => selected.familyId&&selected.familyPaymentId?editFamilyPayment(selected):selected.source==='fee'?editFeeMode(selected):edit(selected);
    $('reportDelete').onclick = () => {
        $('reportConfirm').hidden = false;
        $('reportActions').hidden = true;
        $('reportCancel').focus();
    };
    $('reportCancel').onclick = () => details(selected);
    $('reportRemove').onclick = () => save(true);
    function syncType() {
        const former=form.elements.partyType.value==='former-due';
        $('reportFormerBalanceFields').hidden=!former;$('reportFormerTotal').required=false;$('reportFormerTotal').disabled=!former;$('reportFormerAccount').disabled=!former;$('reportAmountLabel').textContent=former?'Amount received (₹)':'Amount (₹)';
        const student=form.elements.partyType.value==='student';
        const expenseFolder=isExpenseFolder();
        const categoryFolder=expenseFolder&&!!folder.category;
        const converting=student&&selected?.source==='manual';
        $('reportStudentPicker').hidden=!student;
        if(converting)form.elements.feeType.value='school';
        form.elements.feeType.disabled=!student||converting||isFeeFolder();
        const uniform=student&&!converting&&form.elements.feeType.value==='uniform',exam=student&&!converting&&form.elements.feeType.value==='exam',material=student&&!converting&&form.elements.feeType.value==='material';
        for(const [id,field,show] of [['reportUniformSizeLabel','uniformSize',uniform],['reportUniformQtyLabel','quantity',uniform||material],['reportMaterialItemLabel','materialItem',material],['reportExamTermLabel','examTerm',exam]]){
            $(id).hidden=!show;form.elements[field].disabled=!show;form.elements[field].required=show;
        }
        const oldDue=priorDueMode();syncPriorDueSelection();
        form.elements.date.min=oldDue&&oldDueData?window.rfCalendar.startDate(oldDueData.year):'1000-01-01';
        const regular=student&&form.elements.feeType.value==='school';
        $('reportRegularComponentLabel').hidden=!regular;form.elements.paymentComponent.disabled=!regular;
        const paymentMonth=student&&!converting&&(regular&&form.elements.paymentComponent.value!=='late_fee'||form.elements.feeType.value==='transport');
        $('reportFeeMonthLabel').hidden=!paymentMonth;form.elements.billingMonth.disabled=!paymentMonth;form.elements.billingMonth.required=paymentMonth;
        const allocation=student&&!uniform&&!material&&!oldDue;
        $('reportFeeAllocationLabel').hidden=!allocation;
        form.elements.feeAllocationStart.disabled=!allocation;
        $('reportMaterialCategoryLabel').hidden=!material;
        $('reportMaterialCategory').disabled=!material;
        syncReportMaterials();
        $('reportTransferFields').hidden=student;
        if(student){$('reportExistingPersonLabel').hidden=true;$('reportSchoolPartyLabel').hidden=true;$('reportPersonFolderHint').hidden=true;}
        for(const id of ['reportDirectionFields','reportManualHint','reportNameLabel','reportStaffRefLabel','reportPayKindLabel','reportPurposeLabel','reportClassLabel']) $(id).hidden=student;
        for(const field of ['name','purpose','staffRef','payKind','className']) form.elements[field].disabled=student;
        $('reportDirectionFields').hidden=student||categoryFolder;
        // Payroll may be recorded from the main Expenses folder as well as a staff folder.
        $('reportPayKindLabel').hidden=student||(expenseFolder&&form.elements.partyType.value!=='staff'&&!form.elements.payKind.value);
        if(categoryFolder&&!form.elements.payKind.value)form.elements.direction.value='out';
        $('reportManualHint').textContent=isPersonFolder()?'You Got means the school paid this person; You Gave means the person paid the school.':'You Gave means the school paid; You Got means the school received.';

        if(converting) for(const field of ['amount','mode','date','time','notes','reference']) form.elements[field].value=selected[field]??'';
        $('reportSalaryExcludedLabel').hidden=true;
        form.elements.salaryExcluded.disabled=true;
        $('reportExpenseCategoryLabel').hidden=true;
        form.elements.expenseCategory.disabled=true;
        for(const field of ['amount','mode','date','time','notes','reference']) form.elements[field].disabled=converting;
        syncModeForm();
        $('reportStudent').required=student;
        $('reportStudent').disabled=!student||pickerLoading;
        if(former){
            $('reportStudentPicker').hidden=true;form.elements.direction.value='in';form.elements.payKind.value='';form.elements.staffRef.value='';syncPayPeriod(false);syncReportStaff(false);syncOtherFolder();
            for(const id of ['reportDirectionFields','reportPayKindLabel','reportPurposeLabel','reportClassLabel','reportStaffRefLabel','reportStaffPickerLabel','reportStaffHint','reportExistingPersonLabel','reportSchoolPartyLabel','reportPersonFolderHint','payPeriodLabel','payPeriodModeLabel'])$(id).hidden=true;
            for(const field of ['purpose','className','staffRef','payKind','period','payPeriodMode','payWorkDate'])form.elements[field].required=false;
            form.elements.name.required=true;form.elements.name.disabled=false;
            form.elements.purpose.value='Last Year Due';form.elements.purpose.disabled=true;
            form.elements.period.disabled=true;form.elements.staffRef.disabled=true;form.elements.payKind.disabled=true;
            $('reportTransferFields').hidden=false;$('reportNameLabel').hidden=false;$('reportParty').textContent='Former student name';
            $('reportManualHint').hidden=false;const year=selected?.formerDueYear||((window.rfCalendar.startYear()-1)+'-'+window.rfCalendar.startYear());
            $('reportManualHint').textContent='Previous session '+year+' · Enter the name and actual payment. No new student or outstanding balance is created.';
            form.elements.date.min=window.rfCalendar.startDate(Number(year.slice(0,4)));updateFormerPreview();return;
        }
        if(student){
            syncReportStaff(false);form.elements.direction.value='in';
            form.elements.name.required=form.elements.purpose.required=false;
            syncPayPeriod(false);
            form.elements.period.required=false;
            const date=converting?selected.date:form.elements.date.value;
            const start=window.rfCalendar.startYear(date);
            form.elements.feeAllocationStart.max=String(start);
            const chosen=allocation&&form.elements.feeAllocationStart.value?Number(form.elements.feeAllocationStart.value):start;
            const annual=(regular||form.elements.feeType.value==='transport')&&window.rfCalendar.feeMode(chosen,regular?'school':'transport')==='annual';
            if(annual){$('reportFeeMonthLabel').hidden=true;form.elements.billingMonth.disabled=true;form.elements.billingMonth.required=false;}
            if(paymentMonth&&!annual&&date&&Number.isInteger(chosen)){const select=form.elements.billingMonth,prior=select.value,options=window.rfCalendar.months(chosen);const sameSession=select.dataset.feeSession===String(chosen);select.replaceChildren(...(chosen<start?[new Option('Late Receipts (no specific fee month)','')]:[]),new Option('Auto allocate · oldest unpaid first for multiple months','auto'),...options.map(m=>new Option(new Date(m+'-01T12:00:00Z').toLocaleDateString('en-IN',{month:'long',year:'numeric',timeZone:'UTC'}),m)));select.required=chosen>=start;select.value=sameSession&&(prior==='auto'||options.includes(prior)||chosen<start&&prior==='')?prior:chosen<start?'':'auto';select.dataset.feeSession=String(chosen);}
            if(oldDue){$('reportStudentYear').textContent=oldDueData?'Previous academic session: '+oldDueData.academicYear+' · Actual payment date stays separate.':'Previous academic session loads automatically.';return;}
            $('reportStudentYear').textContent=date?(annual?'Annual fee session (no month split): ':'Fee allocation: ')+chosen+'-'+(chosen+1)+(chosen<start?' (late receipt; cash report uses actual payment date)':' (receipt session)'):'Choose a payment date';
            if(converting) $('reportStudentYear').textContent+=' · Convert original entry without changing its amount or date.';
            return;
        }
        form.elements.name.required=form.elements.purpose.required=true;
        const kind = form.elements.payKind.value;
        $('payPeriodLabel').hidden = !kind;
        form.elements.period.required = !!kind;
        if (kind) {
            form.elements.partyType.value='staff';
            if (!form.elements.period.value) form.elements.period.value = isPersonFolder()?period.value:selectedReportMonth();
            form.elements.direction.value = viewDirection(kind.endsWith('refund') ? 'in' : 'out');
            if (!form.elements.purpose.value || Object.values(payLabels).includes(form.elements.purpose.value))
                form.elements.purpose.value = payLabels[kind];
        }
        syncPayPeriod(!!kind);
        const showCategory=viewDirection(form.elements.direction.value)==='out'||!!form.elements.payKind.value;
        const generalOut=!kind&&viewDirection(form.elements.direction.value)==='out';
        $('reportSalaryExcludedLabel').hidden=!generalOut;
        form.elements.salaryExcluded.disabled=!generalOut;
        $('reportExpenseCategoryLabel').hidden=!showCategory;
        form.elements.expenseCategory.disabled=!showCategory;
        if(showCategory&&!form.elements.expenseCategory.value) form.elements.expenseCategory.value=expenseFolder?(folder.category||'Expenses'):'Expenses';
        $('reportParty').textContent = isPersonFolder()?'Person / item':party(form.elements.direction.value);syncReportStaff(false);syncOtherFolder();
    }
    function syncModeForm(){
        const descriptions={
            Cash:['Cash receipt / voucher no. (optional)','Cash receipt / voucher number','Record cash actually received or paid.'],
            UPI:['UPI transaction ID / UTR (optional)','UPI reference / UTR','Use the reference from your UPI payment confirmation.'],
            'Bank Transfer':['Bank UTR / reference (optional)','Bank transaction reference','Use the bank transfer reference; do not enter account credentials.'],
            Cheque:['Cheque number / reference (optional)','Cheque number','Record cleared payments; include the cheque number if available.'],
            Card:['Card transaction reference (optional)','Terminal / approval reference','Only enter a transaction reference, never the card number, PIN or CVV.'],
            Other:['Reference (optional)','Transaction reference','Record the payment reference if available.'],
        };
        const [label,placeholder,hint]=descriptions[form.elements.mode.value]||descriptions.Other;
        $('reportReferenceLabel').textContent=label;
        form.elements.reference.placeholder=placeholder;
        $('reportModeHint').textContent=hint;
    }
    function syncPayPeriod(payrollEntry){
        const type=form.elements.payPeriodMode, workDate=form.elements.payWorkDate;
        const month=form.elements.period.value||selectedReportMonth();
        const person={name:form.elements.name.value,staffRef:form.elements.staffRef.value};
        const schedule=salarySchedule(person,month);
        const dailyStaff=schedule.type==='datewise'||(isPersonFolder()&&salaryViewMode==='date'&&key(person)===key(folder));
        if(payrollEntry&&!selected?.source&&!periodModeManual)type.value=dailyStaff?'date':'month';
        if(payrollEntry&&!selected?.source&&dailyStaff)type.value='date';
        const daily=payrollEntry&&type.value==='date';
        $('payPeriodLabel').hidden=!payrollEntry||daily;
        $('payPeriodModeLabel').hidden=!payrollEntry||(!selected?.source&&dailyStaff);
        $('payWorkDateLabel').hidden=!daily;
        type.disabled=!payrollEntry;
        form.elements.period.disabled=!payrollEntry||daily;
        form.elements.period.required=payrollEntry&&!daily;
        workDate.disabled=!daily;
        workDate.required=daily;
        workDate.min='1000-01-01';
        workDate.max='9999-12-31';
        if(daily&&!workDate.value&&!selected?.source)
            workDate.value=isPersonFolder()&&selectedWorkPeriod?selectedWorkPeriod:preferredWorkDate(person);
        if(daily&&workDate.value)form.elements.period.value=workDate.value.slice(0,7);
        if(payrollEntry&&!daily&&!monthlyPeriodPinned&&form.elements.date.value)form.elements.period.value=form.elements.date.value.slice(0,7);
        syncSalaryMonthHint();
    }
    function syncSalaryMonthHint(){
        const month=form.elements.period.value,dateMonth=form.elements.date.value.slice(0,7),hint=$('reportSalaryMonthHint');
        if(!month){hint.textContent='Select the salary month.';return;}
        const mismatch=dateMonth&&month!==dateMonth;
        hint.textContent=salaryPeriodLabel(month)+(mismatch?' · Payment date is in '+salaryPeriodLabel(dateMonth)+'. This amount will apply only to the selected salary month.':monthlyPeriodPinned?' · Selected salary month.':' · Automatically follows the actual payment date.');
        $('reportUsePaymentMonth').hidden=!monthlyPeriodPinned&&!mismatch;
    }
    $('reportUsePaymentMonth').onclick=()=>{monthlyPeriodPinned=false;form.elements.period.value=form.elements.date.value.slice(0,7);syncPayPeriod(!!form.elements.payKind.value);};

    const syncReceiptTime=()=>window.rfReceiptTimeLimit(form.elements.date,form.elements.time,selected?.source?selected:null);
    form.elements.date.addEventListener('change',()=>{
        cashDateTouched=true;
        syncReceiptTime();
        if(!monthlyPeriodPinned&&form.elements.payPeriodMode.value!=='date'&&form.elements.date.value)form.elements.period.value=form.elements.date.value.slice(0,7);
        syncPayPeriod(!!form.elements.payKind.value);
    });
    for(const event of ['focus','input','change'])form.elements.time.addEventListener(event,syncReceiptTime);
    function syncDateToPeriod(){
        // New transactions default to the chosen work date. Editing the allocation
        // of a saved payment must not change its actual transaction date.
        if(selected?.source)return;
        if(form.elements.payPeriodMode.value==='date'&&form.elements.payWorkDate.value){
            if(!cashDateTouched)form.elements.date.value=actualDate(form.elements.payWorkDate.value);
        }else if(!monthlyPeriodPinned&&form.elements.date.value)form.elements.period.value=form.elements.date.value.slice(0,7);
        syncReceiptTime();syncSalaryMonthHint();
    }
    // Explicit salary month overrides the default but never changes the cash date.
    form.elements.period.addEventListener('change',()=>{monthlyPeriodPinned=true;syncPayPeriod(!!form.elements.payKind.value);syncSalaryMonthHint();});
    form.elements.payPeriodMode.addEventListener('change',()=>{periodModeManual=true;syncPayPeriod(!!form.elements.payKind.value);syncDateToPeriod();});
    form.elements.payWorkDate.addEventListener('change',()=>{periodModeManual=true;syncDateToPeriod();});
    form.elements.payKind.addEventListener('change',()=>{
        if(form.elements.payKind.value){syncPayPeriod(true);if(!selected?.source)syncDateToPeriod();}
    });
    // Match known staff automatically, while keeping an explicit General entry available for reimbursements.
    form.elements.name.addEventListener('change',()=>{
        if(form.elements.partyType.value==='other'){syncOtherFolder({apply:true});return;}
        if(selected?.source||isPersonFolder()||['student','former-due'].includes(form.elements.partyType.value))return;
        const current={name:form.elements.name.value,staffRef:form.elements.staffRef.value};const matches=activeNameMatches(current.name);
        if((isStaff(current)||matches.length===1)&&form.elements.partyType.value!=='staff'){
            form.elements.partyType.value='staff';
            if(viewDirection(form.elements.direction.value)==='out'){form.elements.payKind.value='salary';syncDateToPeriod();}
        }syncReportStaff(true);
    });
    form.elements.staffRef.addEventListener('change',()=>{if(form.elements.partyType.value==='staff'&&!selected?.source&&!isPersonFolder()){const p=registeredStaff.find(x=>!x.archived&&clean(x.staffRef).toLowerCase()===clean(form.elements.staffRef.value).toLowerCase());if(p&&(!clean(form.elements.name.value)||clean(form.elements.name.value).toLowerCase()===clean(p.name).toLowerCase()))selectRegisteredStaff(form,$('reportStaffPicker'),p);}});
    form.onchange = syncType;
    form.onsubmit = (event) => {
        event.preventDefault();
        save(false);
    };
    $('reportMore').onclick = () => {
        visible += pageSize;
        render();
    };
    for (const id of filters)
        $(id).addEventListener('input', () => {
            visible = pageSize;
            render();
        });
    for (const id of ['reportFrom', 'reportTo'])
        $(id).onchange = () => {
            $('reportPeriod').value = 'custom';
            visible = pageSize;
            load();
        };
    $('reportPeriod').onchange = () => {
        const period = $('reportPeriod').value;
        setPeriod(period);
        visible = pageSize;
        if (period !== 'custom' || !$('reportFrom').value) load();
    };

    let billingReportVersion=0;
    async function loadBillingReport(){
        if(!request||!$('reportBillingDetails').open)return;
        const month=$('reportBillingMonth').value;if(!month)return;
        const version=++billingReportVersion,account=sessionStorage.getItem('currentUser');
        $('reportBillingStatus').textContent='Loading fee-month receipts…';$('reportBillingRows').replaceChildren();
        try{
            const response=await request(endpoint+'?'+new URLSearchParams({feeMonth:month}),{cache:'no-store'}),data=await response.json();
            if(version!==billingReportVersion||account!==sessionStorage.getItem('currentUser'))return;
            if(!response.ok||!Array.isArray(data.entries))throw Error(data.error||'Could not load receipts.');
            const total=data.entries.reduce((n,r)=>n+Math.round(Number(r.amount)*100),0)/100;
            const payments=data.cashEntries||[];
            const annualCash=payments.filter(r=>r.feeMode==='annual').reduce((n,r)=>n+Math.round(Number(r.amount)*100),0)/100;
            $('reportBillingStatus').textContent=payments.length+' payment(s) · '+rupees(total)+' allocated to this fee month (not extra cash)'+(annualCash?' · Annual payments received: '+rupees(annualCash):'');
            const rows=document.createDocumentFragment();
            for(const r of payments){
                const card=element('div',undefined,'mr-entry'),info=element('span');
                info.append(element('b',join([r.name,r.className,r.purpose])),element('small',join(['Paid '+dateLabel(r.date),r.mode,receiptLabel(r)])),
                    element('small',adjustmentLine(r)),element('small',r.feeMode==='annual'?'Received in '+feeMonthLabel(month)+': '+rupees(r.amount):'Allocated to '+feeMonthLabel(month)+': '+rupees(r.monthAllocatedAmount)));
                if(originalPaymentLine(r))info.append(element('small',originalPaymentLine(r)));
                card.append(info,element('strong',rupees(r.amount),'mr-in'));rows.append(card);
            }
            $('reportBillingRows').replaceChildren(rows);
        }catch(e){if(version===billingReportVersion)$('reportBillingStatus').textContent=e.message||'Could not load receipts.';}
    }
    $('reportBillingLoad').onclick=loadBillingReport;
    $('reportBillingMonth').onchange=loadBillingReport;
    $('reportBillingDetails').ontoggle=()=>{if($('reportBillingDetails').open){$('reportBillingMonth').value||=receiptToday().slice(0,7);loadBillingReport();}};
    window.openMoneyReport = (apiFetch, normalize) => {
        const account=sessionStorage.getItem('currentUser');
        if(account!==activeAccount){++billingReportVersion;$('reportBillingDetails').open=false;$('reportBillingRows').replaceChildren();$('reportBillingStatus').textContent='';$('reportBillingMonth').value=receiptToday().slice(0,7);activeAccount=account;advancedFiltersOpen=false;selectedWorkPeriod='';salaryViewMode='';salaryMonthChosen=false;folder=null;directory=[];registeredStaff=[];archivedFolders=[];cashbookName='Expenses';salaries=[];payroll=[];automaticSalaryPayments=[];entries=[];loaded=false;setPeriod('month');}

        if (!request) {
            request = apiFetch;
            normalizeClass = normalize;
            setPeriod('month');
            const refresh = () => {
                if (!document.hidden && loaded) load(true);
            };
            window.addEventListener('focus', refresh);
            document.addEventListener('visibilitychange', refresh);
            setInterval(refresh, 30000);
        }
        load();
    };

    // Both exports use every matching entry, including rows after "Show more".
    function exportData() {
        const school = schoolParty();
        const range = $('reportFrom').value ? $('reportFrom').value + ' to ' + $('reportTo').value : 'All dates';
        const subtitle = join([
            range,
            ...filters.slice(0, 3).map((id) => $(id).selectedOptions[0].textContent),
            $('reportSearch').value.trim(),
            folder ? caption(folder) : '',
            isPersonFolder()?'Recipient perspective':'School perspective',
        ]);
        const { received, paid, net } = totals();
        const summary = [
            ['Entries', 'You Gave (INR)', 'You Got (INR)', 'Net Balance (INR)'],
            [filtered.length, paid, received, net],
        ];
        const header = [
            'Date',
            'Time',
            'Name',
            'Class',
            'Purpose',
            'You Gave (INR)',
            'You Got (INR)',
            'Payment mode',
            'Receipt',
            'Reference',
            'Notes',
            'Source',
            'Academic year',
            'Admission ID',
            'Staff / item ID',
            'Payroll type',
            'Period',
            'Expense category',
            'From',
            'To',
            'Fee month adjustment',
        ];
        const rows = filtered.map((e) => [
            e.date,
            timeLabel(e.time),
            e.name,
            classLabel(e),
            e.purpose,
            viewDirection(e.direction) === 'out' ? Number(e.amount) : null,
            viewDirection(e.direction) === 'in' ? Number(e.amount) : null,
            e.mode,
            e.receipt,
            e.reference,
            e.notes,
            sourceLabel(e),
            e.year,
            e.admission,
            e.staffRef,
            payLabels[e.payKind],
            salaryPeriodLabel(e.period),
            expenseTransaction(e)?expenseName(e):'',
            e.source==='manual'?transferParties(e).from:'',
            e.source==='manual'?transferParties(e).to:'',
            [adjustmentLine(e),originalPaymentLine(e)].filter(Boolean).join(' · '),
        ]);
        const people = new Map();
        for (const e of filtered)
            if (e.source === 'manual') {
                if (!people.has(key(e))) people.set(key(e), []);
                people.get(key(e)).push(e);
            }
        const ledgers = [['Person / item (recipient perspective)', 'Received', 'Paid', 'Net']];
        for (const list of people.values()) {
            const t = totals(list,true);
            ledgers.push([caption(list[0]), t.received, t.paid, t.net]);
        }
        const categoryTotals=new Map();
        for(const e of filtered.filter(expenseTransaction)){
            const k=categoryKey(expenseName(e));
            if(!categoryTotals.has(k))categoryTotals.set(k,{name:expenseName(e),rows:[]});
            categoryTotals.get(k).rows.push(e);
        }
        ledgers.push([],['Expense categories (same transactions; do not sum with recipient totals)','Received','Paid','Net']);
        for(const item of categoryTotals.values()){const t=totals(item.rows,false);ledgers.push([item.name,t.received,t.paid,t.net]);}
        ledgers.push([],['Payment mode (school perspective)','Received','Paid','Net']);
        for(const mode of paymentModes){
            const t=totals(filtered.filter(e=>modeOf(e)===mode),false);
            ledgers.push([mode,t.received,t.paid,t.net]);
        }
        const periods = new Map();
        for (const e of filtered) if (e.payKind) { const month=e.period.slice(0,7); periods.set(key(e)+month,{...e,period:month}); }
        for(const e of salaries.filter(x=>x.period.length===10)){
            const month=e.period.slice(0,7);
            if((!folder||isPersonFolder()&&key(folder)===key(e))&&(!$('reportFrom').value||e.period>=$('reportFrom').value&&e.period<=$('reportTo').value))
                periods.set(key(e)+month,{...e,period:month});
        }
        if (isStaff(folder)){
            if(salaryViewMode==='date')periods.clear();
            const scope=salaryViewMode==='date'?(selectedWorkPeriod||preferredWorkDate(folder)):period.value;
            periods.set(key(folder)+scope,{...folder,period:scope});
        }
        const salary = [['Staff', 'Salary period (month or work date)', 'Salary', 'Net advances', 'Net salary paid', 'Balance', 'Salary type / work dates']];
        for (const e of [...periods.values()].sort((a,b)=>caption(a).localeCompare(caption(b))||a.period.localeCompare(b.period))) {
            const t = salarySummary(e, e.period);
            salary.push([caption(e), salaryPeriodLabel(e.period), ...t.values.slice(0, 3), t.labels[3] + ' ' + t.values[3], t.setting.type==='datewise'?t.setting.dailyRows.map(r=>r.period+' '+rupees(r.amount)).join('; ')||'Date-wise: no dates':'Monthly recurring']);
        }
        return { school, subtitle, summary, header, rows, ledgers, salary };
    }
    $('reportExcel').onclick = () => {
        if (!window.XLSX) return message('Excel is unavailable. Reload the page or use Print / Save PDF.');
        const { school, subtitle, summary, header, rows, ledgers, salary } = exportData();
        const book = XLSX.utils.book_new();
        const info = XLSX.utils.aoa_to_sheet([[school], ['Money report'], [subtitle], [], ...summary]);
        info['!cols'] = [24, 22, 22, 24].map((wch) => ({ wch }));
        const sheet = XLSX.utils.aoa_to_sheet([header, ...rows]);
        sheet['!cols'] = [14, 14, 28, 12, 24, 18, 18, 20, 20, 25, 42, 16, 16].map((wch) => ({ wch }));
        sheet['!autofilter'] = { ref: sheet['!ref'] };
        XLSX.utils.book_append_sheet(book, info, 'Summary');
        XLSX.utils.book_append_sheet(book, sheet, 'Entries');
        XLSX.utils.book_append_sheet(book, XLSX.utils.aoa_to_sheet(ledgers), 'Ledgers');
        XLSX.utils.book_append_sheet(book, XLSX.utils.aoa_to_sheet(salary), 'Salary');
        XLSX.writeFile(book, 'Money-report-' + receiptToday() + '.xlsx');
    };
    $('reportPDF').onclick = () => {
        const { school, subtitle, summary, ledgers, salary } = exportData();
        const print = window.open('', '_blank');
        if (!print) return message('Allow pop-ups to print or save the report as PDF.');
        const doc = print.document;
        doc.title = 'Money report ' + receiptToday();
        doc.head.append(
            element(
                'style',
                `
            @page { size:A4; margin:13mm; }
            body { color:#14283e; font:11px/1.45 Arial,sans-serif; }
            h1 { font-size:20px; margin:0; color:#0b54a5; }
            table { width:100%; border-collapse:collapse; margin:18px 0; table-layout:fixed; }
            th,td { border-bottom:1px solid #ccd5df; padding:7px 5px; text-align:left;
                vertical-align:top; overflow-wrap:anywhere; white-space:pre-wrap; }
            th { color:#0b54a5; border-top:1px solid #ccd5df; }
            tr { break-inside:avoid; }
            table:last-of-type th:first-child { width:16%; }
            table:last-of-type th:nth-child(2) { width:43%; }
            table:last-of-type :is(th,td):nth-child(n+3) { text-align:right; font-weight:bold; }
            .out { color:#b01c40; } .in { color:#087650; }
            button { margin-bottom:14px; padding:10px; } @media print { button { display:none; } }
        `,
            ),
        );
        const again = element('button', 'Print / Save as PDF');
        again.onclick = () => print.print();
        doc.body.append(again, element('h1', school), element('p', 'Money report · ' + subtitle));
        function table(labels) {
            const table = doc.createElement('table');
            const line = table.createTHead().insertRow();
            for (const label of labels) line.append(element('th', label));
            doc.body.append(table);
            return table.createTBody();
        }
        const totalsRow = table(summary[0]).insertRow();
        summary[1].forEach((value, index) => (totalsRow.insertCell().textContent = index ? rupees(value) : value));
        for (const section of [ledgers, salary])
            if (section.length > 1) {
                const list = table(section[0]);
                for (const row of section.slice(1)) {
                    const tr = list.insertRow();
                    for (const cell of row) tr.insertCell().textContent = cell;
                }
            }
        const body = table(['Date & time', 'Entry details', 'You Gave', 'You Got']);
        for (const e of filtered) {
            const tr = body.insertRow();
            tr.insertCell().textContent = dateLabel(e.date) + '\n' + timeLabel(e.time);
            const info = tr.insertCell();
            info.append(
                element('b', join([caption(e), classLabel(e), e.admission])),
                '\n' +
                    join([
                        e.purpose,
                        e.source==='manual'?transferLine(e):'',
                        payLabels[e.payKind],
                        salaryPeriodLabel(e.period),
                        e.mode,
                        sourceLabel(e),
                        receiptLabel(e),
                        e.reference,
                        e.year,
                        e.notes,
                    ]),
                    adjustmentLine(e)?'\n'+adjustmentLine(e):'',
                    originalPaymentLine(e)?'\n'+originalPaymentLine(e):'',
            );
            tr.append(
                element('td', viewDirection(e.direction) === 'out' ? rupees(e.amount) : '', 'out'),
                element('td', viewDirection(e.direction) === 'in' ? rupees(e.amount) : '', 'in'),
            );
        }
        print.focus();
        print.print();
    };
})();
