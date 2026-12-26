'use strict';
const {setTimeout: sleep}=require('node:timers/promises');
// A rolling deployment can overlap briefly with readers on the previous instance.
// Retry only transient database failures; the caller rolls back the whole schema transaction.
const transient=new Set(['40P01','40001','55P03','57P03','08000','08001','08003','08006','ECONNRESET','ECONNREFUSED','ETIMEDOUT']);
async function retryDatabaseStartup(init,{attempts=8,wait=sleep,log=console.warn}={}){
    for(let attempt=1;;attempt++){
        try{return await init();}
        catch(error){
            if(attempt>=attempts||!transient.has(error?.code))throw error;
            const delay=Math.min(10000,750*2**(attempt-1));
            log('Database startup temporarily blocked; retrying',error.code,attempt+' of '+attempts);
            await wait(delay);
        }
    }
}
module.exports=retryDatabaseStartup;
