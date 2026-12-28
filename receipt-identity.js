'use strict';

const typesByPrefix={RF:'school',TF:'transport',UF:'uniform',EF:'exam',MF:'material',LEG:'school'};
const invalid=message=>Object.assign(new Error(message),{status:400});

// Check both aliases rather than trusting the first one when metadata conflicts.
function assertFeeType(row,type){
    for(const value of [row.feeType,row.fee_type]){
        if(value!=null&&value!==''&&(typeof value!=='string'||value.trim().toLowerCase()!==type))
            throw invalid('Choose the matching fee type.');
    }
}
function importedReceiptNumber(row,type){
    assertFeeType(row,type);
    const aliases=[row.receiptNo,row.receipt_no].filter(v=>v!=null&&String(v).trim()!=='').map(v=>String(v).trim());
    if(aliases.some(v=>v.length>160||v.includes('\0')))
        throw invalid('Invalid receipt number.');
    const receipt=aliases[0]||'';
    if(aliases.some(v=>v.toLowerCase()!==receipt.toLowerCase()))
        throw invalid('Receipt number fields disagree. Review manually.');
    const prefix=receipt.match(/^([A-Z]+)-/i)?.[1]?.toUpperCase();
    if(prefix&&Object.hasOwn(typesByPrefix,prefix)&&typesByPrefix[prefix]!==type)
        throw invalid('Import this receipt in the matching fee section.');
    return receipt;
}

// The caller already holds the account-wide transaction lock. Lookup across all
// ledgers, not only the destination, including unknown/legacy receipt prefixes.
// Non-unique expression indexes support migration without rewriting/merging
// existing case-colliding receipts. Ambiguous existing matches require review.
async function findImportedReceipt(c,email,type,receipt){
    if(!receipt)return null;
    if((await c.query('SELECT 1 FROM rf_receipt_archive WHERE user_email=$1 AND lower(trim(receipt_no))=lower(trim($2)) LIMIT 1',[email,receipt])).rowCount)
        throw invalid('This receipt was cancelled or refunded and cannot be re-imported.');
    const matches=(await c.query(`
        SELECT 'school' AS fee_type,id::text FROM fee_ledger_payments WHERE user_email=$1 AND lower(btrim(receipt_no))=lower($2)
        UNION ALL
        SELECT 'transport',id::text FROM transport_ledger_payments WHERE user_email=$1 AND lower(btrim(receipt_no))=lower($2)
        UNION ALL
        SELECT fee_type,id::text FROM extra_fee_payments WHERE user_email=$1 AND lower(btrim(receipt_no))=lower($2)
        LIMIT 2`,[email,receipt])).rows;
    if(matches.length>1)
        throw invalid('Multiple existing receipts share this receipt number. Review the original receipts manually before importing.');
    if(!matches.length)return null;
    if(matches[0].fee_type!==type)
        throw invalid('This receipt number already belongs to another fee section.');
    const table=type==='school'?'fee_ledger_payments':type==='transport'?'transport_ledger_payments':'extra_fee_payments';
    return (await c.query(`SELECT * FROM ${table} WHERE user_email=$1 AND id=$2`,[email,matches[0].id])).rows[0];
}
module.exports={assertFeeType,importedReceiptNumber,findImportedReceipt};
