(function (root, factory) {
    const api = factory();
    if (typeof module === 'object' && module.exports) module.exports = api;
    else root.rfTransferPreview = api;
})(typeof globalThis === 'undefined' ? this : globalThis, function () {
    'use strict';
    const normalize = value => String(value ?? '').normalize('NFKC').toLowerCase().replace(/[^a-z0-9]/g, '');
    const aliases = {
        studentName: ['name','student name','pupil name','student'], classSection:['class','class section','className','grade','standard'],
        fatherName:['father name','father’s name','father','guardian name'], motherName:['mother name','mother’s name','mother'],
        panId:['PAN / PEN ID','PEN ID','PEN','studentPen'], admitCardNo:['admission no.','admission number','admit card no','admission no'],
        address:['address','student address'], mobile:['mobile','mobile number','phone','contact number','student mobile'],
        recordType:['record type','record'], feeType:['fee type'], studentId:['student ID','student_id'], academicYear:['academic session','academic year','session','academic_year'],
        paymentDate:['payment date','date','payment_date'], paymentTime:['payment time','time','payment_time'],
        amount:['amount (₹)','amount','amount received','amount paid'], openingBalance:['opening balance'], openingBalanceSource:['opening balance source'],
        paymentMode:['payment mode','mode','payment_mode'], transactionId:['reference','transaction reference','transaction id','utr','transaction_id'],
        receiptNo:['receipt no.','receipt','receipt number','receipt_no'], remarks:['notes','description','remark'], billingMonth:['billing month','fee month'],
        paymentComponent:['payment component'], month:['month'], uniformItem:['uniform item'], uniformSize:['size','uniform size'],
        quantity:['quantity'], materialCategory:['material category'], materialItem:['material / book','material item','book'],
        examTerm:['exam term','term'], routeAtPayment:['route at payment'], routeKey:['route key'], routeName:['route','route name'],
        basis:['basis','fee basis'], rate:['rate','route fee'], months:['months','chargeable months'], autoOpening:['auto opening','automatic opening'],
        examName:['exam name','exam'], startDate:['start date'], endDate:['end date'], centre:['centre','center'], reporting:['reporting'],
        schedule:['schedule']
    };
    const fieldsByScope = {
        students:['studentName','classSection','fatherName','motherName','panId','admitCardNo','address','mobile'],
        fees:['recordType','feeType','studentId','academicYear','paymentDate','paymentTime','amount','openingBalance','openingBalanceSource','paymentMode','transactionId','receiptNo','remarks','billingMonth','paymentComponent','month'],
        transport:['recordType','feeType','studentId','academicYear','paymentDate','paymentTime','amount','openingBalance','openingBalanceSource','paymentMode','transactionId','receiptNo','remarks','billingMonth','month','routeAtPayment'],
        uniform:['recordType','feeType','studentId','academicYear','paymentDate','paymentTime','amount','paymentMode','transactionId','receiptNo','remarks','uniformItem','uniformSize','quantity'],
        exam:['recordType','feeType','studentId','academicYear','paymentDate','paymentTime','amount','paymentMode','transactionId','receiptNo','remarks','examTerm'],
        material:['recordType','feeType','studentId','academicYear','paymentDate','paymentTime','amount','paymentMode','transactionId','receiptNo','remarks','quantity','materialCategory','materialItem'],
        admit:['classSection','examName','academicYear','startDate','endDate','centre','reporting','schedule'],
        routes:['routeKey','routeName','academicYear','basis','rate','months','autoOpening']
    };
    function fieldFor(scope, header) {
        const key = normalize(header);
        if (!key) return null;
        return (fieldsByScope[scope] || []).find(f => [f, ...(aliases[f] || [])].some(name => normalize(name) === key)) || null;
    }
    function groupPdfLines(items) {
        const lines=[];
        for(const item of items){
            if(!item || typeof item.str!=='string'||!item.str.trim()||!Array.isArray(item.transform))continue;
            const x=Number(item.transform[4]),y=Number(item.transform[5]),width=Number(item.width||0);
            if(![x,y,width].every(Number.isFinite))continue;
            let line=lines.find(l=>Math.abs(l.y-y)<=2);
            if(!line){line={y,cells:[]};lines.push(line);}
            line.cells.push({x,end:x+width,text:item.str.trim()});
        }
        lines.sort((a,b)=>b.y-a.y);
        for(const l of lines){
            l.cells.sort((a,b)=>a.x-b.x);
            const chunks=[];
            for(const c of l.cells){
                const prev=chunks.at(-1);
                if(prev&&c.x-prev.end<4){prev.text+=' '+c.text;prev.end=Math.max(prev.end,c.end);}
                else chunks.push({...c});
            }
            l.cells=chunks;
        }
        return lines;
    }
    const cellText = value => String(value??'').replace(/[\t\r\n]/g,' ').trim();
    function suggestPdfTable(pages,scope) {
        const raw=pages.map((page,i)=>'--- Page '+(i+1)+' ---\n'+page.map(line=>line.cells.map(c=>c.text).join('\t')).join('\n')).join('\n\n');
        let headers=null,positions=null,rows=[],warnings=[];
        for(const [index,page] of pages.entries()){
            let found=-1;
            for(let i=0;i<page.length;i++){
                const cells=page[i].cells,fields=cells.map(c=>fieldFor(scope,c.text));
                if(cells.length>=2&&fields.filter(Boolean).length>=2&&new Set(fields.filter(Boolean)).size===fields.filter(Boolean).length){
                    found=i;
                    if(!headers){headers=cells.map((c,k)=>fields[k]||cellText(c.text));positions=cells.map(c=>c.x);}
                    else if(cells.length!==headers.length||cells.some((c,k)=>(fields[k]||cellText(c.text))!==headers[k])){
                        warnings.push('Page '+(index+1)+': different table header; compare every row with the original.');
                    }else positions=cells.map(c=>c.x);
                    break;
                }
            }
            if(!headers||found<0){warnings.push('Page '+(index+1)+': no dependable column header identified. Copy missing records from extracted text manually.');continue;}
            for(const line of page.slice(found+1)){
                const values=Array(headers.length).fill('');
                for(const c of line.cells){
                    let which=0;
                    for(let i=1;i<positions.length;i++)if(c.x>=positions[i]-3)which=i;
                    values[which]+=(values[which]?' ':'')+cellText(c.text);
                }
                // Do not automatically combine ambiguous wrapped rows or silently discard a line.
                if(values.filter(Boolean).length<2)warnings.push('Page '+(index+1)+': a single-cell line may be wrapped text or a footer. Review and remove or join it manually.');
                rows.push(values);
            }
        }
        return {raw,tsv:headers?[headers,...rows].map(r=>r.map(cellText).join('\t')).join('\n'):'',warnings:[...new Set(warnings)]};
    }
    function parseTsv(text,scope) {
        const lines=String(text).replace(/^\uFEFF/,'').replace(/\r\n?/g,'\n').split('\n').filter(l=>l.trim());
        if(lines.length<2)throw Error('Enter a header row and at least one data row, using tab-separated columns.');
        if(lines.length>5001)throw Error('Use up to 5,000 records per import.');
        const headers=lines[0].split('\t').map(h=>fieldFor(scope,h)||h.trim());
        if(headers.length<2||headers.length>70||headers.some(h=>!h||['__proto__','constructor','prototype'].includes(h))||new Set(headers).size!==headers.length)throw Error('Column headers must be unique and non-empty.');
        return lines.slice(1).map((line,i)=>{
            const values=line.split('\t');
            if(values.length!==headers.length)throw Error('Row '+(i+2)+' has '+values.length+' columns instead of '+headers.length+'. Review tab spacing.');
            return Object.fromEntries(headers.map((h,k)=>[h,values[k].trim()]));
        });
    }
    function validIsoDate(value) {
        if(!/^\d{4}-\d{2}-\d{2}$/.test(String(value)))return false;
        const date=new Date(value+'T00:00:00Z');
        return Number.isFinite(+date)&&date.toISOString().slice(0,10)===value;
    }
    function validAmount(value,positive=false) {
        const v=String(value??'').replace(/[₹,\s]/g,'');
        return /^\d+(\.\d{1,2})?$/.test(v)&&(!positive||Number(v)>0)&&Number(v)<=9999999999.99;
    }
    function pdfValidation(rows,scope,studentId) {
        const errors=[], seen = new Set();
        const modes=['cash','upi','phonepe','google pay','paytm','bank transfer','cheque','card','other'];
        rows.forEach((r,index)=>{
            const issue=msg=>errors.push('Row '+(index+2)+': '+msg);
            if(scope==='students'){
                if(!r.studentName||!r.classSection)issue('Student name and class required.');
                return;
            }
            if(scope==='admit'){
                if(!r.classSection||!r.examName||!r.academicYear)issue('Class, exam name and academic session required.');
                if(r.startDate&&!validIsoDate(r.startDate)||r.endDate&&!validIsoDate(r.endDate))issue('Enter actual dates in YYYY-MM-DD.');
                return;
            }
            const kind=String(r.recordType||'PAYMENT').toUpperCase().replace(/\s+/g,'_');
            if(kind!=='CATALOG'&&(!r.academicYear||!/^\d{4}-\d{4}$/.test(r.academicYear)||Number(r.academicYear.slice(5))!==Number(r.academicYear.slice(0,4))+1))issue('Enter the original academic session (YYYY-YYYY).');
            if(scope==='routes'){
                if(!r.routeKey)issue('Route key required.');
                if(!['annual','monthly'].includes(r.basis))issue('Billing basis must be annual/monthly.');
                if(!validAmount(r.rate))issue('Enter a valid rate.');
                if(!/^([1-9]|1[0-2])$/.test(r.months))issue('Enter chargeable months (1–12).');
                if(!['true','false'].includes(r.autoOpening))issue('Automatic opening must be true or false.');
                return;
            }
            const feeType=scope==='fees'?'school':scope;
            if(r.feeType&&r.feeType!==feeType)issue('Wrong fee type.');
            if(r.studentId&&r.studentId!==studentId)issue('Wrong destination student ID.');
            const supported={fees:['PAYMENT','OPENING_BALANCE','DISCOUNT'],transport:['PAYMENT','OPENING_BALANCE','DISCOUNT','MONTHLY_FEE'],uniform:['PAYMENT'],exam:['PAYMENT','EXAM_FEE'],material:['PAYMENT','MATERIAL_BALANCE','CATALOG']};
            if(!supported[scope]?.includes(kind))issue('Unsupported record type for this selected fee section.');
            if(kind==='PAYMENT'){
                if(!validIsoDate(r.paymentDate))issue('Original payment date required (YYYY-MM-DD).');
                if(!/^(?:[01]\d|2[0-3]):[0-5]\d(?::[0-5]\d)?$/.test(r.paymentTime||''))issue('Original payment time required (HH:MM or HH:MM:SS).');
                if(!validAmount(r.amount,true))issue('Valid paid amount required.');
                if(!modes.includes(String(r.paymentMode||'').toLowerCase()))issue('Choose the original payment mode.');
                if(!r.receiptNo)issue('Original receipt number required. Do not invent one.');
                else if(seen.has(r.receiptNo.toLowerCase()))issue('Repeated receipt number.');
                else seen.add(r.receiptNo.toLowerCase());
                if(scope==='uniform'&&(!r.uniformSize||!r.quantity))issue('Original uniform size and quantity required.');
                if(scope==='exam'&&!r.examTerm)issue('Original exam term required.');
                if(scope==='material'&&(!r.materialCategory||!r.materialItem||!r.quantity))issue('Original material category, item and quantity required.');
            }else if(kind==='OPENING_BALANCE'){
                if(!validAmount(r.openingBalance))issue('Enter the exact opening balance.');
                if(!['automatic','manual'].includes(r.openingBalanceSource))issue('Specify whether the original opening balance was automatic or manual.');
            }else if(kind!=='CATALOG'&&!validAmount(r.amount))issue('Enter the actual amount.');
        });
        return errors;
    }
    return {normalize,fieldsByScope,fieldFor,groupPdfLines,suggestPdfTable,parseTsv,validIsoDate,validAmount,pdfValidation};
});
