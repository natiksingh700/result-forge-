(() => {
    'use strict';
    const $ = (id) => document.getElementById(id);
    const esc = (v) =>
        String(v ?? '').replace(
            /[&<>"']/g,
            (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c],
        );
    const userKey = () => sessionStorage.getItem('currentUser') || 'default';
    const templateKey = () => 'resultForgeAdmitClassTemplates_' + userKey();
    const savedAdmitKey = () => 'resultForgeSavedAdmitCards_' + userKey();
    function mergeCards(imported) {
        const cards=savedAdmit(),ids=new Set(cards.map(card=>card.id));
        let retained=0;
        for(const card of imported) {
            if(!card?.id)continue;
            if(ids.has(card.id)||cards.some(current=>rfStudents.sameAdmitCardIdentity(current,card))){retained++;continue;}
            cards.push(card);ids.add(card.id);
        }
        schoolState.set('cards',cards);
        return retained;
    }
    const savedAdmit = () => {
        try {
            return JSON.parse(schoolState.getItem(savedAdmitKey()) || '[]');
        } catch (_) {
            return [];
        }
    };
    const db = () => rfStudents.getDb();
    const extraScope=()=>['uniform','exam','material'].includes(scope);
    const extraTitle=()=>({uniform:'Uniform Fee',exam:'Examination Fee',material:'Material Fee'})[scope];
    const extraRequest=async(path,method='GET',body)=>{
        const r=await fetch('/api/extra-fees/'+path,{method,headers:{Authorization:'Bearer '+sessionStorage.getItem('authToken'),'Content-Type':'application/json'},body:body===undefined?undefined:JSON.stringify(body)});
        const j=await r.json();if(!r.ok)throw Error(j.error||'Fee transfer failed.');return j;
    };
    const feePath=()=>scope==='transport'?'/api/transport-ledger/':'/api/fee-ledger/';
    const feeTitle=()=>scope==='transport'?'Transportation Fee':'Fee';
    const saveDb = async (rows) => {
        if (!(await rfStudents.saveDb(rows))) throw Error('Student import failed.');
        rfStudents.renderDbTable();
    };
    const download = (name, data, type) => {
        const blob = new Blob([data], { type }),
            url = URL.createObjectURL(blob),
            a = document.createElement('a');
        a.href = url;
        a.download = name;
        document.body.appendChild(a);
        a.click();
        a.remove();
        setTimeout(() => URL.revokeObjectURL(url), 2000);
    };
    const readFile = (file) =>
        new Promise((resolve, reject) => {
            const r = new FileReader();
            r.onload = () => resolve(r.result);
            r.onerror = () => reject(r.error || Error('File read failed'));
            if (file.name.toLowerCase().endsWith('.json')) r.readAsText(file);
            else if (file.name.toLowerCase().endsWith('.csv')) r.readAsText(file);
            else r.readAsArrayBuffer(file);
        });
    const parseFile = async (file) => {
        if(file.name.toLowerCase().endsWith('.pdf')&&file.size>12*1024*1024)throw Error('Choose a PDF under 12 MB. Split larger files before review.');
        const ext = file.name.split('.').pop().toLowerCase(),
            raw = await readFile(file);
        if (ext === 'json') return { format: 'json', data: JSON.parse(raw) };
        if(ext==='pdf')return await extractPdf(raw);
        if (!['csv', 'xlsx', 'xls'].includes(ext))
            throw Error('Supported import formats: JSON, CSV, XLSX, XLS and text-based PDF.');
        if (typeof XLSX === 'undefined') throw Error('Excel import library is not available.');
        const wb = XLSX.read(raw, ext === 'csv' ? { type: 'string', raw: true } : { type: 'array' });
        const sheets = {};
        wb.SheetNames.forEach(
            (n) => (sheets[n] = XLSX.utils.sheet_to_json(wb.Sheets[n], { defval: '', raw: false,dateNF:'yyyy-mm-dd' })),
        );
        return { format: ext, sheets };
    };
    async function extractPdf(raw){
        const originalScope=scope,destination=$('rfTransferStudent').value;
        if(!window.rfTransferPreview.fieldsByScope[originalScope])throw Error('This section only supports structured imports.');
        if(['fees','transport','uniform','exam','material'].includes(originalScope)&&!destination)throw Error('Select the destination student first.');
        $('rfTransferHint').textContent='Extracting searchable text locally. No document is uploaded…';
        let task;
        try{
            const pdfjs=await import('/pdf-reader/pdf.mjs?v=4.10.38');
            pdfjs.GlobalWorkerOptions.workerSrc='/pdf-reader/pdf.worker.mjs?v=4.10.38';
            task=pdfjs.getDocument({data:new Uint8Array(raw),isEvalSupported:false,disableFontFace:true,useSystemFonts:false,stopAtErrors:true,enableXfa:false});
            const pdf=await task.promise;
            if(pdf.numPages>50)throw Error('Review up to 50 pages per PDF. Split larger documents.');
            const pages=[];
            let totalItems=0;
            for(let i=1;i<=pdf.numPages;i++){
                $('rfTransferHint').textContent='Reading PDF page '+i+' of '+pdf.numPages+'…';
                const page=await pdf.getPage(i),content=await page.getTextContent();
                totalItems+=content.items.length;
                if(totalItems>60000)throw Error('This PDF has too much text to review in one import. Split it into smaller documents.');
                pages.push(window.rfTransferPreview.groupPdfLines(content.items));
                page.cleanup();
            }
            if(pages.some(page=>!page.length))throw Error('Some pages have no searchable text. Scanned/image PDF OCR is not supported; use the original CSV/XLSX or a verified text PDF.');
            const result=await reviewPdf(window.rfTransferPreview.suggestPdfTable(pages,originalScope),originalScope,destination);
            if(!result)return null;
            if(originalScope!==scope||destination!==$('rfTransferStudent').value)throw Error('Selection changed during review. Choose the file again.');
            const rows=result.map(row=>{
                if(originalScope==='students')return row;
                if(originalScope==='admit')return {...row,className:row.classSection,session:row.academicYear};
                if(originalScope==='routes')return row;
                return {...row,recordType:String(row.recordType||'PAYMENT').toUpperCase().replace(/\s+/g,'_'),
                    feeType:originalScope==='fees'?'school':originalScope,studentId:destination,
                    amount:row.amount==null?'':String(row.amount).replace(/[₹,\s]/g,''),paymentTime:row.paymentTime?.slice(0,5)};
            });
            return {format:'pdf',sheets:{'Verified PDF':rows}};
        }catch(error){
            if(error?.name==='PasswordException')throw Error('Password-protected PDF. Unlock the file locally before import.');
            throw error;
        }finally{
            if(task)await task.destroy().catch(()=>{});
            $('rfTransferHint').textContent='PDF extraction is a draft only. Review the original and confirm each import.';
        }
    }
    function reviewPdf(draft,selectedScope,destination){
        return new Promise(resolve=>{
            const dlg=document.createElement('dialog');
            dlg.id='rfPdfReview';dlg.style.cssText='width:min(980px,95vw);border:0;border-radius:16px;padding:20px;max-height:90vh;overflow:auto';
            const add=(tag,text='',parent=dlg)=>{const e=document.createElement(tag);e.textContent=text;parent.append(e);return e;};
            add('h3','PDF Text Extraction · Manual Verification');
            add('p','This is only a draft, not an OCR result or a financial record. Compare every line with the source PDF. Wrapped text, missing columns and page footers may need correction.');
            if(destination)add('p','Destination: '+$('rfTransferStudent').selectedOptions[0]?.textContent+' · '+selectedScope+'.');
            const warnings=add('p',draft.warnings.join(' '));warnings.style.color='#9a570a';
            const source=add('textarea');source.id='rfPdfRaw';source.readOnly=true;source.value=draft.raw;source.rows=8;source.style.cssText='width:100%;white-space:pre;font-family:monospace';
            add('h4','Editable import table (tab-separated). Keep one header row and one row per record.');
            add('p','Expected columns: '+window.rfTransferPreview.fieldsByScope[selectedScope].join(', ')+'. Use the actual data; never invent missing receipts, dates or time.');
            const table=add('textarea');table.id='rfPdfTable';table.value=draft.tsv;table.rows=10;table.wrap='off';table.style.cssText='width:100%;font-family:monospace;white-space:pre';
            table.addEventListener('keydown',e=>{if(e.key==='Tab'){e.preventDefault();table.setRangeText('\t',table.selectionStart,table.selectionEnd,'end');table.dispatchEvent(new Event('input'));}});
            const label=add('label');label.style.cssText='display:flex;align-items:center;gap:8px;margin:12px 0';
            const checked=add('input','',label);checked.type='checkbox';checked.id='rfPdfVerified';
            add('span','I compared every table row against the original PDF and verified all amounts, identities and dates.',label);
            const error=add('p');error.id='rfPdfErrors';error.style.color='#a12525';error.setAttribute('role','alert');
            let errors=[];
            const clear=()=>{checked.checked=false;error.textContent='';};table.addEventListener('input',clear);
            add('button','Cancel').onclick=()=>dlg.close();
            const exportErrors=add('button','Download validation errors');exportErrors.hidden=true;
            exportErrors.onclick=()=>download('pdf-import-errors.txt',errors.join('\n'),'text/plain;charset=utf-8');
            const proceed=add('button','Continue to record preview');proceed.id='rfPdfProceed';proceed.className='btn-primary';
            proceed.onclick=()=>{
                try{
                    const rows=window.rfTransferPreview.parseTsv(table.value,selectedScope);
                    errors=window.rfTransferPreview.pdfValidation(rows,selectedScope,destination);
                    if(errors.length){error.textContent=errors.slice(0,10).join(' • ');exportErrors.hidden=false;checked.checked=false;return;}
                    if(!checked.checked){error.textContent='Confirm that all table rows match the original PDF before proceeding.';return;}
                    resolve(rows);dlg.close();
                }catch(e){error.textContent=e.message;checked.checked=false;}
            };
            dlg.onclose=()=>{dlg.remove();resolve(null);};
            document.body.appendChild(dlg);dlg.showModal();
        });
    }
    const printLabels = {
        studentName:'Student name', classSection:'Class', className:'Class', fatherName:'Father’s name',
        motherName:'Mother’s name', panId:'PAN / PEN ID', admitCardNo:'Admission no.', recordType:'Record type',
        academicYear:'Academic session', paymentDate:'Payment date', paymentTime:'Time', paymentMode:'Payment mode',
        transactionId:'Reference', receiptNo:'Receipt no.', receipt:'Receipt no.', remarks:'Notes',
        uniformItem:'Uniform item', uniformSize:'Size', quantity:'Quantity', materialCategory:'Material category', materialItem:'Material / book',
        examTerm:'Exam term', amount:'Amount (₹)', startDate:'Start date', endDate:'End date', examName:'Exam name'
    };
    const printLabel = key => printLabels[key] || key.replace(/([a-z0-9])([A-Z])/g,'$1 $2').replace(/_/g,' ').replace(/^./,c=>c.toUpperCase());
    // Allocate more room for long references and free text, but never let
    // min-content widths widen the table beyond the printable page.
    const printWeight = key => {
        if (['remarks','transactionId','receiptNo','receipt','materialItem','schedule','description'].includes(key))return 1.65;
        if (['studentName','fatherName','motherName','examName','centre','materialCategory'].includes(key))return 1.3;
        if (['quantity','recordType'].includes(key))return 1.1;
        if (['time','paymentTime','uniformSize','record'].includes(key))return .8;
        return 1;
    };
    const printRows = (title, rows) => {
        const w = window.open('', '_blank', 'width=1100,height=750');
        if (!w) throw Error('Please allow pop-ups for PDF / Print export.');
        const cols = [...new Set(rows.flatMap((r) => Object.keys(r)))].filter(
            (k) => !['voucherData', 'voucher_data'].includes(k),
        );
        const wide=cols.length>6,totalWeight=cols.reduce((n,key)=>n+printWeight(key),0);
        const colgroup=cols.map(key=>'<col style="width:'+(100*printWeight(key)/totalWeight).toFixed(5)+'%">').join('');
        // A4 landscape for wide registers, A4 portrait for short reports.
        // The same fixed layout also fits narrower print dialogs/screens.
        const styles='@page{size:A4 '+(wide?'landscape':'portrait')+';margin:10mm}'+
            '*{box-sizing:border-box}html{margin:0;padding:0}body{margin:0;padding:18px;font:13px/1.3 Arial,sans-serif;color:#172033}'+
            'h1{font-size:20px;line-height:1.25;margin:0 0 12px;overflow-wrap:anywhere}'+
            'table{border-collapse:collapse;table-layout:fixed;width:100%;max-width:100%}'+
            'thead{display:table-header-group}th,td{min-width:0;border:1px solid #aab4c2;padding:5px;text-align:left;vertical-align:top;white-space:pre-wrap;overflow-wrap:anywhere;word-break:normal}'+
            'th{background:#eef2f6;font-weight:700;color:#152842}tr{break-inside:avoid;page-break-inside:avoid}'+
            '@media print{html,body{width:auto;max-width:none;margin:0;padding:0}body{font:'+(wide?'9pt':'10pt')+'/1.27 Arial,sans-serif}'+
            'h1{font-size:16pt;margin:0 0 3mm;break-after:avoid}th,td{padding:1.25mm}th{print-color-adjust:exact;-webkit-print-color-adjust:exact}}';
        w.document.write(
            '<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>' +
                esc(title) +
                '</title><style>'+styles+'</style></head><body><h1>' +
                esc(title) +
                '</h1><table><colgroup>'+colgroup+'</colgroup><thead><tr>' +
                cols.map((k) => '<th scope="col" data-column="'+esc(k)+'">' + esc(printLabel(k)) + '</th>').join('') +
                '</tr></thead><tbody>' +
                rows
                    .map((r) => '<tr>' + cols.map((k) => '<td data-column="'+esc(k)+'">' + esc(r[k] ?? '') + '</td>').join('') + '</tr>')
                    .join('') +
                '</tbody></table></body></html>',
        );
        w.document.close();
        w.onload = () => w.print();
    };
    const rowsToFile = (rows, format, name) => {
        if(format==='pdf')return printRows(name,rows);
        if (format === 'json') return download(name + '.json', JSON.stringify(rows, null, 2), 'application/json');
        if (typeof XLSX === 'undefined') throw Error('Excel export library is not available.');
        const ws = XLSX.utils.json_to_sheet(rows);
        const wb = XLSX.utils.book_new();
        XLSX.utils.book_append_sheet(wb, ws, 'Data');
        if (format === 'csv') download(name + '.csv', XLSX.utils.sheet_to_csv(ws), 'text/csv;charset=utf-8');
        else XLSX.writeFile(wb, name + '.xlsx');
    };
    let modal = null,
        scope = 'students', backupBusy=false;
    function ensureModal() {
        if (modal) return modal;
        modal = document.createElement('div');
        modal.id = 'rfTransferModal';
        modal.style.cssText =
            'position:fixed;inset:0;background:rgba(15,23,42,.62);z-index:100000;display:none;align-items:center;justify-content:center;padding:16px;';
        modal.innerHTML =
            '<div style="background:var(--surface,#fff);color:var(--text-primary,#172033);width:min(620px,100%);max-height:90vh;overflow:auto;border-radius:16px;padding:22px;box-shadow:0 20px 70px #0005;"><div style="display:flex;justify-content:space-between;align-items:center;gap:12px;"><h2 style="margin:0;">Import / Export Center</h2><button type="button" id="rfTransferClose" class="btn-secondary">✕</button></div><p style="color:var(--text-muted);margin:8px 0 18px;">Choose what you want to transfer and select your preferred file format. Import reads the source file structure and keeps available columns.</p><div class="form-group"><label>Data section</label><select id="rfTransferScope"><option value="all">Complete School Backup (JSON)</option><option value="students">Student Database + Results + Student Fee Fields</option><option value="fees">School Fee Transactions</option><option value="transport">Transportation Fee Transactions</option><option value="uniform">Uniform Fee Transactions</option><option value="exam">Examination Fee Transactions</option><option value="material">Material Fee Transactions</option><option value="admit">Admit Card Exam Templates</option><option value="routes">Transport Route Rates</option><option value="register">Combined Fee Register / Outstanding</option><option value="collection">Collection Report (cash basis)</option></select></div><div class="form-group" id="rfTransferStudentWrap"><label>Select Student (Fee Transactions)</label><select id="rfTransferStudent"></select></div><div class="form-group"><label>File format</label><select id="rfTransferFormat"><option value="xlsx">Excel Workbook (.xlsx)</option><option value="csv">CSV (.csv)</option><option value="json">JSON Full Backup (.json)</option><option value="pdf">PDF / Print (text import review)</option></select></div><div class="form-group"><label>Import file</label><input id="rfTransferFile" type="file" accept=".json,.csv,.xlsx,.xls,.pdf"></div><div style="display:flex;gap:9px;flex-wrap:wrap;margin-top:16px;"><button type="button" class="btn-primary" id="rfTransferExport">Export Selected Data</button><button type="button" class="btn-secondary" id="rfTransferImport">Import File</button></div><p id="rfTransferHint" role="status" aria-live="polite" style="font-size:12px;color:var(--text-muted);margin:12px 0 0;">Import supports JSON, CSV, XLSX, XLS and verified text-based PDF.</p></div>';
        document.body.appendChild(modal);
        modal.querySelector('#rfTransferClose').onclick = close;
        modal.addEventListener('click', (e) => {
            if (e.target === modal) close();
        });
        modal.querySelector('#rfTransferScope').onchange = (e) => {
            scope = e.target.value;
            sync();
        };
        modal.querySelector('#rfTransferFormat').onchange = () => {
            if(extraScope()){$('rfTransferImport').disabled=$('rfTransferStudent').disabled||$('rfTransferStudent').selectedOptions[0]?.dataset.archived==='yes';}
        };
        modal.querySelector('#rfTransferExport').onclick = exportData;
        const sample=document.createElement('button');
        sample.id='rfLedgerSample';sample.textContent='Download sample CSV';sample.type='button';
        sample.onclick=()=>{
            const fields=window.rfTransferPreview.fieldsByScope[scope]||[];
            if(fields.length)download(scope+'-template.csv',fields.join(',')+'\r\n','text/csv;charset=utf-8');
        };
        modal.querySelector('#rfTransferImport').after(sample);
        const options=document.createElement('div');options.id='rfTransferReportOptions';options.hidden=true;
        options.innerHTML='<label>Session start year <input id="rfTransferPeriodYear" type="number" min="1000" max="9998"></label><label>From <input id="rfTransferFrom" type="date"></label><label>To <input id="rfTransferTo" type="date"></label>';
        $('rfTransferScope').parentElement.after(options);
        $('rfTransferPeriodYear').value=window.rfCalendar.startYear();
        $('rfTransferFrom').value=window.rfCalendar.startDate(window.rfCalendar.startYear());
        $('rfTransferTo').value=new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Kolkata',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date());
        modal.querySelector('#rfTransferImport').onclick = importData;
        return modal;
    }
    function close() {
        if (modal&&!backupBusy) modal.style.display = 'none';
    }
    let pickerSeq=0;
    async function sync(preferredStudent) {
        if (!modal) return;
        scope = modal.querySelector('#rfTransferScope').value;
        modal.querySelector('#rfTransferStudentWrap').style.display = ['fees','transport','uniform','exam','material'].includes(scope) ? 'block' : 'none';
        const sel = modal.querySelector('#rfTransferStudent'),
            current = preferredStudent??sel.value;
        const generation=++pickerSeq;
        const isExtra=extraScope(),selectedScope=scope;
        const exportBtn=$('rfTransferExport'),importBtn=$('rfTransferImport');
        exportBtn.disabled=importBtn.disabled=isExtra;
        sel.disabled=isExtra;
        sel.innerHTML =
            '<option value="">-- Choose Student --</option>' +
            db()
                .map(
                    (s) =>
                        '<option value="' +
                        esc(s.id) +
                        '">' +
                        esc(s.studentName) +
                        ' · ' +
                        esc(s.classSection) +
                        '</option>',
                )
                .join('');
        if (db().some((s) => String(s.id) === current)) sel.value = current;
        const fmt = modal.querySelector('#rfTransferFormat');
        [...fmt.options].forEach((o) => {
            o.disabled = scope === 'all' && o.value !== 'json';
        });
        if (scope === 'all') fmt.value = 'json';
        else if (fmt.selectedOptions[0]?.disabled) fmt.value = 'xlsx';
        $('rfLedgerSample').hidden=!window.rfTransferPreview.fieldsByScope[scope];
        const readOnly=['register','collection'].includes(scope);
        importBtn.disabled=readOnly||isExtra;
        $('rfTransferFile').disabled=readOnly;
        $('rfTransferReportOptions').hidden=!readOnly&&scope!=='routes';
        $('rfTransferPeriodYear').parentElement.hidden=scope==='collection';
        $('rfTransferFrom').parentElement.hidden=scope!=='collection';
        $('rfTransferTo').parentElement.hidden=scope!=='collection';
        modal.querySelector('#rfTransferFile').value = '';
        if(isExtra){
            sel.replaceChildren(new Option('Loading students…',''));
            $('rfTransferHint').textContent='Loading students and archived fee ledgers…';
            try{
                const r=await extraRequest(selectedScope+'/transfer-students');
                if(generation!==pickerSeq||scope!==selectedScope)return;
                sel.replaceChildren(new Option('-- Choose Student --',''),...r.students.map(x=>{
                    const o=new Option(x.name+' · '+(x.class||'—')+(x.admission?' · '+x.admission:'')+(x.archived?' · Archived (export only)':''),x.id);o.dataset.archived=x.archived?'yes':'no';return o;
                }));
                if(r.students.some(x=>String(x.id)===String(current)))sel.value=current;
                sel.disabled=false;exportBtn.disabled=false;
                const onSelection=()=>{importBtn.disabled=sel.selectedOptions[0]?.dataset.archived==='yes';};
                onSelection();sel.onchange=onSelection;
                $('rfTransferHint').textContent='Export or import this student’s '+extraTitle()+' across all academic sessions. Existing identical receipts are skipped. Archived ledgers are export only. Use JSON for large vouchers. PDF imports require verified original receipt details.';
            }catch(e){if(generation===pickerSeq){$('rfTransferHint').textContent=e.message;sel.replaceChildren(new Option('Unable to load students',''));}}
        }else{
            $('rfTransferHint').textContent=readOnly?'Calculated reports are export only. Import underlying receipts/openings/discounts rather than overwriting calculated totals.':'Import supports JSON, CSV, XLSX, XLS and verified text-based PDF.';
            sel.onchange=null;
        }
    }
    window.openResultForgeTransfer = (which = 'students', studentId) => {
        if(backupBusy)return;
        ensureModal();
        scope = which;
        modal.querySelector('#rfTransferScope').value = which;
        sync(studentId);
        modal.style.display = 'flex';
    };
    function templates() {
        try {
            return JSON.parse(schoolState.getItem(templateKey()) || '{}');
        } catch (_) {
            return {};
        }
    }
    function templateRows() {
        return Object.entries(templates()).map(([className, t]) => ({
            className,
            ...t,
            schedule: JSON.stringify(t.schedule || []),
        }));
    }
    const extraRows=payload=>[
        ...payload.payments.map(p=>({recordType:'PAYMENT',feeType:payload.feeType,studentId:payload.student.id,academicYear:p.academic_year,
            paymentDate:String(p.payment_date).slice(0,10),paymentTime:p.payment_time,amount:p.amount,paymentMode:p.payment_mode,
            transactionId:p.transaction_id||'',remarks:p.remarks||'',receiptNo:p.receipt_no,voucherData:p.voucher_data||'',
            ...(payload.feeType==='uniform'?{uniformItem:p.uniform_item,uniformSize:p.uniform_size,quantity:p.quantity}:payload.feeType==='exam'?{examTerm:p.exam_term}:{materialCategory:p.material_category,materialItem:p.material_item,quantity:p.quantity}),
            studentSnapshot:JSON.stringify(p.student_snapshot)})),
        ...payload.amounts.map(a=>({recordType:payload.feeType==='material'?'MATERIAL_BALANCE':'EXAM_FEE',feeType:payload.feeType,studentId:payload.student.id,academicYear:a.academic_year,examTerm:a.exam_term,amount:a.amount})),
        ...payload.catalog.flatMap(c=>[ {recordType:'CATALOG',feeType:payload.feeType,studentId:payload.student.id,materialCategory:c.name,materialItem:''},...c.items.map(item=>({recordType:'CATALOG',feeType:payload.feeType,studentId:payload.student.id,materialCategory:c.name,materialItem:item}))])
    ];
    async function exportExtra(fmt){
        const selectedType=scope,title=extraTitle(),id=$('rfTransferStudent').value;if(!id)throw Error('Select a student first.');
        const payload=await extraRequest(selectedType+'/'+encodeURIComponent(id)+'/export');
        const name='result-forge-'+selectedType+'-fee-'+id;
        if(fmt==='json')return download(name+'.json',JSON.stringify(payload,null,2),'application/json');
        const rows=extraRows(payload);
        if(!rows.length)throw Error('No records in this fee ledger. JSON can export an empty ledger.');
        if(fmt==='pdf')return printRows(title+' · '+payload.student.name,rows.map(({voucherData,studentSnapshot,studentId,feeType,...row})=>row));
        if(rows.some(row=>Object.values(row).some(v=>String(v).length>32000)))throw Error('Use JSON to preserve large vouchers and receipt details.');
        rowsToFile(rows,fmt,name);
    }
    const extraDate=value=>{
        const v=String(value??'').trim();if(/^\d{4}-\d{2}-\d{2}/.test(v))return v.slice(0,10);
        const m=v.match(/^(\d{1,2})[\/.-](\d{1,2})[\/.-](\d{4})$/);
        return m?m[3]+'-'+m[2].padStart(2,'0')+'-'+m[1].padStart(2,'0'):v;
    };
    function previewRows(rows,title,notes=''){
        return new Promise(resolve=>{
            const d=document.createElement('dialog');d.id='rfTransferReview';d.style.cssText='width:min(900px,95vw);max-height:85vh;overflow:auto;border:0;border-radius:16px;padding:20px';
            const add=(parent,tag,label='')=>{const n=document.createElement(tag);n.textContent=label;parent.append(n);return n;};
            add(d,'h3',title);add(d,'p',notes);
            const wrap=add(d,'div');wrap.style.cssText='overflow:auto;max-height:45vh';
            const table=add(wrap,'table'),head=add(table,'tr');
            const headers=[...new Set(rows.flatMap(Object.keys))].filter(k=>!['voucherData','voucher_data','studentSnapshot','student_snapshot'].includes(k));
            for(const h of headers)add(head,'th',printLabel(h));
            let cursor=0;
            const more=add(d,'button','Show more rows');
            function render(){for(const row of rows.slice(cursor,cursor+50)){const tr=add(table,'tr');for(const h of headers){const v=row[h];add(tr,'td',typeof v==='object'?JSON.stringify(v):String(v??''));}}cursor+=50;more.hidden=cursor>=rows.length;}
            more.onclick=render;render();
            const downloadBtn=add(d,'button','Download review as CSV');downloadBtn.onclick=()=>rowsToFile(rows.map(r=>Object.fromEntries(headers.map(h=>[h,typeof r[h]==='object'?JSON.stringify(r[h]):r[h]]))),'csv','import-preview');
            add(d,'button','Cancel').onclick=()=>d.close();
            const proceed=add(d,'button','Confirm these records');proceed.className='btn-primary';proceed.onclick=()=>{resolve(true);d.close();};
            d.onclose=()=>{d.remove();resolve(false);};document.body.appendChild(d);d.showModal();
        });
    }
    function finalErrors(result){
        const errors=Array.isArray(result.errors)?result.errors:[];
        if(!errors.length)return;
        if(confirm('Some import records were rejected. Download the full validation/error report?'))download('import-errors.txt',errors.join('\n'),'text/plain;charset=utf-8');
    }
    async function importExtra(parsed){
        const selectedType=scope,id=$('rfTransferStudent').value;
        if(!id)throw Error('Select the student whose fee ledger you want to import into.');
        if($('rfTransferStudent').selectedOptions[0]?.dataset.archived==='yes')throw Error('Archived fee ledgers are export only.');
        let payload;
        if(parsed.format==='json'){
            payload=parsed.data;
            if(payload?.type!=='result-forge-extra-fee-ledger'||payload.feeType!==selectedType||String(payload.student?.id)!==id)
                throw Error('Choose the matching fee type and student export.');
        }else{
            const rows=parsed.sheets[Object.keys(parsed.sheets)[0]]||[];
            if(!rows.length||rows.some(r=>r.feeType!==selectedType||String(r.studentId)!==id))throw Error('Choose the matching fee type and student spreadsheet.');
            payload={feeType:selectedType,student:{id},payments:[],amounts:[],catalog:[]};
            for(const r of rows){
                if(r.recordType==='PAYMENT'){
                    const payment={...r,paymentDate:extraDate(r.paymentDate),paymentTime:r.paymentTime||'12:00',voucherData:r.voucherData||null,
                        ...(r.studentSnapshot?{studentSnapshot:JSON.parse(r.studentSnapshot)}:{})};
                    delete payment.recordType;payload.payments.push(payment);
                }else if(r.recordType==='EXAM_FEE'||r.recordType==='MATERIAL_BALANCE')payload.amounts.push(r);
                else if(r.recordType==='CATALOG')payload.catalog.push({name:r.materialCategory,item:r.materialItem,studentId:r.studentId,student_id:r.student_id});
                else throw Error('Unrecognized fee spreadsheet row: '+r.recordType);
            }
        }
        const payments=payload.payments||[],amounts=payload.amounts||[],catalog=payload.catalog||[];
        if(![payments,amounts,catalog].every(Array.isArray)||!(payments.length+amounts.length+catalog.length))throw Error('No records found to import.');
        const prior=await extraRequest(selectedType+'/'+encodeURIComponent(id)+'?compact=1');
        const known=new Set((prior.payments||[]).map(r=>String(r.receipt_no||'').toLowerCase()));
        const preview=[...payments.map(r=>({type:'Payment',session:r.academicYear||r.academic_year,date:r.paymentDate||r.payment_date,time:r.paymentTime||r.payment_time,amount:r.amount,receipt:r.receiptNo||r.receipt_no,mode:r.paymentMode||r.payment_mode,existing:known.has(String(r.receiptNo||r.receipt_no||'').toLowerCase())?'Existing receipt — backend compares':'New or legacy receipt'})),...amounts.map(r=>({type:'Fee setting',session:r.academicYear||r.academic_year,amount:r.amount,term:r.examTerm||r.exam_term})),...catalog.map(r=>({type:'Catalog',...r}))];
        if(!await previewRows(preview,'Review additional fee import · '+preview.length+' records', 'Matching receipt IDs are skipped; conflicting values are rejected. The server validates every record against this school.'))return;
        if(!confirm('Import '+payments.length+' receipts, '+amounts.length+' fee settings and '+catalog.length+' catalog records? Matching receipts will be skipped. Existing changed values will not be overwritten.'))return;
        const result=await extraRequest(selectedType+'/'+encodeURIComponent(id)+'/import','POST',{feeType:selectedType,fee_type:payload.fee_type,student:{id},studentId:payload.studentId,student_id:payload.student_id,payments,amounts,catalog});
        await window.refreshExtraFeeRegister?.(selectedType);
        window.dispatchEvent(new Event('resultForge:activity-updated'));
        alert('Receipts added '+result.added+', skipped '+result.skipped+', rejected '+result.rejected+'. Fee settings added '+result.amounts+', catalog records processed '+result.catalog+'. '+result.errors.slice(0,10).join(' '));
        finalErrors(result);close();
    }
    const apiRead=async path=>{
        const response=await fetch('/api/'+path,{headers:{Authorization:'Bearer '+sessionStorage.getItem('authToken')}});
        const payload=await response.json();if(!response.ok)throw Error(payload.error||'Unable to load export data.');return payload;
    };
    async function exportSummary(fmt){
        const year=Number($('rfTransferPeriodYear').value);
        if(scope==='collection'){
            const from=$('rfTransferFrom').value,to=$('rfTransferTo').value;
            if(!from||!to||from>to)throw Error('Select a valid date range.');
            const report=await apiRead('money-report?from='+encodeURIComponent(from)+'&to='+encodeURIComponent(to));
            const rows=(report.entries||[]).filter(r=>r.source==='fee'&&r.direction==='in').map(r=>({date:r.date,time:r.time,name:r.name,class:r.className,academicYear:r.year,purpose:r.purpose,amount:r.amount,paymentMode:r.mode,reference:r.reference,receiptNo:r.receipt}));
            if(!rows.length)throw Error('No fee collections in this date range.');
            const sum=rows.reduce((n,r)=>n+Math.round(Number(r.amount)*100),0);
            rows.push({purpose:'Total collected',amount:(sum/100).toFixed(2)});
            return rowsToFile(rows,fmt,'Fee collections '+from+' to '+to);
        }
        if(!Number.isInteger(year)||year<1000||year>window.rfCalendar.startYear())throw Error('Choose a valid academic session start year.');
        if(scope==='register'){
            const report=await apiRead('fee-ledger/overview?year='+year);
            const rows=report.students.map(r=>Object.fromEntries(Object.entries(r).filter(([key,v])=>v==null||typeof v!=='object').map(([key,v])=>[key,v])));
            if(!rows.length)throw Error('No fee register rows for this session.');
            return rowsToFile(rows,fmt,'Fee register '+year+'-'+(year+1));
        }
        const report=await apiRead('transport-ledger/register?year='+year);
        const rows=report.rates.filter(r=>Number(r.start_year)===year).map(r=>({routeKey:r.route_key,routeName:r.route_name,academicYear:year+'-'+(year+1),basis:r.basis,rate:r.rate,months:r.basis==='annual'?r.annual_split_months||r.months:r.months,autoOpening:String(r.auto_opening)}));
        if(!rows.length)throw Error('No configured transport route rates for this session.');
        return rowsToFile(rows,fmt,'Transport route rates '+year+'-'+(year+1));
    }
    async function importRoutes(parsed){
        const rows=parsed.format==='json'?parsed.data:parsed.sheets[Object.keys(parsed.sheets)[0]];
        if(!Array.isArray(rows)||!rows.length)throw Error('Choose an exported route rate file or sample template.');
        const mapped=rows.map(r=>({...r,academicYear:String(r.academicYear||''),rate:String(r.rate??''),months:String(r.months??''),autoOpening:String(r.autoOpening??'')}));
        const errors=window.rfTransferPreview.pdfValidation(mapped,'routes');
        if(errors.length){download('route-import-errors.txt',errors.join('\n'),'text/plain');throw Error(errors.slice(0,4).join(' '));}
        if(!await previewRows(mapped,'Review transport route rates','Only missing rates for active current-session routes can be added. Existing different rates are not overwritten.'))return;
        if(!confirm('Import route rates? Existing rates will be retained.'))return;
        const response=await fetch('/api/transport-ledger/routes/import',{method:'POST',headers:{Authorization:'Bearer '+sessionStorage.getItem('authToken'),'Content-Type':'application/json'},body:JSON.stringify({rows:mapped})});
        const result=await response.json();
        if(!response.ok)throw Error(result.error||'Route import failed.');
        alert('Routes added '+result.added+', skipped '+result.skipped+', rejected '+result.rejected+'.');
        finalErrors(result);await window.refreshTransportRegister?.(true);close();
    }
    async function exportData() {
        try {
            const fmt = modal.querySelector('#rfTransferFormat').value;
            if(extraScope()){await exportExtra(fmt);return;}
            if(['register','collection','routes'].includes(scope)){await exportSummary(fmt);return;}
            const freshStudents=scope==='students'?await window.rfStudents.fetchRoster():null;
            if (fmt === 'pdf') {
                if (scope === 'admit') {
                    printRows('Admit Card Class Templates', templateRows());
                    return;
                }
                if (scope === 'students') {
                    const list = freshStudents.map((s) => ({
                        studentName: s.studentName,
                        classSection: s.classSection,
                        fatherName: s.fatherName,
                        motherName: s.motherName,
                        panId: s.panId || '',
                        admitCardNo: s.admitCardNo || '',
                    }));
                    if (!list.length) throw Error('No student data found.');
                    printRows('Student Database', list);
                    return;
                }
                const sid = modal.querySelector('#rfTransferStudent').value;
                if (!sid) throw Error('Select a student first.');
                const tk = sessionStorage.getItem('authToken'),
                    rr = await fetch(feePath() + encodeURIComponent(sid), {
                        headers: tk ? { Authorization: 'Bearer ' + tk } : {},
                    }),
                    pp = await rr.json();
                if (!rr.ok) throw Error(pp.error || 'Unable to export fee history.');
                const rows=[
                    ...pp.years.map(y=>({recordType:'OPENING_BALANCE',academicYear:y.academic_year,openingBalance:y.opening_balance,
                        openingBalanceSource:(scope==='transport'?y.automatic:y.opening_balance_automatic)?'automatic':'manual'})),
                    ...pp.discounts.map(d=>({recordType:'DISCOUNT',academicYear:d.academic_year,month:d.month,amount:d.amount})),
                    ...(pp.charges||[]).map(c=>({recordType:'MONTHLY_FEE',academicYear:c.academic_year,month:c.month,amount:c.amount})),
                    ...pp.payments.map(p=>({recordType:'PAYMENT',academicYear:p.academic_year,paymentDate:String(p.payment_date).slice(0,10),
                        paymentTime:p.payment_time,amount:p.amount,paymentMode:p.payment_mode,billingMonth:p.billing_month||'',manualAllocations:p.manual_allocations?JSON.stringify(p.manual_allocations):'',
                        paymentComponent:p.payment_component||'',transactionId:p.transaction_id||'',receiptNo:p.receipt_no||'',remarks:p.remarks||'',routeAtPayment:p.student_snapshot?.route||''}))
                ];
                printRows(feeTitle()+' Payment History · '+($('rfTransferStudent').selectedOptions[0]?.textContent||''), rows);
                return;
            }
            if (scope === 'all') {
                if (fmt !== 'json')
                    throw Error(
                        'Complete School Backup is available as JSON so all linked data and attachments stay together.',
                    );
                await rfStudents.flush();
                const response=await fetch('/api/school-backup',{headers:{Authorization:'Bearer '+sessionStorage.getItem('authToken')}});
                if(!response.ok){const detail=await response.json().catch(()=>({}));throw Error(detail.error||'School backup export failed.');}
                // Download signed JSON bytes directly, avoiding a second giant
                // object/string in browser memory for backups with vouchers.
                download('result-forge-complete-school-backup.json',await response.blob(),'application/json');
                return;
            }
            if (scope === 'students') {
                const students = freshStudents.map(s=>s.admissionDatePrecision==='month'?{...s,admissionDate:s.admissionDate?.slice(0,7)}:s);
                if (!students.length) throw Error('No student data found.');
                if (fmt === 'json')
                    download(
                        'result-forge-full-backup.json',
                        JSON.stringify(
                            {
                                type: 'result-forge-student-backup',
                                version: 1,
                                exportedAt: new Date().toISOString(),
                                students,
                                savedAdmitCards: savedAdmit(),
                                classFeeDefaults: JSON.parse(
                                    schoolState.getItem('resultForgeClassFees_' + userKey()) || '{}',
                                ),
                                classAdmissionFeeDefaults: schoolState.data.admissionFees || {},
                                admitTemplates: templates(),
                                institution: Object.fromEntries(
                                    [
                                        'instName',
                                        'instTagline',
                                        'instAffiliation',
                                        'boardSelect',
                                        'instAddress',
                                        'instPhone',
                                        'instEmail',
                                        'instWebsite',
                                    ].map((k) => [k, localStorage.getItem(k + '_' + userKey()) || '']),
                                ),
                                logo: localStorage.getItem('logoImg_' + userKey()) || '',
                                principalSignature: localStorage.getItem('principalSig_' + userKey()) || '',
                                removeLogoBackground:
                                    localStorage.getItem('removeLogoBgBtn_' + userKey()) || 'false',
                            },
                            null,
                            2,
                        ),
                        'application/json',
                    );
                else {
                    const rows = students.map(({ user_email, ...row }) =>
                        Object.fromEntries([
                            ['rfFormat', 'student-v2'],
                            ...Object.entries(row).map(([k, v]) => [
                                k,
                                typeof v === 'object' ? JSON.stringify(v) : v,
                            ]),
                        ]),
                    );
                    if (rows.some((row) => Object.values(row).some((v) => String(v).length > 32000)))
                        throw Error('Choose JSON to preserve large student records.');
                    rowsToFile(rows, fmt, 'result-forge-students');
                }
            } else if (scope === 'admit') {
                const rows = templateRows();
                if (fmt === 'json')
                    download(
                        'result-forge-admit-backup.json',
                        JSON.stringify(
                            {
                                type: 'result-forge-admit-backup',
                                templates: templates(),
                                savedAdmitCards: savedAdmit(),
                            },
                            null,
                            2,
                        ),
                        'application/json',
                    );
                else {
                    rowsToFile(rows, fmt, 'result-forge-admit-card-templates');
                    const archive = savedAdmit().map((r) => ({
                        examName: r.examName || '',
                        session: r.session || '',
                        className: r.className || '',
                        studentName: r.name || '',
                        fatherName: r.fatherName || '',
                        admitCardNo: r.admitCardNo || '',
                        savedAt: r.savedAt || '',
                    }));
                    if (archive.length) rowsToFile(archive, fmt, 'result-forge-saved-admit-card-index');
                }
            } else {
                const id = modal.querySelector('#rfTransferStudent').value;
                if (!id) throw Error('Select a student first.');
                const token = sessionStorage.getItem('authToken'),
                    r = await fetch(feePath() + encodeURIComponent(id), {
                        headers: token ? { Authorization: 'Bearer ' + token } : {},
                    }),
                    payload = await r.json();
                if (!r.ok) throw Error(payload.error || 'Unable to export fee history.');
                const payments = payload.payments || [],
                    years = payload.years || [];
                const student = db().find((s) => String(s.id) === String(id));
                if (fmt === 'json')
                    download(
                        (scope==='transport'?'transport-ledger-':'fee-ledger-') + id + '.json',
                        JSON.stringify(
                            {
                                type: scope==='transport'?'result-forge-transport-ledger':'result-forge-fee-ledger',
                                discounts: payload.discounts,
                                ...(scope==='transport'?{charges:payload.charges||[]}:{}),
                                student: {
                                    id,
                                    studentName: student?.studentName,
                                    classSection: student?.classSection,
                                },
                                years,
                                payments,
                            },
                            null,
                            2,
                        ),
                        'application/json',
                    );
                else {
                    if (payments.some((p) => p.voucher_data?.length > 32000))
                        throw Error('Use JSON for large vouchers to preserve the attachment.');
                    const rows = [
                        ...(scope==='transport'?(payload.charges||[]).map(c=>({recordType:'MONTHLY_FEE',academicYear:c.academic_year,month:c.month,amount:c.amount})):[]),
                        ...payload.discounts.map((d) => ({
                            recordType: 'DISCOUNT',
                            academicYear: d.academic_year,
                            month: d.month,
                            amount: d.amount,
                        })),
                        ...years.map((y) => ({
                            recordType: 'OPENING_BALANCE',
                            academicYear: y.academic_year,
                            openingBalance: Number(y.opening_balance || 0),
                            openingBalanceSource:scope==='transport'?(y.automatic?'automatic':'manual'):(y.opening_balance_automatic?'automatic':'manual'),
                            paymentDate: '',
                            paymentTime: '',
                            amount: '',
                            paymentMode: '',
                            transactionId: '',
                            remarks: 'Opening balance',
                        })),
                        ...payments.map((p) => ({
                            recordType: 'PAYMENT',
                            academicYear: p.academic_year,
                            paymentDate: String(p.payment_date).slice(0, 10),
                            paymentTime: p.payment_time,
                            amount: Number(p.amount),
                            paymentMode: p.payment_mode,
                            billingMonth:p.billing_month||'',manualAllocations:p.manual_allocations?JSON.stringify(p.manual_allocations):'',
                            ...(scope==='transport'?{}:{paymentComponent:p.payment_component||'regular'}),
                            transactionId: p.transaction_id || '',
                            remarks: p.remarks || '',
                            receiptNo: p.receipt_no || '',
                            voucherData: p.voucher_data || '',
                            studentSnapshot: JSON.stringify(p.student_snapshot??null),
                            ...(scope==='transport'?{routeAtPayment:p.student_snapshot?.route??''}:{}),
                        })),
                    ].map((row) => ({ ...row, studentId: id,feeType:scope==='transport'?'transport':'school' }));
                    rowsToFile(rows, fmt, (scope==='transport'?'transport-fee-transactions-':'fee-transactions-') + id);
                }
            }
        } catch (e) {
            alert(e.message || 'Export failed.');
        }
    }
    const BACKUP_DIRECT_MAX=8*1024*1024,BACKUP_UPLOAD_MAX=96*1024*1024;
    const backupKey=()=> 'rfBackupUpload_'+userKey();
    const stagedState=()=>{try{return JSON.parse(sessionStorage.getItem(backupKey())||'null');}catch{return null;}};
    const saveStaged=state=>sessionStorage.setItem(backupKey(),JSON.stringify(state));
    const backupPause=ms=>new Promise(resolve=>setTimeout(resolve,ms));
    async function backupRequest(path,method,body,timeout=45000){
        // Start and chunks carry stable IDs/offsets; finalization itself is a
        // signed idempotent restore. Retry a lost acknowledgement safely.
        let last;
        for(let attempt=0;attempt<3;attempt++){
            const controller=new AbortController(),timer=setTimeout(()=>controller.abort(),timeout);
            try{
                const r=await fetch('/api/'+path,{method,headers:{Authorization:'Bearer '+sessionStorage.getItem('authToken'),'Content-Type':'application/json'},body:JSON.stringify(body),signal:controller.signal});
                const j=await r.json().catch(()=>({}));
                if(!r.ok)throw Object.assign(Error(j.error||'Backup request failed ('+r.status+').'),{status:r.status});
                return j;
            }catch(e){
                last=e;
                if(e.status&&![408,429,502,503,504].includes(e.status))throw e;
            }finally{clearTimeout(timer);}
            if(attempt<2){$('rfTransferHint').textContent='Backup connection interrupted. Retrying safely…';await backupPause(800*(attempt+1));}
        }
        throw Object.assign(Error((last?.message||'Backup connection interrupted.')+' Choose the same file and retry to resume.'),{retryable:true,status:last?.status});
    }
    async function releaseStage(id){
        if(!id)return;
        // Cleanup is best-effort; the server expires abandoned staging. Never
        // turn a successfully committed restore into a reported failure.
        try{await backupRequest('school-restore/uploads/'+id,'DELETE',undefined,10000);}catch{}
    }
    const chunkBase64=blob=>new Promise((resolve,reject)=>{
        const reader=new FileReader();
        reader.onload=()=>resolve(String(reader.result).slice(String(reader.result).indexOf(',')+1));
        reader.onerror=()=>reject(reader.error||Error('Backup file could not be read.'));
        reader.readAsDataURL(blob);
    });
    async function restoreStagedBackup(file){
        const fingerprint=[file.name,file.size,file.lastModified].join('|');
        let state=stagedState();
        if(state&&state.fingerprint!==fingerprint){
            // A different file must not share offsets with an earlier upload.
            // Recover a lost start acknowledgement before cancelling that stage.
            if(!state.uploadId){
                try{state.uploadId=(await backupRequest('school-restore/uploads','POST',{requestId:state.requestId,totalBytes:state.totalBytes})).uploadId;}catch{}
            }
            await releaseStage(state.uploadId);sessionStorage.removeItem(backupKey());state=null;
        }
        if(!state){state={fingerprint,requestId:crypto.randomUUID(),totalBytes:file.size};saveStaged(state);}
        try{
            const created=await backupRequest('school-restore/uploads','POST',{requestId:state.requestId,totalBytes:state.totalBytes});
            const {uploadId,chunkBytes}=created;let offset=created.offset;
            if(!uploadId||!Number.isSafeInteger(offset)||offset<0||offset>file.size||!Number.isSafeInteger(chunkBytes)||chunkBytes<1||chunkBytes>8*1024*1024)throw Error('Backup server returned invalid upload information.');
            state.uploadId=uploadId;saveStaged(state);
            while(offset<file.size){
                $('rfTransferHint').textContent='Uploading backup… '+Math.floor(offset/file.size*100)+'%';
                const end=Math.min(file.size,offset+chunkBytes),data=await chunkBase64(file.slice(offset,end));
                const next=await backupRequest('school-restore/uploads/'+uploadId+'/chunk','POST',{offset,data});
                if(!Number.isSafeInteger(next.offset)||next.offset<end||next.offset>file.size)throw Error('Backup server returned an invalid upload offset.');
                offset=next.offset;
            }
            $('rfTransferHint').textContent='Upload complete. Verifying the signature and restoring in one transaction…';
            const result=await backupRequest('school-restore/uploads/'+uploadId+'/finish','POST',{},240000);
            await releaseStage(uploadId);sessionStorage.removeItem(backupKey());return result;
        }catch(e){
            if(!e.retryable){
                await releaseStage(state.uploadId);sessionStorage.removeItem(backupKey());
            }
            throw e;
        }
    }
    function setBackupBusy(value){
        backupBusy=value;
        for(const id of ['rfTransferScope','rfTransferFormat','rfTransferFile','rfTransferExport','rfTransferImport','rfTransferClose'])$(id).disabled=value;
    }
    async function importCompleteBackup(file){
        if(backupBusy)return;
        if(!file.name.toLowerCase().endsWith('.json'))throw Error('Choose a signed version 2 JSON school backup.');
        if(file.size>BACKUP_UPLOAD_MAX)throw Error('Choose a backup up to 96 MB. Larger backups need administrator assistance.');
        const staged=file.size>BACKUP_DIRECT_MAX;
        let parsed;
        if(!staged){
            parsed=await parseFile(file);
            if(parsed.data?.archive?.version!==2)throw Error('Choose a signed version 2 school backup. Legacy files require separate review.');
        }
        if(!confirm('Restore missing records to this school? Conflicts will be kept for review.'))return;
        let result;
        setBackupBusy(true);
        try{
            await rfStudents.flush();
            result=staged?await restoreStagedBackup(file):await schoolState.request('school-restore','POST',parsed.data);
            try{await rfStudents.reload();}catch{$('rfTransferHint').textContent='Backup restored. Refresh the school portal to reload its records.';}
            alert('Restored '+result.added+', skipped '+result.skipped+', conflicts '+result.conflicts.length+'. '+result.conflicts.slice(0,10).join(', '));
        }finally{
            setBackupBusy(false);
            $('rfTransferHint').textContent=result?'Restore complete.':'Backup restore did not complete. If the connection was interrupted, choose the same backup and retry.';
        }
        if(result)close();
    }
    function reviewLedger(rows,title,fields){
        return new Promise(resolve=>{
            const dialog=document.createElement('dialog');
            dialog.style.cssText='width:min(920px,95vw);border:0;border-radius:16px;padding:22px;max-height:85vh;overflow:auto';
            const add=(parent,tag,label='')=>{const el=document.createElement(tag);el.textContent=label;parent.append(el);return el;};
            add(dialog,'h3',title);
            const cols=Object.keys(rows[0]||{}),mapping=new Map(),errors=[];
            if(fields){
                add(dialog,'p','Match payment columns. Leave optional columns blank to keep the original headers. Student IDs, fee types and receipt numbers are preserved.');
                for(const field of fields){
                    const label=add(dialog,'label',printLabel(field)+' ');
                    label.style.cssText='display:inline-block;margin:5px';
                    const sel=add(label,'select');sel.add(new Option('Original',''));
                    const norm=x=>x.toLowerCase().replace(/[^a-z]/g,'');
                    for(const key of cols)if(!['studentId','student_id','recordType','feeType','voucherData','studentSnapshot','receiptNo','receipt_no'].includes(key)){
                        sel.add(new Option(key,key));if(norm(field)===norm(key))sel.value=key;
                    }
                    mapping.set(field,sel);
                }
            }else{
                const seen=new Set();
                rows.forEach((r,i)=>{
                    const issue=msg=>errors.push('Row '+(i+1)+' · '+msg);
                    if(!r.session)issue('Missing academic session');
                    if(!/^\d+(\.\d{1,2})?$/.test(String(r.amount))||r.type==='Payment'&&Number(r.amount)<=0)issue('Invalid amount');
                    if(r.type==='Payment'&&!/^\d{4}-\d\d-\d\d$/.test(r.date))issue('Check payment date');
                    const ref=String(r.receipt||'').trim().toLowerCase();
                    if(ref&&seen.has(ref))issue('Repeated receipt '+ref);
                    if(ref)seen.add(ref);
                });
                if(errors.length){
                    add(dialog,'p',errors.slice(0,10).join(' • ')).style.color='#a12525';
                    add(dialog,'button','Download all errors').onclick=()=>{
                        const a=document.createElement('a');a.download='fee-import-errors.txt';a.href=URL.createObjectURL(new Blob([errors.join('\n')]));a.click();setTimeout(()=>URL.revokeObjectURL(a.href),2000);
                    };
                }
            }
            const area=add(dialog,'div');area.style.cssText='overflow:auto;max-height:42vh;margin:12px 0';
            const table=add(area,'table'),head=add(table,'tr');
            const visible=cols.filter(k=>!['voucher_data','voucherData','studentSnapshot','student_snapshot'].includes(k));
            for(const k of visible)add(head,'th',printLabel(k));
            let offset=0;
            const next=add(dialog,'button','Show more rows');
            function page(){
                for(const r of rows.slice(offset,offset+50)){
                    const tr=add(table,'tr');for(const k of visible)add(tr,'td',String(r[k]??'').slice(0,160));
                }
                offset+=50;next.hidden=offset>=rows.length;
            }
            next.onclick=page;page();
            add(dialog,'button','Cancel').onclick=()=>dialog.close();
            const proceed=add(dialog,'button',fields?'Preview mapped records':'Continue to confirmation');
            proceed.disabled=!!errors.length;
            proceed.onclick=()=>{
                const pairs=[...mapping].filter(([,el])=>el.value);
                if(new Set(pairs.map(([,el])=>el.value)).size!==pairs.length)return alert('Choose a different column for each field.');
                const result=fields?rows.map(r=>{
                    const copy={...r};
                    if(!r.recordType||r.recordType==='PAYMENT')for(const [k,el] of pairs)copy[k]=r[el.value];
                    return copy;
                }):true;
                resolve(result);dialog.close();
            };
            dialog.onclose=()=>{dialog.remove();resolve(null);};
            document.body.append(dialog);dialog.showModal();
        });
    }
    let importBusy=false;
    async function importData() {
        if(importBusy)return;
        if(['register','collection'].includes(scope))return alert('Import underlying fee records; calculated reports are export only.');
        const file = modal.querySelector('#rfTransferFile').files[0];
        if (!file) return alert('Choose a file to import first.');
        importBusy=true;$('rfTransferImport').disabled=true;
        try {
            if(scope==='all'){await importCompleteBackup(file);return;}
            const originalScope=scope,originalStudent=$('rfTransferStudent').value;
            const parsed = await parseFile(file);
            if(!parsed)return;
            if(scope!==originalScope||originalStudent!==$('rfTransferStudent').value)throw Error('Selection changed. Choose the file again.');
            if(extraScope()){await importExtra(parsed);return;}
            if(scope==='routes'){await importRoutes(parsed);return;}
            if (scope === 'students') {
                if (parsed.sheets) {
                    const rows = Object.values(parsed.sheets)[0];
                    if (rows.length && rows.every((row) => row.rfFormat === 'student-v2')) {
                        parsed.format = 'json';
                        parsed.data = rows.map(({ rfFormat, ...row }) => {
                            for (const k of ['savedResults', 'subjects', 'passingPolicy', 'extraDetails'])
                                if (row[k]) row[k] = JSON.parse(row[k]);
                            // SheetJS formatted cells stringify booleans/numbers. Restore
                            // exact types without turning blank/unknown transport into No.
                            for(const k of ['usesTransport','academicCompleted','newAdmission']){
                                const raw=String(row[k]??'').trim().toLowerCase();
                                if(!raw||raw==='null')delete row[k];
                                else if(['true','yes','1'].includes(raw))row[k]=true;
                                else if(['false','no','0'].includes(raw))row[k]=false;
                                else throw Error('Invalid Yes/No value in '+k+'.');
                            }
                            for(const k of ['academicYearStart','admissionYearStart']){
                                const raw=String(row[k]??'').trim();
                                if(!raw||raw==='null')row[k]=null;
                                else if(/^\d{4}$/.test(raw))row[k]=Number(raw);
                                else throw Error('Invalid academic year in student export.');
                            }
                            if(row.admissionDate==='null'||row.admissionDate==='')row.admissionDate=null;
                            if(row.admissionDatePrecision==='null'||row.admissionDatePrecision==='')delete row.admissionDatePrecision;
                            return row;
                        });
                    }
                }
                if (parsed.format !== 'json') {
                    const rawRows=Object.values(parsed.sheets).flat();
                    if(!await previewRows(rawRows,'Review student import · '+rawRows.length+' rows','The import adds students and fills empty fields only. Existing students and financial records are kept.'))return;
                    const legacy = $('importDbFile');
                    if (!legacy) throw Error('Existing student import control was not found.');
                    const dt = new DataTransfer();
                    if(parsed.format==='pdf'){const ws=XLSX.utils.json_to_sheet(Object.values(parsed.sheets).flat().map(row=>({...row,studentPen:row.panId||row.studentPen||''})));dt.items.add(new File([XLSX.utils.sheet_to_csv(ws)],'verified-pdf.csv',{type:'text/csv'}));}
                    else dt.items.add(file);
                    legacy.files = dt.files;
                    legacy.dispatchEvent(new Event('change', { bubbles: true }));
                    close();
                    return;
                }
                const source = Array.isArray(parsed.data) ? parsed.data : parsed.data?.students || parsed.data?.data;
                if (!Array.isArray(source)) throw Error('JSON must contain a students array.');
                if(!await previewRows(source.map(r=>({id:r?.id,name:r?.studentName,class:r?.classSection,father:r?.fatherName,mother:r?.motherName,admission:r?.admitCardNo})), 'Review student backup · '+source.length+' records','Matching IDs keep existing fields and only add non-conflicting historical results. Existing settings are not overwritten.'))return;
                await rfStudents.flush();
                const existing = db(),
                    map = new Map(existing.map((s) => [String(s.id), s]));
                let added = 0,
                    updated = 0,retainedResults=0;
                const importedIds=new Set();
                const identity=s=>[s.studentName,s.classSection,s.fatherName,s.motherName].map(v=>String(v??'').normalize('NFKC').trim().replace(/\s+/g,' ').toLowerCase()).join('|');
                let conflicts=0;
                source.forEach((item) => {
                    if (!item||typeof item!=='object'||Array.isArray(item)||typeof item.studentName!=='string'||!item.studentName.trim()||typeof item.classSection!=='string'||!item.classSection.trim()) throw Error('Student name and class are required for every student record. Review the import file.');
                    const key = String(
                        item.id || 'import_' + Date.now() + '_' + Math.random().toString(36).slice(2),
                    );
                    if(importedIds.has(key))throw Error('Duplicate student ID in this import file. Review the duplicate rows.');
                    importedIds.add(key);
                    const prior = map.get(key);
                    const date=new Date(),parts=new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Kolkata',year:'numeric',month:'numeric'}).formatToParts(date);
                    const current=Number(parts.find(p=>p.type==='year').value)-(Number(parts.find(p=>p.type==='month').value)<window.rfCalendar.month?1:0);
                    const imported={...item};
                    // Old exports can contain unknown exact dates for current-session admissions; absence is not an invented date.
                    if(!prior&&!imported.admissionDate)delete imported.admissionDate;
                    if(prior){
                        const norm=v=>String(v??'').normalize('NFKC').trim().replace(/\s+/g,' ').toLowerCase();
                        if(['studentName','fatherName','motherName'].some(f=>prior[f]&&item[f]&&norm(prior[f])!==norm(item[f]))){conflicts++;return;}
                        const merged=rfStudents.mergeImportedStudentResults(prior,imported);retainedResults+=merged.retained;
                        for(const [k,v] of Object.entries(prior))if(k!=='savedResults'&&v!==undefined&&v!==null&&v!=='')merged.student[k]=v;
                        map.set(key,merged.student);
                    }
                    else{
                        if([...map.values()].some(s=>identity(s)===identity(item))){conflicts++;return;}
                        map.set(key,{...imported,id:key,newAdmission:item.admissionYearStart===current});
                    }
                    prior ? updated++ : added++;
                });
                if(!confirm('Add '+added+' new student(s), update '+updated+' matching student(s), skip '+conflicts+' potential duplicates or ID conflicts? Existing financial records will not be replaced.'))return;
                if(added||updated)await saveDb([...map.values()]);
                const feeDefaults=JSON.parse(schoolState.getItem('resultForgeClassFees_' + userKey())||'{}'),admissionDefaults=schoolState.data.admissionFees||{};
                const newFeeDefaults=Object.fromEntries(Object.entries(parsed.data.classFeeDefaults||{}).filter(([k])=>!Object.hasOwn(feeDefaults,k)));
                const newAdmissionDefaults=Object.fromEntries(Object.entries(parsed.data.classAdmissionFeeDefaults||{}).filter(([k])=>!Object.hasOwn(admissionDefaults,k)));
                if(Object.keys(newFeeDefaults).length+Object.keys(newAdmissionDefaults).length&&await previewRows([
                    ...Object.entries(newFeeDefaults).map(([className,amount])=>({className,type:'Regular default',amount})),
                    ...Object.entries(newAdmissionDefaults).map(([className,amount])=>({className,type:'Admission default',amount}))],
                    'Review missing class fee settings','Optional: adding a new class fee default can affect eligible students with no override. Cancel to leave current class fee settings unchanged.')){
                    schoolState.setItem('resultForgeClassFees_' + userKey(),JSON.stringify({...newFeeDefaults,...feeDefaults}));
                    schoolState.set('admissionFees',{...newAdmissionDefaults,...admissionDefaults});
                }
                if (parsed.data.admitTemplates)
                    schoolState.setItem(templateKey(), JSON.stringify({...parsed.data.admitTemplates,...templates()}));
                const retainedCards=Array.isArray(parsed.data.savedAdmitCards)?mergeCards(parsed.data.savedAdmitCards):0;
                if (parsed.data.institution && typeof parsed.data.institution === 'object')
                    Object.entries(parsed.data.institution).forEach(([k, v]) =>
                        !localStorage.getItem(k + '_' + userKey())&&localStorage.setItem(k + '_' + userKey(), String(v ?? '')),
                    );
                if (parsed.data.logo&&!localStorage.getItem('logoImg_'+userKey())) localStorage.setItem('logoImg_' + userKey(), parsed.data.logo);
                if (parsed.data.principalSignature&&!localStorage.getItem('principalSig_'+userKey()))
                    localStorage.setItem('principalSig_' + userKey(), parsed.data.principalSignature);
                if (parsed.data.removeLogoBackground !== undefined&&!localStorage.getItem('removeLogoBgBtn_'+userKey()))
                    localStorage.setItem('removeLogoBgBtn_' + userKey(), String(parsed.data.removeLogoBackground));
                await schoolState.flush();
                rfStudents.refreshSavedAdmitCards();
                alert('Student import complete. Added: '+added+', updated: '+updated+'. Skipped potential duplicates/conflicts: '+conflicts+'.'+(retainedResults?' Kept '+retainedResults+' existing exam result(s) unchanged; non-conflicting historical results were merged.':'')+(retainedCards?' Kept '+retainedCards+' existing admit card(s) unchanged.':''));
                close();
            } else if (scope === 'admit') {
                let incoming = [];
                if (parsed.format === 'json') {
                    const obj = parsed.data.templates || parsed.data;
                    incoming = Object.entries(obj).map(([className, t]) => ({ className, ...t }));
                } else {
                    const sheet = parsed.sheets[Object.keys(parsed.sheets)[0]] || [];
                    incoming = sheet.map((r) => ({
                        className: r.className || r.class || r.Class,
                        examName: r.examName || r.exam || '',
                        session: r.session || '',
                        startDate: r.startDate || '',
                        endDate: r.endDate || '',
                        centre: r.centre || '',
                        reporting: r.reporting || '',
                        schedule:
                            typeof r.schedule === 'string' ? JSON.parse(r.schedule || '[]') : r.schedule || [],
                    }));
                }
                const all = templates();
                const cards=parsed.format==='json'&&Array.isArray(parsed.data.savedAdmitCards)?parsed.data.savedAdmitCards:[];
                if(!await previewRows([...incoming,...cards.map(c=>({type:'Saved admit card',studentName:c.name,className:c.className,examName:c.examName,session:c.session}))],'Review admit templates · '+incoming.length+' records','Existing class templates and saved cards are retained. Missing class templates can be imported.'))return;
                const retainedCards=mergeCards(cards);
                let count = 0;
                incoming.forEach((r) => {
                    const cls = String(r.className || r.class || '')
                        .trim()
                        .toUpperCase();
                    if (!cls||Object.hasOwn(all,cls)) return;
                    let schedule = r.schedule || [];
                    if (typeof schedule === 'string') {
                        try {
                            schedule = JSON.parse(schedule);
                        } catch (_) {
                            schedule = [];
                        }
                    }
                    all[cls] = {
                        examName: r.examName || '',
                        session: r.session || '',
                        startDate: r.startDate || '',
                        endDate: r.endDate || '',
                        centre: r.centre || '',
                        reporting: r.reporting || '',
                        schedule: Array.isArray(schedule) ? schedule : [],
                    };
                    count++;
                });
                if (!incoming.length && !(parsed.format === 'json' && Array.isArray(parsed.data.savedAdmitCards)))
                    throw Error('No valid class templates found in this file.');
                schoolState.setItem(templateKey(), JSON.stringify(all));
                await schoolState.flush();
                rfStudents.refreshSavedAdmitCards();
                alert('Imported ' + count + ' admit-card class template(s).'+(retainedCards?' Kept '+retainedCards+' existing admit card(s) unchanged.':''));
                close();
            } else {
                const id = modal.querySelector('#rfTransferStudent').value;
                if (!id) throw Error('Select the student whose fee ledger you want to import into.');
                let rows = [];
                if (parsed.format === 'json') {
                    const obj = parsed.data;
                    if(scope==='transport'&&obj.type!=='result-forge-transport-ledger'||scope!=='transport'&&obj.type==='result-forge-transport-ledger')throw Error('Choose the matching school or transportation fee export.');
                    if(obj.type==='result-forge-extra-fee-ledger')throw Error('Choose the matching additional fee section.');
                    rows = obj.payments || obj.transactions || obj;
                } else rows = parsed.sheets[Object.keys(parsed.sheets)[0]] || [];
                if(parsed.format!=='json'&&rows.some(r=>scope==='transport'?r.feeType!=='transport':r.feeType&&r.feeType!=='school'))throw Error('Choose the matching school or transportation fee spreadsheet.');
                if (
                    !Array.isArray(rows) ||
                    (!rows.length &&
                        !(
                            parsed.format === 'json' &&
                            (parsed.data.years?.length || parsed.data.discounts?.length || parsed.data.charges?.length)
                        ))
                )
                    throw Error('No fee transactions or opening balances found in the selected file.');
                if(parsed.sheets&&rows.some(r=>!r.recordType||r.recordType==='PAYMENT')){
                    rows=await reviewLedger(rows,'Map columns · '+rows.length+' rows',['academicYear','paymentDate','paymentTime','amount','paymentMode','transactionId','remarks']);
                    if(!rows)return;
                }
                const normalizeDate = (value) => {
                    if (value instanceof Date) return value.toISOString().slice(0, 10);
                    const v = String(value ?? '').trim();
                    if (/^\d{4}-\d{2}-\d{2}/.test(v)) return v.slice(0, 10);
                    const m = v.match(/^(\d{1,2})[\/.-](\d{1,2})[\/.-](\d{4})$/);
                    if (m) return m[3] + '-' + m[2].padStart(2, '0') + '-' + m[1].padStart(2, '0');
                    return v;
                };
                const normalizeTime = (value) => {
                    const v = String(value || '').trim();
                    if (/^([01]\d|2[0-3]):[0-5]\d$/.test(v)) return v;
                    const m = v.match(/^(\d{1,2}):(\d{2})\s*(AM|PM)$/i);
                    if (m) {
                        let h = Number(m[1]) % 12;
                        if (m[3].toUpperCase() === 'PM') h += 12;
                        return String(h).padStart(2, '0') + ':' + m[2];
                    }
                    return v || '12:00';
                };
                const normalizeMode = (value) => {
                    const v = String(value || 'Other')
                        .trim()
                        .toLowerCase();
                    if (v.includes('cash')) return 'Cash';
                    if(v.includes('phonepe'))return 'PhonePe';
                    if(v.includes('gpay')||v.includes('google pay'))return 'Google Pay';
                    if(v.includes('paytm'))return 'Paytm';
                    if (v === 'upi')
                        return 'UPI';
                    if (v.includes('bank') || v.includes('neft') || v.includes('rtgs') || v.includes('imps'))
                        return 'Bank Transfer';
                    if (v.includes('cheque') || v.includes('check')) return 'Cheque';
                    if (v.includes('card')) return 'Card';
                    return 'Other';
                };
                if (
                    (parsed.data?.student && String(parsed.data.student.id) !== id) ||
                    rows.some((r) => r.studentId && String(r.studentId) !== id)
                )
                    throw Error('Select the matching student for this ledger.');
                const discounts =
                    parsed.format === 'json'
                        ? parsed.data.discounts || []
                        : rows
                              .filter((r) => r.recordType === 'DISCOUNT')
                              .map((r) => ({ ...r, month: String(r.month).padStart(2, '0') }));
                const charges=scope==='transport'?(parsed.format==='json'?parsed.data.charges||[]:rows.filter(r=>r.recordType==='MONTHLY_FEE').map(r=>({...r,month:String(r.month).padStart(2,'0')}))):[];
                const paymentRows = rows.filter(
                    (r) => String(r.recordType || r['Record Type'] || 'PAYMENT').toUpperCase() === 'PAYMENT',
                );
                const mapped = paymentRows.map((r) => ({
                    receiptNo: r.receiptNo || r.receipt_no || r['Receipt No'],
                    receipt_no: r.receipt_no,
                    studentId: r.studentId??r.student_id??(parsed.format==='json'?parsed.data.student?.id:undefined),student_id:r.student_id,
                    studentSnapshot: r.student_snapshot??(typeof r.studentSnapshot==='string'&&r.studentSnapshot?JSON.parse(r.studentSnapshot):r.studentSnapshot),
                    feeType: r.feeType, fee_type: r.fee_type,
                    academicYear:
                        r.academicYear || r.academic_year || r['Academic Year'] || r.session || r.Session,
                    paymentDate: normalizeDate(
                        r.paymentDate || r.payment_date || r['Payment Date'] || r.date || r.Date,
                    ),
                    paymentTime: normalizeTime(
                        r.paymentTime || r.payment_time || r['Payment Time'] || r.time || r.Time,
                    ),
                    amount: Number(
                        String(r.amount ?? r.Amount ?? r['Amount Received'] ?? '').replace(/[₹,\s]/g, ''),
                    ),
                    paymentMode: normalizeMode(
                        r.paymentMode || r.payment_mode || r['Payment Mode'] || r.mode || r.Mode,
                    ),
                    transactionId:
                        r.transactionId || r.transaction_id || r['Transaction ID'] || r.UTR || r['UTR ID'],
                    remarks: r.remarks || r.Remarks || r.description || '',
                    billingMonth:r.billingMonth||r.billing_month||null,manualAllocations:r.manualAllocations||r.manual_allocations||null,
                    ...(scope==='transport'?{}:{paymentComponent:r.paymentComponent||r.payment_component||'regular'}),
                    voucherData: r.voucherData || r.voucher_data || null,
                    ...(scope==='transport'?{routeAtPayment:r.routeAtPayment??r.student_snapshot?.route??''}:{}),
                }));
                const years =
                    parsed.format === 'json'
                        ? parsed.data.years || []
                        : rows
                              .filter(
                                  (r) =>
                                      String(r.recordType || r['Record Type'] || '').toUpperCase() ===
                                      'OPENING_BALANCE',
                              )
                              .map((r) => ({
                                  feeType: r.feeType, fee_type: r.fee_type, studentId:r.studentId??r.student_id,student_id:r.student_id,
                                  academicYear: r.academicYear || r.academic_year || r['Academic Year'],
                                  openingBalanceSource:r.openingBalanceSource,
                                  openingBalance: Number(
                                      r.openingBalance ?? r.opening_balance ?? r['Opening Balance'] ?? 0,
                                  ),
                              }));
                const priorLedger=await apiRead((scope==='transport'?'transport-ledger/':'fee-ledger/')+encodeURIComponent(id)+'?compact=1');
                const byReceipt=new Map((priorLedger.payments||[]).filter(p=>p.receipt_no).map(p=>[p.receipt_no.toLowerCase(),p]));
                const preview=[
                    ...mapped.map(r=>({type:'Payment',session:r.academicYear,date:r.paymentDate,amount:r.amount,time:r.paymentTime,mode:r.paymentMode,receipt:r.receiptNo,month:r.billingMonth,reference:r.transactionId,notes:r.remarks,existing:r.receiptNo&&byReceipt.has(String(r.receiptNo).toLowerCase())?'Existing receipt — backend will compare and skip/reject':'New or legacy receipt'})),
                    ...[...years.map(r=>[r,'Opening']),...charges.map(r=>[r,'Charge']),...discounts.map(r=>[r,'Discount'])].map(([r,type])=>({type,session:r.academicYear||r.academic_year,amount:r.amount??r.openingBalance??r.opening_balance,month:r.month}))
                ];
                if(!preview.length)throw Error('No supported records found.');
                if(!await reviewLedger(preview,'Review '+preview.length+' records · '+scope+' · '+id))return;
                if (
                    !confirm(
                        'Import ' +
                            mapped.length +
                            ' payments into this student ledger? Matching receipts will be skipped.',
                    )
                )
                    return;
                if(scope!==originalScope||originalStudent!==$('rfTransferStudent').value)throw Error('Selection changed. Choose the file again.');
                const token = sessionStorage.getItem('authToken'),
                    resp = await fetch(feePath() + encodeURIComponent(id) + '/import', {
                        method: 'POST',
                        headers: {
                            'Content-Type': 'application/json',
                            ...(token ? { Authorization: 'Bearer ' + token } : {}),
                        },
                        body: JSON.stringify({ payments: mapped, years, discounts, ...(scope==='transport'?{charges}:{}),student:parsed.format==='json'?parsed.data.student:undefined, feeType: parsed.format==='json'?parsed.data.feeType:undefined,fee_type:parsed.format==='json'?parsed.data.fee_type:undefined }),
                    }),
                    result = await resp.json();
                if (!resp.ok && !result.errors) throw Error(result.error || 'Fee import failed.');
                if(scope==='transport')await window.refreshTransportRegister?.(true);else await window.refreshFeeRegisterLedgerTotals?.(true);
                await window.refreshOpenLedger?.(id,scope==='transport'?'transport':'school');
                window.dispatchEvent(new Event('resultForge:activity-updated'));
                alert(
                    'Payments added ' +
                        result.added +
                        ', skipped ' +
                        result.skipped +
                        ', rejected entries ' +
                        result.rejected +
                        '. Years added ' +
                        result.years +
                        ', discounts added ' +
                        result.discounts +
                        '. ' +
                        result.errors.slice(0, 5).join(' '),
                );
                finalErrors(result);close();
            }
        } catch (e) {
            alert(e.message || 'Import failed. Please check the original file and its column headers.');
        }finally{importBusy=false;$('rfTransferImport').disabled=['register','collection'].includes(scope)||$('rfTransferStudent').selectedOptions[0]?.dataset.archived==='yes';}
    }
    function addButton(parent, title, which) {
        if (!parent || parent.querySelector('[data-rf-transfer="' + which + '"]')) return;
        const b = document.createElement('button');
        b.type = 'button';
        b.className = 'btn-secondary';
        b.dataset.rfTransfer = which;
        b.style.cssText = 'margin:8px 8px 8px 0;';
        b.innerHTML = '<i class="ph ph-arrows-left-right"></i> ' + title;
        b.onclick = () => window.openResultForgeTransfer(which);
        parent.appendChild(b);
    }
    function install() {
        const manage = $('manageView');
        if (manage) {
            const h = manage.querySelector('h2');
            if (h)
                addButton(
                    manage.querySelector('.section-actions') || h.parentElement,
                    'Import / Export',
                    'students',
                );
        }
        const admit = $('admitCardView');
        if (admit) {
            const h = admit.querySelector('h2');
            if (h) addButton(h.parentElement, 'Import / Export Admit Data', 'admit');
        }
        const saved = $('savedAdmitView');
        if (saved) {
            const h = saved.querySelector('h2');
            if (h) addButton(h.parentElement, 'Import / Export Admit Templates', 'admit');
        }
        const fee = $('feeFoldersView');
        if (fee) {
            const h = fee.querySelector('h2');
            if (h) addButton(h.parentElement, 'Import / Export Fee Data', 'fees');
        }
    }
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', install);
    else install();
})();
