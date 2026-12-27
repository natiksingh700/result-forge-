(() => {
 'use strict';
 // Runs in <head>, before any sign-in markup can be painted. A saved cookie
 // is never proof of authentication until the server has checked it.
 const root=document.documentElement,app=/\bResultForgeAndroid\//.test(navigator.userAgent);
 // Multiple branded schools can share the same web origin. Keep local
 // remembered roles and pending sign-outs aligned with the school's cookie,
 // and discard per-tab bearer tokens when the tab enters another school.
 const scope=window.rfBrand?.slug?'brand:'+window.rfBrand.slug:'main';
 const key=name=>scope==='main'?name:name+':'+scope;
 window.rfDeviceKey=key;
 try{
  const previous=sessionStorage.getItem('rfDeviceScope');
  if(previous!==scope){
   if(previous||scope!=='main')for(const name of ['authToken','currentUser','rfMemberSession:staff','rfMemberSession:student','rfSchoolAccessMessage'])sessionStorage.removeItem(name);
   // Existing branded native apps have isolated Android WebView storage.
   // Migrate their old remembered role once, but not shared web sessions.
   if(app&&window.rfBrand?.slug&&!previous&&!localStorage.getItem(key('rfLastDeviceRole'))){
    for(const name of ['rfLastDeviceRole','rfAdminLogoutPending','rfMemberLogoutPending:staff','rfMemberLogoutPending:student']){
     const value=localStorage.getItem(name);if(value!==null)localStorage.setItem(key(name),value);
    }
   }
   sessionStorage.setItem('rfDeviceScope',scope);
  }
 }catch{}
 const member=(window.rfBrand?.path||location.pathname)==='/role-portal.html',params=new URLSearchParams(location.search);
 const role=member?(params.get('role')==='staff'?'staff':'student'):'admin';
 const storage=(store,key)=>{try{return window[store].getItem(key);}catch{return null;}};
 const last=storage('localStorage',key('rfLastDeviceRole')),pending=storage('localStorage',key(member?'rfMemberLogoutPending:'+role:'rfAdminLogoutPending'));
 const token=storage('sessionStorage',member?'rfMemberSession:'+role:'authToken');
 const active=app||(!pending&&(!!token||last===role));
 let timer=null;
 const style=document.createElement('style');
 style.textContent=`
 #rfSessionSplash{display:none}
 html.rf-session-starting #authWrapper,html.rf-session-starting #mainAppWrapper,html.rf-session-starting #rpTop,html.rf-session-starting #rpMain{display:none!important}
 html.rf-session-starting #rfSessionSplash{position:fixed;inset:0;z-index:2147483640;display:flex;align-items:center;justify-content:center;background:#f2f6fd;color:#15365f;font-family:system-ui,sans-serif;text-align:center;padding:24px;box-sizing:border-box}
 #rfSessionSplash .rf-session-panel{display:flex;flex-direction:column;align-items:center;gap:14px;max-width:340px}
 #rfSessionSplash img{width:68px;height:68px;border-radius:18px}
 #rfSessionSplash strong{font-size:27px;letter-spacing:-.04em}
 #rfSessionSplash small{font-size:14px;line-height:1.5;color:#476384}
 #rfSessionSplash .rf-session-spinner{width:25px;height:25px;border:3px solid #d4e2f5;border-top-color:#235fdb;border-radius:50%;animation:rfSessionSpin .8s linear infinite}
 #rfSessionSplash button{padding:9px 18px;border:0;border-radius:9px;background:#245bd8;color:white;font-size:14px;font-weight:650;cursor:pointer}
 #rfSessionSplash button[hidden]{display:none!important}
 @keyframes rfSessionSpin{to{transform:rotate(360deg)}}
 @media(prefers-reduced-motion:reduce){#rfSessionSplash .rf-session-spinner{animation:none}}
 `;
 document.head.append(style);
 if(active)root.classList.add('rf-session-starting');
 function finish(){
  clearTimeout(timer);timer=null;
  root.classList.remove('rf-session-starting');
 }
 function fail(message='Your workspace is taking longer to connect. Check your internet and try again.'){
  if(!root.classList.contains('rf-session-starting'))return;
  clearTimeout(timer);timer=null;
  const status=document.getElementById('rfSessionMessage'),retry=document.getElementById('rfSessionRetry');
  if(status)status.textContent=message;
  if(retry){retry.hidden=false;retry.onclick=()=>location.reload();}
 }
 window.rfSessionStartup={get active(){return root.classList.contains('rf-session-starting');},finish,fail};
 if(active)timer=setTimeout(()=>fail(),20000);
 // Native cold start initially opens the root URL. Route directly to the
 // last active member portal before rendering the administrator login.
 if(!window.rfBrand&&app&&!member&&!params.has('portal')&&last==='owner'){location.replace('/platform-control');}
 else if(app&&!member&&!params.has('portal')&&['staff','student'].includes(last)&&!storage('localStorage',key('rfMemberLogoutPending:'+last))){
  location.replace((window.rfBrand?.route||((x)=>x))('/role-portal.html?role='+encodeURIComponent(last)));
 }
})();
