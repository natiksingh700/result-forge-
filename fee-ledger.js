(() => {
    'use strict';
    const months = [
        ['April', '04'],
        ['May', '05'],
        ['June', '06'],
        ['July', '07'],
        ['August', '08'],
        ['September', '09'],
        ['October', '10'],
        ['November', '11'],
        ['December', '12'],
        ['January', '01'],
        ['February', '02'],
        ['March', '03'],
    ];
    const esc = (v) =>
        String(v == null ? '' : v).replace(
            /[&<>"']/g,
            (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c],
        );
    const money = (v) => '₹' + Number(v || 0).toLocaleString('en-IN', { maximumFractionDigits: 2 });
    const day = (v) => String(v || '').slice(0, 10);
    const dateLabel = (v) => {
        const d = new Date(day(v) + 'T00:00:00');
        return isNaN(d)
            ? day(v)
            : d.toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' });
    };
    const api = async (url, opts = {}) => {
        const h = { ...(opts.headers || {}) };
        const t = sessionStorage.getItem('authToken');
        if (t) h.Authorization = 'Bearer ' + t;
        let receiptRequest=false;
        if(opts.method==='POST'&&url.split('?')[0].endsWith('/payments'))try{receiptRequest=!!JSON.parse(opts.body).requestId;}catch(_){}
        return window.rfFeeRequest(url,{...opts,headers:h},{idempotent:receiptRequest||['PUT','PATCH'].includes(opts.method)});
    };
    let root = null,
        student = null, ledgerType='school', openVersion=0, loadVersion=0,
        data = { years: [], payments: [], discounts: [] },
        year = null,
        month = null;
    const ledgerPath=()=>ledgerType==='transport'?'/api/transport-ledger/':'/api/fee-ledger/';
    const refreshRegister=(type=ledgerType)=>type==='transport'?window.refreshTransportRegister?.(true):window.refreshFeeRegisterLedgerTotals?.(true);
    const pendingWrites=new Map();
    const ledgerKey=()=>JSON.stringify([sessionStorage.currentUser,ledgerType,String(student?.id)]);
    // Do not leave the same ledger in a half-saved state or allow its draft
    // to be replaced while a receipt/discount is being committed.
    function lockLedgerWrite() {
        const key=ledgerKey();
        if(pendingWrites.has(key))return null;
        let release;
        pendingWrites.set(key,new Promise(resolve=>release=resolve));
        const controls=[...root.querySelectorAll('button,input,select')].map(el=>[el,el.disabled]);
        controls.forEach(([el])=>el.disabled=true);
        return ()=>{controls.forEach(([el,disabled])=>el.disabled=disabled);pendingWrites.delete(key);release();};
    }
    const feeLabel=()=>ledgerType==='transport'?'Transportation Fee':'Fee';
    function notifyActivity() {
        window.dispatchEvent(new Event('resultForge:activity-updated'));
    }
    function ensure() {
        if (root) return root;
        const m = document.getElementById('feeManagerView');
        if (!m) return null;
        root = document.createElement('section');
        root.id = 'feeLedgerView';
        root.className = 'hidden';
        root.style.marginTop = '18px';
        m.appendChild(root);
        return root;
    }
    async function backClass() {
        root.classList.add('hidden');
        if(ledgerType==='transport'){
            document.getElementById('transportRegisterView')?.classList.remove('hidden');
            document.getElementById('transportDetailView')?.classList.remove('hidden');
        }else document.getElementById('feeDetailView')?.classList.remove('hidden');
        year = null;
        month = null;
        await refreshRegister();
    }
    function forYear(y) {
        return data.payments.filter((p) => p.academic_year === y);
    }
    function monthEntries(y){return Array.isArray(data.monthly_receipts)?data.monthly_receipts.filter(p=>p.academic_year===y):forYear(y);}
    function total(y) {
        return forYear(y).reduce((s, p) => s + Number(p.amount || 0), 0);
    }
    async function load() {
        const version=openVersion, read=++loadVersion;
        const loaded=await api(ledgerPath() + encodeURIComponent(student.id)+'?compact=1');
        if(version!==openVersion||read!==loadVersion)return false;data=loaded;
        student.archived=!!data.archived;
        data.discounts = Array.isArray(data.discounts) ? data.discounts : [];
        return true;
    }
    // Transport aggregates are server-derived. Do not retain a stale paid/due
    // card after a committed mutation even if the refresh itself fails.
    async function refreshDerivedBalances(){
        const version=openVersion;
        delete data.monthly_receipts;
        try{if(await load())return;}catch(_){}
        if(version===openVersion)for(const y of data.years){delete y.monthly_balances;delete y.late_fee_months;delete y.late_fee;}
    }
    // Reconcile server totals without blocking the saved receipt or erasing a new draft.
    function reconcileMonth() {
        const version=openVersion;
        load().then(async updated=>{
            if(!updated||version!==openVersion)return;
            const pending=pendingWrites.get(ledgerKey());
            if(pending)await pending;
            if(version!==openVersion||root.classList.contains('hidden'))return;
            if(month)renderMonth({
                keepPayment:!!root.querySelector('#ledgerPaymentForm[data-dirty]'),
                keepDiscount:!!root.querySelector('#ledgerDiscountForm[data-dirty]')
            });
            else if(year)renderMonths();
            else renderYears();
        }).catch(()=>{});
    }
    // Opening balance belongs to the session, not to the cash received.
    function monthSummary(yearRecord,monthCode=null){
        const entries=ledgerType==='transport'?(yearRecord.monthly_balances?.months||[]):(yearRecord.late_fee_months||[]);
        const m=monthCode?entries.find(x=>x.month.slice(5)===monthCode):entries.find(x=>x.month===receiptToday().slice(0,7))||entries.find(x=>(ledgerType==='transport'?x.configured:x.installment!=null));
        const configured=ledgerType==='transport'?!!m?.configured:m?.installment!=null;
        const amount=configured?(ledgerType==='transport'?m.amount:m.installment):null;
        // A missing configured fee must not hide real cash already received.
        // Unknown balances stay unknown; only the month's actual receipts can
        // safely be displayed until an installment has been configured.
        const selectedMonth=monthCode||m?.month?.slice(5)||null;
        const actual=selectedMonth===null?null:monthEntries(yearRecord.academic_year)
            .filter(p=>(ledgerType==='transport'||p.payment_component!=='late_fee')&&
                (p.billing_month?p.billing_month.slice(5):day(p.payment_date)>window.rfCalendar.endDate(yearRecord.academic_year)?'late':day(p.payment_date).slice(5,7))===selectedMonth)
            .reduce((sum,p)=>sum+Number(p.amount||0),0);
        const paid=configured?(ledgerType==='transport'?m.paid:m.regular_paid):actual;
        const due=configured?(ledgerType==='transport'?m.due:m.regular_due):null;
        const monthName=m?.month?new Date(m.month+'-01T12:00:00Z').toLocaleDateString('en-IN',{month:'short',year:'numeric',timeZone:'UTC'}):'';
        const cell=(label,value,kind='')=>'<span class="ledger-balance-cell '+kind+'"><small>'+esc(label)+'</small><strong>'+esc(value)+'</strong></span>';
        return '<div class="ledger-balance-grid" data-ledger-balance-summary="1">'+
            cell('Session opening balance',money(yearRecord.opening_balance),'opening')+
            cell((monthCode?'Monthly fee':'Monthly fee'+(monthName?' · '+monthName:''))+(ledgerType==='school'&&Number(yearRecord.admission_fee)>0?' (incl. admission)':''),amount==null?'Not set':money(amount))+
            cell('Paid toward month',paid==null?'—':money(paid),'paid')+
            cell('Monthly balance / due',due==null?'Not set':due>0?(m.month>receiptToday().slice(0,7)?'Upcoming ':'DUE ')+money(due):money(0),due>0?'due':'')+
            '</div>';
    }
    const fullMonthLabel=m=>m?new Date(m+'-01T12:00:00Z').toLocaleDateString('en-IN',{month:'long',year:'numeric',timeZone:'UTC'}):'Not set';
    function startMonths(info){
        const months=[];if(!info?.min||!info?.max)return months;
        let m=info.min;
        for(let i=0;i<12&&m<=info.max;i++){months.push(m);const [year,month]=m.split('-').map(Number);m=(month===12?year+1:year)+'-'+String(month===12?1:month+1).padStart(2,'0');}
        return months;
    }
    function openTransportStart(y){
        const info=y.transport_start;if(!info?.canEdit)return alert(info?.reason||'Transport start cannot be changed for this session.');
        const dialog=document.createElement('dialog');dialog.className='rf-portal-dialog';dialog.id='rfTransportStartDialog';
        const header=document.createElement('h2');header.textContent='Transport Start Month';dialog.append(header);
        const description=document.createElement('p');description.textContent=student.studentName+' · '+y.academic_year+' · Current: '+fullMonthLabel(info.month);dialog.append(description);
        const form=document.createElement('form'),label=document.createElement('label'),select=document.createElement('select');select.id='rfTransportStartMonth';select.required=true;
        label.textContent='First chargeable transport month';select.append(new Option('Choose the correct month',''),...startMonths(info).map(m=>new Option(fullMonthLabel(m),m)));
        select.value=startMonths(info).includes(info.month)?info.month:'';label.append(select);form.append(label);
        const note=document.createElement('p');note.textContent='Route-managed opening balance and monthly fee will recalculate from the chosen month. Historical route transfers and original payment receipts are not changed. Months before the admission date are unavailable.';form.append(note);
        const status=document.createElement('p');status.id='rfTransportStartStatus';status.setAttribute('role','status');form.append(status);
        const actions=document.createElement('div');actions.style.cssText='display:flex;gap:10px;flex-wrap:wrap';const save=document.createElement('button'),cancel=document.createElement('button');save.type='submit';save.className='btn-primary';save.textContent='Save Transport Start Month';cancel.type='button';cancel.className='btn-secondary';cancel.textContent='Cancel';actions.append(save,cancel);form.append(actions);dialog.append(form);document.body.append(dialog);
        let busy=false;cancel.onclick=()=>{if(!busy)dialog.close();};dialog.addEventListener('cancel',e=>{if(busy)e.preventDefault();});dialog.addEventListener('close',()=>dialog.remove(),{once:true});
        form.onsubmit=async e=>{
            e.preventDefault();if(busy||!select.value)return;
            if(!confirm('Set the first transport month to '+fullMonthLabel(select.value)+' for '+student.studentName+'? Route-managed charges will recalculate; actual receipts remain unchanged.'))return;
            const version=openVersion,studentId=student.id,unlock=lockLedgerWrite();if(!unlock)return;
            busy=true;save.disabled=cancel.disabled=select.disabled=true;status.textContent='Saving…';++loadVersion;
            try{
                await api('/api/transport-ledger/'+encodeURIComponent(studentId)+'/transport-start/'+encodeURIComponent(y.academic_year),{method:'PUT',headers:{'Content-Type':'application/json'},body:JSON.stringify({effectiveMonth:select.value,expectedEventId:info.eventId,expectedMonth:info.month,confirm:true})});
                busy=false;dialog.close();notifyActivity();
                if(version===openVersion&&await load())renderYears();refreshRegister('transport');
            }catch(err){status.textContent=err.message;busy=false;save.disabled=cancel.disabled=select.disabled=false;}finally{unlock();}
        };
        dialog.showModal();
    }
    const updatesFor=y=>(data.notices||[]).filter(n=>n.session===y.slice(0,4));
    const updateCount=y=>updatesFor(y).reduce((sum,n)=>sum+n.changes,0);
    function renderYears() {
        year = null;
        month = null;
        const years = [...data.years].sort((a, b) =>
            String(b.academic_year).localeCompare(String(a.academic_year)),
        );
        let cards = years
            .map(
                (y) =>
                    '<div class="option-card fee-folder-card'+(updateCount(y.academic_year)?' fee-payment-unread':'')+'" style="text-align:left;"><button type="button" data-year="' +
                    esc(y.academic_year) +
                    '" style="display:block;width:100%;text-align:left;background:none;border:0;cursor:pointer;padding:0;color:inherit;"><div class="fee-folder-top"><span class="fee-folder-icon"><i class="ph ph-folder-open"></i></span><span class="fee-badge">' +
                    (updateCount(y.academic_year)?updateCount(y.academic_year)+' new · ':'')+'Receipts '+money(total(y.academic_year)) +
                    '</span></div><strong class="fee-folder-title">' +
                    esc(y.academic_year) +
                    '</strong><span class="fee-folder-meta">'+(ledgerType==='transport'?'Route: '+esc(y.route_name||'Not recorded')+' · Class: '+esc(y.class_section||'—')+' · Transport fee '+(y.billing_months?(()=>{const rates=[...new Set(y.billing_months.filter(m=>m.configured&&m.amount>0).map(m=>m.amount))];return rates.length===1?money(rates[0])+'/month':'Monthly plan (varies by month)';})():(y.fee_configured?'Annual contract '+money(y.annual_fee):'Not set'))+'<br>':'Class: '+esc(y.class_section||'Not recorded')+' · Regular '+(y.base_fee==null?'Not recorded':money(y.base_fee))+' · Admission '+(y.admission_fee==null?'Not recorded':money(y.admission_fee))+'<br>') +
                    forYear(y.academic_year).length +
                    ' receipt(s)</span>'+monthSummary(y)+'</button><button type="button" class="btn-secondary" data-edit-opening="' +
                    esc(y.academic_year) +
                    '" style="margin-top:10px;padding:6px 10px;font-size:12px;">Edit Opening Balance</button>'+(ledgerType==='transport'&&y.transport_start?'<p class="fee-folder-meta" style="margin:8px 0 4px;">Transport start: '+esc(fullMonthLabel(y.transport_start.month))+' · '+esc(String(y.opening_max_months??12))+' eligible months</p><button type="button" class="btn-secondary" data-transport-start="'+esc(y.academic_year)+'" '+(y.transport_start.canEdit?'':'disabled title="'+esc(y.transport_start.reason)+'"')+'>Set Transport Start Month</button>':'')+'</div>',
            )
            .join('');
        root.innerHTML =
            '<div style="display:flex;justify-content:space-between;align-items:center;gap:12px;flex-wrap:wrap;margin-bottom:16px;"><div><button class="btn-secondary" id="ledgerBackClass">← Back to '+(ledgerType==='transport'?'Route':'Class')+'</button><h2 style="margin:12px 0 4px;">' +
            esc(student.studentName) +
            ' — '+feeLabel()+' History</h2><p style="margin:0;color:var(--text-muted);">' +
            esc(student.classSection) +
            ' · Father: ' +
            esc(student.fatherName || '—') +
            '</p></div><button class="btn-primary" id="createLedgerYear"><i class="ph ph-folder-plus"></i> Add Another Academic Year</button></div><div class="stats-grid" style="margin-bottom:16px;"><div class="stat-card"><div class="stat-details"><span class="stat-label">Academic Years</span><span class="stat-value">' +
            years.length +
            '</span></div></div><div class="stat-card"><div class="stat-details"><span class="stat-label">Opening Balance</span><span class="stat-value">' +
            money(data.years.reduce((s, y) => s + Number(y.opening_balance || 0), 0)) +
            '</span></div></div><div class="stat-card"><div class="stat-details"><span class="stat-label">Receipts Recorded</span><span class="stat-value">' +
            money(data.payments.reduce((s, p) => s + Number(p.amount || 0), 0)) +
            '</span></div></div><div class="stat-card"><div class="stat-details"><span class="stat-label">Actual Fee Paid (Receipts Only)</span><span class="stat-value">' +
            money(data.payments.filter(p=>ledgerType!=='school'||p.payment_component!=='late_fee').reduce((s, p) => s + Number(p.amount || 0), 0)) +
            '</span></div></div></div><p style="font-size:12px;color:var(--text-muted);margin:-4px 0 14px;">Fee Paid is calculated only from recorded receipts. Opening Balance is kept separately and is never added to Fee Paid.</p><div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(230px,1fr));gap:14px;">' +
            (cards ||
                '<div class="option-card" style="padding:22px;color:var(--text-muted);">The current academic year is created automatically when you open fee history.</div>') +
            '</div>';
        root.querySelector('#ledgerBackClass').onclick = backClass;
        if(student.archived){
            root.querySelector('#createLedgerYear').classList.add('hidden');
            root.querySelectorAll('[data-edit-opening]').forEach(b=>b.classList.add('hidden'));
            const note=document.createElement('p');note.textContent='Archived student: original receipts remain available. Only payment-mode corrections are allowed.';root.prepend(note);
        }else root.querySelector('#createLedgerYear').onclick = createYear;
        root.querySelectorAll('[data-year]').forEach(
            (b) =>
                (b.onclick = () => {
                    year = b.dataset.year;
                    renderMonths();
                }),
        );
        root.querySelectorAll('[data-transport-start]').forEach(b=>b.onclick=()=>{const y=data.years.find(x=>x.academic_year===b.dataset.transportStart);if(y)openTransportStart(y);});
        root.querySelectorAll('[data-edit-opening]').forEach(b=>{
            b.onclick=()=>{
                const academicYear=b.dataset.editOpening, current=data.years.find(y=>y.academic_year===academicYear);
                const version=openVersion,type=ledgerType,record=student;
                window.rfEditOpeningBalance(record,type,academicYear,current?.opening_balance||0,async saved=>{
                    if(version===openVersion&&student?.id===record.id){
                        const existing=data.years.find(y=>y.academic_year.slice(0,4)===saved.academic_year.slice(0,4));
                        if(existing)Object.assign(existing,saved,{opening_balance_automatic:false});else data.years.push(saved);
                        if(type==='transport')await refreshDerivedBalances();
                        if(version!==openVersion)return;
                        renderYears();
                        const note=document.createElement('p');note.setAttribute('role','status');note.className='staffNotice';note.textContent='Opening balance saved for '+saved.academic_year+' · '+money(saved.opening_balance);root.prepend(note);
                    }
                },current?.opening_month_count,current);
            };
        });
    }
    // Reusable, explicit save form, avoiding unreliable chained browser prompts.
    window.rfEditOpeningBalance=(record,type,academicYear,balance,onSaved,defaultMonths,yearRecord)=>{
        if(!record?.id||record.archived)return;
        const prior=document.getElementById('rfOpeningBalanceDialog');
        if(prior?.open)return;
        prior?.remove();
        const dialog=document.createElement('dialog');dialog.id='rfOpeningBalanceDialog';dialog.className='rf-portal-dialog';
        const header=document.createElement('header'),title=document.createElement('h2');title.textContent='Edit Opening Balance';header.append(title);dialog.append(header);
        const description=document.createElement('p');description.textContent=String(record.studentName||'Student')+' · '+academicYear;dialog.append(description);
        const form=document.createElement('form');form.id='rfOpeningBalanceForm';
        const label=document.createElement('label');label.textContent='Opening balance (₹)';
        const input=document.createElement('input');input.id='rfOpeningBalanceInput';input.inputMode='decimal';input.required=true;input.autocomplete='off';input.value=String(Number(balance||0));label.append(input);form.append(label);
        const count=document.createElement('select');count.id='rfOpeningBalanceMonths';
        if(type==='transport'){
            const monthsLabel=document.createElement('label');monthsLabel.textContent='Chargeable months';
            const maximum=Math.max(0,Math.min(12,Number(yearRecord?.opening_max_months??12)));
            for(let i=1;i<=maximum;i++)count.append(new Option(i+' month'+(i===1?'':'s'),String(i)));
            count.value=maximum?String(Math.max(1,Math.min(maximum,Number(defaultMonths)||maximum))):'';
            if(!maximum)count.disabled=true;
            const allowed=document.createElement('small');allowed.textContent=maximum+' eligible month(s) left in this session · Transport start: '+fullMonthLabel(yearRecord?.transport_start?.month);monthsLabel.append(allowed);
            if(yearRecord?.transport_start?.canEdit){const change=document.createElement('button');change.type='button';change.className='btn-secondary';change.textContent='Change Transport Start Month';change.onclick=()=>{dialog.close();openTransportStart(yearRecord);};form.append(change);}
            monthsLabel.append(count);form.append(monthsLabel);
        }
        const note=document.createElement('p');
        const preview=()=>{note.textContent=type==='transport'?(!Number(count.value)?'No chargeable months. Correct the transport start month first.':'Equal monthly fee: '+money(Math.floor(Number(input.value.replace(/,/g,''))*100/Number(count.value))/100)+' · Last month adjusts rounding. Saving replaces individual monthly charges for this session; receipts and discounts are unchanged.'):'Separate from Fee Paid. Saving does not add, delete or change any payment receipts.';};
        input.addEventListener('input',preview);count.addEventListener('change',preview);preview();form.append(note);
        const status=document.createElement('p');status.id='rfOpeningBalanceStatus';status.setAttribute('role','status');form.append(status);
        const actions=document.createElement('div');actions.style.cssText='display:flex;gap:10px;flex-wrap:wrap';
        const save=document.createElement('button');save.type='submit';save.className='btn-primary';save.textContent='Save Opening Balance';
        const cancel=document.createElement('button');cancel.type='button';cancel.className='btn-secondary';cancel.textContent='Cancel';actions.append(save,cancel);form.append(actions);dialog.append(form);document.body.append(dialog);
        let busy=false;cancel.onclick=()=>{if(!busy)dialog.close();};dialog.addEventListener('cancel',e=>{if(busy)e.preventDefault();});dialog.addEventListener('close',()=>dialog.remove(),{once:true});
        form.onsubmit=async e=>{
            e.preventDefault();if(busy)return;
            if(type==='transport'&&!Number(count.value)){status.textContent='Choose a valid transport start month first.';return;}
            const raw=input.value.trim().replace(/,/g,'');
            const amount=Number(raw);
            if(!/^\d{1,10}(\.\d{1,2})?$/.test(raw)||!Number.isFinite(amount)||amount>100000000){status.textContent='Enter a valid non-negative amount, up to two decimal places.';return;}
            busy=true;save.disabled=cancel.disabled=input.disabled=true;status.textContent='Saving…';
            try{
                const url=(type==='transport'?'/api/transport-ledger/':'/api/fee-ledger/')+encodeURIComponent(record.id)+'/years/'+encodeURIComponent(academicYear);
                const result=await api(url,{method:'PATCH',headers:{'Content-Type':'application/json'},body:JSON.stringify({openingBalance:amount,...(type==='transport'?{chargeableMonths:Number(count.value)}:{})})});
                busy=false;dialog.close();await onSaved?.(result.year);notifyActivity();
                Promise.resolve(refreshRegister(type)).catch(()=>{});
            }catch(error){status.textContent=error.message;busy=false;save.disabled=cancel.disabled=input.disabled=false;}
        };
        dialog.showModal();input.focus();input.select();
    };
    async function createYear() {
        const today = receiptToday(),
            start = window.rfCalendar.startYear(today),
            def = start + '-' + String(start + 1).slice(-2);
        const y = prompt('Academic year (example: 2026-27):', def);
        if (!y) return;
        if (!/^\d{4}\s*[-–/]\s*\d{2,4}$/.test(y.trim()))
            return alert('Enter a valid academic year, e.g. 2026-27.');
        let opening = 0;
        if (!data.years.length) {
            const v = prompt(
                'Initial session fee before discounts and payments (₹). New receipts will be recorded separately. Enter 0 if there is no verified opening balance:',
                '0',
            );
            if (v === null) return;
            opening = Number(v.replace(/,/g, ''));
            if (!Number.isFinite(opening) || opening < 0 || opening > 100000000)
                return alert('Invalid opening balance.');
        }
        let chargeableMonths;
        if(ledgerType==='transport'&&opening>0){
            const v=prompt('How many chargeable months should the opening balance be divided into? (1–12)','12');
            if(v===null)return;chargeableMonths=Number(v);
            if(!Number.isInteger(chargeableMonths)||chargeableMonths<1||chargeableMonths>12)return alert('Choose 1–12 chargeable months.');
        }
        try {
            await api(ledgerPath() + encodeURIComponent(student.id) + '/years', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ academicYear: y.trim(), openingBalance: opening,...(chargeableMonths?{chargeableMonths}:{}) }),
            });
            await load();
            renderYears();
            await refreshRegister();
        } catch (e) {
            alert(e.message);
        }
    }
    const receiptToday = () => new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Kolkata',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date());
    const sessionEnd = () => window.rfCalendar.endDate(year);
    const lateStart = () => window.rfCalendar.startDate(Number(year.slice(0,4))+1);
    const receiptMonth = (p) => p.billing_month?p.billing_month.slice(5):day(p.payment_date)>sessionEnd()?'late':day(p.payment_date).slice(5,7);
    function renderMonths() {
        const y = data.years.find((x) => x.academic_year === year);
        if (!y) return renderYears();
        const seenKey =
            (ledgerType==='transport'?'resultForgeTransportMonthSeen_':'resultForgeFeeMonthSeen_') +
            (sessionStorage.getItem('currentUser') || 'default') +
            '_' +
            String(student.id);
        let seenMonths = {};
        try {
            seenMonths = JSON.parse(localStorage.getItem(seenKey) || '{}') || {};
        } catch (_) {}
        const monthSignatures = {};
        const folders = window.rfCalendar.months(year).map(m=>months.find(x=>x[1]===m.slice(5)));
        if(receiptToday()>=lateStart()||monthEntries(year).some(p=>receiptMonth(p)==='late'))folders.push(['Late Receipts','late']);
        const cards = folders
            .map((m) => {
                const ps = monthEntries(year).filter((p) => receiptMonth(p) === m[1]);
                const billed=ledgerType==='transport'?y.monthly_balances?.months?.find(x=>x.month.slice(5,7)===m[1]):null;
                const lateCharge=ledgerType==='school'?y.late_fee_months?.find(x=>x.month.slice(5,7)===m[1]):null;
                const chargeMarkup=billed&&billed.configured?'<span class="fee-folder-meta">Billed route: '+esc(billed.serviceDisabled?'Transport off':(billed.route||y.route_name||'Unassigned route'))+'</span>':lateCharge?.configured?'<span class="fee-folder-meta">Late fee: '+money(lateCharge.late_fee)+' · Late due: '+money(lateCharge.late_due)+'</span>':'';

                const signature = ps
                    .map((p) => String(p.id))
                    .sort()
                    .join('|');
                const unread = Array.isArray(data.notices)?updatesFor(year).find(n=>n.month===m[1])?.changes:(!!signature && seenMonths[year + '_' + m[1]] !== signature?1:0);
                monthSignatures[m[1]] = signature;
                return (
                    '<button type="button" class="option-card fee-folder-card ledger-month-card' +
                    (unread ? ' fee-payment-unread' : '') +
                    '" data-month="' +
                    m[1] +
                    '" style="text-align:left;cursor:pointer;"><div class="fee-folder-top"><span class="fee-folder-icon"><i class="ph ph-folder"></i></span><strong class="fee-folder-title">' +
                    m[0] +
                    '</strong></div>' +
                    (unread ? '<span class="fee-payment-new-badge">'+unread+' NEW</span>' : '') +
                    '<span class="fee-folder-meta">' +
                    ps.length +
                    ' payment(s)</span>'+(m[1]==='late'?'<span class="fee-folder-meta">Session opening balance: '+money(y.opening_balance)+'</span>':monthSummary(y,m[1])+chargeMarkup)+'</button>'
                );
            })
            .join('');
        root.innerHTML =
            '<div style="margin-bottom:16px;"><button class="btn-secondary" id="ledgerBackYears">← Academic Years</button><h2 style="margin:12px 0 4px;">' +
            esc(student.studentName) +
            ' · ' +
            esc(year) +
            '</h2><p style="margin:0;color:var(--text-muted);">'+(ledgerType==='transport'?'Route: '+esc(y.route_name||'Not recorded')+' · Class: '+esc(y.class_section||'—')+' · '+(y.billing_months?'Monthly transport plan':y.fee_configured?'Annual contract '+money(y.annual_fee):'Fee not set')+' · ':'Class: '+esc(y.class_section||'Not recorded')+' · Regular fee: '+(y.base_fee==null?'Not recorded':money(y.base_fee))+' · Admission fee: '+(y.admission_fee==null?'Not recorded':money(y.admission_fee))+' · ')+'Opening balance: ' +
            money(y.opening_balance) +(ledgerType==='school'&&y.late_fee_rules?.length?' · Late fee: '+money(y.late_fee)+' · Total yearly charge: '+money(Number(y.base_fee||0)+Number(y.admission_fee||0)+Number(y.late_fee||0)):'')+
            ' · Payments: ' +
            money(total(year)) +
            '</p></div>'+transportBillingHistory(y)+'<div class="ledger-month-grid">' +
            cards +
            '</div>';
        root.querySelector('#ledgerBackYears').onclick = renderYears;
        root.querySelectorAll('[data-month]').forEach(
            (b) =>
                (b.onclick = () => {
                    month = b.dataset.month;
                    const notice=updatesFor(year).find(n=>n.month===month),type=ledgerType;
                    if(notice)api(ledgerPath()+encodeURIComponent(student.id)+'/seen',{method:'PUT',headers:{'Content-Type':'application/json'},body:JSON.stringify({version:notice.version})}).then(()=>{
                        if(data.notices?.includes(notice))data.notices=data.notices.filter(n=>n!==notice);
                        refreshRegister(type);
                    }).catch(()=>{});
                    const key = year + '_' + month;
                    seenMonths[key] = monthSignatures[month] || '';
                    try {
                        localStorage.setItem(seenKey, JSON.stringify(seenMonths));
                    } catch (_) {}
                    renderMonth();
                }),
        );
    }
    function transportBillingHistory(y){
        if(ledgerType!=='transport'||!y?.route_changes?.length)return '';
        const label=r=>r?.enabled===false?'No transport charge':r?.rate?money(r.rate.rate)+' '+(r.rate.basis==='monthly'?'per month':'annual'):'Rate not set';
        const changes=y.route_changes.map(e=>{
            const when=new Date(e.changed_at).toLocaleString('en-IN',{timeZone:'Asia/Kolkata',day:'numeric',month:'short',year:'numeric',hour:'2-digit',minute:'2-digit'});
            const effective=new Date(e.effective_month+'-01T00:00:00+05:30').toLocaleDateString('en-IN',{month:'long',year:'numeric',timeZone:'Asia/Kolkata'});
            return '<li>'+esc(e.from_state.enabled===false?'Transport off':(e.from_state.name||'Unassigned'))+' ('+esc(label(e.from_state))+') → '+esc(e.to_state.enabled===false?'Transport off':(e.to_state.name||'Unassigned'))+' ('+esc(label(e.to_state))+') · Changed '+esc(when)+' · Billing: '+esc(effective)+'</li>';
        }).join('');
        return '<div class="option-card" style="padding:14px;margin-bottom:14px"><h3>Transport route change history</h3><p style="color:var(--text-muted)">'+(y.billing_months?'First-day service changes use the new monthly fee immediately; mid-month changes start the next month. Disabled months have no transport charge. Month cards show the billed route and fee. Actual receipts stay on their original route.':'Annual or mixed-rate contract: session fee uses the configured annual arrangement. Actual receipts stay on their original route.')+'</p><ul style="padding-left:20px;margin:8px 0">'+changes+'</ul></div>';
    }
    function renderMonth({keepPayment=false,keepDiscount=false}={}) {
        // A different transaction may refresh this month while the cashier
        // is typing another payment. Retain the actual form nodes (including
        // the chosen file, which must not be copied into local storage).
        const previousPayment=keepPayment?root.querySelector('#ledgerPaymentForm'):null;
        const previousDiscount=keepDiscount?root.querySelector('#ledgerDiscountForm'):null;
        const late=month==='late';
        const billed=ledgerType==='transport'&&!late?data.years.find(y=>y.academic_year===year)?.monthly_balances?.months?.find(m=>m.month.slice(5,7)===month):null;
        const lateCharge=ledgerType==='school'&&!late?data.years.find(y=>y.academic_year===year)?.late_fee_months?.find(m=>m.month.slice(5,7)===month):null;
        const ledgerYear=data.years.find(y=>y.academic_year===year),lateDue=Number(ledgerYear?.late_fee_due||0);
        const paymentComponent=ledgerType==='school'&&ledgerYear?.late_fee_rules?.length?'<div class="form-group"><label>Payment type</label><select name="paymentComponent"><option value="regular"'+(lateDue?'':' selected')+'>Regular Fee</option><option value="late_fee"'+(lateDue?' selected':'')+'>Late Fee</option></select><small>'+(lateDue?'Late fee due '+money(lateDue)+' must be paid first.':'No pending late fee.')+'</small></div>':'';
        const approved=data.discounts.find(x=>x.academic_year===year&&x.month===month);
        const balanceMarkup=billed?'<div class="stats-grid"><div class="stat-card"><div class="stat-details"><span class="stat-label">Monthly transport fee</span><strong class="stat-value">'+(billed.configured?money(billed.amount):'Not set')+'</strong></div></div><div class="stat-card"><div class="stat-details"><span class="stat-label">Paid toward month</span><strong class="stat-value">'+money(billed.paid)+'</strong></div></div><div class="stat-card"><div class="stat-details"><span class="stat-label">Monthly due</span><strong class="stat-value">'+(billed.due==null?'Not set':billed.month>receiptToday().slice(0,7)?money(billed.due)+' upcoming':billed.due>0?'<span class="rf-fee-due-pulse">DUE '+money(billed.due)+'</span>':money(0))+'</strong></div></div></div>':lateCharge?'<div class="stats-grid"><div class="stat-card"><div class="stat-details"><span class="stat-label">Monthly regular fee</span><strong class="stat-value">'+money(lateCharge.installment)+'</strong><small>Discount '+money(lateCharge.discount)+(lateCharge.recorded_discount!=null&&lateCharge.recorded_discount!==lateCharge.discount?' applied · '+money(lateCharge.recorded_discount)+' recorded':'')+'</small></div></div><div class="stat-card"><div class="stat-details"><span class="stat-label">Regular paid toward month</span><strong class="stat-value">'+money(lateCharge.regular_paid)+'</strong></div></div><div class="stat-card"><div class="stat-details"><span class="stat-label">Monthly regular due</span><strong class="stat-value">'+(lateCharge.month>receiptToday().slice(0,7)?money(lateCharge.regular_due)+' upcoming':lateCharge.regular_due>0?'<span class="rf-fee-due-pulse">DUE '+money(lateCharge.regular_due)+'</span>':money(0))+'</strong></div></div>'+(lateCharge.configured?'<div class="stat-card"><div class="stat-details"><span class="stat-label">Late fee added</span><strong class="stat-value">'+money(lateCharge.late_fee)+'</strong><small>Paid '+money(lateCharge.late_paid)+' · Due '+money(lateCharge.late_due)+' · Deadline '+esc(lateCharge.due_date)+'</small></div></div>':'')+'</div>':'';
        const m = late?['Late Receipts','late']:months.find((x) => x[1] === month),
            entries = monthEntries(year)
                .filter((p) => receiptMonth(p) === month)
                .sort((a, b) =>
                    (day(a.payment_date) + a.payment_time).localeCompare(day(b.payment_date) + b.payment_time),
                );
        const rows = entries
            .map(
                (p) =>
                    '<tr><td>' +
                    dateLabel(p.payment_date) +
                    '<div style="font-size:12px;color:var(--text-muted);">' +
                    esc(p.payment_time) +
                    '</div></td><td><strong>' +
                    money(p.amount) +
                    '</strong>'+(p.allocation_view?'<small style="display:block">Part of '+money(p.original_amount)+' receipt · '+esc(p.allocation_breakdown.map(a=>a.month+': '+money(a.amount)).join(' · '))+(p.unallocated_credit?' · Unallocated credit '+money(p.unallocated_credit):'')+'</small>':'')+(p.payment_component==='late_fee'?'<small style="display:block;font-weight:800;color:var(--text-muted)">Late Fee</small>':'')+'</td><td><select class="fee-payment-mode-select" data-payment-mode-id="' +
                    p.id +
                    '" aria-label="Payment mode for ' +
                    esc(student.studentName) +
                    '" style="min-width:125px;"><option value="Cash"' +
                    (p.payment_mode === 'Cash' ? ' selected' : '') +
                    '>Cash</option><option value="UPI"' +
                    (p.payment_mode === 'UPI' ? ' selected' : '') +
                    '>UPI</option>'+['PhonePe','Google Pay','Paytm'].map(mode=>'<option'+(p.payment_mode===mode?' selected':'')+'>'+mode+'</option>').join('')+'<option value="Bank Transfer"' +
                    (p.payment_mode === 'Bank Transfer' ? ' selected' : '') +
                    '>Bank Transfer</option><option value="Cheque"' +
                    (p.payment_mode === 'Cheque' ? ' selected' : '') +
                    '>Cheque</option><option value="Card"' +
                    (p.payment_mode === 'Card' ? ' selected' : '') +
                    '>Card</option><option value="Other"' +
                    (p.payment_mode === 'Other' ? ' selected' : '') +
                    '>Other</option></select></td><td>' +
                    esc(p.transaction_id || '—') +
                    '<div style="font-size:12px;color:var(--text-muted);">' +
                    esc(p.remarks || '') +
                    '</div>'+(ledgerType==='transport'?'<div style="font-size:12px;color:var(--text-muted);">Receipt route: '+esc(p.student_snapshot?.route||'Not recorded')+'</div>':'')+'</td><td><button class="btn-secondary" data-receipt="' +
                    p.id +
                    '">Receipt</button></td><td>' +
                    ((p.hasVoucher||p.voucher_data)
                        ? '<button class="btn-secondary" data-voucher="' + p.id + '">View</button>'
                        : '—') +
                    (student.archived?'':'<button type="button" class="btn-secondary" data-attach="'+p.id+'">'+(p.hasVoucher||p.voucher_data?'Replace':'Attach')+'</button>'+(p.hasVoucher||p.voucher_data?'<button class="btn-secondary" data-remove-file="'+p.id+'">Remove</button>':''))+
                    '</td><td>'+(student.archived?'':'<button type="button" class="btn-secondary" data-correct="'+p.id+'">Edit amount</button>')+'<button type="button" class="btn-secondary" data-delete-payment="' +
                    p.id +
                    '" style="color:#dc2626;border-color:#fecaca;">'+(p.allocation_view?'Cancel original':'Cancel')+'</button><button type="button" class="btn-secondary" data-refund="'+p.id+'">Refund</button></td></tr>',
            )
            .join('');
        root.innerHTML =
            '<div style="margin-bottom:16px;"><button class="btn-secondary" id="ledgerBackMonths">← ' +
            esc(year) +
            ' Months</button><h2 style="margin:12px 0 4px;">' +
            esc(student.studentName) +
            ' · ' +
            m[0] +
            ' ' +
            esc(year) +
            '</h2><p style="margin:0;color:var(--text-muted);">' +
            entries.length +
            ' payment(s) · Total ' +
            money(entries.reduce((s, p) => s + Number(p.amount || 0), 0)) +(ledgerType==='school'&&ledgerYear?.late_fee_rules?.length?' · Regular receipts '+money(entries.filter(p=>p.payment_component!=='late_fee').reduce((s,p)=>s+Number(p.amount),0))+' · Late fee receipts '+money(entries.filter(p=>p.payment_component==='late_fee').reduce((s,p)=>s+Number(p.amount),0)):'')+
            '</p></div><div class="ledger-opening-banner">Session opening balance: <strong>'+money(ledgerYear?.opening_balance)+'</strong> · Separate from monthly fee and receipts</div>'+balanceMarkup+(late?'<p>Record money received after '+esc(sessionEnd())+' for this older academic session. The actual receipt date is used in View Report and Loss &amp; Profit.</p>':'<div class="option-card" style="padding:16px;margin-bottom:16px;"><h3>Monthly Discount</h3><form id="ledgerDiscountForm" style="display:flex;align-items:end;gap:12px;flex-wrap:wrap;"><div class="form-group" style="flex:1;min-width:180px;margin:0;"><label>Discount for ' +
            m[0] +
            ' (₹)</label><input type="number" name="discount" min="0" max="100000000" step="0.01" value="' +
            esc((data.discounts.find((x) => x.academic_year === year && x.month === month) || {}).amount || 0) +
            '" style="width:100%;"></div><div class="form-group"><label>Category</label><input required maxlength="80" name="category" value="'+esc(approved?.approval?.category||'General')+'"></div><div class="form-group"><label>Reason for discount or removal</label><input required name="reason" maxlength="300" placeholder="Enter reason"><small>'+esc(approved?.approval?approved.approval.reason+' · '+approved.approval.approvedBy+' · '+new Date(approved.updated_at).toLocaleString('en-IN',{timeZone:'Asia/Kolkata'})+' IST':'')+'</small></div><button class="btn-primary" type="submit">Save Monthly Discount</button></form></div>')+'<div class="option-card" style="padding:16px;margin-bottom:16px;"><h3>Add '+feeLabel()+' Payment</h3><form id="ledgerPaymentForm"><div class="form-row"><div class="form-group"><label>Payment Date</label><input required type="date" name="paymentDate" value="' +
            (late||receiptToday().slice(0,7)===monthStart().slice(0,7)||!late&&monthStart()>receiptToday()
                ? receiptToday()
                : monthStart()) +
            '"></div><div class="form-group"><label>Payment Time</label><input required type="time" name="paymentTime" value="' +
            window.rfReceiptClock().time +
            '"></div>'+paymentComponent+'<div class="form-group"><label>Amount (₹)</label><input required min="0.01" step="0.01" type="number" name="amount" placeholder="Enter amount"></div>'+(ledgerType==='school'&&!late&&student.usesTransport?'<div class="form-group"><label>Transport included in amount (₹)</label><input type="number" name="transportAmount" min="0" step="0.01" value="0"><small>Leave zero for school only. A split issues two linked receipts.</small></div>':'')+'<div class="form-group"><label>Payment Mode</label><select name="paymentMode" required><option>Cash</option><option>UPI</option><option>PhonePe</option><option>Google Pay</option><option>Paytm</option><option>Bank Transfer</option><option>Cheque</option><option>Card</option><option>Other</option></select></div><div class="form-group"><label>Transaction ID / UTR</label><input name="transactionId" maxlength="120"></div><div class="form-group"><label>Remarks</label><input name="remarks" maxlength="500"></div><div class="form-group" style="flex:1 1 100%;"><label>Screenshot / Voucher (PNG, JPG, WEBP or PDF; max 9 MB)</label><input type="file" name="voucher" accept="image/png,image/jpeg,image/webp,application/pdf"></div></div><button class="btn-primary" type="submit">Save Payment & Generate Receipt</button></form></div><div class="option-card" style="padding:16px;"><h3>Payment History — ' +
            m[0] +
            '</h3>' +
            (entries.length
                ? '<div style="overflow-x:auto;"><table class="fee-table"><thead><tr><th>Date & Time</th><th>Amount</th><th>Mode</th><th>Transaction / Remarks</th><th>Receipt</th><th>Voucher</th><th>Action</th></tr></thead><tbody>' +
                  rows +
                  '</tbody></table></div>'
                : '<p style="color:var(--text-muted);">No payments recorded in this folder.</p>') +
            '</div>';
        root.querySelector('#ledgerBackMonths').onclick = renderMonths;

        if(student.archived){
            root.querySelector('#ledgerPaymentForm').closest('.option-card').classList.add('hidden');
            root.querySelectorAll('#ledgerDiscountForm input, #ledgerDiscountForm button').forEach(el=>el.disabled=true);
            root.querySelectorAll('[data-delete-payment]').forEach(el=>el.disabled=true);
            const note=document.createElement('p');note.textContent='Archived student · Receipt mode correction only';root.prepend(note);
        }else root.querySelector('#ledgerPaymentForm').onsubmit = savePayment;
        // Actual receipts may never be future-dated, even for future month folders.
        const receiptDate = root.querySelector('#ledgerPaymentForm [name=paymentDate]');
        if (receiptDate) {
            receiptDate.max = receiptToday();
            receiptDate.min = late?lateStart():window.rfCalendar.startDate(year);
            const receiptTime=root.querySelector('#ledgerPaymentForm [name=paymentTime]');
            const sync=()=>window.rfReceiptTimeLimit(receiptDate,receiptTime);
            receiptDate.addEventListener('change',sync);
            for(const event of ['focus','input','change'])receiptTime.addEventListener(event,sync);
            sync();
        }
        if(!late)root.querySelector('#ledgerDiscountForm').onsubmit = async (e) => {
            e.preventDefault();
            if(student.archived)return;
            const values=new FormData(e.currentTarget),amount=Number(values.get('discount'));
            if (!Number.isFinite(amount) || amount < 0 || amount > 100000000)
                return alert('Enter a valid non-negative discount.');
            const form=e.currentTarget,button=form.querySelector('button[type=submit]');
            if(form.dataset.busy)return;
            const version=openVersion,type=ledgerType,unlock=lockLedgerWrite();
            if(!unlock)return;
            form.dataset.busy='1';button.textContent='Saving…';++loadVersion;
            try {
                const result = await api(
                    ledgerPath() +
                        encodeURIComponent(student.id) +
                        '/discounts/' +
                        encodeURIComponent(year) +
                        '/' +
                        month,
                    {
                        method: 'PUT',
                        headers: { 'Content-Type': 'application/json' },
                        body: JSON.stringify({amount,reason:values.get('reason'),category:values.get('category')}),
                    },
                );
                if(version===openVersion&&root.contains(form)){
                    const oldYear=year;year=result.discount.academic_year;
                    const existing=data.years.find(y=>y.academic_year===oldYear);
                    if(existing)existing.academic_year=year;
                    data.discounts=data.discounts.filter(x=>!(x.academic_year===year&&x.month===result.discount.month));
                    data.discounts.push(result.discount);
                    await refreshDerivedBalances();
                    if(version===openVersion)renderMonth({keepPayment:true});if(type!=='transport'&&!data.years.some(y=>y.late_fee_months?.length))reconcileMonth();
                }
                notifyActivity();
                refreshRegister(type);
                alert('Monthly discount saved successfully.');
            } catch (err) {
                alert(err.message || 'Unable to save monthly discount.');
            } finally {delete form.dataset.busy;button.textContent='Save Monthly Discount';unlock();}
        };
        root.querySelectorAll('[data-receipt]').forEach(
            (b) =>
                (b.onclick = () => {
                    const p = entries.find((x) => String(x.id) === b.dataset.receipt);
                    if (p) printReceipt(p);
                }),
        );
        root.querySelectorAll('[data-voucher]').forEach(b => b.onclick=async()=>{
            const p=entries.find(x=>String(x.id)===b.dataset.voucher);
            if(!p)return;
            const w=window.open();
            if(!w)return alert('Allow pop-ups to view the voucher.');
            w.document.body.textContent='Loading voucher…';
            try {
                const voucher=p.voucher_data||(await api(ledgerPath()+encodeURIComponent(student.id)+'/payments/'+encodeURIComponent(p.id)+'/voucher')).voucher;
                if(!voucher)throw Error('Voucher not found.');
                if(w.closed)return;
                const f=w.document.createElement('iframe');
                f.src=voucher;f.style.cssText='border:0;width:100%;height:100vh';
                const link=w.document.createElement('a');link.textContent='Download voucher';link.download='Voucher-'+p.id+'.'+voucher.split(';')[0].split('/')[1];link.href=voucher;
                w.document.body.replaceChildren(link,f);
            }catch(e){if(!w.closed)w.document.body.textContent=e.message;}
        });
        const updateDetails=async(id,body)=>{
            const version=openVersion,type=ledgerType,unlock=lockLedgerWrite();if(!unlock)return;
            try{
                await api(ledgerPath()+encodeURIComponent(student.id)+'/payments/'+id+'/details',{method:'PATCH',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)});
                notifyActivity();void refreshRegister(type);
                if(version===openVersion&&await load())renderMonth({keepPayment:true,keepDiscount:true});
            }catch(e){alert(e.message);}finally{unlock();}
        };
        root.querySelectorAll('[data-attach]').forEach(b=>b.onclick=()=>{
            const input=document.createElement('input'),version=openVersion;input.type='file';input.accept='image/jpeg,image/png,image/webp,application/pdf';
            input.onchange=()=>{
                const file=input.files[0];if(!file)return;if(file.size>9*1024*1024)return alert('Choose a file up to 9 MB.');
                const reader=new FileReader();reader.onload=()=>{if(version===openVersion)updateDetails(b.dataset.attach,{voucher:reader.result});};reader.readAsDataURL(file);
            };input.click();
        });
        root.querySelectorAll('[data-remove-file]').forEach(b=>b.onclick=()=>{if(confirm('Remove the voucher from this payment?'))updateDetails(b.dataset.removeFile,{voucher:null});});
        root.querySelectorAll('[data-correct]').forEach(b=>b.onclick=()=>{
            const p=data.payments.find(r=>String(r.id)===b.dataset.correct);if(!p)return;
            const amount=prompt('Correct the full original receipt amount (₹)',p.amount);if(!amount)return;
            const reason=prompt('Why is this amount changing?')?.trim();if(reason)updateDetails(p.id,{amount,previous:p.amount,reason});
        });
        root.querySelectorAll('[data-refund]').forEach(b=>{b.disabled=!!student.archived;b.onclick=()=>deletePayment(b.dataset.refund,'REFUNDED');});
        root.querySelectorAll('[data-delete-payment]').forEach(
            (b) => (b.onclick = () => deletePayment(b.dataset.deletePayment)),
        );
        root.querySelectorAll('[data-payment-mode-id]').forEach((el) =>
            el.addEventListener('change', () => updatePaymentMode(el.dataset.paymentModeId, el.value, el)),
        );
        if(!student.archived){
            if(previousPayment){
                const fresh=root.querySelector('#ledgerPaymentForm'),oldType=previousPayment.querySelector('[name=paymentComponent]'),newType=fresh?.querySelector('[name=paymentComponent]');
                if(oldType&&newType){
                    if(oldType.value==='late_fee'&&!lateDue)oldType.value='regular';
                    const note=oldType.closest('.form-group')?.querySelector('small'),freshNote=newType.closest('.form-group')?.querySelector('small');
                    if(note&&freshNote)note.textContent=freshNote.textContent;
                }
                fresh?.replaceWith(previousPayment);
            }
            if(previousDiscount)root.querySelector('#ledgerDiscountForm')?.replaceWith(previousDiscount);
        }
        for(const form of root.querySelectorAll('#ledgerPaymentForm,#ledgerDiscountForm')){
            if(form.dataset.trackDraft)continue;
            form.dataset.trackDraft='1';
            const dirty=()=>form.dataset.dirty='1';
            form.addEventListener('input',dirty);form.addEventListener('change',dirty);
        }
    }
    async function updatePaymentMode(paymentId, mode, control) {
        const payment = data.payments.find((p) => String(p.id) === String(paymentId));
        if (!payment || !['Cash','UPI','PhonePe','Google Pay','Paytm', 'Bank Transfer', 'Cheque', 'Card', 'Other'].includes(mode)) return;
        const previous = payment.payment_mode;
        if (previous === mode) return;
        const version=openVersion,unlock=lockLedgerWrite();
        if(!unlock){control.value=previous;return;}
        ++loadVersion;
        try {
            const result = await api(
                ledgerPath() +
                    encodeURIComponent(student.id) +
                    '/payments/' +
                    encodeURIComponent(paymentId) +
                    '/mode',
                {
                    method: 'PUT',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ paymentMode: mode }),
                },
            );
            if(version===openVersion){
                payment.payment_mode = result.payment.payment_mode;
                for(const r of data.monthly_receipts||[])if(String(r.id)===String(paymentId))r.payment_mode=payment.payment_mode;
                control.value=payment.payment_mode;
            }
            // A mode correction doesn't change amounts; keep the current draft.
            notifyActivity();
            alert('Payment mode updated successfully.');
        } catch (err) {
            control.value = previous;
            alert(err.message || 'Unable to update payment mode.');
        } finally {unlock();}
    }
    async function deletePayment(paymentId,state='CANCELLED') {
        if(student.archived)return;
        const payment = data.payments.find((p) => String(p.id) === String(paymentId));
        if (!payment) return;
        const label = money(payment.original_amount??payment.amount) + ' on ' + dateLabel(payment.payment_date);
        const action=state==='REFUNDED'?'Record a full refund for':'Cancel';
        const reason=prompt(action+' '+label+'? Enter a reason. The original receipt and voucher will be archived.')?.trim();
        if(!reason||!confirm(action+' the entire receipt of '+label+'? This will reduce collections.'))return;
        const version=openVersion,type=ledgerType,unlock=lockLedgerWrite();
        if(!unlock)return;
        ++loadVersion;
        try {
            await api(
                ledgerPath() + encodeURIComponent(student.id) + '/payments/' + encodeURIComponent(paymentId),
                { method:'DELETE',headers:{'Content-Type':'application/json'},body:JSON.stringify({reason,state}) },
            );
            if(version===openVersion){
                data.payments = data.payments.filter((p) => String(p.id) !== String(paymentId));
                await refreshDerivedBalances();
                if(version===openVersion)renderMonth({keepPayment:true,keepDiscount:true});
            }
            notifyActivity();
            refreshRegister(type);
            alert(state==='REFUNDED'?'Refund recorded.':'Receipt cancelled.');
        } catch (err) {
            alert(err.message || 'Unable to delete payment.');
        } finally {unlock();}
    }
    window.refreshOpenLedger = async (id,type='school') => {
        if(ledgerType!==type)return;
        if (student && String(student.id) === id && root && !root.classList.contains('hidden')) {
            const version=openVersion,waiting=pendingWrites.get(ledgerKey());
            if(waiting)await waiting;
            if(version!==openVersion || root.classList.contains('hidden') || !await load())return;
            if (month) renderMonth({
                keepPayment:!!root.querySelector('#ledgerPaymentForm[data-dirty]'),
                keepDiscount:!!root.querySelector('#ledgerDiscountForm[data-dirty]')
            });
            else if (year) renderMonths();
            else renderYears();
        }
    };
    function monthStart() {
        return Number(year.slice(0, 4)) + (Number(month) < window.rfCalendar.month ? 1 : 0) + '-' + month + '-01';
    }
    async function savePayment(e) {
        e.preventDefault();
        const f = e.currentTarget,
            d = new FormData(f),
            amount = Number(d.get('amount')),
            file = f.elements.voucher.files[0];
        const date = d.get('paymentDate'),transportAmount=Number(d.get('transportAmount')||0);
        if(transportAmount>0&&(transportAmount>=amount||d.get('paymentComponent')==='late_fee'))return alert('Transport must be less than the total regular payment.');
        if(transportAmount>0&&!confirm('School '+money(Math.round((amount-transportAmount)*100)/100)+' · Transport '+money(transportAmount)+' · Total '+money(amount)+' — record payment?'))return;
        if (
            !date ||
            (month==='late'?date<lateStart():date<window.rfCalendar.startDate(year)) || date>receiptToday() ||
            !Number.isFinite(Date.parse(date)) ||
            new Date(date).toISOString().slice(0, 10) !== date
        )
            return alert(month==='late'?'Enter an actual receipt date after the allocated session ended.':'Choose a valid actual payment date in or after the academic session, not a future date.');
        if (!Number.isFinite(amount) || amount <= 0) return alert('Enter a valid amount.');
        if (file && file.size > 9 * 1024 * 1024) return alert('Voucher must be under 9 MB.');
        if (file && !['image/png', 'image/jpeg', 'image/webp', 'application/pdf'].includes(file.type))
            return alert('Only PNG, JPG, WEBP or PDF files are supported.');
        if (f.dataset.busy) return;
        const unlock=lockLedgerWrite();
        if(!unlock)return;
        f.dataset.busy = '1';
        const version=openVersion, activeYear=year, activeMonth=month, id=student.id, path=ledgerPath(),type=ledgerType;
        const context={type,student:{...student},years:data.years.map(y=>({...y}))};
        const button=f.querySelector('button[type=submit]');
        button.textContent='Saving payment…';++loadVersion;
        // Reserve the window while the click is still a trusted browser gesture.
        // A slow request cannot lose popup permission, and this is NOT a receipt yet.
        const receiptWindow=window.open('', '_blank', 'width=760,height=800');
        if(receiptWindow){
            receiptWindow.document.title='Saving payment';
            receiptWindow.document.body.textContent='Saving payment… The receipt will appear after the server confirms it.';
        }
        let committed=false;
        try {
            const voucherData = file
                ? await new Promise((resolve, reject) => {
                      const r = new FileReader();
                      r.onload = () => resolve(r.result);
                      r.onerror = reject;
                      r.readAsDataURL(file);
                  })
                : null;
            const payload = {
                requestId: (f.dataset.requestId ||= crypto.randomUUID()),
                academicYear: activeYear,
                paymentDate: d.get('paymentDate'),
                ...(activeMonth!=='late'&&d.get('paymentComponent')!=='late_fee'?{billingMonth:monthStart().slice(0,7)}:{}),
                paymentTime: d.get('paymentTime'),
                amount,transportAmount,
                paymentMode: d.get('paymentMode'),
                ...(type==='school'?{paymentComponent:d.get('paymentComponent')||'regular'}:{}),
                transactionId: d.get('transactionId'),
                remarks: d.get('remarks'),
                voucherData,
            };
            const result = await api(path + encodeURIComponent(id) + (transportAmount?'/combined':'')+'/payments?compact=1', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify(payload),
            });
            committed=true;
            // A successful POST is the authoritative confirmation. Print the
            // receipt immediately; an optional history read cannot delay it.
            // Use the original student's details even if the sidebar changed.
            if(receiptWindow&&!receiptWindow.closed){
                try{printReceipt(result.transport?[result.payment,{...result.transport,transportPart:true}]:result.payments||result.payment,receiptWindow,context);}catch(_){}
            }
            if(version===openVersion && root.contains(f) && month===activeMonth){
                year=result.payment.academic_year;
                const old=data.years.find(y=>y.academic_year===activeYear);
                if(old)old.academic_year=year;
                for(const receipt of result.payments||[result.payment]){const {voucher_data,...record}=receipt;
                record.hasVoucher=!!(record.hasVoucher||voucher_data);
                data.payments=data.payments.filter(p=>String(p.id)!==String(record.id));data.payments.push(record);}
                delete data.monthly_receipts;
                // These balances are derived from all receipts; stale values
                // must not be presented as fresh. Keep the confirmed cash row
                // visible and reconcile without blocking new drafts or folders.
                if(old){delete old.monthly_balances;delete old.late_fee_months;}
                if(version===openVersion)renderMonth({keepDiscount:!!root.querySelector('#ledgerDiscountForm[data-dirty]')});
                reconcileMonth();
            }
            notifyActivity();
            refreshRegister(type);
            alert(result.transport?'Saved both allocations. Receipts '+result.payment.receipt_no+' and '+result.transport.receipt_no:'Payment saved successfully. '+(result.payments?.length||1)+' receipt(s) generated: '+(result.payments||[result.payment]).map(p=>p.billing_month? p.billing_month+' '+money(p.amount):p.receipt_no).join(', ')+'.'+(!receiptWindow||receiptWindow.closed?' Open Receipt in Payment History to print it.':''));
        } catch (err) {
            if(receiptWindow&&!receiptWindow.closed&&!committed)receiptWindow.close();
            alert(committed?'Payment was saved. Open Payment History to view or print the receipt.':err.message);
        } finally {
            delete f.dataset.busy;
            button.textContent='Save Payment & Generate Receipt';unlock();
        }
    }
    function printReceipt(p, w=window.open('', '_blank', 'width=760,height=800'), context={type:ledgerType,student,years:data.years}) {
        if (!w||w.closed) return alert('Allow pop-ups to print receipt.');
        const {type,student:person,years}=context;
        const words=value=>{
            const units='Zero One Two Three Four Five Six Seven Eight Nine Ten Eleven Twelve Thirteen Fourteen Fifteen Sixteen Seventeen Eighteen Nineteen'.split(' ');
            const tens='- - Twenty Thirty Forty Fifty Sixty Seventy Eighty Ninety'.split(' ');
            function say(n){
                if(n<20)return units[n];
                for(const [size,label] of [[10000000,'Crore'],[100000,'Lakh'],[1000,'Thousand'],[100,'Hundred'],[10,'']]){
                    if(n>=size)return (label?say(Math.floor(n/size))+' '+label:tens[Math.floor(n/10)])+(n%size?' '+say(n%size):'');
                }
            }
            const p=Math.round(Number(value)*100);return say(Math.floor(p/100))+' Rupees'+(p%100?' and '+say(p%100)+' Paise':'')+' Only';
        };
        const make = p =>
            '<!doctype html><html><head><title>Fee Receipt</title><style>body{font-family:Arial;padding:28px;color:#111}.receipt{max-width:680px;margin:auto;border:2px solid #222;padding:24px}h1{text-align:center;margin:0 0 5px}.sub{text-align:center;color:#555;margin:0 0 22px}.row{display:flex;justify-content:space-between;border-bottom:1px solid #ddd;padding:11px 0;gap:18px}.amount{font-size:24px;font-weight:bold}.foot{display:flex;justify-content:space-between;margin-top:65px}@media print{body{padding:0}}@media(max-width:440px){body,.receipt{padding:8px;font-size:11px}.row{padding:4px}h1{font-size:16px}}</style></head><body><div class="receipt"><center><strong>'+esc(p.student_snapshot?.school?.name||document.getElementById('instName')?.value||'')+'</strong><p>'+esc([p.student_snapshot?.school?.address,p.student_snapshot?.school?.phone].filter(Boolean).join(' · '))+'</p></center><h1>'+((type==='transport'||p.transportPart)?'TRANSPORTATION FEE':p.payment_component==='late_fee'?'LATE FEE':'FEE')+(p.allocation_view?' ALLOCATION RECEIPT':' PAYMENT RECEIPT')+'</h1><p class="sub">Result Forge · '+((type==='transport'||p.transportPart)?'Transportation Fee':'School Fee')+' Management</p><div class="row"><b>Receipt No.</b><span>' +
            esc(p.allocation_reference||p.receipt_no) +
            '</span></div>'+(p.allocation_view?'<div class="row"><b>Original cash receipt</b><span>'+esc(p.original_receipt_no)+' · '+money(p.original_amount)+'</span></div><div class="row"><b>Current allocation breakup</b><span>'+esc(p.allocation_breakdown.map(a=>a.month+': '+money(a.amount)).join(' · '))+'</span></div>':'')+'<div class="row"><b>Student</b><span>' +
            esc(p.student_snapshot?.name||person.studentName) +
            '</span></div><div class="row"><b>Class</b><span>' +
            esc(p.student_snapshot?.class||p.resolved_class||years.find(y=>y.academic_year===p.academic_year)?.class_section||'Not recorded') +
            '</span></div>'+ ((type==='transport'||p.transportPart)?'<div class="row"><b>Route</b><span>'+esc(p.student_snapshot?.route||'Not recorded')+'</span></div>':'')+'<div class="row"><b>Father</b><span>' +
            esc(p.student_snapshot?.father||person.fatherName||'—')+'</span></div><div class="row"><b>Admission number</b><span>'+esc(p.student_snapshot?.admission||person.admitCardNo||'—') +
            '</span></div><div class="row"><b>Academic Year</b><span>' +
            esc(p.academic_year) +
            '</span></div><div class="row"><b>Date & Time</b><span>' +
            dateLabel(p.payment_date) +
            ' · ' +
            esc(p.payment_time) +
            '</span></div>'+(p.billing_month?'<div class="row"><b>Fee Month</b><span>'+esc(new Date(p.billing_month+'-01T12:00:00Z').toLocaleDateString('en-IN',{month:'long',year:'numeric',timeZone:'UTC'}))+'</span></div>':'')+'<div class="row"><b>Mode</b><span>' +
            esc(p.payment_mode) +
            '</span></div><div class="row"><b>Transaction ID</b><span>' +
            esc(p.transaction_id || '—') +
            '</span></div><div class="row"><b>Remarks</b><span>' +
            esc(p.remarks || '—') +
            '</span></div><div class="row"><b>'+(p.allocation_view?'Amount allocated to this month':'Amount Received')+'</b><span class="amount">' +
            money(p.amount) +
            '</span></div><p>'+words(p.amount)+'</p><p>Received by '+esc(p.student_snapshot?.receiver||'School office')+'</p><div class="foot"><span>Parent / Guardian</span><span>Authorized Signature</span></div><p style="text-align:center;margin-top:28px;font-size:12px;">Computer-generated receipt</p></div></body></html>';
        const receipts=Array.isArray(p)?p:[p];
        const first=new DOMParser().parseFromString(make(receipts[0]),'text/html');
        for(const receipt of receipts.slice(1)){const parsed=new DOMParser().parseFromString(make(receipt),'text/html');const page=parsed.querySelector('.receipt');page.style.breakBefore='page';page.style.marginTop='24px';first.body.append(page);}
        w.document.open();
        w.document.write('<!doctype html>'+first.documentElement.outerHTML);
        w.document.close();
        w.focus();
        setTimeout(() => {if(!w.closed)w.print();}, 300);
    }
    window.rfPrintFeeReceipts=printReceipt;
    window.openStudentFeeLedger = async (record,type='school') => {
        const version=++openVersion;ledgerType=type==='transport'?'transport':'school';
        student = record && typeof record === 'object' ? record : null;
        if (!student) return alert('Student not found. Refresh the page.');
        root = ensure();
        document.getElementById('feeFoldersView')?.classList.add('hidden');
        document.getElementById('feeDetailView')?.classList.add('hidden');
        document.getElementById('transportRegisterView')?.classList.add('hidden');
        root.classList.remove('hidden');
        root.innerHTML = '<div class="option-card" style="padding:24px;">Loading fee history...</div>';
        try {
            const waiting=pendingWrites.get(ledgerKey());
            if(waiting){root.textContent='Saving the previous payment…';await waiting;}
            if(version!==openVersion||!await load())return;
            renderYears();
        } catch (e) {
            if(version!==openVersion)return;
            root.innerHTML =
                '<div class="option-card" style="padding:20px;">' +
                esc(e.message) +
                '<p><button class="btn-secondary" id="ledgerBackClass">Back</button></p></div>';
            root.querySelector('#ledgerBackClass').onclick = backClass;
        }
    };
})();
