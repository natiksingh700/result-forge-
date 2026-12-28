'use strict';
// Exercise the real transfer review controls instead of bypassing user verification.
async function confirmTransferReview(page,scope){
 if(scope==='all')return;
 const generic=page.getByRole('button',{name:'Confirm these records',exact:true}),
       mapping=page.getByRole('button',{name:'Preview mapped records',exact:true}),
       ledger=page.getByRole('button',{name:'Continue to confirmation',exact:true});
 await generic.or(mapping).or(ledger).waitFor({state:'visible'});
 if(await mapping.isVisible())await mapping.click();
 if(await ledger.isVisible())await ledger.click();
 else if(await generic.isVisible())await generic.click();
 else await ledger.click();
}
module.exports={confirmTransferReview};
