(()=>{
'use strict';
const $=id=>document.getElementById(id);
const fmt=t=>t?new Date(t).toLocaleTimeString('en-IN',{hour:'2-digit',minute:'2-digit',second:'2-digit',timeZone:'Asia/Kolkata'}):'—';
const el=(tag,text,cls)=>{const n=document.createElement(tag);if(text!=null)n.textContent=text;if(cls)n.className=cls;return n;};
const btn=(text,click)=>{const b=el('button',text,'btn-secondary');b.type='button';b.onclick=click;return b;};
const driver=$('rpDriverLocation');
if(driver){
 let api,enabled=false,session=null,nativeActive=false,nativeBusy=false,getToken=()=>'',nativeTimer=null,nativeEpoch=0;
 const status=$('rpDriverShareStatus'),start=$('rpDriverShareStart'),stop=$('rpDriverShareStop');
 const message=t=>status.textContent=t;
 const native=()=>window.RFAndroidDriverLocation?.available();
 const controls=()=>{const sharing=!!session||nativeActive;start.disabled=sharing||nativeBusy||!enabled;stop.disabled=(!sharing&&!nativeBusy);driver.dataset.sharing=String(sharing||nativeBusy);};
 async function checkNative(){
  if(!enabled||!native()||document.hidden||nativeBusy||!getToken())return;
  const token=getToken(),g=nativeEpoch;try{const r=await window.RFAndroidDriverLocation.status(token);if(g!==nativeEpoch||token!==getToken())return;nativeActive=!!r.active;if(!session)message(r.message||'Location sharing is off.');controls();}catch{}
 }
 async function stopNative(token=getToken()){
  if(!native()||!token)return;const g=++nativeEpoch;nativeBusy=false;nativeActive=false;controls();
  try{await window.RFAndroidDriverLocation.stop(token);if(g===nativeEpoch&&!session)message('Location sharing is off.');}
  catch{if(g===nativeEpoch)message('Could not confirm stop. Use the Stop button in the Android sharing notification.');}
 }
 async function end(s,text='Location sharing is off.'){
  if(!s)return;
  if(session===s){session=null;controls();message(text);}
  if(s.watch!=null)s.provider.clearWatch(s.watch);
  clearTimeout(s.deadline);clearTimeout(s.rearm);clearInterval(s.timer);
  // The identifier belongs only to this explicit start; an old stop cannot
  // cancel a newer sharing session after an account or device change.
  try{const pending=s.sending;await s.request('/driver-location/stop','POST',{shareId:s.id});if(pending){await pending.catch(()=>{});await s.request('/driver-location/stop','POST',{shareId:s.id});}}
  catch{if(!session&&enabled)message(text+' The server will hide any remaining pin after expiry (within 90 seconds).');}
 }
 function leave(){if(session)void end(session);}
 function configure(ok,request,tokenProvider){
  const oldToken=getToken();api=request;if(tokenProvider)getToken=tokenProvider;enabled=!!ok;driver.hidden=!enabled;clearInterval(nativeTimer);
  if(!enabled){leave();if(native()&&oldToken)void stopNative(oldToken);}else{void checkNative();nativeTimer=setInterval(checkNative,3000);}
  controls();
 }
 window.addEventListener('rf-native-driver-ready',checkNative);
 window.addEventListener('focus',checkNative);
 start.onclick=async()=>{
  if(!enabled||session||nativeActive||nativeBusy||document.hidden)return;
  if(native()){
   const token=getToken();if(!token){message('Sign in again.');return;}
   const g=++nativeEpoch;nativeBusy=true;controls();message('Starting duty GPS sharing… Allow precise location and sharing notifications.');
   try{const r=await window.RFAndroidDriverLocation.start(token);if(g!==nativeEpoch||!enabled){await window.RFAndroidDriverLocation.stop(token);return;}nativeActive=!!r.active;message(r.message||'Duty sharing started.');}
   catch(e){if(g===nativeEpoch)message(e.message||'Could not start duty sharing.');}
   finally{if(g===nativeEpoch){nativeBusy=false;controls();void checkNative();}}
   return;
  }
  const provider=window.RFAndroidLocation?.available()?window.RFAndroidLocation:navigator.geolocation;
  if(!provider){message('Location is unavailable. Open the app or enable location permission.');return;}
  const s={id:crypto.randomUUID(),provider,request:api,last:0,lastSent:0,started:false,sending:null,dutyStartedAt:Date.now(),dutyDeadline:performance.now()+13*3600000};
  session=s;controls();message('Getting GPS location… Keep this screen open.');
  s.deadline=setTimeout(()=>{if(session===s&&!s.started)message('Duty sharing ON · waiting for network/GPS. Keep this screen open.');},45000);
  const send=p=>{
   if(session!==s||document.hidden||s.sending||Date.now()-s.lastSent<8000)return;
   const c=p.coords||{},timestamp=p.timestamp;
   if(![c.latitude,c.longitude,c.accuracy,timestamp].every(Number.isFinite)||timestamp<=s.last||timestamp<Date.now()-45000||timestamp>Date.now()+10000)return;
   s.lastSent=Date.now();s.last=timestamp;
   const first=!s.started;
   s.sending=s.request('/driver-location/'+(first?'start':'update'),'POST',{shareId:s.id,consent:first,resumeAfterOffline:true,dutyStartedAt:s.dutyStartedAt,latitude:c.latitude,longitude:c.longitude,accuracy:c.accuracy,timestamp})
    .then(r=>{if(session!==s)return;s.started=true;s.expiresAt=Date.parse(r.expires_at);clearTimeout(s.deadline);message('Sharing live location with your school admin · '+Math.ceil(c.accuracy)+' m accuracy · updated '+fmt(r.updated_at)+' IST');})
    .catch(e=>{if(session!==s)return;if([401,403,409,423].includes(e.status))void end(s,e.message);else message('Duty sharing ON · waiting for network/GPS. Automatically resumes while this screen is open.');})
    .finally(()=>{s.sending=null;});
  };
  // The existing Android native location watch deliberately times out after
  // 48 seconds for attendance. Re-arm it during this separately consented
  // foreground share; never re-arm on permission denial or in the background.
  function watch(){
   if(session!==s||document.hidden)return;
   try{s.watch=provider.watchPosition(p=>{if(session!==s)return;s.latest=p;send(p);},e=>{
    if(session!==s)return;
    if(e.code===1){void end(s,(e.message||'Location permission denied.')+' Sharing is off.');return;}
    message('Waiting for fresh GPS. Keep Location on and this screen open.');
    if(s.watch!=null)provider.clearWatch(s.watch);s.watch=null;
    clearTimeout(s.rearm);s.rearm=setTimeout(watch,1500);
   },{enableHighAccuracy:true,maximumAge:0,timeout:20000});}
   catch(e){void end(s,'Unable to start location sharing.');}
  }
  watch();
  s.timer=setInterval(()=>{if(session!==s)return;if(document.hidden||performance.now()>=s.dutyDeadline){void end(s,'Duty sharing ended. Start again when on duty.');return;}if(s.started&&Date.now()>=s.expiresAt)message('Duty sharing ON · waiting for network/GPS. Automatically resumes while this screen is open.');if(s.latest)send(s.latest);},3000);
 };
 stop.onclick=()=>{if(native()&&(nativeActive||nativeBusy))void stopNative();else leave();};
 window.addEventListener('pagehide',leave);
 document.addEventListener('visibilitychange',()=>{if(document.hidden&&session)leave();else if(!document.hidden)void checkNative();});
 // The native GPS bridge supports one foreground watch. Do not overlap it
 // with staff attendance, and do not collect while away from the sharing UI.
 $('rpSelfStart')?.addEventListener('click',leave,true);
 $('rpSelfEntry')?.addEventListener('click',leave,true);
 $('rpSelfDeparture')?.addEventListener('click',leave,true);
 window.rfDriverLocation={configure,leave};
}
const root=$('driverLocationView');
if(!root)return;
let timer=null,expiryTimer=null,generation=0,loading=false,request,selected='',map=null,marker=null,circle=null,leafletPromise=null,vectorPromise=null,namesLayer=null,namesSignature='',lastRows=[],mapLoading=false,mapEpoch=0,previouslyLive=new Map(),stoppedDrivers=new Map(),placeGeneration=0,placePending=false,placeAttempt=0,placeResult=null,placeKey='';
const list=$('driverLocationList'),summary=$('driverLocationSummary'),status=$('driverLocationStatus'),mapWrap=$('driverLocationMapWrap'),mapStatus=$('driverLocationMapStatus'),mapTitle=$('driverLocationMapTitle'),mapGoogle=$('driverLocationMapGoogle'),mapBox=$('driverLocationMap'),tileStatus=$('driverLocationTileStatus');
const trip=$('driverLocationTripDetails'),motionText=$('driverLocationMotion'),placeText=$('driverLocationPlace'),directionText=$('driverLocationDirection'),placeNote=$('driverLocationPlaceNote'),nearbyText=$('driverLocationNearby');
const cellKey=r=>[Math.round(Number(r.latitude)/.002),Math.round(Number(r.longitude)/.002)].join(',');
const motionLabel=r=>r.motion==='moving'?'Moving'+(Number.isFinite(Number(r.speed_kmh))&&r.speed_kmh!=null?' · about '+Math.round(Number(r.speed_kmh))+' km/h':''):r.motion==='stopped'?'Stopped / stationary':'Checking movement…';
function clearPlace(){placeGeneration++;placePending=false;placeAttempt=0;placeResult=null;placeKey='';trip.hidden=true;placeText.textContent='';directionText.textContent='';motionText.textContent='';nearbyText.textContent='';namesSignature='';namesLayer?.clearLayers();}
function paintTrip(r){
 if(!r||r.latitude==null||!mapWrap.open)return;
 trip.hidden=false;motionText.textContent=motionLabel(r);motionText.dataset.motion=r.motion||'unknown';
 const key=cellKey(r);
 if(placeResult&&placeKey===key){
  placeText.textContent=placeResult.place?(placeResult.placeSource==='geonames'?'Nearest mapped place: ':'Near ')+placeResult.place:'Place name not available yet';
  nearbyText.textContent=placeResult.nearby?.length?placeResult.nearby.slice(0,5).map(x=>x.name+' ('+x.distanceKm+' km)').join(' · '):'No nearby named place in map data';
  const headingChanged=r.bearing!=null&&placeResult.bearing!=null&&Math.abs(((Number(r.bearing)-Number(placeResult.bearing)+540)%360)-180)>50;
  const dir=r.motion==='moving'&&!headingChanged?placeResult.direction:null;
  directionText.textContent=r.motion==='stopped'?'Not moving':r.motion==='moving'?(dir?(dir.type==='toward'?'Toward ':'Along ')+dir.label:'Direction by road/area not confirmed yet'):'Waiting for reliable movement';
 }else{
  placeText.textContent='Finding current road / area…';nearbyText.textContent='Finding villages and nearby places…';directionText.textContent=r.motion==='stopped'?'Not moving':'Waiting for named direction';
 }
 placeNote.textContent='Movement and travel direction are GPS estimates. Place names refer to the approximate map area.';
 if(marker){const label=el('span',r.name+' · '+(placeResult&&placeKey===key&&(placeResult.road||placeResult.area)?(placeResult.road||placeResult.area):motionLabel(r)));marker.bindTooltip(label,{permanent:true,direction:'top',className:'rf-driver-pin-label',offset:[0,-9]}).openTooltip();}
 paintNearbyLabels(placeResult&&placeKey===key?placeResult.nearby:[]);
}
function paintNearbyLabels(nearby){
 if(!map||!namesLayer)return;
 const points=Array.isArray(nearby)?nearby.filter(x=>Number.isFinite(x.latitude)&&Number.isFinite(x.longitude)&&typeof x.name==='string').slice(0,8):[];
 const signature=JSON.stringify(points);if(namesSignature===signature)return;namesSignature=signature;namesLayer.clearLayers();
 for(const p of points){if(p.distanceKm>6)continue;const label=el('span',p.name);window.L.circleMarker([p.latitude,p.longitude],{radius:3,color:'#387857',weight:1,fillOpacity:.95,interactive:false}).bindTooltip(label,{permanent:true,direction:'right',className:'rf-driver-place-label',offset:[3,0]}).addTo(namesLayer);}
}
async function loadPlace(r){
 if(placePending||!mapWrap.open||document.hidden||selected!==r.id)return;
 const key=cellKey(r),now=Date.now();
 // Selected driver only. Throttle map-name lookups while the exact GPS pin
 // and movement continue to refresh on the normal ten-second poll.
 const newMotion=r.motion==='moving'&&placeResult?.motion!=='moving',newHeading=r.motion==='moving'&&r.bearing!=null&&placeResult?.bearing!=null&&Math.abs(((Number(r.bearing)-Number(placeResult.bearing)+540)%360)-180)>50;
 if(placeAttempt&&now-placeAttempt<(placeKey!==key?20000:newMotion||newHeading||!placeResult?.place?15000:60000))return;
 placePending=true;placeAttempt=now;const epoch=placeGeneration,id=r.id;
 try{
  const res=await request('/api/portal-admin/driver-location/'+encodeURIComponent(id)+'/place',{cache:'no-store'}),d=await res.json();
  if(epoch!==placeGeneration||selected!==id||!mapWrap.open)return;
  if(!res.ok)throw Error(d.error||'Map name lookup unavailable');
  const current=lastRows.find(x=>x.id===id);
  if(!current||current.latitude==null||cellKey(current)!==key||d.retry)return;
  placeKey=key;placeResult={...d,bearing:r.bearing,motion:r.motion};paintTrip(current);
 }catch(e){
  if(epoch===placeGeneration&&mapWrap.open&&selected===id){placeKey=key;placeResult={place:null,direction:null,bearing:r.bearing,motion:r.motion};const current=lastRows.find(x=>x.id===id);if(current)paintTrip(current);}
 }finally{if(epoch===placeGeneration)placePending=false;}
}
function clearPin(){clearPlace();mapEpoch++;mapLoading=false;map?.remove();map=marker=circle=namesLayer=null;namesSignature='';mapBox.hidden=true;mapBox.replaceChildren();mapGoogle.hidden=true;mapGoogle.removeAttribute('href');tileStatus.textContent='';}
function removeMap(){selected='';clearPin();if(mapWrap.open)mapWrap.close();mapStatus.textContent='';}
function loadMapLibrary(){
 if(window.L)return Promise.resolve(window.L);
 if(leafletPromise)return leafletPromise;
 leafletPromise=new Promise((resolve,reject)=>{const css=el('link');css.rel='stylesheet';css.href='/assets/leaflet-1.9.4.css';document.head.append(css);
  const script=el('script');script.src='/assets/leaflet-1.9.4.js';script.onload=()=>resolve(window.L);script.onerror=()=>{leafletPromise=null;script.remove();css.remove();reject(Error('Map could not load.'));};document.head.append(script);});
 return leafletPromise;
}
function loadVectorLibrary(){
 if(window.L?.maplibreGL)return Promise.resolve();
 if(vectorPromise)return vectorPromise;
 vectorPromise=new Promise((resolve,reject)=>{
  const css=el('link');css.rel='stylesheet';css.href='/assets/maplibre-gl-5.24.2.css';document.head.append(css);
  const first=el('script');first.src='/assets/maplibre-gl-5.24.2.js';first.onerror=reject;
  first.onload=()=>{const second=el('script');second.src='/assets/leaflet-maplibre-gl-0.1.4.js';second.onload=resolve;second.onerror=reject;document.head.append(second);};document.head.append(first);
 }).catch(e=>{vectorPromise=null;throw e;});return vectorPromise;
}
async function addDetailedMap(epoch,raster){
 try{
  await loadVectorLibrary();if(epoch!==mapEpoch||!map||!mapWrap.open||!window.L?.maplibreGL||!window.maplibregl)return;
  // Keep the raster map underneath until the labeled vector map is loaded.
  const activeMap=map;activeMap.createPane('rfVectorMap');activeMap.getPane('rfVectorMap').style.zIndex=210;
  const layer=window.L.maplibreGL({style:'https://tiles.openfreemap.org/styles/liberty',pane:'rfVectorMap',interactive:false,attributionControl:false});
  layer.addTo(activeMap);const container=layer.getContainer();container.style.opacity='0';const gl=layer.getMaplibreMap();
  let done=false;const fallback=()=>{if(done||epoch!==mapEpoch)return;done=true;try{activeMap.removeLayer(layer);}catch{}};
  const timeout=setTimeout(fallback,12000);gl.once('load',()=>{if(done||epoch!==mapEpoch)return;done=true;clearTimeout(timeout);container.style.opacity='1';activeMap.removeLayer(raster);activeMap.attributionControl.addAttribution('<a href="https://openfreemap.org/" target="_blank" rel="noopener noreferrer">OpenFreeMap</a> · © OpenMapTiles · © OpenStreetMap contributors');tileStatus.textContent='';});
  gl.on('error',()=>{if(!done){clearTimeout(timeout);fallback();}});
 }catch{} // Older phones / WebGL unavailable: keep normal street map and local names.
}
const googleURL=r=>'https://www.google.com/maps/search/?api=1&query='+encodeURIComponent(r.latitude+','+r.longitude);
function showPin(r){
 if(!map||selected!==r.id||r.latitude==null)return;
 const point=[Number(r.latitude),Number(r.longitude)],accuracy=Number(r.accuracy);
 if(!marker){marker=window.L.circleMarker(point,{radius:9,color:'#fff',weight:3,fillColor:'#1664df',fillOpacity:1}).addTo(map);circle=window.L.circle(point,{radius:accuracy,color:'#1664df',fillOpacity:.13,weight:1}).addTo(map);map.setView(point,15);}
 else{const previous=marker.getLatLng();marker.setLatLng(point);circle.setLatLng(point).setRadius(accuracy);if(previous.lat!==point[0]||previous.lng!==point[1])map.panTo(point,{animate:false});}
 paintTrip(r);
}
async function paintMap(r){
 if(!mapWrap.open||!selected)return;
 if(!r||r.latitude==null||r.longitude==null){clearPin();mapStatus.textContent=(r?.name||'Driver')+(r?.duty_active?' has no recent GPS update. Duty sharing may resume when network/GPS returns.':' is not currently sharing location. Waiting for a fresh GPS update.');return;}
 mapTitle.textContent=r.name+' · Live Location';mapStatus.textContent='Updated '+fmt(r.captured_at)+' IST · GPS accuracy '+Math.ceil(r.accuracy)+' m';
 mapGoogle.href=googleURL(r);mapGoogle.hidden=false;paintTrip(r);void loadPlace(r);
 if(map){showPin(r);return;}if(mapLoading)return;
 mapLoading=true;const epoch=++mapEpoch;mapBox.hidden=false;tileStatus.textContent='Loading map…';
 try{await loadMapLibrary();if(epoch!==mapEpoch||!mapWrap.open||selected!==r.id)return;
  const current=lastRows.find(x=>x.id===selected);if(!current||current.latitude==null){clearPin();return;}
  map=window.L.map(mapBox,{scrollWheelZoom:false});
  const tiles=window.L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png',{maxZoom:19,attribution:'© <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener noreferrer">OpenStreetMap</a> contributors'});
  tiles.on('tileload',()=>{if(epoch===mapEpoch)tileStatus.textContent='';});
  tiles.on('tileerror',()=>{if(epoch===mapEpoch)tileStatus.textContent='Street map tiles unavailable. GPS pin still updates; open the latest point in Google Maps if needed.';});
  tiles.addTo(map);namesLayer=window.L.layerGroup().addTo(map);showPin(current);void addDetailedMap(epoch,tiles);map.invalidateSize();requestAnimationFrame(()=>{if(epoch===mapEpoch)map?.invalidateSize();});
 }catch(e){if(epoch===mapEpoch){mapBox.hidden=true;tileStatus.textContent='Map unavailable. Open the latest point in Google Maps.';}}
 finally{if(epoch===mapEpoch)mapLoading=false;}
}
function viewMap(id){
 const r=lastRows.find(x=>x.id===id);if(!r)return;
 clearPin();selected=id;mapTitle.textContent=r.name+' · Live Location';mapStatus.textContent='Loading location…';
 if(!mapWrap.open)mapWrap.showModal();
 void paintMap(r);
}
$('driverLocationMapClose').onclick=removeMap;
$('driverLocationMapRefresh').onclick=()=>{placeAttempt=0;void refresh();};
$('driverLocationMapArea').onclick=()=>map?.setZoom(15);
$('driverLocationMapStreet').onclick=()=>map?.setZoom(17);
mapWrap.addEventListener('close',()=>{if(!mapWrap.open){selected='';clearPin();mapStatus.textContent='';}});
const alertBox=$('driverLocationAlert'),alertText=$('driverLocationAlertText');
function paintAlerts(){
 if(!alertBox)return;
 alertBox.hidden=!stoppedDrivers.size;alertText.textContent=[...stoppedDrivers.values()].map(r=>r.name+' · '+fmt(r.at)+' IST').join(' | ');
}
$('driverLocationAlertDismiss')?.addEventListener('click',()=>{stoppedDrivers.clear();paintAlerts();});
function render(rows){
 lastRows=rows;
 const live=rows.filter(r=>r.latitude!=null&&r.longitude!=null);
 const current=new Map(live.map(r=>[r.id,r.name]));
 for(const [id,name] of previouslyLive)if(!current.has(id))stoppedDrivers.set(id,{name,at:new Date().toISOString()});
 for(const id of current.keys())stoppedDrivers.delete(id);
 previouslyLive=current;paintAlerts();
 summary.textContent=rows.length+' drivers · '+live.length+' sharing live location'+(rows.some(r=>r.duty_active&&r.latitude==null)?' · '+rows.filter(r=>r.duty_active&&r.latitude==null).length+' waiting for network/GPS':'');
 list.replaceChildren();
 for(const r of rows){
  const active=r.latitude!=null&&r.longitude!=null,c=el('article',null,'option-card driver-location-card');const name=el('h3'),nameLink=btn(r.name,()=>viewMap(r.id));nameLink.className='driver-name-button';nameLink.setAttribute('aria-label','View live location for '+r.name);name.append(nameLink);c.append(name,el('p','Staff ID: '+r.staff_code),el('strong',active?'● Live location':r.duty_active?'◉ No recent GPS':'○ Not sharing','driver-location-state '+(active?'driver-live':'')));
  if(active){c.append(el('p',motionLabel(r)),el('p','Updated '+fmt(r.captured_at)+' IST · GPS accuracy '+Math.ceil(r.accuracy)+' m'));
   c.append(btn('View live map',()=>viewMap(r.id)));const a=el('a','Open in Google Maps','btn-secondary');a.href=googleURL(r);a.target='_blank';a.rel='noopener noreferrer';c.append(a);
  }else c.append(el('p',r.duty_active?'Waiting for a fresh GPS/network update. Duty may still be active.':'Waiting for the driver to start sharing.'));
  list.append(c);
 }
 if(!rows.length)list.append(el('p','No active drivers. Add Driver in Staff Database first.'));
 if(selected&&mapWrap.open)void paintMap(rows.find(x=>x.id===selected));
}
async function refresh(g=generation){
 if(loading||root.classList.contains('hidden')||document.hidden)return;
 loading=true;const ctl=new AbortController(),timeout=setTimeout(()=>ctl.abort(),12000);
 try{const res=await request('/api/portal-admin/driver-location',{cache:'no-store',signal:ctl.signal}),data=await res.json();if(g!==generation||document.hidden)return;if(!res.ok)throw Error(data.error||'Driver location unavailable.');
  render((data.drivers||[]).map(r=>({...r,localExpiry:r.expires_at?Date.now()+Math.max(0,Date.parse(r.expires_at)-Date.parse(data.serverTime)):0})));status.textContent='Updated '+fmt(data.serverTime)+' IST · Refreshes every 10 seconds';
 }catch(e){if(g===generation){lastRows=[];list.replaceChildren();clearPin();if(mapWrap.open)mapStatus.textContent='Location could not be refreshed. No stale pin is shown.';summary.textContent='Location unavailable';status.textContent=e.message;}}
 finally{clearTimeout(timeout);if(g===generation)loading=false;}
}
window.openDriverLocation=api=>{request=api;clearInterval(timer);generation++;loading=false;lastRows=[];previouslyLive.clear();stoppedDrivers.clear();paintAlerts();list.replaceChildren();removeMap();status.textContent='Loading drivers…';void refresh();timer=setInterval(()=>void refresh(),10000);clearInterval(expiryTimer);expiryTimer=setInterval(()=>{if(lastRows.some(r=>r.latitude!=null&&Date.now()>=r.localExpiry))render(lastRows.map(r=>r.latitude!=null&&Date.now()>=r.localExpiry?{...r,latitude:null,longitude:null,accuracy:null}:r));},1000);};
window.closeDriverLocation=()=>{generation++;clearInterval(timer);clearInterval(expiryTimer);timer=expiryTimer=null;loading=false;lastRows=[];previouslyLive.clear();stoppedDrivers.clear();paintAlerts();list.replaceChildren();removeMap();};
$('driverLocationRefresh').onclick=()=>void refresh();
document.addEventListener('visibilitychange',()=>{if(document.hidden){lastRows=[];list.replaceChildren();removeMap();}else if(timer)void refresh();});
})();
