/* Retry only read operations and explicitly idempotent fee writes.
 * A fee receipt uses the SAME request ID and body for every attempt. */
(() => {
'use strict';
// Use the same India-local clock as the backend for cash receipts, not the
// workstation timezone. Update today's time limit whenever the picker is used.
window.rfReceiptClock=(now=new Date())=>({date:now.toLocaleDateString('en-CA',{timeZone:'Asia/Kolkata'}),time:new Intl.DateTimeFormat('en-GB',{timeZone:'Asia/Kolkata',hour:'2-digit',minute:'2-digit',hourCycle:'h23'}).format(now)});
window.rfReceiptTimeLimit=(date,time,legacy=null)=>{
 const clock=window.rfReceiptClock();
 const unchanged=legacy&&legacy.date===date.value&&legacy.time===time.value;
 if(date.value===clock.date&&!unchanged)time.max=clock.time;
 else time.removeAttribute('max');
};
const wait=ms=>new Promise(resolve=>setTimeout(resolve,ms));
const transient=new Set([408,425,429,500,502,503,504]);
window.rfFeeRequest=async function(url,options={},config={}){
 const method=(options.method||'GET').toUpperCase(),retry=method==='GET'||config.idempotent===true;
 const max=retry?3:1;
 let last;
 for(let attempt=0;attempt<max;attempt++){
  if(attempt){config.onRetry?.(attempt);await wait(attempt*650);}
  const controller=new AbortController(),timer=setTimeout(()=>controller.abort(),15000);
  let response;
  try{
   response=await fetch(url,{...options,signal:controller.signal,cache:'no-store'});
   if(transient.has(response.status)&&attempt+1<max){
    // HTTP transient failures, including a gateway closing after the write.
    last=Error('The server is temporarily busy.');continue;
   }
   let result;
   try{result=await response.json();}catch(e){
    if(response.ok||transient.has(response.status)){last=Error('The server did not return a complete response.');if(attempt+1<max)continue;break;}
    const err=Error('Request rejected by the server (HTTP '+response.status+').');err.definite=true;throw err;
   }
   if(!response.ok){
    const err=Error(result.error||'Request failed (HTTP '+response.status+').');
    err.definite=!transient.has(response.status);throw err;
   }
   return result;
  }catch(e){
   if(e.definite)throw e;
   last=e;
   if(attempt+1>=max)break;
  }finally{clearTimeout(timer);}
 }
 // A failed network acknowledgement does not prove a payment failed.
 const e=Error(method==='GET'?'Unable to connect to the server. Please refresh and try again.':'Connection interrupted. The save could not be confirmed. Check the saved history before creating another payment.'+(retry?' Retrying this same form is safe.':''));
 e.retryable=true;e.cause=last;throw e;
};
})();
