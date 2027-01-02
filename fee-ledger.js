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
    const annualYear=y=>data.years.find(r=>r.academic_year===y)?.fee_mode==='annual';
    function monthEntries(y){if(annualYear(y))return forYear(y);return Array.isArray(data.monthly_receipts)?data.monthly_receipts.filter(p=>p.academic_year===y):forYear(y);}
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
                keepDiscount:!!root.querySelector('#ledgerDiscountForm[data-dirty], #ledgerAnnualDiscount[data-dirty]')
            });
            else if(year)renderMonths();
            else renderYears();
        }).catch(()=>{});
    }
    // Cash month is always the actual receipt date, never the billing month
    // or derived allocation row. Both views refer to the same canonical receipt.
    const sumMoney=rows=>rows.reduce((n,p)=>n+Math.round(Number(p.amount||0)*100),0)/100;
    function cashEntries(y,code){
        const end=window.rfCalendar.endDate(y),ym=window.rfCalendar.months(y).find(x=>x.slice(5)===code);
        if(code==='annual'&&annualYear(y))return (data.cash_groups||[]).filter(p=>p.academic_year===y).sort((a,b)=>(day(b.payment_date)+b.payment_time).localeCompare(day(a.payment_date)+a.payment_time));
        return (data.cash_groups||[]).filter(p=>p.academic_year===y&&(code==='late'?day(p.payment_date)>end:ym&&day(p.payment_date).slice(0,7)===ym));
    }
    // The session opening balance is shown once above the month folders.
    function annualSummary(y){
        const paid=sumMoney(forYear(y.academic_year).filter(p=>p.payment_component!=='late_fee')),fee=Number(y.opening_balance||0),discount=sumMoney(data.discounts.filter(d=>d.academic_year===y.academic_year)),effective=y.annual_balance?.discount??discount,net=Math.max(0,Math.round((fee-effective)*100)/100),due=Math.max(0,Math.round((net-paid)*100)/100);
        const cell=(label,v,kind='')=>'<span class="ledger-balance-cell '+kind+'"><small>'+esc(label)+'</small><strong>'+money(v)+'</strong></span>';
        if(ledgerType==='transport')return '<div class="ledger-balance-grid" data-annual-balance="1">'+cell('Annual transport fee',fee)+cell('Discount',effective,'discount')+cell('Actual payments received',paid,'cash')+(y.annual_balance?.configured===false?'<span class="ledger-balance-cell"><small>Session remaining</small><strong>Fee not set</strong></span>':cell('Session remaining',y.annual_balance?.due??due,due?'due':'paid'))+(paid>net?cell('Credit',paid-net,'paid'):'')+'</div>';
        const latePaid=sumMoney(forYear(y.academic_year).filter(p=>p.payment_component==='late_fee')),lateFee=Number(y.late_fee||0),lateDue=Number(y.late_fee_due||0),outstanding=y.annual_balance?.total_due??Math.max(0,net+lateFee-paid-latePaid);
        return '<div class="ledger-balance-grid" data-annual-balance="1">'+cell('Session fee',fee)+cell('Discount',effective,'discount')+cell('Regular fee paid',paid,'paid')+cell('Late fee charged',lateFee)+cell('Late fee paid',latePaid,'paid')+cell('Late fee due',lateDue,lateDue?'due':'paid')+cell('Actual payments received',paid+latePaid,'cash')+cell('Session remaining (incl. late fee)',outstanding,outstanding?'due':'paid')+(y.annual_balance?.late_credit_applied?cell('Late fee credit applied to annual fee',y.annual_balance.late_credit_applied,'paid'):'')+(paid+latePaid>net+lateFee?cell('Credit',paid+latePaid-net-lateFee,'paid'):'')+'</div>';
    }
    function monthSummary(yearRecord,monthCode=null){
        if(yearRecord.fee_mode==='annual'){const charge=yearRecord.late_fee_months?.find(m=>m.month.slice(5)===monthCode);return monthCode?'<span class="fee-folder-meta">Received: '+money(sumMoney(cashEntries(yearRecord.academic_year,monthCode)))+'</span>'+(charge?'<span class="fee-folder-meta">Late fee: '+money(charge.late_fee)+(charge.late_due?' · Due '+money(charge.late_due):'')+'</span>':''):annualSummary(yearRecord);}
        const entries=ledgerType==='transport'?(yearRecord.monthly_balances?.months||[]):(yearRecord.late_fee_months||[]);
        const m=monthCode?entries.find(x=>x.month.slice(5)===monthCode):entries.find(x=>x.month===receiptToday().slice(0,7))||entries.find(x=>(ledgerType==='transport'?x.configured:x.installment!=null));
        const configured=ledgerType==='transport'?!!m?.configured:m?.installment!=null;
        const amount=configured?(ledgerType==='transport'?m.amount:m.installment):null;
        const selectedMonth=monthCode||m?.month?.slice(5)||null;
        const actual=selectedMonth===null?null:sumMoney(cashEntries(yearRecord.academic_year,selectedMonth));
        const discount=configured?Number(m.discount||0):null;
        const net=configured?Math.max(0,Math.round(Number(amount)*100)-Math.round(discount*100))/100:null;
        const paid=configured?(ledgerType==='transport'?m.paid:m.regular_paid):null;
        const due=configured?(ledgerType==='transport'?m.due:m.regular_due):null;
        const school=ledgerType==='school',late=configured&&school?Number(m.late_fee||0):null;
        const latePaid=configured&&school?Number(m.late_paid||0):null,lateDue=configured&&school?Number(m.late_due||0):null;
        const totalDue=due==null||lateDue==null?null:(Math.round(Number(due)*100)+Math.round(lateDue*100))/100;
        const dueLabel=value=>value==null?'Not set':value>0?(m.month>receiptToday().slice(0,7)?'Upcoming ':'DUE ')+money(value):money(0);
        const monthName=m?.month?new Date(m.month+'-01T12:00:00Z').toLocaleDateString('en-IN',{month:'short',year:'numeric',timeZone:'UTC'}):'';
        const cell=(label,value,kind='',metric='')=>'<span class="ledger-balance-cell '+kind+'" data-ledger-metric="'+metric+'"><small>'+esc(label)+'</small><strong>'+esc(value)+'</strong></span>';
        return '<div class="ledger-balance-grid" data-ledger-balance-summary="1">'+
            (!monthCode?cell('Calculated session fee',money(yearRecord.opening_balance),'opening','opening'):'')+
            cell((monthCode?'Monthly fee':'Monthly fee'+(monthName?' · '+monthName:''))+(ledgerType==='school'&&Number(yearRecord.admission_fee)>0&&(!yearRecord.admission_prorated||Number(m?.admission_charge)>0)?' (incl. admission)':''),amount==null?'Not set':money(amount),'','fee')+
            cell('Discount applied',discount==null?'—':money(discount),'discount','discount')+
            cell(school?'Regular fee after discount':'Fee after discount',net==null?'Not set':money(net),'','net')+
            cell('Received in month',actual==null?'—':money(actual),'cash','received')+
            cell(school?'Regular fee adjusted':'Adjusted to fee month',paid==null?'—':money(paid),'paid','adjusted')+
            cell(school?'Regular fee due':'Monthly balance / due',dueLabel(due),due>0?'due':'','due')+
            (school?cell('Late fee charged',late==null?'—':money(late),'','late-fee')+
            cell('Late fee paid',latePaid==null?'—':money(latePaid),'paid','late-paid')+
            cell('Late fee due',lateDue==null?'—':money(lateDue),lateDue>0?'due':'','late-due')+
            cell('Total monthly due',dueLabel(totalDue),totalDue>0?'due':'paid','total-due'):'')+
            '</div>';
    }
    function monthlyLateCard(ledgerYear,charge){
        if(ledgerType!=='school'||month==='late'||!ledgerYear)return '';
        const annual=annualYear(year);
        const selected=window.rfCalendar.months(year).find(x=>x.slice(5)===month);
        const prior=(ledgerYear.late_fee_months||[]).filter(x=>x.month<selected&&Number(x.late_due)>0);
        const due=prior.reduce((sum,x)=>sum+Math.round(Number(x.late_due)*100),0)/100;
        const own=charge?(charge.configured?'Late fee '+money(charge.late_fee)+' · Paid '+money(charge.late_paid)+' · Due '+money(charge.late_due)+' · Rate '+money(charge.rate):'No late fee rate configured for this month.'):'No fee assigned for this month.';
        const timing=annual?(charge?.configured?(Number(charge.late_fee)>0?'No payment received this month while annual fee was outstanding.':receiptToday()<=charge.due_date?'Late fee applies at month end only if no payment arrives and annual balance remains.':'No late fee added for this month.'):'Set a rate for eligible months with no fee payment.'):charge?.configured?(Number(charge.late_fee)>0?'Late fee added because the fee was unpaid at month end.':receiptToday()<=charge.due_date?'Late fee applies automatically after '+dateLabel(charge.due_date)+' if the fee remains unpaid.':'No late fee added for this month.'):'Configure a rate to add a late charge automatically after month end if unpaid.';
        const canEdit=!!charge&&!student.archived&&Number(year.slice(0,4))===window.rfCalendar.startYear();
        return '<div class="option-card" data-month-late-card style="padding:16px;margin-bottom:16px"><h3>Late fee · '+esc(fullMonthLabel(selected))+'</h3><p>'+esc(own)+'</p><p class="fee-folder-meta">'+esc(timing)+'</p>'+
        (due?'<p><strong>Pending late fee from earlier months: '+money(due)+'</strong></p><ul>'+prior.map(x=>'<li>'+esc(fullMonthLabel(x.month))+': '+money(x.late_due)+'</li>').join('')+'</ul>':'<p class="fee-folder-meta">No unpaid late fees from earlier months.</p>')+
        (canEdit?'<form id="ledgerLateFeeForm" style="display:flex;gap:12px;align-items:end;flex-wrap:wrap"><div class="form-group"><label for="ledgerLateRate">Late fee rate (₹)</label><input id="ledgerLateRate" name="amount" type="number" min="0" max="1000000" step="0.01" required value="'+esc(charge.rate??0)+'"></div><div class="form-group"><label for="ledgerLateScope">Apply to</label><select id="ledgerLateScope" name="scope"><option value="month">This month only</option><option value="forward">This month and following months</option></select></div><button type="submit" class="btn-primary">Save Late Fee</button></form><small>₹0 waives the selected late charge. Regular fees and receipts are not edited.</small>':'')+'</div>';
    }
    function moveButton(a){
        if(annualYear(year)||student.archived||a.component==='late_fee'||!a.month||!window.rfCalendar.months(year).includes(a.month)||!Number(a.amount))return '';
        return '<button type="button" class="btn-secondary" data-move-allocation="'+esc(a.id)+'" data-from-month="'+esc(a.month)+'" data-allocation-amount="'+esc(a.amount)+'">Remove / Move month</button>';
    }
    function cashHistory(y,code){
      const rows=cashEntries(y,code);
      if(annualYear(y))return '<div class="option-card ledger-cash-history" style="padding:16px;margin-bottom:16px"><h3>Actual payments received · '+money(sumMoney(rows))+'</h3><p>Payments received throughout this session, newest first. Each original receipt uses the actual payment date.</p>'+(rows.length?rows.map(g=>{const original=g.receipts.map(r=>forYear(y).find(p=>String(p.id)===String(r.id))).filter(Boolean),late=sumMoney(original.filter(p=>p.payment_component==='late_fee'));return '<article class="ledger-original-payment"><div class="ledger-cash-line"><div><strong>'+money(g.amount)+' · '+esc(dateLabel(g.payment_date))+'</strong><small>'+esc(g.payment_time||'')+' · '+esc(g.modes.join(' / '))+'</small>'+(g.family?'<small>Family payment '+money(g.family.total)+' · '+g.family.memberCount+' children · This share '+money(g.family.share)+'</small>':'')+(late?'<small>Annual fee '+money(Number(g.amount)-late)+' · Late fee '+money(late)+'</small>':'')+'</div><button type="button" class="btn-secondary" data-original-cash-receipt="'+esc(g.id)+'">Original receipt</button>'+(student.archived||g.family?'':'<button type="button" class="btn-secondary" data-delete-cash-payment="'+esc(g.id)+'">Delete full payment</button>')+'</div></article>';}).join(''):'<p>No payments received in this academic session.</p>')+'</div>';
      return '<div class="option-card ledger-cash-history" style="padding:16px;margin-bottom:16px;"><h3>Actual payments received · '+money(sumMoney(rows))+'</h3><p>Each original payment appears once on its actual receipt date. Open its breakup to see the months adjusted.</p>'+
        (rows.length?'<div class="ledger-cash-list">'+rows.map(g=>'<article class="ledger-original-payment"><div class="ledger-cash-line"><div><button type="button" class="ledger-original-toggle" data-toggle-cash-split="'+esc(g.id)+'" aria-expanded="false"><strong>'+money(g.amount)+' · '+esc(dateLabel(g.payment_date))+'</strong> ▾</button><small>'+esc(g.payment_time||'')+' · '+esc(g.modes.join(' / '))+'</small>'+(g.family?'<small>Family payment '+money(g.family.total)+' · '+g.family.memberCount+' children · This share '+money(g.family.share)+'</small>':'')+(g.original_total&&Number(g.original_total)!==Number(g.amount)?'<small>Original amount '+money(g.original_total)+' · active amount '+money(g.amount)+'</small>':'')+'</div><button type="button" class="btn-secondary" data-original-cash-receipt="'+esc(g.id)+'">Original receipt</button>'+(student.archived||g.family?'':'<button type="button" class="btn-secondary" data-delete-cash-payment="'+esc(g.id)+'" style="color:#dc2626;border-color:#fecaca;">Delete full payment</button>')+'</div><details class="ledger-split-details" data-cash-split="'+esc(g.id)+'"><summary>View month-wise split · '+g.allocations.length+' allocation(s)</summary>'+g.allocations.map(a=>'<div class="ledger-split-row"><div><strong>'+esc(fullMonthLabel(a.month))+' · '+money(a.amount)+'</strong><small>'+esc(a.component==='late_fee'?'Late fee':'Regular fee')+(a.unallocated?' · Credit '+money(a.unallocated):'')+'</small></div>'+moveButton(a)+'</div>').join('')+'</details></article>').join('')+'</div>':'<p>No actual payments received in this month.</p>')+'</div>';
    }
    const fullMonthLabel=m=>m?new Date(m+'-01T12:00:00Z').toLocaleDateString('en-IN',{month:'long',year:'numeric',timeZone:'UTC'}):'Not set';
    // Use the saved admission date and actual service schedule, never guess
    // the student's enrollment month from their payment dates.
    function admissionExplanation(y,record,academicYear){
        const actual=y?.admission_date||y?.transport_start?.admission_date||record?.admissionDate||null;
        const session=window.rfCalendar.months(academicYear);
        if(!actual)return 'Admission date is not recorded. No months are excluded solely on the basis of admission.';
        const before=session.filter(m=>m<actual.slice(0,7)),eligible=session.filter(m=>m>=actual.slice(0,7));
        const monthOnly=(y?.admission_date_precision||y?.transport_start?.admission_date_precision||record?.admissionDatePrecision||record?.admissionPrecision)==='month';
        const dateText=monthOnly?fullMonthLabel(actual.slice(0,7)):new Date(actual+'T12:00:00Z').toLocaleDateString('en-IN',{day:'numeric',month:'long',year:'numeric',timeZone:'UTC'});
        return (monthOnly?'Admission month: ':'Admission date: ')+dateText+(monthOnly?' (exact day not recorded). ':'. ')+(before.length?'Months before admission ('+fullMonthLabel(before[0])+' – '+fullMonthLabel(before.at(-1))+') cannot be set or charged. '+(eligible.length?'School fee months: '+fullMonthLabel(eligible[0])+' – '+fullMonthLabel(eligible.at(-1))+' ('+eligible.length+' months).':'No eligible months in this session.'):'Admission is on or before the start of this session; all 12 school fee months are eligible.');
    }
    function yearFeeNote(y,record,type){
        const admission=admissionExplanation(y,record,y.academic_year),opening=money(y.opening_balance);
        if(type==='transport'){
            const eligible=y.opening_eligible_months||[],charged=(y.billing_months||[]).filter(m=>m.configured&&m.amount>0),rates=[...new Set(charged.map(m=>Number(m.amount)) )];
            const manual=y.opening_balance_source==='manual'||(!y.automatic&&!y.opening_balance_source&&Number(y.opening_balance)>0);
            return admission+' '+(y.transport_start?.month?'Transport start: '+fullMonthLabel(y.transport_start.month)+'. ':'')+(eligible.length?eligible.length+' eligible transport months: '+eligible.map(fullMonthLabel).join(', ')+'. ':'')+(manual?'Previously saved manual session fee '+opening+' is preserved.':!y.fee_configured&&!Number(y.opening_balance)?'Set the route fee to calculate the session fee automatically.':'Route fee calculates the session fee automatically: '+opening+(rates.length===1?' ('+charged.length+' charged months × '+money(rates[0])+')':'')+'.');
        }
        const p=y.admission_proration;
        if(y.opening_balance_automatic===false)return admission+' Previously saved manual session fee '+opening+' is preserved.';
        if(p?.prorationReview)return admission+' Review required: saved discount '+money(p.savedDiscount)+' exceeds the admission-based fee '+money(p.proposedOpening)+'. Existing session fee '+opening+' is preserved.';
        if(p?.prorated)return admission+' Annual regular fee '+money(p.annualBase)+' ÷ 12 × '+p.eligibleMonths+' months = '+money(p.base)+' + '+money(p.admission)+' one-time admission fee = '+opening+(y.fee_mode==='annual'?'. This is one annual fee, not monthly installments.':'. The admission charge is included in the first eligible month. All other eligible months use the prorated regular fee.');
        return admission+' Session fee '+opening+' is calculated automatically from the configured school fee.';
    }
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
        const admission=document.createElement('p');admission.id='rfTransportAdmissionReason';admission.textContent=admissionExplanation(y,student,y.academic_year);dialog.append(admission);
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
                    ' receipt(s)</span>'+monthSummary(y)+'</button><p class="ledger-month-explain" data-year-fee-note="'+esc(y.academic_year)+'">'+esc(yearFeeNote(y,student,ledgerType))+'</p>'+(ledgerType==='transport'&&y.transport_start?'<p class="fee-folder-meta" style="margin:8px 0 4px;">Transport start: '+esc(fullMonthLabel(y.transport_start.month))+' · '+esc(String(y.opening_max_months??12))+' eligible months</p><button type="button" class="btn-secondary" data-transport-start="'+esc(y.academic_year)+'" '+(y.transport_start.canEdit?'':'disabled title="'+esc(y.transport_start.reason)+'"')+'>Set Transport Start Month</button>':'')+'</div>',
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
            '</span></div></div><div class="stat-card"><div class="stat-details"><span class="stat-label">Calculated session fee</span><span class="stat-value">' +
            money(data.years.reduce((s, y) => s + Number(y.opening_balance || 0), 0)) +
            '</span></div></div><div class="stat-card"><div class="stat-details"><span class="stat-label">Receipts Recorded</span><span class="stat-value">' +
            money(data.payments.reduce((s, p) => s + Number(p.amount || 0), 0)) +
            '</span></div></div><div class="stat-card"><div class="stat-details"><span class="stat-label">Actual Fee Paid (Receipts Only)</span><span class="stat-value">' +
            money(data.payments.filter(p=>ledgerType!=='school'||p.payment_component!=='late_fee').reduce((s, p) => s + Number(p.amount || 0), 0)) +
            '</span></div></div></div><p style="font-size:12px;color:var(--text-muted);margin:-4px 0 14px;">Set class or route fee once. The session fee is calculated automatically; actual receipts are separate.</p><div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(230px,1fr));gap:14px;">' +
            (cards ||
                '<div class="option-card" style="padding:22px;color:var(--text-muted);">The current academic year is created automatically when you open fee history.</div>') +
            '</div>';
        root.querySelector('#ledgerBackClass').onclick = backClass;
        if(student.archived){
            root.querySelector('#createLedgerYear').classList.add('hidden');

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
    }
    async function createYear() {
        const today = receiptToday(),
            start = window.rfCalendar.startYear(today),
            def = start + '-' + String(start + 1).slice(-2);
        const y = prompt('Academic year (example: 2026-27):', def);
        if (!y) return;
        if (!/^\d{4}\s*[-–/]\s*\d{2,4}$/.test(y.trim()))
            return alert('Enter a valid academic year, e.g. 2026-27.');
        try {
            await api(ledgerPath() + encodeURIComponent(student.id) + '/years', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ academicYear: y.trim(), automatic:true }),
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
    const receiptMonth = (p) => !annualYear(p.academic_year)&&p.billing_month?p.billing_month.slice(5):day(p.payment_date)>sessionEnd()?'late':day(p.payment_date).slice(5,7);
    function renderMonths() {
        month=null;
        const y = data.years.find((x) => x.academic_year === year);
        if (!y) return renderYears();
        // Annual is a receipt register, never a set of monthly tuition folders.
        if(annualYear(year)){month='annual';return renderMonth();}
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
        if(receiptToday()>=lateStart()||monthEntries(year).some(p=>receiptMonth(p)==='late')||cashEntries(year,'late').length)folders.push(['Late Receipts','late']);
        const cards = folders
            .map((m) => {
                const ps = monthEntries(year).filter((p) => receiptMonth(p) === m[1]);
                const billed=ledgerType==='transport'?y.monthly_balances?.months?.find(x=>x.month.slice(5,7)===m[1]):null;
                const chargeMarkup=billed&&billed.configured?'<span class="fee-folder-meta">Billed route: '+esc(billed.serviceDisabled?'Transport off':(billed.route||y.route_name||'Unassigned route'))+'</span>':'';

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
                    cashEntries(year,m[1]).length +
                    ' actual receipt(s)'+(annualYear(year)?'':' · '+ps.length+' fee allocation(s)')+'</span>'+(m[1]==='late'?'<span class="fee-folder-meta">Actual payments received: '+money(sumMoney(cashEntries(year,'late')))+'</span>':monthSummary(y,m[1])+chargeMarkup)+'</button>'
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
            ' · Actual receipts total: ' +
            money(total(year)) +
            '</p><p class="ledger-month-explain">'+esc(admissionExplanation(y,student,year))+'</p>'+(y.admission_proration?.prorationReview?'<p class="ledger-month-explain">Review required: saved discount '+money(y.admission_proration.savedDiscount)+' exceeds proposed admission-based opening '+money(y.admission_proration.proposedOpening)+'. Existing charge retained.</p>':y.admission_proration?.prorated?'<p class="ledger-month-explain">Annual regular fee '+money(y.admission_proration.annualBase)+' prorated over '+y.admission_proration.eligibleMonths+' eligible months = '+money(y.admission_proration.base)+'; one-time admission '+money(y.admission_proration.admission)+(annualYear(year)?' included in the session charge.':' added in the admission month.')+'</p>':'')+(annualYear(year)?'<p class="ledger-month-explain">Annual fee · Each folder records actual dates. If no payment arrives in an eligible month and annual fee is pending, the set late charge applies after month end.</p>'+annualSummary(y)+annualDiscountForm(y):'<p class="ledger-month-explain">Received in month = actual payment date. Adjusted to fee month = amount used for that month after discount. They are two views of the same receipts, not extra money.</p>')+'</div>'+transportBillingHistory(y)+'<div class="ledger-month-grid">' +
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
    function annualDiscountForm(y){
        if(student.archived)return '';const d=data.discounts.find(x=>x.academic_year===y.academic_year&&x.month===window.rfCalendar.months(y.academic_year)[0].slice(5));
        return '<details class="option-card" style="padding:12px;margin:12px 0"><summary>Annual discount</summary><form id="ledgerAnnualDiscount" class="form-row"><label>Discount (₹)<input required name="amount" type="number" min="0" step="0.01" value="'+esc(d?.amount||0)+'"></label><label>Category<input required name="category" value="'+esc(d?.approval?.category||'General')+'"></label><label>Reason<input required name="reason" maxlength="300"></label><button class="btn-primary" type="submit">Save Annual Discount</button></form></details>';
    }
    function bindAnnualDiscount(){
        const form=root.querySelector('#ledgerAnnualDiscount');if(!form)return;
        form.onsubmit=async e=>{e.preventDefault();const f=new FormData(form),unlock=lockLedgerWrite(),version=openVersion;if(!unlock)return;
            try{await api(ledgerPath()+encodeURIComponent(student.id)+'/discounts/'+encodeURIComponent(year)+'/'+window.rfCalendar.months(year)[0].slice(5),{method:'PUT',headers:{'Content-Type':'application/json'},body:JSON.stringify({amount:Number(f.get('amount')),category:f.get('category'),reason:f.get('reason')})});notifyActivity();await refreshDerivedBalances();if(version===openVersion)renderMonth({keepPayment:true,keepDiscount:false});void refreshRegister(ledgerType);}
            catch(err){alert(err.message);}finally{unlock();}
        };
    }
    function annualLatePanel(y){
        const rows=y.late_fee_months||[],charged=rows.filter(m=>Number(m.late_fee)>0),current=receiptToday().slice(0,7);
        const eligible=rows.find(m=>m.month===current)||rows.at(-1);
        const edit=eligible&&!student.archived&&Number(year.slice(0,4))===window.rfCalendar.startYear();
        return '<details class="option-card" data-month-late-card data-annual-late-panel style="padding:12px;margin:12px 0"><summary>Late fee details &amp; settings · '+money(y.late_fee_due||0)+' due</summary><p>One late charge after an eligible month ends without a payment, while the annual balance is pending. Any actual school fee payment in that month avoids the charge.</p>'+
            (charged.length?'<ul>'+charged.map(m=>'<li>'+esc(fullMonthLabel(m.month))+' · Charged '+money(m.late_fee)+' · Due '+money(m.late_due)+'</li>').join('')+'</ul>':'<p>No late charges recorded.</p>')+
            (edit?'<form id="ledgerLateFeeForm" class="form-row"><label>Late fee rule month (not receipt month)<select name="effectiveMonth">'+rows.map(m=>'<option value="'+esc(m.month)+'" data-rate="'+esc(m.rate||0)+'" '+(m.month===eligible.month?'selected':'')+'>'+esc(fullMonthLabel(m.month))+'</option>').join('')+'</select></label><label>Late fee rate (₹)<input name="amount" id="ledgerLateRate" required type="number" min="0" max="1000000" step="0.01" value="'+esc(eligible.rate||0)+'"></label><label>Apply to<select name="scope" id="ledgerLateScope"><option value="month">This month only</option><option value="forward">This month and following months</option></select></label><button class="btn-primary" type="submit">Save Late Fee</button></form>':'')+'</details>';
    }
    const annualSeen=new Set();
    function acknowledgeAnnualNotices(){
        const account=sessionStorage.getItem('currentUser'),sid=student.id,version=openVersion;
        const notices=updatesFor(year).filter(n=>!annualSeen.has(JSON.stringify([account,sid,n.version])));
        if(!notices.length)return;
        const versions=notices.map(n=>String(n.version)),keys=versions.map(v=>JSON.stringify([account,sid,v]));keys.forEach(k=>annualSeen.add(k));
        api(ledgerPath()+encodeURIComponent(sid)+'/seen',{method:'PUT',headers:{'Content-Type':'application/json'},body:JSON.stringify({versions})})
            .then(()=>{if(version===openVersion){data.notices=(data.notices||[]).filter(x=>!versions.includes(String(x.version)));void refreshRegister('school');}})
            .catch(()=>{}).finally(()=>keys.forEach(k=>annualSeen.delete(k)));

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
        if(annualYear(year))month='annual';
        else if(month==='annual')return renderMonths();
        const annualSettingsOpen=!!root.querySelector('[data-annual-late-panel][open]');
        const expandedCash=new Set([...root.querySelectorAll('details[data-cash-split][open]')].map(d=>d.dataset.cashSplit));
        // A different transaction may refresh this month while the cashier
        // is typing another payment. Retain the actual form nodes (including
        // the chosen file, which must not be copied into local storage).
        const previousPayment=keepPayment?root.querySelector('#ledgerPaymentForm'):null;
        const previousDiscount=keepDiscount?root.querySelector('#ledgerDiscountForm'):null;
        const previousAnnualDiscount=keepDiscount?root.querySelector('#ledgerAnnualDiscount'):null;
        const late=month==='late';
        const billed=ledgerType==='transport'&&!late?data.years.find(y=>y.academic_year===year)?.monthly_balances?.months?.find(m=>m.month.slice(5,7)===month):null;
        const lateCharge=ledgerType==='school'&&!late?data.years.find(y=>y.academic_year===year)?.late_fee_months?.find(m=>m.month.slice(5,7)===month):null;
        const ledgerYear=data.years.find(y=>y.academic_year===year),lateDue=Number(ledgerYear?.late_fee_due||0);
        const paymentComponent=ledgerType==='school'&&ledgerYear?.late_fee_rules?.length?'<div class="form-group"><label>Payment type</label><select name="paymentComponent"><option value="regular" selected>'+(annualYear(year)?'Annual Fee (pending late fee deducted first)':'School Fee (auto split bulk payment)')+'</option><option value="late_fee">Late Fee only</option></select><small>'+(lateDue?'Pending late fee '+money(lateDue)+(annualYear(year)?' is deducted first from incoming payment.':' is deducted first for bulk payments.')+' Choose Late Fee only if paying just the penalty.':(annualYear(year)?'No pending late fee. The amount reduces the annual balance.':'No pending late fee. Larger payments cover older unpaid installments first.'))+'</small></div>':'';
        const approved=data.discounts.find(x=>x.academic_year===year&&x.month===month);
        const annual=annualYear(year);const balanceMarkup=annual?annualSummary(ledgerYear)+(ledgerType==='school'?annualLatePanel(ledgerYear):'')+annualDiscountForm(ledgerYear):!late&&ledgerYear?monthSummary(ledgerYear,month)+monthlyLateCard(ledgerYear,lateCharge):'';
        const m = annual?['Annual Fee','annual']:late?['Late Receipts','late']:months.find((x) => x[1] === month),
            entries = monthEntries(year)
                .filter((p) => annual||receiptMonth(p) === month)
                .sort((a, b) =>
                    (annual?-1:1)*(day(a.payment_date) + a.payment_time).localeCompare(day(b.payment_date) + b.payment_time),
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
                    '</td><td>'+moveButton({id:p.id,month:p.allocated_month||p.billing_month,amount:p.amount,component:p.payment_component})+(student.archived?'':'<button type="button" class="btn-secondary" data-correct="'+p.id+'">Edit amount</button>')+'<button type="button" class="btn-secondary" data-delete-payment="' +
                    p.id +
                    '" style="color:#dc2626;border-color:#fecaca;">'+'Cancel original payment'+'</button><button type="button" class="btn-secondary" data-refund="'+p.id+'">Refund</button></td></tr>',
            )
            .join('');
        root.innerHTML =
            '<div style="margin-bottom:16px;">'+(annual?'<button class="btn-secondary" id="ledgerDirectBackClass">← Back to Class</button> ':'')+'<button class="btn-secondary" id="ledgerBackMonths">← ' +
            (annual?'Academic Years':esc(year)+' Months')+
            '</button><h2 style="margin:12px 0 4px;">' +
            esc(student.studentName) +
            ' · ' +
            m[0] +
            ' ' +
            esc(year) +
            '</h2><p style="margin:0;color:var(--text-muted);">' +
            (annual?cashEntries(year,month).length:entries.length) +
            (annual?' actual payment(s) · Total received ':' fee allocation(s) · Total adjusted ') +
            money(entries.reduce((s, p) => s + Number(p.amount || 0), 0)) +(ledgerType==='school'&&ledgerYear?.late_fee_rules?.length?' · Regular receipts '+money(entries.filter(p=>p.payment_component!=='late_fee').reduce((s,p)=>s+Number(p.amount),0))+' · Late fee receipts '+money(entries.filter(p=>p.payment_component==='late_fee').reduce((s,p)=>s+Number(p.amount),0)):'')+
            '</p></div><div class="ledger-opening-banner">Calculated session fee: <strong>'+money(ledgerYear?.opening_balance)+'</strong>'+(annual?' · Annual fee, no monthly allocation':' · Separate from monthly fee and receipts')+'</div>'+balanceMarkup+cashHistory(year,month)+(annual?'':late?'<p>Record money received after '+esc(sessionEnd())+' for this older academic session. The actual receipt date is used in Daily Reports &amp; Entry and Loss &amp; Profit.</p>':'<div class="option-card" style="padding:16px;margin-bottom:16px;"><h3>Monthly Discount</h3><form id="ledgerDiscountForm" style="display:flex;align-items:end;gap:12px;flex-wrap:wrap;"><div class="form-group" style="flex:1;min-width:180px;margin:0;"><label>Discount recorded in ' +
            m[0] +
            ' (₹)</label><small>Recorded discount can be applied to other eligible months; the breakdown above shows the applied amount.</small><input type="number" name="discount" min="0" max="100000000" step="0.01" value="' +
            esc((data.discounts.find((x) => x.academic_year === year && x.month === month) || {}).amount || 0) +
            '" style="width:100%;"></div><div class="form-group"><label>Category</label><input required maxlength="80" name="category" value="'+esc(approved?.approval?.category||'General')+'"></div><div class="form-group"><label>Reason for discount or removal</label><input required name="reason" maxlength="300" placeholder="Enter reason"><small>'+esc(approved?.approval?approved.approval.reason+' · '+approved.approval.approvedBy+' · '+new Date(approved.updated_at).toLocaleString('en-IN',{timeZone:'Asia/Kolkata'})+' IST':'')+'</small></div><button class="btn-primary" type="submit">Save Monthly Discount</button></form></div>')+'<div class="option-card" style="padding:16px;margin-bottom:16px;"><h3>Add '+feeLabel()+' Payment</h3><form id="ledgerPaymentForm"><div class="form-row"><div class="form-group"><label>Payment Date</label><input required type="date" name="paymentDate" value="' +
            (annual||late||receiptToday().slice(0,7)===monthStart().slice(0,7)||!late&&monthStart()>receiptToday()
                ? receiptToday()
                : monthStart()) +
            '">'+(annual?'<small id="ledgerActualMonth">Receipt month follows the actual payment date.</small>':'')+'</div><div class="form-group"><label>Payment Time</label><input required type="time" name="paymentTime" value="' +
            window.rfReceiptClock().time +
            '"></div>'+paymentComponent+'<div class="form-group"><label>Amount (₹)</label><input required min="0.01" step="0.01" type="number" name="amount" placeholder="Enter amount">'+(ledgerType==='school'?(annual?'<small>Enter the actual amount received. Outstanding late fee is deducted first; the rest reduces the annual balance.</small>':'<small>Enter the full amount received. Bulk school payments cover pending late fee first, then oldest unpaid installments.</small>'):'')+'</div>'+(ledgerType==='school'&&!annual&&!late&&student.usesTransport?'<div class="form-group"><label>Transport included in amount (₹)</label><input type="number" name="transportAmount" min="0" step="0.01" value="0"><small>Leave zero for school only. A split issues two linked receipts.</small></div>':'')+'<div class="form-group"><label>Payment Mode</label><select name="paymentMode" required><option>Cash</option><option>UPI</option><option>PhonePe</option><option>Google Pay</option><option>Paytm</option><option>Bank Transfer</option><option>Cheque</option><option>Card</option><option>Other</option></select></div><div class="form-group"><label>Transaction ID / UTR</label><input name="transactionId" maxlength="120"></div><div class="form-group"><label>Remarks</label><input name="remarks" maxlength="500"></div><div class="form-group" style="flex:1 1 100%;"><label>Screenshot / Voucher (PNG, JPG, WEBP or PDF; max 9 MB)</label><input type="file" name="voucher" accept="image/png,image/jpeg,image/webp,application/pdf"></div></div><button class="btn-primary" type="submit">Save Payment & Generate Receipt</button></form></div><div class="option-card" style="padding:16px;">'+(annual?'<details><summary>Original receipt details &amp; corrections</summary>':'')+'<h3>'+(annual?'Original recorded receipts':'Fee allocation history')+' — ' +
            m[0] +
            '</h3>' +
            (entries.length
                ? '<div style="overflow-x:auto;"><table class="fee-table"><thead><tr><th>Date & Time</th><th>Amount</th><th>Mode</th><th>Transaction / Remarks</th><th>Receipt</th><th>Voucher</th><th>Action</th></tr></thead><tbody>' +
                  rows +
                  '</tbody></table></div>'
                : '<p style="color:var(--text-muted);">'+(annual?'No payments received in this academic session.':'No receipts allocated to this fee month.')+'</p>') +
            (annual?'</details>':'')+'</div>';
        root.querySelector('#ledgerBackMonths').onclick = annual?renderYears:renderMonths;
        if(annual){
            root.querySelector('#ledgerDirectBackClass').onclick=backClass;
            const summary=root.querySelector('[data-annual-balance]'),paymentCard=root.querySelector('#ledgerPaymentForm').closest('.option-card'),history=root.querySelector('.ledger-cash-history');
            summary.after(paymentCard);paymentCard.after(history);
            const latePanel=root.querySelector('[data-annual-late-panel]');if(latePanel&&annualSettingsOpen)latePanel.open=true;
            if(previousAnnualDiscount){const fresh=root.querySelector('#ledgerAnnualDiscount');if(fresh){fresh.replaceWith(previousAnnualDiscount);previousAnnualDiscount.closest('details').open=true;}}
            bindAnnualDiscount();acknowledgeAnnualNotices();
        }
        const lateForm=root.querySelector('#ledgerLateFeeForm');
        if(lateForm&&annual){const sel=lateForm.elements.effectiveMonth;sel.onchange=()=>{lateForm.elements.amount.value=sel.selectedOptions[0]?.dataset.rate||0;};}

        if(lateForm)lateForm.onsubmit=async e=>{
            e.preventDefault();
            const selected=annual?lateForm.elements.effectiveMonth.value:window.rfCalendar.months(year).find(x=>x.slice(5)===month),amount=Number(lateForm.elements.amount.value),monthOnly=lateForm.elements.scope.value==='month';
            if(!Number.isFinite(amount)||amount<0||amount>1000000)return alert('Enter a valid late fee rate.');
            if(!confirm('Save '+money(amount)+' late fee for '+fullMonthLabel(selected)+(monthOnly?' only':' and the following months')+'? Past overdue charges may be recalculated.'))return;
            const version=openVersion,unlock=lockLedgerWrite();if(!unlock)return;
            try{
                await api('/api/fee-ledger/late-fee-rules',{method:'PUT',headers:{'Content-Type':'application/json'},body:JSON.stringify({studentIds:[String(student.id)],year:Number(year.slice(0,4)),effectiveMonth:selected,amount,monthOnly})});
                notifyActivity();void refreshRegister('school');
                if(version===openVersion&&await load())renderMonth({keepPayment:true,keepDiscount:true});
                alert('Late fee saved successfully.');
            }catch(err){alert(err.message||'Unable to save late fee.');}finally{unlock();}
        };

        root.querySelectorAll('[data-original-cash-receipt]').forEach(b=>b.onclick=()=>{
            const g=cashEntries(year,month).find(x=>String(x.id)===b.dataset.originalCashReceipt);
            if(g)printReceipt(g.receipts.map(r=>data.payments.find(p=>String(p.id)===String(r.id))).filter(Boolean));
        });
        root.querySelectorAll('[data-delete-cash-payment]').forEach(b=>b.onclick=()=>{const g=cashEntries(year,month).find(x=>String(x.id)===b.dataset.deleteCashPayment);if(g)void deleteOriginal(g);});
        root.querySelectorAll('[data-delete-cash-payment]').forEach(b=>{const g=cashEntries(year,month).find(x=>String(x.id)===b.dataset.deleteCashPayment);if(!g)return;const edit=document.createElement('button');edit.type='button';edit.className='btn-secondary';edit.textContent='Edit category';edit.dataset.editFeeCategory=g.id;edit.onclick=()=>{const currentStudent=student.id,version=openVersion,type=ledgerType;window.rfEditFeeCategory({studentId:currentStudent,from:type,amount:g.amount,date:day(g.payment_date),year:g.academic_year,receipts:g.receipts.map(r=>r.receipt_no)},async result=>{if(version===openVersion){await refreshDerivedBalances();if(version===openVersion)renderMonth({keepPayment:true});}void refreshRegister(type);void refreshRegister(result.to);void window.refreshExtraFeeRegister?.(result.to);});};b.before(edit);const amountEdit=document.createElement('button');amountEdit.type='button';amountEdit.className='btn-secondary';amountEdit.textContent='Edit amount';amountEdit.dataset.editCashAmount=g.id;amountEdit.onclick=()=>openCashAmount(g);b.before(amountEdit);});
        root.querySelectorAll('[data-toggle-cash-split]').forEach(b=>{
            const details=root.querySelector('[data-cash-split="'+b.dataset.toggleCashSplit+'"]');
            b.onclick=()=>{if(details)details.open=!details.open;};
            if(details){details.ontoggle=()=>b.setAttribute('aria-expanded',String(details.open));if(expandedCash.has(b.dataset.toggleCashSplit)){details.open=true;b.setAttribute('aria-expanded','true');}}
        });
        root.querySelectorAll('[data-move-allocation]').forEach(b=>b.onclick=()=>openMoveAllocation(b.dataset.moveAllocation,b.dataset.fromMonth,Number(b.dataset.allocationAmount)));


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
            const sync=()=>{window.rfReceiptTimeLimit(receiptDate,receiptTime);const note=root.querySelector('#ledgerActualMonth');if(note)note.textContent=receiptDate.value?'Receipt month: '+fullMonthLabel(receiptDate.value.slice(0,7)):'Select the actual payment date.';};
            receiptDate.addEventListener('change',sync);
            for(const event of ['focus','input','change'])receiptTime.addEventListener(event,sync);
            sync();
        }
        if(!late&&!annual)root.querySelector('#ledgerDiscountForm').onsubmit = async (e) => {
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
            const g=(data.cash_groups||[]).find(x=>x.receipts.some(r=>String(r.id)===b.dataset.correct));if(g)openCashAmount(g);
        });
        root.querySelectorAll('[data-refund]').forEach(b=>{b.disabled=!!student.archived;b.onclick=()=>deletePayment(b.dataset.refund,'REFUNDED');});
        root.querySelectorAll('[data-delete-payment]').forEach(
            (b) => (b.onclick = () => {const g=(data.cash_groups||[]).find(x=>x.receipts.some(r=>String(r.id)===b.dataset.deletePayment));return g&&g.receipts.length>1?deleteOriginal(g):deletePayment(b.dataset.deletePayment);}),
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
                const retainedDate=previousPayment.elements.paymentDate,note=previousPayment.querySelector('#ledgerActualMonth');
                if(note&&retainedDate.value)note.textContent='Receipt month: '+fullMonthLabel(retainedDate.value.slice(0,7));
            }
            if(previousDiscount)root.querySelector('#ledgerDiscountForm')?.replaceWith(previousDiscount);
        }
        for(const form of root.querySelectorAll('#ledgerPaymentForm,#ledgerDiscountForm,#ledgerAnnualDiscount')){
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
    function openCashAmount(g){
        if(student.archived)return;
        if(g.family)return alert('Edit this original family payment in Daily Reports & Entry.');
        if(g.modes.length!==1)return alert('Correct the original payment mode in Daily Reports & Entry first.');
        const dialog=document.createElement('dialog');dialog.className='rf-portal-dialog';dialog.id='ledgerCashAmountDialog';
        dialog.innerHTML='<h2>Edit Entry</h2><p>'+esc(dateLabel(g.payment_date))+' · '+money(g.amount)+' · '+esc(g.modes[0])+'</p><p>The full received amount will be corrected and reallocated. Original receipts remain in cancellation history, no refund is recorded.</p><form><div class="form-group"><label>Amount received (₹)<input name="amount" type="number" required min="0.01" max="9999999999.99" step="0.01" value="'+esc(Number(g.amount).toFixed(2))+'"></label></div><div class="form-group"><label>Correction reason<input name="reason" required maxlength="500"></label></div><p role="status"></p><button class="btn-primary" type="submit">Save Entry</button> <button class="btn-secondary" type="button">Cancel</button></form>';
        document.body.append(dialog);dialog.addEventListener('close',()=>dialog.remove(),{once:true});
        const form=dialog.querySelector('form'),cancel=form.querySelector('[type=button]'),save=form.querySelector('[type=submit]'),status=form.querySelector('[role=status]'),version=openVersion,type=ledgerType;
        cancel.onclick=()=>dialog.close();
        form.onsubmit=async e=>{
            e.preventDefault();if(version!==openVersion)return dialog.close();
            const newAmount=form.elements.amount.value,reason=form.elements.reason.value.trim();
            if(!reason||Number(newAmount)<=0)return;
            if(Math.round(Number(newAmount)*100)===Math.round(Number(g.amount)*100))return dialog.close();
            const unlock=lockLedgerWrite();if(!unlock)return;
            save.disabled=cancel.disabled=true;dialog.oncancel=e=>e.preventDefault();status.textContent='Saving…';++loadVersion;
            try{
                await api(ledgerPath()+encodeURIComponent(student.id)+'/original-payments/'+encodeURIComponent(g.id)+'/amount',{method:'PUT',headers:{'Content-Type':'application/json'},body:JSON.stringify({kind:type,studentId:String(student.id),year:g.academic_year,mode:g.modes[0],previousMode:g.modes[0],amount:g.amount,newAmount,reason,receipts:g.receipts.map(r=>({receipt:r.receipt_no,version:r.version}))})});
                if(version===openVersion){await refreshDerivedBalances();if(version===openVersion)renderMonth({keepPayment:true,keepDiscount:true});}
                notifyActivity();void refreshRegister(type);dialog.close();alert('Payment amount updated successfully.');
            }catch(err){status.textContent=err.message||'Unable to correct amount.';save.disabled=cancel.disabled=false;dialog.oncancel=null;}finally{unlock();}
        };
        dialog.showModal();
    }
    async function deleteOriginal(g){
        if(student.archived)return;
        const label=money(g.amount)+' on '+dateLabel(g.payment_date);
        if(!confirm('Delete the entire payment of '+label+(annualYear(g.academic_year)?' and all linked original receipts?':' and ALL its month allocations?')+' This reduces actual collections. Original receipts and vouchers will be archived.'))return;
        const reason='Payment cancelled from Payment History';
        const version=openVersion,type=ledgerType,unlock=lockLedgerWrite();if(!unlock)return;
        ++loadVersion;
        try{
            await api(ledgerPath()+encodeURIComponent(student.id)+'/original-payments/'+encodeURIComponent(g.id),{method:'DELETE',headers:{'Content-Type':'application/json'},body:JSON.stringify({reason,amount:g.amount,receipts:g.receipts.map(r=>String(r.id))})});
            if(version===openVersion){
                const ids=new Set(g.receipts.map(r=>String(r.id)));
                data.payments=data.payments.filter(p=>!ids.has(String(p.id)));
                data.cash_groups=(data.cash_groups||[]).filter(x=>String(x.id)!==String(g.id));
                await refreshDerivedBalances();if(version===openVersion)renderMonth({keepPayment:true,keepDiscount:true});
            }
            notifyActivity();void refreshRegister(type);alert(annualYear(g.academic_year)?'Original payment cancelled. Annual balance updated.':'Original payment and all month allocations deleted.');
        }catch(e){alert(e.message||'Unable to delete original payment.');}finally{unlock();}
    }
    function openMoveAllocation(id,fromMonth,amount){
        if(student.archived||document.getElementById('ledgerMoveDialog'))return;
        const y=data.years.find(x=>x.academic_year===year),balances=ledgerType==='school'?y?.late_fee_months:y?.monthly_balances?.months;
        const choices=(balances||[]).filter(m=>m.month!==fromMonth&&Number(ledgerType==='school'?m.regular_due:m.due)>=amount);
        const version=openVersion,type=ledgerType,dialog=document.createElement('dialog');
        dialog.id='ledgerMoveDialog';dialog.className='rf-portal-dialog';
        dialog.innerHTML='<h2>Move fee allocation</h2><p>Remove '+money(amount)+' from '+esc(fullMonthLabel(fromMonth))+' and adjust it in another month. Actual cash received, receipt number and payment date will not change. Overdue balances and applicable late fees may recalculate.</p><form id="ledgerMoveForm"><div class="form-group"><label for="ledgerMoveMonth">Adjust to month</label><select id="ledgerMoveMonth" name="toMonth" required><option value="">Choose month</option>'+choices.map(m=>'<option value="'+esc(m.month)+'">'+esc(fullMonthLabel(m.month))+' · Due '+money(type==='school'?m.regular_due:m.due)+'</option>').join('')+'</select></div>'+(!choices.length?'<p>No other month has enough pending fee for this allocation.</p>':'')+'<div class="form-group"><label for="ledgerMoveReason">Reason</label><input id="ledgerMoveReason" name="reason" required maxlength="500" placeholder="Reason for moving allocation"></div><p role="status" id="ledgerMoveStatus"></p><div style="display:flex;gap:8px;flex-wrap:wrap"><button type="submit" class="btn-primary" '+(!choices.length?'disabled':'')+'>Move allocation</button><button type="button" class="btn-secondary" id="ledgerMoveCancel">Cancel</button></div></form>';
        document.body.append(dialog);
        dialog.addEventListener('close',()=>dialog.remove(),{once:true});
        dialog.querySelector('#ledgerMoveCancel').onclick=()=>dialog.close();
        dialog.querySelector('form').onsubmit=async e=>{
            e.preventDefault();if(version!==openVersion)return dialog.close();
            const form=e.currentTarget,toMonth=form.elements.toMonth.value,reason=form.elements.reason.value.trim(),button=form.querySelector('[type=submit]');
            if(!toMonth||!reason)return;
            const unlock=lockLedgerWrite();if(!unlock)return;
            button.disabled=true;dialog.querySelector('#ledgerMoveCancel').disabled=true;const status=dialog.querySelector('#ledgerMoveStatus');status.textContent='Saving…';++loadVersion;
            try{
                await api(ledgerPath()+encodeURIComponent(student.id)+'/payments/'+encodeURIComponent(id)+'/allocation',{method:'PATCH',headers:{'Content-Type':'application/json'},body:JSON.stringify({fromMonth,toMonth,amount,reason})});
                if(version===openVersion){await refreshDerivedBalances();if(version===openVersion)renderMonth({keepPayment:true,keepDiscount:true});}
                notifyActivity();void refreshRegister(type);dialog.close();alert('Fee allocation moved. Actual payment is unchanged.');
            }catch(err){status.textContent=err.message||'Unable to move allocation.';button.disabled=false;dialog.querySelector('#ledgerMoveCancel').disabled=false;}finally{unlock();}
        };
        dialog.showModal();
    }
    async function deletePayment(paymentId,state='CANCELLED') {
        if(student.archived)return;
        const payment = data.payments.find((p) => String(p.id) === String(paymentId));
        if (!payment) return;
        const label = money(payment.original_amount??payment.amount) + ' on ' + dateLabel(payment.payment_date);
        const action=state==='REFUNDED'?'Record a full refund for':'Cancel';
        const reason=state==='REFUNDED'?prompt(action+' '+label+'? Enter a reason. The original receipt and voucher will be archived.')?.trim():'Payment cancelled from Payment History';
        if(!reason||!confirm(action+' the entire receipt of '+label+'? This will reduce collections and recalculate '+(annualYear(payment.academic_year)?'the annual balance':'monthly fee adjustments')+'. The original receipt and voucher will be archived.'))return;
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
                data.cash_groups=(data.cash_groups||[]).filter(g=>!g.receipts.some(r=>String(r.id)===String(paymentId)));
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
                keepDiscount:!!root.querySelector('#ledgerDiscountForm[data-dirty], #ledgerAnnualDiscount[data-dirty]')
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
                ...(!annualYear(activeYear)&&activeMonth!=='late'&&d.get('paymentComponent')!=='late_fee'?{billingMonth:monthStart().slice(0,7)}:type==='school'&&!annualYear(activeYear)&&!transportAmount&&d.get('paymentComponent')!=='late_fee'?{billingMonth:'auto'}:{}),
                ...(type==='school'&&!annualYear(activeYear)&&!transportAmount&&d.get('paymentComponent')!=='late_fee'?{autoBulk:true}:{}),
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
                if(annualYear(activeYear))month='annual';
                const old=data.years.find(y=>y.academic_year===activeYear);
                if(old)old.academic_year=year;
                for(const receipt of result.payments||[result.payment]){const {voucher_data,...record}=receipt;
                record.hasVoucher=!!(record.hasVoucher||voucher_data);
                data.payments=data.payments.filter(p=>String(p.id)!==String(record.id));data.payments.push(record);}
                const received=result.payments||[result.payment],ids=new Set(received.map(p=>String(p.id)));
                const provisional={id:String(received.at(-1).id),academic_year:year,payment_date:result.payment.payment_date,payment_time:result.payment.payment_time,amount:sumMoney(received),original_total:result.batch?.total||null,modes:[...new Set(received.map(p=>p.payment_mode))],receipts:received.map(p=>({id:String(p.id),amount:Number(p.amount),receipt_no:p.receipt_no})),allocations:received.flatMap(p=>p.payment_component==='late_fee'&&result.batch?.lateMonths?.length?result.batch.lateMonths.map(a=>({...a,id:String(p.id),component:'late_fee'})): [{id:String(p.id),month:p.billing_month||null,amount:Number(p.amount),component:p.payment_component||'regular'}])};
                data.cash_groups=[provisional,...(data.cash_groups||[]).filter(g=>!g.receipts.some(r=>ids.has(String(r.id))))];
                delete data.monthly_receipts;
                // These balances are derived from all receipts; stale values
                // must not be presented as fresh. Keep the confirmed cash row
                // visible and reconcile without blocking new drafts or folders.
                if(old){delete old.monthly_balances;delete old.late_fee_months;if(annualYear(activeYear)){delete old.annual_balance;const latePaid=sumMoney(forYear(year).filter(p=>p.payment_component==='late_fee'));old.late_fee_due=Math.max(0,Math.round((Number(old.late_fee||0)-latePaid)*100)/100);}}
                if(version===openVersion)renderMonth({keepDiscount:!!root.querySelector('#ledgerDiscountForm[data-dirty], #ledgerAnnualDiscount[data-dirty]')});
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
        const receipts=(Array.isArray(p)?p:[p]).map(x=>({...x,type:context.type==='transport'||x.transportPart?'transport':'school'}));
        return window.rfProfessionalReceipt(receipts,{window:w});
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
            const current=data.years.find(y=>y.academic_year.slice(0,4)===String(window.rfCalendar.startYear()));
            if(current&&annualYear(current.academic_year)){year=current.academic_year;month='annual';renderMonth();}
            else renderYears();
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
