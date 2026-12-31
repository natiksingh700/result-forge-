'use strict';

// Report projection only: canonical receipts and fee allocations never change.
// Only server-generated monthly request fingerprints prove a shared payment.
// Never merge by student, amount, date, time or transaction reference alone.
const cents = amount => Math.round(Number(amount || 0) * 100);
const kindOf = row => row.purpose === 'Transportation fee' ? 'transport' :
    ['School fee','Late fee'].includes(row.purpose) ? 'school' : '';
const requestGroup = key => typeof key === 'string' ?
    key.match(/^((?:staff:)?monthly:[a-f0-9]{32}:[a-f0-9]{32}):\d+$/)?.[1] : null;
function groupPayments(rows,groupFamily=false) {
    const result = [], groups = new Map();
    for (const row of rows) {
        const { requestKey, billingMonth, batch, manualAllocations, routeAtPayment, ...clean } = row;
        const kind = row.source === 'fee' && kindOf(row);
        if (!kind) { result.push(clean); continue; }
        const family=groupFamily&&batch?.family&&require('./family-fee').parseKey(requestKey);
        if(family){
            const k=JSON.stringify(['family',family[1],family[2],row.date,row.time,row.mode]),f=batch.family;let item=groups.get(k);
            if(!item){item={...clean,name:f.name,className:'Family · '+f.memberCount+' students',studentId:'',admission:'',purpose:'School fee',amount:'0.00',receiptNumbers:[],receiptRevisions:[],familyAllocations:[],familyId:f.id,familyPaymentId:f.paymentId,batchReference:f.paymentId.slice(-12).toUpperCase(),originalPaymentAmount:f.total,feeMode:f.mode};groups.set(k,item);result.push(item);}
            item.amount=((cents(item.amount)+cents(row.amount))/100).toFixed(2);if(row.receipt){item.receiptNumbers.push(row.receipt);item.receiptRevisions.push({receipt:row.receipt,version:row.version});}item.receipt=item.receiptNumbers.join(' · ');item.familyAllocations.push({student:f.extra?'Family-only extra':row.name,className:f.extra?'Family fee':row.className,amount:Number(row.amount),receipt:row.receipt,extra:!!f.extra});continue;
        }
        const group = requestGroup(requestKey);
        // If a receipt mode has been corrected independently, keep each mode's
        // actual cash subtotal honest instead of misclassifying it.
        const key = group ? JSON.stringify([kind,row.studentId,row.year,group,row.date,row.time,row.mode,row.reference]) : null;
        let item = key && groups.get(key);
        if (!item) {
            item = {...clean, receiptNumbers:[], receiptRevisions:[], allocations:[], batchReference:group ? batch?.reference || group.split(':').at(-2).slice(0,12).toUpperCase() : null, originalPaymentAmount:group && batch && cents(batch.total)>0 ? Number(batch.total) : null};
            result.push(item);
            if (key) groups.set(key,item);
        } else {
            item.amount = ((cents(item.amount)+cents(row.amount))/100).toFixed(2);
            if (row.purpose === 'School fee') item.purpose = row.purpose;
            if (!item.originalPaymentAmount && batch && cents(batch.total)>0) item.originalPaymentAmount=Number(batch.total);
        }
        if (kind === 'transport') {
            // Route is the receipt-time snapshot, not the student's current address.
            // Preserve every distinct route (including missing legacy snapshots)
            // without splitting or reclassifying the actual cash-payment group.
            item.transportRoutes ||= [];
            const route = typeof routeAtPayment === 'string' ? routeAtPayment.trim() : '';
            if (!item.transportRoutes.includes(route)) item.transportRoutes.push(route);
        }
        if (row.receipt) { item.receiptNumbers.push(row.receipt); item.receiptRevisions.push({receipt:row.receipt,version:row.version}); }
        if(require('./school-calendar').annual(row.year,kind)){item.feeMode='annual';item.annualBreakdown||={regular:0,late:0};const key=row.purpose==='Late fee'?'late':'regular';item.annualBreakdown[key]=(cents(item.annualBreakdown[key])+cents(row.amount))/100;continue;}
        const late = row.purpose === 'Late fee';
        const fine = late && Array.isArray(batch?.lateMonths) && batch.lateMonths.length &&
            batch.lateMonths.reduce((n,p)=>n+cents(p.amount),0) === cents(row.amount);
        const parts = fine ? batch.lateMonths : Array.isArray(manualAllocations)&&manualAllocations.length?manualAllocations:[{month:billingMonth || null,amount:Number(row.amount)}];
        for(const part of parts) item.allocations.push({month:part.month,amount:Number(part.amount),component:late?'late_fee':'regular',receipt:row.receipt});
        // Preserve search by every monthly receipt reference.
        if (item.receiptNumbers.length>1) item.receipt=item.receiptNumbers.join(' · ');
        if (item.notes !== clean.notes && clean.notes && !String(item.notes||'').includes(clean.notes)) item.notes=[item.notes,clean.notes].filter(Boolean).join(' · ');
    }
    return result;
}
module.exports={groupPayments};
