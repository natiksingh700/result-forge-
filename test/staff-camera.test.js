'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs'),vm=require('node:vm');
const {scanFrames,scanAlternates,matchSelfFrames,similarity}=require('../staff-attendance-api');
const source=file=>fs.readFileSync(require.resolve('../'+file),'utf8');

function setup(){
 const elements={},calls=[],timers=new Map();
 let sequence=0,frameCount=0;
 const element=id=>elements[id]??={dataset:{},classList:{toggle(){}},textContent:''};
 const video=element('rpSelfVideo');
 Object.assign(video,{videoWidth:720,videoHeight:1280,readyState:4,paused:false,
  play:async()=>{},getVideoPlaybackQuality:()=>({totalVideoFrames:frameCount})});
 const face={box:[80,120,240,240],real:.85,live:.75,embedding:Array(1024).fill(.6)};
 const state={face,faces:[face],frozen:false,stopped:false,failGpu:false};
 let mode='entry';
 const status=()=>({configured:true,attendanceEnabled:true,enrolled:true,today:'2026-12-30',
  entryAllowed:mode==='entry',departureAllowed:mode==='departure',locationAccuracyLimit:50});
 const api=async(path,method,body)=>{
  if(!method)return status();
  calls.push({path,body:structuredClone(body)});
  if(path.endsWith('/challenge'))return {challenge:'test'};
  assert.equal(body.phase,mode);
  const options={selfAttendance:true};
  const frames=scanFrames(body,options),alternate=scanAlternates(body,frames,options);
  if(state.networkError)throw Error('Connection interrupted.');
  if((state.retryOnce&&frames.length===3)||!matchSelfFrames(Array(1024).fill(.6),frames,alternate))
   throw Object.assign(Error('Face did not match the saved staff photo.'),{code:'ATTENDANCE_FACE_RETRY'});
  mode=mode==='entry'?'departure':'complete';
  return {selfAttendance:status(),recordedAt:new Date().toISOString()};
 };
 const window={addEventListener(){},Human:{Human:class{
  constructor(config){this.config=config;}
  async init(){} async load(){}
  async detect(canvas,{face:opts}){
   if(state.failGpu&&this.config.backend==='webgl')throw Error('GPU unavailable');
   const preview=opts.description.enabled===false;
   assert.equal(opts.antispoof.enabled,!preview);
   assert.equal(opts.liveness.enabled,!preview);
   calls.push({preview,width:canvas.width,height:canvas.height,backend:this.config.backend});
   if(preview && state.waitPreview)await state.waitPreview;
   return {face:preview?state.faces.map(f=>({box:f.box})):state.faces};
  }
 }}};
 const canvas=()=>({getContext:()=>({drawImage(){},fillRect(){},translate(){},scale(){},getImageData:()=>({data:new Uint8Array(4096)})})});
 const context=vm.createContext({window,document:{getElementById:element,createElement:canvas,addEventListener(){}},
  navigator:{mediaDevices:{getUserMedia:async()=>({getTracks:()=>[{stop(){state.stopped=true;}}]})},
   geolocation:{watchPosition(fn,fail){
    state.watches=(state.watches||0)+1;
    const stamp=state.watches;
    queueMicrotask(()=>state.denied?fail({code:1,message:'Location denied'}):fn({coords:{latitude:27,longitude:78,accuracy:8},timestamp:Date.now()-10+stamp}));
    return stamp;
   },clearWatch(){state.cleared=(state.cleared||0)+1;}}},
  setInterval(){},setTimeout(fn,ms){
   if(ms===350||ms===100||ms===180){if(!state.frozen)frameCount++;queueMicrotask(fn);return;}
   timers.set(++sequence,{fn,ms});return sequence;
  },clearTimeout(id){timers.delete(id);}
 });
 vm.runInContext(source('assets/staff-face.js'),context);
 vm.runInContext(source('self-attendance-ui.js'),context);
 return {state,video,calls,tools:window.RFStaffFace,
  message:()=>element('rpSelfAttendanceMessage').textContent,
  click:key=>element('rpSelf'+key).onclick(),
  preview:()=>{const [id,t]=[...timers].find(([,t])=>[150,1100].includes(t.ms));timers.delete(id);return t.fn();},
  async open(fromTap=false){
   window.rfSelfAttendance.configure(true,api,true,fromTap);await new Promise(setImmediate);
   if(!fromTap){assert.equal(state.watches,undefined);await this.click('Start');}
  },
  refresh:()=>window.rfSelfAttendance.configure(true,api,true,false),
  close:()=>window.rfSelfAttendance.configure(true,api,false)
 };
}

