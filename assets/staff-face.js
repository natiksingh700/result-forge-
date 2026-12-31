(() => {
'use strict';

// Share the exact inference settings between enrollment and attendance.
// Human 3.3.6 recalculates skipAllowed in detect(). Cache model weights only,
// never a previous subject's box, face descriptor or liveness result.
function config(backend) {
 const everyFrame = {skipFrames:0, skipTime:0};
 return {
  backend, modelBasePath:'/attendance-model/', cacheModels:true, cacheSensitivity:0,
  async:false, filter:{enabled:false, autoBrightness:false, brightness:0, return:false},
  gesture:{enabled:false}, body:{enabled:false}, hand:{enabled:false},
  object:{enabled:false}, segmentation:{enabled:false},
  face:{
   enabled:true, detector:{...everyFrame, maxDetected:3, minConfidence:.6, rotation:true},
   mesh:{enabled:true}, iris:{enabled:false}, attention:{enabled:false}, emotion:{enabled:false},
   description:{enabled:true, ...everyFrame}, antispoof:{enabled:true, ...everyFrame},
   liveness:{enabled:true, ...everyFrame}
  }
 };
}

// BlazeFace resizes to a square. On portrait phones and wide webcams use
// neutral margins for a second view without cropping people out of the shot.
function padded(canvas) {
 if (canvas.width===canvas.height) return canvas;
 const square=document.createElement('canvas');
 square.width=square.height=Math.max(canvas.width,canvas.height);
 const ctx=square.getContext('2d');
 ctx.fillStyle='#808080';
 ctx.fillRect(0,0,square.width,square.height);
 ctx.drawImage(canvas,Math.floor((square.width-canvas.width)/2),Math.floor((square.height-canvas.height)/2));
 return square;
}

// A timer alone could read the very same video frame twice after a stall.
async function freshFrame(video, valid, delay=350) {
 const count=()=>video.getVideoPlaybackQuality?.().totalVideoFrames;
 const at=video.currentTime, before=count();
 await new Promise(resolve=>setTimeout(resolve,delay));
 for(let i=0;i<12;i++){
  if(!valid())throw Error('Camera was stopped.');
  const advanced=before>0 ? count()>before : video.currentTime>at;
  if(advanced && !video.paused && video.readyState>=2 && video.videoWidth && video.videoHeight)return;
  await new Promise(resolve=>setTimeout(resolve,100));
 }
 throw Error('Camera picture is frozen. Restart the camera and close other camera apps.');
}

function visible(result, minimum=120) {
 if(result?.error || !Array.isArray(result?.face))throw Error('Face detection could not run. Restart the camera or reload the app.');
 if(!result.face.length)throw Error('No face detected. Look straight at the camera with light in front of you.');
 if(result.face.length!==1)throw Error('More than one face detected. Only you should be in the camera view.');
 const face=result.face[0];
 if(!Array.isArray(face.box)||!Number.isFinite(face.box[2])||!Number.isFinite(face.box[3])||
    Math.min(face.box[2],face.box[3])<minimum)throw Error('Move closer so your whole face is clearly visible.');
 return face;
}

function read(face, minimumLive) {
 const embedding=Array.from(face.embedding||[]);
 if(embedding.length!==1024 || !embedding.some(v=>Math.abs(v)>1e-8) ||
    embedding.some(v=>!Number.isFinite(v)||Math.abs(v)>1000)){
  throw Error('Face detected but details are unclear. Hold steady in even light.');
 }
 const {real,live}=face;
 if(minimumLive && [real,live].some(v=>!Number.isFinite(v)||v<minimumLive||v>1))
  throw Error('Face detected. Live check inconclusive. Avoid glare and backlight, then look straight ahead.');
 return {embedding,real,live};
}

window.RFStaffFace=Object.freeze({config,padded,freshFrame,visible,read});
})();
