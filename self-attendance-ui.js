(() => {
'use strict';
const $=id=>document.getElementById(id),model='human-3.3.6-faceres';
let api=null,enabled=false,active=false,current=null,stream=null,engine=null,loadPromise=null,epoch=0,busy=false;
const time=v=>v?new Intl.DateTimeFormat('en-IN',{timeZone:'Asia/Kolkata',hour:'numeric',minute:'2-digit'}).format(new Date(v)):'—';
function message(value,error=false){const n=$('rpSelfAttendanceMessage');n.textContent=value;n.classList.toggle('rf-self-error',error);}
function controls(){const ready=enabled&&active&&!busy&&!!current;const allow=ready&&(current.entryAllowed||current.departureAllowed);$('rpSelfStart').disabled=!allow||!!stream;$('rpSelfEntry').disabled=!allow||!stream||!current.entryAllowed;$('rpSelfDeparture').disabled=!allow||!stream||!current.departureAllowed;$('rpSelfStop').disabled=!stream&&!busy;$('rpSelfRefresh').disabled=!enabled||busy;}
function stop(){epoch++;stream?.getTracks().forEach(t=>t.stop());stream=null;const video=$('rpSelfVideo');video.srcObject=null;video.hidden=true;busy=false;controls();}
function render(s){current=s;if(s.attendanceEnabled===false&&stream)stop();const rec=s.record;$('rpSelfState').textContent=s.today+' · '+(rec?.day_result||rec?.status||'Not marked');$('rpSelfEntryTime').textContent=time(rec?.entry_at);$('rpSelfDepartureTime').textContent=time(rec?.departure_at);if(s.attendanceEnabled===false)message('Staff attendance has been switched OFF by your school administrator. Previous attendance is unchanged.',true);else if(!s.configured)message('School location is not configured. Ask your school administrator.',true);else if(!s.enrolled)message('Face enrollment is missing. Ask your school administrator to enroll your face with consent.',true);else if(!s.entryAllowed&&!s.departureAllowed)message(rec?.departure_at?'Today’s attendance is complete.':(s.cutoffClosed&&!rec?'Entry cutoff passed. Contact your school administrator.':'No attendance action is currently available.'));else message(stream?'Camera ready. Select Entry or Departure.':'Start the camera at your school. Precise location and two live face frames are required.');controls();}
async function refresh(){if(!active||!enabled||!api||busy)return;const token=epoch;try{const r=await api('/self-attendance');if(token===epoch&&enabled&&active)render(r);}catch(e){if(token===epoch){current=null;message(e.message,true);controls();}}}
function close(){active=false;stop();current=null;message('');$('rpSelfState').textContent='Loading today’s attendance…';$('rpSelfEntryTime').textContent=$('rpSelfDepartureTime').textContent='—';controls();}
function open(){if(!enabled)return;if(!active){active=true;controls();refresh();}else if(!stream&&!busy)refresh();}
function configure(on,fn,show){
 api=fn;enabled=!!on;$('rpSelfAttendance').hidden=!enabled;
 if(!enabled||!show){if(active||current)close();return;}
 if(!active)open();
}
async function modelScript(){if(window.Human)return;await new Promise((ok,no)=>{const s=document.createElement('script');s.src='/attendance-model/human.js';s.onload=ok;s.onerror=()=>{s.remove();no(Error('Could not load the school’s face model. Retry when connected.'));};document.head.append(s);});}
async function createEngine(backend){await modelScript();const h=new window.Human.Human({backend,modelBasePath:'/attendance-model/',cacheModels:true,async:false,skipAllowed:false,filter:{enabled:true,autoBrightness:true},gesture:{enabled:false},face:{enabled:true,detector:{maxDetected:3,minConfidence:0.6,rotation:true},mesh:{enabled:true},iris:{enabled:false},attention:{enabled:false},emotion:{enabled:false},description:{enabled:true},antispoof:{enabled:true},liveness:{enabled:true}},body:{enabled:false},hand:{enabled:false},object:{enabled:false},segmentation:{enabled:false}});await h.init();await h.load();return h;}
async function getEngine(){if(engine)return engine;if(!loadPromise)loadPromise=(async()=>{message('Loading live-face model…');try{engine=await createEngine('webgl');}catch{engine=await createEngine('cpu');}return engine;})().catch(()=>{loadPromise=null;engine=null;throw Error('Face recognition could not start. Check camera/browser compatibility or ask the school administrator.');});return loadPromise;}
function liveLocation(){return new Promise((resolve,reject)=>{
 if(!navigator.geolocation){reject(Error('Precise location is unavailable. Update the Android app or open your school portal in Chrome.'));return;}
 navigator.geolocation.getCurrentPosition(p=>resolve({latitude:p.coords.latitude,longitude:p.coords.longitude,accuracy:p.coords.accuracy,timestamp:p.timestamp}),e=>reject(Error(e.code===1?'Location permission denied. Allow precise location in device settings; if the app does not support location, use your school portal in Chrome.':'Could not get a fresh location. Turn on device location, move within the school and try again.')),{enableHighAccuracy:true,maximumAge:0,timeout:20000});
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
 if(embedding.length<64||embedding.some(v=>!Number.isFinite(v))||!(face.real>=.65)||!(face.live>=.65))throw Error('Live face check was inconclusive. Look directly at the camera in good light.');
 return {embedding,real:face.real,live:face.live};
}
async function scan(phase){if(busy||!stream||!current?.[phase+'Allowed']||!active||!enabled)return;busy=true;controls();const token=epoch;
 try{
  message('Checking your current school location…');const initial=await liveLocation();if(!activeToken(token))return;
  const {challenge}=await api('/self-attendance/challenge','POST',{phase,location:initial});if(!activeToken(token))return;
  const frames=[];let lastError;
  for(let attempt=0;attempt<3&&frames.length<2;attempt++){try{const face=await scanFrame(token);if(!activeToken(token))return;frames.push(face);message('Live face '+frames.length+' of 2 verified…');}catch(e){if(!activeToken(token))return;lastError=e;}}
  if(frames.length<2)throw lastError||Error('Could not capture two clear live faces.');
  message('Confirming precise location and saving attendance…');const location=await liveLocation();if(!activeToken(token))return;
  const result=await api('/self-attendance/scan','POST',{phase,location,frames,challenge,model});if(!activeToken(token))return;
  stop();render(result.selfAttendance);message((phase==='entry'?'Entry':'Departure')+(result.already?' already marked':' marked successfully')+' · '+time(result.recordedAt)+'. Your school register has been updated.');
 }catch(e){if(activeToken(token)){stop();message(e.message||'Attendance could not be marked. Try again.',true);}}
 finally{if(activeToken(token)){busy=false;controls();}}
}
$('rpSelfStart').onclick=start;$('rpSelfStop').onclick=()=>{stop();message('Camera stopped.');};$('rpSelfEntry').onclick=()=>scan('entry');$('rpSelfDeparture').onclick=()=>scan('departure');$('rpSelfRefresh').onclick=refresh;
window.addEventListener('pagehide',stop);document.addEventListener('visibilitychange',()=>{if(document.hidden)stop();else if(active&&enabled)refresh();});
setInterval(()=>{if(active&&enabled&&!busy&&!document.hidden)refresh();},30000);
window.rfSelfAttendance={configure,open,close};
})();
