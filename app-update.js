(() => {
 'use strict';
 if(!document.documentElement.classList.contains('rf-android-app'))return;
 const release=document.querySelector('meta[name="rf-app-release"]')?.content;
 const installed=navigator.userAgent.match(/ResultForgeAndroid\/([\d.]+)/)?.[1]||'1.0';
 const scopedKey=window.rfDeviceKey||((key)=>key);
 const seenKey=scopedKey('rf-android-seen-release'),snoozeKey=scopedKey('rf-android-update-snooze');
 let checking=false,banner=null,shown='',nextCheck=null,delay=120000,manualQueued=false;
 function greater(a,b){const x=String(a).split('.').map(Number),y=String(b).split('.').map(Number);for(let i=0;i<Math.max(x.length,y.length);i++){const d=(x[i]||0)-(y[i]||0);if(d)return d>0;}return false;}
 function store(key,value){try{localStorage.setItem(key,value);}catch{}}
 function read(key){try{return localStorage.getItem(key);}catch{return null;}}
 function dismiss(){banner?.remove();banner=null;}
 function show(kind,version,manual=false,downloadPath=null){
  const key=kind+':'+version;if(banner&&shown===key&&!manual)return;
  try{const idle=JSON.parse(read(snoozeKey)||'{}');if(!manual&&idle.key===key&&Date.now()<idle.until){if(banner&&shown!==key)dismiss();return;}}catch{}
  if(document.querySelector('dialog[open]')&&!manual)return;
  shown=key;dismiss();banner=document.createElement('aside');banner.className='rf-app-update no-print';banner.setAttribute('role','status');
  const title=document.createElement('strong'),p=document.createElement('p'),actions=document.createElement('div');actions.className='rf-app-update-actions';
  title.textContent=kind==='apk'?'New Android app available':kind==='web'?((window.rfBrand?.name||'ResultForge')+' update available'):kind==='welcome'?'Your new app layout is ready':kind==='pending'?'Android update is being prepared':kind==='unavailable'?'Android update not ready':'App is up to date';
  p.textContent=kind==='apk'?'Version '+version+' is ready. Tap Update app, then confirm Install in Android. Your school account and data stay unchanged.':kind==='web'?'New improvements are ready. Save your current work before applying the update.':kind==='welcome'?'Use the bottom tabs for Students, Fees, Accounts and Staff. All your existing school data is unchanged.':kind==='pending'?'Your school’s signed app update is being built automatically. You will see Update app when it is ready.':kind==='unavailable'?'Your existing app still works. The native update is not available yet; check again later or contact your school administrator.':'You already have the latest available update.';
  const later=document.createElement('button');later.type='button';later.className='rf-app-update-secondary';later.textContent=kind==='web'||kind==='apk'?'Later':'Got it';
  later.onclick=()=>{store(snoozeKey,JSON.stringify({key,until:Date.now()+3600000}));dismiss();};actions.append(later);
  if(kind==='apk'){
   const link=document.createElement('a');link.href=downloadPath||'/download/resultforge.apk';if(!window.rfBrand)link.download='ResultForge.apk';link.className='rf-app-update-primary';link.textContent='Update app';actions.append(link);
  }else if(kind==='web'){
   const apply=document.createElement('button');apply.type='button';apply.className='rf-app-update-primary';apply.textContent='Update now';
   apply.onclick=()=>{if(confirm('Apply the update now? Save any unfinished entries before continuing.'))location.reload();};actions.append(apply);
  }
  banner.append(title,p,actions);document.body.append(banner);
 }
 async function check(manual=false){
  if(checking){if(manual)manualQueued=true;return;}if(document.hidden){clearTimeout(nextCheck);nextCheck=setTimeout(()=>check(),120000);return;}checking=true;
  try{
   const response=await fetch('/api/app-version',{cache:'no-store'});if(!response.ok)throw Error('Update service unavailable.');
   const value=await response.json();delay=value.nativeUpdatePending?20000:120000;if(!value.revision||!value.apkVersion)throw Error('Update information unavailable.');
   if(greater(value.apkVersion,installed)&&(!window.rfBrand||value.apkDownloadPath))show('apk',value.apkVersion,manual,value.apkDownloadPath);
   else if(value.revision!==release)show('web',value.revision,manual);
   else if(manual)show(value.nativeUpdatePending?'pending':value.nativeUpdateUnavailable?'unavailable':'current',value.revision,true);
   else {
    // A withdrawn APK or superseded release must not leave a stale download
    // action visible. Welcome notices may remain until dismissed.
    if(banner&&/^(apk|web):/.test(shown))dismiss();
    if(document.getElementById('mainAppWrapper')&&!document.getElementById('mainAppWrapper').classList.contains('hidden')){
    const seen=read(seenKey);
    if(seen!==release){store(seenKey,release);if(!seen)show('welcome',release);}
    }
   }
  }catch(e){if(manual)alert(e.message||'Could not check for updates.');}finally{checking=false;clearTimeout(nextCheck);if(manualQueued){manualQueued=false;setTimeout(()=>check(true),0);}else nextCheck=setTimeout(()=>check(),delay);}
 }
 window.RFCheckAppUpdate=()=>check(true);
 function init(){check();window.addEventListener('focus',()=>check());window.addEventListener('online',()=>check());document.addEventListener('visibilitychange',()=>{if(!document.hidden)check();});
  const app=document.getElementById('mainAppWrapper');if(app)new MutationObserver(()=>{if(!app.classList.contains('hidden'))check();}).observe(app,{attributes:true,attributeFilter:['class']});
 }
 if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',init,{once:true});else init();
})();
