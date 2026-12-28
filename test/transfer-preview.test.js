'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),p=require('../transfer-preview');
const item=(str,x,y,width=30)=>({str,transform:[1,0,0,1,x,y],width});
test('PDF text is grouped in reading order and aligned as an editable draft',()=>{
 const lines=p.groupPdfLines([item('Student name',10,100),item('Class',110,100),item('Asha',10,80),item('5TH',110,80),item('footer',10,30)]);
 const draft=p.suggestPdfTable([lines],'students');
 assert.equal(draft.tsv,'studentName\tclassSection\nAsha\t5TH\nfooter\t');
 assert.match(draft.raw,/Page 1/);assert(draft.warnings.length);
 assert.deepEqual(p.parseTsv('Student name\tClass\nAsha\t5TH','students'),[{studentName:'Asha',classSection:'5TH'}]);
 assert.throws(()=>p.parseTsv('Student name\tClass\nAsha','students'),/columns/);
 assert.throws(()=>p.parseTsv('Name\tStudent name\nA\tB','students'),/unique/);
});
test('PDF fee import verification refuses missing or invented transaction details',()=>{
 const valid={academicYear:'2026-2027',paymentDate:'2026-11-01',paymentTime:'08:00',amount:'₹1,000.25',paymentMode:'UPI',receiptNo:'RF-123',studentId:'a',recordType:'PAYMENT'};
 assert.deepEqual(p.pdfValidation([valid],'fees','a'),[]);
 const errors=p.pdfValidation([{...valid,paymentDate:'2026-02-31',paymentTime:'',amount:'1.0004',paymentMode:'??',receiptNo:'',studentId:'b'}],'fees','a');
 assert.equal(errors.length,6);
 assert.match(p.pdfValidation([valid,valid],'fees','a')[0],/Repeated receipt/);
 assert.match(p.pdfValidation([{recordType:'OPENING_BALANCE',academicYear:'2026-2027',openingBalance:'10000'}],'fees','a')[0],/automatic or manual/);
 assert.match(p.pdfValidation([{recordType:'EXAM_FEE',academicYear:'2026-2027',amount:'200'}],'fees','a')[0],/Unsupported record type/);
 assert.deepEqual(p.pdfValidation([{recordType:'CATALOG',materialCategory:'Books',materialItem:'Hindi'}],'material','a'),[]);
});
