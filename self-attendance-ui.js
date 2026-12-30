(() => {
'use strict';
const $=id=>document.getElementById(id),model='human-3.3.6-faceres';
let api=null,enabled=false,active=false,current=null,stream=null,engine=null,loadPromise=null,epoch=0,busy=false,cancelLocation=null,stickyMessage=false;
const time=v=>v?new Intl.DateTimeFormat('en-IN',{timeZone:'Asia/Kolkata',hour:'numeric',minute:'2-digit'}).format(new Date(v)):'—';
function message(value,error=false,sticky=false){stickyMessage=sticky;const n=$('rpSelfAttendanceMessage');n.textContent=value;n.classList.toggle('rf-self-error',error);}
function controls(){const ready=enabled&&active&&!busy&&!!current;const allow=ready&&(current.entryAllowed||current.departureAllowed);$('rpSelfStart').disabled=!allow||!!stream;$('rpSelfEntry').disabled=!allow||!stream||!current.entryAllowed;$('rpSelfDeparture').disabled=!allow||!stream||!current.departureAllowed;$('rpSelfStop').disabled=!stream&&!busy;$('rpSelfRefresh').disabled=!enabled||busy;}
function stop(){epoch++;cancelLocation?.();$('rpSelfReview').hidden=true;$('rpSelfReview').onclick=null;stream?.getTracks().forEach(t=>t.stop());stream=null;const video=$('rpSelfVideo');video.srcObject=null;video.hidden=true;busy=false;controls();}
function render(s,preserve=false){const keep=preserve&&stickyMessage&&current?.today===s.today&&current?.entryAllowed===s.entryAllowed&&current?.departureAllowed===s.departureAllowed&&current?.locationAccuracyLimit===s.locationAccuracyLimit;current=s;$('rpSelfGPSMode').textContent=s.locationVerificationMode==='flexible'?'GPS verification: Flexible · campus '+s.locationRadius+' m · accuracy limit '+s.locationAccuracyLimit+' m.':'GPS verification: Strict (entire estimated area).';
 const reviews=Array.isArray(s.reviews)?s.reviews:[];
 $('rpSelfReviewStatus').textContent=reviews.map(r=>(r.phase==='entry'?'Entry':'Departure')+' request: '+(r.status==='pending'?'Awaiting school admin approval (not marked yet)':r.status==='superseded'?'Attendance recorded normally':r.status.charAt(0).toUpperCase()+r.status.slice(1))).join(' · ');
if(s.attendanceEnabled===false&&stream)stop();const rec=s.record;$('rpSelfState').textContent=s.today+' · '+(rec?.day_result||rec?.status||'Not marked');$('rpSelfEntryTime').textContent=time(rec?.entry_at);$('rpSelfDepartureTime').textContent=time(rec?.departure_at);if(s.attendanceEnabled===false)message('Staff attendance has been switched OFF by your school administrator. Previous attendance is unchanged.',true);else if(s.locationNeedsCorrection)message('School location needs correction. Ask your school administrator to save the correct school map pin.',true);else if(!s.configured)message('School location is not configured. Ask your school administrator.',true);else if(!s.enrolled)message('Face enrollment is missing. Ask your school administrator to enroll your face with consent.',true);else if(!s.entryAllowed&&!s.departureAllowed)message(rec?.departure_at?'Today’s attendance is complete.':(s.cutoffClosed&&!rec?'Entry cutoff passed. Contact your school administrator.':'No attendance action is currently available.'));else if(!keep)message(stream?'Camera ready. Select Entry or Departure.':'Start the camera at your school. Location and two live face frames are required.');controls();}
async function refresh(){if(!active||!enabled||!api||busy)return;const token=epoch;try{const r=await api('/self-attendance');if(token===epoch&&enabled&&active)render(r,true);}catch(e){if(token===epoch){current=null;message(e.message,true);controls();}}}
function close(){active=false;stop();current=null;message('');$('rpSelfGPSMode').textContent='';$('rpSelfReviewStatus').textContent='';$('rpSelfState').textContent='Loading today’s attendance…';$('rpSelfEntryTime').textContent=$('rpSelfDepartureTime').textContent='—';controls();}
function open(){if(!enabled)return;if(!active){active=true;controls();refresh();}else if(!stream&&!busy)refresh();}
function configure(on,fn,show){
 api=fn;enabled=!!on;$('rpSelfAttendance').hidden=!enabled;
 if(!enabled||!show){if(active||current)close();return;}
 if(!active)open();
}
async function modelScript(){if(window.Human)return;await new Promise((ok,no)=>{const s=document.createElement('script');s.src='/attendance-model/human.js';s.onload=ok;s.onerror=()=>{s.remove();no(Error('Could not load the school’s face model. Retry when connected.'));};document.head.append(s);});}
async function createEngine(backend){await modelScript();const h=new window.Human.Human({backend,modelBasePath:'/attendance-model/',cacheModels:true,async:false,skipAllowed:false,filter:{enabled:true,autoBrightness:true},gesture:{enabled:false},face:{enabled:true,detector:{maxDetected:3,minConfidence:0.6,rotation:true},mesh:{enabled:true},iris:{enabled:false},attention:{enabled:false},emotion:{enabled:false},description:{enabled:true},antispoof:{enabled:true},liveness:{enabled:true}},body:{enabled:false},hand:{enabled:false},object:{enabled:false},segmentation:{enabled:false}});await h.init();await h.load();return h;}
async function getEngine(){if(engine)return engine;if(!loadPromise)loadPromise=(async()=>{message('Loading live-face model…');try{engine=await createEngine('webgl');}catch{engine=await createEngine('cpu');}return engine;})().catch(()=>{loadPromise=null;engine=null;throw Error('Face recognition could not start. Check camera/browser compatibility or ask the school administrator.');});return loadPromise;}
// A cold GPS fix may be coarse. Wait for a fresh sufficiently accurate
// reading instead of rejecting the first one; never relax the server fence.
function liveLocation(validate,phase){return new Promise((resolve,reject)=>{
 const geo=window.RFAndroidLocation?.available()?window.RFAndroidLocation:navigator.geolocation;
 if(!geo){reject(Error('Precise location is unavailable. Update the Android app or open your school portal in Chrome.'));return;}
 const limit=Number.isFinite(current?.locationAccuracyLimit)&&current.locationAccuracyLimit>0?Math.min(500,current.locationAccuracyLimit):50;
 let watch=null,finished=false,best=Infinity,pending=false,expired=false,lastAttempt=0,lastLocationError='',lastSample=null;
 const reviewButton=$('rpSelfReview'),canReview=phase&&!current?.reviews?.some(r=>r.phase===phase);
 const offerReview=sample=>{if(!canReview||sample.accuracy>500)return;lastSample=sample;reviewButton.hidden=false;reviewButton.onclick=()=>{if(finished||pending||Date.now()-lastSample.timestamp>60000)return;finish(null,{reviewLocation:lastSample});};};
 const finish=(error,result)=>{
  if(finished)return;finished=true;clearTimeout(deadline);reviewButton.hidden=true;reviewButton.onclick=null;
  if(watch!==null)geo.clearWatch(watch);
  if(cancelLocation===cancel)cancelLocation=null;
  if(error)reject(Error(error));else resolve(result);
 };
 const cancel=()=>finish('Location check cancelled.');
 const timeoutError=()=>lastLocationError||(best<Infinity?'GPS accuracy is '+Math.ceil(best)+' m; the GPS accuracy limit is '+limit+' m. Enable precise location and Google Location Accuracy, move near a window or outdoors at school and retry.':'Could not get a fresh GPS location. Turn on device Location and Google Location Accuracy, then retry in an open area at school.');
 const deadline=setTimeout(()=>{expired=true;if(!pending)finish(timeoutError());},45000);
 cancelLocation=cancel;
 try{
  watch=geo.watchPosition(async p=>{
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
    if(e.code!=='ATTENDANCE_LOCATION_RETRY'){finish(e.message||'Attendance could not be verified. Refresh status and retry.');return;}
    lastLocationError=e.message;offerReview({latitude,longitude,accuracy,timestamp});
    if(expired){finish(timeoutError());return;}
    message(lastLocationError+' Checking for a better reading…');
   }finally{pending=false;}
  },e=>{
   if(finished||pending||expired)return;
   if(e.code===1){finish(e.message||'Location permission denied. Allow precise location in Android app settings or Chrome site settings, then retry.');return;}
   message(lastLocationError||'Waiting for a fresh GPS fix. Keep Location on and move near a window or outside at school…');
  },{enableHighAccuracy:true,maximumAge:0,timeout:12000});
  if(finished&&watch!==null)geo.clearWatch(watch);
 }catch(e){finish('Location could not start. Check device and website Location permission, then retry.');}
});}
const activeToken=t=>t===epoch&&active&&enabled;
async function start(){if(busy||!enabled||!active||!current||(!current.entryAllowed&&!current.departureAllowed))return;busy=true;controls();const token=epoch;
 try{
  if(!navigator.mediaDevices?.getUserMedia)throw Error('Camera requires a supported HTTPS browser.');
  const camera=await navigator.mediaDevices.getUserMedia({video:{facingMode:'user',width:{ideal:1280},height:{ideal:720}},audio:false});
  if(!activeToken(token)){camera.getTracks().forEach(t=>t.stop());return;}
  stream=camera;const video=$('rpSelfVideo');video.hidden=false;video.srcObject=camera;await video.play();await getEngine();
  if(activeToken(token))message('Camera ready. Keep your face close and centered, then select Entry or Departure.');
 }catch(e){if(activeToken(token)){stop();message(e.message||'Camera could not start. Allow permission and retry.',true);}}
 finally{if(activeToken(token)){busy=false;controls();}}
}
async function scanFrame(t){
 await new Promise(r=>setTimeout(r,350));const video=$('rpSelfVideo');if(!activeToken(t)||!stream)throw Error('Camera was stopped.');
 if(video.readyState<2||!video.videoWidth)throw Error('Camera is still loading.');
 const ratio=Math.min(1,960/Math.max(video.videoWidth,video.videoHeight)),canvas=document.createElement('canvas');canvas.width=Math.round(video.videoWidth*ratio);canvas.height=Math.round(video.videoHeight*ratio);canvas.getContext('2d').drawImage(video,0,0,canvas.width,canvas.height);
 let h=await getEngine(),result;try{result=await h.detect(canvas);}catch(e){if(h.config.backend==='cpu')throw e;engine=await createEngine('cpu');loadPromise=Promise.resolve(engine);h=engine;result=await h.detect(canvas);}
 if(result.face?.length!==1)throw Error('Exactly one visible face is required.');
 const face=result.face[0],embedding=Array.from(face.embedding||[]);if(Array.isArray(face.box)&&Math.min(face.box[2],face.box[3])<120)throw Error('Move closer to the camera.');
 if(embedding.length<64||embedding.some(v=>!Number.isFinite(v)))throw Error('Face is not clear enough yet. Keep your face centered.');
 // Same floor as server self-attendance; independent live captures remain
 // required even when alternative image processing helps the identity match.
 if(!Number.isFinite(face.real)||!Number.isFinite(face.live)||face.real<.50||face.live<.50||face.real>1||face.live>1)throw Error('Live face check was inconclusive. Keep your face centered and try a little more light.');
 return {embedding,real:face.real,live:face.live,canvas};
}
// Uploaded profile portraits can be mirrored selfies and use a smaller
// input resolution. Try a matching normalized orientation on a live sample;
// no image is uploaded or stored and this is not a second live capture.
async function alternateSample(source,t){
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
 const h=await getEngine(),result=await h.detect(canvas);
 if(!activeToken(t)||result.face?.length!==1)return null;
 const face=result.face[0],embedding=Array.from(face.embedding||[]);
 if(embedding.length<64||embedding.some(v=>!Number.isFinite(v))||!Number.isFinite(face.real)||!Number.isFinite(face.live)||face.real<.50||face.live<.50||face.real>1||face.live>1)return null;
 return {embedding,real:face.real,live:face.live};
}
async function scan(phase){if(busy||!stream||!current?.[phase+'Allowed']||!active||!enabled)return;busy=true;controls();const token=epoch;
 try{
  message('Checking your current school location…');
  let first=await liveLocation(location=>api('/self-attendance/challenge','POST',{phase,location}),phase),review=!!first.reviewLocation;
  if(!activeToken(token))return;
  if(review)first=await api('/self-attendance/challenge','POST',{phase,review:true,location:first.reviewLocation});
  const {challenge}=first;if(!activeToken(token))return;
  const frames=[],recent=[];let lastError;const started=Date.now();
  message('Hold your face in the camera. Capturing automatically…');
  for(let attempt=0;attempt<12&&frames.length<4&&Date.now()-started<35000;attempt++){
   try{const {canvas,...face}=await scanFrame(token);if(!activeToken(token))return;frames.push(face);recent.push({canvas,face});if(recent.length>2)recent.shift();message('Face captured · '+frames.length+' of 4… Keep looking at the camera naturally.');}
   catch(e){if(!activeToken(token))return;lastError=e;message('Adjusting face capture… '+e.message);}
  }
  if(frames.length<2)throw lastError||Error('Could not capture two clear live frames. Try again.');
  message('Matching the saved photo in normal and alternate camera orientations…');
  const alternateStarted=Date.now();
  for(const {canvas,face} of recent){
   if(!activeToken(token))return;
   if(Date.now()-alternateStarted>12000)break;
   try{const alternate=await alternateSample(canvas,token);if(!activeToken(token))return;if(alternate&&alternate.embedding.length===face.embedding.length)face.alternate=alternate;}catch{/* The original matching route remains available. */}
  }
  recent.length=0;
  let result;
  if(review){message('Sending face-checked request for school admin approval…');result=await api('/self-attendance/scan','POST',{phase,review:true,frames,challenge,model});}
  else{
   message('Matching the captured face with your saved staff photo…');result=await liveLocation(location=>api('/self-attendance/scan','POST',{phase,location,frames,challenge,model}),phase);
   if(result.reviewLocation){if(!activeToken(token))return;const pending=await api('/self-attendance/challenge','POST',{phase,review:true,location:result.reviewLocation});if(!activeToken(token))return;result=await api('/self-attendance/scan','POST',{phase,review:true,frames,challenge:pending.challenge,model});}
  }
  if(!activeToken(token))return;
  stop();render(result.selfAttendance);
  if(result.reviewRequested)message('Request sent. Your attendance is not marked until the school administrator verifies you in person and approves.',false,true);
  else message((phase==='entry'?'Entry':'Departure')+(result.already?' already marked':' marked successfully')+' · '+time(result.recordedAt)+'. Your school register has been updated.'+(result.flexibleUncertainty?' Flexible GPS estimate accepted.':''),false,true);
 }catch(e){if(activeToken(token)){stop();message(e.message||'Attendance could not be marked. Try again.',true,true);}}
 finally{if(activeToken(token)){busy=false;controls();}}
}
$('rpSelfStart').onclick=start;$('rpSelfStop').onclick=()=>{stop();message('Camera stopped.');};$('rpSelfEntry').onclick=()=>scan('entry');$('rpSelfDeparture').onclick=()=>scan('departure');$('rpSelfRefresh').onclick=refresh;
window.addEventListener('pagehide',stop);document.addEventListener('visibilitychange',()=>{if(document.hidden)stop();else if(active&&enabled)refresh();});
setInterval(()=>{if(active&&enabled&&!busy&&!document.hidden)refresh();},30000);
window.rfSelfAttendance={configure,open,close};
})();
