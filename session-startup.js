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
 const storage=(store,key)=>{try{return window[store].getItem(key);}catch{return null;}};
 const last=storage('localStorage',key('rfLastDeviceRole'));
 // Even a cookie-only returning user must wait for the server.
 const owner=location.pathname==='/platform-control';
 let timer=null;
 root.classList.add('rf-session-starting');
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
 timer=setTimeout(()=>fail(),20000);
 // Native cold start initially opens the root URL. Route directly to the
 // last active member portal before rendering the administrator login.
 if(!owner&&!window.rfBrand&&app&&!member&&!params.has('portal')&&last==='owner'){location.replace('/platform-control');}
 else if(!owner&&app&&!member&&!params.has('portal')&&['staff','student'].includes(last)&&!storage('localStorage',key('rfMemberLogoutPending:'+last))){
  location.replace((window.rfBrand?.route||((x)=>x))('/role-portal.html?role='+encodeURIComponent(last)));
 }
})();