test('enrollment and staff attendance both use fresh inference, never a previous face',()=>{
 const {tools}=setup();
 for(const file of ['index.html','role-portal.html']){
  const html=source(file),pos=html.indexOf('assets/staff-face.js');
  assert(pos>=0&&pos<html.indexOf(file==='index.html'?'staff-attendance.js':'self-attendance-ui.js'));
 }
 for(const backend of ['cpu','webgl']){
  const config=tools.config(backend);
  assert.equal(config.cacheSensitivity,0);
  for(const key of ['detector','description','liveness','antispoof']){
   assert.equal(config.face[key].skipTime,0);
   assert.equal(config.face[key].skipFrames,0);
  }
 }
});
test('preview gives local guidance, then entry and departure require fresh verified frames',async()=>{
 const t=setup();await t.open();
 for(const [faces,hint] of [[[],/No face/],[[t.state.face,t.state.face],/More than one/],[[{box:[1,1,30,32]}],/closer/],[[t.state.face],/Face detected/]]){
  t.state.faces=faces;await t.preview();assert.match(t.message(),hint);
 }
 assert(t.calls.every(c=>c.preview&&c.width===480&&c.height===480));
 await t.click('Entry');
 assert.match(t.message(),/Entry marked successfully/);
 assert.equal(t.state.watches,2);assert.equal(t.state.cleared,2);
 assert.equal(t.calls.filter(c=>c.path?.endsWith('/scan')).length,1);
 const payload=t.calls.find(c=>c.path?.endsWith('/scan')).body;
 assert.equal(payload.frames.length,3);
 assert.equal(payload.frames.filter(f=>f.alternate).length,0);
 assert(!JSON.stringify(payload).includes('canvas'));
 assert(!JSON.stringify(payload).includes('usePadding'));
 assert(t.calls.some(c=>!c.preview&&c.width===960&&c.height===960));
 assert(t.calls.some(c=>!c.preview&&c.width===540&&c.height===960));
 assert(t.state.stopped);
 t.state.failGpu=true;
 await t.click('Start');await t.preview();await t.click('Departure');
 assert.match(t.message(),/Departure marked successfully/);
 assert(t.calls.some(c=>c.backend==='cpu'&&c.preview===false));
});
test('no face, multiple faces, inconclusive live checks and stalled cameras cannot submit',async()=>{
 for(const [change,reason] of [
  [s=>s.faces=[],/No face/],[s=>s.faces=[s.face,s.face],/More than one/],
  [s=>s.face.live=.49,/Live check/],[s=>s.face.real=undefined,/Live check/],
  [s=>s.face.embedding.fill(0),/details are unclear/],[s=>s.frozen=true,/frozen/]
 ]){
  const t=setup();change(t.state);await t.open();await t.click('Entry');
  assert.match(t.message(),reason);assert(!t.calls.some(c=>c.path?.endsWith('/scan')));assert(t.state.stopped);
 }
});
test('a different face still fails the server matcher',async()=>{
 const t=setup();t.state.face.embedding.fill(4);await t.open();await t.click('Entry');
 assert.match(t.message(),/Face did not match/);assert(t.state.stopped);
});
test('stopping the camera invalidates pending detection and cannot change attendance',async()=>{
 const t=setup();await t.open();
 let release;t.state.waitPreview=new Promise(resolve=>{release=resolve;});
 const preview=t.preview();await new Promise(setImmediate);await t.click('Stop');release();await preview;
 assert.match(t.message(),/Camera stopped/);assert.equal(t.state.cleared,1);assert(!t.calls.some(c=>c.path));
});
test('only an explicit face mismatch triggers a fourth capture and mirrored retry',async()=>{
 const t=setup();t.state.retryOnce=true;await t.open();await t.click('Entry');
 const attempts=t.calls.filter(c=>c.path?.endsWith('/scan'));
 assert.equal(attempts.length,2);
 assert.equal(attempts[0].body.frames.length,3);
 assert.equal(attempts[1].body.frames.length,4);
 assert.equal(attempts[1].body.frames.filter(f=>f.alternate).length,2);
 assert.equal(t.state.cleared,3);
 assert.match(t.message(),/Entry marked successfully/);
 const broken=setup();broken.state.networkError=true;await broken.open();await broken.click('Entry');
 assert.equal(broken.calls.filter(c=>c.path?.endsWith('/scan')).length,1);
 assert.match(broken.message(),/Connection interrupted/);
});
test('no attendance request on denied GPS permission',async()=>{
 const t=setup();t.state.denied=true;await t.open();await t.click('Entry');
 assert.match(t.message(),/Location denied/);assert(t.state.stopped);assert(!t.calls.some(c=>c.path));
});
test('three live but weak reference scores cannot override the existing identity threshold',()=>{
 const v=n=>Array(1024).fill(n),ref=v(.5),a=v(.883),b=v(.884),c=v(.887);
 assert(similarity(ref,c)>=.30&&similarity(ref,c)<.31);
 assert(!matchSelfFrames(ref,[a,b,c]));
});
test('interrupted camera during capture cannot submit late frames',async()=>{
 const t=setup();await t.open(true);
 const scan=t.click('Entry');await t.click('Stop');await scan;
 assert(!t.calls.some(c=>c.path?.endsWith('/scan')));
 assert.equal(t.state.watches,t.state.cleared);assert(t.state.stopped);
});
test('explicit attendance tap opens camera once and changing tabs releases camera and GPS',async()=>{
 const t=setup();await t.open(true);assert.equal(t.state.watches,1);assert.equal(t.video.hidden,false);
 t.refresh();await new Promise(setImmediate);assert.equal(t.state.watches,1);
 t.close();assert(t.state.stopped);assert.equal(t.state.cleared,1);assert.equal(t.video.hidden,true);
 assert(!t.calls.some(c=>c.path));
});
