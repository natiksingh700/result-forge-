(() => {
'use strict';
const $=id=>document.getElementById(id),model='human-3.3.6-faceres';
let api=null,enabled=false,active=false,current=null,stream=null,engine=null,loadPromise=null,epoch=0,busy=false,cancelLocation=null,stickyMessage=false;
const time=v=>v?new Intl.DateTimeFormat('en-IN',{timeZone:'Asia/Kolkata',hour:'numeric',minute:'2-digit'}).format(new Date(v)):'—';
let previewTimer, idleTimer, detection=Promise.resolve();
function message(value,error=false,sticky=false,good=false){stickyMessage=sticky;const n=$('rpSelfAttendanceMessage');if(n.textContent!==value)n.textContent=value;n.dataset.tone=good?'good':'';n.classList.toggle('rf-self-error',error);}
function controls(){const ready=enabled&&active&&!busy&&!!current;const allow=ready&&(current.entryAllowed||current.departureAllowed);$('rpSelfStart').disabled=!allow||!!stream;$('rpSelfEntry').disabled=!allow||!stream||!current.entryAllowed;$('rpSelfDeparture').disabled=!allow||!stream||!current.departureAllowed;$('rpSelfStop').disabled=!stream&&!busy;$('rpSelfRefresh').disabled=!enabled||busy;}
function stop(){epoch++;clearTimeout(previewTimer);clearTimeout(idleTimer);cancelLocation?.();releaseGPS();$('rpSelfReview').hidden=true;$('rpSelfReview').onclick=null;stream?.getTracks().forEach(t=>t.stop());stream=null;const video=$('rpSelfVideo');video.srcObject=null;video.hidden=true;busy=false;controls();}
function render(s,preserve=false){const keep=preserve&&stickyMessage&&current?.today===s.today&&current?.entryAllowed===s.entryAllowed&&current?.departureAllowed===s.departureAllowed&&current?.locationAccuracyLimit===s.locationAccuracyLimit;current=s;$('rpSelfGPSMode').textContent=s.locationVerificationMode==='flexible'?'GPS verification: Flexible · campus '+s.locationRadius+' m · accuracy limit '+s.locationAccuracyLimit+' m.':'GPS verification: Strict (entire estimated area).';
 const reviews=Array.isArray(s.reviews)?s.reviews:[];
 $('rpSelfReviewStatus').textContent=reviews.map(r=>(r.phase==='entry'?'Entry':'Departure')+' request: '+(r.status==='pending'?'Awaiting school admin approval (not marked yet)':r.status==='superseded'?'Attendance recorded normally':r.status.charAt(0).toUpperCase()+r.status.slice(1))).join(' · ');
if(stream&&(s.attendanceEnabled===false||(!s.entryAllowed&&!s.departureAllowed)))stop();const rec=s.record;$('rpSelfState').textContent=(s.name?s.name+' · ':'')+s.today+' · '+(rec?.day_result||rec?.status||'Not marked');$('rpSelfEntryTime').textContent=time(rec?.entry_at);$('rpSelfDepartureTime').textContent=time(rec?.departure_at);if(s.attendanceEnabled===false)message('Staff attendance has been switched OFF by your school administrator. Previous attendance is unchanged.',true);else if(s.locationNeedsCorrection)message('School location needs correction. Ask your school administrator to save the correct school map pin.',true);else if(!s.configured)message('School location is not configured. Ask your school administrator.',true);else if(!s.enrolled)message('Face enrollment is missing. Ask your school administrator to enroll your face with consent.',true);else if(!s.entryAllowed&&!s.departureAllowed)message(rec?.departure_at?'Today’s attendance is complete.':(s.cutoffClosed&&!rec?'Entry cutoff passed. Contact your school administrator.':'No attendance action is currently available.'));else if(!keep&&!stream)message('Start the camera at your school. Location and two live face frames are required.');controls();}
async function refresh(){if(!active||!enabled||!api||busy)return;const token=epoch;try{const r=await api('/self-attendance');if(token===epoch&&enabled&&active&&!busy)render(r,true);}catch(e){if(token===epoch&&!busy){stop();current=null;message(e.message,true);controls();}}}
function close(){active=false;stop();current=null;message('');$('rpSelfGPSMode').textContent='';$('rpSelfReviewStatus').textContent='';$('rpSelfState').textContent='Loading today’s attendance…';$('rpSelfEntryTime').textContent=$('rpSelfDepartureTime').textContent='—';controls();}
// Only the staff member's explicit My attendance tap requests the camera.
// Initial dashboard loads, automatic refreshes and restored views stay idle.
async function open(fromTap=false){
 if(!enabled||busy||stream)return;
 const token=epoch;
 active=true;controls();
 await refresh();
 if(fromTap===true&&activeToken(token)&&!document.hidden&&!stream)await start();
}
function configure(on,fn,show,fromTap=false){
 api=fn;enabled=!!on;$('rpSelfAttendance').hidden=!enabled;
 if(!enabled||!show){if(active||current)close();return;}
 if(!active||fromTap===true)open(fromTap);
}
async function modelScript(){if(window.Human)return;await new Promise((ok,no)=>{const s=document.createElement('script');s.src='/attendance-model/human.js';s.onload=ok;s.onerror=()=>{s.remove();no(Error('Could not load the school’s face model. Retry when connected.'));};document.head.append(s);});}
async function createEngine(backend){await modelScript();const h=new window.Human.Human(window.RFStaffFace.config(backend));await h.init();await h.load();return h;}
async function getEngine(){if(engine)return engine;if(!loadPromise)loadPromise=(async()=>{message('Loading live-face model…');try{engine=await createEngine('webgl');}catch{engine=await createEngine('cpu');}return engine;})().catch(()=>{loadPromise=null;engine=null;throw Error('Face recognition could not start. Check camera/browser compatibility or ask the school administrator.');});return loadPromise;}
// Start a fresh read while the camera/model starts, then a separate one
// while live frames are captured. Keep only the latest fix in memory.
// The server still validates both positions and issues the same challenge.
let gps=null;
function releaseGPS(){
 const prior=gps;gps=null;
 if(prior?.id!=null)prior.provider.clearWatch(prior.id);
}
function prepareGPS(){
 releaseGPS();
 const provider=window.RFAndroidLocation?.available()?window.RFAndroidLocation:navigator.geolocation;
 if(!provider)return;
 const session={provider,latest:null,receive:null,failed:null};gps=session;
 try{
  session.id=provider.watchPosition(p=>{
   if(gps!==session)return;
   session.latest=p;session.receive?.(p);
  },e=>{
   if(gps!==session)return;
   if(e.code===1)session.denied=e;
   session.failed?.(e);
  },{enableHighAccuracy:true,maximumAge:0,timeout:12000});
 }catch{gps=null;}
}
// A cold GPS fix may be coarse. Wait for a fresh sufficiently accurate
// reading instead of rejecting the first one; never relax the server fence.
function liveLocation(validate,phase){return new Promise((resolve,reject)=>{
 if(!gps||(gps.latest&&Date.now()-gps.latest.timestamp>5000))prepareGPS();
 const session=gps;
 if(!session){reject(Error('Precise location is unavailable. Check the school app’s Location permission.'));return;}
 const limit=Number.isFinite(current?.locationAccuracyLimit)&&current.locationAccuracyLimit>0?Math.min(500,current.locationAccuracyLimit):50;
 let finished=false,best=Infinity,pending=false,expired=false,lastAttempt=0,lastLocationError='',lastSample=null;
 const reviewButton=$('rpSelfReview'),canReview=phase&&!current?.reviews?.some(r=>r.phase===phase);
 const offerReview=sample=>{if(!canReview||sample.accuracy>500)return;lastSample=sample;reviewButton.hidden=false;reviewButton.onclick=()=>{if(finished||pending||Date.now()-lastSample.timestamp>60000)return;finish(null,{reviewLocation:lastSample});};};
 const finish=(error,result)=>{
  if(finished)return;finished=true;clearTimeout(deadline);reviewButton.hidden=true;reviewButton.onclick=null;
  if(gps===session)releaseGPS();
  if(cancelLocation===cancel)cancelLocation=null;
  if(error)reject(typeof error==='string'?Error(error):error);else resolve(result);
 };
 const cancel=()=>finish('Location check cancelled.');
 const timeoutError=()=>lastLocationError||(best<Infinity?'GPS accuracy is '+Math.ceil(best)+' m; the GPS accuracy limit is '+limit+' m. Enable precise location and Google Location Accuracy, move near a window or outdoors at school and retry.':'Could not get a fresh GPS location. Turn on device Location and Google Location Accuracy, then retry in an open area at school.');
 const deadline=setTimeout(()=>{expired=true;if(!pending)finish(timeoutError());},45000);
 cancelLocation=cancel;
 session.receive=async p=>{
   if(finished||expired)return;
   const {latitude,longitude,accuracy}=p.coords||{},timestamp=p.timestamp,now=Date.now();
   if(!Number.isFinite(latitude)||Math.abs(latitude)>90||!Number.isFinite(longitude)||Math.abs(longitude)>180||!Number.isFinite(accuracy)||accuracy<=0||!Number.isFinite(timestamp)||timestamp<now-60000||timestamp>now+10000)return;
   best=Math.min(best,accuracy);
   if(accuracy>limit){if(!pending){offerReview({latitude,longitude,accuracy,timestamp});message(lastLocationError||'GPS accuracy: '+Math.ceil(accuracy)+' m. Waiting for '+limit+' m or better (GPS accuracy limit)…'+(!reviewButton.hidden?' If you are at school, you can request admin approval.':''));}return;}
   if(pending||now-lastAttempt<1000)return;
   pending=true;reviewButton.hidden=true;lastAttempt=now;
   try{
    const result=await validate({latitude,longitude,accuracy,timestamp});
    if(!finished)finish(null,result);
   }catch(e){
    if(finished)return;
    if(e.code!=='ATTENDANCE_LOCATION_RETRY'){finish(e);return;}
    lastLocationError=e.message;offerReview({latitude,longitude,accuracy,timestamp});
    if(expired){finish(timeoutError());return;}
    message(lastLocationError+' Checking for a better reading…');
   }finally{pending=false;}
  };
 session.failed=e=>{
   if(finished||pending||expired)return;
   if(e.code===1){finish(e.message||'Location permission denied. Allow precise location in Android app settings or Chrome site settings, then retry.');return;}
   message(lastLocationError||'Waiting for a fresh GPS fix. Keep Location on and move near a window or outside at school…');
  };
 if(session.denied)session.failed(session.denied);
 else if(session.latest)session.receive(session.latest);
});}
const activeToken=t=>t===epoch&&active&&enabled;
async function start(){if(stream||busy||!enabled||!active||!current||(!current.entryAllowed&&!current.departureAllowed))return;busy=true;controls();const token=epoch;
 try{
  if(!navigator.mediaDevices?.getUserMedia)throw Error('Camera requires a supported HTTPS browser.');
  const camera=await navigator.mediaDevices.getUserMedia({video:{facingMode:'user',width:{ideal:1280},height:{ideal:720}},audio:false});
  if(!activeToken(token)){camera.getTracks().forEach(t=>t.stop());return;}
  stream=camera;const video=$('rpSelfVideo');video.hidden=false;video.srcObject=camera;await video.play();if(!activeToken(token))return;prepareGPS();await getEngine();
  if(activeToken(token)){
   message('Looking for one face. Keep your whole face in the camera view.');
   previewTimer=setTimeout(()=>preview(token),150);
   idleTimer=setTimeout(()=>{
    if(activeToken(token)&&stream&&!busy){stop();message('Camera paused. Tap Start face camera to try again.');}
   },90000);
  }
 }catch(e){if(activeToken(token)){stop();message(e.name==='NotAllowedError'?'Camera access denied. Allow the camera for the school app or browser, then retry.':e.name==='NotReadableError'?'Camera is busy. Close other camera apps and retry.':e.message||'Camera could not start. Allow permission and retry.',true,true);}}
 finally{if(activeToken(token)){busy=false;controls();}}
}
function snapshot(video,max=960){
 const ratio=Math.min(1,max/Math.max(video.videoWidth,video.videoHeight));
 const canvas=document.createElement('canvas');
 canvas.width=Math.round(video.videoWidth*ratio);canvas.height=Math.round(video.videoHeight*ratio);
 canvas.getContext('2d').drawImage(video,0,0,canvas.width,canvas.height);
 return canvas;
}
// Human mutates its settings on each detect. Serialize preview and attendance,
// and explicitly restore all identity and live checks for every real capture.
function detect(canvas,t,previewOnly=false){
 const job=detection.then(async()=>{
  if(!activeToken(t)||!stream||(previewOnly&&busy))throw Error('Camera was stopped.');
  const enabled=!previewOnly;
  const options={face:{description:{enabled},antispoof:{enabled},liveness:{enabled}}};
  const run=async h=>{
   const result=await h.detect(canvas,options);
   if(result?.error)throw Error('Face detector could not start. Reload and try again.');
   return result;
  };
  const h=await getEngine();
  try{return await run(h);}catch(e){
   if(!activeToken(t)||h.config.backend==='cpu')throw e;
   engine=await createEngine('cpu');loadPromise=Promise.resolve(engine);
   return run(engine);
  }
 });
 detection=job.then(()=>{},()=>{});
 return job;
}
async function preview(t){
 const ready=()=>activeToken(t)&&stream&&!busy;
 if(!ready())return;
 const video=$('rpSelfVideo'),tools=window.RFStaffFace;
 try{
  if(video.readyState<2||!video.videoWidth||!video.videoHeight)return;
  const raw=snapshot(video,480),canvas=tools.padded(raw);
  const result=await detect(canvas,t,true);
  if(!ready())return;
  const scale=canvas.width/Math.min(960,Math.max(video.videoWidth,video.videoHeight));
  tools.visible(result,120*scale);
  message('Face detected. Tap '+(current.entryAllowed?'Mark Entry':'Mark Departure')+' for live verification.',false,false,true);
 }catch(e){if(ready())message(e.message,true);}
 finally{if(ready())previewTimer=setTimeout(()=>preview(t),1100);}
}
async function scanFrame(t,usePadding){
 const video=$('rpSelfVideo'),tools=window.RFStaffFace;
 await tools.freshFrame(video,()=>activeToken(t)&&stream,180);
 const canvas=snapshot(video);
 const result=await detect(usePadding?tools.padded(canvas):canvas,t);
 const face=tools.visible(result);
 return {...tools.read(face,.50),canvas,usePadding};
}
// Uploaded profile portraits can be mirrored selfies and use a smaller
// input resolution. Try a matching normalized orientation on a live sample;
// no image is uploaded or stored and this is not a second live capture.
async function alternateSample(source,t,usePadding){
 const ratio=Math.min(1,640/Math.max(source.width,source.height)),canvas=document.createElement('canvas');
 canvas.width=Math.round(source.width*ratio);canvas.height=Math.round(source.height*ratio);
 const ctx=canvas.getContext('2d');
 // A bounded exposure correction helps when the portrait was taken in
 // brighter/darker lighting. Estimate only from the centre of the live image.
 const probe=document.createElement('canvas');probe.width=32;probe.height=32;
 const pc=probe.getContext('2d');pc.drawImage(source,source.width*.25,source.height*.2,source.width*.5,source.height*.6,0,0,32,32);
 const pixels=pc.getImageData(0,0,32,32).data;let sum=0;
 for(let i=0;i<pixels.length;i+=4)sum+=.2126*pixels[i]+.7152*pixels[i+1]+.0722*pixels[i+2];
 const mean=sum/1024,gain=Math.max(.82,Math.min(1.28,125/Math.max(1,mean)));
 ctx.filter='brightness('+gain+')';
 ctx.translate(canvas.width,0);ctx.scale(-1,1);ctx.drawImage(source,0,0,canvas.width,canvas.height);
 const tools=window.RFStaffFace;
 const result=await detect(usePadding?tools.padded(canvas):canvas,t);
 if(!activeToken(t))return null;
 return tools.read(tools.visible(result,120*ratio),.50);
}
async function scan(phase){if(busy||!stream||!current?.[phase+'Allowed']||!active||!enabled)return;busy=true;clearTimeout(previewTimer);clearTimeout(idleTimer);controls();const token=epoch;
 try{
  message('Checking your current school location…');
  let first=await liveLocation(location=>api('/self-attendance/challenge','POST',{phase,location}),phase),review=!!first.reviewLocation;
  if(!activeToken(token))return;
  if(review)first=await api('/self-attendance/challenge','POST',{phase,review:true,location:first.reviewLocation});
  let {challenge}=first;if(!activeToken(token))return;
  if(!review)prepareGPS();
  const frames=[],recent=[];let lastError,attempt=0;const started=Date.now();
  async function collect(target){
   while(attempt<12&&frames.length<target&&Date.now()-started<35000){
    try{
     const {canvas,usePadding,...face}=await scanFrame(token,attempt++%2===0);
     if(!activeToken(token))return;
     frames.push(face);recent.push({canvas,usePadding,face});
     if(recent.length>2)recent.shift();
     message('Live face captured · '+frames.length+' of '+target+'. Keep looking at the camera.');
    }catch(e){
     if(!activeToken(token))return;
     lastError=e;message(e.message,true);
    }
   }
  }
  async function submit(){
   if(!activeToken(token))throw Error('Camera was stopped.');
   if(!review){
    message('Verifying your face and school location…');
    const result=await liveLocation(location=>api('/self-attendance/scan','POST',{phase,location,frames,challenge,model}),phase);
    if(!result.reviewLocation)return result;
    if(!activeToken(token))throw Error('Camera was stopped.');
    const pending=await api('/self-attendance/challenge','POST',{phase,review:true,location:result.reviewLocation});
    challenge=pending.challenge;review=true;
   }
   if(!activeToken(token))throw Error('Camera was stopped.');
   message('Sending face-checked request for school admin approval…');
   return api('/self-attendance/scan','POST',{phase,review:true,frames,challenge,model});
  }
  message('Look straight at the camera. Capturing automatically…');
  await collect(3);
  if(!activeToken(token))return;
  if(frames.length<2)throw lastError||Error('Could not capture two clear live frames. Try again.');
  let result;
  try{result=await submit();}
  catch(e){
   // Only an explicit identity rejection may retry. Never repeat a write
   // after a network error or an ambiguous server response.
   if(!activeToken(token)||e.code!=='ATTENDANCE_FACE_RETRY')throw e;
   message('Checking one more angle. Hold still in good light.');
   if(!review)prepareGPS();
   await collect(4);
   const alternateStarted=Date.now();
   for(const {canvas,usePadding,face} of recent){
    if(!activeToken(token))return;
    if(Date.now()-alternateStarted>12000)break;
    try{
     const alt=await alternateSample(canvas,token,usePadding);
     if(alt&&alt.embedding.length===face.embedding.length)face.alternate=alt;
    }catch{/* Only the successful original frames are required. */}
   }
   result=await submit();
  }
  recent.length=0;
  if(!activeToken(token))return;
  stop();render(result.selfAttendance);
  if(result.reviewRequested)message('Request sent. Your attendance is not marked until the school administrator verifies you in person and approves.',false,true);
  else message((phase==='entry'?'Entry':'Departure')+(result.already?' already marked':' marked successfully')+' · '+time(result.recordedAt)+'. Your school register has been updated.'+(result.flexibleUncertainty?' Flexible GPS estimate accepted.':''),false,true,true);
 }catch(e){if(activeToken(token)){stop();message(e.message||'Attendance could not be marked. Try again.',true,true);}}
 finally{if(activeToken(token)){busy=false;controls();}}
}
$('rpSelfStart').onclick=start;$('rpSelfStop').onclick=()=>{stop();message('Camera stopped.');};$('rpSelfEntry').onclick=()=>scan('entry');$('rpSelfDeparture').onclick=()=>scan('departure');$('rpSelfRefresh').onclick=refresh;
window.addEventListener('pagehide',stop);document.addEventListener('visibilitychange',()=>{if(document.hidden)stop();else if(active&&enabled)refresh();});
setInterval(()=>{if(active&&enabled&&!busy&&!document.hidden)refresh();},30000);
window.rfSelfAttendance={configure,open,close};
})();
